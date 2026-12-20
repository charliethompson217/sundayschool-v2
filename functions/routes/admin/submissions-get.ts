import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { Resource } from 'sst';

import { withAdmin } from '../../utils/auth/cognito-auth';
import { getAllUsersWeekPicks } from '../../db/picks/picks';
import { filterPlayerPicks, getPicksRoster } from '../../db/picks/player-picks';
import { json, parsePathParams } from '../../utils/http';

// GET /admin/submissions/{year}/{seasonType}/{week}
//
// Returns pool players' picks for the requested week, keyed by userId.
export const handler = withAdmin(async (event: APIGatewayProxyEventV2) => {
  const pathResult = parsePathParams(event, 'year', 'seasonType', 'week');
  if (!pathResult.ok) return pathResult.response;
  const { year, seasonType, week } = pathResult.params;

  const [records, roster] = await Promise.all([
    getAllUsersWeekPicks(Resource.PicksAccess.name, year, seasonType, week),
    getPicksRoster(),
  ]);
  const byUserId = Object.fromEntries(filterPlayerPicks(records, roster).map((record) => [record.userId, record]));

  return json(200, { submissions: byUserId });
});
