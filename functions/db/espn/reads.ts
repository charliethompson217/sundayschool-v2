import { QueryCommand } from '@aws-sdk/lib-dynamodb';

import { buildWeekPk, getDocClient, queryByYear } from '../client';
import { buildGameLookupGsiPk } from './writes';
import { EspnGameRecordSchema, type EspnGameRecord } from '@/types/espn';

export type { EspnGameRecord };

// ── Read operations ───────────────────────────────────────────────────────────

export async function getGameById(tableName: string, gameId: string): Promise<EspnGameRecord | null> {
  const gsi1pk = buildGameLookupGsiPk(gameId);
  const result = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      IndexName: 'gsi1',
      KeyConditionExpression: '#pk = :pk',
      ExpressionAttributeNames: { '#pk': 'gsi1pk' },
      ExpressionAttributeValues: { ':pk': gsi1pk },
      Limit: 1,
    }),
  );
  const item = result.Items?.[0];
  return item ? EspnGameRecordSchema.parse(item) : null;
}

export async function getGamesByWeek(
  tableName: string,
  year: string,
  seasonType: string,
  week: string,
  consistentRead = false,
): Promise<EspnGameRecord[]> {
  const pk = buildWeekPk(year, seasonType, week);
  const result = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      ...(consistentRead && { ConsistentRead: true }),
      KeyConditionExpression: '#pk = :pk',
      ExpressionAttributeNames: { '#pk': 'pk' },
      ExpressionAttributeValues: { ':pk': pk },
    }),
  );
  return (result.Items ?? []).map((item) => EspnGameRecordSchema.parse(item));
}

export async function getGamesBySeason(tableName: string, year: string, seasonType: string): Promise<EspnGameRecord[]> {
  const items = await queryByYear(tableName, year, 'pk', seasonType);
  return items.map((item) => EspnGameRecordSchema.parse(item)).sort((a, b) => a.sk.localeCompare(b.sk));
}

export async function getGamesByYear(tableName: string, year: string): Promise<EspnGameRecord[]> {
  const items = await queryByYear(tableName, year, 'pk');
  return items.map((item) => EspnGameRecordSchema.parse(item));
}
