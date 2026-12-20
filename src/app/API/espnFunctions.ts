import { queryOptions } from '@tanstack/react-query';

import { EspnGamesListResponseSchema, type EspnGameRecord } from '@/types/espn';

const ESPN_API_URL = import.meta.env.VITE_ESPN_API_URL as string;

export interface EspnGamesFilter {
  year: string;
  seasonType?: string;
  week?: string;
}

export async function getEspnGames(filter: EspnGamesFilter, signal?: AbortSignal): Promise<EspnGameRecord[]> {
  const params = new URLSearchParams({ year: filter.year });
  if (filter.seasonType) params.set('seasonType', filter.seasonType);
  if (filter.week) params.set('week', filter.week);

  const res = await fetch(`${ESPN_API_URL}/espn/games?${params}`, { signal });
  if (!res.ok) throw new Error(`GET /espn/games failed: ${res.status}`);

  const data = await res.json();
  return EspnGamesListResponseSchema.parse(data).games;
}

export const espnGamesQuery = (filter: EspnGamesFilter) =>
  queryOptions({ queryKey: ['espn-games', filter], queryFn: ({ signal }) => getEspnGames(filter, signal) });
