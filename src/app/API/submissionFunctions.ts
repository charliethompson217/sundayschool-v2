import { z } from 'zod';

import {
  PlayOffsPicksSubmissionSchema,
  RegularSeasonPicksSubmissionSchema,
  type PickKind,
  type RegularSeasonPicksSubmission,
  type PlayOffsPicksSubmission,
} from '@/types/submissions';

import { authedFetch } from './authedFetch';

// ── Generic helpers ──────────────────────────────────────────────────────────

async function getPicksSubmissions<T>(
  year: number,
  seasonType: string,
  picks: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<Record<number, T>> {
  const res = await authedFetch(`/submissions/${year}/${seasonType}`, { signal });
  if (!res.ok) throw new Error(`GET /submissions/${year}/${seasonType} failed: ${res.status}`);
  const { submissions } = z.object({ submissions: z.record(z.string(), picks) }).parse(await res.json());
  return Object.fromEntries(Object.entries(submissions).map(([week, submission]) => [parseInt(week, 10), submission]));
}

async function submitPicks<T>(
  year: number,
  seasonType: number,
  week: number,
  kind: PickKind,
  submission: T,
  schema: z.ZodType<T>,
): Promise<T> {
  const res = await authedFetch(`/submissions/${year}/${seasonType}/${week}`, {
    method: 'PUT',
    body: JSON.stringify({ kind, picks: submission }),
  });
  if (!res.ok) {
    const body = z.object({ error: z.string() }).safeParse(await res.json().catch(() => null));
    throw new Error(body.data?.error ?? `Unable to save picks (${res.status})`);
  }
  return z.object({ picks: z.object({ picks: schema }) }).parse(await res.json()).picks.picks;
}

// ── Regular season (season_type '2') ─────────────────────────────────────────

export const getRegularSeasonPicksSubmissions = (year: number, signal?: AbortSignal) =>
  getPicksSubmissions(year, '2', RegularSeasonPicksSubmissionSchema, signal);

export const submitRegularSeasonPicks = (
  year: number,
  seasonType: number,
  week: number,
  submission: RegularSeasonPicksSubmission,
) => submitPicks(year, seasonType, week, 'regular', submission, RegularSeasonPicksSubmissionSchema);

// ── Playoffs (season_type '3') ────────────────────────────────────────────────

export const getPlayOffsPicksSubmissions = (year: number, signal?: AbortSignal) =>
  getPicksSubmissions(year, '3', PlayOffsPicksSubmissionSchema, signal);

export const submitPlayOffsPicks = (
  year: number,
  seasonType: number,
  week: number,
  submission: PlayOffsPicksSubmission,
) => submitPicks(year, seasonType, week, 'playoff', submission, PlayOffsPicksSubmissionSchema);
