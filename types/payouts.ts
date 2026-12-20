import type { SeasonScore, WeeklyScore } from './results';

export const WEEKLY_DUES = 10;
export const REGULAR_SEASON_WEEKS = 18;

function weeklyPrizeCutoffs(dues: number) {
  const pot = Math.round(dues * 65);
  return [0, Math.round(pot * 0.65), Math.round(pot * 0.9), pot] as const;
}

export function weeklyPot(dues: number) {
  const [, first, topTwo, pot] = weeklyPrizeCutoffs(dues);
  return { total: pot / 100, first: first / 100, second: (topTwo - first) / 100, third: (pot - topTwo) / 100 };
}

function playoffPotCents(dues: number) {
  return Math.round(dues * 15);
}

export function playoffPot(dues: number) {
  return playoffPotCents(dues) / 100;
}

// Live awards are divided in cents. Archived workbooks retain their posted precision.
function splitPot(awards: Map<string, number>, playerIds: readonly string[], cents: number) {
  const share = Math.floor(cents / playerIds.length);
  const remainder = cents % playerIds.length;
  [...playerIds].sort().forEach((id, index) => awards.set(id, (share + Number(index < remainder)) / 100));
}

export function weeklyAwards(players: readonly WeeklyScore[], dues: number) {
  const awards = new Map<string, number>();
  const tiers: readonly number[] = weeklyPrizeCutoffs(dues);
  const rankings = players.filter(({ place }) => place !== null);
  for (let start = 0; start < Math.min(rankings.length, 3); ) {
    let end = start + 1;
    while (end < rankings.length && rankings[end].place === rankings[start].place) end++;
    const lastTier = Math.min(end, 3);
    splitPot(
      awards,
      rankings.slice(start, end).map(({ playerId }) => playerId),
      tiers[lastTier] - tiers[start],
    );
    start = end;
  }
  return awards;
}

export function seasonAwards(
  standings: readonly SeasonScore[],
  eligible: ReadonlySet<string>,
  fullSeasonPlayers: number,
  dues: number,
) {
  const awards = new Map<string, number>();
  const ranked = standings.filter(({ playerId }) => eligible.has(playerId));
  if (!ranked.length) return awards;
  const first = ranked.filter(({ rankPoints }) => rankPoints === ranked[0].rankPoints);
  const second = ranked.filter(({ rankPoints }) => rankPoints === ranked[first.length]?.rankPoints);
  const pot = Math.round(dues * 20);
  const runnerUp = second.length && fullSeasonPlayers >= 10 ? Math.min(pot, 18_000) : 0;
  splitPot(
    awards,
    first.map(({ playerId }) => playerId),
    pot - runnerUp,
  );
  if (runnerUp)
    splitPot(
      awards,
      second.map(({ playerId }) => playerId),
      runnerUp,
    );
  return awards;
}

export function playoffAwards(leaders: readonly string[], dues: number) {
  const awards = new Map<string, number>();
  if (leaders.length) splitPot(awards, leaders, playoffPotCents(dues));
  return awards;
}
