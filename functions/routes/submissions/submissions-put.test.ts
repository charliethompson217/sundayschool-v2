import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayoffGame } from '@/types/playoff-schedule';
import type { PlayoffBudgetResponse } from '@/types/results';

// ── Mocks (hoisted before imports) ───────────────────────────────────────────

const {
  mockUser,
  mockGetWeekMeta,
  mockGetWeekGames,
  mockGetGamesByWeek,
  mockGetUserWeekPicks,
  mockSaveUserPicks,
  mockBuildRegularSeasonPicksItem,
  mockBuildPlayoffPicksItem,
} = vi.hoisted(() => ({
  mockUser: {
    id: 'user-1',
    email: 'player@test.com',
    username: 'player',
    firstName: 'Test',
    lastName: 'Player',
    phone: null,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    isAdmin: false,
    isSystemAdmin: false,
    isActive: true,
    isVerified: true,
    isPlayer: true,
  },
  mockGetWeekMeta: vi.fn(),
  mockGetWeekGames: vi.fn(),
  mockGetGamesByWeek: vi.fn(),
  mockGetUserWeekPicks: vi.fn(),
  mockSaveUserPicks: vi.fn(),
  mockBuildRegularSeasonPicksItem: vi.fn(),
  mockBuildPlayoffPicksItem: vi.fn(),
}));

vi.mock('sst', () => ({
  Resource: {
    PicksAccess: { name: 'test-picks' },
    SchedulesTable: { name: 'test-schedules' },
    EspnGames: { name: 'test-espn' },
    UsersTable: { name: 'test-users' },
    UserPool: { id: 'test-pool' },
    WebClient: { id: 'test-client' },
  },
}));

vi.mock('../../utils/auth/cognito-auth', () => ({
  withAuth: (inner: (event: unknown, user: typeof mockUser) => Promise<unknown>) => (event: unknown) =>
    inner(event, mockUser),
}));

vi.mock('../../db/schedules/schedules', () => ({
  getWeekMeta: mockGetWeekMeta,
  getWeekGames: mockGetWeekGames,
}));

vi.mock('../../db/espn/reads', () => ({ getGamesByWeek: mockGetGamesByWeek }));

const { mockBudget, mockPlayoffGames } = vi.hoisted(() => ({
  mockBudget: vi.fn<() => Promise<PlayoffBudgetResponse>>(),
  mockPlayoffGames: vi.fn<() => Promise<PlayoffGame[]>>(),
}));
vi.mock('../results/playoff-season', () => ({
  getPlayoffBudget: mockBudget,
  getPlayoffRoundGames: mockPlayoffGames,
}));

vi.mock('../../db/picks/picks', () => ({
  saveUserPicks: mockSaveUserPicks,
  getUserWeekPicks: mockGetUserWeekPicks,
  buildRegularSeasonPicksItem: mockBuildRegularSeasonPicksItem,
  buildPlayoffPicksItem: mockBuildPlayoffPicksItem,
}));

import { handler } from './submissions-put';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const OPEN_META = {
  pk: 'SEASON#2024#TYPE#2#WEEK#1',
  sk: 'META' as const,
  gsi1pk: 'SEASON#2024#TYPE#2',
  gsi1sk: 'WEEK#1#META',
  year: '2024',
  season_type: '2',
  week: '1',
  kind: 'regular' as const,
  is_published: true,
  submission_opens_at: '2020-01-01T00:00:00.000Z',
  // Far future — window is still open
  submission_closes_at: '2099-12-31T23:59:59.000Z',
};

const CLOSED_META = {
  ...OPEN_META,
  // Past date — window is closed
  submission_closes_at: '2020-01-01T00:00:00.000Z',
};

const NOT_YET_OPEN_META = {
  ...OPEN_META,
  // Far future — window hasn't opened yet
  submission_opens_at: '2099-01-01T00:00:00.000Z',
};

const NULL_OPENS_AT_META = {
  ...OPEN_META,
  submission_opens_at: null,
};

const VALID_REGULAR_PICKS = {
  rankedPicks: [{ gameId: 'KC-BAL', winner: 'KC' }],
  filedPicks: [],
};

const VALID_PLAYOFF_PICKS = {
  straightBets: [{ gameId: 'g1', winner: 'KC' as const, amount: 10 }],
  parlayBet: null,
};

