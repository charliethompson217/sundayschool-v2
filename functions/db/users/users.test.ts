import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

// ── Mocks (hoisted before imports) ───────────────────────────────────────────

const mockSend = vi.hoisted(() => vi.fn());

vi.mock('../client', () => ({ getDocClient: () => ({ send: mockSend }) }));

import { createUser, getUserByEmail, getUserById, getAllUsers, setAdmin, setPlayerActive } from './users';

const TABLE = 'test-users';

const baseItem = {
  id: 'u1',
  email: 'user@test.com',
  username: 'tester',
  firstName: 'Test',
  lastName: 'User',
  createdAt: '2024-01-01T00:00:00Z',
  updatedAt: '2024-01-01T00:00:00Z',
  isAdmin: false,
  isSystemAdmin: false,
  isActive: true,
  isVerified: true,
  isPlayer: true,
  phone: null,
};

// ── createUser ────────────────────────────────────────────────────────────────

describe('createUser', () => {
  beforeEach(() => {
    mockSend.mockReset();
    mockSend.mockResolvedValue({});
  });

  it('gives both roles to the first account on an empty table', async () => {
    const user = await createUser(TABLE, {
      email: 'Test@Example.com',
      username: 'tester',
      firstName: 'Test',
      lastName: 'User',
    });
    expect(user.email).toBe('test@example.com');
    expect(user.username).toBe('tester');
    expect(user.firstName).toBe('Test');
    expect(user.lastName).toBe('User');
    expect(user.isAdmin).toBe(true);
    expect(user.isSystemAdmin).toBe(true);
    expect(user.isActive).toBe(true);
    expect(user.isVerified).toBe(true);
    expect(user.isPlayer).toBe(true);
    expect(user.phone).toBeNull();
    expect(user.id).toBeDefined();
  });

  it('atomically creates the profile, the email lookup and the one-time bootstrap record', async () => {
    const user = await createUser(TABLE, { email: 'a@b.com', username: 'a', firstName: 'A', lastName: 'B' });
    const transaction = mockSend.mock.calls[2][0] as TransactWriteCommand;
    expect(transaction).toBeInstanceOf(TransactWriteCommand);
    const puts = transaction.input.TransactItems?.map(({ Put }) => Put);
    expect(puts).toHaveLength(3);
    for (const put of puts ?? []) {
      expect(put).toMatchObject({ TableName: TABLE, ConditionExpression: 'attribute_not_exists(pk)' });
    }
    expect(puts?.map((put) => put?.Item)).toMatchObject([
      { pk: `USER#${user.id}`, sk: '#META', gsi1pk: 'EMAIL#a@b.com', gsi1sk: 'EMAIL#a@b.com', isSystemAdmin: true },
      { pk: 'EMAIL#a@b.com', sk: '#LOOKUP', userId: user.id },
      { pk: 'SYSTEM', sk: 'FIRST_USER' },
    ]);
  });

  it('keeps a new account on a legacy table a member', async () => {
    mockSend.mockResolvedValueOnce({}).mockResolvedValueOnce({ Items: [baseItem] });
    const user = await createUser(TABLE, { email: 'a@b.com', username: 'a', firstName: 'A', lastName: 'B' });
    expect(user).toMatchObject({ isAdmin: false, isSystemAdmin: false });
    expect((mockSend.mock.calls[1][0] as ScanCommand).input.ConsistentRead).toBe(true);
  });

  it('retries as a member if a concurrent signup wins the bootstrap transaction', async () => {
    mockSend
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(
        new TransactionCanceledException({
          message: 'Bootstrap record already exists',
          $metadata: {},
          CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
        }),
      );
    mockSend.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    mockSend.mockResolvedValueOnce({ Item: { pk: 'SYSTEM', sk: 'FIRST_USER' } });
    const user = await createUser(TABLE, { email: 'a@b.com', username: 'a', firstName: 'A', lastName: 'B' });
    expect(user).toMatchObject({ isAdmin: false, isSystemAdmin: false });
    const [first, second] = mockSend.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof TransactWriteCommand);
    expect(first.input.TransactItems).toHaveLength(3);
    expect(second.input.TransactItems).toHaveLength(2);
    expect(second.input.TransactItems?.[0].Put?.Item).toMatchObject({ isAdmin: false, isSystemAdmin: false });
  });

  it('stores phone when provided', async () => {
    const user = await createUser(TABLE, {
      email: 'a@b.com',
      username: 'a',
      firstName: 'A',
      lastName: 'B',
      phone: '555-1234',
    });
    expect(user.phone).toBe('555-1234');
  });

  it('stores null for phone when not provided', async () => {
    const user = await createUser(TABLE, { email: 'a@b.com', username: 'a', firstName: 'A', lastName: 'B' });
    expect(user.phone).toBeNull();
  });

  it('resolves a simultaneous confirmation of the same email to the profile already created', async () => {
    mockSend.mockResolvedValueOnce({ Item: { pk: 'SYSTEM', sk: 'FIRST_USER' } }).mockRejectedValueOnce(
      new TransactionCanceledException({
        message: 'Email lookup already exists',
        $metadata: {},
        CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
      }),
    );
    mockSend.mockResolvedValueOnce({ Item: { userId: baseItem.id } }).mockResolvedValueOnce({ Item: baseItem });
    await expect(
      createUser(TABLE, { email: baseItem.email, username: 'a', firstName: 'A', lastName: 'B' }),
    ).resolves.toEqual(baseItem);
  });

  it('rethrows non-conditional errors unchanged', async () => {
    mockSend.mockRejectedValueOnce(new Error('network error'));
    await expect(createUser(TABLE, { email: 'a@b.com', username: 'a', firstName: 'A', lastName: 'B' })).rejects.toThrow(
      'network error',
    );
  });
});

