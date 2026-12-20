import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { getVisiblePlayoffPicks, scorePlayoffRound, scorePlayoffs, type PlayoffRoundInput } from './playoff-scoring';
import { playoffAwards, seasonAwards, weeklyAwards } from './payouts';
import { scoreRegularSeason, scoreRegularSeasonWeek } from './regular-season-scoring';
import { RegularSeasonScoringGameSchema } from './results';
import { PlayOffsPicksSubmissionSchema, RegularSeasonPicksSubmissionSchema } from './submissions';
import { MatchupSchema } from './teams';

const amount = z.number().int().nonnegative();
const playerId = z.string();
const weeklyScore = z.object({
  rankPoints: amount,
  rankWins: amount,
  fileWins: amount,
  playoffBucks: amount,
  lowFiveBonus: z.boolean(),
  perfectSunday: z.boolean(),
});
const fixtureSchema = z.object({
  weeks: z.array(
    z.object({
      week: z.number().int().positive(),
      games: z.array(RegularSeasonScoringGameSchema),
      players: z.array(z.object({ playerId, picks: RegularSeasonPicksSubmissionSchema, expected: weeklyScore })),
    }),
  ),
  season: z.array(
    z.object({
      playerId,
      rankPoints: amount,
      fileWins: amount,
      playoffBucks: amount,
      fileMultiplier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      openingPlayoffBucks: amount,
    }),
  ),
  playoffs: z.array(
    z.object({
      name: z.string(),
      parlayLegCount: z.literal(4).nullable(),
      games: z.array(
        z.object({
          gameId: z.string(),
          matchup: MatchupSchema,
          homeSpread: z.number(),
          score: z.tuple([amount, amount]),
        }),
      ),
      players: z.array(
        z.object({ playerId, openingBalance: amount, picks: PlayOffsPicksSubmissionSchema, balance: amount }),
      ),
    }),
  ),
});

const fixture = fixtureSchema.parse(
  JSON.parse(readFileSync(new URL('../tests/fixtures/2025-season.json', import.meta.url), 'utf8')),
);

function scoreWeek({ games, players }: (typeof fixture.weeks)[number]) {
  return scoreRegularSeasonWeek(games, Object.fromEntries(players.map(({ playerId, picks }) => [playerId, picks])));
}

describe('2025–26 workbook parity', () => {
  it('contains a full regular season and three archived playoff rounds', () => {
    expect(fixture.weeks.map(({ week }) => week)).toEqual(Array.from({ length: 18 }, (_, index) => index + 1));
    const players = fixture.weeks.flatMap((week) => week.players);
    expect(players).toHaveLength(380);
    expect(players.filter(({ picks }) => !picks.rankedPicks.length && picks.filedPicks.length)).toHaveLength(1);
    expect(fixture.season).toHaveLength(21);
    expect(fixture.playoffs.map((round) => round.players.length)).toEqual([21, 21, 21]);
  });

  it.each(fixture.weeks)('replays regular-season week $week', (week) => {
    const results = scoreWeek(week);
    expect(results.rankComplete).toBe(true);
    const byId = new Map(results.players.map((result) => [result.playerId, result]));
    for (const { playerId, picks, expected } of week.players) {
      const result = byId.get(playerId);
      expect(result, playerId).toBeDefined();
      if (!result) throw new Error(`No score for ${playerId}`);
      const { rankPoints, missedRankCredit, missedRank, place, ...rest } = result;
      expect({ ...rest, rankPoints: rankPoints + missedRankCredit }, playerId).toMatchObject(expected);
      if (picks.rankedPicks.length === 0) {
        expect({ missedRank, place, rankPoints }, playerId).toEqual({ missedRank: true, place: null, rankPoints: 0 });
      }
    }
  });

  it('matches season totals and starting playoff balances', () => {
    const totals = scoreRegularSeason(
      fixture.weeks.map(scoreWeek),
      fixture.season.map((row) => row.playerId),
    );
    expect(totals).toHaveLength(fixture.season.length);
    const byId = new Map(totals.map((row) => [row.playerId, row]));
    for (const expected of fixture.season) expect(byId.get(expected.playerId), expected.playerId).toEqual(expected);
  });

  it('carries playoff balances across the three archived rounds', () => {
    const totals = scoreRegularSeason(
      fixture.weeks.map(scoreWeek),
      fixture.season.map((row) => row.playerId),
    );
    const balances = new Map(totals.map((row) => [row.playerId, row.openingPlayoffBucks]));
    const history = scorePlayoffs(
      balances,
      fixture.playoffs.map((round, index) => ({
        number: index + 1,
        games: round.games,
        rules: { allowStraightBets: true, parlayLegCount: round.parlayLegCount },
        submissions: new Map(
          round.players
            .filter(({ picks }) => picks.straightBets.length || picks.parlayBet)
            .map(({ playerId, picks }) => [playerId, picks]),
        ),
      })),
    );
    expect(history.issue).toBeNull();
    expect(history.final).toBe(false);
    expect(history.results).toHaveLength(3);
    fixture.playoffs.forEach((round, index) => {
      const scored = history.results[index];
      expect(scored.complete, round.name).toBe(true);
      const scores = new Map(scored.players.map((player) => [player.playerId, player]));
      for (const player of round.players) {
        expect(scores.get(player.playerId), `${round.name} / ${player.playerId}`).toMatchObject({
          openingBalance: player.openingBalance,
          balance: player.balance,
          pendingStake: 0,
        });
      }
    });
  });
});

