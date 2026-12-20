import * as XLSX from 'xlsx';

import { getTeamID } from '../types/teams.ts';
import type { Matchup } from '../types/teams.ts';
import type { GamePick } from '../types/submissions.ts';
import { WorkbookDataSchema, type WorkbookData } from './workbook-data.ts';

type Row = string[];
const RANK_SLOTS = 16;
const FILE_SLOTS = 4;
const RANK_PICK_COLUMN = 7;
const CONFIDENCE_COLUMN = RANK_PICK_COLUMN + RANK_SLOTS;
const FILE_PICK_COLUMN = CONFIDENCE_COLUMN + RANK_SLOTS;

function text(cell: string | undefined): string {
  const value = cell?.trim() ?? '';
  return /^#(?:N\/A|REF!|VALUE!|ERROR!|DIV\/0!|NAME\?)$/.test(value) ? '' : value;
}

function team(label: string, context: string) {
  const id = getTeamID(label === 'Panters' ? 'Panthers' : label);
  if (!id) throw new Error(`${context}: unknown team "${label}"`);
  return id;
}

function select(game: { gameId: string; matchup: Matchup }, value: string, context: string): GamePick {
  const winner = team(value, context);
  if (!game.matchup.includes(winner)) throw new Error(`${context}: ${winner} is outside ${game.gameId}`);
  return { gameId: game.gameId, winner };
}

function readRegularWeek(workbook: XLSX.WorkBook, week: string): WorkbookData['weeks'][number] {
  const context = `Week ${week}`;
  const games = rows(workbook, `${context} Interface`)
    .slice(1, RANK_SLOTS + FILE_SLOTS + 1)
    .flatMap((row, slot) => {
      const label = text(row[0]).toLowerCase();
      if (label !== 'rank' && !label.endsWith('file')) return [];
      const matchup: Matchup = [team(text(row[1]), context), team(text(row[2]), context)];
      const gameType = label === 'rank' ? 'rank' : 'file';
      if ((gameType === 'rank') !== slot < RANK_SLOTS) throw new Error(`${context}: unexpected game slot ${slot + 1}`);
      const holiday = label.startsWith('thanksgiving')
        ? 'thanksgiving'
        : label.startsWith('christmas')
          ? 'christmas'
          : null;
      return [{ slot, gameId: matchup.join('-'), gameType, matchup, holiday }] as const;
    });

  const backend = rows(workbook, `${context} Backend`);
  const header = backend.findIndex((row) => text(row[5]) === 'Full Name' && text(row[6]) === 'Team-Name');
  const players: WorkbookData['weeks'][number]['players'] = [];
  if (header === -1) {
    const picksSheet = rows(workbook, `${context} Picks`);
    const rankSection = picksSheet.findIndex((row) => row[0] === 'Picks by Rank Level');
    const entries = picksSheet.slice(2, rankSection === -1 ? undefined : rankSection);
    if (entries.some((row) => text(row[0]) && text(row[1]) && row.slice(2, 22).some((value) => text(value)))) {
      throw new Error(`${context}: a Picks tab has entries but there is no Backend submission table`);
    }
  } else {
    for (const row of backend.slice(header + 1)) {
      const username = text(row[6]);
      if (username === 'x') break;
      if (!username) continue;
      const name = text(row[5]);
      const detail = `${context} / ${username}`;
      const ranked: { points: number; pick: GamePick }[] = [];
      const filedPicks: GamePick[] = [];
      for (const game of games) {
        const rank = game.gameType === 'rank';
        const value = text(row[rank ? RANK_PICK_COLUMN + game.slot : FILE_PICK_COLUMN + game.slot - RANK_SLOTS]);
        if (!value) continue;
        const pick = select(game, value, detail);
        if (rank) ranked.push({ points: Number(text(row[CONFIDENCE_COLUMN + game.slot])), pick });
        else filedPicks.push(pick);
      }
      ranked.sort((a, b) => b.points - a.points);
      const rankCount = games.filter((game) => game.gameType === 'rank').length;
      if (
        ranked.length &&
        (ranked.length !== rankCount || ranked.some(({ points }, index) => points !== rankCount - index))
      ) {
        throw new Error(`${detail}: rank values must cover 1 through ${rankCount}`);
      }
      if (ranked.length || filedPicks.length) {
        players.push({ username, name, picks: { rankedPicks: ranked.map(({ pick }) => pick), filedPicks } });
      }
    }
  }
  return { week, games: games.map(({ slot: _, ...game }) => game), players };
}

function rows(workbook: XLSX.WorkBook, sheetName: string): Row[] {
  const sheet = workbook.Sheets[sheetName];
  return sheet ? XLSX.utils.sheet_to_json<Row>(sheet, { header: 1, raw: false, defval: '' }) : [];
}

