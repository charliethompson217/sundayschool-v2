import { queryOptions } from '@tanstack/react-query';

import { keys } from './queryKeys';
import { UserSchema, type User } from '@/types/users';
import {
  WeekDetailSchema,
  WeeksListResponseSchema,
  type WeekDetail,
  type WeekMeta,
  type WeekUpdateBody,
} from '@/types/schedules';
import type { PicksRecord } from '@/types/submissions';
import { SignupSettingsSchema, type SignupSettings } from '@/types/signup';

import { authedFetch } from './authedFetch';

export async function getSignupSettings(signal?: AbortSignal): Promise<SignupSettings> {
  const res = await authedFetch('/admin/signup-settings', { cache: 'no-store', signal });
  if (!res.ok) throw new Error('Could not load signup settings.');
  return SignupSettingsSchema.parse(await res.json());
}

export async function saveSignupSettings(settings: SignupSettings): Promise<SignupSettings> {
  const res = await authedFetch('/admin/signup-settings', { method: 'PUT', body: JSON.stringify(settings) });
  if (!res.ok) throw new Error('Could not save signup settings.');
  return SignupSettingsSchema.parse(await res.json());
}

export async function getUsers(signal?: AbortSignal): Promise<User[]> {
  const res = await authedFetch('/admin/users', { signal });
  if (!res.ok) {
    throw new Error(`GET /admin/users failed: ${res.status}`);
  }
  const data = await res.json();
  return UserSchema.array().parse(data.users);
}

export async function setUserAdmin(userId: string, isAdmin: boolean): Promise<User> {
  const res = await authedFetch(`/admin/users/${encodeURIComponent(userId)}/admin`, {
    method: isAdmin ? 'PUT' : 'DELETE',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const action = isAdmin ? 'grant' : 'remove';
    throw new Error((data as { error?: string }).error ?? `Could not ${action} admin access (${res.status})`);
  }
  return UserSchema.parse((await res.json()).user);
}

export async function setPlayerActive(userId: string, isActive: boolean): Promise<User> {
  const res = await authedFetch(`/admin/users/${encodeURIComponent(userId)}/active`, {
    method: 'PUT',
    body: JSON.stringify({ isActive }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error ?? `Could not update player status (${res.status})`);
  }
  return UserSchema.parse((await res.json()).user);
}

// ── Schedule API ──────────────────────────────────────────────────────────────

export async function getScheduleWeeks(
  filter: { year: string; seasonType: string },
  signal?: AbortSignal,
): Promise<WeekMeta[]> {
  const params = new URLSearchParams(filter);
  const res = await authedFetch(`/schedules?${params}`, { signal });
  if (!res.ok) throw new Error(`GET /schedules failed: ${res.status}`);
  return WeeksListResponseSchema.parse(await res.json()).weeks;
}

// ── Picks API ─────────────────────────────────────────────────────────────────

/** Fetch pool players' picks for a specific week. Admin only. */
export async function getAdminWeekSubmissions(
  year: string,
  seasonType: string,
  week: string,
  signal?: AbortSignal,
): Promise<Record<string, PicksRecord>> {
  const res = await authedFetch(`/admin/submissions/${year}/${seasonType}/${week}`, { signal });
  if (!res.ok) throw new Error(`GET /admin/submissions failed: ${res.status}`);
  const data = (await res.json()) as { submissions: Record<string, PicksRecord> };
  return data.submissions;
}

export async function updateScheduleWeek(
  year: string,
  seasonType: string,
  week: string,
  body: WeekUpdateBody,
): Promise<WeekDetail> {
  const res = await authedFetch(`/admin/schedules/${year}/${seasonType}/${week}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error ?? `Update schedule failed: ${res.status}`);
  }
  return WeekDetailSchema.parse(await res.json());
}

export const signupSettingsQuery = queryOptions({
  queryKey: keys.signupSettings,
  queryFn: ({ signal }) => getSignupSettings(signal),
  gcTime: 0,
});

export const usersQuery = queryOptions({ queryKey: keys.users, queryFn: ({ signal }) => getUsers(signal) });

export const adminSubmissionsQuery = (year: string, seasonType: string, week: string) =>
  queryOptions({
    queryKey: keys.adminSubmissions(year, seasonType, week),
    queryFn: ({ signal }) => getAdminWeekSubmissions(year, seasonType, week, signal),
  });

export const scheduleWeeksQuery = (year: string, seasonType: string) =>
  queryOptions({
    queryKey: keys.scheduleWeeks(year, seasonType),
    queryFn: ({ signal }) => getScheduleWeeks({ year, seasonType }, signal),
  });
