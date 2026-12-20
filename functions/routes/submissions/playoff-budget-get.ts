import { Resource } from 'sst';

import { getWeekMeta } from '../../db/schedules/schedules';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams } from '../../utils/http';
import { getPlayoffBudget } from '../results/playoff-season';

export const handler = withAuth(async (event, user) => {
  const path = parsePathParams(event, 'year', 'week');
  if (!path.ok) return path.response;
  const { year, week } = path.params;
  const meta = await getWeekMeta(Resource.SchedulesTable.name, year, '3', week, true);
  if (!meta?.is_published) return json(404, { error: 'Round not found' });
  return json(200, await getPlayoffBudget(meta, user, Date.now()));
});
