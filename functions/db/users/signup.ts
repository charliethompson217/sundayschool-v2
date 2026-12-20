import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

import { InviteCodeSchema, SignupSettingsSchema, type SignupMode, type SignupSettings } from '@/types/signup';
import type { Account, CreateUserParams } from '@/types/users';
import { getDocClient } from '../client';
import { buildEmailKey, buildUserKey, getAllUsers, getUserByEmail } from './users';

// Keep the existing first-user marker. Signup settings live on the same record.
const settingsKey = { pk: 'SYSTEM', sk: 'FIRST_USER' };
const closedSettings: SignupSettings = { signupsEnabled: false, requireInviteCode: true, inviteCode: null };
const closedMessage = 'New signups are currently closed.';

export class SignupUnavailableError extends Error {}

function approvalKey(email: string) {
  return { pk: buildEmailKey(email).pk, sk: '#SIGNUP' };
}

async function readSignupSettings(tableName: string): Promise<SignupSettings | null> {
  const { Item } = await getDocClient().send(
    new GetCommand({ TableName: tableName, Key: settingsKey, ConsistentRead: true }),
  );
  if (!Item) return null;
  return SignupSettingsSchema.parse({
    signupsEnabled: Item.signupsEnabled ?? false,
    requireInviteCode: Item.requireInviteCode,
    inviteCode: Item.inviteCode ?? null,
  });
}

export async function getSignupSettings(tableName: string): Promise<SignupSettings> {
  return (await readSignupSettings(tableName)) ?? closedSettings;
}

async function resolveSignupMode(tableName: string, settings: SignupSettings | null): Promise<SignupMode> {
  if (!settings && (await getAllUsers(tableName)).length === 0) return 'setup';
  if (!settings?.signupsEnabled) return 'closed';
  return settings.requireInviteCode ? 'invite' : 'open';
}

export async function getSignupStatus(tableName: string): Promise<SignupMode> {
  return resolveSignupMode(tableName, await readSignupSettings(tableName));
}

export async function updateSignupSettings(tableName: string, settings: SignupSettings) {
  await getDocClient().send(
    new UpdateCommand({
      TableName: tableName,
      Key: settingsKey,
      UpdateExpression: 'SET signupsEnabled = :enabled, requireInviteCode = :required, inviteCode = :code',
      ExpressionAttributeValues: {
        ':enabled': settings.signupsEnabled,
        ':required': settings.requireInviteCode,
        ':code': settings.inviteCode,
      },
    }),
  );
  return settings;
}

function matchesCode(submitted: string | undefined, expected: string) {
  const code = InviteCodeSchema.safeParse(submitted);
  if (!code.success) return false;
  return timingSafeEqual(
    createHash('sha256').update(code.data).digest(),
    createHash('sha256').update(expected).digest(),
  );
}

function isTransactionConflict(error: unknown) {
  return (
    error instanceof TransactionCanceledException &&
    error.CancellationReasons?.some(({ Code }) => Code === 'ConditionalCheckFailed' || Code === 'TransactionConflict')
  );
}

export async function approveSignup(
  tableName: string,
  email: string,
  codes: { setupCode?: string; inviteCode?: string },
  setupSecret: string | undefined,
) {
  const settings = await readSignupSettings(tableName);
  const mode = await resolveSignupMode(tableName, settings);
  if (mode === 'closed') throw new SignupUnavailableError(closedMessage);
  if (mode === 'setup' && (!setupSecret || !matchesCode(codes.setupCode, setupSecret))) {
    throw new SignupUnavailableError('Enter the setup code for this stage.');
  }
  const inviteCode = settings?.inviteCode;
  if (mode === 'invite' && (!inviteCode || !matchesCode(codes.inviteCode, inviteCode))) {
    throw new SignupUnavailableError('Enter a valid invite code or ask an admin for a new one.');
  }

  const conditions = {
    setup: { ConditionExpression: 'attribute_not_exists(pk)' },
    invite: {
      ConditionExpression:
        'signupsEnabled = :enabled AND (attribute_not_exists(requireInviteCode) OR requireInviteCode = :required) AND inviteCode = :code',
      ExpressionAttributeValues: { ':enabled': true, ':required': true, ':code': inviteCode },
    },
    open: {
      ConditionExpression: 'signupsEnabled = :enabled AND requireInviteCode = :required',
      ExpressionAttributeValues: { ':enabled': true, ':required': false },
    },
  };

  try {
    await getDocClient().send(
      new TransactWriteCommand({
        TransactItems: [
          {
            ConditionCheck: {
              TableName: tableName,
              Key: settingsKey,
              ...conditions[mode],
            },
          },
          {
            Put: {
              TableName: tableName,
              Item: { ...approvalKey(email), signupMode: mode },
            },
          },
        ],
      }),
    );
  } catch (error) {
    if (!isTransactionConflict(error)) throw error;
    throw new SignupUnavailableError('Signup settings changed. Try again.');
  }
}

