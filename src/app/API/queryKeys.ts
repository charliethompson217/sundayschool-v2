export const keys = {
  profile: ['profile'] as const,
  signupStatus: ['signup-status'] as const,
  signupSettings: ['admin', 'signup-settings'] as const,
  users: ['admin', 'users'] as const,
  adminSubmissions: (year: string, seasonType: string, week: string) =>
    ['admin', 'submissions', year, seasonType, week] as const,
  schedules: ['schedules'] as const,
  scheduleWeeks: (year: string, seasonType: string) => ['schedules', 'weeks', year, seasonType] as const,
  publishedSchedules: ['schedules', 'published'] as const,
  fileDeadlines: (year: string) => ['schedules', 'file-deadlines', year] as const,
  weekDetail: (year: string, seasonType: string, week: string) =>
    ['schedules', 'detail', year, seasonType, week] as const,
  submissions: (userId: string | undefined, year: string, seasonType: string) =>
    ['submissions', userId, year, seasonType] as const,
  weeklyResults: (year: string, week: string) => ['results', year, 'weekly', week] as const,
  seasonLeaderboard: (year: string) => ['results', year, 'season'] as const,
  playoffResults: (year: string) => ['results', year, 'playoffs'] as const,
  pots: (year: string) => ['pots', year] as const,
  playoffBudgets: (year: string) => ['playoff-budgets', year] as const,
  playoffBudget: (year: string, userId: string | undefined, week: string) =>
    [...keys.playoffBudgets(year), userId, week] as const,
};
