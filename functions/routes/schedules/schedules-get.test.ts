import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mocks (hoisted before imports) ───────────────────────────────────────────

const { mockUser, mockGetWeekSchedule, mockGetGamesByWeek } = vi.hoisted(() => ({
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
  mockGetWeekSchedule: vi.fn(),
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
  withAuth: (handler: (event: unknown, user: typeof mockUser) => Promise<unknown>) => (event: unknown) =>
    handler(event, mockUser),
}));

vi.mock('../../db/schedules/schedules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../db/schedules/schedules')>()),
  getWeekSchedule: mockGetWeekSchedule,
}));

vi.mock('../../db/espn/reads', () => ({
  getGamesByWeek: mockGetGamesByWeek,
}));

import { handler } from './schedules-get';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const publishedMeta = {
  pk: 'SEASON#2024#TYPE#2#WEEK#1',
  sk: 'META' as const,
  gsi1pk: 'SEASON#2024#TYPE#2',
  gsi1sk: 'WEEK#1#META',
  year: '2024',
  season_type: '2',
  week: '1',
  kind: 'regular' as const,
  is_published: true,
  submission_opens_at: '2024-09-04T12:00:00.000Z',
  submission_closes_at: '2024-09-06T17:00:00.000Z',
};

const scheduleGame = {
  pk: 'SEASON#2024#TYPE#2#WEEK#1',
  sk: 'GAME#401547417',
  year: '2024',
  season_type: '2',
  week: '1',
  game_id: '401547417',
  include_in_rank: true,
  include_in_file: true,
};

const espnGame = {
  pk: 'SEASON#2024#TYPE#2#WEEK#1',
  sk: 'GAME#2024-09-06T00:20Z#401547417',
  game_id: '401547417',
  competition_id: '401547417',
  year: '2024',
  season_type: '2',
  week: '1',
  week_text: 'Week 1',
  start_time: '2024-09-06T00:20Z',
  home_team_id: '12',
  away_team_id: '1',
  home: 'KC',
  away: 'BAL',
  entity_type: 'espn_game',
  source_event_type: 'schedule_upsert' as const,
  espn_updated_at: '2024-09-06T00:00:00Z',
  ingested_at: '2024-09-06T00:00:01Z',
  gsi1pk: 'GAME#401547417',
  gsi1sk: 'GAME#401547417',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(params: Record<string, string>): APIGatewayProxyEventV2 {
  return {
    pathParameters: params,
    queryStringParameters: {},
    headers: { authorization: 'Bearer mock-token' },
    isBase64Encoded: false,
    requestContext: { http: { method: 'GET', path: '/schedules/year/type/week' } },
  } as unknown as APIGatewayProxyEventV2;
}

async function invoke(event: APIGatewayProxyEventV2) {
  return (await (handler as (e: APIGatewayProxyEventV2) => Promise<APIGatewayProxyResultV2>)(
    event,
  )) as APIGatewayProxyStructuredResultV2;
}

function body(res: APIGatewayProxyStructuredResultV2) {
  return JSON.parse(res.body as string) as Record<string, unknown>;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('schedules-get handler', () => {
  beforeEach(() => {
    mockGetWeekSchedule.mockResolvedValue({ meta: publishedMeta, games: [scheduleGame] });
    mockGetGamesByWeek.mockResolvedValue([espnGame]);
  });

  afterEach(() => {
    mockUser.isAdmin = true;
    vi.clearAllMocks();
  });

  it('returns 400 when path parameters are missing', async () => {
    const res = await invoke(makeEvent({}));
    expect(res.statusCode).toBe(400);
  });

  it('shows new ESPN games as unused for admins without adding them to the player lineup', async () => {
    const params = { year: '2024', seasonType: '2', week: '1' };
    mockGetGamesByWeek.mockResolvedValue([espnGame, { ...espnGame, game_id: 'new-game' }]);
    expect(body(await invoke(makeEvent(params))).games).toMatchObject([
      { game_id: scheduleGame.game_id },
      { game_id: 'new-game', include_in_rank: false, include_in_file: false },
    ]);
    mockUser.isAdmin = false;
    mockGetWeekSchedule.mockResolvedValue({ meta: publishedMeta, games: [scheduleGame] });
    expect(body(await invoke(makeEvent(params))).games).toHaveLength(1);
  });

  it('returns 404 when the week META does not exist', async () => {
    mockGetWeekSchedule.mockResolvedValue(null);
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '99' }));
    expect(res.statusCode).toBe(404);
  });

  it('returns 404 for non-admin users trying to view an unpublished week', async () => {
    mockUser.isAdmin = false;
    mockGetWeekSchedule.mockResolvedValue({ meta: { ...publishedMeta, is_published: false }, games: [scheduleGame] });
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }));
    expect(res.statusCode).toBe(404);
    expect(mockGetGamesByWeek).not.toHaveBeenCalled();
  });

  it('returns 200 with meta and enriched games for an admin', async () => {
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }));
    expect(res.statusCode).toBe(200);
    expect(body(res).meta).toMatchObject({ week: '1', kind: 'regular' });
    const games = body(res).games as Array<Record<string, unknown>>;
    expect(games).toHaveLength(1);
    expect(games[0]?.espn).toMatchObject({ game_id: '401547417', home: 'KC', away: 'BAL' });
  });

  it('sets espn = null for games with no matching ESPN record', async () => {
    mockGetGamesByWeek.mockResolvedValue([]);
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }));
    expect(res.statusCode).toBe(200);
    const games = body(res).games as Array<Record<string, unknown>>;
    expect(games[0]?.espn).toBeNull();
  });

  it('allows non-admin users to view published weeks', async () => {
    mockUser.isAdmin = false;
    const res = await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }));
    expect(res.statusCode).toBe(200);
  });

  it('loads the lineup and metadata together before enriching with ESPN data', async () => {
    await invoke(makeEvent({ year: '2024', seasonType: '2', week: '1' }));
    expect(mockGetWeekSchedule).toHaveBeenCalledExactlyOnceWith('test-schedules', '2024', '2', '1');
    expect(mockGetGamesByWeek).toHaveBeenCalledWith('test-espn', '2024', '2', '1');
  });
});
