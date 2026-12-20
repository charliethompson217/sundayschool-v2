import { Suspense, type ReactNode } from 'react';
import { useLocalStorage } from '@mantine/hooks';

import { Alert, Badge, Button, Group, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { fileDeadlinesQuery } from '@/app/API/scheduleFunctions';
import { useAuth } from '@/app/context/auth/useAuth';
import linkClasses from '@/components/shared/ScheduleLink.module.css';
import { formatScheduleDate, getWeekLabel } from '@/components/shared/scheduleDisplay';
import type { WeekMeta } from '@/types/schedules';
import type { PickKind } from '@/types/submissions';

import { isWeekClosed, isWeekNotYetOpen } from './weekUtils';
import classes from './WeekListPage.module.css';

export interface PicksNavigation {
  year: number;
  week: string | null;
  weeks: WeekMeta[];
  listLink: string;
  weekLink: (week: string) => string;
}

interface WeekListPageProps<T> extends PicksNavigation {
  kind: PickKind;
  submissions: Record<number, T>;
  submitPicks: (year: number, seasonType: number, week: number, submission: T) => Promise<void>;
  renderForm: (props: {
    weekMeta: WeekMeta;
    onSubmit: (submission: T) => Promise<void>;
    existingSubmission: T | undefined;
  }) => ReactNode;
  isLoadingSubmissions: boolean;
  isErrorSubmissions: boolean;
  rankNeedsResubmission?: (meta: WeekMeta, submission: T) => boolean;
}

function getWeekStatus(meta: WeekMeta) {
  if (isWeekNotYetOpen(meta)) return 'upcoming';
  if (!isWeekClosed(meta)) return 'open';
  return Date.parse(meta.file_submission_closes_at ?? '') > Date.now() ? 'file-open' : 'closed';
}

function WeekRow({
  meta,
  saved,
  rankNeedsResubmission = false,
  to,
  readOnly = false,
}: {
  meta: WeekMeta;
  saved: boolean;
  rankNeedsResubmission?: boolean;
  to: string;
  readOnly?: boolean;
}) {
  const status = getWeekStatus(meta);
  const playoff = meta.kind === 'playoff';
  const upcoming = status === 'upcoming';
  const closed = status === 'closed';
  const fileOnly = status === 'file-open';
  const title = getWeekLabel(meta);
  const date = upcoming
    ? meta.submission_opens_at
    : fileOnly
      ? meta.file_submission_closes_at
      : meta.submission_closes_at;
  const picks = playoff ? 'bets' : 'picks';
  const action =
    closed || readOnly
      ? `View ${picks}`
      : fileOnly
        ? 'File picks'
        : saved
          ? `Edit ${picks}`
          : playoff
            ? 'Place bets'
            : 'Make picks';

  const content = (
    <Group justify="space-between" gap="xs">
      <Stack gap={4}>
        <Group gap="xs">
          <Text fw={650}>{title}</Text>
          <Badge size="sm" variant="light" color={closed ? 'gray' : upcoming ? 'blue' : 'green'}>
            {closed ? 'Closed' : upcoming ? 'Upcoming' : fileOnly ? 'File open' : 'Open'}
          </Badge>
          {saved && (
            <Badge size="sm" variant="outline" color={rankNeedsResubmission ? 'orange' : 'gray'}>
              {rankNeedsResubmission
                ? status === 'open' && !readOnly
                  ? 'Resubmit Rank picks'
                  : 'Rank not resubmitted'
                : 'Saved'}
            </Badge>
          )}
        </Group>
        {date && (
          <Text size="sm" c="dimmed">
            {upcoming ? 'Opens' : fileOnly ? 'Last File kickoff' : closed ? 'Closed' : 'Closes'}{' '}
            {formatScheduleDate(date)}
          </Text>
        )}
      </Stack>
      {!upcoming && (
        <Group gap={4} wrap="nowrap" c="blue">
          <Text size="sm" fw={600}>
            {action}
          </Text>
          <IconChevronRight size={17} aria-hidden="true" />
        </Group>
      )}
    </Group>
  );

  return upcoming ? (
    <Paper withBorder p="md" radius="md">
      {content}
    </Paper>
  ) : (
    <Paper component={Link} to={to} withBorder p="md" radius="md" className={linkClasses.link}>
      {content}
    </Paper>
  );
}

export default function WeekListPage<T>({
  kind,
  year,
  week,
  listLink,
  weekLink,
  weeks,
  submissions,
  submitPicks,
  renderForm,
  isLoadingSubmissions,
  isErrorSubmissions,
  rankNeedsResubmission,
}: WeekListPageProps<T>) {
  const { user } = useAuth();
  const inactive = user?.isActive === false;
  const inactiveNotice = inactive && (
    <Alert color="orange">Your player status is inactive. You can view saved picks and results.</Alert>
  );
  const [showPast, setShowPast] = useLocalStorage<boolean | null>({
    key: `past-weeks:${user?.id}:${year}:${kind}`,
    defaultValue: null,
    getInitialValueInEffect: false,
  });
  const fileDeadlines = useQuery({ ...fileDeadlinesQuery(String(year)), enabled: kind === 'regular' && !week });
  const deadlines = new Map(fileDeadlines.data?.map((meta) => [meta.week, meta.file_submission_closes_at]));
  const weekMetas = weeks
    .map((meta) => ({ ...meta, file_submission_closes_at: deadlines.get(meta.week) }))
    .sort((a, b) => Number(a.week) - Number(b.week));
  const playoff = kind === 'playoff';
  const period = playoff ? 'rounds' : 'weeks';
  const selected = weekMetas.find((meta) => meta.week === week);
  const selectedStatus = selected && getWeekStatus(selected);

  if (week) {
    return (
      <Stack>
        <Group gap="sm">
          <Button component={Link} to={listLink} replace variant="light" leftSection={<IconChevronLeft size={18} />}>
            Back to {period}
          </Button>
          <Text size="sm" c="dimmed">
            {year} {playoff ? 'Playoffs' : 'Regular Season'}
          </Text>
        </Group>
        {selected && <Title order={2}>{getWeekLabel(selected)}</Title>}
        {inactiveNotice}
        {!selected ? (
          <Alert>This {playoff ? 'round' : 'week'} is unavailable.</Alert>
        ) : selectedStatus === 'upcoming' ? (
          <WeekRow meta={selected} saved={false} to={weekLink(selected.week)} />
        ) : isLoadingSubmissions ? (
          <Loader aria-label="Loading your submissions" />
        ) : isErrorSubmissions ? (
          <Alert color="red">Failed to load your {playoff ? 'bets' : 'picks'}.</Alert>
        ) : (
          <Suspense key={`${user?.id}:${selected.week}`} fallback={<Loader aria-label="Loading picks form" />}>
            {renderForm({
              weekMeta: selected,
              onSubmit: (submission) =>
                submitPicks(year, Number(selected.season_type), Number(selected.week), submission),
              existingSubmission: submissions[Number(selected.week)],
            })}
          </Suspense>
        )}
      </Stack>
    );
  }

  const openWeeks = weekMetas.filter((meta) => ['open', 'file-open'].includes(getWeekStatus(meta)));
  const upcomingWeeks = weekMetas.filter((meta) => getWeekStatus(meta) === 'upcoming');
  const closedWeeks = weekMetas.filter((meta) => getWeekStatus(meta) === 'closed').reverse();
  const pastExpanded = showPast ?? openWeeks.length === 0;

  function renderRow(meta: WeekMeta) {
    const submission = submissions[Number(meta.week)];
    return (
      <WeekRow
        key={meta.week}
        meta={meta}
        saved={Boolean(submission)}
        rankNeedsResubmission={submission ? rankNeedsResubmission?.(meta, submission) : false}
        to={weekLink(meta.week)}
        readOnly={inactive}
      />
    );
  }

  return (
    <Stack gap="md" maw={820}>
      <Title order={2} size="h3">
        {playoff ? 'Playoff rounds' : 'Regular season weeks'}
      </Title>
      {inactiveNotice}
      {openWeeks.length ? (
        <Stack gap="xs">{openWeeks.map(renderRow)}</Stack>
      ) : (
        <Text c="dimmed" size="sm">
          {playoff ? 'No rounds are open for betting.' : 'No weeks are open for picks.'}
        </Text>
      )}
      {upcomingWeeks.length > 0 && <Stack gap="xs">{upcomingWeeks.map(renderRow)}</Stack>}
      {closedWeeks.length > 0 && (
        <details
          open={pastExpanded}
          onToggle={(event) => {
            if (event.currentTarget.open !== pastExpanded) setShowPast(event.currentTarget.open);
          }}
        >
          <summary className={classes.summary}>
            Past {period} ({closedWeeks.length})
          </summary>
          <Stack gap="xs" mt="xs">
            {closedWeeks.map(renderRow)}
          </Stack>
        </details>
      )}
    </Stack>
  );
}
