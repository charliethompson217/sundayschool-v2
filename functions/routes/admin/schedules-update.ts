import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { randomUUID } from 'node:crypto';
import { Resource } from 'sst';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';

import { withAdmin } from '../../utils/auth/cognito-auth';
import { buildMetaItem, buildGameItem, getWeekGames, getWeekMeta, updateWeek } from '../../db/schedules/schedules';
import { getGamesByWeek } from '../../db/espn/reads';
import { json, parsePathParams, parseJsonBody, validateBody } from '../../utils/http';
import { RegularWeekBodySchema, PlayoffWeekBodySchema } from '@/types/schedules';
import {
  getRankDeadline,
  getRankGameIds,
  getRegularGameType,
  getRegularSeasonGames,
} from '@/types/regular-season-schedule';
import { indexEspnGames } from '@/types/espn';
import { writePlayoffSchedule } from './playoff-schedules';

// PUT /admin/schedules/{year}/{seasonType}/{week}
//
// Fully replaces a week's META and game set. Returns 404 if the week does not
// exist (use POST to create). Games not present in the new payload are deleted.
export const handler = withAdmin(async (event: APIGatewayProxyEventV2) => {
  const pathResult = parsePathParams(event, 'year', 'seasonType', 'week');
  if (!pathResult.ok) return pathResult.response;
  const { year, seasonType, week } = pathResult.params;

  const bodyResult = parseJsonBody(event);
  if (!bodyResult.ok) return bodyResult.response;

  const bodySchema = seasonType === '3' ? PlayoffWeekBodySchema : RegularWeekBodySchema;
  const validated = validateBody(bodySchema, bodyResult.data);
  if (!validated.ok) return validated.response;

  const tableName = Resource.SchedulesTable.name;

  const existing = await getWeekMeta(tableName, year, seasonType, week, true);
  if (!existing) {
    return json(404, { error: 'Week not found. Use POST to create.' });
  }
  const { meta: metaInput, games: gamesInput } = validated.data;

  const metaItem = buildMetaItem(year, seasonType, week, metaInput);
  if (existing.archived_scoring) metaItem.archived_scoring = existing.archived_scoring;
  const gameItems = gamesInput.map((g) => buildGameItem(year, seasonType, week, g));

  try {
    if (metaItem.kind === 'playoff') return await writePlayoffSchedule(metaItem, gameItems, existing);
    const previousGames = await getWeekGames(tableName, year, seasonType, week, true);
    if (existing.is_published) {
      if (existing.archived_scoring) return json(409, { error: 'Archived weeks are locked.' });
      if (!metaItem.is_published) return json(409, { error: 'This week is already published.' });

      const oldRank = getRankGameIds(previousGames);
      const newRank = getRankGameIds(gameItems);
      const rankChanged = oldRank.size !== newRank.size || [...oldRank].some((id) => !newRank.has(id));
      const opensChanged =
        (existing.submission_opens_at && Date.parse(existing.submission_opens_at)) !==
        (metaItem.submission_opens_at && Date.parse(metaItem.submission_opens_at));
      const windowChanged =
        opensChanged || Date.parse(existing.submission_closes_at) !== Date.parse(metaItem.submission_closes_at);

      const oldGames = new Map(previousGames.map((game) => [game.game_id, game]));
      const newGames = new Map(gameItems.map((game) => [game.game_id, game]));
      const changedGames = [...new Set([...oldGames.keys(), ...newGames.keys()])].filter((id) => {
        const oldGame = oldGames.get(id);
        const newGame = newGames.get(id);
        const oldType = oldGame ? getRegularGameType(oldGame) : null;
        const newType = newGame ? getRegularGameType(newGame) : null;
        return (
          oldType !== newType ||
          (oldType === 'file' && (oldGame?.special_tag ?? null) !== (newGame?.special_tag ?? null))
        );
      });

      if (rankChanged || windowChanged || changedGames.length > 0) {
        const espn = await getGamesByWeek(Resource.EspnGames.name, year, seasonType, week, true);
        const feed = indexEspnGames(espn);
        const now = Date.now();
        if (rankChanged || windowChanged) {
          const oldDeadline = getRankDeadline(
            getRegularSeasonGames(previousGames, espn),
            existing.submission_closes_at,
          );
          const newDeadline = getRankDeadline(getRegularSeasonGames(gameItems, espn), metaItem.submission_closes_at);
          const opens = metaItem.submission_opens_at && Date.parse(metaItem.submission_opens_at);
          const rankStarted = [...oldRank, ...newRank].some((id) => feed.get(id)?.completed);
          if (rankStarted || !(now < oldDeadline && now < newDeadline) || (opens && opens >= newDeadline)) {
            return json(409, {
              error: 'The Rank lineup or submission window can only change before the Rank deadline.',
            });
          }
          // Moving the week-wide opening time would also change access to File games in play.
          const fileStarted = previousGames.some(
            (game) =>
              getRegularGameType(game) === 'file' &&
              (feed.get(game.game_id)?.completed || now >= Date.parse(feed.get(game.game_id)?.start_time ?? '')),
          );
          if (opensChanged && fileStarted) {
            return json(409, { error: 'The opening time is locked once a File game starts.' });
          }
        }
        if (
          changedGames.some((id) => {
            const game = feed.get(id);
            return game?.completed || !(now < Date.parse(game?.start_time ?? ''));
          })
        ) {
          return json(409, { error: 'Only games with a confirmed future kickoff can change inclusion or scoring.' });
        }
      }
      metaItem.rank_lineup_version = rankChanged ? randomUUID() : existing.rank_lineup_version;
    }
    await updateWeek(tableName, metaItem, gameItems, existing, previousGames);
  } catch (err) {
    if (err instanceof TransactionCanceledException) {
      return json(409, { error: 'This schedule changed. Reload it and try again.' });
    }
    console.error('Failed to update week', err);
    return json(500, { error: 'Internal server error' });
  }

  return json(200, { meta: metaItem, games: gameItems });
});
