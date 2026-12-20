import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { Link } from 'react-router-dom';

import { formatScheduleDate, getWeekLabel } from '@/components/shared/scheduleDisplay';
import classes from '@/components/shared/ScheduleLink.module.css';
import type { WeekMeta } from '@/types/schedules';

interface Props {
  meta: WeekMeta;
  to: string;
}

export default function ScheduleWeekCard({ meta, to }: Props) {
  return (
    <Paper component={Link} to={to} className={classes.link} withBorder p="md" radius="md">
      <Stack gap="xs">
        <Group justify="space-between" gap="xs">
          <Text fw={700}>{getWeekLabel(meta)}</Text>
          <Group gap="xs" wrap="nowrap">
            <Badge size="sm" variant="light" color={meta.is_published ? 'green' : 'yellow'}>
              {meta.is_published ? 'Published' : 'Draft'}
            </Badge>
            <IconChevronRight size={16} aria-hidden="true" />
          </Group>
        </Group>
        {meta.submission_opens_at || meta.submission_closes_at ? (
          <Stack gap={2}>
            {meta.submission_opens_at && (
              <Text size="xs" c="dimmed">
                Opens {formatScheduleDate(meta.submission_opens_at)}
              </Text>
            )}
            {meta.submission_closes_at && (
              <Text size="xs" c="dimmed">
                Closes {formatScheduleDate(meta.submission_closes_at)}
              </Text>
            )}
          </Stack>
        ) : (
          <Text size="xs" c="dimmed">
            No submission window set
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
