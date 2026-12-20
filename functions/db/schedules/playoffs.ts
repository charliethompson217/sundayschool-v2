import { randomUUID } from 'node:crypto';

import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

import type { EspnGameRecord } from '@/types/espn';
import { getPlayoffRoundNumber } from '@/types/playoff-schedule';
import type { ScheduleGameRecord, WeekMetaRecord } from '@/types/schedules';
import { MatchupSchema } from '@/types/teams';
import { getDocClient } from '../client';

export function configurePlayoffWeek(
  meta: WeekMetaRecord,
  games: ScheduleGameRecord[],
  espn: readonly EspnGameRecord[],
) {
  if (new Set(games.map((game) => game.game_id)).size !== games.length || games.length > 6) {
    return { ok: false, error: 'A playoff schedule must have at most six distinct games.' } as const;
  }
  const round = getPlayoffRoundNumber(meta);
  const settings = {
    ...meta,
    allow_straight_bets: round !== null,
    allow_parlay: round === 1 || round === 2,
    parlay_leg_count: 4,
    playoff_config_version: randomUUID(),
  };
  if (!meta.is_published) return { ok: true, meta: settings, games } as const;
  if (!round || espn.some((game) => game.week_text === 'Pro Bowl')) {
    return { ok: false, error: 'Only NFL playoff rounds can be published for betting.' } as const;
  }
  const wagerable = games.filter((game) => game.is_wagerable);
  const expectedGames = [6, 4, 2, 1][round - 1];
  if (wagerable.length !== expectedGames) {
    return { ok: false, error: `Mark all ${expectedGames} games as wagerable before publishing this round.` } as const;
  }
  const byId = new Map(espn.map((game) => [game.game_id, game]));
  const closeTime = Date.parse(meta.submission_closes_at);
  if (meta.submission_opens_at && Date.parse(meta.submission_opens_at) >= closeTime) {
    return { ok: false, error: 'Betting must open before it closes.' } as const;
  }
  const locked = new Map<string, ScheduleGameRecord>();
  for (const game of wagerable) {
    const feed = byId.get(game.game_id);
    const matchup = MatchupSchema.safeParse([feed?.away, feed?.home]).data;
    if (!matchup || matchup[0] === matchup[1] || game.home_spread == null || !feed) {
      return {
        ok: false,
        error: 'Each game needs a confirmed ESPN matchup and a home spread before publishing.',
      } as const;
    }
    if (!(closeTime <= Date.parse(feed.start_time))) {
      return { ok: false, error: 'Betting must close by kickoff of the first game.' } as const;
    }
    locked.set(game.game_id, { ...game, wager_matchup: matchup });
  }
  return { ok: true, meta: settings, games: games.map((game) => locked.get(game.game_id) ?? game) } as const;
}

/** Publish the line and matchup together. Only the exact draft that was read may be replaced. */
export async function savePlayoffWeek(
  table: string,
  meta: WeekMetaRecord,
  games: readonly ScheduleGameRecord[],
  previous: WeekMetaRecord | null,
  previousGames: readonly ScheduleGameRecord[],
) {
  const version = previous?.playoff_config_version;
  const gameKeys = new Set(games.map((game) => game.sk));
  await getDocClient().send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: table,
            Item: meta,
            ConditionExpression: previous
              ? `is_published = :draft AND ${version ? 'playoff_config_version = :version' : 'attribute_not_exists(playoff_config_version)'}`
              : 'attribute_not_exists(pk)',
            ExpressionAttributeValues: previous
              ? { ':draft': false, ...(version && { ':version': version }) }
              : undefined,
          },
        },
        ...games.map((game) => ({ Put: { TableName: table, Item: game } })),
        ...previousGames
          .filter((game) => !gameKeys.has(game.sk))
          .map((game) => ({
            Delete: { TableName: table, Key: { pk: game.pk, sk: game.sk } },
          })),
      ],
    }),
  );
}
