import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { Resource } from 'sst';

import { createUser, signupProfile, SignupUnavailableError } from '../../db/users/signup';
import { bindCognitoAccount, getUserByEmail } from '../../db/users/users';
import type { User } from '@/types/users';
import { json } from '../http';

// ── Verifier singleton (reused across Lambda warm invocations) ────────────────

let _verifier: ReturnType<typeof CognitoJwtVerifier.create> | undefined;

function getVerifier() {
  if (!_verifier) {
    _verifier = CognitoJwtVerifier.create({
      userPoolId: Resource.CognitoAuth.userPoolId,
      tokenUse: 'id',
      clientId: Resource.CognitoAuth.clientId,
    });
  }
  return _verifier;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') return null;
  return parts[1];
}

// ── withAuth HOC ─────────────────────────────────────────────────────────────
//
// Wraps a Lambda handler with Cognito JWT verification + DynamoDB user lookup.
// The resolved UserRecord is injected as the second argument to the handler so
// every authenticated route has immediate access to the full user context.
//
// Auth flow per request:
//   1. Extract Bearer token from Authorization header
//   2. Verify the Cognito ID token signature + expiry
//   3. Decode the verified email claim (email is always present — users must
//      verify it before the PostConfirmation trigger creates their record)
//   4. Look up the user in DynamoDB by email and verify the immutable Cognito subject
//   5. Inject user into handler; short-circuit with 401/403 on any failure
//
// Safety net: if the PostConfirmation trigger failed and no user record exists,
// we retry profile creation using the same signup approval.

export type AuthedHandler = (event: APIGatewayProxyEventV2, user: User) => Promise<APIGatewayProxyResultV2>;

export function withAuth(handler: AuthedHandler) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
    const token = extractBearerToken(event.headers['authorization']);
    if (!token) {
      return json(401, { error: 'Missing or invalid Authorization header' });
    }

    let email: string;
    let sub: string;
    let cognitoAttrs: Record<string, unknown>;

    try {
      const payload = await getVerifier().verify(token);
      if (
        typeof payload.email !== 'string' ||
        !payload.email ||
        payload.email_verified !== true ||
        typeof payload.sub !== 'string' ||
        !payload.sub
      ) {
        throw new Error('Missing account identity in token');
      }
      email = payload.email;
      sub = payload.sub;
      cognitoAttrs = payload as Record<string, unknown>;
    } catch {
      return json(401, { error: 'Invalid or expired token' });
    }

    const tableName = Resource.UsersTable.name;
    let user = await getUserByEmail(tableName, email);

    // Safety-net: PostConfirmation trigger may have failed on initial sign-up.
    if (!user) {
      try {
        user = await createUser(tableName, signupProfile(email, cognitoAttrs), sub);

        console.warn('cognito-auth: created missing user record via safety-net', { email });
      } catch (err) {
        if (err instanceof SignupUnavailableError) return json(403, { error: err.message });
        console.error('cognito-auth: safety-net user creation failed', { email, error: String(err) });
        return json(403, { error: 'User account not found' });
      }
    }

    const account =
      user.email.toLowerCase() === email.toLowerCase() ? await bindCognitoAccount(tableName, user, sub) : null;
    if (!account) return json(403, { error: 'Account identity does not match' });
    const { cognitoSub: _, ...profile } = account;

    if (!profile.isActive && !profile.isPlayer) {
      return json(403, { error: 'Account is inactive' });
    }

    return handler(event, profile);
  };
}

export function withAdmin(handler: AuthedHandler) {
  return withAuth(async (event, user) => {
    if (!user.isAdmin) return json(403, { error: 'Forbidden' });
    return handler(event, user);
  });
}
