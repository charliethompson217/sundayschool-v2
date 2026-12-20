import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  PlayoffResultsResponseSchema,
  PotsResponseSchema,
  SeasonLeaderboardResponseSchema,
  WeeklyResultsResponseSchema,
} from '@/types/results';
import type { WeekMetaRecord } from '@/types/schedules';
import { handler } from './results-get';
import { handler as seasonHandler } from './season-results-get';
import { handler as playoffHandler } from './playoff-results-get';
import { getPublicRound } from './playoff-season';
import { handler as potsHandler } from './pots-get';
import { handler as budgetHandler } from '../submissions/playoff-budget-get';

const mocks = vi.hoisted(() => ({
  getAllUsersSeasonPicks: vi.fn(),
  getWeekMeta: vi.fn(),
  getWeekGames: vi.fn(),
  listSeasonWeekMetas: vi.fn(),
  getGamesByWeek: vi.fn(),
  getAllUsersWeekPicks: vi.fn(),
  getAllUsers: vi.fn(),
  viewer: { id: 'p1', isPlayer: true, isAdmin: false, isActive: true },
}));

vi.mock('sst', () => ({
  Resource: {
    SchedulesTable: { name: 'schedules' },
    EspnGames: { name: 'espn' },
    PicksAccess: { name: 'picks' },
    UsersTable: { name: 'users' },
  },
}));
vi.mock('../../db/schedules/schedules', () => ({
  getWeekMeta: mocks.getWeekMeta,
  getWeekGames: mocks.getWeekGames,
  getWeekSchedule: async (table: string, year: string, seasonType: string, week: string) => {
    const weeks: WeekMetaRecord[] = await mocks.listSeasonWeekMetas.getMockImplementation()!(table, year, seasonType);
    const meta = weeks.find((item) => item.week === week);
    return meta ? { meta, games: await mocks.getWeekGames(table, year, seasonType, week, true) } : null;
  },
  listSeasonWeekMetas: mocks.listSeasonWeekMetas,
}));
vi.mock('../../db/espn/reads', () => ({
  getGamesByWeek: mocks.getGamesByWeek,
}));
vi.mock('../../db/picks/picks', () => ({
  getAllUsersWeekPicks: mocks.getAllUsersWeekPicks,
  getAllUsersSeasonPicks: mocks.getAllUsersSeasonPicks,
}));
vi.mock('../../db/users/users', () => ({ getAllUsers: mocks.getAllUsers }));
vi.mock('../../utils/auth/cognito-auth', () => ({
  withAuth:
    (callback: (event: APIGatewayProxyEventV2, user: typeof mocks.viewer) => Promise<unknown>) =>
    (event: APIGatewayProxyEventV2) =>
      callback(event, mocks.viewer),
}));

