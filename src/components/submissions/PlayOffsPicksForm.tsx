import { useState } from 'react';
import { useSessionStorage } from '@mantine/hooks';

import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Divider,
  Group,
  Loader,
  NumberInput,
  Paper,
  Stack,
  Switch,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { IconCircleCheck, IconCoin, IconLock } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';

import { weekDetailQuery, weekDetailToPlayoffGames, type PlayoffWageableGame } from '@/app/API/scheduleFunctions';
import { getWeekLabel } from '@/components/shared/scheduleDisplay';
import { playoffBudgetQuery } from '@/app/API/scoreFunctions';
import { useAuth } from '@/app/context/auth/useAuth';
import { getPlayoffRules } from '@/types/playoff-schedule';
import { playoffBudgetMessages } from '@/types/results';
import type { WeekMeta } from '@/types/schedules';
import { getFormSubmissionCutoff } from '@/types/submission-window';
import type { PlayOffsPicksSubmission, PlayoffParlayLeg, PlayoffStraightBet } from '@/types/submissions';
import { getTeamName, type TeamID } from '@/types/teams';

import ChooseTeam from './ChooseTeam';
import { useDeadlineClock, useFormOpenedAt } from './useDeadlineClock';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatSpread(points: number): string {
  const sign = points > 0 ? '+' : '';
  return `${sign}${points}`;
}

// ── Straight bet card ─────────────────────────────────────────────────────────

type StraightBetDraft = {
  enabled: boolean;
  winner: TeamID | null;
  amount: number | '';
};

