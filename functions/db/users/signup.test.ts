import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, ScanCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSend = vi.hoisted(() => vi.fn());
vi.mock('../client', () => ({ getDocClient: () => ({ send: mockSend }) }));

import { approveSignup, createUser, getSignupSettings, getSignupStatus, updateSignupSettings } from './signup';

const table = 'users';
const profile = { email: 'Player@Example.com', username: 'player', firstName: 'Pool', lastName: 'Player' };
const signupKey = { pk: 'EMAIL#player@example.com', sk: '#SIGNUP' };
const settingsKey = { pk: 'SYSTEM', sk: 'FIRST_USER' };
const setupSecret = 'private-setup-code';
const inviteCode = 'current-invite-code';
const legacyInviteSettings = { signupsEnabled: true, inviteCode };
const inviteSettings = { ...legacyInviteSettings, requireInviteCode: true };
const openSettings = { signupsEnabled: true, requireInviteCode: false, inviteCode: null };
const existingUser = {
  ...profile,
  id: 'legacy',
  phone: null,
  createdAt: '2024-01-01T00:00:00Z',
  updatedAt: '2024-01-01T00:00:00Z',
};

beforeEach(() => mockSend.mockReset().mockResolvedValue({}));

function transactions() {
  return mockSend.mock.calls
    .map(([command]) => command)
    .filter((command): command is TransactWriteCommand => command instanceof TransactWriteCommand)
    .map((command) => command.input.TransactItems);
}

function conditionFailed() {
  return new TransactionCanceledException({
    message: 'Condition failed',
    $metadata: {},
    CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
  });
}

describe('signup status and approval', () => {
  it('shows setup on an empty table and accepts only the stage setup code there', async () => {
    expect(await getSignupStatus(table)).toBe('setup');
    await expect(approveSignup(table, profile.email, { inviteCode: setupSecret }, setupSecret)).rejects.toThrow(
      'Enter the setup code',
    );
    await expect(approveSignup(table, profile.email, { setupCode: 'disabled' }, 'disabled')).rejects.toThrow(
      'Enter the setup code',
    );
    await approveSignup(table, profile.email, { setupCode: setupSecret }, setupSecret);
    expect(transactions()).toMatchObject([
      [
        { ConditionCheck: { Key: settingsKey, ConditionExpression: 'attribute_not_exists(pk)' } },
        { Put: { Item: { ...signupKey, signupMode: 'setup' } } },
      ],
    ]);
  });

  it('keeps setup closed on a legacy table with profiles and no first-user marker', async () => {
    mockSend.mockImplementation((command) =>
      Promise.resolve(command instanceof ScanCommand ? { Items: [existingUser] } : {}),
    );
    expect(await getSignupStatus(table)).toBe('closed');
    await expect(approveSignup(table, profile.email, { setupCode: setupSecret }, setupSecret)).rejects.toThrow(
      'closed',
    );
    expect(transactions()).toHaveLength(0);
  });

  it('requires the current invite code and checks it atomically when approving the email', async () => {
    mockSend.mockResolvedValue({ Item: legacyInviteSettings });
    expect(await getSignupSettings(table)).toEqual(inviteSettings);
    expect(await getSignupStatus(table)).toBe('invite');
    for (const code of [undefined, 'previous-invite-code', inviteCode.toUpperCase()]) {
      await expect(approveSignup(table, profile.email, { inviteCode: code }, setupSecret)).rejects.toThrow(
        'Enter a valid invite code',
      );
    }

    await approveSignup(table, profile.email, { inviteCode }, setupSecret);
    expect(transactions()).toMatchObject([
      [
        {
          ConditionCheck: {
            Key: settingsKey,
            ConditionExpression:
              'signupsEnabled = :enabled AND (attribute_not_exists(requireInviteCode) OR requireInviteCode = :required) AND inviteCode = :code',
            ExpressionAttributeValues: { ':enabled': true, ':required': true, ':code': inviteCode },
          },
        },
        { Put: { Item: { ...signupKey, signupMode: 'invite' } } },
      ],
    ]);
  });

  it('approves a signup without a code only while the open policy is in effect', async () => {
    mockSend.mockResolvedValue({ Item: openSettings });
    expect(await getSignupStatus(table)).toBe('open');
    await approveSignup(table, profile.email, {}, setupSecret);
    expect(transactions()).toMatchObject([
      [
        {
          ConditionCheck: {
            Key: settingsKey,
            ConditionExpression: 'signupsEnabled = :enabled AND requireInviteCode = :required',
            ExpressionAttributeValues: { ':enabled': true, ':required': false },
          },
        },
        { Put: { Item: { ...signupKey, signupMode: 'open' } } },
      ],
    ]);
  });

  it('rejects an approval when settings change before the write', async () => {
    mockSend.mockResolvedValueOnce({ Item: inviteSettings }).mockRejectedValueOnce(conditionFailed());
    await expect(approveSignup(table, profile.email, { inviteCode }, setupSecret)).rejects.toThrow(
      'Signup settings changed',
    );
  });

  it('rejects valid codes while disabled and retains the configured code on update', async () => {
    const disabled = { ...openSettings, signupsEnabled: false, inviteCode };
    await updateSignupSettings(table, disabled);
    const [update] = mockSend.mock.calls[0] as [UpdateCommand];
    expect(update.input).toMatchObject({
      Key: settingsKey,
      ExpressionAttributeValues: { ':enabled': false, ':required': false, ':code': inviteCode },
    });
    mockSend.mockResolvedValue({ Item: disabled });
    expect(await getSignupStatus(table)).toBe('closed');
    await expect(approveSignup(table, profile.email, { inviteCode }, setupSecret)).rejects.toThrow('closed');
    expect(transactions()).toHaveLength(0);
  });
});

