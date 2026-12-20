import { Resource } from 'sst';

import { getRankDeadline, getRegularSeasonGames } from '@/types/regular-season-schedule';
import { scoreRegularSeasonWeek } from '@/types/regular-season-scoring';
import { REGULAR_SEASON_WEEKS, WEEKLY_DUES, weeklyAwards } from '@/types/payouts';
import type { WeekMetaRecord, ScheduleGameRecord } from '@/types/schedules';
import type { User } from '@/types/users';
import type { EspnGameRecord } from '@/types/espn';
import { SUBMISSION_GRACE_PERIOD_MS } from '@/types/submission-window';
import type { PicksRecord } from '@/types/submissions';
import { groupByWeek } from '../../db/client';
import { getGamesByWeek } from '../../db/espn/reads';
import { getAllUsersWeekPicks, getAllUsersSeasonPicks } from '../../db/picks/picks';
import { filterPlayerPicks, getPicksRoster } from '../../db/picks/player-picks';
import { getWeekGames, getWeekSchedule } from '../../db/schedules/schedules';

export function isResultsWeekAvailable(meta: WeekMetaRecord | null, now: number): meta is WeekMetaRecord {
  return meta !== null && meta.is_published && now >= Date.parse(meta.submission_closes_at);
}

export async function getWeeklyScoringInputs(meta: WeekMetaRecord, now: number) {
  const { year, season_type: seasonType, week } = meta;
  const [scheduled, espn, records, roster] = await Promise.all([
    getWeekGames(Resource.SchedulesTable.name, year, seasonType, week, true),
    getGamesByWeek(Resource.EspnGames.name, year, seasonType, week, true),
    getAllUsersWeekPicks(Resource.PicksAccess.name, year, seasonType, week),
    getPicksRoster(),
  ]);
  const archived =
    !meta.archived_scoring &&
    filterPlayerPicks(records, roster).some((record) => record.archived_username !== undefined)
      ? archivedParticipation(await getAllUsersSeasonPicks(Resource.PicksAccess.name, year, seasonType), roster)
      : new Map();
  return { ...scoreInputs(meta, now, roster, scheduled, espn, records, archived), roster };
}

export async function getSeasonScoringInputs(year: string, weeks: readonly WeekMetaRecord[], now: number) {
  const [gamesByWeek, picks, roster] = await Promise.all([
    Promise.all(
      weeks.map(({ week }) =>
        Promise.all([
          getWeekSchedule(Resource.SchedulesTable.name, year, '2', week),
          getGamesByWeek(Resource.EspnGames.name, year, '2', week, true),
        ]),
      ),
    ),
    getAllUsersSeasonPicks(Resource.PicksAccess.name, year, '2'),
    getPicksRoster(),
  ]);
  const byWeek = groupByWeek(picks);
  const archived = archivedParticipation(picks, roster);
  const inputs = gamesByWeek.flatMap(([schedule, espn]) => {
    if (!schedule || !isResultsWeekAvailable(schedule.meta, now)) return [];
    const { meta, games } = schedule;
    return [scoreInputs(meta, now, roster, games, espn, byWeek.get(meta.week) ?? [], archived)];
  });
  return { inputs, roster };
}

function archivedParticipation(records: PicksRecord[], roster: ReadonlyMap<string, User>) {
  const spans = new Map<string, { first: number; last: number; username: string }>();
  for (const { userId, week, archived_username: username } of filterPlayerPicks(records, roster)) {
    if (username === undefined) continue;
    const number = Number(week);
    const span = spans.get(userId);
    if (span) {
      span.first = Math.min(span.first, number);
      span.last = Math.max(span.last, number);
    } else {
      spans.set(userId, { first: number, last: number, username });
    }
  }
  return spans;
}

export function wasActiveAt(user: User, deadline: number, hadParticipation: boolean) {
  if (Date.parse(user.createdAt) > deadline) return false;
  const changes = user.activityChanges;
  // For accounts without recorded changes, saved participation is evidence of past activity.
  if (!changes?.length) return user.isActive || hadParticipation;
  const lastChange = changes.findLast(({ at }) => Date.parse(at) <= deadline);
  return lastChange?.isActive ?? !changes[0].isActive;
}

