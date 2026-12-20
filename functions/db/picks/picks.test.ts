import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import type { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPlayoffPicksItem, buildRegularSeasonPicksItem, saveUserPicks } from './picks';

const mockSend = vi.hoisted(() => vi.fn());
vi.mock('../client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../client')>()),
  getSubmissionClient: () => ({ send: mockSend }),
}));

const regular = buildRegularSeasonPicksItem('player-1', '2025', '2', '1', { rankedPicks: [], filedPicks: [] });
const playoff = buildPlayoffPicksItem('player-1', '2025', '3', '1', { straightBets: [], parlayBet: null });

describe('saveUserPicks', () => {
  beforeEach(() => {
    mockSend.mockReset();
  });

  it.each([regular, playoff])('checks player status in the same transaction that writes $kind picks', async (item) => {
    mockSend.mockResolvedValueOnce({});
    await expect(saveUserPicks('picks', 'users', item)).resolves.toBe('saved');
    const { input } = mockSend.mock.calls[0][0] as TransactWriteCommand;
    expect(input.TransactItems).toMatchObject([
      {
        ConditionCheck: {
          TableName: 'users',
          Key: { pk: 'USER#player-1', sk: '#META' },
          ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(isActive) OR isActive = :active)',
          ExpressionAttributeValues: { ':active': true },
        },
      },
      { Put: { TableName: 'picks', Item: item } },
    ]);
    expect(input.TransactItems?.[1].Put?.ConditionExpression).toBe(
      item.kind === 'regular' ? 'attribute_not_exists(pk)' : undefined,
    );
  });

  it('preserves the regular-season submission version check during an update', async () => {
    mockSend.mockResolvedValueOnce({});
    await saveUserPicks('picks', 'users', regular, 'previous-version');
    const { input } = mockSend.mock.calls[0][0] as TransactWriteCommand;
    expect(input.TransactItems?.[1].Put).toMatchObject({
      ConditionExpression: 'submitted_at = :previous',
      ExpressionAttributeValues: { ':previous': 'previous-version' },
    });
  });

  it('rejects a pick write when the schedule changes before the transaction commits', async () => {
    mockSend.mockRejectedValueOnce(
      new TransactionCanceledException({
        $metadata: {},
        message: 'Schedule changed',
        CancellationReasons: [{ Code: 'None' }, { Code: 'None' }, { Code: 'ConditionalCheckFailed' }],
      }),
    );
    await expect(
      saveUserPicks('picks', 'users', regular, 'previous-version', {
        tableName: 'schedules',
        version: 'schedule-1',
      }),
    ).resolves.toBe('schedule-changed');
    const { input } = mockSend.mock.calls[0][0] as TransactWriteCommand;
    expect(input.TransactItems?.[2].ConditionCheck).toMatchObject({
      TableName: 'schedules',
      Key: { pk: regular.sk, sk: 'META' },
      ConditionExpression: 'is_published = :published AND schedule_config_version = :version',
      ExpressionAttributeValues: { ':published': true, ':version': 'schedule-1' },
    });
  });

  it.each([
    ['ConditionalCheckFailed', 'None', 'inactive'],
    ['None', 'ConditionalCheckFailed', 'conflict'],
    ['TransactionConflict', 'None', 'conflict'],
  ])('reports transaction cancellation reasons %s and %s as %s', async (account, picks, outcome) => {
    mockSend.mockRejectedValueOnce(
      new TransactionCanceledException({
        message: 'Write canceled',
        $metadata: {},
        CancellationReasons: [{ Code: account }, { Code: picks }],
      }),
    );
    await expect(saveUserPicks('picks', 'users', regular)).resolves.toBe(outcome);
  });
});
