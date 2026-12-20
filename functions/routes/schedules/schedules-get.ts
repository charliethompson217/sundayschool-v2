import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { Resource } from 'sst';

import { withAuth } from '../../utils/auth/cognito-auth';
import { buildGameItem, getWeekSchedule } from '../../db/schedules/schedules';
import { getGamesByWeek } from '../../db/espn/reads';
import type { User } from '@/types/users';
import { json, parsePathParams } from '../../utils/http';
import type { ScheduleGameRecord } from '@/types/schedules';
import { indexEspnGames } from '@/types/espn';

// GET /schedules/{year}/{seasonType}/{week}
//
// Returns the week's META item, its configured games, and any matching ESPN
// game data keyed by game_id. Non-admin users cannot see unpublished weeks.
export const handler = withAuth(async (event: APIGatewayProxyEventV2, user: User) => {
  const pathResult = parsePathParams(event, 'year', 'seasonType', 'week');
  if (!pathResult.ok) return pathResult.response;
  const { year, seasonType, week } = pathResult.params;

  const schedulesTable = Resource.SchedulesTable.name;
  const espnTable = Resource.EspnGames.name;

  const schedule = await getWeekSchedule(schedulesTable, year, seasonType, week);
  if (!schedule || (!user.isAdmin && !schedule.meta.is_published)) {
    return json(404, { error: 'Week not found' });
  }

  const { meta, games: scheduleGames } = schedule;
  const espnGames = await getGamesByWeek(espnTable, year, seasonType, week);
  const espnByGameId = indexEspnGames(espnGames);
  if (user.isAdmin && meta.is_published && meta.kind === 'regular') {
    const configuredIds = new Set(scheduleGames.map(({ game_id }) => game_id));
    for (const gameId of espnByGameId.keys()) {
      if (!configuredIds.has(gameId)) {
        scheduleGames.push(
          buildGameItem(year, seasonType, week, {
            game_id: gameId,
            include_in_rank: false,
            include_in_file: false,
          }),
        );
      }
    }
  }

  const games = scheduleGames.map((g: ScheduleGameRecord) => ({
    ...g,
    espn: espnByGameId.get(g.game_id) ?? null,
  }));

  if (!user.isAdmin) delete meta.playoff_excluded_player_ids;
  const { archived_scoring: _, ...publicMeta } = meta;
  return json(200, { meta: publicMeta, games });
});
