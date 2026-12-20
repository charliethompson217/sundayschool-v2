import { GetCommand, QueryCommand, ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';

import { getDocClient } from '../client';
import { UserSchema, type User, type CreateUserParams } from '@/types/users';

// ── Key builders ──────────────────────────────────────────────────────────────

export function buildUserKey(id: string) {
  return { pk: `USER#${id}`, sk: '#META' };
}

function emailGsiPk(email: string): string {
  return `EMAIL#${email.toLowerCase()}`;
}

const bootstrapKey = { pk: 'SYSTEM', sk: 'FIRST_USER' };

// ── Operations ────────────────────────────────────────────────────────────────

export async function createUser(tableName: string, params: CreateUserParams): Promise<User> {
  const now = new Date().toISOString();
  const id = randomUUID();
  const email = params.email.toLowerCase();
  const emailKey = { pk: emailGsiPk(email), sk: '#LOOKUP' };

  for (let attempt = 0; ; attempt++) {
    const bootstrap = await getDocClient().send(
      new GetCommand({ TableName: tableName, Key: bootstrapKey, ConsistentRead: true }),
    );
    // A table that already has users predates the bootstrap record. Reserve it without granting either role.
    const isFirstUser = !bootstrap.Item && (await getAllUsers(tableName)).length === 0;
    const user: User = {
      id,
      email,
      username: params.username,
      firstName: params.firstName,
      lastName: params.lastName,
      phone: params.phone ?? null,
      createdAt: now,
      updatedAt: now,
      isAdmin: isFirstUser,
      isSystemAdmin: isFirstUser,
      isActive: true,
      isVerified: true,
      isPlayer: true,
    };

    // Claim the email and bootstrap record in the same write as the user. A concurrent confirmation or
    // sign-in retry can neither create a duplicate profile nor grant both roles to a second account.
    const items = [
      { ...buildUserKey(id), gsi1pk: emailKey.pk, gsi1sk: emailKey.pk, ...user },
      { ...emailKey, userId: id },
      ...(bootstrap.Item ? [] : [bootstrapKey]),
    ];

    try {
      await getDocClient().send(
        new TransactWriteCommand({
          TransactItems: items.map((Item) => ({
            Put: { TableName: tableName, Item, ConditionExpression: 'attribute_not_exists(pk)' },
          })),
        }),
      );
      return user;
    } catch (error) {
      if (
        !(error instanceof TransactionCanceledException) ||
        !error.CancellationReasons?.some(
          ({ Code }) => Code === 'ConditionalCheckFailed' || Code === 'TransactionConflict',
        )
      ) {
        throw error;
      }
      const existing = await getUserByEmail(tableName, email);
      if (existing) return existing;
      if (attempt >= 2) throw error;
      await delay(25 * (attempt + 1));
    }
  }
}

export async function getUserByEmail(tableName: string, email: string): Promise<User | null> {
  const gsi1pk = emailGsiPk(email);
  const lookup = await getDocClient().send(
    new GetCommand({ TableName: tableName, Key: { pk: gsi1pk, sk: '#LOOKUP' }, ConsistentRead: true }),
  );
  if (typeof lookup.Item?.userId === 'string') return getUserById(tableName, lookup.Item.userId);

  // Accounts created before the email lookup record was introduced are still indexed by email.
  const result = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      IndexName: 'gsi1',
      KeyConditionExpression: 'gsi1pk = :gsi1pk',
      ExpressionAttributeValues: { ':gsi1pk': gsi1pk },
      Limit: 1,
    }),
  );

  const id = result.Items?.[0]?.id;
  return typeof id === 'string' ? getUserById(tableName, id) : null;
}

export async function getUserById(tableName: string, id: string): Promise<User | null> {
  const result = await getDocClient().send(
    new GetCommand({
      TableName: tableName,
      Key: buildUserKey(id),
      ConsistentRead: true,
    }),
  );

  return result.Item ? UserSchema.parse(result.Item) : null;
}

export async function setAdmin(tableName: string, id: string, isAdmin: boolean) {
  try {
    const result = await getDocClient().send(
      new UpdateCommand({
        TableName: tableName,
        Key: buildUserKey(id),
        ConditionExpression: isAdmin
          ? 'attribute_exists(pk)'
          : 'attribute_exists(pk) AND (attribute_not_exists(isSystemAdmin) OR isSystemAdmin = :admin)',
        UpdateExpression: 'SET isAdmin = :admin, updatedAt = :now',
        ExpressionAttributeValues: { ':admin': isAdmin, ':now': new Date().toISOString() },
        ReturnValues: 'ALL_NEW',
        ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      }),
    );
    return { status: 'updated', user: UserSchema.parse(result.Attributes) } as const;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) {
      return error.Item ? ({ status: 'protected' } as const) : ({ status: 'not-found' } as const);
    }
    throw error;
  }
}

export async function setPlayerActive(tableName: string, id: string, isActive: boolean) {
  try {
    const result = await getDocClient().send(
      new UpdateCommand({
        TableName: tableName,
        Key: buildUserKey(id),
        ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(isPlayer) OR isPlayer = :player)',
        UpdateExpression: 'SET isActive = :active, updatedAt = :now',
        ExpressionAttributeValues: { ':player': true, ':active': isActive, ':now': new Date().toISOString() },
        ReturnValues: 'ALL_NEW',
        ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      }),
    );
    return { status: 'updated', user: UserSchema.parse(result.Attributes) } as const;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) {
      return error.Item ? ({ status: 'not-player' } as const) : ({ status: 'not-found' } as const);
    }
    throw error;
  }
}

export async function getAllUsers(tableName: string): Promise<User[]> {
  const users: User[] = [];
  let lastKey: Record<string, unknown> | undefined;

  do {
    const result = await getDocClient().send(
      new ScanCommand({
        TableName: tableName,
        FilterExpression: 'sk = :meta',
        ExpressionAttributeValues: { ':meta': '#META' },
        ExclusiveStartKey: lastKey,
        ConsistentRead: true,
      }),
    );

    for (const item of result.Items ?? []) {
      users.push(UserSchema.parse(item));
    }

    lastKey = result.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (lastKey);

  return users;
}
