import { SignupStatusSchema } from '@/types/signup';

export async function getSignupStatus() {
  const res = await fetch(`${import.meta.env.VITE_USER_API_URL}/signup/status`);
  if (!res.ok) throw new Error('Could not load signup status.');
  return SignupStatusSchema.parse(await res.json());
}
