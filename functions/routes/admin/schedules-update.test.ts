import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mocks (hoisted before imports) ───────────────────────────────────────────

const {
  mockUser,
  mockBuildMetaItem,
  mockBuildGameItem,
  mockUpdateWeek,
  mockGetWeekMeta,
  mockGetWeekGames,
  mockGetGamesByWeek,
} = vi.hoisted(() => ({
  mockUser: {
    id: 'user-1',
    email: 'admin@test.com',
    username: 'admin',
    firstName: 'Test',
    lastName: 'Admin',
    phone: null,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    isAdmin: true,
    isSystemAdmin: false,
    isActive: true,
    isVerified: true,
    isPlayer: false,
  },
  mockBuildMetaItem: vi.fn(),
  mockBuildGameItem: vi.fn(),
  mockUpdateWeek: vi.fn(),
  mockGetWeekMeta: vi.fn(),
  mockGetWeekGames: vi.fn(),
  mockGetGamesByWeek: vi.fn(),
}));

vi.mock('sst', () => ({
  Resource: {
    SchedulesTable: { name: 'test-schedules' },
    EspnGames: { name: 'test-espn' },
    UsersTable: { name: 'test-users' },
    UserPool: { id: 'test-pool' },
    WebClient: { id: 'test-client' },
  },
}));

vi.mock('../../utils/auth/cognito-auth', () => ({
  withAdmin: (handler: (event: unknown, user: typeof mockUser) => Promise<unknown>) => (event: unknown) =>
    mockUser.isAdmin
      ? handler(event, mockUser)
      : Promise.resolve({
          statusCode: 403,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Forbidden' }),
        }),
}));

vi.mock('../../db/schedules/schedules', () => ({
  buildMetaItem: mockBuildMetaItem,
  buildGameItem: mockBuildGameItem,
  updateWeek: mockUpdateWeek,
  getWeekMeta: mockGetWeekMeta,
  getWeekGames: mockGetWeekGames,
}));
vi.mock('../../db/espn/reads', () => ({ getGamesByWeek: mockGetGamesByWeek }));

const { mockSavePlayoffWeek } = vi.hoisted(() => ({ mockSavePlayoffWeek: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../db/schedules/playoffs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../db/schedules/playoffs')>()),
  savePlayoffWeek: mockSavePlayoffWeek,
}));

import { handler } from './schedules-update';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const regularBody = {
  meta: {
    is_published: false,
    submission_opens_at: '2024-09-04T12:00:00.000Z',
    submission_closes_at: '2024-09-06T17:00:00.000Z',
  },
  games: [{ game_id: '401547417', include_in_rank: true, include_in_file: true }],
};

const playoffBody = {
  meta: {
    is_published: false,
    submission_opens_at: null,
    submission_closes_at: '2024-01-13T18:30:00.000Z',
    round_name: 'Wild Card',
    allow_straight_bets: true,
    allow_parlay: false,
    parlay_leg_count: 2,
  },
  games: [{ game_id: '401547417', is_wagerable: true }],
};

const builtMeta = {
  pk: 'SEASON#2024#TYPE#2#WEEK#1',
  sk: 'META' as const,
  gsi1pk: 'SEASON#2024#TYPE#2',
  gsi1sk: 'WEEK#1#META',
  year: '2024',
  season_type: '2',
  week: '1',
  kind: 'regular' as const,
  is_published: false,
  submission_opens_at: '2024-09-04T12:00:00.000Z',
  submission_closes_at: '2024-09-06T17:00:00.000Z',
};

