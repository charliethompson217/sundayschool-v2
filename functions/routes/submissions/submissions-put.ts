import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { Resource } from 'sst';

import { getPlayoffDeadline, getPlayoffRules } from '@/types/playoff-schedule';
import { InvalidPlayoffWager, scorePlayoffRound } from '@/types/playoff-scoring';
import { getRegularSeasonGames } from '@/types/regular-season-schedule';
import { updateRegularSeasonPicks } from '@/types/regular-season-submission';
import { playoffBudgetMessages } from '@/types/results';
import { SUBMISSION_GRACE_PERIOD_MS } from '@/types/submission-window';
import { RegularSeasonPicksSubmissionSchema, PlayOffsPicksSubmissionSchema } from '@/types/submissions';
import { getGamesByWeek } from '../../db/espn/reads';
import {
  buildRegularSeasonPicksItem,
  buildPlayoffPicksItem,
  getUserWeekPicks,
  saveUserPicks,
} from '../../db/picks/picks';
import { getWeekGames, getWeekMeta } from '../../db/schedules/schedules';
import { withAuth } from '../../utils/auth/cognito-auth';
import { json, parsePathParams, parseJsonBody } from '../../utils/http';
import { getPlayoffBudget, getPlayoffRoundGames } from '../results/playoff-season';

const inactiveResponse = () => json(403, { error: 'Inactive players cannot submit or update picks.' });
const changedScheduleResponse = () =>
  json(409, { error: 'The schedule changed. Review the updated lineup and submit again.' });

export const handler = withAuth(async (event: APIGatewayProxyEventV2, user) => {
  if (!user.isActive) return inactiveResponse();
  if (event.body && Buffer.byteLength(event.body) > 32_768) {
    return json(413, { error: 'Submission is too large' });
  }
  const pathResult = parsePathParams(event, 'year', 'seasonType', 'week');
  if (!pathResult.ok) return pathResult.response;
  const { year, seasonType, week } = pathResult.params;
  if (seasonType !== '2' && seasonType !== '3') return json(404, { error: 'Week not found' });
  const schedulesTable = Resource.SchedulesTable.name;
  const meta = await getWeekMeta(schedulesTable, year, seasonType, week, true);
  if (!meta?.is_published) return json(404, { error: 'Week not found' });
  if (meta.archived_scoring) return json(409, { error: 'This week has been archived and is locked.' });

  if (meta.submission_opens_at && Date.now() < Date.parse(meta.submission_opens_at)) {
    return json(409, { error: 'Submission window has not opened yet', opens_at: meta.submission_opens_at });
  }
  if (meta.kind === 'playoff' && Date.now() >= Date.parse(meta.submission_closes_at) + SUBMISSION_GRACE_PERIOD_MS) {
    return json(409, { error: 'Submission window has closed', closes_at: meta.submission_closes_at });
  }

  const bodyResult = parseJsonBody(event);
  if (!bodyResult.ok) return bodyResult.response;
  const body = bodyResult.data;
  if (typeof body !== 'object' || body === null || !('kind' in body) || !('picks' in body)) {
    return json(400, { error: 'Body must include "kind" and "picks"' });
  }
  if (Object.keys(body).some((key) => key !== 'kind' && key !== 'picks')) {
    return json(400, { error: 'Body may contain only kind and picks' });
  }
  if (body.kind !== 'regular' && body.kind !== 'playoff') {
    return json(400, { error: 'kind must be "regular" or "playoff"' });
  }
  if (body.kind !== meta.kind) return json(422, { error: 'Pick kind must match the scheduled week' });

  const tableName = Resource.PicksAccess.name;
  const usersTable = Resource.UsersTable.name;
  if (body.kind === 'playoff') {
    const parsed = PlayOffsPicksSubmissionSchema.safeParse(body.picks);
    if (!parsed.success) {
      return json(422, { error: 'Invalid playoff picks', details: parsed.error.flatten() });
    }
    const [games, budget] = await Promise.all([getPlayoffRoundGames(meta), getPlayoffBudget(meta, user, Date.now())]);
    const closes = getPlayoffDeadline(meta, games);
    if (Date.now() >= closes + SUBMISSION_GRACE_PERIOD_MS || games.some(({ score }) => score !== null)) {
      return json(409, { error: 'This playoff round has locked.' });
    }
    if (!Number.isFinite(closes) || !games.length || games.some(({ startsAt }) => !startsAt)) {
      return json(409, { error: 'The commissioner needs to confirm the matchups and spreads for this round.' });
    }
    if (budget.status !== 'ready') {
      return json(budget.status === 'ineligible' ? 403 : 409, { error: playoffBudgetMessages[budget.status] });
    }
    try {
      scorePlayoffRound(budget.balance, parsed.data, games, getPlayoffRules(meta));
    } catch (error) {
      if (!(error instanceof InvalidPlayoffWager)) throw error;
      return json(422, { error: error.message });
    }
    const item = buildPlayoffPicksItem(user.id, year, seasonType, week, parsed.data);
    if (Date.now() >= closes + SUBMISSION_GRACE_PERIOD_MS) {
      return json(409, { error: 'This playoff round has locked.' });
    }
    const saved = await saveUserPicks(tableName, usersTable, item);
    if (saved === 'inactive') return inactiveResponse();
    if (saved !== 'saved') return json(409, { error: 'Your bets could not be saved. Please try again.' });
    return json(200, { picks: item });
  }

  const parsed = RegularSeasonPicksSubmissionSchema.safeParse(body.picks);
  if (!parsed.success) {
    return json(422, { error: 'Invalid regular season picks', details: parsed.error.flatten() });
  }
  if (parsed.data.rankedPicks.length && parsed.data.rankLineupVersion !== meta.rank_lineup_version) {
    return changedScheduleResponse();
  }
  const schedule = await getWeekGames(schedulesTable, year, seasonType, week, true);

  for (let attempt = 0; attempt < 3; attempt++) {
    const [espn, existing] = await Promise.all([
      getGamesByWeek(Resource.EspnGames.name, year, seasonType, week, true),
      getUserWeekPicks(tableName, user.id, year, seasonType, week, true),
    ]);
    const games = getRegularSeasonGames(schedule, espn);
    const now = Date.now();
    const update = updateRegularSeasonPicks(
      games,
      meta.submission_closes_at,
      now,
      parsed.data,
      existing?.kind === 'regular' ? existing.picks : undefined,
    );
    if (!update.ok) {
      return json(update.status, {
        error: update.error,
        closes_at: meta.submission_closes_at,
      });
    }
    const item = buildRegularSeasonPicksItem(user.id, year, seasonType, week, update.picks);
    // Keep the conditional-write version distinct even when two requests arrive in the same millisecond.
    const previousVersion = Date.parse(existing?.submitted_at ?? '');
    const version = Number.isFinite(previousVersion) ? Math.max(now, previousVersion + 1) : now;
    item.submitted_at = new Date(version).toISOString();
    if (Date.now() >= update.closesAt) return json(409, { error: 'The submission window has closed' });
    const saved = await saveUserPicks(tableName, usersTable, item, existing?.submitted_at, {
      tableName: schedulesTable,
      version: meta.schedule_config_version,
    });
    if (saved === 'inactive') return inactiveResponse();
    if (saved === 'schedule-changed') return changedScheduleResponse();
    if (saved === 'saved') return json(200, { picks: item });
  }
  return json(409, { error: 'Your picks changed during submission. Please try again.' });
});
