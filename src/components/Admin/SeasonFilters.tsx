import { Group, Select } from '@mantine/core';

import { seasonTypes, seasonYears } from './useScheduleFilter';

interface SeasonFiltersProps {
  filter: { year: string; seasonType: string };
  onChange: (filter: { year: string; seasonType: string }) => void;
}

export default function SeasonFilters({ filter, onChange }: SeasonFiltersProps) {
  const years = [...new Set([...seasonYears, filter.year])].sort((a, b) => Number(b) - Number(a));

  return (
    <Group gap="sm" align="end">
      <Select
        label="Season"
        value={filter.year}
        onChange={(year) => year && onChange({ ...filter, year })}
        data={years}
        w={100}
        allowDeselect={false}
      />
      <Select
        label="Phase"
        value={filter.seasonType}
        onChange={(seasonType) => seasonType && onChange({ ...filter, seasonType })}
        data={seasonTypes}
        w={156}
        allowDeselect={false}
      />
    </Group>
  );
}
