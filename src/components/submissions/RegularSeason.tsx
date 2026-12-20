import { Badge, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconChevronRight, IconLock } from '@tabler/icons-react';

import RegularSeasonPicksForm from '@/components/submissions/RegularSeasonPicksForm';
import { getRegularSeasonWeekMetas } from '@/app/API/scheduleFunctions';
import { useRegularSeasonPicksSubmissions } from '@/app/hooks/useRegularSeasonPicksSubmissions';
import type { RegularSeasonPicksSubmission } from '@/types/submissions';
import type { WeekMeta } from '@/types/schedules';

import WeekListPage from './WeekListPage';
import { isWeekClosed, formatKickoff } from './weekUtils';

function isRegularWeekClosed(meta: WeekMeta) {
  return isWeekClosed(meta) && !(Date.parse(meta.file_submission_closes_at ?? '') > Date.now());
}

function RegularWeekRow({ meta, onClick }: { meta: WeekMeta; onClick: () => void }) {
  const closed = isRegularWeekClosed(meta);
  const fileOnly = !closed && isWeekClosed(meta);
  return (
    <Paper p="md" radius="md" withBorder onClick={onClick} style={{ cursor: 'pointer' }}>
      <Group justify="space-between" align="center">
        <Stack gap={2}>
          <Group gap="sm" align="center">
            <Text fw={600}>Week {meta.week}</Text>
            {closed ? (
              <Badge color="red" variant="light" size="sm" leftSection={<IconLock size={10} />}>
                Closed
              </Badge>
            ) : (
              <Badge color="green" variant="light" size="sm">
                {fileOnly ? 'File open' : 'Open'}
              </Badge>
            )}
          </Group>
          {meta.submission_closes_at && (
            <Text size="xs" c="dimmed">
              {fileOnly ? 'Last File kickoff' : closed ? 'Started' : 'Kicks off'}{' '}
              {formatKickoff(
                fileOnly ? (meta.file_submission_closes_at ?? meta.submission_closes_at) : meta.submission_closes_at,
              )}
            </Text>
          )}
        </Stack>

        <Group gap="xs" align="center">
          {closed ? (
            <Button size="xs" variant="subtle" color="orange">
              View picks
            </Button>
          ) : (
            <Button size="xs" variant="subtle">
              {fileOnly ? 'Submit File picks' : 'Submit picks'}
            </Button>
          )}
          <IconChevronRight size={16} color="gray" />
        </Group>
      </Group>
    </Paper>
  );
}

interface RegularSeasonProps {
  year: number;
  onSelectionChange?: (hasSelection: boolean) => void;
}

export default function RegularSeason({ year, onSelectionChange }: RegularSeasonProps) {
  const { submissions, submitPicks, isLoadingSubmissions } = useRegularSeasonPicksSubmissions(year);

  return (
    <WeekListPage<RegularSeasonPicksSubmission>
      title="Submit Picks"
      emptyMessage="No weeks are currently open for submission."
      localStorageKey="regularSeason.showClosed"
      closedLabel="previous weeks"
      queryKey={`regularSeasonWeekMetas-${year}`}
      weekIsClosed={isRegularWeekClosed}
      queryFn={() => getRegularSeasonWeekMetas(year)}
      extraLoading={isLoadingSubmissions}
      submissions={submissions}
      submitPicks={submitPicks}
      onSelectionChange={onSelectionChange}
      renderWeekRow={(meta, onClick) => <RegularWeekRow meta={meta} onClick={onClick} />}
      renderForm={({ weekMeta, onSubmit, existingSubmission }) => (
        <RegularSeasonPicksForm weekMeta={weekMeta} onSubmit={onSubmit} existingSubmission={existingSubmission} />
      )}
    />
  );
}
