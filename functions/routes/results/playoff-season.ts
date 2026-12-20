import { Resource } from 'sst';

import { getPlayoffDeadline, getPlayoffGames, getPlayoffRoundNumber, getPlayoffRules } from '@/types/playoff-schedule';
import { getVisiblePlayoffPicks, scorePlayoffs } from '@/types/playoff-scoring';
import { playoffAwards } from '@/types/payouts';
import { scoreRegularSeason } from '@/types/regular-season-scoring';
import type { PlayoffBudgetResponse } from '@/types/results';
import type { WeekMetaRecord } from '@/types/schedules';
import { SUBMISSION_GRACE_PERIOD_MS } from '@/types/submission-window';
import type { User } from '@/types/users';
import { getGamesByWeek } from '../../db/espn/reads';
import { getAllUsersWeekPicks, getUserSeasonPicks } from '../../db/picks/picks';
import { getWeekGames, listSeasonWeekMetas } from '../../db/schedules/schedules';
import {
  getSeasonScoringInputs,
  getWeekDues,
  isRegularSeasonFinal,
  isResultsWeekAvailable,
  scoreWeek,
  wasActiveAt,
  type SeasonScoringInputs,
} from './weekly-scoring';

export async function getPublishedPlayoffRounds(year: string) {
  const weeks = await listSeasonWeekMetas(Resource.SchedulesTable.name, year, '3');
  return weeks
    .flatMap((meta) => {
      const number = getPlayoffRoundNumber(meta);
      return number && meta.is_published ? [{ number, meta }] : [];
    })
    .sort((a, b) => a.number - b.number);
}

export async function getPlayoffOpeningBalances(year: string, now: number, wildcard: WeekMetaRecord) {
  const weeks = (await listSeasonWeekMetas(Resource.SchedulesTable.name, year, '2'))
    .filter((week) => isResultsWeekAvailable(week, now))
    .sort((a, b) => Number(a.week) - Number(b.week));
  if (weeks.length !== 18 || weeks.some((week, index) => Number(week.week) !== index + 1)) return null;
  const season = await getSeasonScoringInputs(year, weeks, now);
  return isRegularSeasonFinal(season.inputs) ? buildPlayoffOpening(season, wildcard) : null;
}

export function buildPlayoffOpening({ inputs, roster }: SeasonScoringInputs, wildcard: WeekMetaRecord) {
  const closingWeek = inputs.at(-1);
  const excluded = new Set(wildcard.playoff_excluded_player_ids);
  const eligible = (closingWeek?.participants ?? []).filter((id) => !excluded.has(id));
  const scores = scoreRegularSeason(inputs.map(scoreWeek), eligible);
  return {
    balances: new Map(scores.map((row) => [row.playerId, row.openingPlayoffBucks])),
    names: new Map(inputs.flatMap((week) => week.archivedNames)),
    roster,
    dues: inputs.reduce((total, week) => total + getWeekDues(week), 0),
    archivedAwards: closingWeek?.meta.archived_scoring?.playoffAwards,
  };
}

export async function getPlayoffStandings(
  opening: ReturnType<typeof buildPlayoffOpening>,
  rounds: Awaited<ReturnType<typeof getPublishedPlayoffRounds>>,
  now: number,
) {
  const playerIds = new Set(opening.balances.keys());
  const inputs = await Promise.all(rounds.map(({ meta, number }) => getPublicRound(meta, number, now, playerIds)));
  const history = scorePlayoffs(opening.balances, inputs);
  let leaders: string[] = [];
  const superBowl = rounds.findIndex(({ number }) => number === 4);
  if (history.final && superBowl !== -1) {
    const deadline = getPlayoffDeadline(rounds[superBowl].meta, inputs[superBowl].games);
    const eligible = [...history.balances].filter(([id]) => {
      const user = opening.roster.get(id);
      return !user || wasActiveAt(user, deadline, true);
    });
    const maximum = Math.max(...eligible.map(([, balance]) => balance));
    leaders = eligible.filter(([, balance]) => balance === maximum).map(([id]) => id);
  }
  const awards = opening.archivedAwards
    ? new Map(opening.archivedAwards.map(({ playerId, amount }) => [playerId, amount]))
    : history.final
      ? playoffAwards(leaders, opening.dues)
      : null;
  return { history, inputs, awards, leaders };
}

export async function getPlayoffRoundGames(meta: WeekMetaRecord) {
  const { year, season_type, week } = meta;
  const [scheduled, espn] = await Promise.all([
    getWeekGames(Resource.SchedulesTable.name, year, season_type, week, true),
    getGamesByWeek(Resource.EspnGames.name, year, season_type, week, true),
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
    getAllUsersWeekPicks(Resource.PicksAccess.name, meta.year, meta.season_type, meta.week),
  ]);
  const started = new Set<string>();
  if (now >= getPlayoffDeadline(meta, games) + SUBMISSION_GRACE_PERIOD_MS) {
    for (const { gameId, startsAt, score } of games) {
      if (score || (startsAt && now >= Date.parse(startsAt))) started.add(gameId);
    }
  }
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

  const opening = await getPlayoffOpeningBalances(meta.year, now, wildcard);
  if (!opening) return { status: 'regular-season' };
  const balance = opening.balances.get(playerId);
  if (balance === undefined) return { status: 'ineligible' };
  if (round === 1) return { status: 'ready', balance };

  const previous = rounds.filter(({ number }) => number < round);
  if (previous.length !== round - 1) return { status: 'previous-round' };
  const [records, games] = await Promise.all([
    getUserSeasonPicks(Resource.PicksAccess.name, playerId, meta.year, '3', true),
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
