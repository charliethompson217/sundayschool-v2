import { queryOptions } from '@tanstack/react-query';

import { keys } from './queryKeys';
import {
  PlayoffBudgetResponseSchema,
  PlayoffResultsResponseSchema,
  PotsResponseSchema,
  SeasonLeaderboardResponseSchema,
  WeeklyResultsResponseSchema,
} from '@/types/results';

import { authedFetch } from './authedFetch';

export async function getWeekResults(year: string, week: string, signal?: AbortSignal) {
  const res = await authedFetch(`/results/${year}/${week}`, { signal });
  if (!res.ok) throw new Error(`Unable to load results (${res.status})`);
  return WeeklyResultsResponseSchema.parse(await res.json());
}

export async function getSeasonLeaderboard(year: string, signal?: AbortSignal) {
  const res = await authedFetch(`/results/${year}`, { signal });
  if (!res.ok) throw new Error(`Unable to load the season leaderboard (${res.status})`);
  return SeasonLeaderboardResponseSchema.parse(await res.json());
}

export async function getPlayoffBudget(year: string, week: string, signal?: AbortSignal) {
  const res = await authedFetch(`/playoffs/${year}/${week}/budget`, { signal });
  if (!res.ok) throw new Error(`Unable to load the round budget (${res.status})`);
  return PlayoffBudgetResponseSchema.parse(await res.json());
}

export async function getPlayoffResults(year: string, signal?: AbortSignal) {
  const res = await authedFetch(`/playoffs/${year}`, { signal });
  if (!res.ok) throw new Error(`Unable to load playoff results (${res.status})`);
  return PlayoffResultsResponseSchema.parse(await res.json());
}

export const weeklyResultsQuery = (year: string, week: string) =>
  queryOptions({
    queryKey: keys.weeklyResults(year, week),
    queryFn: ({ signal }) => getWeekResults(year, week, signal),
  });

export const seasonLeaderboardQuery = (year: string) =>
  queryOptions({
    queryKey: keys.seasonLeaderboard(year),
    queryFn: ({ signal }) => getSeasonLeaderboard(year, signal),
  });

export const potsQuery = (year: string) =>
  queryOptions({
    queryKey: keys.pots(year),
    queryFn: async ({ signal }) => {
      const res = await authedFetch(`/pots/${year}`, { signal });
      if (!res.ok) throw new Error(`Unable to load pots (${res.status})`);
      return PotsResponseSchema.parse(await res.json());
    },
    refetchOnMount: 'always',
    refetchInterval: 60_000,
  });

export const playoffResultsQuery = (year: string) =>
  queryOptions({
    queryKey: keys.playoffResults(year),
    queryFn: ({ signal }) => getPlayoffResults(year, signal),
  });

export const playoffBudgetQuery = (year: string, userId: string | undefined, week: string) =>
  queryOptions({
    queryKey: keys.playoffBudget(year, userId, week),
    queryFn: ({ signal }) => getPlayoffBudget(year, week, signal),
  });
