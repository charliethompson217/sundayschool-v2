import { getRankDeadline, type RegularSeasonScheduledGame } from './regular-season-schedule';
import { SUBMISSION_GRACE_PERIOD_MS } from './submission-window';
import type { GamePick, RegularSeasonPicksSubmission } from './submissions';

type SubmissionResult =
  | { ok: true; picks: RegularSeasonPicksSubmission }
  | { ok: false; status: 409 | 422; error: string };

export function updateRegularSeasonPicks(
  games: readonly RegularSeasonScheduledGame[],
  deadline: string,
  now: number,
  submitted: RegularSeasonPicksSubmission,
  existing?: RegularSeasonPicksSubmission,
): SubmissionResult {
  const rankOpen = now < getRankDeadline(games, deadline) + SUBMISSION_GRACE_PERIOD_MS;
  const rankGames = games.filter((game) => game.gameType === 'rank');
  const fileGames = new Map(games.filter((game) => game.gameType === 'file').map((game) => [game.gameId, game]));
  const openFileIds = new Set(
    [...fileGames.values()]
      .filter(({ startsAt }) => startsAt !== null && now < Date.parse(startsAt) + SUBMISSION_GRACE_PERIOD_MS)
      .map((game) => game.gameId),
  );
  const previousRank = existing?.rankedPicks ?? [];
  const previousFile = new Map(existing?.filedPicks.map((pick) => [pick.gameId, pick]));

  if (!rankOpen && openFileIds.size === 0) {
    return { ok: false, status: 409, error: 'The submission window has closed' };
  }
  if (
    !rankOpen &&
    submitted.rankedPicks.length > 0 &&
    (submitted.rankedPicks.length !== previousRank.length ||
      submitted.rankedPicks.some(
        (pick, index) => pick.gameId !== previousRank[index].gameId || pick.winner !== previousRank[index].winner,
      ))
  ) {
    return { ok: false, status: 409, error: 'Rank picks are closed' };
  }
  if (rankOpen && submitted.rankedPicks.length > 0) {
    const valid = new Map(rankGames.map((game) => [game.gameId, game.matchup]));
    if (
      submitted.rankedPicks.length !== valid.size ||
      new Set(submitted.rankedPicks.map((pick) => pick.gameId)).size !== valid.size ||
      submitted.rankedPicks.some((pick) => !valid.get(pick.gameId)?.includes(pick.winner))
    ) {
      return { ok: false, status: 422, error: 'Rank picks must include each Rank game once, with a team in that game' };
    }
  }

  const filedPicks = new Map<string, GamePick>(previousFile);
  const submittedFileIds = new Set<string>();
  for (const pick of submitted.filedPicks) {
    const game = fileGames.get(pick.gameId);
    if (!game?.matchup?.includes(pick.winner) || submittedFileIds.has(pick.gameId)) {
      return { ok: false, status: 422, error: 'File picks must select a team in the game and may only appear once' };
    }
    submittedFileIds.add(pick.gameId);
    if (!openFileIds.has(pick.gameId) && previousFile.get(pick.gameId)?.winner !== pick.winner) {
      return { ok: false, status: 409, error: 'One of these File games has already locked' };
    }
    filedPicks.set(pick.gameId, pick);
  }

  const rankedPicks = rankOpen && submitted.rankedPicks.length > 0 ? submitted.rankedPicks : previousRank;
  if (submitted.rankedPicks.length === 0 && !submitted.filedPicks.some((pick) => openFileIds.has(pick.gameId))) {
    return { ok: false, status: 422, error: 'Include at least one pick for an open game' };
  }
  return { ok: true, picks: { rankedPicks, filedPicks: [...filedPicks.values()] } };
}
