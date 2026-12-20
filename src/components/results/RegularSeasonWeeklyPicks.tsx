import { Box, Group, Stack, Text } from '@mantine/core';

import getLogo from '@/assets/logo-map';
import type { WeeklyResultsResponse, WeeklyScore } from '@/types/results';
import type { TeamID } from '@/types/teams';

// ── Types ─────────────────────────────────────────────────────────────────────

type PickStatus = WeeklyScore['rankedPicks'][number]['status'];

const STATUS_BG: Record<PickStatus, string> = {
  correct: 'rgba(34, 139, 34, 0.80)',
  incorrect: 'rgba(210, 50, 50, 0.80)',
  tie: 'rgba(200, 165, 25, 0.80)',
  undecided: 'rgba(120, 120, 120, 0.18)',
};

const CELL_PX = 76;

interface PickCellProps {
  teamId: TeamID;
  status: PickStatus;
  rank?: number;
  isBonus?: boolean;
}

function PickCell({ teamId, status, rank, isBonus }: PickCellProps) {
  return (
    <Box
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        width: CELL_PX,
        height: CELL_PX,
        backgroundColor: STATUS_BG[status],
        borderRadius: 8,
        flexShrink: 0,
      }}
    >
      <img
        src={getLogo(teamId)}
        alt={teamId}
        style={{ width: 38, height: 38, objectFit: 'contain', marginBottom: rank !== undefined ? 3 : 0 }}
      />
      {rank !== undefined && (
        <Box
          style={{
            backgroundColor: isBonus ? 'rgba(0,0,0,0.35)' : 'rgba(140,140,140,0.30)',
            borderRadius: 8,
            color: isBonus ? 'rgba(255,255,255,0.75)' : 'rgba(0,0,0,0.60)',
            padding: '1px 7px',
            fontSize: 15,
            fontWeight: 800,
            lineHeight: 1.4,
          }}
        >
          {rank}
        </Box>
      )}
    </Box>
  );
}

export default function RegularSeasonWeeklyPicks({ results }: { results: WeeklyResultsResponse }) {
  return (
    <Box style={{ overflowX: 'auto' }}>
      <table
        style={{
          borderCollapse: 'separate',
          borderSpacing: '0 6px',
          width: '100%',
        }}
      >
        <thead>
          <tr>
            {(['Player (pts)', 'Ranked Picks', 'Filed Picks (wins)'] as const).map((label, i) => (
              <th
                key={label}
                style={{
                  padding: '8px 14px',
                  textAlign: 'left',
                  whiteSpace: 'nowrap',
                  backgroundColor: 'var(--mantine-color-default-border)',
                  borderRadius: i === 0 ? '8px 0 0 8px' : i === 2 ? '0 8px 8px 0' : 0,
                  fontWeight: 600,
                  fontSize: 13,
                }}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {results.players.map(
            ({
              playerId,
              name,
              place,
              rankedPicks,
              filedPicks,
              rankPoints,
              missedRank,
              missedRankCredit,
              lowFiveBonus,
              fileWins,
            }) => {
              return (
                <tr key={playerId}>
                  <td
                    style={{
                      padding: '0 16px',
                      verticalAlign: 'middle',
                      whiteSpace: 'nowrap',
                      backgroundColor: 'var(--mantine-color-default-border)',
                      borderRadius: '8px 0 0 8px',
                      height: CELL_PX + 8,
                      minWidth: 160,
                    }}
                  >
                    <Group justify="space-between" gap="xl" wrap="nowrap">
                      <Stack gap={0}>
                        <Text size="xs" c="dimmed" fw={500}>
                          {place !== null ? `#${place}` : results.rankVisible ? 'Missed Rank' : 'Rank pending'}
                        </Text>
                        <Text fw={700} size="md" style={{ lineHeight: 1.2 }}>
                          {name}
                        </Text>
                      </Stack>
                      <Text fw={800} style={{ fontSize: 36, lineHeight: 1 }}>
                        {missedRank ? '—' : rankPoints}
                      </Text>
                    </Group>
                    {missedRank && results.rankComplete && (
                      <Text size="xs" c="dimmed">
                        {missedRankCredit} season points
                      </Text>
                    )}
                  </td>

                  <td style={{ padding: '4px 10px', verticalAlign: 'middle' }}>
                    <Group gap={3} wrap="nowrap">
                      {rankedPicks.length > 0 ? (
                        rankedPicks.map((pick) => (
                          <PickCell
                            key={pick.gameId}
                            teamId={pick.winner}
                            status={pick.status}
                            rank={pick.rank}
                            isBonus={lowFiveBonus && pick.rank <= 5}
                          />
                        ))
                      ) : (
                        <Text c="dimmed" size="sm">
                          No picks
                        </Text>
                      )}
                    </Group>
                  </td>

                  <td style={{ padding: '4px 10px', verticalAlign: 'middle' }}>
                    <Group gap={3} wrap="nowrap">
                      <Text fw={600}>{fileWins}</Text>
                      {filedPicks.length > 0 ? (
                        filedPicks.map((pick) => (
                          <PickCell key={pick.gameId} teamId={pick.winner} status={pick.status} />
                        ))
                      ) : (
                        <Text c="dimmed" size="sm">
                          No picks
                        </Text>
                      )}
                    </Group>
                  </td>
                </tr>
              );
            },
          )}
        </tbody>
      </table>
    </Box>
  );
}
