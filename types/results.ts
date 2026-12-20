import { z } from 'zod';

import { GamePickSchema, GameTypeSchema, PlayoffStraightBetSchema } from './submissions';
import { MatchupSchema, TeamIDSchema } from './teams';

export const HolidaySchema = z.enum(['thanksgiving', 'christmas']);
export type Holiday = z.infer<typeof HolidaySchema>;

export const RegularSeasonScoringGameSchema = z.object({
  gameId: z.string().min(1),
  gameType: GameTypeSchema,
  matchup: MatchupSchema.nullable(),
  winner: TeamIDSchema.or(z.literal('TIE')).nullable(),
  holiday: HolidaySchema.nullable(),
});
export type RegularSeasonScoringGame = z.infer<typeof RegularSeasonScoringGameSchema>;

const PickStatusSchema = z.enum(['correct', 'incorrect', 'tie', 'undecided']);
const ScoredPickSchema = GamePickSchema.extend({ status: PickStatusSchema });
const ScoredRankPickSchema = ScoredPickSchema.extend({ rank: z.number().int().positive() });

const WeeklyScoreSchema = z.object({
  playerId: z.string(),
  rankedPicks: z.array(ScoredRankPickSchema),
  filedPicks: z.array(ScoredPickSchema),
  rankPoints: z.number().int().nonnegative(),
  rankWins: z.number().int().nonnegative(),
  lowFiveBonus: z.boolean(),
  perfectSunday: z.boolean(),
  fileWins: z.number().int().nonnegative(),
  holidaysHit: z.array(HolidaySchema),
  playoffBucks: z.number().int().nonnegative(),
  missedRank: z.boolean(),
  missedRankCredit: z.number().int().nonnegative(),
  place: z.number().int().positive().nullable(),
});
export type WeeklyScore = z.infer<typeof WeeklyScoreSchema>;

const PayoutSchema = z.number().nonnegative();

export const PotsResponseSchema = z.object({
  weekly: z
    .object({
      week: z.string(),
      projected: z.boolean(),
      total: PayoutSchema,
      first: PayoutSchema,
      second: PayoutSchema,
      third: PayoutSchema,
    })
    .nullable(),
  playoff: z.object({ amount: PayoutSchema, projected: z.boolean() }),
});
export type PotsResponse = z.infer<typeof PotsResponseSchema>;

export const WeeklyResultsResponseSchema = z.object({
  rankComplete: z.boolean(),
  rankVisible: z.boolean(),
  players: z.array(WeeklyScoreSchema.extend({ name: z.string(), payout: PayoutSchema.nullable() })),
});
export type WeeklyResultsResponse = z.infer<typeof WeeklyResultsResponseSchema>;

const SeasonScoreSchema = z.object({
  playerId: z.string(),
  rankPoints: z.number().int().nonnegative(),
  fileWins: z.number().int().nonnegative(),
  playoffBucks: z.number().int().nonnegative(),
  fileMultiplier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  openingPlayoffBucks: z.number().int().nonnegative(),
});
export type SeasonScore = z.infer<typeof SeasonScoreSchema>;

export const SeasonLeaderboardResponseSchema = z.object({
  players: z.array(
    SeasonScoreSchema.extend({
      name: z.string(),
      place: z.number().int().positive(),
      weeklyPayout: PayoutSchema,
      seasonPayout: PayoutSchema.nullable(),
      playoffPayout: PayoutSchema.nullable(),
      totalPayout: PayoutSchema,
    }),
  ),
  history: z
    .array(
      z.object({
        week: z.string(),
        players: z.array(
          z.object({
            playerId: z.string(),
            rankPoints: z.number().int().nonnegative().nullable(),
            creditedRankPoints: z.number().int().nonnegative(),
            fileWins: z.number().int().nonnegative(),
          }),
        ),
      }),
    )
    .default([]),
});
export type SeasonLeaderboardResponse = z.infer<typeof SeasonLeaderboardResponseSchema>;

const PlayoffOutcomeSchema = z.enum(['win', 'loss', 'push', 'pending']);
const PlayoffSettlementSchema = z.object({
  outcome: PlayoffOutcomeSchema,
  amount: z.number().int().positive(),
  change: z.number().int(),
});
const PlayoffGameResultSchema = z.object({
  gameId: z.string(),
  matchup: MatchupSchema,
  homeSpread: z.number(),
  startsAt: z.string().nullable(),
  score: z.tuple([z.number(), z.number()]).nullable(),
});
export const PlayoffResultsResponseSchema = z.object({
  status: z.enum(['regular-season', 'waiting', 'in-progress', 'final', 'review']),
  rounds: z.array(
    z.object({
      week: z.string(),
      name: z.string(),
      complete: z.boolean(),
      games: z.array(PlayoffGameResultSchema),
      players: z.array(
        z.object({
          playerId: z.string(),
          openingBalance: z.number().int().nonnegative(),
          balance: z.number().int().nonnegative(),
          netChange: z.number().int(),
          straights: z.array(PlayoffStraightBetSchema.merge(PlayoffSettlementSchema)),
          parlay: PlayoffSettlementSchema.extend({
            legs: z.array(GamePickSchema.extend({ outcome: PlayoffOutcomeSchema })),
          }).nullable(),
        }),
      ),
    }),
  ),
  players: z.array(
    z.object({
      playerId: z.string(),
      name: z.string(),
      openingBalance: z.number().int().nonnegative(),
      balance: z.number().int().nonnegative(),
      place: z.number().int().positive(),
      potShare: z.number().min(0).max(1).nullable(),
      payout: PayoutSchema.nullable(),
    }),
  ),
});
export type PlayoffResultsResponse = z.infer<typeof PlayoffResultsResponseSchema>;

export const PlayoffBudgetResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), balance: z.number().int().nonnegative() }),
  z.object({ status: z.enum(['regular-season', 'previous-round', 'ineligible', 'review']) }),
]);
export type PlayoffBudgetResponse = z.infer<typeof PlayoffBudgetResponseSchema>;

export const playoffBudgetMessages = {
  'regular-season': 'Playoff Bucks will be available once all 18 regular-season weeks are final.',
  'previous-round': 'Betting opens after the previous playoff round is final.',
  ineligible: 'Your account is not on the playoff roster for this season.',
  review: 'A previous playoff wager needs commissioner review before you can place another bet.',
} as const;