describe('scoring rules beyond the archive', () => {
  it('pulls up weekly prizes for ties and preserves the full pot when splitting cents', () => {
    const scores = scoreWeek(fixture.weeks[17]);
    const winners = scores.players.filter(({ place }) => place === 1);
    const runnersUp = scores.players.filter(({ place }) => place === 3);
    const awards = weeklyAwards(scores.players, 210);
    expect(winners.map(({ playerId }) => awards.get(playerId)).sort()).toEqual([61.42, 61.43]);
    expect(runnersUp.map(({ playerId }) => awards.get(playerId)).sort()).toEqual([6.82, 6.83]);
    expect([...awards.values()].reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(136.5);
  });

  it('requires ten full-season players for the runner-up prize and excludes players who dropped out', () => {
    const [dropped, first, second] = [...fixture.season].sort((a, b) => b.rankPoints - a.rankPoints);
    const eligible = new Set([first.playerId, second.playerId]);
    expect(seasonAwards([dropped, first, second], eligible, 9, 3800)).toEqual(new Map([[first.playerId, 760]]));
    expect(seasonAwards([dropped, first, second], eligible, 10, 3800)).toEqual(
      new Map([
        [first.playerId, 580],
        [second.playerId, 180],
      ]),
    );
    expect(playoffAwards([first.playerId, second.playerId], 3800)).toEqual(
      new Map([
        [first.playerId, 285],
        [second.playerId, 285],
      ]),
    );
  });

  it('awards the cross-holiday bonus once and gives tied File leaders the same multiplier', () => {
    const weeks = (['thanksgiving', 'christmas'] as const).map((holiday) => {
      const games = Array.from({ length: 3 }, (_, index) =>
        RegularSeasonScoringGameSchema.parse({
          gameId: `${holiday}-${index}`,
          gameType: 'file',
          matchup: ['NE', 'BUF'],
          winner: 'TIE',
          holiday,
        }),
      );
      const filedPicks = games.map(({ gameId }) => ({ gameId, winner: 'NE' as const }));
      return scoreRegularSeasonWeek(games, {
        first: { rankedPicks: [], filedPicks },
        tied: { rankedPicks: [], filedPicks },
        second: { rankedPicks: [], filedPicks: filedPicks.slice(0, 1) },
      });
    });
    expect(scoreRegularSeason(weeks, ['first', 'tied', 'second'])).toMatchObject([
      { fileWins: 15, fileMultiplier: 3 },
      { fileWins: 15, fileMultiplier: 3 },
      { fileWins: 2, fileMultiplier: 2 },
    ]);
  });

  it('awards points from completed games and waits for every Rank result before assigning missed-week credit', () => {
    const games = Array.from({ length: 6 }, (_, index) =>
      RegularSeasonScoringGameSchema.parse({
        gameId: String(index),
        gameType: 'rank',
        matchup: ['NE', 'BUF'],
        winner: index === 0 ? null : 'NE',
        holiday: null,
      }),
    );
    const rankedPicks = games.map(({ gameId }) => ({ gameId, winner: 'NE' as const }));
    const submissions = { submitted: { rankedPicks, filedPicks: [] } };
    const roster = ['submitted', 'missed'];
    const live = scoreRegularSeasonWeek(games, submissions, roster);
    expect(live).toMatchObject({
      rankComplete: false,
      players: [
        { rankPoints: 35, rankWins: 5, lowFiveBonus: true, perfectSunday: false },
        { rankPoints: 0, missedRankCredit: 0, place: null },
      ],
    });
    const [first, ...rest] = games;
    const final = scoreRegularSeasonWeek([{ ...first, winner: 'TIE' }, ...rest], submissions, roster);
    expect(final).toMatchObject({
      rankComplete: true,
      players: [
        { rankPoints: 41, rankWins: 6, playoffBucks: 600, perfectSunday: false },
        { rankPoints: 0, missedRankCredit: 41, place: null, playoffBucks: 0 },
      ],
    });
  });

  it('returns a pushed straight stake and loses a parlay with a pushed leg', () => {
    const games = Array.from({ length: 4 }, (_, index) => ({
      gameId: String(index),
      matchup: MatchupSchema.parse(['NE', 'BUF']),
      homeSpread: -3,
      score: index === 0 ? ([17, 20] as [number, number]) : null,
    }));
    const legs = games.map(({ gameId }) => ({ gameId, winner: 'BUF' as const }));
    const score = scorePlayoffRound(
      200,
      {
        straightBets: [
          { ...legs[0], amount: 50 },
          { ...legs[1], amount: 25 },
        ],
        parlayBet: { legs, amount: 100 },
      },
      games,
      { allowStraightBets: true, parlayLegCount: 4 },
    );
    expect(score).toMatchObject({
      straights: [
        { outcome: 'push', change: 0 },
        { outcome: 'pending', change: 0 },
      ],
      parlay: { outcome: 'loss', change: -100 },
      balance: 100,
      pendingStake: 25,
    });
  });

  it('reveals each straight wager at kickoff and hides the whole parlay until its last kickoff', () => {
    const legs = ['1', '2', '3', '4'].map((gameId) => ({ gameId, winner: 'BUF' as const }));
    const submission = { straightBets: legs.map((leg) => ({ ...leg, amount: 20 })), parlayBet: { legs, amount: 50 } };
    expect(getVisiblePlayoffPicks(submission, new Set(['1', '2', '3']))).toEqual({
      straightBets: submission.straightBets.slice(0, 3),
      parlayBet: null,
    });
    expect(getVisiblePlayoffPicks(submission, new Set(['1', '2', '3', '4']))).toEqual(submission);
  });

  it('awards the pot to all tied leaders after the Super Bowl, even when they finish at zero', () => {
    const singleGame = { gameId: 'SB', matchup: MatchupSchema.parse(['NE', 'BUF']), homeSpread: 0 };
    const wagers = {
      straightBets: [{ gameId: 'SB', winner: 'BUF' as const, amount: 100 }],
      parlayBet: null,
    };
    const opening = new Map([
      ['bet', 100],
      ['sat-out', 0],
    ]);
    const rounds: PlayoffRoundInput[] = [1, 2, 3, 4].map((number) => ({
      number,
      games: [{ ...singleGame, score: [24, 21] as [number, number] }],
      rules: { allowStraightBets: true, parlayLegCount: null },
      submissions: new Map(number === 4 ? [['bet', wagers]] : []),
    }));
    expect(scorePlayoffs(opening, rounds)).toMatchObject({
      final: true,
      balances: new Map([
        ['bet', 0],
        ['sat-out', 0],
      ]),
      leaders: ['bet', 'sat-out'],
    });
    const pending = { ...rounds[3], games: [{ ...singleGame, score: null }] };
    expect(scorePlayoffs(opening, [...rounds.slice(0, 3), pending])).toMatchObject({ final: false, leaders: [] });
  });

  it('stops the ledger when a correction leaves an accepted wager over budget', () => {
    const round = {
      number: 1,
      games: [],
      rules: { allowStraightBets: true, parlayLegCount: null },
      submissions: new Map([
        ['player', { straightBets: [{ gameId: 'g', winner: 'BUF' as const, amount: 50 }], parlayBet: null }],
      ]),
    };
    expect(scorePlayoffs(new Map([['player', 25]]), [round])).toMatchObject({
      issue: 'wagers',
      final: false,
      balances: new Map([['player', 25]]),
    });
  });
});
