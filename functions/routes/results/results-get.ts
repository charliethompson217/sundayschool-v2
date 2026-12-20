import { Resource } from 'sst';

import { scoreRegularSeasonWeek } from '@/types/regular-season-scoring';
import type { WeeklyResultsResponse } from '@/types/results';
import { getWeekMeta } from '../../db/schedules/schedules';
import { getAllUsers } from '../../db/users/users';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams } from '../../utils/http';
import { getWeeklyScoringInputs, isResultsWeekAvailable } from './weekly-scoring';

export const handler = withAuth(async (event, user) => {
  if (!user.isPlayer && !user.isAdmin) return json(403, { error: 'Results are available to pool members' });
  const path = parsePathParams(event, 'year', 'week');
  if (!path.ok) return path.response;
  const { year, week } = path.params;
  const now = Date.now();
  const meta = await getWeekMeta(Resource.SchedulesTable.name, year, '2', week);
  if (!isResultsWeekAvailable(meta, now)) {
    return json(404, { error: 'Results are not available for this week' });
  }

  const [{ games, submissions, rankVisible, archivedNames }, users] = await Promise.all([
    getWeeklyScoringInputs(meta, now),
    getAllUsers(Resource.UsersTable.name),
  ]);
  const scores = scoreRegularSeasonWeek(games, submissions);
  const names = new Map([...users.map((player) => [player.id, player.username] as const), ...archivedNames]);
  return json(200, {
    rankComplete: scores.rankComplete,
    rankVisible,
    players: scores.players.map((player) => ({ ...player, name: names.get(player.playerId) ?? player.playerId })),
  } satisfies WeeklyResultsResponse);
});
