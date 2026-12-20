import { useState } from 'react';

import { Loader, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';

import PlayOffs from '@/components/submissions/PlayOffs';
import RegularSeason from '@/components/submissions/RegularSeason';
import { getPublishedWeekMetas } from '@/app/API/scheduleFunctions';
import { getPlayoffRoundNumber } from '@/types/playoff-schedule';
import type { PickKind } from '@/types/submissions';

export default function SubmitPicksRoute() {
  const [weekSelected, setWeekSelected] = useState(false);
  const [year, setYear] = useState<number | null>(null);

  const {
    data: schedules,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['publishedSchedules'],
    queryFn: getPublishedWeekMetas,
    refetchInterval: 60_000,
  });

  const [view, setView] = useState<PickKind | null>(null);
  const years = [...new Set(schedules?.map((week) => Number(week.year)))].sort((a, b) => b - a);
  const resolvedYear = year ?? years[0];

  const hasPlayoffs = schedules?.some(
    (week) => Number(week.year) === resolvedYear && week.kind === 'playoff' && getPlayoffRoundNumber(week) !== null,
  );
  const resolvedView: PickKind = view ?? (hasPlayoffs ? 'playoff' : 'regular');

  function handleViewChange(v: string) {
    setView(v as PickKind);
    setWeekSelected(false);
  }

  function handleYearChange(v: string) {
    setYear(Number(v));
    setView(null);
    setWeekSelected(false);
  }

  if (isLoading) {
    return <Loader />;
  }

  if (isError) {
    return <Text c="red">Failed to load season info. Please try again.</Text>;
  }
  if (!resolvedYear) return <Text c="dimmed">No published schedule is available.</Text>;

  return (
    <Stack gap="lg">
      {!weekSelected && (
        <>
          <Select
            label="Year"
            value={String(resolvedYear)}
            onChange={(value) => value && handleYearChange(value)}
            data={years.map((availableYear) => ({
              label: String(availableYear),
              value: String(availableYear),
            }))}
            allowDeselect={false}
          />
          <SegmentedControl
            value={resolvedView}
            onChange={handleViewChange}
            data={[
              { label: 'Regular Season', value: 'regular' },
              { label: 'Playoffs', value: 'playoff' },
            ]}
            size="sm"
            fullWidth
          />
        </>
      )}
      {resolvedView === 'regular' ? (
        <RegularSeason key={resolvedYear} year={resolvedYear} onSelectionChange={setWeekSelected} />
      ) : (
        <PlayOffs key={resolvedYear} year={resolvedYear} onSelectionChange={setWeekSelected} />
      )}
    </Stack>
  );
}
