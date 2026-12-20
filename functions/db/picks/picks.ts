import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

import { buildSeasonPrefix, buildWeekPk, getDocClient, getSubmissionClient, queryAll, queryByYear } from '../client';
import { buildUserKey } from '../users/users';
import {
  PicksRecordSchema,
  type PickKind,
  type PicksRecord,
  type RegularSeasonPicksRecord,
  type PlayoffPicksRecord,
  type RegularSeasonPicksSubmission,
  type PlayOffsPicksSubmission,
} from '@/types/submissions';

export type { PickKind, PicksRecord, RegularSeasonPicksRecord, PlayoffPicksRecord };

// ── Key builders ──────────────────────────────────────────────────────────────

export { buildWeekPk };

// PK: USER#<userId>  (all weeks for a user in one partition)
export function buildPicksPk(userId: string): string {
  return `USER#${userId}`;
}

// SK: SEASON#<year>#TYPE#<seasonType>#WEEK#<week>  (one item per user per week)
export function buildPicksSk(year: string, seasonType: string, week: string): string {
  return buildWeekPk(year, seasonType, week);
}

// GSI1 PK: SEASON#<year>#TYPE#<seasonType>#WEEK#<week>  (fan-out to all users for a week)
export function buildPicksGsi1pk(year: string, seasonType: string, week: string): string {
  return buildWeekPk(year, seasonType, week);
}

// GSI1 SK: USER#<userId>
export function buildPicksGsi1sk(userId: string): string {
  return `USER#${userId}`;
}

// ── Item constructors ─────────────────────────────────────────────────────────

export function buildRegularSeasonPicksItem(
  userId: string,
  year: string,
  seasonType: string,
  week: string,
  picks: RegularSeasonPicksSubmission,
): RegularSeasonPicksRecord {
  return {
    pk: buildPicksPk(userId),
    sk: buildPicksSk(year, seasonType, week),
    gsi1pk: buildPicksGsi1pk(year, seasonType, week),
    gsi1sk: buildPicksGsi1sk(userId),
    userId,
    year,
    season_type: seasonType,
    week,
    kind: 'regular',
    picks,
    submitted_at: new Date().toISOString(),
  };
}

export function buildPlayoffPicksItem(
  userId: string,
  year: string,
  seasonType: string,
  week: string,
  picks: PlayOffsPicksSubmission,
): PlayoffPicksRecord {
  return {
    pk: buildPicksPk(userId),
    sk: buildPicksSk(year, seasonType, week),
    gsi1pk: buildPicksGsi1pk(year, seasonType, week),
    gsi1sk: buildPicksGsi1sk(userId),
    userId,
    year,
    season_type: seasonType,
    week,
    kind: 'playoff',
    picks,
    submitted_at: new Date().toISOString(),
  };
}

// ── Read operations ───────────────────────────────────────────────────────────

/** Get a single user's picks for one week. */
export async function getUserWeekPicks(
  tableName: string,
  userId: string,
  year: string,
  seasonType: string,
  week: string,
  consistentRead = false,
): Promise<PicksRecord | null> {
  const result = await getDocClient().send(
    new GetCommand({
      TableName: tableName,
      ConsistentRead: consistentRead,
      Key: {
        pk: buildPicksPk(userId),
        sk: buildPicksSk(year, seasonType, week),
      },
    }),
  );
  return result.Item ? PicksRecordSchema.parse(result.Item) : null;
}

/** Get all of a user's picks for a given year across all weeks and season types. */
export async function getUserYearPicks(tableName: string, userId: string, year: string): Promise<PicksRecord[]> {
  const result = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
      ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
      ExpressionAttributeValues: {
        ':pk': buildPicksPk(userId),
        ':prefix': `SEASON#${year}`,
      },
    }),
  );
  return (result.Items ?? []).map((item) => PicksRecordSchema.parse(item));
}

/** Get all of a user's picks for a specific season (year + seasonType) in one query. */
export async function getUserSeasonPicks(
  tableName: string,
  userId: string,
  year: string,
  seasonType: string,
  consistentRead = false,
): Promise<PicksRecord[]> {
  const result = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      ...(consistentRead && { ConsistentRead: true }),
      KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
      ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
      ExpressionAttributeValues: {
        ':pk': buildPicksPk(userId),
        ':prefix': buildSeasonPrefix(year, seasonType),
      },
    }),
  );
  return (result.Items ?? []).map((item) => PicksRecordSchema.parse(item));
}

/** Get all users' picks for a specific week via GSI1. */
export async function getAllUsersWeekPicks(
  tableName: string,
  year: string,
  seasonType: string,
  week: string,
): Promise<PicksRecord[]> {
  const items = await queryAll({
    TableName: tableName,
    IndexName: 'gsi1',
    KeyConditionExpression: 'gsi1pk = :gsi1pk',
    ExpressionAttributeValues: { ':gsi1pk': buildPicksGsi1pk(year, seasonType, week) },
  });
  return items.map((item) => PicksRecordSchema.parse(item));
}

export async function getAllUsersSeasonPicks(tableName: string, year: string, seasonType: string) {
  const items = await queryByYear(tableName, year, 'sk', seasonType);
  return items.map((item) => PicksRecordSchema.parse(item));
}

// ── Write operations ──────────────────────────────────────────────────────────

/** Check eligibility at commit time and preserve concurrent regular-season File edits. */
export async function saveUserPicks(
  tableName: string,
  usersTable: string,
  item: PicksRecord,
  previousSubmittedAt?: string,
  schedule?: { tableName: string; version?: string },
): Promise<'saved' | 'inactive' | 'conflict' | 'schedule-changed'> {
  const put = { TableName: tableName, Item: item };
  const versionCheck =
    previousSubmittedAt === undefined
      ? { ConditionExpression: 'attribute_not_exists(pk)' }
      : {
          ConditionExpression: 'submitted_at = :previous',
          ExpressionAttributeValues: { ':previous': previousSubmittedAt },
        };
  try {
    await getSubmissionClient().send(
      new TransactWriteCommand({
        TransactItems: [
          {
            ConditionCheck: {
              TableName: usersTable,
              Key: buildUserKey(item.userId),
              ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(isActive) OR isActive = :active)',
              ExpressionAttributeValues: { ':active': true },
            },
          },
          { Put: item.kind === 'regular' ? { ...put, ...versionCheck } : put },
          ...(schedule
            ? [
                {
                  ConditionCheck: {
                    TableName: schedule.tableName,
                    Key: { pk: item.sk, sk: 'META' },
                    ConditionExpression:
                      schedule.version === undefined
                        ? 'is_published = :published AND attribute_not_exists(schedule_config_version)'
                        : 'is_published = :published AND schedule_config_version = :version',
                    ExpressionAttributeValues: {
                      ':published': true,
                      ...(schedule.version !== undefined && { ':version': schedule.version }),
                    },
                  },
                },
              ]
            : []),
        ],
      }),
    );
    return 'saved';
  } catch (error) {
    if (error instanceof TransactionCanceledException) {
      const [account, picks, settings] = error.CancellationReasons ?? [];
      if (account?.Code === 'ConditionalCheckFailed') return 'inactive';
      if (settings?.Code === 'ConditionalCheckFailed') return 'schedule-changed';
      if (
        picks?.Code === 'ConditionalCheckFailed' ||
        error.CancellationReasons?.some(({ Code }) => Code === 'TransactionConflict')
      ) {
        return 'conflict';
      }
    }
    throw error;
  }
}
