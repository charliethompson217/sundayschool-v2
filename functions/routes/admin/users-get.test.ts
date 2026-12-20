import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';

// ── Mocks (hoisted before imports) ───────────────────────────────────────────

const { mockUser, mockGetAllUsers, mockSetAdmin, mockSetPlayerActive, mockVerify } = vi.hoisted(() => ({
  mockUser: {
    id: 'admin-1',
    email: 'admin@test.com',
    username: 'admin',
    firstName: 'Admin',
    lastName: 'Test',
    phone: null,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    isAdmin: true,
    isSystemAdmin: false,
    isActive: true,
    isVerified: true,
    isPlayer: false,
  },
  mockGetAllUsers: vi.fn(),
  mockSetAdmin: vi.fn(),
  mockSetPlayerActive: vi.fn(),
  mockVerify: vi.fn(),
}));

vi.mock('sst', () => ({
  Resource: {
    UsersTable: { name: 'test-users' },
    CognitoAuth: { userPoolId: 'test-pool', clientId: 'test-client' },
  },
}));

vi.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: { create: () => ({ verify: mockVerify }) },
}));

vi.mock('../../db/users/users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../db/users/users')>()),
  getUserByEmail: async () => ({ ...mockUser, cognitoSub: 'admin-subject' }),
  getAllUsers: mockGetAllUsers,
  setAdmin: mockSetAdmin,
  setPlayerActive: mockSetPlayerActive,
}));

import { handler } from './users-get';
import { grant, remove } from './users-admin';
import { handler as changeActive } from './users-active';

function makeEvent(): APIGatewayProxyEventV2 {
  mockVerify.mockResolvedValue({ email: mockUser.email, email_verified: true, sub: 'admin-subject' });
  return {
    headers: { authorization: 'Bearer mock-token' },
    pathParameters: {},
    queryStringParameters: {},
    body: null,
    isBase64Encoded: false,
    requestContext: { http: { method: 'GET', path: '/admin/users' } },
  } as unknown as APIGatewayProxyEventV2;
}

async function invoke() {
  return await (handler as (e: APIGatewayProxyEventV2) => Promise<APIGatewayProxyStructuredResultV2>)(makeEvent());
}

describe('users-get handler', () => {
  afterEach(() => {
    mockUser.isAdmin = true;
    vi.clearAllMocks();
  });

  it('returns 403 for non-admin users', async () => {
    mockUser.isAdmin = false;
    const res = await invoke();
    expect(res.statusCode).toBe(403);
    expect(mockGetAllUsers).not.toHaveBeenCalled();
  });

  it('returns 200 with all users for an admin', async () => {
    const users = [
      { id: 'u1', email: 'a@b.com' },
      { id: 'u2', email: 'b@c.com' },
    ];
    mockGetAllUsers.mockResolvedValueOnce(users);
    const res = await invoke();
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body as string);
    expect(body.users).toHaveLength(2);
  });

  it('calls getAllUsers with the correct table name', async () => {
    mockGetAllUsers.mockResolvedValueOnce([]);
    await invoke();
    expect(mockGetAllUsers).toHaveBeenCalledWith('test-users');
  });

  it('returns an empty users array when the table is empty', async () => {
    mockGetAllUsers.mockResolvedValueOnce([]);
    const res = await invoke();
    const body = JSON.parse(res.body as string);
    expect(body.users).toEqual([]);
  });
});

