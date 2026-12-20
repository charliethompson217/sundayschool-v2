import { Alert, Badge, Group, Image, Loader, Paper, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';

import logo from '@/assets/logo.svg';
import Countdown from '@/components/shared/Countdown';
import { formatDollars } from '@/components/shared/formatDollars';
import { getWeekLabel } from '@/components/shared/scheduleDisplay';
import { useDeadlineClock } from '@/components/submissions/useDeadlineClock';
import type { WeekMeta } from '@/types/schedules';
import { publishedSchedulesQuery } from '../API/scheduleFunctions';
import { potsQuery } from '../API/scoreFunctions';
import { useAuth } from '../context/auth/useAuth.ts';
import AuthPage from './AuthPage.tsx';

const payoutPlaces = ['1st place', '2nd place', '3rd place'];

function PotCard({
  title,
  total,
  projected,
  payouts,
  projectionNote,
}: {
  title: string;
  total: number;
  projected: boolean;
  payouts: number[];
  projectionNote?: string;
}) {
  return (
    <Paper component="section" radius="md" withBorder p="md">
      <Stack gap="md">
        <Group justify="space-between" align="center" gap="xs">
          <Group gap="xs">
            <Title order={2} size="h4">
              {title}
            </Title>
            {projected && (
              <Badge variant="light" size="sm">
                Projected
              </Badge>
            )}
          </Group>
          <Text fw={700} fz="xl" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {formatDollars(total)}
          </Text>
        </Group>
        <SimpleGrid cols={payouts.length} spacing="xs">
          {payouts.map((amount, index) => (
            <Stack key={payoutPlaces[index]} gap={2}>
              <Text size="sm" c="dimmed">
                {payoutPlaces[index]}
              </Text>
              <Text fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatDollars(amount)}
              </Text>
            </Stack>
          ))}
        </SimpleGrid>
        {projected && projectionNote && (
          <Text size="sm" c="dimmed">
            {projectionNote}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

function HomePots({ year }: { year: string }) {
  const pots = useQuery(potsQuery(year));
  if (!pots.data) {
    return pots.isError ? (
      <Alert color="red" w="100%">
        Could not load the pots.
      </Alert>
    ) : (
      <Loader size="sm" aria-label="Loading the pots" />
    );
  }
  const { weekly, playoff } = pots.data;
  return (
    <Stack gap="sm" w="100%">
      {weekly && (
        <PotCard
          title={`Week ${weekly.week} pot`}
          total={weekly.total}
          projected={weekly.projected}
          payouts={[weekly.first, weekly.second, weekly.third]}
        />
      )}
      <PotCard
        title="Playoff pot"
        total={playoff.amount}
        projected={playoff.projected}
        payouts={[playoff.amount, 0]}
        projectionNote="Assumes the current roster for remaining weeks."
      />
    </Stack>
  );
}

function HomeCountdown({ showPots }: { showPots: boolean }) {
  const schedule = useQuery(publishedSchedulesQuery);
  const now = Date.now();
  let nextWeek: { meta: WeekMeta; deadline: number } | undefined;
  let latestYear: string | undefined;

  for (const meta of schedule.data ?? []) {
    if (!latestYear || meta.year > latestYear) latestYear = meta.year;
    const deadline = Date.parse(meta.submission_closes_at);
    if (deadline > now && (!nextWeek || deadline < nextWeek.deadline)) {
      nextWeek = { meta, deadline };
    }
  }

  useDeadlineClock(nextWeek?.deadline ?? Infinity);
  const year = nextWeek?.meta.year ?? latestYear;

  return (
    <Stack align="center" gap="xl" mx="auto" maw={440} pt={{ base: 'xl', sm: 52 }}>
      <Image src={logo} alt="Sunday School" w="100%" maw={280} h="auto" bg="dark.8" radius="lg" />
      {nextWeek ? (
        <Stack gap="md" w="100%">
          <Title order={1} size="h2" ta="center">
            {getWeekLabel(nextWeek.meta)} kicks off in:
          </Title>
          <Countdown key={nextWeek.deadline} deadline={nextWeek.deadline} />
        </Stack>
      ) : schedule.isPending ? (
        <Loader aria-label="Loading the schedule" />
      ) : schedule.isError && !schedule.data ? (
        <Alert color="red">Could not load the schedule.</Alert>
      ) : (
        <Text c="dimmed">No upcoming submission deadlines.</Text>
      )}
      {showPots && year && <HomePots year={year} />}
    </Stack>
  );
}

export default function Home() {
  const { isAuthenticated, user } = useAuth();

  return isAuthenticated ? <HomeCountdown showPots={Boolean(user?.isPlayer || user?.isAdmin)} /> : <AuthPage />;
}
