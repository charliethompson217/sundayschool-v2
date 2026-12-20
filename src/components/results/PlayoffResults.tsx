import { Accordion, Alert, Badge, Group, Paper, Stack, Table, Text, Title } from '@mantine/core';

import PeriodPicker from '@/components/shared/PeriodPicker';
import type { PlayoffResultsResponse } from '@/types/results';
import { getTeamName, type TeamID } from '@/types/teams';
import { Payout, StandingsTable } from './Leaderboards';

const bucks = new Intl.NumberFormat('en-US');
const share = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 4 });
const change = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero' });
const outcomeColors = { win: 'green', loss: 'red', push: 'blue', pending: 'gray' };

function spread(value: number) {
  return value === 0 ? 'PK' : value > 0 ? `+${value}` : String(value);
}

function RoundResults({
  round,
  names,
}: {
  round: PlayoffResultsResponse['rounds'][number];
  names: ReadonlyMap<string, string>;
}) {
  const games = new Map(round.games.map((game) => [game.gameId, game]));
  function line(gameId: string, team: TeamID) {
    const game = games.get(gameId);
    const points = game && (game.matchup[1] === team ? game.homeSpread : -game.homeSpread);
    return `${getTeamName(team, 'mascot')}${points === undefined ? '' : ` ${spread(points)}`}`;
  }
  const players = round.players.filter((player) => player.straights.length || player.parlay);
  return (
    <Stack gap="sm">
      <Group gap="xs">
        {round.games.map(({ gameId, matchup: [away, home], score, homeSpread }) => (
          <Paper key={gameId} withBorder radius="sm" px="sm" py="xs">
            <Text size="sm" fw={600}>
              {away} at {home} ({spread(homeSpread)})
            </Text>
            <Text size="xs" c="dimmed">
              {score ? `${score[0]}–${score[1]} final` : 'Awaiting final score'}
            </Text>
          </Paper>
        ))}
      </Group>
      {players.length === 0 ? (
        <Text c="dimmed" size="sm">
          No wagers are visible for this round yet.
        </Text>
      ) : (
        <Accordion variant="separated">
          {players.map((player) => (
            <Accordion.Item value={player.playerId} key={player.playerId}>
              <Accordion.Control>
                <Group justify="space-between" pr="sm">
                  <Text fw={600} size="sm">
                    {names.get(player.playerId)}
                  </Text>
                  <Text size="sm" c="dimmed">
                    {change.format(player.netChange)} Playoff Bucks
                  </Text>
                </Group>
              </Accordion.Control>
              <Accordion.Panel>
                <Stack gap="xs">
                  {player.straights.map((bet) => (
                    <Group key={bet.gameId} justify="space-between">
                      <Text size="sm">
                        {line(bet.gameId, bet.winner)} · {bucks.format(bet.amount)} staked
                      </Text>
                      <Badge variant="light" color={outcomeColors[bet.outcome]}>
                        {bet.outcome}
                      </Badge>
                    </Group>
                  ))}
                  {player.parlay && (
                    <Stack gap={4}>
                      <Group justify="space-between">
                        <Text fw={600} size="sm">
                          Four-game parlay · {bucks.format(player.parlay.amount)} staked
                        </Text>
                        <Badge variant="light" color={outcomeColors[player.parlay.outcome]}>
                          {player.parlay.outcome}
                        </Badge>
                      </Group>
                      {player.parlay.legs.map((leg) => (
                        <Text key={leg.gameId} size="sm" c="dimmed">
                          {line(leg.gameId, leg.winner)} · {leg.outcome}
                        </Text>
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      )}
    </Stack>
  );
}

export function PlayoffResults({
  results,
  selectedRound,
  onRoundChange,
}: {
  results: PlayoffResultsResponse;
  selectedRound: string | null;
  onRoundChange: (round: string) => void;
}) {
  const round = results.rounds.find(({ week }) => week === selectedRound) ?? results.rounds.at(-1);
  if (results.status === 'waiting')
    return <Text c="dimmed">No playoff rounds have been published for this season.</Text>;
  if (results.status === 'regular-season') {
    return <Text c="dimmed">Playoff standings will be available once all 18 regular-season weeks are final.</Text>;
  }
  const final = results.status === 'final';
  const hasPayouts = results.players.some(({ payout }) => payout !== null);
  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Title order={3}>Playoff Leaderboard</Title>
        {final && (
          <Badge color="green" variant="light">
            Final
          </Badge>
        )}
      </Group>
      {results.status === 'review' && (
        <Alert color="orange">
          A recorded wager needs commissioner review. Standings show the last reconciled round.
        </Alert>
      )}
      {results.players.length === 0 ? (
        <Text c="dimmed">No eligible players for this season.</Text>
      ) : (
        <StandingsTable
          label="Playoff leaderboard"
          columns={[
            'Place',
            'Player',
            'Starting Bucks',
            'Playoff Bucks',
            ...(final ? ['Playoff Pot Share'] : []),
            ...(hasPayouts ? ['Payout'] : []),
          ]}
        >
          {results.players.map((player) => (
            <Table.Tr key={player.playerId}>
              <Table.Td>{player.place}</Table.Td>
              <Table.Th scope="row" fw={600}>
                {player.name}
              </Table.Th>
              <Table.Td ta="right">{bucks.format(player.openingBalance)}</Table.Td>
              <Table.Td ta="right" fw={700}>
                {bucks.format(player.balance)}
              </Table.Td>
              {final && <Table.Td ta="right">{player.potShare ? share.format(player.potShare) : '—'}</Table.Td>}
              {hasPayouts && (
                <Table.Td ta="right">
                  <Payout amount={player.payout} />
                </Table.Td>
              )}
            </Table.Tr>
          ))}
        </StandingsTable>
      )}
      {round && (
        <Stack gap="sm">
          <Title order={3}>Round results</Title>
          <Group align="end">
            <PeriodPicker
              label="Round"
              options={results.rounds.map(({ week, name }) => ({ value: week, label: name }))}
              value={round.week}
              onChange={onRoundChange}
            />
            <Badge variant="light" color={round.complete ? 'green' : 'blue'} mb="xs">
              {round.complete ? 'Settled' : 'Awaiting results'}
            </Badge>
          </Group>
          <RoundResults
            key={round.week}
            round={round}
            names={new Map(results.players.map(({ playerId, name }) => [playerId, name]))}
          />
        </Stack>
      )}
    </Stack>
  );
}