describe('player active status handler', () => {
  async function updateStatus(body: object) {
    const event = { ...makeEvent(), pathParameters: { userId: 'player-1' }, body: JSON.stringify(body) };
    return (await changeActive(event)) as APIGatewayProxyStructuredResultV2;
  }

  afterEach(() => {
    mockUser.isAdmin = true;
    vi.clearAllMocks();
  });

  it.each([false, true])('lets an admin set isActive to %s', async (isActive) => {
    const player = { ...mockUser, id: 'player-1', isAdmin: false, isPlayer: true, isActive };
    mockSetPlayerActive.mockResolvedValueOnce({ status: 'updated', user: player });
    const result = await updateStatus({ isActive });
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '').user).toEqual(player);
    expect(mockSetPlayerActive).toHaveBeenCalledExactlyOnceWith('test-users', 'player-1', isActive);
  });

  it('denies a member access to the status endpoint', async () => {
    mockUser.isAdmin = false;
    expect((await updateStatus({ isActive: false })).statusCode).toBe(403);
    expect(mockSetPlayerActive).not.toHaveBeenCalled();
  });

  it('rejects invalid status values and attempts to change roles', async () => {
    expect((await updateStatus({ isActive: 'false' })).statusCode).toBe(422);
    expect((await updateStatus({ isActive: false, isAdmin: true })).statusCode).toBe(422);
    expect(mockSetPlayerActive).not.toHaveBeenCalled();
  });

  it('distinguishes missing accounts from accounts outside the player roster', async () => {
    mockSetPlayerActive.mockResolvedValueOnce({ status: 'not-found' }).mockResolvedValueOnce({ status: 'not-player' });
    expect((await updateStatus({ isActive: false })).statusCode).toBe(404);
    expect((await updateStatus({ isActive: false })).statusCode).toBe(409);
  });
});

describe('admin role handlers', () => {
  async function changeAdmin(handler: typeof grant, userId = 'u2', body?: object) {
    const event = { ...makeEvent(), pathParameters: { userId }, body: body && JSON.stringify(body) };
    return (await handler(event)) as APIGatewayProxyStructuredResultV2;
  }

  afterEach(() => {
    mockUser.isAdmin = true;
    mockUser.isSystemAdmin = false;
    vi.clearAllMocks();
  });

  it('lets an ordinary admin grant ordinary admin access', async () => {
    const target = { ...mockUser, id: 'u2' };
    mockSetAdmin.mockResolvedValueOnce({ status: 'updated', user: target });
    const response = await changeAdmin(grant);
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body ?? '')).toMatchObject({ user: { id: 'u2', isAdmin: true, isSystemAdmin: false } });
    expect(mockSetAdmin).toHaveBeenCalledExactlyOnceWith('test-users', 'u2', true);
  });

  it('lets an ordinary admin remove another ordinary admin', async () => {
    const target = { ...mockUser, id: 'u2', isAdmin: false };
    mockSetAdmin.mockResolvedValueOnce({ status: 'updated', user: target });
    const response = await changeAdmin(remove);
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body ?? '')).toMatchObject({ user: { id: 'u2', isAdmin: false, isSystemAdmin: false } });
    expect(mockSetAdmin).toHaveBeenCalledExactlyOnceWith('test-users', 'u2', false);
  });

  it('rejects both role changes from a member', async () => {
    mockUser.isAdmin = false;
    expect((await changeAdmin(grant)).statusCode).toBe(403);
    expect((await changeAdmin(remove)).statusCode).toBe(403);
    expect(mockSetAdmin).not.toHaveBeenCalled();
  });

  it('rejects supplied role fields on either endpoint', async () => {
    expect((await changeAdmin(grant, 'u2', { isSystemAdmin: true })).statusCode).toBe(422);
    expect((await changeAdmin(remove, 'u2', { isSystemAdmin: false })).statusCode).toBe(422);
    expect(mockSetAdmin).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown account', async () => {
    mockSetAdmin.mockResolvedValueOnce({ status: 'not-found' }).mockResolvedValueOnce({ status: 'not-found' });
    expect((await changeAdmin(grant)).statusCode).toBe(404);
    expect((await changeAdmin(remove)).statusCode).toBe(404);
  });

  it('blocks an ordinary admin from removing a system admin', async () => {
    mockSetAdmin.mockResolvedValueOnce({ status: 'protected' });
    const response = await changeAdmin(remove);
    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body ?? '')).toEqual({ error: 'System admins cannot be removed.' });
  });

  it('blocks a system admin from removing their own access', async () => {
    mockUser.isSystemAdmin = true;
    mockSetAdmin.mockResolvedValueOnce({ status: 'protected' });
    expect((await changeAdmin(remove, mockUser.id)).statusCode).toBe(403);
  });
});
