import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { afterEach, expect, it, vi } from 'vitest';

const { approveSignup } = vi.hoisted(() => ({ approveSignup: vi.fn() }));
vi.mock('sst', () => ({ Resource: { UsersTable: { name: 'test-users' } } }));
vi.mock('../db/users/signup', () => ({ approveSignup }));

import { handler } from './cognito-pre-signup';

const event: PreSignUpTriggerEvent = {
  version: '1',
  region: 'us-east-2',
  userPoolId: 'test-pool',
  userName: 'test-user',
  callerContext: { awsSdkVersion: 'test-sdk', clientId: 'test-client' },
  triggerSource: 'PreSignUp_SignUp',
  request: { userAttributes: { email: 'new@example.com' }, validationData: { inviteCode: 'test-invite-code' } },
  response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
};

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it('reads the signup code from Cognito validation data and keeps email verification enabled', async () => {
  vi.stubEnv('SIGNUP_SETUP_CODE', 'stage-setup-code');
  expect(await handler(event)).toBe(event);
  expect(event.response.autoVerifyEmail).toBe(false);
  expect(approveSignup).toHaveBeenCalledWith(
    'test-users',
    'new@example.com',
    { inviteCode: 'test-invite-code' },
    'stage-setup-code',
  );
});

it('rejects the Cognito request when approval fails', async () => {
  approveSignup.mockRejectedValueOnce(new Error('Enter a valid invite code'));
  await expect(handler(event)).rejects.toThrow('Enter a valid invite code');
});

it('rejects signup methods that cannot use the app signup flow', async () => {
  await expect(handler({ ...event, triggerSource: 'PreSignUp_ExternalProvider' })).rejects.toThrow(
    'Unsupported signup method',
  );
  expect(approveSignup).not.toHaveBeenCalled();
});
