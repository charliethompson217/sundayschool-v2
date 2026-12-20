import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { Resource } from 'sst';

import { withAuth } from '../../utils/auth/cognito-auth';
import { getWeekMeta, getWeekGames } from '../../db/schedules/schedules';
import { getGamesByWeek } from '../../db/espn/reads';
import type { User } from '@/types/users';
import { json, parsePathParams } from '../../utils/http';
import type { ScheduleGameRecord } from '@/types/schedules';
import type { EspnGameRecord } from '@/types/espn';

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

  const meta = await getWeekMeta(schedulesTable, year, seasonType, week);
  if (!meta) {
    return json(404, { error: 'Week not found' });
  }

  if (!user.isAdmin && !meta.is_published) {
    return json(404, { error: 'Week not found' });
  }

  const [scheduleGames, espnGames] = await Promise.all([
    getWeekGames(schedulesTable, year, seasonType, week),
    getGamesByWeek(espnTable, year, seasonType, week),
  ]);

  const espnByGameId = new Map<string, EspnGameRecord>(espnGames.map((g) => [g.game_id, g]));

  const games = scheduleGames.map((g: ScheduleGameRecord) => ({
    ...g,
    espn: espnByGameId.get(g.game_id) ?? null,
  }));

  if (!user.isAdmin) delete meta.playoff_excluded_player_ids;
  return json(200, { meta, games });
});
