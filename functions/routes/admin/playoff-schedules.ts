import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { Resource } from 'sst';

import type { ScheduleGameRecord, WeekMetaRecord } from '@/types/schedules';
import { getGamesByWeek } from '../../db/espn/reads';
import { configurePlayoffWeek, savePlayoffWeek } from '../../db/schedules/playoffs';
import { getWeekGames } from '../../db/schedules/schedules';
import { json } from '../../utils/http';

export async function writePlayoffSchedule(
  meta: WeekMetaRecord,
  games: ScheduleGameRecord[],
  previous: WeekMetaRecord | null,
) {
  if (previous?.is_published) return json(409, { error: 'Published playoff schedules and spreads are locked.' });
  const table = Resource.SchedulesTable.name;
  const { year, season_type, week } = meta;
  const [espn, previousGames] = await Promise.all([
    meta.is_published ? getGamesByWeek(Resource.EspnGames.name, year, season_type, week) : [],
    previous ? getWeekGames(table, year, season_type, week, true) : [],
  ]);
  const configured = configurePlayoffWeek(meta, games, espn);
  if (!configured.ok) return json(422, { error: configured.error });
  try {
    await savePlayoffWeek(table, configured.meta, configured.games, previous, previousGames);
  } catch (error) {
    if (error instanceof TransactionCanceledException) {
      return json(409, { error: 'This playoff schedule changed. Reload it and try again.' });
    }
    throw error;
  }
  return json(previous ? 200 : 201, { meta: configured.meta, games: configured.games });
}
