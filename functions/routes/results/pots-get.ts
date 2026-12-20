import { Resource } from 'sst';

import { playoffPot, REGULAR_SEASON_WEEKS, weeklyPot, WEEKLY_DUES } from '@/types/payouts';
import type { PotsResponse } from '@/types/results';
import { getPicksRoster } from '../../db/picks/player-picks';
import { listSeasonWeekMetas } from '../../db/schedules/schedules';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams } from '../../utils/http';
import { getSeasonScoringInputs, getWeekDues, isResultsWeekAvailable } from './weekly-scoring';

export const handler = withAuth(async (event, user) => {
  if (!user.isPlayer && !user.isAdmin) return json(403, { error: 'Pots are available to pool members' });
  const path = parsePathParams(event, 'year');
  if (!path.ok) return path.response;

  const { year } = path.params;
  const weeks = (await listSeasonWeekMetas(Resource.SchedulesTable.name, year, '2'))
    .filter(({ week, submission_closes_at }) => {
      const number = Number(week);
      return (
        Number.isInteger(number) &&
        number >= 1 &&
        number <= REGULAR_SEASON_WEEKS &&
        Number.isFinite(Date.parse(submission_closes_at))
      );
    })
    .sort((a, b) => Number(a.week) - Number(b.week));
  const now = Date.now();
  const elapsed = weeks.filter(({ submission_closes_at }) => Date.parse(submission_closes_at) <= now);
  const visible = elapsed.filter((week) => isResultsWeekAvailable(week, now));
  const upcoming = weeks.find((week) => week.is_published && Date.parse(week.submission_closes_at) > now);
  const { inputs, roster } = visible.length
    ? await getSeasonScoringInputs(year, visible, now)
    : { inputs: [], roster: await getPicksRoster() };
  const activeDues = [...roster.values()].filter(({ isPlayer, isActive }) => isPlayer && isActive).length * WEEKLY_DUES;
  const lastWeek = inputs.at(-1);
  const weekly = upcoming
    ? { week: upcoming.week, projected: true, ...weeklyPot(activeDues) }
    : lastWeek
      ? { week: lastWeek.meta.week, projected: false, ...weeklyPot(getWeekDues(lastWeek)) }
      : null;

  const collected = inputs.reduce((total, week) => total + getWeekDues(week), 0);
  // Draft weeks also carry ESPN deadlines, which tell us when the regular season has ended.
  const remaining = elapsed.length < weeks.length ? REGULAR_SEASON_WEEKS - Number(elapsed.at(-1)?.week ?? 0) : 0;
  return json(200, {
    weekly,
    playoff: { amount: playoffPot(collected + remaining * activeDues), projected: remaining > 0 },
  } satisfies PotsResponse);
});
