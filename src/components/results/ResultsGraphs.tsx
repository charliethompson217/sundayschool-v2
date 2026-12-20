import { useState } from 'react';
import { Alert, Grid, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';

import { playoffResultsQuery, seasonLeaderboardQuery } from '@/app/API/scoreFunctions';
import PeriodPicker from '@/components/shared/PeriodPicker';
import { REGULAR_SEASON_WEEKS } from '@/types/payouts';
import type { PlayoffResultsResponse, SeasonLeaderboardResponse } from '@/types/results';
import { TimeSeriesChart } from './TimeSeriesChart';

type ChartPlayer = { playerId: string; name: string };
type ChartPeriod = { value: string; label: string; tick: string };
type GraphMetric = {
  title: string;
  description?: string;
  values: ReadonlyMap<string, readonly (number | null)[]>;
};

function HistoryCharts({
  title,
  periodLabel,
  players,
  periods,
  metrics,
}: {
  title: string;
  periodLabel: 'Week' | 'Round';
  players: readonly ChartPlayer[];
  periods: ChartPeriod[];
  metrics: GraphMetric[];
}) {
  const [period, setPeriod] = useState<string | null>(null);
  const periodIndex = periods.findIndex(({ value }) => value === period);
  const activeIndex = periodIndex >= 0 ? periodIndex : periods.length - 1;
  const labels = periods.map(({ tick }) => tick);
  const emptySeries = periods.map(() => null);

  return (
    <Stack gap="sm">
      <Group align="end" justify="space-between">
        <Title order={2} size="h3">
          {title}
        </Title>
        <PeriodPicker label={periodLabel} options={periods} value={periods[activeIndex].value} onChange={setPeriod} />
      </Group>
      <Grid gutter="sm">
        {metrics.map(({ title, description, values }, index) => (
          <Grid.Col key={title} span={{ base: 12, md: index === 0 ? 12 : 6 }}>
            <TimeSeriesChart
              title={title}
              description={description}
              labels={labels}
              activeIndex={activeIndex}
              activeLabel={periods[activeIndex].label}
              series={players.map(({ playerId, name }) => ({
                id: playerId,
                name,
                values: values.get(playerId) ?? emptySeries,
              }))}
            />
          </Grid.Col>
        ))}
      </Grid>
    </Stack>
  );
}

function RegularSeasonGraphs({ results }: { results: SeasonLeaderboardResponse }) {
  const weekScores = new Map(
    results.history.map(({ week, players }) => [
      Number(week),
      new Map(players.map((player) => [player.playerId, player])),
    ]),
  );
  const weekNumbers = Array.from({ length: REGULAR_SEASON_WEEKS }, (_, index) => index + 1);
  const lastWeek = weekNumbers.filter((week) => weekScores.has(week)).at(-1);
  if (!lastWeek || results.players.length === 0) return <Text c="dimmed">No regular season scores to graph yet.</Text>;

  const plottedWeeks = weekNumbers.slice(0, lastWeek);
  const periods = plottedWeeks.map((week) => ({
    value: String(week),
    label: `Week ${week}`,
    tick: `W${week}`,
  }));
  const weeklyRank = new Map<string, (number | null)[]>();
  const cumulativeRank = new Map<string, (number | null)[]>();
  const weeklyFile = new Map<string, (number | null)[]>();

  for (const { playerId } of results.players) {
    const scores = plottedWeeks.map((week) => weekScores.get(week)?.get(playerId));
    weeklyRank.set(
      playerId,
      scores.map((score) => score?.rankPoints ?? null),
    );
    weeklyFile.set(
      playerId,
      scores.map((score) => score?.fileWins ?? null),
    );
    let total: number | null = null;
    cumulativeRank.set(
      playerId,
      scores.map((score) => {
        if (score) total = (total ?? 0) + score.creditedRankPoints;
        return total;
      }),
    );
  }

  return (
    <HistoryCharts
      title="Regular season"
      periodLabel="Week"
      players={results.players}
      periods={periods}
      metrics={[
        {
          title: 'Cumulative Rank points',
          description: 'Running season totals include missed-week credit.',
          values: cumulativeRank,
        },
        {
          title: 'Rank points by week',
          description: 'Gaps show weeks without a Rank score.',
          values: weeklyRank,
        },
        { title: 'File wins by week', values: weeklyFile },
      ]}
    />
  );
}

const roundTicks: Record<string, string> = { '1': 'WC', '2': 'DIV', '3': 'CONF', '4': 'SB' };

function PlayoffGraphs({ results }: { results: PlayoffResultsResponse }) {
  if (results.rounds.length === 0 || results.players.length === 0) {
    return <Text c="dimmed">Playoff balance history will appear when playoff results are available.</Text>;
  }

  const periods = [
    { value: 'opening', label: 'Opening balance', tick: 'Start' },
    ...results.rounds.map(({ week, name, complete }) => ({
      value: week,
      label: complete ? name : `${name} (in progress)`,
      tick: roundTicks[week] ?? `R${week}`,
    })),
  ];
  const balances = results.rounds.map(
    ({ players }) => new Map(players.map(({ playerId, balance }) => [playerId, balance])),
  );
  return (
    <HistoryCharts
      title="Playoffs"
      periodLabel="Round"
      players={results.players}
      periods={periods}
      metrics={[
        {
          title: 'Playoff Bucks by round',
          values: new Map(
            results.players.map(({ playerId, openingBalance }) => [
              playerId,
              [openingBalance, ...balances.map((round) => round.get(playerId) ?? null)],
            ]),
          ),
        },
      ]}
    />
  );
}

export function ResultsGraphs({ year, hasRegularWeeks }: { year: string; hasRegularWeeks: boolean }) {
  const season = useQuery({
    ...seasonLeaderboardQuery(year),
    enabled: hasRegularWeeks,
    refetchInterval: 60_000,
  });
  const playoffs = useQuery({
    ...playoffResultsQuery(year),
    refetchInterval: ({ state }) => (state.data?.status === 'final' ? false : 60_000),
  });

  return (
    <Stack gap="xl">
      {season.data ? (
        <RegularSeasonGraphs results={season.data} />
      ) : !hasRegularWeeks ? (
        <Text c="dimmed">No regular season scores to graph yet.</Text>
      ) : season.isError ? (
        <Alert color="red">Could not load regular season graphs.</Alert>
      ) : (
        <Loader aria-label="Loading regular season graphs" />
      )}
      {playoffs.data ? (
        <PlayoffGraphs results={playoffs.data} />
      ) : playoffs.isError ? (
        <Alert color="red">Could not load playoff graphs.</Alert>
      ) : (
        <Loader aria-label="Loading playoff graphs" />
      )}
    </Stack>
  );
}
