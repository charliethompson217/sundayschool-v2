import { queryOptions } from '@tanstack/react-query';

import { keys } from './queryKeys';
import { WeekDetailSchema, WeeksListResponseSchema, type WeekDetail, type WeekMeta } from '@/types/schedules';
import { getRankDeadline, getRegularSeasonGames } from '@/types/regular-season-schedule';
import { getPlayoffDeadline, getPlayoffGames } from '@/types/playoff-schedule';
import type { ScheduledMatchup, WeekLineup } from '@/types/submissions';
import type { TeamID } from '@/types/teams';

import { authedFetch } from './authedFetch';

export async function getPublishedWeekMetas(signal?: AbortSignal): Promise<WeekMeta[]> {
  const res = await authedFetch('/schedules?publishedOnly=true', { signal });
  if (!res.ok) throw new Error(`GET /schedules failed: ${res.status}`);
  return WeeksListResponseSchema.parse(await res.json()).weeks.filter((week) => week.is_published);
}

export async function getRegularSeasonWeekMetas(year: string, signal?: AbortSignal): Promise<WeekMeta[]> {
  const params = new URLSearchParams({ year, seasonType: '2', includeFileDeadline: 'true', publishedOnly: 'true' });
  const res = await authedFetch(`/schedules?${params}`, { signal });
  if (!res.ok) throw new Error(`GET /schedules failed: ${res.status}`);
  return WeeksListResponseSchema.parse(await res.json()).weeks;
}

export async function getScheduleWeekDetail(
  year: string,
  seasonType: string,
  week: string,
  signal?: AbortSignal,
): Promise<WeekDetail> {
  const res = await authedFetch(`/schedules/${year}/${seasonType}/${week}`, { signal });
  if (!res.ok) throw new Error(`GET /schedules/${year}/${seasonType}/${week} failed: ${res.status}`);
  return WeekDetailSchema.parse(await res.json());
}

// ── Regular season ───────────────────────────────────────────────────────────

export function weekDetailToWeekLineup(detail: WeekDetail): WeekLineup | null {
  const { meta, games } = detail;

  const regularGames = getRegularSeasonGames(
    games,
    games.flatMap((game) => (game.espn ? [game.espn] : [])),
  );
  const rankDeadline = getRankDeadline(regularGames, meta.submission_closes_at);
  if (!Number.isFinite(rankDeadline)) return null;
  const kickoff = new Date(rankDeadline).toISOString();
  const scheduledMatchups: ScheduledMatchup[] = regularGames.flatMap(({ gameId, matchup, gameType, startsAt }) =>
    matchup && startsAt ? [{ gameId, matchup, gameType, startsAt }] : [],
  );
  if (scheduledMatchups.length === 0) return null;

  return {
    week: parseInt(meta.week, 10),
    kickoff,
    scheduledMatchups,
    rankLineupVersion: meta.rank_lineup_version,
  };
}

export type PlayoffWageableGame = {
  gameId: string;
  away: TeamID;
  home: TeamID;
  spread: number;
};

export function weekDetailToPlayoffGames(detail: WeekDetail) {
  const games = getPlayoffGames(
    detail.games,
    detail.games.flatMap((game) => (game.espn ? [game.espn] : [])),
  );
  const deadline = getPlayoffDeadline(detail.meta, games);
  const hasScores = games.some(({ score }) => score !== null);
  const wagerableGames: PlayoffWageableGame[] = games.map(({ gameId, matchup: [away, home], homeSpread }) => ({
    gameId,
    away,
    home,
    spread: homeSpread,
  }));
  return {
    deadline,
    hasScores,
    games: wagerableGames,
    hasConfirmedMatchups: games.every(({ startsAt }) => startsAt !== null),
  };
}

export const publishedSchedulesQuery = queryOptions({
  queryKey: keys.publishedSchedules,
  queryFn: ({ signal }) => getPublishedWeekMetas(signal),
  refetchInterval: 60_000,
});

export const fileDeadlinesQuery = (year: string) =>
  queryOptions({
    queryKey: keys.fileDeadlines(year),
    queryFn: ({ signal }) => getRegularSeasonWeekMetas(year, signal),
    refetchInterval: 60_000,
  });

export const weekDetailQuery = (year: string, seasonType: string, week: string) =>
  queryOptions({
    queryKey: keys.weekDetail(year, seasonType, week),
    queryFn: ({ signal }) => getScheduleWeekDetail(year, seasonType, week, signal),
  });
