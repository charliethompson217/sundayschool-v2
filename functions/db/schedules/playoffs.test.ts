import { describe, expect, it } from 'vitest';

import { EspnGameRecordSchema } from '@/types/espn';
import { getPlayoffGames } from '@/types/playoff-schedule';
import { configurePlayoffWeek } from './playoffs';
import { buildGameItem, buildMetaItem } from './schedules';

const start = '2026-02-08T23:30:00Z';
const meta = buildMetaItem('2025', '3', '5', {
  round_name: 'Super Bowl',
  allow_straight_bets: true,
  allow_parlay: true,
  parlay_leg_count: 2,
  is_published: true,
  submission_closes_at: start,
  submission_opens_at: null,
});
const game = buildGameItem('2025', '3', '5', { game_id: 'sb', is_wagerable: true, home_spread: -3 });
const espn = EspnGameRecordSchema.parse({
  ...game,
  competition_id: 'sb',
  week_text: 'Super Bowl',
  start_time: start,
  home_team_id: '1',
  away_team_id: '2',
  home: 'NE',
  away: 'SEA',
  entity_type: 'GAME',
  source_event_type: 'schedule_upsert',
  espn_updated_at: start,
  ingested_at: start,
});

describe('playoff schedule publication', () => {
  it('requires a spread and a confirmed matchup for each game', () => {
    expect(configurePlayoffWeek(meta, [{ ...game, home_spread: null }], [espn]).ok).toBe(false);
    expect(configurePlayoffWeek(meta, [game], [{ ...espn, away: 'TBD' }]).ok).toBe(false);
  });

  it('locks the spread and the matchup and disables parlays in the Super Bowl', () => {
    const configured = configurePlayoffWeek(meta, [game], [espn]);
    expect(configured).toMatchObject({
      ok: true,
      meta: { allow_parlay: false, parlay_leg_count: 4 },
      games: [{ wager_matchup: ['SEA', 'NE'], home_spread: -3 }],
    });
    if (!configured.ok) throw new Error(configured.error);
    const flipped = { ...espn, away: 'NE', home: 'SEA', away_score: 27, home_score: 24, completed: true };
    expect(getPlayoffGames(configured.games, [flipped])).toMatchObject([
      { matchup: ['SEA', 'NE'], homeSpread: -3, score: [24, 27] },
    ]);
    expect(getPlayoffGames(configured.games, [{ ...flipped, away: 'BUF' }])).toMatchObject([
      { score: null, startsAt: null },
    ]);
  });
});
