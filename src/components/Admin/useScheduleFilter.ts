import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';

import { getScheduleWeeks } from '@/app/API/adminFunctions';

const now = new Date();
export const currentSeason = now.getFullYear() - (now.getMonth() < 2 ? 1 : 0);
export const seasonYears = Array.from({ length: 5 }, (_, index) => String(currentSeason - index));

export const seasonTypes = [
  { value: '2', label: 'Regular Season' },
  { value: '3', label: 'Playoffs' },
];

export function useScheduleFilter(storagePrefix: 'scheduleWeekList' | 'adminPicks') {
  const [params, setParams] = useSearchParams();
  const [saved] = useState(() => ({
    year: localStorage.getItem(`${storagePrefix}_year`),
    seasonType: localStorage.getItem(`${storagePrefix}_seasonType`),
  }));
  const year =
    [params.get('year'), saved.year].find((value) => value && /^\d{4}$/.test(value)) ?? String(currentSeason);
  const seasonType =
    seasonTypes.find(({ value }) => value === (params.get('seasonType') ?? saved.seasonType))?.value ?? '2';
  const filter = { year, seasonType };

  function changeFilter(next: typeof filter) {
    localStorage.setItem(`${storagePrefix}_year`, next.year);
    localStorage.setItem(`${storagePrefix}_seasonType`, next.seasonType);
    setParams(next);
  }

  const schedule = useQuery({
    queryKey: ['scheduleWeeks', filter],
    queryFn: () => getScheduleWeeks(filter),
  });
  const weeks = [...(schedule.data ?? [])].sort((a, b) => Number(a.week) - Number(b.week));

  return { params, setParams, filter, changeFilter, schedule, weeks };
}