export function signupProfile(email: string, attrs: Record<string, unknown>): CreateUserParams {
  return {
    email,
    username: (typeof attrs.preferred_username === 'string' && attrs.preferred_username.trim()) || email.split('@')[0],
    firstName: typeof attrs.given_name === 'string' ? attrs.given_name.trim() : '',
    lastName: typeof attrs.family_name === 'string' ? attrs.family_name.trim() : '',
  };
}

export async function createUser(tableName: string, params: CreateUserParams, cognitoSub: string): Promise<Account> {
  const now = new Date().toISOString();
  const id = randomUUID();
  const email = params.email.toLowerCase();
  const emailKey = buildEmailKey(email);
  const pendingKey = approvalKey(email);

  for (let attempt = 0; ; attempt++) {
    const approval = await getDocClient().send(
      new GetCommand({ TableName: tableName, Key: pendingKey, ConsistentRead: true }),
    );
    const mode = approval.Item?.signupMode;
    if (mode !== 'setup' && mode !== 'invite' && mode !== 'open') {
      const existing = await getUserByEmail(tableName, email);
      if (existing) return existing;
      throw new SignupUnavailableError('This account has no approved signup.');
    }

    const isFirstUser = mode === 'setup';
    const status = await getSignupStatus(tableName);
    if (isFirstUser && status !== 'setup') throw new SignupUnavailableError('Initial setup is already complete.');
    if (!isFirstUser && status !== 'invite' && status !== 'open') throw new SignupUnavailableError(closedMessage);

    const user: Account = {
      ...params,
      id,
      email,
      phone: params.phone ?? null,
      createdAt: now,
      updatedAt: now,
      isAdmin: isFirstUser,
      isSystemAdmin: isFirstUser,
      isActive: true,
      isVerified: true,
      isPlayer: true,
      cognitoSub,
    };

    // Claim the email and consume the approval in the same write as the profile.
    try {
      await getDocClient().send(
        new TransactWriteCommand({
          TransactItems: [
            ...[
              { ...buildUserKey(id), gsi1pk: emailKey.pk, gsi1sk: emailKey.pk, ...user },
              { ...emailKey, userId: id },
            ].map((Item) => ({ Put: { TableName: tableName, Item, ConditionExpression: 'attribute_not_exists(pk)' } })),
            {
              Delete: {
                TableName: tableName,
                Key: pendingKey,
                ConditionExpression: 'signupMode = :mode',
                ExpressionAttributeValues: { ':mode': mode },
              },
            },
            isFirstUser
              ? { Put: { TableName: tableName, Item: settingsKey, ConditionExpression: 'attribute_not_exists(pk)' } }
              : {
                  ConditionCheck: {
                    TableName: tableName,
                    Key: settingsKey,
                    ConditionExpression: 'signupsEnabled = :enabled',
                    ExpressionAttributeValues: { ':enabled': true },
                  },
                },
          ],
        }),
      );
      return user;
    } catch (error) {
      if (!isTransactionConflict(error)) throw error;
      const existing = await getUserByEmail(tableName, email);
      if (existing) return existing;
      if (attempt >= 2) throw error;
      await delay(25 * (attempt + 1));
    }
  }
}
