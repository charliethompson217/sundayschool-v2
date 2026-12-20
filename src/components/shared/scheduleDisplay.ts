import { getPlayoffRoundNumber } from '@/types/playoff-schedule';
import type { WeekMeta } from '@/types/schedules';

const playoffRoundNames = ['Wild Card', 'Divisional', 'Conference Championships', 'Super Bowl'];

export function getWeekLabel(meta: Pick<WeekMeta, 'kind' | 'week' | 'round_name'>) {
  const round = meta.kind === 'playoff' ? getPlayoffRoundNumber(meta) : null;
  return meta.round_name || (round ? playoffRoundNames[round - 1] : `Week ${meta.week}`);
}

export function formatScheduleDate(isoDate: string): string {
  return new Date(isoDate).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}
