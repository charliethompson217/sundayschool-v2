import { Resource } from 'sst';

import type { PlayoffBudgetResponse } from '@/types/results';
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
  if (!user.isPlayer) return json(200, { status: 'ineligible' } satisfies PlayoffBudgetResponse);
  return json(200, await getPlayoffBudget(meta, user.id, Date.now()));
});
