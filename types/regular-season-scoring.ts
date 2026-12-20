import type { Holiday, RegularSeasonScoringGame, SeasonScore, WeeklyScore } from './results';
import type { GamePick, RegularSeasonAllUsersSubmissions } from './submissions';

function scorePick(
  pick: GamePick,
  game: RegularSeasonScoringGame | undefined,
): WeeklyScore['filedPicks'][number]['status'] {
  if (!game || (game.matchup && !game.matchup.includes(pick.winner))) return 'incorrect';
  if (game.winner === null) return 'undecided';
  if (game.winner === 'TIE') return 'tie';
  return game.winner === pick.winner ? 'correct' : 'incorrect';
}

function earnsCredit(status: ReturnType<typeof scorePick>): boolean {
  return status === 'correct' || status === 'tie';
}

export interface RegularSeasonWeekScore {
  rankComplete: boolean;
  players: WeeklyScore[];
}

const HOLIDAYS: readonly Holiday[] = ['thanksgiving', 'christmas'];

export function scoreRegularSeasonWeek(
  games: readonly RegularSeasonScoringGame[],
  submissions: RegularSeasonAllUsersSubmissions,
  participantIds: readonly string[] = Object.keys(submissions),
): RegularSeasonWeekScore {
  const rankGames = new Map(games.filter((game) => game.gameType === 'rank').map((game) => [game.gameId, game]));
  const fileGames = new Map(games.filter((game) => game.gameType === 'file').map((game) => [game.gameId, game]));
  const rankComplete = rankGames.size > 0 && [...rankGames.values()].every((game) => game.winner !== null);

  const players: WeeklyScore[] = [...new Set(participantIds)].map((playerId) => {
    const submission = Object.hasOwn(submissions, playerId) ? submissions[playerId] : undefined;
    const rankPicks = submission?.rankedPicks ?? [];
    const rankedPicks = rankPicks.map((pick, index) => ({
      ...pick,
      rank: rankPicks.length - index,
      status: scorePick(pick, rankGames.get(pick.gameId)),
    }));
    const filedPicks = [...new Map((submission?.filedPicks ?? []).map((pick) => [pick.gameId, pick])).values()].map(
      (pick) => ({ ...pick, status: scorePick(pick, fileGames.get(pick.gameId)) }),
    );

    const missedRank =
      rankGames.size === 0 ||
      rankPicks.length !== rankGames.size ||
      new Set(rankPicks.map((pick) => pick.gameId)).size !== rankGames.size ||
      rankPicks.some((pick) => {
        const game = rankGames.get(pick.gameId);
        return !game || (game.matchup !== null && !game.matchup.includes(pick.winner));
      });

    const rankWins = missedRank ? [] : rankedPicks.filter((pick) => earnsCredit(pick.status));
    const lowFiveBonus =
      !missedRank && rankedPicks.length >= 5 && rankedPicks.slice(-5).every((pick) => pick.status === 'correct');
    const perfectSunday = !missedRank && rankedPicks.every((pick) => pick.status === 'correct');
    const rankPoints =
      rankWins.reduce((points, pick) => points + pick.rank, 0) + (lowFiveBonus ? 20 : 0) + (perfectSunday ? 40 : 0);

    const fileWins = filedPicks.filter((pick) => earnsCredit(pick.status));
    const wonFileIds = new Set(fileWins.map((pick) => pick.gameId));
    const holidaysHit = HOLIDAYS.filter((holiday) => {
      const holidayGames = [...fileGames.values()].filter((game) => game.holiday === holiday);
      return holidayGames.length === 3 && holidayGames.every((game) => wonFileIds.has(game.gameId));
    });

    return {
      playerId,
      rankedPicks,
      filedPicks,
      rankPoints,
      rankWins: rankWins.length,
      lowFiveBonus,
      perfectSunday,
      fileWins: fileWins.length + 3 * holidaysHit.length,
      holidaysHit,
      playoffBucks: 100 * rankWins.length,
      missedRank,
      missedRankCredit: 0,
      place: null,
    };
  });

  const ranked = players.filter((player) => !player.missedRank).sort((a, b) => b.rankPoints - a.rankPoints);
  ranked.forEach((player, index) => {
    const previous = ranked[index - 1];
    player.place = previous?.rankPoints === player.rankPoints ? previous.place : index + 1;
  });
  const missed = players.filter((player) => player.missedRank);
  if (rankComplete) {
    const lowestScore = ranked.at(-1)?.rankPoints ?? 0;
    for (const player of missed) player.missedRankCredit = lowestScore;
  }
  return { rankComplete, players: [...ranked, ...missed] };
}

export function scoreRegularSeason(
  weeks: readonly RegularSeasonWeekScore[],
  participantIds: readonly string[],
): SeasonScore[] {
  const players = new Map(
    [...new Set(participantIds)].map((playerId) => [
      playerId,
      {
        playerId,
        rankPoints: 0,
        fileWins: 0,
        playoffBucks: 0,
        holidays: new Set<Holiday>(),
      },
    ]),
  );
  for (const week of weeks) {
    for (const score of week.players) {
      const player = players.get(score.playerId);
      if (!player) continue;
      player.rankPoints += score.rankPoints + score.missedRankCredit;
      player.fileWins += score.fileWins;
      player.playoffBucks += score.playoffBucks;
      for (const holiday of score.holidaysHit) player.holidays.add(holiday);
    }
  }
  const standings = [...players.values()].map(({ holidays, ...player }) => ({
    ...player,
    fileWins: player.fileWins + (holidays.size === HOLIDAYS.length ? 3 : 0),
  }));
  const [first, second] = [...new Set(standings.map((player) => player.fileWins))].sort((a, b) => b - a);
  return standings
    .map((player) => {
      const fileMultiplier: SeasonScore['fileMultiplier'] =
        player.fileWins === first ? 3 : player.fileWins === second ? 2 : 1;
      return { ...player, fileMultiplier, openingPlayoffBucks: player.playoffBucks * fileMultiplier };
    })
    .sort((a, b) => b.rankPoints - a.rankPoints);
}

interface WeekScoringInputs {
  games: readonly RegularSeasonScoringGame[];
  submissions: RegularSeasonAllUsersSubmissions;
}

/** With submissions as the only roster, credit missed Rank weeks between known appearances. */
export function scoreSeasonFromSubmissions(
  weeks: readonly WeekScoringInputs[],
  excludedPlayers: ReadonlySet<string> = new Set(),
): SeasonScore[] {
  const participation = new Map<string, { first: number; last: number }>();
  weeks.forEach(({ submissions }, index) => {
    for (const playerId of Object.keys(submissions)) {
      const span = participation.get(playerId);
      if (span) span.last = index;
      else participation.set(playerId, { first: index, last: index });
    }
  });
  const scores = weeks.map(({ games, submissions }, index) => {
    const roster = [...participation].filter(([, span]) => span.first <= index && index <= span.last);
    return scoreRegularSeasonWeek(
      games,
      submissions,
      roster.map(([playerId]) => playerId),
    );
  });
  return scoreRegularSeason(
    scores,
    [...participation.keys()].filter((playerId) => !excludedPlayers.has(playerId)),
  );
}