// ── getUserByEmail ────────────────────────────────────────────────────────────

describe('getUserByEmail', () => {
  beforeEach(() => {
    mockSend.mockReset();
    mockSend.mockResolvedValue({});
  });

  it('returns a User when the item is found', async () => {
    mockSend.mockResolvedValueOnce({ Item: { userId: baseItem.id } }).mockResolvedValueOnce({ Item: baseItem });
    const result = await getUserByEmail(TABLE, 'user@test.com');
    expect(result?.id).toBe('u1');
    expect(result?.email).toBe('user@test.com');
  });

  it('returns null when no item is found', async () => {
    mockSend.mockResolvedValueOnce({}).mockResolvedValueOnce({ Items: [] });
    const result = await getUserByEmail(TABLE, 'missing@test.com');
    expect(result).toBeNull();
  });

  it('queries GSI1 with a lowercased EMAIL# key', async () => {
    mockSend.mockResolvedValueOnce({}).mockResolvedValueOnce({ Items: [] });
    await getUserByEmail(TABLE, 'Upper@Example.COM');
    const lookup = mockSend.mock.calls[0][0] as GetCommand;
    expect(lookup.input).toMatchObject({ Key: { pk: 'EMAIL#upper@example.com', sk: '#LOOKUP' }, ConsistentRead: true });
    const cmd = mockSend.mock.calls[1][0] as { input: Record<string, unknown> };
    expect(cmd.input.IndexName).toBe('gsi1');
    const values = cmd.input.ExpressionAttributeValues as Record<string, string>;
    expect(Object.values(values)).toContain('EMAIL#upper@example.com');
  });

  it('reads the current profile when the legacy email index is stale', async () => {
    mockSend.mockResolvedValueOnce({}).mockResolvedValueOnce({ Items: [baseItem] });
    mockSend.mockResolvedValueOnce({ Item: { ...baseItem, isAdmin: true, isPlayer: false } });
    const result = await getUserByEmail(TABLE, 'user@test.com');
    expect(result?.isAdmin).toBe(true);
    expect(result?.isPlayer).toBe(false);
  });
});

