import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SeasonLeaderboardResponseSchema, WeeklyResultsResponseSchema } from '@/types/results';
import { handler } from './results-get';
import { handler as seasonHandler } from './season-results-get';

const mocks = vi.hoisted(() => ({
  getWeekMeta: vi.fn(),
  getWeekGames: vi.fn(),
  listSeasonWeekMetas: vi.fn(),
  getGamesByWeek: vi.fn(),
  getAllUsersWeekPicks: vi.fn(),
  getAllUsers: vi.fn(),
}));

vi.mock('sst', () => ({
  Resource: {
    SchedulesTable: { name: 'schedules' },
    EspnGames: { name: 'espn' },
    PicksTable: { name: 'picks' },
    UsersTable: { name: 'users' },
  },
}));
vi.mock('../../db/schedules/schedules', () => ({
  getWeekMeta: mocks.getWeekMeta,
  getWeekGames: mocks.getWeekGames,
  listSeasonWeekMetas: mocks.listSeasonWeekMetas,
}));
vi.mock('../../db/espn/reads', () => ({ getGamesByWeek: mocks.getGamesByWeek }));
vi.mock('../../db/picks/picks', () => ({ getAllUsersWeekPicks: mocks.getAllUsersWeekPicks }));
vi.mock('../../db/users/users', () => ({ getAllUsers: mocks.getAllUsers }));
vi.mock('../../utils/auth/cognito-auth', () => ({
  withAuth:
    (callback: (event: APIGatewayProxyEventV2, user: { isPlayer: boolean }) => Promise<unknown>) =>
    (event: APIGatewayProxyEventV2) =>
      callback(event, { isPlayer: true }),
}));

async function getResults(season = false) {
  const path = season ? '/results/2025' : '/results/2025/13';
  const routeKey = season ? 'GET /results/{year}' : 'GET /results/{year}/{week}';
  const event: APIGatewayProxyEventV2 = {
    version: '2.0',
    routeKey,
    rawPath: path,
    rawQueryString: '',
    headers: {},
    isBase64Encoded: false,
    pathParameters: season ? { year: '2025' } : { year: '2025', week: '13' },
    requestContext: {
      accountId: 'test-account',
      apiId: 'test-api',
      domainName: 'example.test',
      domainPrefix: 'test',
      http: { method: 'GET', path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'Vitest' },
      requestId: 'test-request',
      routeKey,
      stage: '$default',
      time: '',
      timeEpoch: 0,
    },
  };
  return (await (season ? seasonHandler : handler)(event)) as APIGatewayProxyStructuredResultV2;
}

describe('weekly results', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const holidayWeek = {
      year: '2025',
      season_type: '2',
      week: '13',
      is_published: true,
      submission_closes_at: '2025-11-27T17:30:00Z',
    };
    mocks.getWeekMeta.mockResolvedValue(holidayWeek);
    mocks.listSeasonWeekMetas.mockResolvedValue([
      { ...holidayWeek, week: '12', is_published: false, submission_closes_at: '2025-11-23T18:00:00Z' },
      holidayWeek,
      { ...holidayWeek, week: '14', submission_closes_at: '2025-12-07T18:00:00Z' },
    ]);
    mocks.getWeekGames.mockResolvedValue([
      { game_id: 'sunday', include_in_rank: true },
      { game_id: 'monday', include_in_file: true },
      { game_id: 'thursday', include_in_file: true, special_tag: 'thanksgiving' },
    ]);
    mocks.getGamesByWeek.mockResolvedValue([
      { game_id: 'sunday', start_time: '2025-11-30T18:00:00Z', away: 'KC', home: 'BAL' },
      { game_id: 'monday', start_time: '2025-12-02T01:00:00Z', away: 'NE', home: 'BUF' },
      {
        game_id: 'thursday',
        start_time: '2025-11-27T17:30:00Z',
        away: 'GB',
        home: 'DET',
        completed: true,
        winner: 'away',
      },
    ]);
    mocks.getAllUsersWeekPicks.mockResolvedValue([
      {
        kind: 'regular',
        userId: 'p1',
        picks: {
          rankedPicks: [{ gameId: 'sunday', winner: 'BAL' }],
          filedPicks: [
            { gameId: 'monday', winner: 'BUF' },
            { gameId: 'thursday', winner: 'GB' },
          ],
        },
      },
    ]);
    mocks.getAllUsers.mockResolvedValue([{ id: 'p1', username: 'Player' }]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('does not load picks before the first deadline', async () => {
    vi.setSystemTime(new Date('2025-11-27T17:29:59Z'));
    expect((await getResults()).statusCode).toBe(404);
    expect(mocks.getAllUsersWeekPicks).not.toHaveBeenCalled();
  });

  it('reveals Rank at Sunday kickoff and File picks at their own kickoffs', async () => {
    vi.setSystemTime(new Date('2025-11-28T18:00:00Z'));
    const holiday = await getResults();
    expect(holiday.statusCode).toBe(200);
    const holidayScores = WeeklyResultsResponseSchema.parse(JSON.parse(holiday.body ?? ''));
    expect(holidayScores).toMatchObject({
      rankVisible: false,
      players: [{ name: 'Player', rankedPicks: [], filedPicks: [{ gameId: 'thursday' }], fileWins: 1 }],
    });

    vi.setSystemTime(new Date('2025-11-30T18:00:00Z'));
    const sunday = await getResults();
    const sundayScores = WeeklyResultsResponseSchema.parse(JSON.parse(sunday.body ?? ''));
    expect(sundayScores).toMatchObject({
      rankVisible: true,
      players: [
        {
          rankedPicks: [{ gameId: 'sunday', status: 'undecided' }],
          filedPicks: [{ gameId: 'thursday' }],
          rankPoints: 0,
        },
      ],
    });
  });

  it('builds season standings from published weeks, including live points and shared places', async () => {
    vi.setSystemTime(new Date('2025-11-30T22:00:00Z'));
    mocks.getGamesByWeek.mockResolvedValue([
      { game_id: 'sunday', away: 'KC', home: 'BAL', completed: true, winner: 'home' },
      { game_id: 'monday', away: 'NE', home: 'BUF', start_time: '2025-12-02T01:00:00Z' },
    ]);
    mocks.getAllUsersWeekPicks.mockResolvedValue(
      ['BAL', 'BAL', 'KC'].map((winner, index) => ({
        kind: 'regular',
        userId: `p${index + 1}`,
        archived_username: index === 1 ? 'WorkbookHandle' : undefined,
        picks: { rankedPicks: [{ gameId: 'sunday', winner }], filedPicks: [{ gameId: 'monday', winner: 'BUF' }] },
      })),
    );
    const response = await getResults(true);
    expect(response.statusCode).toBe(200);
    expect(mocks.getAllUsersWeekPicks).toHaveBeenCalledExactlyOnceWith('picks', '2025', '2', '13');
    expect(SeasonLeaderboardResponseSchema.parse(JSON.parse(response.body ?? ''))).toMatchObject({
      players: [
        { name: 'Player', place: 1, rankPoints: 41, fileWins: 0, openingPlayoffBucks: 300 },
        { name: 'WorkbookHandle', place: 1, rankPoints: 41, fileWins: 0, openingPlayoffBucks: 300 },
        { name: 'p3', place: 3, rankPoints: 0, fileWins: 0, openingPlayoffBucks: 0 },
      ],
    });
  });
});