function headerTeam(value: string, context: string) {
  const words = value
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/[\s:]+/);
  for (let count = words.length; count > 0; count--) {
    const id = getTeamID(words.slice(0, count).join(' '));
    if (id) return id;
  }
  throw new Error(`${context}: cannot identify team in "${value}"`);
}

function wager(row: Row, column: number, context: string): number {
  const value = text(row[column]).replace(/,/g, '');
  if (!value) return 0;
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(`${context}: invalid stake "${value}"`);
  return amount;
}

function readPlayoffRound(
  workbook: XLSX.WorkBook,
  title: string,
  round: number,
): WorkbookData['playoffRounds'][number] | null {
  const [headings, columns, ...entries] = rows(workbook, title);
  if (!columns) return null;
  const parlayColumn = columns.findIndex((label) => label === 'Parlay Bet');
  const slots = columns.flatMap((label, column) => {
    if (label !== 'Single Pick') return [];
    if (!text(headings[column])) {
      if (entries.some((row) => wager(row, column + 1, title))) {
        throw new Error(`${title}: a wager is missing its matchup heading`);
      }
      return [];
    }
    const [away, home] = text(headings[column]).split('@');
    const matchup: Matchup = [headerTeam(away, title), headerTeam(home ?? '', title)];
    const spread = (side: string) => /\(\s*([+-]?\d+(?:\.\d+)?)\s*\)/.exec(side.replace(/−/g, '-'))?.[1];
    const awaySpread = spread(away);
    const homeSpread = spread(home ?? '');
    const pickEm = /\b(?:PK|pick\s*['’]?em)\b/i.test(headings[column]);
    if (homeSpread === undefined && awaySpread === undefined && !pickEm) {
      throw new Error(`${title}: missing spread in "${headings[column]}"`);
    }
    if (awaySpread !== undefined && homeSpread !== undefined && Number(awaySpread) !== -Number(homeSpread)) {
      throw new Error(`${title}: conflicting spreads in "${headings[column]}"`);
    }
    return [{ column, gameId: matchup.join('-'), matchup, homeSpread: Number(homeSpread ?? -Number(awaySpread ?? 0)) }];
  });

  if (!slots.length) return null;
  const roster: WorkbookData['playoffRounds'][number]['roster'] = [];
  const players: WorkbookData['playoffRounds'][number]['players'] = [];
  for (const row of entries) {
    const username = text(row[0]);
    if (!username) continue;
    roster.push({ username, name: text(row[1]) });
    const context = `${title} / ${username}`;
    const parlayAmount = wager(row, parlayColumn, context);
    const straightBets = slots.flatMap((game) => {
      const amount = wager(row, game.column + 1, context);
      if (!amount) return [];
      return [{ ...select(game, text(row[game.column]).replace(/\s*\(.*\)$/, ''), context), amount }];
    });
    const legs = slots.flatMap((game) => {
      if (!parlayAmount) return [];
      const value = text(row[game.column + 3]).replace(/\s*\(.*\)$/, '');
      return value ? [select(game, value, context)] : [];
    });
    if (parlayAmount && legs.length !== 4) throw new Error(`${context}: expected four parlay picks`);
    if (straightBets.length || parlayAmount) {
      players.push({
        username,
        name: text(row[1]),
        picks: {
          straightBets,
          parlayBet: parlayAmount ? { legs, amount: parlayAmount } : null,
        },
      });
    }
  }
  return roster.length ? { round, roster, games: slots.map(({ column: _, ...game }) => game), players } : null;
}

export function readWorkbook(path: string): WorkbookData {
  const season = /(?:^|\D)(20\d{2})-(\d{2})\.xlsx$/i.exec(path);
  if (!season || Number(season[1]) + 1 !== 2000 + Number(season[2])) {
    throw new Error('Name the workbook with its season, such as "Sunday School Rank and File_ 2025-26.xlsx"');
  }
  const workbook = XLSX.read(Deno.readFileSync(path), { type: 'array' });
  const weeks = workbook.SheetNames.flatMap((name) => {
    const week = /^Week (\d+) Interface$/.exec(name)?.[1];
    return week ? [readRegularWeek(workbook, week)] : [];
  }).sort((a, b) => Number(a.week) - Number(b.week));
  if (!weeks.length) throw new Error('Could not find any weekly Interface sheets');
  const roundTitles = [
    ['Wildcard Round', 1],
    ['Divisional Round', 2],
    ['Championship Round', 3],
    [workbook.Sheets['Super Bowl Round'] ? 'Super Bowl Round' : 'Super Bowl', 4],
  ] as const;
  const playoffRounds = roundTitles.flatMap(([title, round]) => readPlayoffRound(workbook, title, round) ?? []);
  return WorkbookDataSchema.parse({ year: season[1], weeks, playoffRounds });
}

if (import.meta.main) {
  if (!Deno.args.length) throw new Error('Provide one or more season workbooks');
  console.log(JSON.stringify(Deno.args.map(readWorkbook)));
}