function StraightBetCard({
  game,
  draft,
  readOnly,
  onChange,
}: {
  game: PlayoffWageableGame;
  draft: StraightBetDraft;
  readOnly: boolean;
  onChange: (next: StraightBetDraft) => void;
}) {
  return (
    <Paper p="md" radius="md" withBorder>
      <Stack gap="sm">
        <Group justify="space-between" align="center">
          <Text fw={600} size="sm">
            {getTeamName(game.away, 'mascot')} @ {getTeamName(game.home, 'mascot')}
          </Text>
          {!readOnly && (
            <Switch
              checked={draft.enabled}
              onChange={(e) => onChange({ ...draft, enabled: e.currentTarget.checked })}
              label="Bet this game"
              size="sm"
            />
          )}
          {readOnly && draft.enabled && (
            <Badge variant="light" color="blue" size="sm">
              Bet placed
            </Badge>
          )}
        </Group>

        {(draft.enabled || readOnly) && (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              Pick a side to cover the spread
            </Text>
            <ChooseTeam
              homeTeamID={game.home}
              awayTeamID={game.away}
              value={draft.winner}
              onChange={(v) => {
                if (v === game.home || v === game.away) onChange({ ...draft, winner: v });
              }}
              spreadLabels={{
                home: formatSpread(game.spread),
                away: formatSpread(-game.spread),
              }}
            />
            <NumberInput
              label="Amount (playoff bucks)"
              placeholder="0"
              min={1}
              allowDecimal={false}
              value={draft.amount}
              onChange={(v) => onChange({ ...draft, amount: typeof v === 'string' ? '' : v })}
              disabled={readOnly}
              size="sm"
              leftSection={<IconCoin size={14} />}
            />
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}

// ── Parlay leg row ────────────────────────────────────────────────────────────

type ParlayLegDraft = {
  selected: boolean;
  winner: TeamID | null;
};

function ParlayLegRow({
  game,
  draft,
  readOnly,
  onChange,
}: {
  game: PlayoffWageableGame;
  draft: ParlayLegDraft;
  readOnly: boolean;
  onChange: (next: ParlayLegDraft) => void;
}) {
  return (
    <Paper p="sm" radius="md" withBorder>
      <Stack gap="xs">
        <Group align="center" gap="sm">
          {!readOnly && (
            <Checkbox
              checked={draft.selected}
              onChange={(e) =>
                onChange({
                  ...draft,
                  selected: e.currentTarget.checked,
                  winner: e.currentTarget.checked ? draft.winner : null,
                })
              }
            />
          )}
          <Text size="sm" fw={draft.selected ? 600 : 400}>
            {getTeamName(game.away, 'mascot')} @ {getTeamName(game.home, 'mascot')}
          </Text>
          {readOnly && draft.selected && (
            <Badge variant="dot" color="green" size="sm">
              In parlay
            </Badge>
          )}
        </Group>
        {draft.selected && (
          <ChooseTeam
            homeTeamID={game.home}
            awayTeamID={game.away}
            value={draft.winner}
            onChange={(v) => {
              if (v === game.home || v === game.away) onChange({ ...draft, winner: v });
            }}
            spreadLabels={{
              home: formatSpread(game.spread),
              away: formatSpread(-game.spread),
            }}
          />
        )}
      </Stack>
    </Paper>
  );
}

// ── Main form ─────────────────────────────────────────────────────────────────

type Props = {
  weekMeta: WeekMeta;
  onSubmit: (submission: PlayOffsPicksSubmission) => Promise<void>;
  existingSubmission?: PlayOffsPicksSubmission;
};

export function PlayOffsPicksForm({ weekMeta, onSubmit, existingSubmission }: Props) {
  const { user } = useAuth();
  const inactive = user?.isActive === false;
  const openedAt = useFormOpenedAt();
  const configuredDeadline = Date.parse(weekMeta.submission_closes_at);
  const schedule = useQuery({
    ...weekDetailQuery(weekMeta.year, weekMeta.season_type, weekMeta.week),
    select: weekDetailToPlayoffGames,
    refetchInterval: !inactive && Date.now() < getFormSubmissionCutoff(configuredDeadline, openedAt) ? 60_000 : false,
  });
  const deadline = schedule.data?.deadline ?? configuredDeadline;
  const cutoff = getFormSubmissionCutoff(deadline, openedAt);
  const open = Date.now() < cutoff;
  useDeadlineClock(open ? cutoff : Infinity);
  const locked = inactive || !open || schedule.data?.hasScores === true;
  const budget = useQuery({
    ...playoffBudgetQuery(weekMeta.year, user?.id, weekMeta.week),
    enabled: user?.isActive === true && !locked && schedule.data?.hasConfirmedMatchups !== false,
    refetchInterval: ({ state }) => (state.data?.status === 'ready' ? false : 60_000),
  });

  if (schedule.isPending) return <Loader aria-label="Loading playoff bets" />;
  if (!schedule.data) return <Alert color="red">Failed to load the round. Please try again.</Alert>;
  const { games, hasConfirmedMatchups } = schedule.data;
  if (!games.length) return <Alert>The commissioner has yet to publish spreads for these games.</Alert>;
  const balance = !inactive && budget.data?.status === 'ready' ? budget.data.balance : null;
  if (!locked) {
    if (!hasConfirmedMatchups) return <Alert>The commissioner needs to confirm the matchups for this round.</Alert>;
    if (budget.isPending) return <Loader aria-label="Loading playoff bets" />;
    if (!budget.data) return <Alert color="red">Failed to load your Playoff Bucks. Please try again.</Alert>;
    if (budget.data.status !== 'ready') return <Alert>{playoffBudgetMessages[budget.data.status]}</Alert>;
  }

  return (
    <PlayOffsPicksFormInner
      weekMeta={weekMeta}
      draftKey={`playoff-picks:${user?.id}:${weekMeta.year}:${weekMeta.week}`}
      games={games}
      onSubmit={onSubmit}
      existingSubmission={existingSubmission}
      readOnly={locked}
      cutoff={cutoff}
      inactive={inactive}
      playoffsBucks={balance}
    />
  );
}

// ── Inner (has games) ─────────────────────────────────────────────────────────

type InnerProps = {
  draftKey: string;
  weekMeta: WeekMeta;
  games: PlayoffWageableGame[];
  onSubmit: (submission: PlayOffsPicksSubmission) => Promise<void>;
  existingSubmission?: PlayOffsPicksSubmission;
  readOnly: boolean;
  cutoff: number;
  inactive: boolean;
  playoffsBucks: number | null;
};

function initStraightBetDrafts(
  games: PlayoffWageableGame[],
  existingSubmission?: PlayOffsPicksSubmission,
): Record<string, StraightBetDraft> {
  return Object.fromEntries(
    games.map((g) => {
      const existing = existingSubmission?.straightBets.find((b) => b.gameId === g.gameId);
      return [
        g.gameId,
        existing
          ? { enabled: true, winner: existing.winner, amount: existing.amount }
          : { enabled: false, winner: null, amount: '' },
      ];
    }),
  );
}

function initParlayLegDrafts(
  games: PlayoffWageableGame[],
  existingSubmission?: PlayOffsPicksSubmission,
): Record<string, ParlayLegDraft> {
  return Object.fromEntries(
    games.map((g) => {
      const leg = existingSubmission?.parlayBet?.legs.find((l) => l.gameId === g.gameId);
      return [g.gameId, { selected: !!leg, winner: leg?.winner ?? null }];
    }),
  );
}

function betWinnerLabel(game: PlayoffWageableGame, winner: TeamID): string {
  const spread = winner === game.home ? game.spread : -game.spread;
  return `${getTeamName(winner, 'mascot')} ${formatSpread(spread)}`;
}

function PlayOffsPicksFormInner({
  draftKey,
  weekMeta,
  games,
  onSubmit,
  existingSubmission,
  readOnly,
  cutoff,
  inactive,
  playoffsBucks,
}: InnerProps) {
  const { allowStraightBets: allowStraight, parlayLegCount } = getPlayoffRules(weekMeta);
  const allowParlay = parlayLegCount !== null;
  const budget = playoffsBucks ?? 0;

  const [reviewDraft, setReviewDraft, clearReviewDraft] = useSessionStorage<PlayOffsPicksSubmission | null>({
    key: `${draftKey}:review`,
    defaultValue: null,
    getInitialValueInEffect: false,
  });
  const [straightEdits, setStraightEdits, clearStraightEdits] = useSessionStorage<Record<string, StraightBetDraft>>({
    key: `${draftKey}:straight`,
    defaultValue: {},
    getInitialValueInEffect: false,
  });
  const [parlayEdits, setParlayEdits, clearParlayEdits] = useSessionStorage<Record<string, ParlayLegDraft>>({
    key: `${draftKey}:parlay`,
    defaultValue: {},
    getInitialValueInEffect: false,
  });
  const [amountEdit, setParlayAmount, clearAmountEdit] = useSessionStorage<number | '' | null>({
    key: `${draftKey}:amount`,
    defaultValue: null,
    getInitialValueInEffect: false,
  });
  const straightDrafts = initStraightBetDrafts(games, existingSubmission);
  const parlayDrafts = initParlayLegDrafts(games, existingSubmission);
  for (const game of games) {
    if (straightEdits[game.gameId]) straightDrafts[game.gameId] = straightEdits[game.gameId];
    if (parlayEdits[game.gameId]) parlayDrafts[game.gameId] = parlayEdits[game.gameId];
  }
  const parlayAmount = amountEdit ?? existingSubmission?.parlayBet?.amount ?? '';
  const pendingSubmission = readOnly ? null : reviewDraft;
  const step = readOnly || pendingSubmission ? 'review' : 'edit';
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<PlayOffsPicksSubmission | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isResubmission = existingSubmission !== undefined;

  // Compute totals (used in edit step)
  const straightTotal = Object.values(straightDrafts).reduce((sum, d) => {
    if (d.enabled && typeof d.amount === 'number') return sum + d.amount;
    return sum;
  }, 0);
  const selectedParlayLegs = Object.entries(parlayDrafts).filter(([, d]) => d.selected);
  const parlayTotal = selectedParlayLegs.length > 0 && typeof parlayAmount === 'number' ? parlayAmount : 0;
  const totalBet = straightTotal + parlayTotal;
  const overBudget = totalBet > budget;

  // Parlay validation
  const parlayLegCountMet = selectedParlayLegs.length === parlayLegCount;
  const parlayAllSidesPicked = selectedParlayLegs.every(([, d]) => d.winner !== null);

  function buildSubmission(): PlayOffsPicksSubmission | null {
    const straightBets: PlayoffStraightBet[] = [];

    for (const [gameId, d] of Object.entries(straightDrafts)) {
      if (!d.enabled) continue;
      if (d.winner === null || typeof d.amount !== 'number' || !Number.isSafeInteger(d.amount) || d.amount <= 0) {
        setError('Please fill in all active straight bets (pick a team and enter an amount).');
        return null;
      }
      straightBets.push({ gameId, winner: d.winner, amount: d.amount });
    }

    let parlayBet = null;
    if (allowParlay && selectedParlayLegs.length > 0) {
      if (!parlayLegCountMet) {
        setError('Your parlay must include exactly four games.');
        return null;
      }
      if (!parlayAllSidesPicked) {
        setError('Please pick a team for every parlay leg.');
        return null;
      }
      if (typeof parlayAmount !== 'number' || !Number.isSafeInteger(parlayAmount) || parlayAmount <= 0) {
        setError('Please enter a parlay bet amount.');
        return null;
      }
      const legs: PlayoffParlayLeg[] = selectedParlayLegs.map(([gameId, d]) => ({
        gameId,
        winner: d.winner!,
      }));
      parlayBet = { legs, amount: parlayAmount };
    }

    return { straightBets, parlayBet };
  }

  function handleReview() {
    setError(null);
    if (overBudget) {
      setError(`You have ${budget.toLocaleString()} Playoff Bucks available this round.`);
      return;
    }
    const submission = buildSubmission();
    if (!submission) return;
    setReviewDraft(submission);
  }

  async function handleConfirm() {
    if (!pendingSubmission || isSubmitting) return;
    if (Date.now() >= cutoff) {
      setError('The submission window has closed.');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(pendingSubmission);
      clearStraightEdits();
      clearParlayEdits();
      clearAmountEdit();
      clearReviewDraft();
      setSubmitted(pendingSubmission);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your bets.');
    } finally {
      setIsSubmitting(false);
    }
  }

  // ── Shared header / bucks bar ──────────────────────────────────────────────

  const roundLabel = getWeekLabel(weekMeta);

  const reviewSubmission = pendingSubmission ?? existingSubmission ?? { straightBets: [], parlayBet: null };
  const reviewTotal =
    reviewSubmission.straightBets.reduce((sum, bet) => sum + bet.amount, 0) + (reviewSubmission.parlayBet?.amount ?? 0);

  // ── Success ────────────────────────────────────────────────────────────────

  if (submitted) {
    return (
      <Stack align="center" gap="md" py="xl">
        <ThemeIcon size={64} radius="xl" color="green" variant="light">
          <IconCircleCheck size={40} />
        </ThemeIcon>
        <Title order={2}>
          {!submitted.straightBets.length && !submitted.parlayBet ? 'No bets for this round' : 'Bets saved'}
        </Title>
        <Text c="dimmed" ta="center" maw={320}>
          You can make changes until the round closes.
        </Text>
      </Stack>
    );
  }

  // ── Review step ────────────────────────────────────────────────────────────

  if (step === 'review') {
    const hasStraight = reviewSubmission.straightBets.length > 0;
    const hasParlay = reviewSubmission.parlayBet !== null;
    const hasAnyBet = hasStraight || hasParlay;

    return (
      <Stack>
        {readOnly && !inactive && (
          <Alert icon={<IconLock size={16} />} color="orange" variant="light">
            Submissions are closed for {roundLabel}. You can view your bets below.
          </Alert>
        )}

        <Stack gap={2}>
          <Title order={3}>{readOnly ? 'Your bets' : 'Review your bets'}</Title>
          {!readOnly && (
            <Text size="sm" c="dimmed">
              Double-check everything before locking in.
            </Text>
          )}
        </Stack>

        {/* Bucks summary */}
        <Paper p="sm" radius="md" withBorder bg="var(--mantine-color-yellow-light)">
          <Group gap="xs" align="center">
            <IconCoin size={18} color="var(--mantine-color-yellow-8)" />
            <Text size="sm" fw={600} c="yellow.8">
              {playoffsBucks === null ? 'Playoff Bucks wagered' : `Round budget: ${budget.toLocaleString()}`}
            </Text>
            {reviewTotal > 0 && (
              <Badge variant="filled" color="yellow" size="sm" style={{ marginLeft: 'auto' }}>
                {reviewTotal.toLocaleString()} wagered
              </Badge>
            )}
          </Group>
        </Paper>

        {!hasAnyBet && (
          <Text size="sm" c="dimmed">
            No bets placed this round.
          </Text>
        )}

        {/* Straight bets summary */}
        {hasStraight && (
          <Stack gap="xs">
            <Text fw={600} size="sm">
              Straight Bets
            </Text>
            {reviewSubmission.straightBets.map((bet) => {
              const game = games.find((g) => g.gameId === bet.gameId);
              if (!game) return null;
              return (
                <Paper key={bet.gameId} p="sm" radius="md" withBorder>
                  <Group justify="space-between" align="center">
                    <Stack gap={2}>
                      <Text size="xs" c="dimmed">
                        {getTeamName(game.away, 'mascot')} @ {getTeamName(game.home, 'mascot')}
                      </Text>
                      <Text size="sm" fw={600}>
                        {betWinnerLabel(game, bet.winner)}
                      </Text>
                    </Stack>
                    <Badge variant="light" color="blue" size="lg">
                      <Group gap={4} align="center">
                        <IconCoin size={12} />
                        {bet.amount.toLocaleString()}
                      </Group>
                    </Badge>
                  </Group>
                </Paper>
              );
            })}
          </Stack>
        )}

        {/* Parlay summary */}
        {hasParlay && reviewSubmission.parlayBet && (
          <>
            {hasStraight && <Divider />}
            <Stack gap="xs">
              <Text fw={600} size="sm">
                Parlay Bet — {reviewSubmission.parlayBet.legs.length} legs
              </Text>
              <Paper p="sm" radius="md" withBorder>
                <Stack gap="sm">
                  {reviewSubmission.parlayBet.legs.map((leg) => {
                    const game = games.find((g) => g.gameId === leg.gameId);
                    if (!game) return null;
                    return (
                      <Group key={leg.gameId} gap="sm" align="center">
                        <Badge size="sm" radius="sm" color="violet" variant="light" w={20} p={0} ta="center">
                          +
                        </Badge>
                        <Text size="sm">{betWinnerLabel(game, leg.winner)}</Text>
                        <Text size="xs" c="dimmed">
                          vs {getTeamName(leg.winner === game.home ? game.away : game.home, 'mascot')}
                        </Text>
                      </Group>
                    );
                  })}
                  <Divider />
                  <Group justify="space-between" align="center">
                    <Text size="sm" c="dimmed">
                      Combined wager
                    </Text>
                    <Badge variant="light" color="violet" size="lg">
                      <Group gap={4} align="center">
                        <IconCoin size={12} />
                        {reviewSubmission.parlayBet.amount.toLocaleString()}
                      </Group>
                    </Badge>
                  </Group>
                </Stack>
              </Paper>
            </Stack>
          </>
        )}

        {error && (
          <Alert role="alert" variant="light" color="red">
            {error}
          </Alert>
        )}
        {!readOnly && (
          <Group justify="space-between" mt="xs">
            <Button variant="default" onClick={clearReviewDraft}>
              Back
            </Button>
            <Button onClick={handleConfirm} loading={isSubmitting} disabled={isSubmitting}>
              {isResubmission ? 'Update bets' : 'Confirm & place bets'}
            </Button>
          </Group>
        )}
      </Stack>
    );
  }

  // ── Edit step ──────────────────────────────────────────────────────────────

  return (
    <Stack>
      <Stack gap={2}>
        <Title order={3}>Place your bets</Title>
        <Text size="sm" c="dimmed">
          You can make straight bets, {allowParlay ? 'parlay bets, ' : ''}or skip entirely — no bets required.
        </Text>
      </Stack>

      {/* Playoff bucks balance */}
      <Paper p="sm" radius="md" withBorder bg="var(--mantine-color-yellow-light)">
        <Group gap="xs" align="center">
          <IconCoin size={18} color="var(--mantine-color-yellow-8)" />
          <Text size="sm" fw={600} c="yellow.8">
            Round budget: {budget.toLocaleString()} Playoff Bucks
          </Text>
          {totalBet > 0 && (
            <Badge variant="filled" color={overBudget ? 'red' : 'yellow'} size="sm" style={{ marginLeft: 'auto' }}>
              {totalBet.toLocaleString()} / {budget.toLocaleString()} wagered
            </Badge>
          )}
        </Group>
      </Paper>

      {/* Straight bets */}
      {allowStraight && games.length > 0 && (
        <Stack gap="sm">
          <Text fw={600} size="sm">
            Straight Bets
          </Text>
          {games.map((game) => (
            <StraightBetCard
              key={game.gameId}
              game={game}
              draft={straightDrafts[game.gameId]}
              readOnly={false}
              onChange={(next) => setStraightEdits((prev) => ({ ...prev, [game.gameId]: next }))}
            />
          ))}
        </Stack>
      )}

      {/* Parlay bets */}
      {allowParlay && games.length > 0 && (
        <>
          <Divider />
          <Stack gap="sm">
            <Stack gap={2}>
              <Text fw={600} size="sm">
                Parlay Bet
              </Text>
              <Text size="xs" c="dimmed">
                Pick four teams to cover. The parlay pays 11 to 1 if all four cover. A push loses the parlay.
              </Text>
            </Stack>

            {selectedParlayLegs.length > 0 && !parlayLegCountMet && (
              <Alert variant="light" color="orange" p="xs">
                {selectedParlayLegs.length} of {parlayLegCount} games selected
              </Alert>
            )}

            {games.map((game) => (
              <ParlayLegRow
                key={game.gameId}
                game={game}
                draft={parlayDrafts[game.gameId]}
                readOnly={false}
                onChange={(next) => setParlayEdits((prev) => ({ ...prev, [game.gameId]: next }))}
              />
            ))}

            {selectedParlayLegs.length > 0 && (
              <NumberInput
                label="Parlay amount (playoff bucks)"
                placeholder="0"
                min={1}
                allowDecimal={false}
                value={parlayAmount}
                onChange={(v) => setParlayAmount(typeof v === 'string' ? '' : v)}
                size="sm"
                leftSection={<IconCoin size={14} />}
              />
            )}
          </Stack>
        </>
      )}

      {error && (
        <Alert variant="light" color="red">
          {error}
        </Alert>
      )}

      <Group justify="flex-end">
        <Button onClick={handleReview} disabled={overBudget}>
          Review bets
        </Button>
      </Group>
    </Stack>
  );
}

export default PlayOffsPicksForm;