const builtGame = {
  pk: 'SEASON#2024#TYPE#2#WEEK#1',
  sk: 'GAME#401547417',
  year: '2024',
  season_type: '2',
  week: '1',
  game_id: '401547417',
  include_in_rank: true,
  include_in_file: true,
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(params: Record<string, string>, body: unknown): APIGatewayProxyEventV2 {
  return {
    pathParameters: params,
    queryStringParameters: {},
    body: JSON.stringify(body),
    headers: { authorization: 'Bearer mock-token', 'content-type': 'application/json' },
    isBase64Encoded: false,
    requestContext: { http: { method: 'PUT', path: '/admin/schedules' } },
  } as unknown as APIGatewayProxyEventV2;
}

async function invoke(event: APIGatewayProxyEventV2) {
  return (await (handler as (e: APIGatewayProxyEventV2) => Promise<APIGatewayProxyResultV2>)(
    event,
  )) as APIGatewayProxyStructuredResultV2;
}

function parseBody(res: APIGatewayProxyStructuredResultV2) {
  return JSON.parse(res.body as string) as Record<string, unknown>;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('schedules-update handler', () => {
  beforeEach(() => {
    mockGetWeekMeta.mockResolvedValue(builtMeta);
    mockGetWeekGames.mockResolvedValue([]);
    mockGetGamesByWeek.mockResolvedValue([]);
    mockBuildMetaItem.mockReturnValue(builtMeta);
    mockBuildGameItem.mockReturnValue(builtGame);
    mockUpdateWeek.mockResolvedValue(undefined);
  });

  afterEach(() => {
    mockUser.isAdmin = true;
    vi.clearAllMocks();
  });

  it('returns 403 for non-admin users', async () => {
    mockUser.isAdmin = false;
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }, regularBody));
    expect(res.statusCode).toBe(403);
  });

  it('returns 400 when path parameters are missing', async () => {
    const res = await invoke(makeEvent({}, regularBody));
    expect(res.statusCode).toBe(400);
  });

  it('returns 422 when the request body fails Zod validation', async () => {
    const res = await invoke(
      makeEvent({ year: '2024', seasonType: '2', week: '1' }, { meta: { is_published: 'not-a-bool' }, games: [] }),
    );
    expect(res.statusCode).toBe(422);
    expect(parseBody(res).error).toBe('Validation failed');
  });

  it('returns 404 when the week does not exist', async () => {
    mockGetWeekMeta.mockResolvedValue(null);
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '99' }, regularBody));
    expect(res.statusCode).toBe(404);
  });

  it('returns 200 on successful regular season update', async () => {
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }, regularBody));
    expect(res.statusCode).toBe(200);
    expect(parseBody(res).meta).toMatchObject({ kind: 'regular' });
  });

  it('calls getWeekMeta before updating to verify the week exists', async () => {
    await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }, regularBody));
    expect(mockGetWeekMeta).toHaveBeenCalledWith('test-schedules', '2024', '2', '1', true);
    expect(mockUpdateWeek).toHaveBeenCalledOnce();
  });

  it('calls updateWeek with the new meta and game items', async () => {
    await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }, regularBody));
    const [, passedMeta, passedGames] = mockUpdateWeek.mock.calls[0] as [
      string,
      typeof builtMeta,
      (typeof builtGame)[],
    ];
    expect(passedMeta).toEqual(builtMeta);
    expect(passedGames).toHaveLength(1);
  });

  it('returns 200 on successful playoff update', async () => {
    const playoffMeta = { ...builtMeta, season_type: '3', kind: 'playoff' as const };
    mockGetWeekMeta.mockResolvedValue(playoffMeta);
    mockBuildMetaItem.mockReturnValue(playoffMeta);
    const res = await invoke(makeEvent({ year: '2024', seasonType: '3', week: '1' }, playoffBody));
    expect(res.statusCode).toBe(200);
    expect(mockSavePlayoffWeek).toHaveBeenCalledOnce();
  });

  it('rejects edits to a published playoff line', async () => {
    const playoffMeta = { ...builtMeta, season_type: '3', kind: 'playoff' as const };
    mockGetWeekMeta.mockResolvedValue({ ...playoffMeta, is_published: true });
    mockBuildMetaItem.mockReturnValue(playoffMeta);
    const res = await invoke(makeEvent({ year: '2024', seasonType: '3', week: '1' }, playoffBody));
    expect(res.statusCode).toBe(409);
    expect(mockSavePlayoffWeek).not.toHaveBeenCalled();
  });

  it('keeps a regular season week published', async () => {
    mockGetWeekMeta.mockResolvedValue({ ...builtMeta, is_published: true });
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }, regularBody));
    expect(res.statusCode).toBe(409);
    expect(mockUpdateWeek).not.toHaveBeenCalled();
  });

  describe('published regular season edits', () => {
    const params = { year: '2024', seasonType: '2', week: '1' };
    const newGame = { ...builtGame, sk: 'GAME#new-game', game_id: 'new-game' };
    const prior = { ...builtMeta, is_published: true, rank_lineup_version: 'previous-lineup' };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2024-09-06T12:00:00Z'));
      mockGetWeekMeta.mockResolvedValue(prior);
      mockGetWeekGames.mockResolvedValue([builtGame]);
      mockGetGamesByWeek.mockResolvedValue([
        { game_id: builtGame.game_id, start_time: '2024-09-07T19:00:00Z' },
        { game_id: newGame.game_id, start_time: '2024-09-07T22:00:00Z' },
      ]);
    });
    afterEach(() => vi.useRealTimers());

    it('updates the close time without requiring new Rank picks', async () => {
      const next = { ...builtMeta, is_published: true, submission_closes_at: '2024-09-06T19:00:00.000Z' };
      mockBuildMetaItem.mockReturnValue(next);
      const res = await invoke(makeEvent(params, { ...regularBody, meta: next }));
      expect(res.statusCode).toBe(200);
      expect(parseBody(res).meta).toMatchObject({
        submission_closes_at: next.submission_closes_at,
        rank_lineup_version: 'previous-lineup',
      });
    });

    it('requires new Rank picks when a future game is added to Rank', async () => {
      const next = { ...prior };
      mockBuildMetaItem.mockReturnValue(next);
      mockBuildGameItem.mockReturnValueOnce(builtGame).mockReturnValueOnce(newGame);
      const res = await invoke(makeEvent(params, { meta: next, games: [builtGame, newGame] }));
      expect(res.statusCode).toBe(200);
      expect(parseBody(res).meta).toMatchObject({ rank_lineup_version: expect.any(String) });
      expect(parseBody(res).meta).not.toMatchObject({ rank_lineup_version: 'previous-lineup' });
    });

    it('allows adding a future File game after Rank closes without resetting Rank picks', async () => {
      vi.setSystemTime(new Date('2024-09-06T17:15:00Z'));
      const fileGame = { ...newGame, include_in_rank: false, include_in_file: true };
      mockBuildMetaItem.mockReturnValue({ ...prior });
      mockBuildGameItem.mockReturnValueOnce(builtGame).mockReturnValueOnce(fileGame);
      const res = await invoke(makeEvent(params, { meta: prior, games: [builtGame, fileGame] }));
      expect(res.statusCode).toBe(200);
      expect(parseBody(res).meta).toMatchObject({ rank_lineup_version: 'previous-lineup' });
    });

    it('does not reopen a closed Rank window or change its lineup', async () => {
      vi.setSystemTime(new Date('2024-09-06T17:10:00Z'));
      const next = { ...prior, submission_closes_at: '2024-09-06T19:00:00.000Z' };
      mockBuildMetaItem.mockReturnValue(next);
      mockBuildGameItem.mockReturnValueOnce(builtGame).mockReturnValueOnce(newGame);
      const res = await invoke(makeEvent(params, { meta: next, games: [builtGame, newGame] }));
      expect(res.statusCode).toBe(409);
      expect(mockUpdateWeek).not.toHaveBeenCalled();
    });
  });

  it('returns 500 on unexpected DynamoDB error', async () => {
    mockUpdateWeek.mockRejectedValueOnce(new Error('write failure'));
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }, regularBody));
    expect(res.statusCode).toBe(500);
  });
});
