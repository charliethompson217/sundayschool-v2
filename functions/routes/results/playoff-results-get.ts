import { scorePlayoffs } from '@/types/playoff-scoring';
import type { PlayoffResultsResponse } from '@/types/results';
import { getPicksRoster } from '../../db/picks/player-picks';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams } from '../../utils/http';
import { getPlayoffOpeningBalances, getPublicRound, getPublishedPlayoffRounds } from './playoff-season';

export const handler = withAuth(async (event, user) => {
  if (!user.isPlayer && !user.isAdmin) return json(403, { error: 'Results are available to pool members' });
  const path = parsePathParams(event, 'year');
  if (!path.ok) return path.response;
  const { year } = path.params;
  const now = Date.now();
  const rounds = await getPublishedPlayoffRounds(year);
  const wildcard = rounds.find(({ number }) => number === 1);
  if (!wildcard) return json(200, { status: 'waiting', rounds: [], players: [] } satisfies PlayoffResultsResponse);
  const roster = await getPicksRoster();
  const opening = await getPlayoffOpeningBalances(year, now, wildcard.meta, roster);
  if (!opening)
    return json(200, { status: 'regular-season', rounds: [], players: [] } satisfies PlayoffResultsResponse);

  const playerIds = new Set(opening.balances.keys());
  const inputs = await Promise.all(rounds.map(({ meta, number }) => getPublicRound(meta, number, now, playerIds)));
  const history = scorePlayoffs(opening.balances, inputs);
  const standings = [...history.balances]
    .map(([playerId, balance]) => ({
      playerId,
      name: opening.names.get(playerId) ?? roster.get(playerId)?.username ?? playerId,
      openingBalance: opening.balances.get(playerId) ?? 0,
      balance,
      potShare: history.final ? (history.leaders.includes(playerId) ? 1 / history.leaders.length : 0) : null,
    }))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
  let place = 1;
  return json(200, {
    status: history.issue === 'wagers' ? 'review' : history.final ? 'final' : 'in-progress',
    rounds: history.results.map((result, index) => ({
      week: rounds[index].meta.week,
      name: rounds[index].meta.round_name ?? `Round ${result.number}`,
      complete: result.complete,
      games: inputs[index].games,
      players: result.players.map(({ playerId, openingBalance, balance, netChange, straights, parlay }) => ({
        playerId,
        openingBalance,
        balance,
        netChange,
        straights,
        parlay,
      })),
    })),
    players: standings.map((player, index) => {
      if (index > 0 && standings[index - 1].balance !== player.balance) place = index + 1;
      return { ...player, place };
    }),
  } satisfies PlayoffResultsResponse);
});
