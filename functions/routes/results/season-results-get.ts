import { Resource } from 'sst';

import { seasonAwards } from '@/types/payouts';
import { scoreRegularSeason } from '@/types/regular-season-scoring';
import type { SeasonLeaderboardResponse } from '@/types/results';
import { listSeasonWeekMetas } from '../../db/schedules/schedules';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams } from '../../utils/http';
import { buildPlayoffOpening, getPlayoffStandings, getPublishedPlayoffRounds } from './playoff-season';
import {
  getSeasonScoringInputs,
  getWeekDues,
  getWeeklyAwards,
  isRegularSeasonFinal,
  isResultsWeekAvailable,
  scoreWeek,
} from './weekly-scoring';

export const handler = withAuth(async (event, user) => {
  if (!user.isPlayer && !user.isAdmin) return json(403, { error: 'Results are available to pool members' });
  const path = parsePathParams(event, 'year');
  if (!path.ok) return path.response;
  const now = Date.now();
  const seasonWeeks = await listSeasonWeekMetas(Resource.SchedulesTable.name, path.params.year, '2');
  const visibleWeeks = seasonWeeks
    .filter((week) => isResultsWeekAvailable(week, now))
    .sort((a, b) => Number(a.week) - Number(b.week));
  if (visibleWeeks.length === 0) return json(200, { players: [], history: [] } satisfies SeasonLeaderboardResponse);

  const season = await getSeasonScoringInputs(path.params.year, visibleWeeks, now);
  const { inputs: weeks, roster } = season;
  const weeklyScores = weeks.map(scoreWeek);
  const standings = scoreRegularSeason(
    weeklyScores,
    weeks.flatMap((week) => week.participants),
  );
  const weeklyTotals = new Map<string, number>();
  const weeksPlayed = new Map<string, number>();
  weeks.forEach((week, index) => {
    for (const [id, amount] of getWeeklyAwards(week, weeklyScores[index]) ?? []) {
      weeklyTotals.set(id, (weeklyTotals.get(id) ?? 0) + amount);
    }
    for (const id of week.participants) weeksPlayed.set(id, (weeksPlayed.get(id) ?? 0) + 1);
  });
  const closingWeek = weeks.at(-1);
  const archive = closingWeek?.meta.archived_scoring;
  const final = isRegularSeasonFinal(weeks);
  const regularAwards = archive?.seasonAwards
    ? new Map(archive.seasonAwards.map(({ playerId, amount }) => [playerId, amount]))
    : final
      ? seasonAwards(
          standings,
          new Set(closingWeek?.participants),
          [...weeksPlayed.values()].filter((count) => count === 18).length,
          weeks.reduce((total, week) => total + getWeekDues(week), 0),
        )
      : null;
  let playoffAwards = archive?.playoffAwards
    ? new Map(archive.playoffAwards.map(({ playerId, amount }) => [playerId, amount]))
    : null;
  if (!playoffAwards && final) {
    const rounds = await getPublishedPlayoffRounds(path.params.year);
    const wildcard = rounds.find(({ number }) => number === 1);
    if (wildcard && rounds.at(-1)?.number === 4) {
      const opening = buildPlayoffOpening(season, wildcard.meta);
      playoffAwards = (await getPlayoffStandings(opening, rounds, now)).awards;
    }
  }
  const names = new Map(weeks.flatMap((week) => week.archivedNames));
  let place = 1;
  const players = standings.map((player, index) => {
    if (index > 0 && standings[index - 1].rankPoints !== player.rankPoints) place = index + 1;
    const weeklyPayout = weeklyTotals.get(player.playerId) ?? 0;
    const seasonPayout = regularAwards ? (regularAwards.get(player.playerId) ?? 0) : null;
    const playoffPayout = playoffAwards ? (playoffAwards.get(player.playerId) ?? 0) : null;
    return {
      ...player,
      name: names.get(player.playerId) ?? roster.get(player.playerId)?.username ?? player.playerId,
      place,
      weeklyPayout,
      seasonPayout,
      playoffPayout,
      totalPayout: weeklyPayout + (seasonPayout ?? 0) + (playoffPayout ?? 0),
    };
  });
  const history = weeks.map(({ meta }, index) => ({
    week: meta.week,
    players: weeklyScores[index].players.map(({ playerId, missedRank, rankPoints, missedRankCredit, fileWins }) => ({
      playerId,
      rankPoints: missedRank ? null : rankPoints,
      creditedRankPoints: rankPoints + missedRankCredit,
      fileWins,
    })),
  }));
  return json(200, { players, history } satisfies SeasonLeaderboardResponse);
});
