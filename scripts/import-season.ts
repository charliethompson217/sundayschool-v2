import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';

import { getDocClient } from '../functions/db/client';
import { getGamesByYear } from '../functions/db/espn/reads';
import {
  buildPlayoffPicksItem,
  buildRegularSeasonPicksItem,
  getAllUsersSeasonPicks,
  getAllUsersWeekPicks,
  getUserWeekPicks,
} from '../functions/db/picks/picks';
import { buildGameItem, buildMetaItem, getWeekGames, getWeekMeta } from '../functions/db/schedules/schedules';
import { configurePlayoffWeek, savePlayoffWeek } from '../functions/db/schedules/playoffs';
import { deriveIncludeInFile, deriveIncludeInRank, deriveSpecialTag } from '../functions/db/schedules/upsert-from-espn';
import { getAllUsers } from '../functions/db/users/users';
import type { EspnGameRecord } from '../types/espn';
import { getPlayoffRoundNumber } from '../types/playoff-schedule';
import type { ScheduleGameRecord, WeekMetaRecord } from '../types/schedules';
import { PicksRecordSchema, type GamePick, type PicksRecord } from '../types/submissions';
import type { User } from '../types/users';
import { WorkbookDataSchema, type WorkbookData } from './workbook-data';

type TableComponent = 'EspnGames' | 'SchedulesTable' | 'PicksTable' | 'UsersTable';

