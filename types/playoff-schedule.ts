import type { EspnGameRecord } from './espn';
import type { ScheduleGameRecord, WeekMeta } from './schedules';
import { MatchupSchema } from './teams';

export function getPlayoffRoundNumber(meta: Pick<WeekMeta, 'week' | 'round_name'>): number | null {
  if (['1', '2', '3'].includes(meta.week)) return Number(meta.week);
  if (meta.week === '5' || (meta.week === '4' && !/pro bowl/i.test(meta.round_name ?? ''))) return 4;
  return null;
}

export function getPlayoffRules(meta: WeekMeta) {
  const round = getPlayoffRoundNumber(meta);
  return {
    allowStraightBets: meta.allow_straight_bets !== false,
    parlayLegCount: meta.allow_parlay && (round === 1 || round === 2) ? (4 as const) : null,
  };
}

export function getPlayoffGames(scheduled: readonly ScheduleGameRecord[], espn: readonly EspnGameRecord[]) {
  const byId = new Map(espn.map((game) => [game.game_id, game]));
  return scheduled
    .flatMap((game) => {
      if (!game.is_wagerable || game.home_spread == null || !game.wager_matchup) return [];
      const feed = byId.get(game.game_id);
      const matchup = MatchupSchema.safeParse([feed?.away, feed?.home]).data;
      const [away, home] = game.wager_matchup;
      const sameOrder = matchup?.[0] === away && matchup[1] === home;
      const reversed = matchup?.[0] === home && matchup[1] === away;
      const score: [away: number, home: number] | null =
        (sameOrder || reversed) && feed?.completed && feed.away_score != null && feed.home_score != null
          ? reversed
            ? [feed.home_score, feed.away_score]
            : [feed.away_score, feed.home_score]
          : null;
      return [
        {
          gameId: game.game_id,
          matchup: game.wager_matchup,
          homeSpread: game.home_spread,
          startsAt: sameOrder || reversed ? (feed?.start_time ?? null) : null,
          score,
        },
      ];
    })
    .sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));
}

export type PlayoffGame = ReturnType<typeof getPlayoffGames>[number];

export function getPlayoffDeadline(meta: WeekMeta, games: readonly PlayoffGame[]) {
  return Math.min(
    Date.parse(meta.submission_closes_at),
    ...games.map(({ startsAt }) => (startsAt ? Date.parse(startsAt) : Number.POSITIVE_INFINITY)),
  );
}
