import { DeleteCommand, GetCommand, PutCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';

import { buildWeekPk, getDocClient, queryAll, queryByYear } from '../client';
import {
  WeekMetaRecordSchema,
  ScheduleGameRecordSchema,
  type GameInput,
  type MetaInput,
  type PlayoffGameInput,
  type PlayoffMetaInput,
  type RegularGameInput,
  type ScheduleGameRecord,
  type WeekMetaRecord,
} from '@/types/schedules';

export type { WeekMetaRecord, ScheduleGameRecord };

// ── Key builders ──────────────────────────────────────────────────────────────

export { buildWeekPk };

export function buildScheduleGameSk(gameId: string): string {
  return `GAME#${gameId}`;
}

// GSI1: used for querying all weeks in a given season (year + seasonType)
export function buildScheduleGsi1pk(year: string, seasonType: string): string {
  return `SEASON#${year}#TYPE#${seasonType}`;
}

export function buildScheduleGsi1sk(week: string): string {
  return `WEEK#${week}#META`;
}

// ── Item constructors ─────────────────────────────────────────────────────────

function isRegularSeasonType(seasonType: string): boolean {
  return seasonType !== '3';
}

export function buildMetaItem(year: string, seasonType: string, week: string, input: MetaInput): WeekMetaRecord {
  const pk = buildWeekPk(year, seasonType, week);
  const kind = seasonType === '3' ? 'playoff' : 'regular';
  const base: WeekMetaRecord = {
    pk,
    sk: 'META',
    gsi1pk: buildScheduleGsi1pk(year, seasonType),
    gsi1sk: buildScheduleGsi1sk(week),
    year,
    season_type: seasonType,
    week,
    kind,
    is_published: input.is_published,
    submission_opens_at: input.submission_opens_at ?? null,
    submission_closes_at: input.submission_closes_at ?? null,
    notes: input.notes ?? null,
  };

  if (kind === 'playoff') {
    const playoff = input as PlayoffMetaInput;
    base.round_name = playoff.round_name;
    base.allow_straight_bets = playoff.allow_straight_bets;
    base.allow_parlay = playoff.allow_parlay;
    base.parlay_leg_count = playoff.parlay_leg_count;
    if (playoff.playoff_excluded_player_ids) base.playoff_excluded_player_ids = playoff.playoff_excluded_player_ids;
  }

  return base;
}

export function buildGameItem(year: string, seasonType: string, week: string, input: GameInput): ScheduleGameRecord {
  const pk = buildWeekPk(year, seasonType, week);
  const base: ScheduleGameRecord = {
    pk,
    sk: buildScheduleGameSk(input.game_id),
    year,
    season_type: seasonType,
    week,
    game_id: input.game_id,
  };

  if (isRegularSeasonType(seasonType)) {
    const reg = input as RegularGameInput;
    base.include_in_rank = reg.include_in_rank;
    base.include_in_file = reg.include_in_file;
    base.description = reg.description ?? null;
    base.special_tag = reg.special_tag ?? null;
  } else {
    const playoff = input as PlayoffGameInput;
    base.is_wagerable = playoff.is_wagerable;
    if (playoff.home_spread !== undefined) base.home_spread = playoff.home_spread;
  }

  return base;
}

// ── Read operations ───────────────────────────────────────────────────────────

export async function getWeekMeta(
  tableName: string,
  year: string,
  seasonType: string,
  week: string,
  consistentRead = false,
): Promise<WeekMetaRecord | null> {
  const result = await getDocClient().send(
    new GetCommand({
      TableName: tableName,
      Key: { pk: buildWeekPk(year, seasonType, week), sk: 'META' },
      ...(consistentRead && { ConsistentRead: true }),
    }),
  );
  return result.Item ? WeekMetaRecordSchema.parse(result.Item) : null;
}

export async function getWeekSchedule(tableName: string, year: string, seasonType: string, week: string) {
  const items = await queryAll({
    TableName: tableName,
    ConsistentRead: true,
    KeyConditionExpression: '#pk = :pk',
    ExpressionAttributeNames: { '#pk': 'pk' },
    ExpressionAttributeValues: { ':pk': buildWeekPk(year, seasonType, week) },
  });
  const meta = items.find((item) => item.sk === 'META');
  if (!meta) return null;
  return {
    meta: WeekMetaRecordSchema.parse(meta),
    games: items.filter((item) => item.sk !== 'META').map((item) => ScheduleGameRecordSchema.parse(item)),
  };
}

export async function getWeekGames(
  tableName: string,
  year: string,
  seasonType: string,
  week: string,
  consistentRead = false,
): Promise<ScheduleGameRecord[]> {
  const pk = buildWeekPk(year, seasonType, week);
  const result = await getDocClient().send(
    new QueryCommand({
      TableName: tableName,
      ...(consistentRead && { ConsistentRead: true }),
      KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
      ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
      ExpressionAttributeValues: { ':pk': pk, ':prefix': 'GAME#' },
    }),
  );
  return (result.Items ?? []).map((item) => ScheduleGameRecordSchema.parse(item));
}

// Query all week META items for a season via GSI1 (efficient, index-backed).
export async function listSeasonWeekMetas(
  tableName: string,
  year: string,
  seasonType: string,
): Promise<WeekMetaRecord[]> {
  const gsi1pk = buildScheduleGsi1pk(year, seasonType);
  const items = await queryAll({
    TableName: tableName,
    IndexName: 'gsi1',
    KeyConditionExpression: 'gsi1pk = :pk',
    ExpressionAttributeValues: { ':pk': gsi1pk },
  });
  return items.map((item) => WeekMetaRecordSchema.parse(item));
}

export async function getSeasonScheduleGames(tableName: string, year: string, seasonType: string) {
  const items = await queryByYear(tableName, year, 'pk', seasonType);
  return items.filter((item) => item.sk !== 'META').map((item) => ScheduleGameRecordSchema.parse(item));
}

// The sparse season index contains week metadata only.
export async function listAllWeekMetas(tableName: string): Promise<WeekMetaRecord[]> {
  const items: WeekMetaRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;

  do {
    const result = await getDocClient().send(
      new ScanCommand({
        TableName: tableName,
        IndexName: 'gsi1',
        ExclusiveStartKey: lastKey,
      }),
    );
    items.push(...(result.Items ?? []).map((item) => WeekMetaRecordSchema.parse(item)));
    lastKey = result.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (lastKey);

  return items;
}

// ── Write operations ──────────────────────────────────────────────────────────

// Create a new week — fails with WEEK_EXISTS if the META item already exists.
export async function insertWeek(
  tableName: string,
  metaItem: WeekMetaRecord,
  gameItems: ScheduleGameRecord[],
): Promise<void> {
  try {
    await getDocClient().send(
      new PutCommand({
        TableName: tableName,
        Item: metaItem,
        ConditionExpression: 'attribute_not_exists(pk) AND attribute_not_exists(sk)',
      }),
    );
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      throw new Error('WEEK_EXISTS');
    }
    throw err;
  }

  for (const game of gameItems) {
    await getDocClient().send(new PutCommand({ TableName: tableName, Item: game }));
  }
}

// Replace META and full game set for a week.
// Games not present in newGameItems are deleted; new/updated games are upserted.
export async function updateWeek(
  tableName: string,
  metaItem: WeekMetaRecord,
  newGameItems: ScheduleGameRecord[],
): Promise<void> {
  await getDocClient().send(new PutCommand({ TableName: tableName, Item: metaItem }));

  const existingGames = await getWeekGames(tableName, metaItem.year, metaItem.season_type, metaItem.week);

  const newSkSet = new Set(newGameItems.map((g) => g.sk));
  const toDelete = existingGames.filter((g) => !newSkSet.has(g.sk));

  for (const game of toDelete) {
    await getDocClient().send(new DeleteCommand({ TableName: tableName, Key: { pk: metaItem.pk, sk: game.sk } }));
  }

  for (const game of newGameItems) {
    await getDocClient().send(new PutCommand({ TableName: tableName, Item: game }));
  }
}
