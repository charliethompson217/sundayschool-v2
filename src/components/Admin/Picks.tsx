import {
  Alert,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconClock, IconCoin, IconDownload, IconTrophy, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';

import { usersQuery, adminSubmissionsQuery } from '@/app/API/adminFunctions';
import { weekDetailQuery } from '@/app/API/scheduleFunctions';
import getLogo from '@/assets/logo-map';
import PeriodPicker from '@/components/shared/PeriodPicker';
import { getWeekLabel } from '@/components/shared/scheduleDisplay';
import type { TeamID } from '@/types/teams';
import { getTeamName } from '@/types/teams';

import { buildWeeklyPicksCsv } from './picksCsv';
import SeasonFilters from './SeasonFilters';
import { useScheduleFilter } from './useScheduleFilter';

const CELL_SIZE = 52;

// ── Team logo cell ────────────────────────────────────────────────────────────

function TeamCell({ teamId, rank }: { teamId: TeamID; rank?: number }) {
  return (
    <Tooltip label={getTeamName(teamId, 'full')} withArrow>
      <Box
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          width: CELL_SIZE,
          height: CELL_SIZE,
          backgroundColor: 'var(--mantine-color-default-border)',
          borderRadius: 8,
          flexShrink: 0,
          gap: 2,
        }}
      >
        <img src={getLogo(teamId)} alt={teamId} style={{ width: 28, height: 28, objectFit: 'contain' }} />
        {rank !== undefined && (
          <Text size="xs" fw={800} c="dimmed" lh={1}>
            {rank}
          </Text>
        )}
      </Box>
    </Tooltip>
  );
}

function SubmittedAt({ iso }: { iso: string }) {
  return (
    <Group gap={4}>
      <IconClock size={11} color="var(--mantine-color-dimmed)" />
      <Text size="xs" c="dimmed">
        {new Date(iso).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })}
      </Text>
    </Group>
  );
}

// ── "Did not submit" placeholder ──────────────────────────────────────────────

function NotSubmittedRow({ name }: { name: string }) {
  return (
    <Paper p="sm" radius="md" withBorder style={{ opacity: 0.55 }}>
      <Group gap="sm">
        <ThemeIcon size={32} radius="xl" color="gray" variant="light">
          <IconX size={16} />
        </ThemeIcon>
        <Stack gap={0}>
          <Text fw={600} size="sm">
            {name}
          </Text>
          <Text size="xs" c="dimmed">
            No submission
          </Text>
        </Stack>
      </Group>
    </Paper>
  );
}

// ── Regular season picks card ─────────────────────────────────────────────────

function RegularPicksCard({
  name,
  rankedPicks,
  filedPicks,
  submittedAt,
}: {
  name: string;
  rankedPicks: { gameId: string; winner: TeamID }[];
  filedPicks: { gameId: string; winner: TeamID }[];
  submittedAt: string;
}) {
  const n = rankedPicks.length;
  return (
    <Paper p="sm" radius="md" withBorder>
      <Stack gap="xs">
        <Group justify="space-between" align="center">
          <Group gap="sm" align="center">
            <ThemeIcon size={32} radius="xl" color="green" variant="light">
              <IconCheck size={16} />
            </ThemeIcon>
            <Stack gap={0}>
              <Text fw={600} size="sm">
                {name}
              </Text>
              <SubmittedAt iso={submittedAt} />
            </Stack>
          </Group>
          <Group gap="xs">
            <Badge size="sm" variant="light" color="blue">
              {n} ranked
            </Badge>
            {filedPicks.length > 0 && (
              <Badge size="sm" variant="light" color="gray">
                {filedPicks.length} bonus
              </Badge>
            )}
          </Group>
        </Group>

        {rankedPicks.length > 0 && (
          <>
            <Text size="xs" c="dimmed" fw={500}>
              Ranked picks — most confident first
            </Text>
            <Box style={{ overflowX: 'auto' }}>
              <Group gap={4} wrap="nowrap">
                {rankedPicks.map((pick, i) => (
                  <TeamCell key={pick.gameId} teamId={pick.winner} rank={n - i} />
                ))}
              </Group>
            </Box>
          </>
        )}

        {filedPicks.length > 0 && (
          <>
            <Divider />
            <Text size="xs" c="dimmed" fw={500}>
              Bonus picks
            </Text>
            <Box style={{ overflowX: 'auto' }}>
              <Group gap={4} wrap="nowrap">
                {filedPicks.map((pick) => (
                  <TeamCell key={pick.gameId} teamId={pick.winner} />
                ))}
              </Group>
            </Box>
          </>
        )}
      </Stack>
    </Paper>
  );
}

// ── Playoff picks card ────────────────────────────────────────────────────────

// Maps ESPN game_id → { home, away } using the week's schedule detail
type GameMap = Record<string, { home: TeamID; away: TeamID }>;

