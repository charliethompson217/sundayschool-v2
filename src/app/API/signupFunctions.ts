import { queryOptions } from '@tanstack/react-query';

import { keys } from './queryKeys';
import { SignupStatusSchema } from '@/types/signup';

export async function getSignupStatus(signal?: AbortSignal) {
  const res = await fetch(`${import.meta.env.VITE_USER_API_URL}/signup/status`, { signal });
  if (!res.ok) throw new Error('Could not load signup status.');
  return SignupStatusSchema.parse(await res.json());
}

export const signupStatusQuery = queryOptions({
  queryKey: keys.signupStatus,
  queryFn: ({ signal }) => getSignupStatus(signal),
});