const REGULAR_PICKS_ITEM = {
  pk: 'USER#user-1',
  sk: 'SEASON#2024#TYPE#2#WEEK#1',
  userId: 'user-1',
  kind: 'regular' as const,
  picks: VALID_REGULAR_PICKS,
  submitted_at: '2024-01-01T12:00:00.000Z',
};

const PLAYOFF_PICKS_ITEM = {
  pk: 'USER#user-1',
  sk: 'SEASON#2024#TYPE#2#WEEK#1',
  userId: 'user-1',
  kind: 'playoff' as const,
  picks: VALID_PLAYOFF_PICKS,
  submitted_at: '2024-01-01T12:00:00.000Z',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(params: Record<string, string>, body: unknown): APIGatewayProxyEventV2 {
  return {
    pathParameters: params,
    body: JSON.stringify(body),
    headers: { authorization: 'Bearer mock-token' },
    isBase64Encoded: false,
    requestContext: { http: { method: 'PUT', path: '/submissions/2024/2/1' } },
  } as unknown as APIGatewayProxyEventV2;
}

async function invoke(params: Record<string, string>, body: unknown) {
  return await (handler as (e: APIGatewayProxyEventV2) => Promise<APIGatewayProxyStructuredResultV2>)(
    makeEvent(params, body),
  );
}

function body(res: APIGatewayProxyStructuredResultV2) {
  return JSON.parse(res.body as string) as Record<string, unknown>;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('submissions-put handler', () => {
  beforeEach(() => {
    mockGetWeekMeta.mockResolvedValue(OPEN_META);
    mockSaveUserPicks.mockResolvedValue('saved');
    mockGetWeekGames.mockResolvedValue([{ game_id: 'KC-BAL', include_in_rank: true }]);
    mockGetGamesByWeek.mockResolvedValue([
      { game_id: 'KC-BAL', home: 'BAL', away: 'KC', start_time: OPEN_META.submission_closes_at },
    ]);
    mockGetUserWeekPicks.mockResolvedValue(null);
    mockBuildRegularSeasonPicksItem.mockImplementation((...args) => ({ ...REGULAR_PICKS_ITEM, picks: args[4] }));
    mockBuildPlayoffPicksItem.mockReturnValue(PLAYOFF_PICKS_ITEM);
  });

  afterEach(() => {
    vi.useRealTimers();
    mockUser.isActive = true;
    mockUser.isPlayer = true;
    vi.clearAllMocks();
  });

  // ── Path parameter validation ─────────────────────────────────────────────

  it('returns 400 when path parameters are missing', async () => {
    const res = await invoke({}, { kind: 'regular', picks: VALID_REGULAR_PICKS });
    expect(res.statusCode).toBe(400);
    expect(body(res).error).toMatch(/[Mm]issing/);
  });

  it('returns 400 when year is missing', async () => {
    const res = await invoke({ seasonType: '2', week: '1' }, { kind: 'regular', picks: VALID_REGULAR_PICKS });
    expect(res.statusCode).toBe(400);
  });

  // ── Week meta / deadline checks ───────────────────────────────────────────

  it('returns 404 when the week meta does not exist', async () => {
    mockGetWeekMeta.mockResolvedValue(null);
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(404);
    expect(body(res).error).toMatch(/[Nn]ot found/);
  });

  it('returns 409 when the submission window has closed', async () => {
    mockGetWeekMeta.mockResolvedValue(CLOSED_META);
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(409);
    expect(body(res).error).toMatch(/[Cc]losed/);
    expect(body(res).closes_at).toBe(CLOSED_META.submission_closes_at);
  });

  it('rejects a submission that names another player', async () => {
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS, userId: 'different-player' },
    );
    expect(res.statusCode).toBe(400);
    expect(mockSaveUserPicks).not.toHaveBeenCalled();
  });

  it.each(['rank', 'file'])('keeps %s picks locked after ESPN lists a later kickoff', async (type) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const firstKickoff = Date.parse('2024-09-01T18:00:00Z');
    vi.setSystemTime(firstKickoff + 600_000);
    const game = { game_id: 'KC-BAL', away: 'KC', home: 'BAL' };
    mockGetWeekGames.mockResolvedValue([{ game_id: game.game_id, [`include_in_${type}`]: true }]);
    mockGetGamesByWeek.mockResolvedValue([
      { ...game, start_time: new Date(firstKickoff).toISOString() },
      { ...game, start_time: new Date(firstKickoff + 86_400_000).toISOString() },
    ]);
    const picks =
      type === 'rank' ? VALID_REGULAR_PICKS : { rankedPicks: [], filedPicks: VALID_REGULAR_PICKS.rankedPicks };
    const res = await invoke({ year: '2024', seasonType: '2', week: '1' }, { kind: 'regular', picks });
    expect(res.statusCode).toBe(409);
    expect(mockSaveUserPicks).not.toHaveBeenCalled();
  });

  it('rechecks the deadline before retrying a conflicting write', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const cutoff = Date.parse(CLOSED_META.submission_closes_at) + 600_000;
    vi.setSystemTime(cutoff - 1);
    mockGetWeekMeta.mockResolvedValue(CLOSED_META);
    mockSaveUserPicks.mockImplementationOnce(async () => {
      vi.setSystemTime(cutoff);
      return 'conflict';
    });
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(409);
    expect(mockSaveUserPicks).toHaveBeenCalledTimes(1);
  });

  it('allows submission when submission_closes_at is in the future', async () => {
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(200);
  });

  it.each([
    [0, 200],
    [599_999, 200],
    [600_000, 409],
  ])('handles a Rank submission %i ms after close with status %i', async (elapsed, status) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(CLOSED_META.submission_closes_at) + elapsed);
    mockGetWeekMeta.mockResolvedValue(CLOSED_META);
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(status);
    expect(mockSaveUserPicks).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it('returns 409 when submission_opens_at is in the future', async () => {
    mockGetWeekMeta.mockResolvedValue(NOT_YET_OPEN_META);
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(409);
    expect(body(res).error).toMatch(/not opened yet/);
    expect(body(res).opens_at).toBe(NOT_YET_OPEN_META.submission_opens_at);
  });

  it('allows submission when submission_opens_at is null', async () => {
    mockGetWeekMeta.mockResolvedValue(NULL_OPENS_AT_META);
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(200);
  });

  it('allows submission when submission_opens_at is in the past', async () => {
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(200);
  });

  it('looks up the week meta with the correct table name and path params', async () => {
    await invoke({ year: '2024', seasonType: '2', week: '1' }, { kind: 'regular', picks: VALID_REGULAR_PICKS });
    expect(mockGetWeekMeta).toHaveBeenCalledWith('test-schedules', '2024', '2', '1', true);
  });

  // ── Body validation ───────────────────────────────────────────────────────

  it('returns 400 for invalid JSON body', async () => {
    const event = {
      pathParameters: { year: '2024', seasonType: '2', week: '1' },
      body: 'not-json',
      headers: { authorization: 'Bearer mock-token' },
      isBase64Encoded: false,
      requestContext: { http: { method: 'PUT', path: '/submissions/2024/2/1' } },
    } as unknown as APIGatewayProxyEventV2;
    const res = await (handler as (e: APIGatewayProxyEventV2) => Promise<APIGatewayProxyStructuredResultV2>)(event);
    expect(res.statusCode).toBe(400);
    expect(body(res).error).toMatch(/[Ii]nvalid JSON/);
  });

  it('returns 400 when body is missing "kind"', async () => {
    const res = await invoke({ year: '2024', seasonType: '2', week: '1' }, { picks: VALID_REGULAR_PICKS });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when body is missing "picks"', async () => {
    const res = await invoke({ year: '2024', seasonType: '2', week: '1' }, { kind: 'regular' });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 when kind is not "regular" or "playoff"', async () => {
    const res = await invoke({ year: '2024', seasonType: '2', week: '1' }, { kind: 'unknown', picks: {} });
    expect(res.statusCode).toBe(400);
    expect(body(res).error).toMatch(/"regular" or "playoff"/);
  });

  // ── Regular season picks ──────────────────────────────────────────────────

  it.each([
    ['2', 'regular', VALID_REGULAR_PICKS],
    ['3', 'playoff', VALID_PLAYOFF_PICKS],
  ])('rejects an inactive player submitting season type %s picks', async (seasonType, kind, picks) => {
    mockUser.isActive = false;
    const res = await invoke({ year: '2024', seasonType, week: '1' }, { kind, picks });
    expect(res.statusCode).toBe(403);
    expect(body(res).error).toMatch(/inactive/i);
    expect(mockSaveUserPicks).not.toHaveBeenCalled();
  });

  it('rejects a regular-season write if the player became inactive after opening the form', async () => {
    mockSaveUserPicks.mockResolvedValueOnce('inactive');
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(403);
    expect(mockSaveUserPicks).toHaveBeenCalledTimes(1);
  });

  it('returns 200 and the picks item for valid regular season picks', async () => {
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: VALID_REGULAR_PICKS },
    );
    expect(res.statusCode).toBe(200);
    expect(body(res).picks).toMatchObject({ kind: 'regular' });
  });

  it('returns 422 for invalid regular season picks', async () => {
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      { kind: 'regular', picks: { rankedPicks: [{ gameId: 'KC-BAL' }], filedPicks: [] } },
    );
    expect(res.statusCode).toBe(422);
    expect(body(res).error).toMatch(/[Ii]nvalid/);
  });

  it('conditionally writes regular picks using the current record version', async () => {
    await invoke({ year: '2024', seasonType: '2', week: '1' }, { kind: 'regular', picks: VALID_REGULAR_PICKS });
    expect(mockSaveUserPicks).toHaveBeenCalledWith(
      'test-picks',
      'test-users',
      expect.objectContaining({ picks: VALID_REGULAR_PICKS }),
      undefined,
      { tableName: 'test-schedules', version: undefined },
    );
  });

  it('requires a fresh Rank submission for the current lineup version', async () => {
    mockGetWeekMeta.mockResolvedValue({
      ...OPEN_META,
      rank_lineup_version: 'lineup-2',
      schedule_config_version: 'week-2',
    });
    const params = { year: '2024', seasonType: '2', week: '1' };
    expect((await invoke(params, { kind: 'regular', picks: VALID_REGULAR_PICKS })).statusCode).toBe(409);
    expect(mockSaveUserPicks).not.toHaveBeenCalled();

    const picks = { ...VALID_REGULAR_PICKS, rankLineupVersion: 'lineup-2' };
    expect((await invoke(params, { kind: 'regular', picks })).statusCode).toBe(200);
    expect(mockSaveUserPicks).toHaveBeenCalledWith(
      'test-picks',
      'test-users',
      expect.objectContaining({ picks }),
      undefined,
      { tableName: 'test-schedules', version: 'week-2' },
    );
  });

  it('does not turn an older Rank submission into a current one when saving File picks', async () => {
    mockGetWeekMeta.mockResolvedValue({ ...OPEN_META, rank_lineup_version: 'lineup-2' });
    mockGetWeekGames.mockResolvedValue([{ game_id: 'KC-BAL', include_in_file: true }]);
    mockGetUserWeekPicks.mockResolvedValue({
      ...REGULAR_PICKS_ITEM,
      picks: { ...VALID_REGULAR_PICKS, rankLineupVersion: 'lineup-1' },
    });
    const res = await invoke(
      { year: '2024', seasonType: '2', week: '1' },
      {
        kind: 'regular',
        picks: { rankedPicks: [], filedPicks: [{ gameId: 'KC-BAL', winner: 'KC' }], rankLineupVersion: 'lineup-2' },
      },
    );
    expect(res.statusCode).toBe(200);
    expect(body(res).picks).toMatchObject({
      picks: { rankLineupVersion: 'lineup-1', filedPicks: [{ gameId: 'KC-BAL' }] },
    });
  });

  it('accepts a first File-only submission after Rank closes and rejects a started File game', async () => {
    mockGetWeekMeta.mockResolvedValue(CLOSED_META);
    mockGetWeekGames.mockResolvedValue([
      { game_id: 'KC-BAL', include_in_rank: true },
      { game_id: 'NYG-PHI', include_in_file: true },
      { game_id: 'BUF-NE', include_in_file: true },
    ]);
    mockGetGamesByWeek.mockResolvedValue([
      { game_id: 'KC-BAL', away: 'KC', home: 'BAL', start_time: CLOSED_META.submission_closes_at },
      { game_id: 'NYG-PHI', away: 'NYG', home: 'PHI', start_time: OPEN_META.submission_closes_at },
      { game_id: 'BUF-NE', away: 'BUF', home: 'NE', start_time: CLOSED_META.submission_closes_at },
    ]);
    const params = { year: '2024', seasonType: '2', week: '1' };
    const filePick = { gameId: 'NYG-PHI', winner: 'PHI' };
    const first = await invoke(params, { kind: 'regular', picks: { rankedPicks: [], filedPicks: [filePick] } });
    expect(first.statusCode).toBe(200);
    expect(body(first).picks).toMatchObject({ picks: { rankedPicks: [], filedPicks: [filePick] } });

    const late = await invoke(params, {
      kind: 'regular',
      picks: { rankedPicks: [], filedPicks: [{ gameId: 'BUF-NE', winner: 'BUF' }] },
    });
    expect(late.statusCode).toBe(409);
  });

  it('accepts File picks until ten minutes after that game kicks off', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fileKickoff = Date.parse('2020-01-02T00:00:00.000Z');
    mockGetWeekMeta.mockResolvedValue(CLOSED_META);
    mockGetWeekGames.mockResolvedValue([{ game_id: 'NYG-PHI', include_in_file: true }]);
    mockGetGamesByWeek.mockResolvedValue([
      { game_id: 'NYG-PHI', away: 'NYG', home: 'PHI', start_time: new Date(fileKickoff).toISOString() },
    ]);
    const params = { year: '2024', seasonType: '2', week: '1' };
    const submission = {
      kind: 'regular',
      picks: { rankedPicks: [], filedPicks: [{ gameId: 'NYG-PHI', winner: 'PHI' }] },
    };
    vi.setSystemTime(fileKickoff + 599_999);
    expect((await invoke(params, submission)).statusCode).toBe(200);
    vi.setSystemTime(fileKickoff + 600_000);
    expect((await invoke(params, submission)).statusCode).toBe(409);
    expect(mockSaveUserPicks).toHaveBeenCalledTimes(1);
  });

  it('preserves Rank and locked File picks during a late File update, including on a write retry', async () => {
    mockGetWeekMeta.mockResolvedValue(CLOSED_META);
    mockGetWeekGames.mockResolvedValue([
      { game_id: 'KC-BAL', include_in_rank: true },
      { game_id: 'BUF-NE', include_in_file: true },
      { game_id: 'NYG-PHI', include_in_file: true },
    ]);
    mockGetGamesByWeek.mockResolvedValue([
      { game_id: 'KC-BAL', away: 'KC', home: 'BAL', start_time: CLOSED_META.submission_closes_at },
      { game_id: 'BUF-NE', away: 'BUF', home: 'NE', start_time: CLOSED_META.submission_closes_at },
      { game_id: 'NYG-PHI', away: 'NYG', home: 'PHI', start_time: OPEN_META.submission_closes_at },
    ]);
    const lockedPick = { gameId: 'BUF-NE', winner: 'NE' };
    const current = { ...REGULAR_PICKS_ITEM, picks: { ...VALID_REGULAR_PICKS, filedPicks: [lockedPick] } };
    mockGetUserWeekPicks.mockResolvedValueOnce(REGULAR_PICKS_ITEM).mockResolvedValueOnce(current);
    mockSaveUserPicks.mockResolvedValueOnce('conflict');
    const newPick = { gameId: 'NYG-PHI', winner: 'PHI' };
    const params = { year: '2024', seasonType: '2', week: '1' };
    const response = await invoke(params, { kind: 'regular', picks: { rankedPicks: [], filedPicks: [newPick] } });
    expect(response.statusCode).toBe(200);
    expect(body(response).picks).toMatchObject({
      picks: {
        rankedPicks: VALID_REGULAR_PICKS.rankedPicks,
        filedPicks: [lockedPick, newPick],
      },
    });
    expect(mockGetUserWeekPicks).toHaveBeenCalledTimes(2);
    mockGetUserWeekPicks.mockResolvedValue(current);
    const overwrite = await invoke(params, {
      kind: 'regular',
      picks: {
        rankedPicks: [{ gameId: 'KC-BAL', winner: 'BAL' }],
        filedPicks: [newPick],
      },
    });
    expect(overwrite.statusCode).toBe(409);
  });

  // ── Playoff picks ─────────────────────────────────────────────────────────

  describe('playoff submissions', () => {
    const game: PlayoffGame = {
      gameId: 'g1',
      matchup: ['KC', 'BAL'],
      homeSpread: -3.5,
      startsAt: OPEN_META.submission_closes_at,
      score: null,
    };
    beforeEach(() => {
      mockGetWeekMeta.mockResolvedValue({ ...OPEN_META, kind: 'playoff' });
      mockBudget.mockResolvedValue({ status: 'ready', balance: 50 });
      mockPlayoffGames.mockResolvedValue([game]);
    });

    it('returns 200 and the picks item for valid playoff picks', async () => {
      const res = await invoke(
        { year: '2024', seasonType: '3', week: '1' },
        { kind: 'playoff', picks: VALID_PLAYOFF_PICKS },
      );
      expect(res.statusCode).toBe(200);
      expect(body(res).picks).toMatchObject({ kind: 'playoff' });
    });

    it('returns 422 for invalid playoff picks', async () => {
      const res = await invoke(
        { year: '2024', seasonType: '3', week: '1' },
        { kind: 'playoff', picks: { straightBets: 'not-an-array', parlayBet: null } },
      );
      expect(res.statusCode).toBe(422);
      expect(body(res).error).toMatch(/[Ii]nvalid/);
    });

    it('saves playoff picks using the picks and users tables', async () => {
      await invoke({ year: '2024', seasonType: '3', week: '1' }, { kind: 'playoff', picks: VALID_PLAYOFF_PICKS });
      expect(mockSaveUserPicks).toHaveBeenCalledWith('test-picks', 'test-users', PLAYOFF_PICKS_ITEM);
    });

    it('rejects a playoff write if the player became inactive after opening the form', async () => {
      mockSaveUserPicks.mockResolvedValueOnce('inactive');
      const res = await invoke(
        { year: '2024', seasonType: '3', week: '1' },
        { kind: 'playoff', picks: VALID_PLAYOFF_PICKS },
      );
      expect(res.statusCode).toBe(403);
      expect(mockSaveUserPicks).toHaveBeenCalledTimes(1);
    });

    it('persists picks for a non-player using their test budget', async () => {
      mockUser.isPlayer = false;
      const res = await invoke(
        { year: '2024', seasonType: '3', week: '1' },
        { kind: 'playoff', picks: VALID_PLAYOFF_PICKS },
      );
      expect(res.statusCode).toBe(200);
      expect(mockBudget).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isPlayer: false }),
        expect.any(Number),
      );
      expect(mockSaveUserPicks).toHaveBeenCalledWith('test-picks', 'test-users', PLAYOFF_PICKS_ITEM);
    });

    it('rejects wagers over the round budget', async () => {
      mockBudget.mockResolvedValue({ status: 'ready', balance: 9 });
      const res = await invoke(
        { year: '2024', seasonType: '3', week: '1' },
        { kind: 'playoff', picks: VALID_PLAYOFF_PICKS },
      );
      expect(res.statusCode).toBe(422);
      expect(body(res).error).toMatch(/exceed/);
      expect(mockSaveUserPicks).not.toHaveBeenCalled();
    });

    it('uses the first actual kickoff when the published deadline is later', async () => {
      mockPlayoffGames.mockResolvedValue([{ ...game, startsAt: CLOSED_META.submission_closes_at }]);
      const res = await invoke(
        { year: '2024', seasonType: '3', week: '1' },
        { kind: 'playoff', picks: VALID_PLAYOFF_PICKS },
      );
      expect(res.statusCode).toBe(409);
      expect(mockSaveUserPicks).not.toHaveBeenCalled();
    });

    it.each(['published deadline', 'first kickoff'])('allows ten minutes of grace from the %s', async (deadline) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      if (deadline === 'published deadline') {
        mockGetWeekMeta.mockResolvedValue({ ...CLOSED_META, kind: 'playoff' });
      } else {
        mockPlayoffGames.mockResolvedValue([{ ...game, startsAt: CLOSED_META.submission_closes_at }]);
      }
      const closesAt = Date.parse(CLOSED_META.submission_closes_at);
      const params = { year: '2024', seasonType: '3', week: '1' };
      const submission = { kind: 'playoff', picks: VALID_PLAYOFF_PICKS };
      vi.setSystemTime(closesAt + 599_999);
      expect((await invoke(params, submission)).statusCode).toBe(200);
      vi.setSystemTime(closesAt + 600_000);
      expect((await invoke(params, submission)).statusCode).toBe(409);
      expect(mockSaveUserPicks).toHaveBeenCalledTimes(1);
    });

    it('rejects teams outside the locked matchup', async () => {
      const picks = { ...VALID_PLAYOFF_PICKS, straightBets: [{ gameId: 'g1', winner: 'PHI', amount: 10 }] };
      const res = await invoke({ year: '2024', seasonType: '3', week: '1' }, { kind: 'playoff', picks });
      expect(res.statusCode).toBe(422);
      expect(mockSaveUserPicks).not.toHaveBeenCalled();
    });

    it('waits for the prior round to settle', async () => {
      mockBudget.mockResolvedValue({ status: 'previous-round' });
      const res = await invoke(
        { year: '2024', seasonType: '3', week: '1' },
        { kind: 'playoff', picks: VALID_PLAYOFF_PICKS },
      );
      expect(res.statusCode).toBe(409);
      expect(mockSaveUserPicks).not.toHaveBeenCalled();
    });
  });
});