describe('setAdmin', () => {
  beforeEach(() => {
    mockSend.mockReset();
  });

  it('grants only the ordinary admin role', async () => {
    mockSend.mockResolvedValueOnce({ Attributes: { ...baseItem, isAdmin: true } });
    const result = await setAdmin(TABLE, baseItem.id, true);
    expect(result).toMatchObject({ status: 'updated', user: { isAdmin: true, isSystemAdmin: false } });
    const cmd = mockSend.mock.calls[0][0] as UpdateCommand;
    expect(cmd.input).toMatchObject({
      TableName: TABLE,
      Key: { pk: `USER#${baseItem.id}`, sk: '#META' },
      ConditionExpression: 'attribute_exists(pk)',
      UpdateExpression: 'SET isAdmin = :admin, updatedAt = :now',
      ExpressionAttributeValues: { ':admin': true },
    });
  });

  it('revokes ordinary admin access only when the stored account is not a system admin', async () => {
    mockSend.mockResolvedValueOnce({ Attributes: baseItem });
    const result = await setAdmin(TABLE, baseItem.id, false);
    expect(result).toMatchObject({ status: 'updated', user: { isAdmin: false, isSystemAdmin: false } });
    const cmd = mockSend.mock.calls[0][0] as UpdateCommand;
    expect(cmd.input).toMatchObject({
      ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(isSystemAdmin) OR isSystemAdmin = :admin)',
      UpdateExpression: 'SET isAdmin = :admin, updatedAt = :now',
      ExpressionAttributeValues: { ':admin': false },
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
    });
  });

  it('reports a system admin blocked by the conditional write', async () => {
    mockSend.mockRejectedValueOnce(
      new ConditionalCheckFailedException({
        message: 'System admin is protected',
        $metadata: {},
        Item: { isAdmin: { BOOL: true }, isSystemAdmin: { BOOL: true } },
      }),
    );
    await expect(setAdmin(TABLE, baseItem.id, false)).resolves.toEqual({ status: 'protected' });
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('does not create an account when the target is missing (isAdmin=%s)', async (isAdmin) => {
    mockSend.mockRejectedValueOnce(
      new ConditionalCheckFailedException({ message: 'User does not exist', $metadata: {} }),
    );
    await expect(setAdmin(TABLE, 'missing', isAdmin)).resolves.toEqual({ status: 'not-found' });
  });
});

describe('setPlayerActive', () => {
  beforeEach(() => {
    mockSend.mockReset();
  });

  it('updates participation without changing admin permissions', async () => {
    const systemAdmin = { ...baseItem, isAdmin: true, isSystemAdmin: true, isActive: false };
    mockSend.mockResolvedValueOnce({ Attributes: systemAdmin });
    await expect(setPlayerActive(TABLE, baseItem.id, false)).resolves.toEqual({ status: 'updated', user: systemAdmin });
    expect((mockSend.mock.calls[0][0] as UpdateCommand).input).toMatchObject({
      TableName: TABLE,
      Key: { pk: `USER#${baseItem.id}`, sk: '#META' },
      ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(isPlayer) OR isPlayer = :player)',
      UpdateExpression: 'SET isActive = :active, updatedAt = :now',
      ExpressionAttributeValues: { ':player': true, ':active': false },
    });
  });
});

// ── getUserById ───────────────────────────────────────────────────────────────

describe('getUserById', () => {
  beforeEach(() => {
    mockSend.mockReset();
    mockSend.mockResolvedValue({});
  });

  it('returns a User when found', async () => {
    mockSend.mockResolvedValueOnce({ Item: baseItem });
    const result = await getUserById(TABLE, 'u1');
    expect(result?.id).toBe('u1');
  });

  it('returns null when the item is not found', async () => {
    mockSend.mockResolvedValueOnce({ Item: undefined });
    const result = await getUserById(TABLE, 'missing');
    expect(result).toBeNull();
  });

  it('queries with pk = USER#<id> and sk = #META', async () => {
    mockSend.mockResolvedValueOnce({ Item: undefined });
    await getUserById(TABLE, 'abc-123');
    const cmd = mockSend.mock.calls[0][0] as { input: Record<string, unknown> };
    const key = cmd.input.Key as Record<string, string>;
    expect(key.pk).toBe('USER#abc-123');
    expect(key.sk).toBe('#META');
  });
});

// ── getAllUsers ───────────────────────────────────────────────────────────────

describe('getAllUsers', () => {
  beforeEach(() => {
    mockSend.mockReset();
    mockSend.mockResolvedValue({});
  });

  it('returns all users in a single page', async () => {
    mockSend.mockResolvedValueOnce({ Items: [baseItem, { ...baseItem, id: 'u2' }], LastEvaluatedKey: undefined });
    const result = await getAllUsers(TABLE);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('u1');
  });

  it('returns an empty array when the table is empty', async () => {
    mockSend.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: undefined });
    const result = await getAllUsers(TABLE);
    expect(result).toEqual([]);
  });

  it('paginates through multiple scan pages', async () => {
    mockSend
      .mockResolvedValueOnce({ Items: [baseItem], LastEvaluatedKey: { pk: 'USER#u1', sk: '#META' } })
      .mockResolvedValueOnce({ Items: [{ ...baseItem, id: 'u2' }], LastEvaluatedKey: undefined });
    const result = await getAllUsers(TABLE);
    expect(result).toHaveLength(2);
    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('filters by sk = #META', async () => {
    mockSend.mockResolvedValueOnce({ Items: [], LastEvaluatedKey: undefined });
    await getAllUsers(TABLE);
    const cmd = mockSend.mock.calls[0][0] as { input: Record<string, unknown> };
    expect(cmd.input.FilterExpression).toContain('sk');
    const values = cmd.input.ExpressionAttributeValues as Record<string, string>;
    expect(Object.values(values)).toContain('#META');
  });

  it('passes ExclusiveStartKey on subsequent pages', async () => {
    const startKey = { pk: 'USER#u1', sk: '#META' };
    mockSend
      .mockResolvedValueOnce({ Items: [baseItem], LastEvaluatedKey: startKey })
      .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: undefined });
    await getAllUsers(TABLE);
    const secondCall = mockSend.mock.calls[1][0] as { input: Record<string, unknown> };
    expect(secondCall.input.ExclusiveStartKey).toEqual(startKey);
  });
});
