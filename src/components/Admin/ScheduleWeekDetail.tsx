import '@mantine/dates/styles.css';
import { useMemo, useState } from 'react';
import { useSessionStorage } from '@mantine/hooks';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Divider,
  Grid,
  Group,
  MultiSelect,
  NumberInput,
  Paper,
  Radio,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
  Textarea,
} from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';

import { updateScheduleWeek } from '@/app/API/adminFunctions';
import { keys } from '@/app/API/queryKeys';
import { weekDetailQuery } from '@/app/API/scheduleFunctions';
import { seasonLeaderboardQuery } from '@/app/API/scoreFunctions';
import { useAuth } from '@/app/context/auth/useAuth';
import { getWeekLabel } from '@/components/shared/scheduleDisplay';
import { getPlayoffRoundNumber } from '@/types/playoff-schedule';
import type { ScheduleGame, WeekMeta, WeekUpdateBody } from '@/types/schedules';

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Formats an ISO timestamp in the viewer's local timezone and includes
 * the timezone abbreviation to remove ambiguity.
 */
function formatLocalDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function formatKickoff(startTime: string): string {
  return formatLocalDateTime(startTime);
}

function getLocalTimeZoneLabel(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local Time';
  } catch {
    return 'Local Time';
  }
}

const SEASON_TYPE_LABELS: Record<string, string> = {
  '1': 'Preseason',
  '2': 'Regular Season',
  '3': 'Playoffs',
};

// ── Form state types ──────────────────────────────────────────────────────────

interface MetaFormState {
  is_published: boolean;
  submission_opens_at: string | null;
  submission_closes_at: string | null;
  notes: string;
  round_name: string;
  playoff_excluded_player_ids: string[];
}

interface GameFormState {
  include_in_rank: boolean;
  include_in_file: boolean;
  description: string;
  special_tag: string;
  is_wagerable: boolean;
  home_spread: number | '';
}

function metaToFormState(meta: WeekMeta): MetaFormState {
  return {
    is_published: meta.is_published,
    submission_opens_at: meta.submission_opens_at ?? null,
    submission_closes_at: meta.submission_closes_at,
    notes: meta.notes ?? '',
    round_name: meta.round_name ?? '',
    playoff_excluded_player_ids: meta.playoff_excluded_player_ids ?? [],
  };
}

function gameToFormState(game: ScheduleGame): GameFormState {
  return {
    include_in_rank: game.include_in_rank ?? false,
    include_in_file: game.include_in_file ?? false,
    description: game.description ?? '',
    special_tag: game.special_tag ?? '',
    is_wagerable: game.is_wagerable ?? false,
    home_spread: game.home_spread ?? '',
  };
}

function buildSaveBody(
  meta: WeekMeta,
  metaForm: MetaFormState,
  gamesForms: Record<string, GameFormState>,
  games: ScheduleGame[],
): WeekUpdateBody {
  const baseMeta = {
    is_published: metaForm.is_published,
    submission_opens_at: metaForm.submission_opens_at
      ? new Date(metaForm.submission_opens_at.replace(' ', 'T')).toISOString()
      : null,
    submission_closes_at: new Date((metaForm.submission_closes_at ?? '').replace(' ', 'T')).toISOString(),
    notes: metaForm.notes || null,
  };

  if (meta.kind === 'playoff') {
    const round = getPlayoffRoundNumber({ week: meta.week, round_name: metaForm.round_name });
    return {
      meta: {
        ...baseMeta,
        round_name: metaForm.round_name,
        allow_straight_bets: round !== null,
        allow_parlay: round === 1 || round === 2,
        parlay_leg_count: 4,
        ...(round === 1 && { playoff_excluded_player_ids: metaForm.playoff_excluded_player_ids }),
      },
      games: games.map((game) => {
        const form = gamesForms[game.game_id];
        return {
          game_id: game.game_id,
          is_wagerable: form?.is_wagerable ?? false,
          home_spread: typeof form?.home_spread === 'number' ? form.home_spread : null,
        };
      }),
    };
  }

  return {
    meta: baseMeta,
    games: games.map((g) => ({
      game_id: g.game_id,
      include_in_rank: gamesForms[g.game_id]?.include_in_rank ?? false,
      include_in_file: gamesForms[g.game_id]?.include_in_file ?? false,
      description: gamesForms[g.game_id]?.description || null,
      special_tag: gamesForms[g.game_id]?.special_tag || null,
    })),
  };
}

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  year: string;
  seasonType: string;
  week: string;
}

