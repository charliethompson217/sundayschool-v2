import { Resource } from 'sst';

import { scoreSeasonFromSubmissions } from '@/types/regular-season-scoring';
import type { SeasonLeaderboardResponse } from '@/types/results';
import { getPicksRoster } from '../../db/picks/player-picks';
import { listSeasonWeekMetas } from '../../db/schedules/schedules';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams } from '../../utils/http';
import { getWeeklyScoringInputs, isResultsWeekAvailable } from './weekly-scoring';

export const handler = withAuth(async (event, user) => {
  if (!user.isPlayer && !user.isAdmin) return json(403, { error: 'Results are available to pool members' });
  const path = parsePathParams(event, 'year');
  if (!path.ok) return path.response;
  const now = Date.now();
  const seasonWeeks = await listSeasonWeekMetas(Resource.SchedulesTable.name, path.params.year, '2');
  const visibleWeeks = seasonWeeks
    .filter((week) => isResultsWeekAvailable(week, now))
    .sort((a, b) => Number(a.week) - Number(b.week));
  if (visibleWeeks.length === 0) return json(200, { players: [] } satisfies SeasonLeaderboardResponse);

  const roster = await getPicksRoster();
  const weeks = await Promise.all(visibleWeeks.map((week) => getWeeklyScoringInputs(week, now, roster)));
  const standings = scoreSeasonFromSubmissions(weeks);
  const names = new Map(weeks.flatMap((week) => week.archivedNames));
  let place = 1;
  const players = standings.map((player, index) => {
    if (index > 0 && standings[index - 1].rankPoints !== player.rankPoints) place = index + 1;
    return {
      ...player,
      name: names.get(player.playerId) ?? roster.get(player.playerId)?.username ?? player.playerId,
      place,
    };
  });
  return json(200, { players } satisfies SeasonLeaderboardResponse);
});
