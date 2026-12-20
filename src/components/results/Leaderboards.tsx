import type { ReactNode } from 'react';

import { Badge, Group, Paper, Stack, Table, Text } from '@mantine/core';

import type { SeasonLeaderboardResponse, WeeklyResultsResponse } from '@/types/results';
import { formatDollars } from '@/components/shared/formatDollars';

const numberFormat = new Intl.NumberFormat('en-US');

export function Payout({ amount }: { amount: number | null }) {
  return amount === null ? '—' : formatDollars(amount);
}

export function StandingsTable({
  label,
  columns,
  children,
}: {
  label: string;
  columns: string[];
  children: ReactNode;
}) {
  return (
    <Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
      <Table.ScrollContainer minWidth={660}>
        <Table
          aria-label={label}
          tabularNums
          highlightOnHover
          horizontalSpacing="md"
          verticalSpacing="sm"
          style={{ whiteSpace: 'nowrap' }}
        >
          <Table.Thead bg="var(--mantine-color-default-hover)">
            <Table.Tr>
              {columns.map((column, index) => (
                <Table.Th key={column} scope="col" ta={index < 2 ? 'left' : 'right'} c="dimmed" fz="xs">
                  {column}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>{children}</Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}

export function WeeklyLeaderboard({ results }: { results: WeeklyResultsResponse }) {
  const { rankComplete, rankVisible, players } = results;
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {players.length} {players.length === 1 ? 'player' : 'players'}
        </Text>
        <Badge variant="light" color={rankComplete ? 'green' : rankVisible ? 'blue' : 'gray'}>
          {rankComplete ? 'Rank final' : rankVisible ? 'Rank in progress' : 'Rank pending'}
        </Badge>
      </Group>
      <StandingsTable
        label="Weekly leaderboard"
        columns={['Place', 'Player', 'Rank points', 'Rank wins', 'File wins', 'Playoff Bucks', 'Payout']}
      >
        {players.map((player) => (
          <Table.Tr key={player.playerId}>
            <Table.Td c={player.place === 1 ? 'blue' : 'dimmed'} fw={player.place === 1 ? 700 : 400}>
              {player.place ?? '—'}
            </Table.Td>
            <Table.Th scope="row" fw={600}>
              <Stack gap={4}>
                <span>{player.name}</span>
                <Group gap="xs">
                  {player.missedRank && rankComplete && (
                    <Text size="xs" c="dimmed">
                      Missed Rank · {player.missedRankCredit} season points
                    </Text>
                  )}
                  {player.lowFiveBonus && (
                    <Badge size="xs" variant="light">
                      Low five +20
                    </Badge>
                  )}
                  {player.perfectSunday && (
                    <Badge size="xs" variant="light" color="green">
                      Perfect Sunday +40
                    </Badge>
                  )}
                </Group>
              </Stack>
            </Table.Th>
            <Table.Td ta="right" fw={700}>
              {player.missedRank ? '—' : numberFormat.format(player.rankPoints)}
            </Table.Td>
            <Table.Td ta="right">{player.missedRank ? '—' : player.rankWins}</Table.Td>
            <Table.Td ta="right">{player.fileWins}</Table.Td>
            <Table.Td ta="right">{numberFormat.format(player.playoffBucks)}</Table.Td>
            <Table.Td ta="right">
              <Payout amount={player.payout} />
            </Table.Td>
          </Table.Tr>
        ))}
      </StandingsTable>
    </Stack>
  );
}

export function SeasonLeaderboard({ results }: { results: SeasonLeaderboardResponse }) {
  return (
    <Stack gap="sm">
      <StandingsTable
        label="Season leaderboard"
        columns={[
          'Place',
          'Player',
          'Rank points',
          'File wins',
          'File multiplier',
          'Starting Playoff Bucks',
          'Weekly winnings',
          'Season pot',
          'Playoff pot',
          'Total payout',
        ]}
      >
        {results.players.map((player) => (
          <Table.Tr key={player.playerId}>
            <Table.Td c={player.place === 1 ? 'blue' : 'dimmed'} fw={player.place === 1 ? 700 : 400}>
              {player.place}
            </Table.Td>
            <Table.Th scope="row" fw={600}>
              {player.name}
            </Table.Th>
            <Table.Td ta="right" fw={700}>
              {numberFormat.format(player.rankPoints)}
            </Table.Td>
            <Table.Td ta="right">{player.fileWins}</Table.Td>
            <Table.Td ta="right" c={player.fileMultiplier > 1 ? 'blue' : 'dimmed'}>
              {player.fileMultiplier}×
            </Table.Td>
            <Table.Td ta="right">{numberFormat.format(player.openingPlayoffBucks)}</Table.Td>
            <Table.Td ta="right">
              <Payout amount={player.weeklyPayout} />
            </Table.Td>
            <Table.Td ta="right">
              <Payout amount={player.seasonPayout} />
            </Table.Td>
            <Table.Td ta="right">
              <Payout amount={player.playoffPayout} />
            </Table.Td>
            <Table.Td ta="right" fw={700}>
              <Payout amount={player.totalPayout} />
            </Table.Td>
          </Table.Tr>
        ))}
      </StandingsTable>
    </Stack>
  );
}
