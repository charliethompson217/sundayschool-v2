import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { Resource } from 'sst';

import { withAuth } from '../../utils/auth/cognito-auth';
import { getSeasonScheduleGames, listAllWeekMetas, listSeasonWeekMetas } from '../../db/schedules/schedules';
import { groupByWeek } from '../../db/client';
import { getGamesBySeason } from '../../db/espn/reads';
import { getRegularSeasonGames } from '@/types/regular-season-schedule';
import type { User } from '@/types/users';
import { json } from '../../utils/http';
import type { WeekMetaRecord } from '@/types/schedules';

// GET /schedules?year=&seasonType=
//
// Required: nothing
// Optional: year → filters the season index when seasonType is absent
// Optional: seasonType → requires year; uses GSI1 for efficient lookup
//
// Non-admin users only receive weeks where is_published = true.
export const handler = withAuth(async (event: APIGatewayProxyEventV2, user: User) => {
  const { year, seasonType, includeFileDeadline, publishedOnly } = event.queryStringParameters ?? {};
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

  if (!user.isAdmin || publishedOnly === 'true') {
    weeks = weeks.filter((w) => w.is_published).map(({ playoff_excluded_player_ids: _, ...week }) => week);
  }

  if (includeFileDeadline === 'true' && year && seasonType === '2' && weeks.length > 0) {
    const now = Date.now();
    const [games, scheduled] = await Promise.all([
      getGamesBySeason(Resource.EspnGames.name, year, seasonType),
      getSeasonScheduleGames(tableName, year, seasonType),
    ]);
    const espnByWeek = groupByWeek(games);
    const scheduleByWeek = groupByWeek(scheduled);
    weeks = weeks.map((week) => {
      const deadline = Math.max(
        ...getRegularSeasonGames(scheduleByWeek.get(week.week) ?? [], espnByWeek.get(week.week) ?? [])
          .filter(({ gameType, winner }) => gameType === 'file' && winner === null)
          .map(({ startsAt }) => Date.parse(startsAt ?? ''))
          .filter((kickoff) => kickoff > now),
      );
      return Number.isFinite(deadline)
        ? { ...week, file_submission_closes_at: new Date(deadline).toISOString() }
        : week;
    });
  }
  return json(200, { weeks: weeks.map(({ archived_scoring: _, ...week }) => week), count: weeks.length });
});
