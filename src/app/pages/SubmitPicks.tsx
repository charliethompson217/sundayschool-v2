import { useEffect } from 'react';
import { Alert, Group, Loader, SegmentedControl, Select, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';

import PlayOffs from '@/components/submissions/PlayOffs';
import RegularSeason from '@/components/submissions/RegularSeason';
import { getPublishedWeekMetas } from '@/app/API/scheduleFunctions';
import { useAuth } from '@/app/context/auth/useAuth';
import { isWeekClosed, isWeekNotYetOpen } from '@/components/submissions/weekUtils';
import { getPlayoffRoundNumber } from '@/types/playoff-schedule';
import type { PickKind } from '@/types/submissions';

const phases: { label: string; value: PickKind }[] = [
  { label: 'Regular Season', value: 'regular' },
  { label: 'Playoffs', value: 'playoff' },
];

export default function SubmitPicksRoute() {
  const { refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedWeek = searchParams.get('week');

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [selectedWeek]);

  useEffect(() => {
    function refreshStatus() {
      void refreshUser();
    }

    refreshStatus();
    window.addEventListener('focus', refreshStatus);
    return () => window.removeEventListener('focus', refreshStatus);
  }, [refreshUser]);

  const schedule = useQuery({
    queryKey: ['publishedSchedules'],
    queryFn: getPublishedWeekMetas,
    refetchInterval: 60_000,
  });

  if (schedule.isPending) return <Loader aria-label="Loading seasons" />;
  if (schedule.isError && !schedule.data) return <Alert color="red">Failed to load the schedule.</Alert>;

  const weeks = schedule.data.filter(
    (week) => week.submission_closes_at && (week.kind === 'regular' || getPlayoffRoundNumber(week) !== null),
  );
  const years = [...new Set(weeks.map((week) => week.year))].sort((a, b) => Number(b) - Number(a));
  const requestedYear = searchParams.get('year');
  const year = years.find((option) => option === requestedYear) ?? years[0];
  if (!year) {
    return (
      <Stack>
        <Title order={1}>Submit Picks</Title>
        <Text c="dimmed">No schedule has been published yet.</Text>
      </Stack>
    );
  }

  const yearWeeks = weeks.filter((week) => week.year === year);
  const availablePhases = phases.filter((phase) => yearWeeks.some((week) => week.kind === phase.value));
  const requestedPhase = searchParams.get('phase');
  const openPhase = availablePhases.find(({ value }) =>
    yearWeeks.some((week) => week.kind === value && !isWeekClosed(week) && !isWeekNotYetOpen(week)),
  );
  const phase =
    availablePhases.find((option) => option.value === requestedPhase)?.value ??
    openPhase?.value ??
    availablePhases.at(-1)?.value ??
    'regular';
  const weekLink = (week: string) => `?${new URLSearchParams({ year, phase, week })}`;
  const listLink = `?${new URLSearchParams({ year, phase })}`;
  const week = requestedYear === year && requestedPhase === phase ? selectedWeek : null;

  return (
    <Stack gap="lg">
      <Title order={1}>Submit Picks</Title>
      {!week && (
        <Group gap="sm" align="end">
          <Select
            label="Season"
            value={year}
            data={years}
            onChange={(value) => value && setSearchParams({ year: value })}
            allowDeselect={false}
            w={100}
          />
          {availablePhases.length > 1 && (
            <SegmentedControl
              aria-label="Season phase"
              value={phase}
              data={availablePhases}
              onChange={(value) => setSearchParams({ year, phase: value })}
              style={{ maxWidth: '100%' }}
            />
          )}
        </Group>
      )}
      {phase === 'regular' ? (
        <RegularSeason key={year} year={Number(year)} week={week} listLink={listLink} weekLink={weekLink} />
      ) : (
        <PlayOffs key={year} year={Number(year)} week={week} listLink={listLink} weekLink={weekLink} />
      )}
    </Stack>
  );
}
