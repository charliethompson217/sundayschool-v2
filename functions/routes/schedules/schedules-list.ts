import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { Resource } from 'sst';

import { withAuth } from '../../utils/auth/cognito-auth';
import { getWeekGames, listAllWeekMetas, listSeasonWeekMetas } from '../../db/schedules/schedules';
import { getGamesByWeek } from '../../db/espn/reads';
import { getRegularGameType } from '@/types/regular-season-schedule';
import type { User } from '@/types/users';
import { json } from '../../utils/http';
import type { WeekMetaRecord } from '@/types/schedules';

// GET /schedules?year=&seasonType=
//
// Required: nothing
// Optional: year → filters by year (requires a scan if seasonType is absent)
// Optional: seasonType → requires year; uses GSI1 for efficient lookup
//
// Non-admin users only receive weeks where is_published = true.
export const handler = withAuth(async (event: APIGatewayProxyEventV2, user: User) => {
  const { year, seasonType, includeFileDeadline } = event.queryStringParameters ?? {};
  const tableName = Resource.SchedulesTable.name;

  let weeks: WeekMetaRecord[];

  if (year && seasonType) {
    weeks = await listSeasonWeekMetas(tableName, year, seasonType);
  } else {
    weeks = await listAllWeekMetas(tableName);
    if (year) {
      weeks = weeks.filter((w) => w.year === year);
    }
  }

  if (!user.isAdmin) {
    weeks = weeks.filter((w) => w.is_published).map(({ playoff_excluded_player_ids: _, ...week }) => week);
  }

  const now = Date.now();
  const withDeadlines =
    includeFileDeadline === 'true' && year && seasonType === '2'
      ? await Promise.all(
          weeks.map(async (week) => {
            const espn = await getGamesByWeek(Resource.EspnGames.name, year, seasonType, week.week);
            const upcoming = espn.filter((game) => Date.parse(game.start_time) > now);
            if (upcoming.length === 0) return week;
            const schedule = await getWeekGames(tableName, year, seasonType, week.week);
            const fileIds = new Set(
              schedule.filter((game) => getRegularGameType(game) === 'file').map((game) => game.game_id),
            );
            const deadline = Math.max(
              ...upcoming.filter((game) => fileIds.has(game.game_id)).map((game) => Date.parse(game.start_time)),
            );
            return Number.isFinite(deadline)
              ? { ...week, file_submission_closes_at: new Date(deadline).toISOString() }
              : week;
          }),
        )
      : weeks;
  return json(200, { weeks: withDeadlines, count: weeks.length });
});
