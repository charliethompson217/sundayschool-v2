import { GetCommand, QueryCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';

import { getDocClient } from '../client';
import { AccountSchema, UserSchema, type Account, type User } from '@/types/users';

// ── Key builders ──────────────────────────────────────────────────────────────

export function buildUserKey(id: string) {
  return { pk: `USER#${id}`, sk: '#META' };
}

export function buildEmailKey(email: string) {
  return { pk: `EMAIL#${email.toLowerCase()}`, sk: '#LOOKUP' };
}

// ── Operations ────────────────────────────────────────────────────────────────

export async function getUserByEmail(tableName: string, email: string): Promise<Account | null> {
  const emailKey = buildEmailKey(email);
  const lookup = await getDocClient().send(
    new GetCommand({ TableName: tableName, Key: emailKey, ConsistentRead: true }),
  );
  if (typeof lookup.Item?.userId === 'string') return getUserById(tableName, lookup.Item.userId);

  // Accounts created before the email lookup record was introduced are still indexed by email.
  const result = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      IndexName: 'gsi1',
      KeyConditionExpression: 'gsi1pk = :gsi1pk',
      ExpressionAttributeValues: { ':gsi1pk': emailKey.pk },
      Limit: 1,
    }),
  );

  const id = result.Items?.[0]?.id;
  return typeof id === 'string' ? getUserById(tableName, id) : null;
}

export async function getUserById(tableName: string, id: string): Promise<Account | null> {
  const result = await getDocClient().send(
    new GetCommand({
      TableName: tableName,
      Key: buildUserKey(id),
      ConsistentRead: true,
    }),
  );

  return result.Item ? AccountSchema.parse(result.Item) : null;
}

/** Bind legacy profiles once, preserving the existing player ID and its picks. */
export async function bindCognitoAccount(tableName: string, account: Account, sub: string): Promise<Account | null> {
  if (account.cognitoSub !== undefined) return account.cognitoSub === sub ? account : null;
  try {
    const { Attributes } = await getDocClient().send(
      new UpdateCommand({
        TableName: tableName,
        Key: buildUserKey(account.id),
        ConditionExpression: 'email = :email AND attribute_not_exists(cognitoSub)',
        UpdateExpression: 'SET cognitoSub = :sub',
        ExpressionAttributeValues: { ':email': account.email, ':sub': sub },
        ReturnValues: 'ALL_NEW',
      }),
    );
    return AccountSchema.parse(Attributes);
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
    const current = await getUserById(tableName, account.id);
    return current?.cognitoSub === sub ? current : null;
  }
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
  const at = new Date().toISOString();
  try {
    const result = await getDocClient().send(
      new UpdateCommand({
        TableName: tableName,
        Key: buildUserKey(id),
        ConditionExpression:
          'attribute_exists(pk) AND (attribute_not_exists(isPlayer) OR isPlayer = :player) AND ' +
          '(isActive = :previous OR (attribute_not_exists(isActive) AND :previous = :player))',
        UpdateExpression:
          'SET isActive = :active, updatedAt = :now, activityChanges = list_append(if_not_exists(activityChanges, :empty), :change)',
        ExpressionAttributeValues: {
          ':player': true,
          ':active': isActive,
          ':previous': !isActive,
          ':now': at,
          ':empty': [],
          ':change': [{ at, isActive }],
        },
        ReturnValues: 'ALL_NEW',
        ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      }),
    );
    return { status: 'updated', user: UserSchema.parse(result.Attributes) } as const;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) {
      if (!error.Item) return { status: 'not-found' } as const;
      if (error.Item.isPlayer?.BOOL === false) return { status: 'not-player' } as const;
      const user = await getUserById(tableName, id);
      return user ? ({ status: 'updated', user: UserSchema.parse(user) } as const) : ({ status: 'not-found' } as const);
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
