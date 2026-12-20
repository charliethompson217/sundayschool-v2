import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { verify, getUserByEmail, getSignupSettings, updateSignupSettings } = vi.hoisted(() => ({
  verify: vi.fn(),
  getUserByEmail: vi.fn(),
  getSignupSettings: vi.fn(),
  updateSignupSettings: vi.fn(),
}));

vi.mock('sst', () => ({
  Resource: {
    UsersTable: { name: 'test-users' },
    CognitoAuth: { userPoolId: 'test-pool', clientId: 'test-client' },
  },
}));
vi.mock('aws-jwt-verify', () => ({ CognitoJwtVerifier: { create: () => ({ verify }) } }));
vi.mock('../../db/users/users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../db/users/users')>()),
  getUserByEmail,
}));
vi.mock('../../db/users/signup', () => ({ getSignupSettings, updateSignupSettings }));

import { get, update } from './signup-settings';

const settings = { signupsEnabled: true, requireInviteCode: true, inviteCode: 'current-invite-code' };
const event = { headers: { authorization: 'Bearer valid-token' } } as unknown as APIGatewayProxyEventV2;

describe('admin signup settings', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    verify.mockResolvedValue({ email: 'admin@example.com', email_verified: true, sub: 'admin-subject' });
    getUserByEmail.mockResolvedValue({
      isAdmin: true,
      isActive: true,
      cognitoSub: 'admin-subject',
      email: 'admin@example.com',
    });
  });

  it('keeps the invite code private and restricts settings changes to admins', async () => {
    expect(await get({ ...event, headers: {} })).toMatchObject({ statusCode: 401 });
    getUserByEmail.mockResolvedValue({
      isAdmin: false,
      isActive: true,
      cognitoSub: 'admin-subject',
      email: 'admin@example.com',
    });
    expect(await get(event)).toMatchObject({ statusCode: 403 });
    expect(await update({ ...event, body: JSON.stringify(settings) })).toMatchObject({ statusCode: 403 });
    expect(getSignupSettings).not.toHaveBeenCalled();
    expect(updateSignupSettings).not.toHaveBeenCalled();
  });

  it('returns the code to an admin with caching disabled', async () => {
    getSignupSettings.mockResolvedValue(settings);
    const result = (await get(event)) as APIGatewayProxyStructuredResultV2;
    expect(result).toMatchObject({ statusCode: 200, headers: { 'Cache-Control': 'no-store' } });
    expect(JSON.parse(result.body ?? '')).toEqual(settings);
  });

  it('validates the settings and saves a rotated code', async () => {
    expect(await update({ ...event, body: JSON.stringify({ ...settings, inviteCode: null }) })).toMatchObject({
      statusCode: 422,
    });
    expect(updateSignupSettings).not.toHaveBeenCalled();

    const rotated = { ...settings, inviteCode: 'rotated-invite-code' };
    updateSignupSettings.mockResolvedValue(rotated);
    expect(await update({ ...event, body: JSON.stringify(rotated) })).toMatchObject({ statusCode: 200 });
    expect(updateSignupSettings).toHaveBeenCalledWith('test-users', rotated);
  });

  it('lets an admin open signups without configuring an invite code', async () => {
    const open = { ...settings, requireInviteCode: false, inviteCode: null };
    updateSignupSettings.mockResolvedValue(open);
    expect(await update({ ...event, body: JSON.stringify(open) })).toMatchObject({ statusCode: 200 });
    expect(updateSignupSettings).toHaveBeenCalledWith('test-users', open);
  });
});