function getTables(stage: string) {
  const result = execFileSync(
    'aws',
    [
      'resourcegroupstaggingapi',
      'get-resources',
      '--tag-filters',
      'Key=sst:app,Values=sundayschool-v2',
      `Key=sst:stage,Values=${stage}`,
      '--resource-type-filters',
      'dynamodb:table',
      '--query',
      'ResourceTagMappingList[].ResourceARN',
      '--output',
      'json',
    ],
    { encoding: 'utf8' },
  );
  const tables = z
    .array(z.string())
    .parse(JSON.parse(result))
    .map((arn) => arn.split('/').at(-1) ?? '');
  function find(component: TableComponent) {
    const candidates = tables.filter((table) => table.includes(`-${component}Table-`));
    if (candidates.length !== 1) throw new Error(`Expected one ${component} table tagged for stage ${stage}`);
    return candidates[0];
  }
  return {
    espn: find('EspnGames'),
    schedules: find('SchedulesTable'),
    picks: find('PicksTable'),
    users: find('UsersTable'),
  };
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

function selectUser(users: readonly User[], player: { username: string; name: string }) {
  const key = normalize(player.username);
  const matches = users.filter(
    (user) =>
      normalize(user.username) === key && normalize(`${user.firstName} ${user.lastName}`) === normalize(player.name),
  );
  if (matches.length > 1) throw new Error(`Multiple accounts match the archive player ${player.username}`);
  return matches[0]?.id ?? `archive-${createHash('sha256').update(key).digest('hex').slice(0, 24)}`;
}

function matchGames(
  workbook: readonly { gameId: string; matchup: readonly [string, string] }[],
  espn: readonly EspnGameRecord[],
  context: string,
) {
  const ids = new Map<string, string>();
  for (const {
    gameId,
    matchup: [away, home],
  } of workbook) {
    const matches = espn.filter(
      (game) => (game.away === away && game.home === home) || (game.home === away && game.away === home),
    );
    if (matches.length !== 1)
      throw new Error(`${context}: expected one ESPN matchup for ${gameId}; found ${matches.length}`);
    if (ids.has(gameId)) throw new Error(`${context}: duplicate workbook matchup ${gameId}`);
    ids.set(gameId, matches[0].game_id);
  }
  if (new Set(ids.values()).size !== ids.size)
    throw new Error(`${context}: multiple workbook slots matched one ESPN game`);
  return ids;
}

interface WeekPlan {
  meta: WeekMetaRecord;
  games: ScheduleGameRecord[];
  publish: boolean;
  playoff?: { meta: WeekMetaRecord; games: ScheduleGameRecord[] };
}

function planSeason(
  archive: WorkbookData,
  espn: readonly EspnGameRecord[],
  users: readonly User[],
  existingPicks: readonly PicksRecord[],
  now: number,
) {
  const { year } = archive;
  const playerIds = new Map<string, string>();
  for (const { userId, archived_username } of existingPicks) {
    if (!archived_username) continue;
    const key = normalize(archived_username);
    const existing = playerIds.get(key);
    if (existing && existing !== userId) throw new Error(`${year}: multiple imported IDs for ${archived_username}`);
    playerIds.set(key, userId);
  }
  function playerId(player: { username: string; name: string }) {
    const key = normalize(player.username);
    const id = playerIds.get(key) ?? selectUser(users, player);
    playerIds.set(key, id);
    return id;
  }
  function awards(entries: WorkbookData['seasonAwards']) {
    return entries?.map((entry) => ({ playerId: playerId(entry), amount: entry.amount }));
  }
  const byWeek = new Map<string, EspnGameRecord[]>();
  for (const game of espn) {
    if (!['2', '3'].includes(game.season_type)) continue;
    const key = `${game.season_type}/${game.week}`;
    const group = byWeek.get(key) ?? [];
    group.push(game);
    byWeek.set(key, group);
  }
  const weeks: WeekPlan[] = [];
  const picks: PicksRecord[] = [];
  // A workbook can contain an empty template for a round whose matchups are still TBD.
  for (const week of archive.weeks) {
    if (week.players.length && !byWeek.has(`2/${week.week}`)) {
      throw new Error(`${year}/2/${week.week}: import or refresh the ESPN season first`);
    }
  }
  const playoffFeeds = [...byWeek]
    .filter(([key]) => key.startsWith('3/'))
    .map(([key, [game]]) => ({
      key,
      round: getPlayoffRoundNumber({ week: game.week, round_name: game.week_text }),
    }));
  for (const round of archive.playoffRounds) {
    if (playoffFeeds.filter((feed) => feed.round === round.round).length !== 1) {
      throw new Error(`${year}/playoff round ${round.round}: import or refresh the ESPN season first`);
    }
  }
  const roster = archive.playoffRounds.find(({ round }) => round === 1)?.roster;
  const eligible = new Set(roster?.map(playerId));
  const excluded = roster
    ? [...new Set(archive.weeks.flatMap((week) => week.players.map(playerId).filter((id) => !eligible.has(id))))]
    : undefined;

  for (const [key, feed] of byWeek) {
    const [seasonType, week] = key.split('/');
    const regular = seasonType === '2';
    const source = regular ? archive.weeks.find((row) => row.week === week) : undefined;
    const roundNumber = playoffFeeds.find((row) => row.key === key)?.round;
    const playoff = regular ? undefined : archive.playoffRounds.find((row) => row.round === roundNumber);
    const context = `${year}/${key}`;
    const populated = Boolean(source?.players.length || playoff?.roster.length);
    const map = matchGames(populated ? (source?.games ?? playoff?.games ?? []) : [], feed, context);
    const archivedLineup = new Map(
      source?.games.flatMap((game) => {
        const gameId = map.get(game.gameId);
        return gameId ? [[gameId, game] as const] : [];
      }),
    );
    const sorted = [...feed].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
    const archivedSpreads = new Map(
      playoff?.games.map((game) => {
        const id = map.get(game.gameId);
        const match = feed.find(({ game_id }) => game_id === id);
        return [id, match?.home === game.matchup[1] ? game.homeSpread : -game.homeSpread] as const;
      }),
    );
    const games = sorted.map((game) => {
      const defaults = { start_time: game.start_time, venue_country: game.venue_country ?? null };
      const configured = archivedLineup.get(game.game_id);
      const tags = populated
        ? {
            include_in_rank: configured?.gameType === 'rank',
            include_in_file: configured?.gameType === 'file',
            special_tag: configured?.holiday ?? null,
          }
        : {
            include_in_rank: deriveIncludeInRank(defaults),
            include_in_file: deriveIncludeInFile(defaults),
            special_tag: deriveSpecialTag(defaults),
          };
      return buildGameItem(
        year,
        seasonType,
        week,
        regular
          ? {
              game_id: game.game_id,
              ...tags,
            }
          : {
              game_id: game.game_id,
              is_wagerable: playoff ? archivedSpreads.has(game.game_id) : game.week_text !== 'Pro Bowl',
              home_spread: archivedSpreads.get(game.game_id),
            },
      );
    });
    const starts =
      sorted.find(
        (_, index) => games[index].include_in_rank || games[index].include_in_file || games[index].is_wagerable,
      ) ?? sorted[0];
    const closeTime = Date.parse(starts.start_time);
    if (!Number.isFinite(closeTime)) throw new Error(`${context}: invalid kickoff`);
    if (populated && closeTime > now)
      throw new Error(`${context}: workbook includes submissions for a week that has not started`);
    const settings = {
      is_published: false,
      submission_opens_at: null,
      submission_closes_at: new Date(closeTime).toISOString(),
    };
    const meta = buildMetaItem(
      year,
      seasonType,
      week,
      regular
        ? settings
        : {
            ...settings,
            round_name: starts.week_text || `Round ${week}`,
            allow_straight_bets: starts.week_text !== 'Pro Bowl',
            allow_parlay: week === '1' || week === '2',
            parlay_leg_count: 4,
            ...(roundNumber === 1 && { playoff_excluded_player_ids: excluded }),
          },
    );
    if (playoff) {
      const configured = configurePlayoffWeek({ ...meta, is_published: true }, games, feed);
      if (!configured.ok) throw new Error(`${context}: ${configured.error}`);
      weeks.push({ meta, games, publish: true, playoff: configured });
    } else {
      if (source?.players.length) {
        const participants = [
          ...new Map(
            source.roster.map((player) => {
              const id = playerId(player);
              return [id, { playerId: id, username: player.username }] as const;
            }),
          ).values(),
        ];
        meta.archived_scoring = {
          participants,
          dues: source.dues,
          weeklyAwards: awards(source.weeklyAwards),
          ...(week === '18' && {
            seasonAwards: awards(archive.seasonAwards),
            playoffAwards: awards(archive.playoffAwards),
          }),
        };
      }
      weeks.push({ meta, games, publish: regular && populated });
    }

    function remap<T extends GamePick>(pick: T): T {
      const gameId = map.get(pick.gameId);
      if (!gameId) throw new Error(`${context}: unmatched selection ${pick.gameId}`);
      return { ...pick, gameId };
    }
    for (const { username, name, picks: submission } of source?.players ?? []) {
      const item = buildRegularSeasonPicksItem(playerId({ username, name }), year, seasonType, week, {
        rankedPicks: submission.rankedPicks.map(remap),
        filedPicks: submission.filedPicks.map(remap),
      });
      picks.push(PicksRecordSchema.parse({ ...item, archived_username: username }));
    }
    for (const { username, name, picks: submission } of playoff?.players ?? []) {
      const item = buildPlayoffPicksItem(playerId({ username, name }), year, seasonType, week, {
        straightBets: submission.straightBets.map(remap),
        parlayBet: submission.parlayBet && { ...submission.parlayBet, legs: submission.parlayBet.legs.map(remap) },
      });
      picks.push(PicksRecordSchema.parse({ ...item, archived_username: username }));
    }
  }

  const unique = new Set(picks.map((pick) => JSON.stringify([pick.pk, pick.sk])));
  if (unique.size !== picks.length)
    throw new Error(`${year}: duplicate workbook entries resolved to the same player and week`);
  return { year, weeks, picks };
}

async function inGroups<T>(items: readonly T[], operation: (item: T) => Promise<void>) {
  const size = 16;
  for (let index = 0; index < items.length; index += size) {
    await Promise.all(items.slice(index, index + size).map(operation));
  }
}

async function storeIfAbsent(table: string, item: { pk: string; sk: string }) {
  try {
    await getDocClient().send(
      new PutCommand({
        TableName: table,
        Item: item,
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
    return true;
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
    return false;
  }
}

function samePicks(stored: PicksRecord | null | undefined, planned: PicksRecord) {
  return (
    stored?.kind === planned.kind &&
    JSON.stringify(stored.picks) === JSON.stringify(planned.picks) &&
    stored.archived_username === planned.archived_username
  );
}

async function main() {
  const [stage, mode, workbookFile] = process.argv.slice(2);
  if (!stage || !['plan', 'apply'].includes(mode) || !workbookFile)
    throw new Error('Expected stage, plan/apply, and workbook data');
  const archives = z
    .array(WorkbookDataSchema)
    .min(1)
    .parse(JSON.parse(readFileSync(workbookFile, 'utf8')));
  if (new Set(archives.map((archive) => archive.year)).size !== archives.length)
    throw new Error('Supply only one workbook per season');
  const tables = getTables(stage);
  const users = await getAllUsers(tables.users);
  const prepared = await Promise.all(
    archives.map(async (archive) => {
      const [espn, regularPicks, playoffPicks] = await Promise.all([
        getGamesByYear(tables.espn, archive.year),
        getAllUsersSeasonPicks(tables.picks, archive.year, '2'),
        getAllUsersSeasonPicks(tables.picks, archive.year, '3'),
      ]);
      return planSeason(archive, espn, users, [...regularPicks, ...playoffPicks], Date.now());
    }),
  );
  const weeks = prepared.flatMap((year) => year.weeks);
  const picks = prepared.flatMap((year) => year.picks);
  const playoffDrafts = new Map<string, { meta: WeekMetaRecord | null; games: ScheduleGameRecord[] }>();
  const groups = new Map<string, PicksRecord[]>();
  for (const item of picks) {
    const items = groups.get(item.sk) ?? [];
    items.push(item);
    groups.set(item.sk, items);
  }

  await inGroups(weeks, async ({ meta, games, publish, playoff }) => {
    if (!publish) return;
    const existing = await getWeekGames(tables.schedules, meta.year, meta.season_type, meta.week, true);
    if (playoff) {
      const current = await getWeekMeta(tables.schedules, meta.year, meta.season_type, meta.week, true);
      const planned = new Map(playoff.games.filter((game) => game.is_wagerable).map((game) => [game.game_id, game]));
      const spreadsDiffer = existing.some((game) => {
        const intended = planned.get(game.game_id);
        return current?.is_published
          ? game.is_wagerable !== Boolean(intended) ||
              (Boolean(intended) &&
                (game.home_spread !== intended?.home_spread ||
                  JSON.stringify(game.wager_matchup) !== JSON.stringify(intended?.wager_matchup)))
          : game.home_spread != null && game.home_spread !== intended?.home_spread;
      });
      const excluded = (ids: string[] | undefined) => JSON.stringify([...(ids ?? [])].sort());
      if (
        spreadsDiffer ||
        (current?.playoff_excluded_player_ids &&
          excluded(current.playoff_excluded_player_ids) !== excluded(meta.playoff_excluded_player_ids)) ||
        (current?.is_published &&
          (existing.filter((game) => game.is_wagerable).length !== planned.size ||
            excluded(current.playoff_excluded_player_ids) !== excluded(meta.playoff_excluded_player_ids))) ||
        (current && Date.parse(current.submission_closes_at) > Date.parse(meta.submission_closes_at))
      ) {
        throw new Error(`Existing playoff configuration differs from the workbook in ${meta.pk}. It was preserved.`);
      }
      playoffDrafts.set(meta.pk, { meta: current, games: existing });
      return;
    }
    const planned = new Map(games.map((game) => [game.game_id, game]));
    const current = await getWeekMeta(tables.schedules, meta.year, meta.season_type, meta.week, true);
    if (
      current?.archived_scoring &&
      JSON.stringify(current.archived_scoring) !== JSON.stringify(meta.archived_scoring)
    ) {
      throw new Error(`Existing archived scoring differs from the workbook in ${meta.pk}`);
    }
    for (const game of existing) {
      const intended = planned.get(game.game_id);
      if (
        Boolean(game.include_in_rank) !== Boolean(intended?.include_in_rank) ||
        Boolean(game.include_in_file) !== Boolean(intended?.include_in_file) ||
        (Boolean(intended?.include_in_file) && (game.special_tag ?? null) !== (intended?.special_tag ?? null))
      ) {
        throw new Error(
          `Existing lineup differs from the workbook in ${meta.year}/week ${meta.week}. It was preserved.`,
        );
      }
    }
  });
  await inGroups([...groups.values()], async (items) => {
    const first = items[0];
    const stored = await getAllUsersWeekPicks(tables.picks, first.year, first.season_type, first.week);
    const byId = new Map(stored.map((item) => [item.userId, item]));
    for (const item of items) {
      const existing = byId.get(item.userId);
      if (existing && !samePicks(existing, item))
        throw new Error(`Conflicting existing picks for ${item.archived_username} in ${item.sk}`);
    }
  });
  console.log(
    JSON.stringify(
      {
        stage,
        mode,
        seasons: prepared.map((season) => ({
          year: season.year,
          scheduleWeeks: season.weeks.length,
          regularWeeksWithPicks: season.weeks.filter((week) => week.publish && !week.playoff).length,
          playoffRounds: season.weeks.filter((week) => week.playoff).length,
          regularSubmissions: season.picks.filter((pick) => pick.kind === 'regular').length,
          playoffSubmissions: season.picks.filter((pick) => pick.kind === 'playoff').length,
          usernames: new Set(season.picks.map((pick) => pick.archived_username)).size,
        })),
      },
      null,
      2,
    ),
  );
  if (mode !== 'apply') return;

  let inserted = 0;
  await inGroups(picks, async (item) => {
    if (await storeIfAbsent(tables.picks, item)) inserted++;
    else if (
      !samePicks(await getUserWeekPicks(tables.picks, item.userId, item.year, item.season_type, item.week, true), item)
    ) {
      throw new Error(`Conflicting existing picks for ${item.archived_username} in ${item.sk}`);
    }
  });
  await inGroups(
    weeks.filter((week) => !week.playoff).flatMap(({ meta, games }) => [meta, ...games]),
    async (item) => {
      await storeIfAbsent(tables.schedules, item);
    },
  );
  const published = weeks.filter((week) => week.publish);
  await inGroups(published, async ({ meta, playoff }) => {
    if (playoff) {
      const draft = playoffDrafts.get(meta.pk);
      if (!draft) throw new Error(`Missing playoff import plan for ${meta.pk}`);
      const { meta: current, games: previousGames } = draft;
      if (current?.is_published) return;
      await savePlayoffWeek(
        tables.schedules,
        {
          ...playoff.meta,
          ...(current && {
            notes: current.notes,
            submission_opens_at: current.submission_opens_at,
            submission_closes_at: current.submission_closes_at,
          }),
        },
        playoff.games,
        current,
        previousGames,
      );
      return;
    }
    const current = await getWeekMeta(tables.schedules, meta.year, meta.season_type, meta.week, true);
    if (!current || !(Date.parse(current.submission_closes_at) <= Date.now())) {
      throw new Error(`Cannot publish a week with an open or missing deadline: ${meta.pk}`);
    }
    const archived = meta.archived_scoring;
    if (current.is_published && (!archived || current.archived_scoring)) return;
    await getDocClient().send(
      new UpdateCommand({
        TableName: tables.schedules,
        Key: { pk: meta.pk, sk: meta.sk },
        ConditionExpression:
          'submission_closes_at = :deadline' +
          (archived ? ' AND (attribute_not_exists(archived_scoring) OR archived_scoring = :archive)' : ''),
        UpdateExpression: archived
          ? 'SET is_published = :published, archived_scoring = :archive'
          : 'SET is_published = :published',
        ExpressionAttributeValues: {
          ':published': true,
          ':deadline': current.submission_closes_at,
          ...(archived && { ':archive': archived }),
        },
      }),
    );
  });

  let verified = 0;
  await inGroups([...groups.values()], async (items) => {
    const first = items[0];
    const stored = await getAllUsersWeekPicks(tables.picks, first.year, first.season_type, first.week);
    const byId = new Map(stored.map((item) => [item.userId, item]));
    for (const item of items) {
      if (!samePicks(byId.get(item.userId), item))
        throw new Error(`Read-back failed for ${item.archived_username} in ${item.sk}`);
      verified++;
    }
  });
  await inGroups(weeks, async ({ meta, games, publish, playoff }) => {
    const [stored, schedule] = await Promise.all([
      getWeekMeta(tables.schedules, meta.year, meta.season_type, meta.week, true),
      getWeekGames(tables.schedules, meta.year, meta.season_type, meta.week),
    ]);
    const byId = new Map(schedule.map((game) => [game.game_id, game]));
    if (
      !stored ||
      (publish && !stored.is_published) ||
      (meta.archived_scoring && JSON.stringify(stored.archived_scoring) !== JSON.stringify(meta.archived_scoring)) ||
      games.some((game) => !byId.has(game.game_id))
    ) {
      throw new Error(`Schedule read-back failed for ${meta.pk}`);
    }
    if (
      playoff?.games.some(
        (game) =>
          game.is_wagerable &&
          (game.home_spread !== byId.get(game.game_id)?.home_spread ||
            JSON.stringify(game.wager_matchup) !== JSON.stringify(byId.get(game.game_id)?.wager_matchup)),
      )
    )
      throw new Error(`Locked spread read-back failed for ${meta.pk}`);
  });
  console.log(
    `Inserted ${inserted} submissions; verified ${verified} submissions and ${weeks.length} scheduled weeks (${published.length} published).`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
