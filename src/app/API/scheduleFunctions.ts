import { WeekDetailSchema, WeeksListResponseSchema, type WeekDetail, type WeekMeta } from '@/types/schedules';
import { getRankDeadline, getRegularSeasonGames } from '@/types/regular-season-schedule';
import { getPlayoffDeadline, getPlayoffGames, getPlayoffRoundNumber } from '@/types/playoff-schedule';
import type { ScheduledMatchup, WeekLineup } from '@/types/submissions';
import type { TeamID } from '@/types/teams';

import { authedFetch } from './authedFetch';

export async function getPublishedWeekMetas(): Promise<WeekMeta[]> {
  const res = await authedFetch('/schedules');
  if (!res.ok) throw new Error(`GET /schedules failed: ${res.status}`);
  return WeeksListResponseSchema.parse(await res.json()).weeks.filter((week) => week.is_published);
}

// ── Generic week metas fetcher ───────────────────────────────────────────────

async function getWeekMetas(year: number, seasonType: string, includeFileDeadline = false): Promise<WeekMeta[]> {
  const params = new URLSearchParams({ year: String(year), seasonType });
  if (includeFileDeadline) params.set('includeFileDeadline', 'true');
  const res = await authedFetch(`/schedules?${params}`);
  if (!res.ok) throw new Error(`GET /schedules failed: ${res.status}`);
  const data = WeeksListResponseSchema.parse(await res.json());
  return data.weeks
    .filter((w) => w.is_published && w.submission_closes_at)
    .sort((a, b) => parseInt(a.week, 10) - parseInt(b.week, 10));
}

async function getWeekDetail(weekMeta: WeekMeta): Promise<WeekDetail> {
  const { year, season_type, week } = weekMeta;
  const res = await authedFetch(`/schedules/${year}/${season_type}/${week}`);
  if (!res.ok) throw new Error(`GET /schedules/${year}/${season_type}/${week} failed: ${res.status}`);
  return WeekDetailSchema.parse(await res.json());
}

// ── Regular season ───────────────────────────────────────────────────────────

export const getRegularSeasonWeekMetas = (year: number) => getWeekMetas(year, '2', true);

function weekDetailToWeekLineup(detail: WeekDetail): WeekLineup | null {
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
  };
}

export async function getWeekLineup(weekMeta: WeekMeta): Promise<WeekLineup | null> {
  const detail = await getWeekDetail(weekMeta);
  return weekDetailToWeekLineup(detail);
}

// ── Playoffs ─────────────────────────────────────────────────────────────────

export async function getPlayOffsWeekMetas(year: number) {
  return (await getWeekMetas(year, '3')).filter((week) => getPlayoffRoundNumber(week) !== null);
}

export type PlayoffWageableGame = {
  gameId: string;
  away: TeamID;
  home: TeamID;
  spread: number;
};

export async function getPlayOffsWeekGames(weekMeta: WeekMeta) {
  const detail = await getWeekDetail(weekMeta);
  const games = getPlayoffGames(
    detail.games,
    detail.games.flatMap((game) => (game.espn ? [game.espn] : [])),
  );
  const closed = Date.now() >= getPlayoffDeadline(detail.meta, games) || games.some(({ score }) => score !== null);
  const wagerableGames: PlayoffWageableGame[] = games.map(({ gameId, matchup: [away, home], homeSpread }) => ({
    gameId,
    away,
    home,
    spread: homeSpread,
  }));
  return { closed, games: wagerableGames, hasConfirmedMatchups: games.every(({ startsAt }) => startsAt !== null) };
}
