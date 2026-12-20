import { Alert, Image, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';

import logo from '@/assets/logo.svg';
import Countdown from '@/components/shared/Countdown';
import { getWeekLabel } from '@/components/shared/scheduleDisplay';
import { useDeadlineClock } from '@/components/submissions/useDeadlineClock';
import type { WeekMeta } from '@/types/schedules';
import { publishedSchedulesQuery } from '../API/scheduleFunctions';
import { useAuth } from '../context/auth/useAuth.ts';
import AuthPage from './AuthPage.tsx';

function HomeCountdown() {
  const schedule = useQuery(publishedSchedulesQuery);
  const now = Date.now();
  let nextWeek: { meta: WeekMeta; deadline: number } | undefined;

  for (const meta of schedule.data ?? []) {
    const deadline = Date.parse(meta.submission_closes_at);
    if (deadline > now && (!nextWeek || deadline < nextWeek.deadline)) {
      nextWeek = { meta, deadline };
    }
  }

  useDeadlineClock(nextWeek?.deadline ?? Infinity);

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
    </Stack>
  );
}

export default function Home() {
  const { isAuthenticated } = useAuth();

  return isAuthenticated ? <HomeCountdown /> : <AuthPage />;
}
