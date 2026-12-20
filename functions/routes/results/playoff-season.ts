import { Resource } from 'sst';

import { getPlayoffGames, getPlayoffRoundNumber, getPlayoffRules } from '@/types/playoff-schedule';
import { getVisiblePlayoffPicks, scorePlayoffs } from '@/types/playoff-scoring';
import { scoreSeasonFromSubmissions } from '@/types/regular-season-scoring';
import type { PlayoffBudgetResponse } from '@/types/results';
import type { WeekMetaRecord } from '@/types/schedules';
import type { User } from '@/types/users';
import { getGamesByWeek } from '../../db/espn/reads';
import { getAllUsersWeekPicks, getUserSeasonPicks } from '../../db/picks/picks';
import { getPicksRoster } from '../../db/picks/player-picks';
import { getWeekGames, listSeasonWeekMetas } from '../../db/schedules/schedules';
import { getWeeklyScoringInputs, isResultsWeekAvailable } from './weekly-scoring';

export async function getPublishedPlayoffRounds(year: string) {
  const weeks = await listSeasonWeekMetas(Resource.SchedulesTable.name, year, '3');
  return weeks
    .flatMap((meta) => {
      const number = getPlayoffRoundNumber(meta);
      return number && meta.is_published ? [{ number, meta }] : [];
    })
    .sort((a, b) => a.number - b.number);
}

export async function getPlayoffOpeningBalances(
  year: string,
  now: number,
  wildcard: WeekMetaRecord,
  roster: ReadonlyMap<string, User>,
) {
  const weeks = (await listSeasonWeekMetas(Resource.SchedulesTable.name, year, '2'))
    .filter((week) => isResultsWeekAvailable(week, now))
    .sort((a, b) => Number(a.week) - Number(b.week));
  if (weeks.length !== 18 || weeks.some((week, index) => Number(week.week) !== index + 1)) return null;
  const inputs = await Promise.all(weeks.map((week) => getWeeklyScoringInputs(week, now, roster)));
  if (inputs.some(({ games }) => !games.length || games.some((game) => game.winner === null))) return null;
  const scores = scoreSeasonFromSubmissions(inputs, new Set(wildcard.playoff_excluded_player_ids));
  return {
    balances: new Map(scores.map((row) => [row.playerId, row.openingPlayoffBucks])),
    names: new Map(inputs.flatMap((week) => week.archivedNames)),
  };
}

export async function getPlayoffRoundGames(meta: WeekMetaRecord) {
  const { year, season_type, week } = meta;
  const [scheduled, espn] = await Promise.all([
    getWeekGames(Resource.SchedulesTable.name, year, season_type, week, true),
    getGamesByWeek(Resource.EspnGames.name, year, season_type, week),
  ]);
  return getPlayoffGames(scheduled, espn);
}

export async function getPublicRound(
  meta: WeekMetaRecord,
  number: number,
  now: number,
  playerIds: ReadonlySet<string>,
) {
  const [games, records] = await Promise.all([
    getPlayoffRoundGames(meta),
    getAllUsersWeekPicks(Resource.PicksTable.name, meta.year, meta.season_type, meta.week),
  ]);
  const started = new Set(
    games
      .filter(({ startsAt, score }) => score || (startsAt && now >= Date.parse(startsAt)))
      .map(({ gameId }) => gameId),
  );
  const submissions = new Map(
    records.flatMap((record) =>
      record.kind === 'playoff' && playerIds.has(record.userId)
        ? [[record.userId, getVisiblePlayoffPicks(record.picks, started)] as const]
        : [],
    ),
  );
  return { number, games, submissions, rules: getPlayoffRules(meta) };
}

export async function getPlayoffBudget(
  meta: WeekMetaRecord,
  { id: playerId, isPlayer }: Pick<User, 'id' | 'isPlayer'>,
  now: number,
): Promise<PlayoffBudgetResponse> {
  const round = getPlayoffRoundNumber(meta);
  if (!round) return { status: 'previous-round' };
  // Test accounts can exercise the submission flow without entering the pool's playoff ledger.
  if (!isPlayer) return { status: 'ready', balance: 1000 };
  const rounds = round === 1 ? [] : await getPublishedPlayoffRounds(meta.year);
  const wildcard = round === 1 ? meta : rounds.find(({ number }) => number === 1)?.meta;
  if (!wildcard) return { status: 'previous-round' };

  const opening = await getPlayoffOpeningBalances(meta.year, now, wildcard, await getPicksRoster());
  if (!opening) return { status: 'regular-season' };
  const balance = opening.balances.get(playerId);
  if (balance === undefined) return { status: 'ineligible' };
  if (round === 1) return { status: 'ready', balance };

  const previous = rounds.filter(({ number }) => number < round);
  if (previous.length !== round - 1) return { status: 'previous-round' };
  const [records, games] = await Promise.all([
    getUserSeasonPicks(Resource.PicksTable.name, playerId, meta.year, '3', true),
    Promise.all(previous.map(({ meta }) => getPlayoffRoundGames(meta))),
  ]);
  const history = scorePlayoffs(
    new Map([[playerId, balance]]),
    previous.map(({ meta, number }, index) => {
      const record = records.find((record) => record.week === meta.week);
      return {
        number,
        games: games[index],
        rules: getPlayoffRules(meta),
        submissions: new Map(record?.kind === 'playoff' ? [[playerId, record.picks]] : []),
      };
    }),
  );
  if (history.issue === 'wagers') return { status: 'review' };
  if (history.results.length !== round - 1 || !history.results.at(-1)?.complete) return { status: 'previous-round' };
  return { status: 'ready', balance: history.balances.get(playerId) ?? balance };
}
