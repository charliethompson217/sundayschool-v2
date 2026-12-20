import { useEffect, useState } from 'react';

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

import { getWeekLineup } from '@/app/API/scheduleFunctions';
import { useAuth } from '@/app/context/auth/useAuth';
import type { WeekMeta } from '@/types/schedules';
import type { GamePickDraft, RegularSeasonPicksSubmission, ScheduledMatchup, WeekLineup } from '@/types/submissions';
import { getTeamName, type TeamID, type TeamSelection } from '@/types/teams';

import ChooseTeam from './ChooseTeam';
import RankTeams from './RankTeams';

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
  winner,
});

type Props = {
  weekMeta: WeekMeta;
  onSubmit: (submission: RegularSeasonPicksSubmission) => Promise<void>;
  existingSubmission?: RegularSeasonPicksSubmission;
};

export function RegularSeasonPicksForm({ weekMeta, onSubmit, existingSubmission }: Props) {
  const { user } = useAuth();
  const inactive = user?.isActive === false;
  const {
    data: lineup,
    isLoading: isLoadingLineup,
    isError: isLineupError,
  } = useQuery({
    queryKey: ['weekLineup', weekMeta.year, weekMeta.season_type, weekMeta.week],
    queryFn: () => getWeekLineup(weekMeta),
  });

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (isLoadingLineup) {
    return <Loader />;
  }

  if (isLineupError || !lineup) {
    return <Text c="red">Failed to load week details. Please try again.</Text>;
  }

  return (
    <RegularSeasonPicksFormInner
      key={inactive ? 'inactive' : 'active'}
      lineup={lineup}
      inactive={inactive}
      onSubmit={onSubmit}
      existingSubmission={existingSubmission}
      now={now}
    />
  );
}

type InnerProps = {
  lineup: WeekLineup;
  inactive: boolean;
  onSubmit: (submission: RegularSeasonPicksSubmission) => Promise<void>;
  existingSubmission?: RegularSeasonPicksSubmission;
  now: number;
};

function RegularSeasonPicksFormInner({ lineup, inactive, onSubmit, existingSubmission, now }: InnerProps) {
  const rankScheduled = lineup.scheduledMatchups.filter((sm) => sm.gameType === 'rank');
  const fileScheduled = lineup.scheduledMatchups.filter((sm) => sm.gameType === 'file');

  const isResubmission = existingSubmission !== undefined;

  const rankOpen = rankScheduled.length > 0 && now < Date.parse(lineup.kickoff);
  const openFileIds = new Set(
    fileScheduled.filter((game) => now < Date.parse(game.startsAt)).map((game) => game.gameId),
  );
  const readOnly = inactive || (!rankOpen && openFileIds.size === 0);
  const fileOnly = !readOnly && !rankOpen;
  const [requestedStep, setRequestedStep] = useState<FormStep>(1);
  const steps: FormStep[] = fileOnly ? [3, 'review'] : openFileIds.size > 0 ? [1, 2, 3, 'review'] : [1, 2, 'review'];
  const step = readOnly ? 'review' : steps.includes(requestedStep) ? requestedStep : steps[0];
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [rankedDrafts, setRankedDrafts] = useState<GamePickDraft[]>(() => {
    const picks = existingSubmission?.rankedPicks ?? [];
    const selected = new Map(picks.map((pick) => [pick.gameId, pick.winner]));
    const scheduled = new Map(rankScheduled.map((game) => [game.gameId, game]));
    const ordered = [
      ...picks.flatMap(({ gameId }) => {
        const game = scheduled.get(gameId);
        return game ? [game] : [];
      }),
      ...rankScheduled.filter((game) => !selected.has(game.gameId)),
    ];
    return ordered.map((game) => draftFromMatchup(game, selected.get(game.gameId)));
  });

  const [filedDrafts, setFiledDrafts] = useState<GamePickDraft[]>(() => {
    const picks = new Map(existingSubmission?.filedPicks.map((pick) => [pick.gameId, pick.winner]));
    return fileScheduled.map((game) => draftFromMatchup(game, picks.get(game.gameId)));
  });

  function updateWinner(
    setter: React.Dispatch<React.SetStateAction<GamePickDraft[]>>,
    gameId: string,
    selection: TeamSelection,
  ) {
    const winner = selection === 'TIE' ? null : selection;
    setter((prev) => prev.map((d) => (d.gameId === gameId ? { ...d, winner } : d)));
  }

  function handleRankOrderChange(ranked: GamePickDraft[]) {
    setRankedDrafts((prev) => {
      // Re-map against prev to pick up any winner changes made after the initial render
      const byGameId = Object.fromEntries(prev.map((d) => [d.gameId, d]));
      return ranked.map((d) => byGameId[d.gameId]);
    });
  }

  async function handleSubmit() {
    const rankedPicks = (rankOpen ? rankedDrafts : [])
      .filter((d): d is GamePickDraft & { winner: TeamID } => d.winner !== null)
      .map(({ gameId, winner }) => ({ gameId, winner }));

    const filedPicks = filedDrafts
      .filter((draft) => openFileIds.has(draft.gameId))
      .filter((d): d is GamePickDraft & { winner: TeamID } => d.winner !== null)
      .map(({ gameId, winner }) => ({ gameId, winner }));

    if ((rankOpen && rankedPicks.length !== rankedDrafts.length) || (!rankOpen && filedPicks.length === 0)) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit({ rankedPicks, filedPicks });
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
      : (existingSubmission?.rankedPicks ?? []).flatMap((pick) => {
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
      {fileOnly && (
        <Alert icon={<IconLock size={16} />} color="orange">
          Rank picks are closed. File picks stay open until each game kicks off.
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
                  onChange={(v) => updateWinner(setRankedDrafts, gameId, v)}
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
          <RankTeams matchups={rankedDrafts} value={rankedDrafts} onChange={handleRankOrderChange} />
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
                    onChange={(v) => updateWinner(setFiledDrafts, gameId, v)}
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
