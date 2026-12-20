import type { GamePick, PlayOffsPicksSubmission } from './submissions';
import type { Matchup } from './teams';

export interface PlayoffScoringGame {
  gameId: string;
  matchup: Matchup;
  homeSpread: number;
  score: [away: number, home: number] | null;
}

type BetOutcome = 'win' | 'loss' | 'push' | 'pending';

export class InvalidPlayoffWager extends Error {}

function settlePick(pick: GamePick, games: ReadonlyMap<string, PlayoffScoringGame>): BetOutcome {
  const game = games.get(pick.gameId);
  if (!game || !game.matchup.includes(pick.winner)) {
    throw new InvalidPlayoffWager('Every bet must pick a team in a game with a locked spread.');
  }
  if (!game.score) return 'pending';
  const [away, home] = game.score;
  const margin = (home + game.homeSpread - away) * (pick.winner === game.matchup[1] ? 1 : -1);
  return margin > 0 ? 'win' : margin < 0 ? 'loss' : 'push';
}

function settleBet(outcome: BetOutcome, amount: number, odds: number) {
  const change = outcome === 'win' ? amount * odds : outcome === 'loss' ? -amount : 0;
  return { outcome, amount, change };
}

export function scorePlayoffRound(
  openingBalance: number,
  picks: PlayOffsPicksSubmission,
  games: readonly PlayoffScoringGame[],
  rules: { allowStraightBets: boolean; parlayLegCount: 4 | null },
) {
  const { straightBets, parlayBet } = picks;
  const stakes = [...straightBets.map((bet) => bet.amount), ...(parlayBet ? [parlayBet.amount] : [])];
  const totalStake = stakes.reduce((total, amount) => total + amount, 0);
  if (stakes.some((amount) => !Number.isSafeInteger(amount) || amount <= 0)) {
    throw new InvalidPlayoffWager('Each stake must be a positive whole number of Playoff Bucks.');
  }
  if (!Number.isSafeInteger(openingBalance) || openingBalance < 0 || totalStake > openingBalance) {
    throw new InvalidPlayoffWager('Total wagers exceed the Playoff Bucks available for this round.');
  }
  if (
    (!rules.allowStraightBets && straightBets.length > 0) ||
    new Set(straightBets.map((pick) => pick.gameId)).size !== straightBets.length
  ) {
    throw new InvalidPlayoffWager('Straight bets must be enabled and may include only one bet per game.');
  }
  if (
    parlayBet &&
    (parlayBet.legs.length !== rules.parlayLegCount ||
      new Set(parlayBet.legs.map((leg) => leg.gameId)).size !== parlayBet.legs.length)
  ) {
    throw new InvalidPlayoffWager(
      'Parlays are available in the Wild Card and Divisional rounds and require four different games.',
    );
  }
  const byId = new Map(games.map((game) => [game.gameId, game]));
  const straights = straightBets.map((bet) => ({
    ...bet,
    ...settleBet(settlePick(bet, byId), bet.amount, 1),
  }));
  const legs = parlayBet?.legs.map((leg) => settlePick(leg, byId));
  const parlay =
    parlayBet && legs
      ? {
          legs: parlayBet.legs.map((leg, index) => ({ ...leg, outcome: legs[index] })),
          ...settleBet(
            legs.some((leg) => leg === 'loss' || leg === 'push')
              ? 'loss'
              : legs.includes('pending')
                ? 'pending'
                : 'win',
            parlayBet.amount,
            11,
          ),
        }
      : null;
  const bets = parlay ? [...straights, parlay] : straights;
  const netChange = bets.reduce((balance, bet) => balance + bet.change, 0);
  const pendingStake = bets.reduce((total, bet) => total + (bet.outcome === 'pending' ? bet.amount : 0), 0);
  return { straights, parlay, netChange, balance: openingBalance + netChange, pendingStake };
}

export function getVisiblePlayoffPicks(picks: PlayOffsPicksSubmission, startedGames: ReadonlySet<string>) {
  return {
    straightBets: picks.straightBets.filter((bet) => startedGames.has(bet.gameId)),
    parlayBet: picks.parlayBet?.legs.every((leg) => startedGames.has(leg.gameId)) ? picks.parlayBet : null,
  };
}

export const noPlayoffBets: PlayOffsPicksSubmission = { straightBets: [], parlayBet: null };

export interface PlayoffRoundInput {
  number: number;
  games: readonly PlayoffScoringGame[];
  rules: Parameters<typeof scorePlayoffRound>[3];
  submissions: ReadonlyMap<string, PlayOffsPicksSubmission>;
}

/** Replay consecutive rounds. Standings include players who sat out any or all rounds. */
export function scorePlayoffs(openingBalances: ReadonlyMap<string, number>, rounds: readonly PlayoffRoundInput[]) {
  let balances = new Map(openingBalances);
  const results = [];
  let issue: 'wagers' | 'previous-round' | null = null;
  for (const round of rounds) {
    if (round.number !== results.length + 1 || results.at(-1)?.complete === false) {
      issue = 'previous-round';
      break;
    }
    const complete = round.games.length > 0 && round.games.every((game) => game.score !== null);
    try {
      const players = [...balances].map(([playerId, openingBalance]) => ({
        playerId,
        openingBalance,
        ...scorePlayoffRound(
          openingBalance,
          round.submissions.get(playerId) ?? noPlayoffBets,
          round.games,
          round.rules,
        ),
      }));
      balances = new Map(players.map((player) => [player.playerId, player.balance]));
      results.push({ number: round.number, complete, players });
    } catch (error) {
      if (!(error instanceof InvalidPlayoffWager)) throw error;
      issue = 'wagers';
      break;
    }
  }
  const final = results.at(-1)?.number === 4 && results.at(-1)?.complete === true;
  const maxBalance = Math.max(...balances.values());
  const leaders = final ? [...balances].filter(([, balance]) => balance === maxBalance).map(([id]) => id) : [];
  return { results, balances, final, leaders, issue };
}
