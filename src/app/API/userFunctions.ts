import { UserSchema, type User } from '@/types/users';

import { authedFetch } from './authedFetch';

/**
 * Fetch the current user's full profile from DynamoDB via the backend.
 * Admin/role status always comes from here — never from Cognito claims.
 */
export async function getMe(signal?: AbortSignal): Promise<User> {
  const res = await authedFetch('/me', { signal });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? 'Could not load your account. Try signing in again.');
  }
  const data = await res.json();
  return UserSchema.parse(data.user);
}