function makeEvent(path: string, pathParameters: Record<string, string>): APIGatewayProxyEventV2 {
  const routeKey = `GET ${path}`;
  const event: APIGatewayProxyEventV2 = {
    version: '2.0',
    routeKey,
    rawPath: path,
    rawQueryString: '',
    headers: {},
    isBase64Encoded: false,
    pathParameters,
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
  return event;
}

async function getResults(season = false) {
  const event = season
    ? makeEvent('/results/2025', { year: '2025' })
    : makeEvent('/results/2025/13', { year: '2025', week: '13' });
  return (await (season ? seasonHandler : handler)(event)) as APIGatewayProxyStructuredResultV2;
}

function mockSeasonReads(weeks: string[]) {
  mocks.getAllUsersSeasonPicks.mockImplementation(async (table, year, seasonType) => {
    const readWeek = mocks.getAllUsersWeekPicks.getMockImplementation()!;
    const records = await Promise.all(
      weeks.map(async (week) => {
        const rows = await readWeek(table, year, seasonType, week);
        return rows.map((row: object) => ({ ...row, week }));
      }),
    );
    return records.flat();
  });
}

describe('weekly results', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockSeasonReads(['12', '13', '14']);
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
    mocks.getAllUsers.mockResolvedValue([{ id: 'p1', username: 'Player', isPlayer: true }]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    mocks.viewer.isActive = true;
  });

  it('does not load picks before the first deadline', async () => {
    vi.setSystemTime(new Date('2025-11-27T17:29:59Z'));
    expect((await getResults()).statusCode).toBe(404);
    expect(mocks.getAllUsersWeekPicks).not.toHaveBeenCalled();
  });

  it('ignores superseded Rank picks while preserving File picks in results', async () => {
    vi.setSystemTime(new Date('2025-11-30T19:00:00Z'));
    const meta = await mocks.getWeekMeta();
    mocks.getWeekMeta.mockResolvedValue({ ...meta, rank_lineup_version: 'revised' });
    const response = await getResults();
    expect(response.statusCode).toBe(200);
    expect(WeeklyResultsResponseSchema.parse(JSON.parse(response.body ?? ''))).toMatchObject({
      rankVisible: true,
      players: [{ rankedPicks: [], filedPicks: [{ gameId: 'thursday' }] }],
    });
  });

  it('lets an inactive player see other players’ revealed picks and keeps inactive players’ saved picks in results', async () => {
    vi.setSystemTime(new Date('2025-11-28T18:00:00Z'));
    mocks.viewer.isActive = false;
    mocks.getAllUsers.mockResolvedValue([
      { id: 'p1', username: 'Player', isPlayer: true, isActive: false },
      { id: 'p2', username: 'Other player', isPlayer: true, isActive: true },
    ]);
    mocks.getAllUsersWeekPicks.mockResolvedValue(
      ['p1', 'p2'].map((userId) => ({
        kind: 'regular',
        userId,
        picks: { rankedPicks: [], filedPicks: [{ gameId: 'thursday', winner: 'GB' }] },
      })),
    );
    const response = await getResults();
    expect(response.statusCode).toBe(200);
    const { players } = WeeklyResultsResponseSchema.parse(JSON.parse(response.body ?? ''));
    expect(players).toMatchObject([
      { playerId: 'p1', fileWins: 1 },
      { playerId: 'p2', filedPicks: [{ gameId: 'thursday', winner: 'GB' }] },
    ]);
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

  it('keeps Rank and File picks private until their submission grace periods end', async () => {
    const deadline = '2025-11-27T17:30:00Z';
    mocks.getGamesByWeek.mockResolvedValue([
      { game_id: 'sunday', start_time: deadline, away: 'KC', home: 'BAL' },
      { game_id: 'thursday', start_time: deadline, away: 'GB', home: 'DET' },
    ]);

    vi.setSystemTime(new Date('2025-11-27T17:39:59.999Z'));
    const before = WeeklyResultsResponseSchema.parse(JSON.parse((await getResults()).body ?? ''));
    expect(before).toMatchObject({ rankVisible: false, players: [{ rankedPicks: [], filedPicks: [] }] });

    vi.setSystemTime(new Date('2025-11-27T17:40:00Z'));
    const after = WeeklyResultsResponseSchema.parse(JSON.parse((await getResults()).body ?? ''));
    expect(after).toMatchObject({
      rankVisible: true,
      players: [{ rankedPicks: [{ gameId: 'sunday' }], filedPicks: [{ gameId: 'thursday' }] }],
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
    mocks.getAllUsers.mockResolvedValue([
      { id: 'p1', username: 'Player', isPlayer: true },
      { id: 'p3', username: 'p3', isPlayer: true },
    ]);
    const response = await getResults(true);
    expect(response.statusCode).toBe(200);
    expect(mocks.getAllUsersSeasonPicks).toHaveBeenCalledExactlyOnceWith('picks', '2025', '2');
    expect(mocks.getAllUsersWeekPicks).not.toHaveBeenCalled();
    expect(SeasonLeaderboardResponseSchema.parse(JSON.parse(response.body ?? ''))).toMatchObject({
      players: [
        { name: 'Player', place: 1, rankPoints: 41, fileWins: 0, openingPlayoffBucks: 300 },
        { name: 'WorkbookHandle', place: 1, rankPoints: 41, fileWins: 0, openingPlayoffBucks: 300 },
        { name: 'p3', place: 3, rankPoints: 0, fileWins: 0, openingPlayoffBucks: 0 },
      ],
    });
  });

  it('excludes a non-player’s saved picks from weekly picks and scoring and the season standings', async () => {
    vi.setSystemTime(new Date('2025-11-30T18:00:00Z'));
    mocks.getAllUsers.mockResolvedValue([
      { id: 'p1', username: 'Player', isPlayer: true },
      { id: 'developer', username: 'Developer', isPlayer: false, isAdmin: true },
    ]);
    const submitted = [
      { kind: 'regular', userId: 'p1', picks: { rankedPicks: [{ gameId: 'sunday', winner: 'BAL' }], filedPicks: [] } },
      {
        kind: 'regular',
        userId: 'developer',
        archived_username: 'Developer',
        picks: {
          rankedPicks: [{ gameId: 'sunday', winner: 'KC' }],
          filedPicks: [{ gameId: 'thursday', winner: 'GB' }],
        },
      },
    ];
    mocks.getAllUsersWeekPicks.mockResolvedValue(submitted);

    for (const season of [false, true]) {
      const response = await getResults(season);
      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body ?? '').players.map((player: { playerId: string }) => player.playerId)).toEqual([
        'p1',
      ]);
    }
  });

  it('counts dues and awards missed Rank credit based on activity at the deadline', async () => {
    vi.setSystemTime(new Date('2025-11-30T22:00:00Z'));
    mocks.getGamesByWeek.mockResolvedValue([
      { game_id: 'sunday', away: 'KC', home: 'BAL', completed: true, winner: 'home' },
    ]);
    mocks.getAllUsers.mockResolvedValue([
      { id: 'p1', username: 'Player', isPlayer: true, isActive: true },
      {
        id: 'missed',
        username: 'Missed',
        isPlayer: true,
        isActive: false,
        activityChanges: [{ at: '2025-11-28T18:00:00Z', isActive: false }],
      },
      {
        id: 'inactive',
        username: 'Inactive',
        isPlayer: true,
        isActive: true,
        activityChanges: [{ at: '2025-11-28T18:00:00Z', isActive: true }],
      },
      { id: 'late', username: 'Late signup', isPlayer: true, isActive: true, createdAt: '2025-11-28T18:00:00Z' },
      { id: 'test', username: 'Test account', isPlayer: false, isActive: true },
    ]);
    const response = await getResults();
    expect(WeeklyResultsResponseSchema.parse(JSON.parse(response.body ?? ''))).toMatchObject({
      players: [
        { playerId: 'p1', rankPoints: 41, payout: 8.45 },
        { playerId: 'missed', missedRank: true, missedRankCredit: 41, place: null, payout: 0 },
      ],
    });
  });

  it('projects remaining weeks from active players and keeps past dues from players who dropped out', async () => {
    vi.setSystemTime(new Date('2025-09-10T18:00:00Z'));
    const first = {
      year: '2025',
      season_type: '2',
      week: '1',
      is_published: true,
      submission_closes_at: '2025-09-07T17:00:00Z',
    };
    mockSeasonReads(['1']);
    mocks.listSeasonWeekMetas.mockResolvedValue([
      first,
      { ...first, week: '2', submission_closes_at: '2025-09-14T17:00:00Z' },
      { ...first, week: '18', is_published: false, submission_closes_at: '2026-01-04T18:00:00Z' },
    ]);
    mocks.getWeekGames.mockResolvedValue([]);
    mocks.getGamesByWeek.mockResolvedValue([]);
    mocks.getAllUsersWeekPicks.mockResolvedValue([]);
    mocks.getAllUsers.mockResolvedValue([
      { id: 'p1', isPlayer: true, isActive: true },
      {
        id: 'dropped',
        isPlayer: true,
        isActive: false,
        activityChanges: [{ at: '2025-09-08T17:00:00Z', isActive: false }],
      },
      { id: 'test', isPlayer: false, isActive: true },
    ]);

    const response = (await potsHandler(
      makeEvent('/pots/2025', { year: '2025' }),
    )) as APIGatewayProxyStructuredResultV2;
    expect(PotsResponseSchema.parse(JSON.parse(response.body ?? ''))).toEqual({
      weekly: { week: '2', projected: true, total: 6.5, first: 4.23, second: 1.62, third: 0.65 },
      playoff: { amount: 28.5, projected: true },
    });
  });

  it('returns the archived 2025 dollar amounts and credits completely missed weeks without account rows', async () => {
    vi.setSystemTime(new Date('2026-02-18T18:00:00Z'));
    const fixture = JSON.parse(
      readFileSync(new URL('../../../tests/fixtures/2025-season.json', import.meta.url), 'utf8'),
    ) as {
      weeks: {
        week: number;
        participants: string[];
        dues: number;
        weeklyAwards: { playerId: string; amount: number }[];
        games: {
          gameId: string;
          matchup: [string, string];
          winner: string;
          gameType: string;
          holiday: string | null;
        }[];
        players: { playerId: string; picks: { rankedPicks: unknown[]; filedPicks: unknown[] } }[];
      }[];
      season: {
        playerId: string;
        rankPoints: number;
        weeklyPayout: number;
        seasonPayout: number;
        playoffPayout: number;
        totalPayout: number;
      }[];
    };
    const metas = fixture.weeks.map(({ week, participants, dues, weeklyAwards }) => ({
      year: '2025',
      season_type: '2',
      week: String(week),
      is_published: true,
      submission_closes_at: '2026-01-04T18:00:00Z',
      archived_scoring: {
        participants: participants.map((playerId) => ({ playerId, username: playerId })),
        dues,
        weeklyAwards,
        ...(week === 18 && {
          seasonAwards: fixture.season.map(({ playerId, seasonPayout }) => ({ playerId, amount: seasonPayout })),
          playoffAwards: fixture.season.map(({ playerId, playoffPayout }) => ({ playerId, amount: playoffPayout })),
        }),
      },
    }));
    const weekFixture = (week: string) => fixture.weeks[Number(week) - 1];
    mockSeasonReads(metas.map(({ week }) => week));
    mocks.getAllUsers.mockResolvedValue([]);
    mocks.listSeasonWeekMetas.mockResolvedValue(metas);
    mocks.getWeekMeta.mockResolvedValue(metas[11]);
    mocks.getWeekGames.mockImplementation(async (_table, _year, _type, week) =>
      weekFixture(week).games.map(({ gameId, gameType, holiday }) => ({
        game_id: gameId,
        include_in_rank: gameType === 'rank',
        include_in_file: gameType === 'file',
        special_tag: holiday,
      })),
    );
    mocks.getGamesByWeek.mockImplementation(async (_table, _year, _type, week) =>
      weekFixture(week).games.map(({ gameId, matchup: [away, home], winner }) => ({
        game_id: gameId,
        away,
        home,
        completed: true,
        winner: winner === 'TIE' ? 'tie' : winner === home ? 'home' : 'away',
      })),
    );
    mocks.getAllUsersWeekPicks.mockImplementation(async (_table, _year, _type, week) =>
      weekFixture(week)
        .players.filter(({ picks }) => picks.rankedPicks.length || picks.filedPicks.length)
        .map(({ playerId, picks }) => ({ userId: playerId, archived_username: playerId, kind: 'regular', picks })),
    );
    const weekly = (await handler(
      makeEvent('/results/2025/12', { year: '2025', week: '12' }),
    )) as APIGatewayProxyStructuredResultV2;
    const weekResults = WeeklyResultsResponseSchema.parse(JSON.parse(weekly.body ?? ''));
    expect(weekResults.players).toHaveLength(21);
    expect(weekResults.players.find(({ playerId }) => playerId === 'p6')).toMatchObject({
      missedRank: true,
      missedRankCredit: 43,
      payout: 0,
    });

    const response = await getResults(true);
    const season = SeasonLeaderboardResponseSchema.parse(JSON.parse(response.body ?? ''));
    expect(season.history.map(({ week }) => Number(week))).toEqual(fixture.weeks.map(({ week }) => week));
    expect(
      season.history.find(({ week }) => week === '12')?.players.find(({ playerId }) => playerId === 'p6'),
    ).toMatchObject({ rankPoints: null, creditedRankPoints: 43 });
    for (const expected of fixture.season) {
      const creditedPoints = season.history.reduce(
        (total, week) =>
          total + (week.players.find(({ playerId }) => playerId === expected.playerId)?.creditedRankPoints ?? 0),
        0,
      );
      expect(creditedPoints).toBe(expected.rankPoints);
      expect(season.players.find(({ playerId }) => playerId === expected.playerId)).toMatchObject({
        rankPoints: expected.rankPoints,
        weeklyPayout: expect.closeTo(expected.weeklyPayout, 6),
        seasonPayout: expected.seasonPayout,
        playoffPayout: expected.playoffPayout,
        totalPayout: expect.closeTo(expected.totalPayout, 6),
      });
    }
    expect(season.players.reduce((total, row) => total + row.totalPayout, 0)).toBeCloseTo(3800, 6);
    const pots = (await potsHandler(makeEvent('/pots/2025', { year: '2025' }))) as APIGatewayProxyStructuredResultV2;
    expect(PotsResponseSchema.parse(JSON.parse(pots.body ?? ''))).toEqual({
      weekly: { week: '18', projected: false, total: 136.5, first: 88.73, second: 34.12, third: 13.65 },
      playoff: { amount: 570, projected: false },
    });
  });
});

describe('playoff results and budgets', () => {
  const wildcard = {
    pk: 'SEASON#2025#TYPE#3#WEEK#1',
    sk: 'META',
    gsi1pk: 'SEASON#2025#TYPE#3',
    gsi1sk: 'WEEK#1#META',
    year: '2025',
    season_type: '3',
    week: '1',
    kind: 'playoff',
    is_published: true,
    submission_opens_at: null,
    submission_closes_at: '2026-01-10T18:00:00Z',
  } satisfies WeekMetaRecord;

  beforeEach(() => {
    mocks.getWeekMeta.mockResolvedValue(wildcard);
    mockSeasonReads(Array.from({ length: 18 }, (_, index) => String(index + 1)));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    Object.assign(mocks.viewer, { id: 'p1', isPlayer: true, isAdmin: false });
  });

  it('keeps playoff bets private until the grace period ends', async () => {
    mocks.getWeekGames.mockResolvedValue([
      { game_id: 'game', is_wagerable: true, home_spread: -3, wager_matchup: ['KC', 'BAL'] },
    ]);
    mocks.getGamesByWeek.mockResolvedValue([
      { game_id: 'game', away: 'KC', home: 'BAL', start_time: wildcard.submission_closes_at },
    ]);
    const bet = { gameId: 'game', winner: 'BAL', amount: 25 };
    mocks.getAllUsersWeekPicks.mockResolvedValue([
      { kind: 'playoff', userId: 'p1', picks: { straightBets: [bet], parlayBet: null } },
    ]);

    const cutoff = Date.parse('2026-01-10T18:10:00Z');
    const players = new Set(['p1']);
    const before = await getPublicRound(wildcard, 1, cutoff - 1, players);
    const after = await getPublicRound(wildcard, 1, cutoff, players);
    expect(before.submissions.get('p1')?.straightBets).toEqual([]);
    expect(after.submissions.get('p1')?.straightBets).toEqual([bet]);
  });

  it('keeps non-player regular and playoff picks out of opening balances and round results', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-11T18:00:00Z'));
    mocks.listSeasonWeekMetas.mockImplementation(async (_table, _year, seasonType) =>
      seasonType === '3'
        ? [wildcard]
        : Array.from({ length: 18 }, (_, index) => ({
            ...wildcard,
            kind: 'regular',
            season_type: '2',
            week: String(index + 1),
            submission_closes_at: '2026-01-04T18:00:00Z',
          })),
    );
    mocks.getWeekGames.mockImplementation(async (_table, _year, seasonType) =>
      seasonType === '3'
        ? [{ game_id: 'game', is_wagerable: true, home_spread: -3, wager_matchup: ['KC', 'BAL'] }]
        : [{ game_id: 'game', include_in_rank: true }],
    );
    mocks.getGamesByWeek.mockResolvedValue([
      {
        game_id: 'game',
        away: 'KC',
        home: 'BAL',
        start_time: '2026-01-10T18:00:00Z',
        completed: true,
        winner: 'home',
        away_score: 14,
        home_score: 21,
      },
    ]);
    mocks.getAllUsers.mockResolvedValue([
      { id: 'p1', username: 'Player', isPlayer: true },
      { id: 'developer', username: 'Developer', isPlayer: false },
    ]);
    mocks.getAllUsersWeekPicks.mockImplementation(async (_table, _year, seasonType) =>
      ['p1', 'developer'].map((userId) =>
        seasonType === '3'
          ? {
              kind: 'playoff',
              userId,
              picks: { straightBets: [{ gameId: 'game', winner: 'BAL', amount: 25 }], parlayBet: null },
            }
          : { kind: 'regular', userId, picks: { rankedPicks: [{ gameId: 'game', winner: 'BAL' }], filedPicks: [] } },
      ),
    );

    const response = (await playoffHandler(
      makeEvent('/playoffs/2025', { year: '2025' }),
    )) as APIGatewayProxyStructuredResultV2;
    expect(response.statusCode).toBe(200);
    const result = PlayoffResultsResponseSchema.parse(JSON.parse(response.body ?? ''));
    expect(result.players.map(({ playerId }) => playerId)).toEqual(['p1']);
    expect(result.rounds[0].players.map(({ playerId }) => playerId)).toEqual(['p1']);
    expect(result.players[0].openingBalance).toBe(5400);
  });

  it('provides a private test budget without reading any pool picks', async () => {
    Object.assign(mocks.viewer, { id: 'developer', isPlayer: false });
    const response = (await budgetHandler(
      makeEvent('/playoffs/2025/1/budget', { year: '2025', week: '1' }),
    )) as APIGatewayProxyStructuredResultV2;
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body ?? '')).toEqual({ status: 'ready', balance: 1000 });
    expect(mocks.getAllUsersWeekPicks).not.toHaveBeenCalled();
    expect(mocks.listSeasonWeekMetas).not.toHaveBeenCalled();
  });
});
