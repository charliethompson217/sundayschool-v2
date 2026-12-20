import { lazy, Suspense, useState } from 'react';
import { useSessionStorage } from '@mantine/hooks';

import {
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { IconCircleCheck, IconLock } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';

import { weekDetailQuery, weekDetailToWeekLineup } from '@/app/API/scheduleFunctions';
import { useAuth } from '@/app/context/auth/useAuth';
import type { WeekMeta } from '@/types/schedules';
import { getFormSubmissionCutoff } from '@/types/submission-window';
import type { GamePickDraft, RegularSeasonPicksSubmission, ScheduledMatchup, WeekLineup } from '@/types/submissions';
import { getTeamName, type TeamID, type TeamSelection } from '@/types/teams';

import ChooseTeam from './ChooseTeam';
import { useDeadlineClock, useFormOpenedAt } from './useDeadlineClock';

const RankTeams = lazy(() => import('./RankTeams'));

type FormStep = 1 | 2 | 3 | 'review';

const STEP_TITLES: Record<FormStep, string> = {
  1: 'Pick your winners',
  2: 'Rank your confidence',
  3: 'File picks',
  review: 'Review your picks',
};

const STEP_DESCRIPTIONS: Record<FormStep, string> = {
  1: 'Choose the winner for each game. You will rank these by confidence next.',
  2: 'Drag to reorder — put the game you are most confident about at the top.',
  3: 'Pick the winner of any upcoming File game.',
  review: 'Double-check everything before locking in your picks.',
};

const draftFromMatchup = (sm: ScheduledMatchup, winner: TeamID | null = null): GamePickDraft => ({
  gameId: sm.gameId,
  matchup: sm.matchup,
  winner: winner && sm.matchup.includes(winner) ? winner : null,
});

type Props = {
  weekMeta: WeekMeta;
  onSubmit: (submission: RegularSeasonPicksSubmission) => Promise<void>;
  existingSubmission?: RegularSeasonPicksSubmission;
};

export function RegularSeasonPicksForm({ weekMeta, onSubmit, existingSubmission }: Props) {
  const { user } = useAuth();
  const inactive = user?.isActive === false;
  const openedAt = useFormOpenedAt();
  const {
    data: lineup,
    isLoading: isLoadingLineup,
    refetch,
  } = useQuery({
    ...weekDetailQuery(weekMeta.year, weekMeta.season_type, weekMeta.week),
    select: weekDetailToWeekLineup,
    refetchInterval: () =>
      !inactive && Date.now() < getFormSubmissionCutoff(Date.parse(weekMeta.submission_closes_at), openedAt)
        ? 30_000
        : false,
  });

  if (isLoadingLineup) {
    return <Loader />;
  }

  if (!lineup) {
    return <Text c="red">Failed to load week details. Please try again.</Text>;
  }

  return (
    <RegularSeasonPicksFormInner
      key={lineup.rankLineupVersion ?? 'original'}
      draftKey={`regular-picks:${user?.id}:${weekMeta.year}:${weekMeta.week}`}
      lineup={lineup}
      inactive={inactive}
      openedAt={openedAt}
      onSubmit={async (submission) => {
        try {
          await onSubmit(submission);
        } catch (error) {
          void refetch();
          throw error;
        }
      }}
      existingSubmission={existingSubmission}
    />
  );
}

type InnerProps = {
  lineup: WeekLineup;
  inactive: boolean;
  openedAt: number;
  onSubmit: (submission: RegularSeasonPicksSubmission) => Promise<void>;
  existingSubmission?: RegularSeasonPicksSubmission;
  draftKey: string;
};

function RegularSeasonPicksFormInner({
  lineup,
  inactive,
  openedAt,
  onSubmit,
  existingSubmission,
  draftKey,
}: InnerProps) {
  const rankScheduled = lineup.scheduledMatchups.filter((sm) => sm.gameType === 'rank');
  const fileScheduled = lineup.scheduledMatchups.filter((sm) => sm.gameType === 'file');
  const rankNeedsResubmission =
    Boolean(existingSubmission?.rankedPicks.length) &&
    existingSubmission?.rankLineupVersion !== lineup.rankLineupVersion;

  const [isResubmission] = useState(existingSubmission !== undefined);
  const now = Date.now();
  const rankCutoff = getFormSubmissionCutoff(Date.parse(lineup.kickoff), openedAt);
  const fileCutoffs = new Map(
    fileScheduled.map(({ gameId, startsAt }) => [gameId, getFormSubmissionCutoff(Date.parse(startsAt), openedAt)]),
  );
  useDeadlineClock(Math.min(...[rankCutoff, ...fileCutoffs.values()].filter((cutoff) => cutoff > now)));

  const rankOpen = rankScheduled.length > 0 && now < rankCutoff;
  const openFileIds = new Set([...fileCutoffs].filter(([, cutoff]) => now < cutoff).map(([gameId]) => gameId));
  const readOnly = inactive || (!rankOpen && openFileIds.size === 0);
  const fileOnly = !readOnly && !rankOpen;
  const [requestedStep, setRequestedStep, clearStep] = useSessionStorage<FormStep>({
    key: `${draftKey}:step`,
    defaultValue: 1,
    getInitialValueInEffect: false,
  });
  const steps: FormStep[] = fileOnly ? [3, 'review'] : openFileIds.size > 0 ? [1, 2, 3, 'review'] : [1, 2, 'review'];
  const step = readOnly ? 'review' : steps.includes(requestedStep) ? requestedStep : steps[0];
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [rankedEdits, setRankedEdits, clearRankedEdits] = useSessionStorage<GamePickDraft[] | null>({
    key: `${draftKey}:rank`,
    defaultValue: null,
    getInitialValueInEffect: false,
  });
  const [fileEdits, setFileEdits, clearFileEdits] = useSessionStorage<GamePickDraft[] | null>({
    key: `${draftKey}:file`,
    defaultValue: null,
    getInitialValueInEffect: false,
  });

  const picks = rankedEdits ?? existingSubmission?.rankedPicks ?? [];
  const selected = new Map(picks.map((pick) => [pick.gameId, pick.winner]));
  const scheduled = new Map(rankScheduled.map((game) => [game.gameId, game]));
  const ordered = [
    ...picks.flatMap(({ gameId }) => {
      const game = scheduled.get(gameId);
      return game ? [game] : [];
    }),
    ...rankScheduled.filter((game) => !selected.has(game.gameId)),
  ];
  const rankedDrafts = ordered.map((game) => draftFromMatchup(game, selected.get(game.gameId)));
  const filePicks = new Map((fileEdits ?? existingSubmission?.filedPicks)?.map((pick) => [pick.gameId, pick.winner]));
  const filedDrafts = fileScheduled.map((game) => draftFromMatchup(game, filePicks.get(game.gameId)));

  function updateWinner(
    drafts: GamePickDraft[],
    setter: (drafts: GamePickDraft[]) => void,
    gameId: string,
    selection: TeamSelection,
  ) {
    const winner = selection === 'TIE' ? null : selection;
    setter(drafts.map((d) => (d.gameId === gameId ? { ...d, winner } : d)));
  }

  function handleRankOrderChange(ranked: GamePickDraft[]) {
    const byGameId = new Map(rankedDrafts.map((draft) => [draft.gameId, draft]));
    setRankedEdits(ranked.map((draft) => byGameId.get(draft.gameId) ?? draft));
  }

  async function handleSubmit() {
    if (readOnly || isSubmitting) return;
    const rankedPicks = (rankOpen ? rankedDrafts : [])
      .filter((d): d is GamePickDraft & { winner: TeamID } => d.winner !== null)
      .map(({ gameId, winner }) => ({ gameId, winner }));

    const filedPicks = filedDrafts
      .filter((draft) => openFileIds.has(draft.gameId))
      .filter((d): d is GamePickDraft & { winner: TeamID } => d.winner !== null)
      .map(({ gameId, winner }) => ({ gameId, winner }));

    if ((rankOpen && rankedPicks.length !== rankedDrafts.length) || (!rankOpen && filedPicks.length === 0)) return;

    const submittedAt = Date.now();
    if (
      (rankOpen && submittedAt >= rankCutoff) ||
      filedPicks.some(({ gameId }) => submittedAt >= fileCutoffs.get(gameId)!)
    ) {
      setSubmitError('A submission deadline has passed. Review your picks and try again.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit({ rankedPicks, filedPicks, rankLineupVersion: lineup.rankLineupVersion });
      clearRankedEdits();
      clearFileEdits();
      clearStep();
      setSubmitted(true);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Unable to save your picks.');
    } finally {
      setIsSubmitting(false);
    }
  }

  const rankPicksComplete = rankedDrafts.every((d) => d.winner !== null);
  const hasOpenFilePick = filedDrafts.some((d) => openFileIds.has(d.gameId) && d.winner !== null);

  const stepNum = steps.indexOf(step) + 1;
  const lockedFile = new Map(existingSubmission?.filedPicks.map((pick) => [pick.gameId, pick.winner]));
  const reviewRank =
    rankOpen && !readOnly
      ? rankedDrafts
      : (rankNeedsResubmission ? [] : (existingSubmission?.rankedPicks ?? [])).flatMap((pick) => {
          const game = rankScheduled.find(({ gameId }) => gameId === pick.gameId);
          return game ? [draftFromMatchup(game, pick.winner)] : [];
        });
  const reviewFile = filedDrafts.map((draft) =>
    openFileIds.has(draft.gameId) && !readOnly
      ? draft
      : {
          ...draft,
          winner: lockedFile.get(draft.gameId) ?? null,
        },
  );

  if (submitted) {
    return (
      <Stack align="center" gap="md" py="xl">
        <ThemeIcon size={64} radius="xl" color="green" variant="light">
          <IconCircleCheck size={40} />
        </ThemeIcon>
        <Title order={2}>{isResubmission ? 'Picks updated!' : 'Picks submitted!'}</Title>
        <Text c="dimmed" ta="center" maw={320}>
          {isResubmission
            ? `Your Week ${lineup.week} picks have been updated. Only your most recent submission counts.`
            : `Your Week ${lineup.week} picks are locked in. Check back after the games to see how you did.`}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack>
      {submitError && <Alert color="red">{submitError}</Alert>}
      {rankNeedsResubmission && (
        <Alert color="orange">
          {rankOpen && !inactive
            ? 'The Rank lineup changed. Review and resubmit your Rank picks before the deadline.'
            : 'The Rank lineup changed. Your previous Rank submission no longer counts.'}
        </Alert>
      )}
      {fileOnly && (
        <Alert icon={<IconLock size={16} />} color="orange">
          Rank picks are closed. You can still make File picks for games that are open.
        </Alert>
      )}
      {readOnly && !inactive && (
        <Alert icon={<IconLock size={16} />} color="orange" variant="light">
          Submissions are closed for Week {lineup.week}. You can view your picks below.
        </Alert>
      )}

      <Stack gap={2}>
        {!readOnly && (
          <Text c="dimmed" size="xs">
            Step {stepNum} of {steps.length}
          </Text>
        )}
        <Title order={3}>{readOnly ? 'Your picks' : STEP_TITLES[step]}</Title>
        {!readOnly && (
          <Text size="sm" c="dimmed">
            {STEP_DESCRIPTIONS[step]}
          </Text>
        )}
      </Stack>

      {step === 1 && (
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg" verticalSpacing="xl">
            {rankedDrafts.map(({ gameId, matchup, winner }) => (
              <Paper key={gameId} p="sm" radius="md">
                <ChooseTeam
                  awayTeamID={matchup[0]}
                  homeTeamID={matchup[1]}
                  value={winner}
                  onChange={(v) => updateWinner(rankedDrafts, setRankedEdits, gameId, v)}
                />
              </Paper>
            ))}
          </SimpleGrid>
          <Group justify="flex-end">
            <Button onClick={() => setRequestedStep(2)} disabled={!rankPicksComplete}>
              Next: Rank games
            </Button>
          </Group>
        </Stack>
      )}

      {step === 2 && (
        <Stack>
          <Suspense fallback={<Loader aria-label="Loading pick ranking" />}>
            <RankTeams
              key={rankedDrafts
                .map(({ gameId, winner }) => `${gameId}:${winner}`)
                .sort()
                .join(',')}
              drafts={rankedDrafts}
              onChange={handleRankOrderChange}
            />
          </Suspense>
          <Group justify="space-between">
            <Button variant="default" onClick={() => setRequestedStep(1)}>
              Back
            </Button>
            <Button onClick={() => (openFileIds.size > 0 ? setRequestedStep(3) : setRequestedStep('review'))}>
              {openFileIds.size > 0 ? 'Next: File picks' : 'Next: Review'}
            </Button>
          </Group>
        </Stack>
      )}

      {step === 3 && (
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="xl">
            {filedDrafts
              .filter((draft) => openFileIds.has(draft.gameId))
              .map(({ gameId, matchup, winner }) => (
                <Paper key={gameId} p="sm" radius="md">
                  <ChooseTeam
                    awayTeamID={matchup[0]}
                    homeTeamID={matchup[1]}
                    value={winner}
                    onChange={(v) => updateWinner(filedDrafts, setFileEdits, gameId, v)}
                  />
                </Paper>
              ))}
          </SimpleGrid>
          <Group justify="space-between">
            {!fileOnly && (
              <Button variant="default" onClick={() => setRequestedStep(2)}>
                Back
              </Button>
            )}
            <Button onClick={() => setRequestedStep('review')} disabled={fileOnly && !hasOpenFilePick}>
              Next: Review
            </Button>
          </Group>
        </Stack>
      )}

      {step === 'review' && (
        <Stack>
          <Stack gap="xs">
            <Text fw={600} size="sm">
              Ranked picks — most confident first
            </Text>
            {reviewRank.every((d) => d.winner === null) ? (
              <Text size="sm" c="dimmed">
                No picks submitted.
              </Text>
            ) : (
              reviewRank.map(({ gameId, matchup, winner }, i) => {
                if (!winner) return null;
                const [teamA, teamB] = matchup;
                const loserID = winner === teamA ? teamB : teamA;
                const rank = reviewRank.length - i;
                return (
                  <Group key={gameId} gap="sm" align="center">
                    <Badge size="lg" radius="sm" color="green" w={32} p={0} ta="center">
                      {rank}
                    </Badge>
                    <Text size="sm">
                      <Text span fw={600}>
                        {getTeamName(winner, 'full')}
                      </Text>{' '}
                      <Text span c="dimmed">
                        vs {getTeamName(loserID, 'mascot')}
                      </Text>
                    </Text>
                  </Group>
                );
              })
            )}
          </Stack>

          {filedDrafts.length > 0 && (
            <>
              <Divider />
              <Stack gap="xs">
                <Text fw={600} size="sm">
                  File picks
                </Text>
                {reviewFile.every((d) => d.winner === null) ? (
                  <Text size="sm" c="dimmed">
                    No picks submitted.
                  </Text>
                ) : (
                  reviewFile.map(({ gameId, matchup, winner }) => {
                    if (!winner) return null;
                    const [teamA, teamB] = matchup;
                    const loserID = winner === teamA ? teamB : teamA;
                    return (
                      <Group key={gameId} gap="sm" align="center">
                        <Badge size="lg" radius="sm" color="blue" w={32} p={0} ta="center">
                          W
                        </Badge>
                        <Text size="sm">
                          <Text span fw={600}>
                            {getTeamName(winner, 'full')}
                          </Text>{' '}
                          <Text span c="dimmed">
                            vs {getTeamName(loserID, 'mascot')}
                          </Text>
                        </Text>
                      </Group>
                    );
                  })
                )}
              </Stack>
            </>
          )}

          {!readOnly && (
            <Group justify="space-between">
              <Button variant="default" onClick={() => setRequestedStep(openFileIds.size > 0 ? 3 : 2)}>
                Back
              </Button>
              <Button
                onClick={handleSubmit}
                loading={isSubmitting}
                disabled={isSubmitting || (fileOnly && !hasOpenFilePick)}
              >
                {isResubmission ? 'Update picks' : 'Confirm & Submit'}
              </Button>
            </Group>
          )}
        </Stack>
      )}
    </Stack>
  );
}

export default RegularSeasonPicksForm;
