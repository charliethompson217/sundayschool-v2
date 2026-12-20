import { Resource } from 'sst';

import { getRankDeadline, getRegularSeasonGames } from '@/types/regular-season-schedule';
import type { WeekMetaRecord, ScheduleGameRecord } from '@/types/schedules';
import type { User } from '@/types/users';
import type { EspnGameRecord } from '@/types/espn';
import type { PicksRecord } from '@/types/submissions';
import { groupByWeek } from '../../db/client';
import { getGamesByWeek, getGamesBySeason } from '../../db/espn/reads';
import { getAllUsersWeekPicks, getAllUsersSeasonPicks } from '../../db/picks/picks';
import { filterPlayerPicks, getPicksRoster } from '../../db/picks/player-picks';
import { getWeekGames, getSeasonScheduleGames } from '../../db/schedules/schedules';

export function isResultsWeekAvailable(meta: WeekMetaRecord | null, now: number): meta is WeekMetaRecord {
  return meta !== null && meta.is_published && now >= Date.parse(meta.submission_closes_at);
}

export async function getWeeklyScoringInputs(meta: WeekMetaRecord, now: number) {
  const { year, season_type: seasonType, week } = meta;
  const [scheduled, espn, records, roster] = await Promise.all([
    getWeekGames(Resource.SchedulesTable.name, year, seasonType, week),
    getGamesByWeek(Resource.EspnGames.name, year, seasonType, week),
    getAllUsersWeekPicks(Resource.PicksTable.name, year, seasonType, week),
    getPicksRoster(),
  ]);
  return { ...scoreInputs(meta, now, roster, scheduled, espn, records), roster };
}

export async function getSeasonScoringInputs(year: string, weeks: readonly WeekMetaRecord[], now: number) {
  const [scheduled, espn, picks, roster] = await Promise.all([
    getSeasonScheduleGames(Resource.SchedulesTable.name, year, '2').then(groupByWeek),
    getGamesBySeason(Resource.EspnGames.name, year, '2').then(groupByWeek),
    getAllUsersSeasonPicks(Resource.PicksTable.name, year, '2').then(groupByWeek),
    getPicksRoster(),
  ]);
  const inputs = weeks.map((meta) =>
    scoreInputs(
      meta,
      now,
      roster,
      scheduled.get(meta.week) ?? [],
      espn.get(meta.week) ?? [],
      picks.get(meta.week) ?? [],
    ),
  );
  return { inputs, roster };
}

function scoreInputs(
  meta: WeekMetaRecord,
  now: number,
  roster: ReadonlyMap<string, User>,
  scheduled: ScheduleGameRecord[],
  espn: EspnGameRecord[],
  records: PicksRecord[],
) {
  const games = getRegularSeasonGames(scheduled, espn);
  const hasStarted = (game: (typeof games)[number]) => game.winner !== null || now >= Date.parse(game.startsAt ?? '');
  const rankVisible =
    now >= getRankDeadline(games, meta.submission_closes_at) &&
    games.some((game) => game.gameType === 'rank' && hasStarted(game));
  const visibleFileIds = new Set(
    games.filter((game) => game.gameType === 'file' && hasStarted(game)).map((game) => game.gameId),
  );
  const visible = filterPlayerPicks(records, roster).flatMap((record) => {
    if (record.kind !== 'regular') return [];
    const rankedPicks = rankVisible ? record.picks.rankedPicks : [];
    const filedPicks = record.picks.filedPicks.filter((pick) => visibleFileIds.has(pick.gameId));
    if (!rankedPicks.length && !filedPicks.length) return [];
    return [{ playerId: record.userId, username: record.archived_username, picks: { rankedPicks, filedPicks } }];
  });
  const submissions = Object.fromEntries(visible.map(({ playerId, picks }) => [playerId, picks]));
  const archivedNames = visible.flatMap(({ playerId, username }) => (username ? [[playerId, username] as const] : []));
  return { games, submissions, rankVisible, archivedNames };
}