describe('confirmed profile creation', () => {
  it('requires an approval even on a fresh stage', async () => {
    await expect(createUser(table, profile, 'test-subject')).rejects.toThrow('no approved signup');
    expect(transactions()).toHaveLength(0);
  });

  it('atomically grants the verified first user both admin roles and consumes the approval', async () => {
    mockSend.mockResolvedValueOnce({ Item: { signupMode: 'setup' } });
    const user = await createUser(table, profile, 'test-subject');
    expect(user).toMatchObject({
      email: 'player@example.com',
      username: 'player',
      firstName: 'Pool',
      lastName: 'Player',
      isAdmin: true,
      isSystemAdmin: true,
      isActive: true,
      isPlayer: true,
      isVerified: true,
      phone: null,
    });
    const [read] = mockSend.mock.calls[0] as [GetCommand];
    expect(read.input).toMatchObject({ Key: signupKey, ConsistentRead: true });
    expect(transactions()).toMatchObject([
      [
        { Put: { Item: { pk: `USER#${user.id}`, sk: '#META', isSystemAdmin: true, cognitoSub: 'test-subject' } } },
        { Put: { Item: { pk: signupKey.pk, sk: '#LOOKUP', userId: user.id } } },
        { Delete: { Key: signupKey, ConditionExpression: 'signupMode = :mode' } },
        { Put: { Item: settingsKey, ConditionExpression: 'attribute_not_exists(pk)' } },
      ],
    ]);
  });

  it('rejects a concurrent setup that lost the first-user transaction', async () => {
    mockSend
      .mockResolvedValueOnce({ Item: { signupMode: 'setup' } })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(conditionFailed())
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Item: { signupMode: 'setup' } })
      .mockResolvedValueOnce({ Item: settingsKey });
    await expect(createUser(table, profile, 'test-subject')).rejects.toThrow('Initial setup is already complete');
    expect(transactions()).toHaveLength(1);
  });

  it('creates invited accounts as members while signup stays enabled', async () => {
    mockSend.mockResolvedValueOnce({ Item: { signupMode: 'invite' } }).mockResolvedValueOnce({ Item: inviteSettings });
    const user = await createUser(table, { ...profile, phone: '555-1234' }, 'test-subject');
    expect(user).toMatchObject({ isAdmin: false, isSystemAdmin: false, phone: '555-1234' });
    expect(transactions()[0]?.[3]).toMatchObject({
      ConditionCheck: { Key: settingsKey, ConditionExpression: 'signupsEnabled = :enabled' },
    });
  });

  it.each([openSettings, inviteSettings])(
    'creates approved open signups as members while registration is enabled',
    async (settings) => {
      mockSend.mockResolvedValueOnce({ Item: { signupMode: 'open' } }).mockResolvedValueOnce({ Item: settings });
      const user = await createUser(table, profile, 'test-subject');
      expect(user).toMatchObject({ isAdmin: false, isSystemAdmin: false });
      expect(transactions()[0]?.[3]).toMatchObject({
        ConditionCheck: { Key: settingsKey, ConditionExpression: 'signupsEnabled = :enabled' },
      });
    },
  );

  it.each(['open', 'invite'])('keeps a pending %s signup on hold while registration is closed', async (signupMode) => {
    mockSend.mockResolvedValueOnce({ Item: { signupMode } }).mockResolvedValueOnce({ Item: settingsKey });
    await expect(createUser(table, profile, 'test-subject')).rejects.toThrow('closed');
    expect(transactions()).toHaveLength(0);
  });

  it('returns the profile when another confirmation consumed its approval first', async () => {
    mockSend
      .mockResolvedValueOnce({ Item: { signupMode: 'invite' } })
      .mockResolvedValueOnce({ Item: inviteSettings })
      .mockRejectedValueOnce(conditionFailed())
      .mockResolvedValueOnce({ Item: { userId: existingUser.id } })
      .mockResolvedValueOnce({ Item: existingUser });
    await expect(createUser(table, profile, 'test-subject')).resolves.toMatchObject({ id: existingUser.id });
  });
});
