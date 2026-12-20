import { useState } from 'react';

import { Group, Loader, Select, Stack, Tabs, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';

import { getPlayoffResults, getResultsWeeks, getSeasonLeaderboard, getWeekResults } from '@/app/API/scoreFunctions';
import { SeasonLeaderboard, WeeklyLeaderboard } from '@/components/results/Leaderboards';
import { PlayoffResults } from '@/components/results/PlayoffResults';
import RegularSeasonWeeklyPicks from '@/components/results/RegularSeasonWeeklyPicks';

export default function ResultsRoute() {
  const [tab, setTab] = useState<string | null>('weekly-leaderboard');
  const [selectedYear, setSelectedYear] = useState<string | null>(null);
  const [selectedWeek, setSelectedWeek] = useState<string | null>(null);
  const schedule = useQuery({
    queryKey: ['resultsWeeks'],
    queryFn: getResultsWeeks,
    refetchInterval: 60_000,
  });
  const now = Date.now();
  const availableWeeks = (schedule.data ?? [])
    .filter((week) => week.kind === 'regular' && Date.parse(week.submission_closes_at) <= now)
    .sort((a, b) => Number(b.year) - Number(a.year) || Number(b.week) - Number(a.week));
  const playoffTab = tab === 'playoffs';
  const years = [...new Set((playoffTab ? (schedule.data ?? []) : availableWeeks).map((week) => week.year))].sort(
    (a, b) => Number(b) - Number(a),
  );
  const year = selectedYear && years.includes(selectedYear) ? selectedYear : years[0];
  const yearWeeks = availableWeeks.filter((week) => week.year === year);
  const week = yearWeeks.find((week) => week.week === selectedWeek) ?? yearWeeks[0];
  const seasonTab = tab === 'season-leaderboard';
  const weekly = useQuery({
    queryKey: ['weeklyResults', week?.year, week?.week],
    queryFn: () => (week ? getWeekResults(week.year, week.week) : null),
    enabled: !seasonTab && !playoffTab && week !== undefined,
    refetchInterval: 60_000,
  });
  const season = useQuery({
    queryKey: ['seasonLeaderboard', year],
    queryFn: () => (year ? getSeasonLeaderboard(year) : null),
    enabled: seasonTab && year !== undefined,
    refetchInterval: 60_000,
  });

  const playoffs = useQuery({
    queryKey: ['playoffResults', year],
    queryFn: () => (year ? getPlayoffResults(year) : null),
    enabled: playoffTab && year !== undefined,
    refetchInterval: 60_000,
  });

  const activeResults = playoffTab ? playoffs : seasonTab ? season : weekly;
  const loading = schedule.isPending || (year !== undefined && activeResults.isPending);
  const error = schedule.isError
    ? 'Failed to load the schedule.'
    : activeResults.isError
      ? 'Failed to load results. Try again in a moment.'
      : null;
  const empty = !year || (!playoffTab && (activeResults.data?.players.length ?? 0) === 0);

  return (
    <Stack gap="lg">
      <Title order={2}>Results</Title>

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="weekly-leaderboard">Weekly Leaderboard</Tabs.Tab>
          <Tabs.Tab value="season-leaderboard">Season Leaderboard</Tabs.Tab>
          <Tabs.Tab value="weekly-picks">Weekly Picks</Tabs.Tab>
          <Tabs.Tab value="playoffs">Playoffs</Tabs.Tab>
        </Tabs.List>

        <Stack gap="md" pt="md">
          {year && (
            <Group align="end">
              <Select
                label="Season"
                data={years}
                value={year}
                onChange={(value) => {
                  setSelectedYear(value);
                  setSelectedWeek(null);
                }}
                allowDeselect={false}
                w={115}
              />
              {!seasonTab && !playoffTab && (
                <Select
                  label="Week"
                  data={yearWeeks.map(({ week }) => ({ value: week, label: `Week ${week}` }))}
                  value={week?.week ?? null}
                  onChange={setSelectedWeek}
                  allowDeselect={false}
                  w={145}
                />
              )}
            </Group>
          )}

          {error ? (
            <Text role="alert" c="red">
              {error}
            </Text>
          ) : loading ? (
            <Loader aria-label="Loading results" />
          ) : empty ? (
            <Text c="dimmed">No results available.</Text>
          ) : (
            <>
              <Tabs.Panel value="weekly-leaderboard">
                {tab === 'weekly-leaderboard' && weekly.data && <WeeklyLeaderboard results={weekly.data} />}
              </Tabs.Panel>
              <Tabs.Panel value="season-leaderboard">
                {seasonTab && season.data && <SeasonLeaderboard results={season.data} />}
              </Tabs.Panel>
              <Tabs.Panel value="weekly-picks">
                {tab === 'weekly-picks' && weekly.data && <RegularSeasonWeeklyPicks results={weekly.data} />}
              </Tabs.Panel>
              <Tabs.Panel value="playoffs">
                {playoffTab && playoffs.data && <PlayoffResults key={year} results={playoffs.data} />}
              </Tabs.Panel>
            </>
          )}
        </Stack>
      </Tabs>
    </Stack>
  );
}