function scoreInputs(
  meta: WeekMetaRecord,
  now: number,
  roster: ReadonlyMap<string, User>,
  scheduled: ScheduleGameRecord[],
  espn: EspnGameRecord[],
  records: PicksRecord[],
  archived: ReturnType<typeof archivedParticipation>,
) {
  const games = getRegularSeasonGames(scheduled, espn);
  const deadline = getRankDeadline(games, meta.submission_closes_at);
  const picksByPlayer = new Map(filterPlayerPicks(records, roster).map((record) => [record.userId, record]));
  const archivedPlayers =
    meta.archived_scoring?.participants ??
    ([...picksByPlayer.values()].some((record) => record.archived_username !== undefined)
      ? [...archived].flatMap(([playerId, { first, last, username }]) =>
          first <= Number(meta.week) && Number(meta.week) <= last ? [{ playerId, username }] : [],
        )
      : undefined);
  const participants = archivedPlayers
    ? [
        ...archivedPlayers
          .filter(({ playerId }) => roster.get(playerId)?.isPlayer !== false)
          .map(({ playerId }) => playerId),
        ...(!meta.archived_scoring
          ? [...picksByPlayer.values()]
              .filter(({ archived_username }) => !archived_username)
              .map(({ userId }) => userId)
          : []),
      ]
    : [...roster.values()]
        .filter((user) => user.isPlayer && wasActiveAt(user, deadline, picksByPlayer.has(user.id)))
        .map(({ id }) => id);
  const participantIds = new Set(participants);
  const hasStarted = (game: (typeof games)[number]) => game.winner !== null || now >= Date.parse(game.startsAt ?? '');
  const rankVisible =
    now >= deadline + SUBMISSION_GRACE_PERIOD_MS && games.some((game) => game.gameType === 'rank' && hasStarted(game));
  const visibleFileIds = new Set(
    games
      .filter(({ gameType, startsAt, winner }) => {
        const kickoff = Date.parse(startsAt ?? '');
        return (
          gameType === 'file' &&
          (Number.isFinite(kickoff) ? now >= kickoff + SUBMISSION_GRACE_PERIOD_MS : winner !== null)
        );
      })
      .map(({ gameId }) => gameId),
  );
  const visible = [...picksByPlayer.values()].flatMap((record) => {
    if (record.kind !== 'regular' || !participantIds.has(record.userId)) return [];
    const rankedPicks =
      rankVisible && record.picks.rankLineupVersion === meta.rank_lineup_version ? record.picks.rankedPicks : [];
    const filedPicks = record.picks.filedPicks.filter((pick) => visibleFileIds.has(pick.gameId));
    if (!rankedPicks.length && !filedPicks.length) return [];
    return [[record.userId, { rankedPicks, filedPicks }] as const];
  });
  const submissions = Object.fromEntries(visible);
  const orderedParticipants = [...new Set([...visible.map(([playerId]) => playerId), ...participantIds])];
  const archivedNames = archivedPlayers?.map(({ playerId, username }) => [playerId, username] as const) ?? [];
  return { meta, games, submissions, rankVisible, archivedNames, participants: orderedParticipants };
}

export function isRegularSeasonFinal(weeks: Awaited<ReturnType<typeof getSeasonScoringInputs>>['inputs']) {
  return (
    weeks.length === REGULAR_SEASON_WEEKS &&
    weeks.every(
      ({ meta, games }, index) =>
        Number(meta.week) === index + 1 &&
        games.some((game) => game.gameType === 'rank') &&
        games.every((game) => game.winner !== null),
    )
  );
}

export type SeasonScoringInputs = Awaited<ReturnType<typeof getSeasonScoringInputs>>;

export function getWeekDues({ meta, participants }: SeasonScoringInputs['inputs'][number]) {
  return meta.archived_scoring?.dues ?? participants.length * WEEKLY_DUES;
}

export function scoreWeek(input: SeasonScoringInputs['inputs'][number]) {
  return scoreRegularSeasonWeek(input.games, input.submissions, input.participants);
}

export function getWeeklyAwards(
  input: SeasonScoringInputs['inputs'][number],
  { rankComplete, players }: ReturnType<typeof scoreWeek>,
) {
  if (!rankComplete) return null;
  const awards = input.meta.archived_scoring?.weeklyAwards;
  return awards
    ? new Map(awards.map(({ playerId, amount }) => [playerId, amount]))
    : weeklyAwards(players, getWeekDues(input));
}
