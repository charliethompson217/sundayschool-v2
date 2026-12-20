import { ActionIcon, Group, Select } from '@mantine/core';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';

export interface PeriodOption {
  value: string;
  label: string;
}

interface PeriodPickerProps {
  label: 'Week' | 'Round';
  options: PeriodOption[];
  value: string;
  onChange: (value: string) => void;
}

export default function PeriodPicker({ label, options, value, onChange }: PeriodPickerProps) {
  const index = options.findIndex((option) => option.value === value);
  const previous = index > 0 ? options[index - 1] : undefined;
  const next = index >= 0 ? options[index + 1] : undefined;

  return (
    <Group gap={4} align="end" wrap="nowrap" maw="100%" style={{ minWidth: 0 }}>
      <ActionIcon
        variant="default"
        size="input-sm"
        aria-label={`Previous ${label.toLowerCase()}`}
        title={previous?.label}
        disabled={!previous}
        onClick={() => previous && onChange(previous.value)}
      >
        <IconChevronLeft size={18} />
      </ActionIcon>
      <Select
        label={label}
        data={options}
        value={value}
        onChange={(selected) => selected && onChange(selected)}
        allowDeselect={false}
        w={label === 'Week' ? 112 : 204}
        style={{ minWidth: 0 }}
      />
      <ActionIcon
        variant="default"
        size="input-sm"
        aria-label={`Next ${label.toLowerCase()}`}
        title={next?.label}
        disabled={!next}
        onClick={() => next && onChange(next.value)}
      >
        <IconChevronRight size={18} />
      </ActionIcon>
    </Group>
  );
}
