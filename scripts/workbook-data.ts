import { z } from 'zod';

import {
  GameTypeSchema,
  PlayOffsPicksSubmissionSchema,
  RegularSeasonPicksSubmissionSchema,
} from '../types/submissions.ts';
import { MatchupSchema } from '../types/teams.ts';

const PlayerSchema = z.object({ username: z.string().min(1), name: z.string() });
const GameSchema = z.object({ gameId: z.string(), matchup: MatchupSchema });
const AwardsSchema = z.array(PlayerSchema.extend({ amount: z.number().nonnegative() }));

export const WorkbookDataSchema = z.object({
  year: z.string().regex(/^\d{4}$/),
  weeks: z.array(
    z.object({
      week: z.string(),
      games: z.array(
        GameSchema.extend({
          gameType: GameTypeSchema,
          holiday: z.enum(['thanksgiving', 'christmas']).nullable(),
        }),
      ),
      players: z.array(PlayerSchema.extend({ picks: RegularSeasonPicksSubmissionSchema })),
      roster: z.array(PlayerSchema),
      dues: z.number().nonnegative().optional(),
      weeklyAwards: AwardsSchema.optional(),
    }),
  ),
  playoffRounds: z.array(
    z.object({
      round: z.number().int().min(1).max(4),
      games: z.array(GameSchema.extend({ homeSpread: z.number().multipleOf(0.5) })),
      roster: z.array(PlayerSchema),
      players: z.array(PlayerSchema.extend({ picks: PlayOffsPicksSubmissionSchema })),
    }),
  ),
  seasonAwards: AwardsSchema.optional(),
  playoffAwards: AwardsSchema.optional(),
});
export type WorkbookData = z.infer<typeof WorkbookDataSchema>;