export default function ScheduleWeekDetail({ year, seasonType, week }: Props) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [, setSearchParams] = useSearchParams();
  const localTimeZone = useMemo(() => getLocalTimeZoneLabel(), []);

  const { data: detail, isLoading } = useQuery(weekDetailQuery(year, seasonType, week));
  const isWildcard = detail?.meta.kind === 'playoff' && getPlayoffRoundNumber(detail.meta) === 1;
  const roster = useQuery({
    ...seasonLeaderboardQuery(year),
    enabled: isWildcard,
  });

  const [draft, setDraft, clearDraft] = useSessionStorage<{
    meta: Partial<MetaFormState>;
    games: Record<string, Partial<GameFormState>>;
  } | null>({
    key: `schedule-draft:${user?.id}:${year}:${seasonType}:${week}`,
    defaultValue: null,
    getInitialValueInEffect: false,
  });
  const [closesAtError, setClosesAtError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const metaForm = detail
    ? { ...metaToFormState(detail.meta), ...draft?.meta, ...(detail.meta.is_published && { is_published: true }) }
    : null;
  const gamesForms = Object.fromEntries(
    (detail?.games ?? []).map((game) => [game.game_id, { ...gameToFormState(game), ...draft?.games[game.game_id] }]),
  );

  const saveMutation = useMutation({
    mutationFn: () =>
      updateScheduleWeek(year, seasonType, week, buildSaveBody(detail!.meta, metaForm!, gamesForms, detail!.games)),
    onSuccess: async (data) => {
      const detailKey = keys.weekDetail(year, seasonType, week);
      await queryClient.cancelQueries({ queryKey: detailKey });
      const feed = new Map(detail?.games.map((game) => [game.game_id, game.espn]));
      queryClient.setQueryData(detailKey, {
        ...data,
        games: data.games.map((game) => ({ ...game, espn: feed.get(game.game_id) })),
      });
      void queryClient.invalidateQueries({ queryKey: keys.scheduleWeeks(year, seasonType) });
      void queryClient.invalidateQueries({ queryKey: keys.publishedSchedules });
      void queryClient.invalidateQueries({ queryKey: keys.playoffResults(year) });
      void queryClient.invalidateQueries({ queryKey: keys.playoffBudgets(year) });
      if (seasonType === '2') {
        void queryClient.invalidateQueries({ queryKey: keys.fileDeadlines(year) });
        void queryClient.invalidateQueries({ queryKey: keys.weeklyResults(year, week) });
        void queryClient.invalidateQueries({ queryKey: keys.seasonLeaderboard(year) });
      }
      clearDraft();
      setSaveError(null);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 4000);
    },
    onError: (err) => {
      setSaveError(err instanceof Error ? err.message : 'Save failed');
      setSaveSuccess(false);
    },
  });

  function handleBack() {
    setSearchParams({ year, seasonType }, { replace: true });
  }

  function updateMeta<K extends keyof MetaFormState>(key: K, value: MetaFormState[K]) {
    setDraft((prev) => ({ meta: { ...prev?.meta, [key]: value }, games: prev?.games ?? {} }));
  }

  function updateGame(gameId: string, updates: Partial<GameFormState>) {
    setDraft((prev) => ({
      meta: prev?.meta ?? {},
      games: { ...prev?.games, [gameId]: { ...prev?.games[gameId], ...updates } },
    }));
  }

  if (isLoading) {
    return (
      <Stack gap="lg">
        <Skeleton height={44} width={180} radius="md" />
        <Skeleton height={36} radius="md" />
        <Grid gutter="lg">
          <Grid.Col span={{ base: 12, md: 4 }}>
            <Skeleton height={380} radius="md" />
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 8 }}>
            <Stack gap="sm">
              {Array.from({ length: 5 }, (_, index) => `game-${index}`).map((key) => (
                <Skeleton key={key} height={110} radius="md" />
              ))}
            </Stack>
          </Grid.Col>
        </Grid>
      </Stack>
    );
  }

  if (!detail || !metaForm) {
    return (
      <Stack gap="md">
        <Button variant="subtle" w="fit-content" px={0} onClick={handleBack}>
          ← Back to Schedule
        </Button>
        <Alert color="red" title="Failed to load week">
          Could not load week details. Go back and try again.
        </Alert>
      </Stack>
    );
  }

  const isPlayoff = detail.meta.kind === 'playoff';
  const locked = isPlayoff && detail.meta.is_published;
  const rankChanged =
    !isPlayoff &&
    detail.meta.is_published &&
    detail.games.some((game) => Boolean(game.include_in_rank) !== gamesForms[game.game_id].include_in_rank);
  const weekLabel = getWeekLabel(detail.meta);
  const seasonLabel = SEASON_TYPE_LABELS[seasonType] ?? `Season ${seasonType}`;
  const saveButton = !locked && (
    <Button
      size="md"
      loading={saveMutation.isPending}
      onClick={() => {
        if (!metaForm.submission_closes_at) {
          setClosesAtError('Submission close time is required');
          return;
        }
        setClosesAtError(null);
        saveMutation.mutate();
      }}
      style={{
        backgroundColor: 'var(--app-primary-button-bg)',
        color: 'var(--app-primary-button-text)',
      }}
    >
      Save Changes
    </Button>
  );

  const sortedGames = [...detail.games].sort((a, b) => {
    const ta = a.espn?.start_time ?? '';
    const tb = b.espn?.start_time ?? '';
    return ta.localeCompare(tb);
  });

  return (
    <Stack gap="lg">
      <Stack gap={6}>
        <Group justify="space-between" gap="sm">
          <Button variant="subtle" w="fit-content" px={0} onClick={handleBack}>
            ← Back to Schedule
          </Button>
          {saveButton}
        </Group>
        <Group gap="sm" align="center" wrap="wrap">
          <Title order={2} lh={1}>
            {weekLabel}
          </Title>
          <Text size="lg" c="dimmed">
            {year} · {seasonLabel}
          </Text>
          <Badge color={metaForm.is_published ? 'green' : 'yellow'} variant="light">
            {metaForm.is_published ? 'Published' : 'Draft'}
          </Badge>
        </Group>
      </Stack>

      {saveError && (
        <Alert color="red" title="Save failed" withCloseButton onClose={() => setSaveError(null)}>
          {saveError}
        </Alert>
      )}
      {saveSuccess && (
        <Alert color="green" title="Saved">
          Week saved successfully.
        </Alert>
      )}

      {locked && <Alert color="blue">This round’s schedule and spreads were locked at publication.</Alert>}
      {rankChanged && (
        <Alert color="orange">Saving this Rank lineup will require players to resubmit their Rank picks.</Alert>
      )}
      <fieldset disabled={locked || saveMutation.isPending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <Grid gutter="lg">
          <Grid.Col span={{ base: 12, md: 4 }}>
            <Paper withBorder p="lg" radius="md" h="100%">
              <Stack gap="md">
                <Text fw={700} size="sm" tt="uppercase" c="dimmed">
                  Week Settings
                </Text>

                <Switch
                  label="Published"
                  description={
                    isPlayoff
                      ? 'Publishing locks the spreads and betting window.'
                      : 'Visible to all participants when enabled.'
                  }
                  size="md"
                  color="green"
                  checked={metaForm.is_published}
                  disabled={detail.meta.is_published}
                  onChange={(e) => updateMeta('is_published', e.currentTarget.checked)}
                />

                <Divider />

                <Stack gap="xs">
                  <Text size="xs" fw={600} c="dimmed" tt="uppercase">
                    Submission Window ({localTimeZone})
                  </Text>
                  <DateTimePicker
                    label="Opens at"
                    placeholder="Pick date & time"
                    value={metaForm.submission_opens_at}
                    onChange={(val) => updateMeta('submission_opens_at', val)}
                    valueFormat="MMM D, YYYY h:mm A"
                    clearable
                    size="sm"
                  />
                  <DateTimePicker
                    label="Closes at"
                    placeholder="Pick date & time"
                    value={metaForm.submission_closes_at}
                    onChange={(val) => {
                      updateMeta('submission_closes_at', val);
                      if (val) setClosesAtError(null);
                    }}
                    valueFormat="MMM D, YYYY h:mm A"
                    size="sm"
                    withAsterisk
                    error={closesAtError}
                  />
                </Stack>

                <Textarea
                  label="Notes"
                  placeholder="Optional notes visible to admins only..."
                  value={metaForm.notes}
                  onChange={(e) => updateMeta('notes', e.currentTarget.value)}
                  minRows={2}
                  autosize
                />

                {isPlayoff && (
                  <>
                    <Divider label="Playoff Settings" labelPosition="left" />
                    <TextInput
                      label="Round Name"
                      placeholder="e.g. Divisional Round"
                      value={metaForm.round_name}
                      onChange={(e) => updateMeta('round_name', e.currentTarget.value)}
                    />
                    {isWildcard && (
                      <MultiSelect
                        label="Players excluded from this season’s playoffs"
                        description="Select players who dropped out of this season’s pool."
                        data={(roster.data?.players ?? []).map((player) => ({
                          value: player.playerId,
                          label: player.name,
                        }))}
                        value={metaForm.playoff_excluded_player_ids}
                        onChange={(ids) => updateMeta('playoff_excluded_player_ids', ids)}
                        disabled={roster.isPending || roster.isError || locked}
                        error={roster.isError ? 'Failed to load the season roster.' : undefined}
                        searchable
                      />
                    )}
                  </>
                )}
              </Stack>
            </Paper>
          </Grid.Col>

          <Grid.Col span={{ base: 12, md: 8 }}>
            <Stack gap="sm">
              <Text fw={700} size="sm" tt="uppercase" c="dimmed">
                {sortedGames.length} {sortedGames.length === 1 ? 'Game' : 'Games'}
              </Text>

              {sortedGames.length === 0 && (
                <Paper withBorder p="xl" radius="md" ta="center">
                  <Text size="sm" c="dimmed">
                    No games configured for this week.
                  </Text>
                </Paper>
              )}

              {sortedGames.map((game) => {
                const form = gamesForms[game.game_id];
                if (!form) return null;
                const espn = game.espn;

                return (
                  <Paper key={game.game_id} withBorder p="md" radius="md">
                    <Stack gap="sm">
                      <Group justify="space-between" align="flex-start" wrap="nowrap">
                        <Stack gap={2}>
                          {espn ? (
                            <>
                              <Text fw={700} size="lg" lh={1.2}>
                                {espn.away} @ {espn.home}
                              </Text>
                              <Text size="xs" c="dimmed">
                                {formatKickoff(espn.start_time)}
                              </Text>
                              {espn.venue_full_name && (
                                <Text size="xs" c="dimmed">
                                  {espn.venue_full_name}
                                  {espn.venue_city ? `, ${espn.venue_city}` : ''}
                                  {espn.venue_state ? `, ${espn.venue_state}` : ''}
                                </Text>
                              )}
                            </>
                          ) : (
                            <Text size="sm" c="dimmed">
                              Game {game.game_id} · ESPN data not yet available
                            </Text>
                          )}
                        </Stack>
                        <Group gap={4} wrap="nowrap">
                          {espn?.is_international && (
                            <Badge size="xs" color="orange" variant="light">
                              Intl
                            </Badge>
                          )}
                          {espn?.neutral_site && (
                            <Badge size="xs" color="gray" variant="light">
                              Neutral
                            </Badge>
                          )}
                        </Group>
                      </Group>

                      <Divider />

                      {isPlayoff ? (
                        <Group align="end">
                          <Switch
                            label="Wagerable"
                            checked={form.is_wagerable}
                            onChange={(e) => updateGame(game.game_id, { is_wagerable: e.currentTarget.checked })}
                          />
                          {form.is_wagerable && (
                            <NumberInput
                              label="Home spread"
                              description="Use the circulated line. Negative means the home team is favored."
                              value={form.home_spread}
                              step={0.5}
                              onChange={(value) =>
                                updateGame(game.game_id, { home_spread: typeof value === 'number' ? value : '' })
                              }
                            />
                          )}
                        </Group>
                      ) : (
                        <Stack gap="sm">
                          <Group gap="xl" wrap="wrap" align="flex-start">
                            <Radio.Group
                              label="Include in"
                              value={form.include_in_rank ? 'in_rank' : form.include_in_file ? 'in_file' : 'unused'}
                              onChange={(val) =>
                                updateGame(game.game_id, {
                                  include_in_rank: val === 'in_rank',
                                  include_in_file: val === 'in_file',
                                })
                              }
                            >
                              <Group gap="sm" mt={6}>
                                <Radio value="in_rank" label="Rank" />
                                <Radio value="in_file" label="File" />
                                <Radio value="unused" label="Unused" />
                              </Group>
                            </Radio.Group>

                            {!form.include_in_rank && form.include_in_file && (
                              <Radio.Group
                                label="Special tag"
                                value={
                                  form.special_tag === 'thanksgiving' || form.special_tag === 'christmas'
                                    ? form.special_tag
                                    : 'none'
                                }
                                onChange={(val) => updateGame(game.game_id, { special_tag: val === 'none' ? '' : val })}
                              >
                                <Group gap="sm" mt={6}>
                                  <Radio value="none" label="None" />
                                  <Radio value="thanksgiving" label="Thanksgiving" />
                                  <Radio value="christmas" label="Christmas" />
                                </Group>
                              </Radio.Group>
                            )}
                          </Group>

                          <TextInput
                            label="Description"
                            placeholder="Optional note..."
                            value={form.description}
                            onChange={(e) => updateGame(game.game_id, { description: e.currentTarget.value })}
                            size="xs"
                          />
                        </Stack>
                      )}
                    </Stack>
                  </Paper>
                );
              })}
            </Stack>
          </Grid.Col>
        </Grid>
      </fieldset>

      {saveButton && (
        <Group justify="flex-end" pt="xs">
          {saveButton}
        </Group>
      )}
    </Stack>
  );
}
