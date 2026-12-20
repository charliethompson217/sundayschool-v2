import { Alert, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core';

import SeasonFilters from './SeasonFilters';
import ScheduleWeekCard from './ScheduleWeekCard';
import { useScheduleFilter } from './useScheduleFilter';

export default function ScheduleWeekList() {
  const { filter, changeFilter, schedule, weeks } = useScheduleFilter('scheduleWeekList');
  const playoff = filter.seasonType === '3';

  return (
    <Stack gap="md">
      <SeasonFilters filter={filter} onChange={changeFilter} />
      {schedule.isError && !schedule.data ? (
        <Alert color="red">Failed to load the schedule.</Alert>
      ) : schedule.isPending ? (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm" aria-label="Loading schedule">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} height={110} radius="md" />
          ))}
        </SimpleGrid>
      ) : weeks.length === 0 ? (
        <Text c="dimmed">
          No {playoff ? 'playoff rounds' : 'regular season weeks'} have been imported for {filter.year}.
        </Text>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
          {weeks.map((meta) => (
            <ScheduleWeekCard
              key={meta.week}
              meta={meta}
              to={`?${new URLSearchParams({ year: meta.year, seasonType: meta.season_type, week: meta.week })}`}
            />
          ))}
        </SimpleGrid>
      )}
    </Stack>
  );
}
