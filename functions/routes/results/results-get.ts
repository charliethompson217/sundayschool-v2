import { Resource } from 'sst';

import type { WeeklyResultsResponse } from '@/types/results';
import { getWeekMeta } from '../../db/schedules/schedules';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams } from '../../utils/http';
import { getWeeklyAwards, getWeeklyScoringInputs, isResultsWeekAvailable, scoreWeek } from './weekly-scoring';

export const handler = withAuth(async (event, user) => {
  if (!user.isPlayer && !user.isAdmin) return json(403, { error: 'Results are available to pool members' });
  const path = parsePathParams(event, 'year', 'week');
  if (!path.ok) return path.response;
  const { year, week } = path.params;
  const now = Date.now();
  const meta = await getWeekMeta(Resource.SchedulesTable.name, year, '2', week, true);
  if (!isResultsWeekAvailable(meta, now)) {
    return json(404, { error: 'Results are not available for this week' });
  }

  const input = await getWeeklyScoringInputs(meta, now);
  const { rankVisible, archivedNames, roster } = input;
  const scores = scoreWeek(input);
  const awards = getWeeklyAwards(input, scores);
  const names = new Map(archivedNames);
  return json(200, {
    rankComplete: scores.rankComplete,
    rankVisible,
    players: scores.players.map((player) => ({
      ...player,
      name: names.get(player.playerId) ?? roster.get(player.playerId)?.username ?? player.playerId,
      payout: awards ? (awards.get(player.playerId) ?? 0) : null,
    })),
  } satisfies WeeklyResultsResponse);
});
