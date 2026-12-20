import {
  PlayoffBudgetResponseSchema,
  PlayoffResultsResponseSchema,
  SeasonLeaderboardResponseSchema,
  WeeklyResultsResponseSchema,
} from '@/types/results';

import { authedFetch } from './authedFetch';
import { getPublishedWeekMetas } from './scheduleFunctions';

export const getResultsWeeks = getPublishedWeekMetas;

export async function getWeekResults(year: string, week: string) {
  const res = await authedFetch(`/results/${year}/${week}`);
  if (!res.ok) throw new Error(`Unable to load results (${res.status})`);
  return WeeklyResultsResponseSchema.parse(await res.json());
}

export async function getSeasonLeaderboard(year: string) {
  const res = await authedFetch(`/results/${year}`);
  if (!res.ok) throw new Error(`Unable to load the season leaderboard (${res.status})`);
  return SeasonLeaderboardResponseSchema.parse(await res.json());
}

export async function getPlayoffBudget(year: string, week: string) {
  const res = await authedFetch(`/playoffs/${year}/${week}/budget`);
  if (!res.ok) throw new Error(`Unable to load the round budget (${res.status})`);
  return PlayoffBudgetResponseSchema.parse(await res.json());
}

export async function getPlayoffResults(year: string) {
  const res = await authedFetch(`/playoffs/${year}`);
  if (!res.ok) throw new Error(`Unable to load playoff results (${res.status})`);
  return PlayoffResultsResponseSchema.parse(await res.json());
}
