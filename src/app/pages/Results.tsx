import { Group, Loader, Select, Stack, Tabs, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';

import { publishedSchedulesQuery } from '@/app/API/scheduleFunctions';
import { weeklyResultsQuery, seasonLeaderboardQuery, playoffResultsQuery } from '@/app/API/scoreFunctions';
import { SeasonLeaderboard, WeeklyLeaderboard } from '@/components/results/Leaderboards';
import { PlayoffResults } from '@/components/results/PlayoffResults';
import RegularSeasonWeeklyPicks from '@/components/results/RegularSeasonWeeklyPicks';
import { ResultsGraphs } from '@/components/results/ResultsGraphs';
import PeriodPicker from '@/components/shared/PeriodPicker';

const resultTabs = [
  { value: 'weekly-leaderboard', label: 'Weekly Leaderboard' },
  { value: 'season-leaderboard', label: 'Season Leaderboard' },
  { value: 'weekly-picks', label: 'Weekly Picks' },
  { value: 'playoffs', label: 'Playoffs' },
  { value: 'graphs', label: 'Graphs' },
];

export default function ResultsRoute() {
  const [params, setParams] = useSearchParams();
  const tab = resultTabs.find((option) => option.value === params.get('view'))?.value ?? 'weekly-leaderboard';
  const playoffTab = tab === 'playoffs';
  const seasonTab = tab === 'season-leaderboard';
  const graphsTab = tab === 'graphs';
  const weeklyTab = tab === 'weekly-leaderboard' || tab === 'weekly-picks';

  const schedule = useQuery(publishedSchedulesQuery);
  const now = Date.now();
  const availableWeeks = (schedule.data ?? [])
    .filter((week) => week.kind === 'regular' && Date.parse(week.submission_closes_at) <= now)
    .sort((a, b) => Number(a.week) - Number(b.week));
  const years = [...new Set(schedule.data?.map((week) => week.year))].sort((a, b) => Number(b) - Number(a));
  const year =
    years.find((option) => option === params.get('year')) ??
    years.find((option) => availableWeeks.some((week) => week.year === option)) ??
    years[0];
  const yearWeeks = availableWeeks.filter((week) => week.year === year);
  const week = yearWeeks.find((option) => option.week === params.get('week')) ?? yearWeeks.at(-1);

  const weekly = useQuery({
    ...weeklyResultsQuery(year ?? '', week?.week ?? ''),
    enabled: weeklyTab && week !== undefined,
    refetchInterval: 60_000,
  });
  const season = useQuery({
    ...seasonLeaderboardQuery(year ?? ''),
    enabled: seasonTab && yearWeeks.length > 0,
    refetchInterval: 60_000,
  });
  const playoffs = useQuery({
    ...playoffResultsQuery(year ?? ''),
    enabled: playoffTab && year !== undefined,
    refetchInterval: ({ state }) => (state.data?.status === 'final' ? false : 60_000),
  });

  function changeTab(value: string | null) {
    if (!value) return;
    const next = new URLSearchParams(params);
    next.set('view', value);
    if (year) next.set('year', year);
    if (week) next.set('week', week.week);
    setParams(next);
  }

  function changeYear(value: string | null) {
    if (value) setParams({ view: tab, year: value });
  }

  function changePeriod(key: 'week' | 'round', value: string) {
    const next = new URLSearchParams(params);
    next.set('view', tab);
    next.set('year', year);
    next.set(key, value);
    setParams(next);
  }

  const results = playoffTab ? playoffs : seasonTab ? season : weekly;
  const hasPeriod = year && (playoffTab || graphsTab || yearWeeks.length > 0);
  const error =
    schedule.isError && !schedule.data
      ? 'Failed to load the schedule.'
      : !graphsTab && results.isError && !results.data
        ? 'Failed to load results. Try again in a moment.'
        : null;

  return (
    <Stack gap="md">
      <Group justify="space-between" align="end">
        <Title order={1}>Results</Title>
        {year && (
          <Select label="Season" data={years} value={year} onChange={changeYear} allowDeselect={false} w={100} />
        )}
      </Group>
      <Tabs value={tab} onChange={changeTab}>
        <Tabs.List grow>
          {resultTabs.map(({ value, label }) => (
            <Tabs.Tab key={value} value={value}>
              {label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {resultTabs.map(({ value }) => (
          <Tabs.Panel key={value} value={value} pt="md">
            {value === tab && (
              <Stack gap="md">
                {weeklyTab && week && (
                  <PeriodPicker
                    label="Week"
                    options={yearWeeks.map(({ week }) => ({ value: week, label: `Week ${week}` }))}
                    value={week.week}
                    onChange={(value) => changePeriod('week', value)}
                  />
                )}
                {error ? (
                  <Text role="alert" c="red">
                    {error}
                  </Text>
                ) : schedule.isPending || (!graphsTab && hasPeriod && results.isPending) ? (
                  <Loader aria-label="Loading results" />
                ) : !hasPeriod ? (
                  <Text c="dimmed">
                    {year
                      ? 'No regular season results are available for this season yet.'
                      : 'No results are available yet.'}
                  </Text>
                ) : graphsTab ? (
                  <ResultsGraphs key={year} year={year} hasRegularWeeks={yearWeeks.length > 0} />
                ) : !playoffTab && !results.data?.players.length ? (
                  <Text c="dimmed">No picks have been recorded for this {seasonTab ? 'season' : 'week'} yet.</Text>
                ) : (
                  <>
                    {tab === 'weekly-leaderboard' && weekly.data && <WeeklyLeaderboard results={weekly.data} />}
                    {tab === 'weekly-picks' && weekly.data && <RegularSeasonWeeklyPicks results={weekly.data} />}
                    {seasonTab && season.data && <SeasonLeaderboard results={season.data} />}
                    {playoffTab && playoffs.data && (
                      <PlayoffResults
                        key={year}
                        results={playoffs.data}
                        selectedRound={params.get('round')}
                        onRoundChange={(value) => changePeriod('round', value)}
                      />
                    )}
                  </>
                )}
              </Stack>
            )}
          </Tabs.Panel>
        ))}
      </Tabs>
    </Stack>
  );
}