function PlayoffPicksCard({
  name,
  straightBets,
  parlayBet,
  submittedAt,
  gameMap,
}: {
  name: string;
  straightBets: { gameId: string; winner: TeamID; amount: number }[];
  parlayBet: { legs: { gameId: string; winner: TeamID }[]; amount: number } | null;
  submittedAt: string;
  gameMap: GameMap;
}) {
  const totalWagered = straightBets.reduce((s, b) => s + b.amount, 0) + (parlayBet?.amount ?? 0);

  function opponentForTeam(gameId: string, team: TeamID): TeamID | null {
    const g = gameMap[gameId];
    if (!g) return null;
    if (team === g.home) return g.away;
    if (team === g.away) return g.home;
    return null;
  }

  const hasAnyBet = straightBets.length > 0 || !!parlayBet;

  return (
    <Paper p="sm" radius="md" withBorder>
      <Stack gap="xs">
        {/* Header */}
        <Group justify="space-between" align="center">
          <Group gap="sm" align="center">
            <ThemeIcon size={32} radius="xl" color="yellow" variant="light">
              <IconTrophy size={16} />
            </ThemeIcon>
            <Stack gap={0}>
              <Text fw={600} size="sm">
                {name}
              </Text>
              <SubmittedAt iso={submittedAt} />
            </Stack>
          </Group>
          {totalWagered > 0 && (
            <Badge size="sm" variant="light" color="yellow" leftSection={<IconCoin size={10} />}>
              {totalWagered.toLocaleString()} wagered
            </Badge>
          )}
        </Group>

        {!hasAnyBet && (
          <Text size="xs" c="dimmed">
            No bets placed this round.
          </Text>
        )}

        {/* Straight bets */}
        {straightBets.length > 0 && (
          <Stack gap={6}>
            <Text size="xs" c="dimmed" fw={500}>
              Straight bets
            </Text>
            {straightBets.map((bet) => {
              const picked = bet.winner;
              const opp = opponentForTeam(bet.gameId, bet.winner);
              return (
                <Group key={bet.gameId} justify="space-between" align="center" wrap="nowrap">
                  <Group gap="xs" wrap="nowrap">
                    <TeamCell teamId={picked} />
                    <Stack gap={0}>
                      <Text size="sm" fw={600}>
                        {getTeamName(picked, 'mascot')}
                      </Text>
                      {opp && (
                        <Text size="xs" c="dimmed">
                          vs {getTeamName(opp, 'mascot')}
                        </Text>
                      )}
                    </Stack>
                  </Group>
                  <Badge variant="light" color="blue" size="md" leftSection={<IconCoin size={11} />}>
                    {bet.amount.toLocaleString()}
                  </Badge>
                </Group>
              );
            })}
          </Stack>
        )}

        {/* Parlay bet */}
        {parlayBet && (
          <>
            {straightBets.length > 0 && <Divider />}
            <Stack gap={6}>
              <Group justify="space-between">
                <Text size="xs" c="dimmed" fw={500}>
                  Parlay — {parlayBet.legs.length} legs
                </Text>
                <Badge variant="light" color="violet" size="md" leftSection={<IconCoin size={11} />}>
                  {parlayBet.amount.toLocaleString()}
                </Badge>
              </Group>
              {parlayBet.legs.map((leg) => {
                const picked = leg.winner;
                const opp = opponentForTeam(leg.gameId, leg.winner);
                return (
                  <Group key={leg.gameId} gap="xs" wrap="nowrap">
                    <Badge size="xs" radius="sm" color="violet" variant="light" w={18} p={0} ta="center">
                      +
                    </Badge>
                    <TeamCell teamId={picked} />
                    <Stack gap={0}>
                      <Text size="sm" fw={600}>
                        {getTeamName(picked, 'mascot')}
                      </Text>
                      {opp && (
                        <Text size="xs" c="dimmed">
                          vs {getTeamName(opp, 'mascot')}
                        </Text>
                      )}
                    </Stack>
                  </Group>
                );
              })}
            </Stack>
          </>
        )}
      </Stack>
    </Paper>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function Picks() {
  const { params, setParams, filter, changeFilter, schedule, weeks } = useScheduleFilter('adminPicks');
  const { year, seasonType } = filter;
  const isPlayoff = seasonType === '3';
  const requestedWeek = params.get('week');
  const now = Date.now();
  const selectedWeek = (
    weeks.find((meta) => meta.week === requestedWeek) ??
    weeks
      .filter((meta) => meta.is_published && (!meta.submission_opens_at || Date.parse(meta.submission_opens_at) <= now))
      .at(-1) ??
    weeks[0]
  )?.week;

  const { data: userList, isError: isUsersError } = useQuery(usersQuery);
  const users = userList ?? [];

  const { data: weekDetail, isError: isWeekDetailError } = useQuery({
    ...weekDetailQuery(year, seasonType, selectedWeek ?? ''),
    enabled: selectedWeek !== undefined,
  });

  // Build gameId → { home, away } map from the week detail's ESPN data
  const gameMap: GameMap = {};
  if (isPlayoff && weekDetail) {
    for (const game of weekDetail.games) {
      if (game.espn?.home && game.espn?.away) {
        gameMap[game.game_id] = {
          home: game.espn.home as TeamID,
          away: game.espn.away as TeamID,
        };
      }
    }
  }

  const {
    data: submissions = {},
    isLoading: isLoadingSubmissions,
    isError: isSubmissionsError,
  } = useQuery({
    ...adminSubmissionsQuery(year, seasonType, selectedWeek ?? ''),
    enabled: selectedWeek !== undefined,
  });

  // ── Derived ──────────────────────────────────────────────────────────────

  const userById = Object.fromEntries(users.map((u) => [u.id, u]));
  const players = users.filter((u) => u.isPlayer);
  const submissionEntries = Object.entries(submissions);
  const notSubmitted = players.filter((u) => !Object.hasOwn(submissions, u.id));

  function getUserName(userId: string, archivedUsername?: string): string {
    const u = userById[userId];
    if (!u) return archivedUsername ?? userId;
    return `${u.firstName} ${u.lastName}`.trim() || u.username;
  }

  function exportPicks() {
    if (!selectedWeek || !weekDetail) return;

    const submittedPicks = submissionEntries.flatMap(([userId, record]) =>
      record.kind === 'regular'
        ? [
            {
              ...record.picks,
              rankedPicks:
                record.picks.rankLineupVersion === weekDetail.meta.rank_lineup_version ? record.picks.rankedPicks : [],
              name: getUserName(userId, record.archived_username),
              teamName: record.archived_username ?? userById[userId]?.username ?? userId,
            },
          ]
        : [],
    );
    const csv = buildWeeklyPicksCsv(submittedPicks, weekDetail.games);
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `picks-${year}-week-${selectedWeek}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <Stack gap="md">
      <Group align="end" gap="sm">
        <SeasonFilters filter={filter} onChange={changeFilter} />
        {selectedWeek && (
          <PeriodPicker
            label={isPlayoff ? 'Round' : 'Week'}
            options={weeks.map((meta) => ({ value: meta.week, label: getWeekLabel(meta) }))}
            value={selectedWeek}
            onChange={(week) => setParams({ ...filter, week })}
          />
        )}
        {selectedWeek && !isPlayoff && (
          <Button
            variant="light"
            leftSection={<IconDownload size={16} />}
            disabled={!userList || !weekDetail || isSubmissionsError || submissionEntries.length === 0}
            onClick={exportPicks}
          >
            Export CSV
          </Button>
        )}
      </Group>

      {schedule.isError && !schedule.data ? (
        <Alert color="red">Failed to load the schedule.</Alert>
      ) : schedule.isPending ? (
        <Skeleton height={100} radius="md" aria-label="Loading schedule" />
      ) : !selectedWeek ? (
        <Text c="dimmed">
          No {isPlayoff ? 'rounds' : 'weeks'} have been imported for {year}.
        </Text>
      ) : !isLoadingSubmissions && !isSubmissionsError ? (
        <Text c="dimmed" size="sm">
          {players.length - notSubmitted.length} of {players.length} players submitted
        </Text>
      ) : null}

      {/* Error */}
      {isSubmissionsError && (
        <Alert color="red" title="Failed to load submissions">
          Something went wrong fetching picks. Please try again.
        </Alert>
      )}
      {selectedWeek && !isPlayoff && ((!weekDetail && isWeekDetailError) || (!userList && isUsersError)) && (
        <Alert color="red">Could not load the player list or week details needed for the CSV export.</Alert>
      )}

      {/* Loading skeletons */}
      {selectedWeek && isLoadingSubmissions && (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          {Array.from({ length: 6 }, (_, index) => `player-${index}`).map((key) => (
            <Skeleton key={key} height={130} radius="md" />
          ))}
        </SimpleGrid>
      )}

      {/* Submissions grid */}
      {selectedWeek && !isLoadingSubmissions && !isSubmissionsError && (
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
          {submissionEntries.map(([userId, record]) => {
            const name = getUserName(userId, record.archived_username);
            if (record.kind === 'regular') {
              return (
                <RegularPicksCard
                  key={userId}
                  name={name}
                  rankedPicks={
                    record.picks.rankLineupVersion === weekDetail?.meta.rank_lineup_version
                      ? record.picks.rankedPicks
                      : []
                  }
                  filedPicks={record.picks.filedPicks}
                  submittedAt={record.submitted_at}
                />
              );
            }
            return (
              <PlayoffPicksCard
                key={userId}
                name={name}
                straightBets={record.picks.straightBets}
                parlayBet={record.picks.parlayBet}
                submittedAt={record.submitted_at}
                gameMap={gameMap}
              />
            );
          })}

          {notSubmitted.map((u) => (
            <NotSubmittedRow key={u.id} name={`${u.firstName} ${u.lastName}`.trim() || u.username} />
          ))}
        </SimpleGrid>
      )}

      {/* Empty state */}
      {selectedWeek &&
        !isLoadingSubmissions &&
        !isSubmissionsError &&
        submissionEntries.length === 0 &&
        players.length === 0 && (
          <Paper withBorder p="xl" radius="md" ta="center">
            <Text size="lg" fw={600} mb="xs">
              No submissions yet
            </Text>
            <Text size="sm" c="dimmed">
              {isPlayoff
                ? 'No playoff bets have been placed for this round.'
                : 'No picks have been submitted for this week.'}
            </Text>
          </Paper>
        )}
    </Stack>
  );
}
