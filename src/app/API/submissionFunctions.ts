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
): Promise<Record<number, T>> {
  const res = await authedFetch(`/submissions/${year}/${seasonType}`);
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
): Promise<void> {
  const res = await authedFetch(`/submissions/${year}/${seasonType}/${week}`, {
    method: 'PUT',
    body: JSON.stringify({ kind, picks: submission }),
  });
  if (!res.ok) {
    const body = z.object({ error: z.string() }).safeParse(await res.json().catch(() => null));
    throw new Error(body.data?.error ?? `Unable to save picks (${res.status})`);
  }
}

// ── Regular season (season_type '2') ─────────────────────────────────────────

export const getRegularSeasonPicksSubmissions = (year: number) =>
  getPicksSubmissions(year, '2', RegularSeasonPicksSubmissionSchema);

export const submitRegularSeasonPicks = (
  year: number,
  seasonType: number,
  week: number,
  submission: RegularSeasonPicksSubmission,
) => submitPicks(year, seasonType, week, 'regular', submission);

// ── Playoffs (season_type '3') ────────────────────────────────────────────────

export const getPlayOffsPicksSubmissions = (year: number) =>
  getPicksSubmissions(year, '3', PlayOffsPicksSubmissionSchema);

export const submitPlayOffsPicks = (
  year: number,
  seasonType: number,
  week: number,
  submission: PlayOffsPicksSubmission,
) => submitPicks(year, seasonType, week, 'playoff', submission);
