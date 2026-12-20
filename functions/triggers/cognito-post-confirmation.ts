import type { PostConfirmationTriggerEvent } from 'aws-lambda';
import { Resource } from 'sst';

import { createUser, signupProfile, SignupUnavailableError } from '../db/users/signup';
import { getUserByEmail } from '../db/users/users';

/**
 * Cognito PostConfirmation trigger.
 *
 * Fires after a user successfully verifies their email address. Creates an
 * user record in DynamoDB keyed by an immutable UUID that is independent of
 * Cognito. Email is the stable lookup key — auth middleware resolves the full
 * user from DynamoDB on every authenticated request.
 *
 * Cognito expects the original event to be returned unchanged.
 */
export async function handler(event: PostConfirmationTriggerEvent): Promise<PostConfirmationTriggerEvent> {
  // Only act on email-confirmation sign-ups, not password-reset confirmations.
  if (event.triggerSource !== 'PostConfirmation_ConfirmSignUp') {
    return event;
  }

  const attrs = event.request.userAttributes;
  const email = attrs.email;
  const emailVerified: unknown = attrs.email_verified;

  if (!email || (emailVerified !== 'true' && emailVerified !== true)) {
    console.error('PostConfirmation: no verified email in event', { sub: attrs.sub });
    return event;
  }

  const tableName = Resource.UsersTable.name;

  try {
    // Repeated confirmations keep the existing profile.
    const existing = await getUserByEmail(tableName, email);
    if (existing) return event;
    const user = await createUser(tableName, signupProfile(email, attrs));
    console.info('PostConfirmation: user created', { id: user.id, email });
  } catch (err) {
    // Email confirmation can finish independently. Sign-in can retry an approved signup.
    if (!(err instanceof SignupUnavailableError)) {
      console.error('PostConfirmation: failed to create user', { email, error: String(err) });
    }
  }

  return event;
}
