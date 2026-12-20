import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, type QueryCommandInput } from '@aws-sdk/lib-dynamodb';

// ── Client singleton (reused across Lambda invocations) ──────────────────────

let _docClient: DynamoDBDocumentClient | undefined;
let _submissionClient: DynamoDBDocumentClient | undefined;

export function getDocClient(): DynamoDBDocumentClient {
  if (!_docClient) {
    _docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: { removeUndefinedValues: true },
    });
  }
  return _docClient;
}

// Submission retries must return to the handler so it can recheck the deadline.
export function getSubmissionClient(): DynamoDBDocumentClient {
  return (_submissionClient ??= DynamoDBDocumentClient.from(new DynamoDBClient({ maxAttempts: 1 }), {
    marshallOptions: { removeUndefinedValues: true },
  }));
}

// ── Shared key builders ───────────────────────────────────────────────────────
//
// buildWeekPk is the primary key format used across both the EspnGames table
// and the SchedulesTable — both partition their data by season/type/week.

export function buildWeekPk(year: string, seasonType: string, week: string): string {
  return `${buildSeasonPrefix(year, seasonType)}${week}`;
}

export function buildSeasonPrefix(year: string, seasonType: string): string {
  return `SEASON#${year}#TYPE#${seasonType}#WEEK#`;
}

export function queryByYear(tableName: string, year: string, sortKey: 'pk' | 'sk', seasonType?: string) {
  const input: QueryCommandInput = {
    TableName: tableName,
    IndexName: 'byYear',
    KeyConditionExpression: seasonType ? '#year = :year AND begins_with(#period, :prefix)' : '#year = :year',
    ExpressionAttributeNames: { '#year': 'year', ...(seasonType && { '#period': sortKey }) },
    ExpressionAttributeValues: { ':year': year, ...(seasonType && { ':prefix': buildSeasonPrefix(year, seasonType) }) },
  };
  return queryAll(input);
}

export async function queryAll(input: QueryCommandInput) {
  const items: Record<string, unknown>[] = [];
  let lastKey: QueryCommandInput['ExclusiveStartKey'];
  do {
    const result = await getDocClient().send(new QueryCommand({ ...input, ExclusiveStartKey: lastKey }));
    items.push(...(result.Items ?? []));
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

export function groupByWeek<T extends { week: string }>(items: readonly T[]): Map<string, T[]> {
  const weeks = new Map<string, T[]>();
  for (const item of items) {
    const list = weeks.get(item.week);
    if (list) list.push(item);
    else weeks.set(item.week, [item]);
  }
  return weeks;
}
