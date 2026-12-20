import { indexEspnGames, type EspnGameRecord } from './espn';
import { HolidaySchema, type RegularSeasonScoringGame } from './results';
import type { ScheduleGameRecord } from './schedules';
import type { GameType } from './submissions';
import { MatchupSchema } from './teams';

export function getRegularGameType(game: ScheduleGameRecord): GameType | null {
  if (game.include_in_rank) return 'rank';
  return game.include_in_file ? 'file' : null;
}

export function getRankGameIds(games: readonly Pick<ScheduleGameRecord, 'game_id' | 'include_in_rank'>[]) {
  return new Set(games.filter((game) => game.include_in_rank).map((game) => game.game_id));
}

export function getRegularSeasonGames(schedule: readonly ScheduleGameRecord[], espnGames: readonly EspnGameRecord[]) {
  const byId = indexEspnGames(espnGames);
  return schedule.flatMap((game) => {
    const gameType = getRegularGameType(game);
    if (!gameType) return [];
    const espn = byId.get(game.game_id);
    const matchup = MatchupSchema.safeParse([espn?.away, espn?.home]);
    const winner =
      espn?.completed && matchup.success
        ? espn.winner === 'tie'
          ? 'TIE'
          : espn.winner === 'home'
            ? matchup.data[1]
            : espn.winner === 'away'
              ? matchup.data[0]
              : null
        : null;
    const scoringGame: RegularSeasonScoringGame = {
      gameId: game.game_id,
      gameType,
      matchup: matchup.data ?? null,
      winner,
      holiday: HolidaySchema.safeParse(game.special_tag).data ?? null,
    };
    return [{ ...scoringGame, startsAt: espn?.start_time ?? null }];
  });
}

export type RegularSeasonScheduledGame = ReturnType<typeof getRegularSeasonGames>[number];

export function getRankDeadline(games: readonly RegularSeasonScheduledGame[], configuredDeadline: string): number {
  return Math.min(
    Date.parse(configuredDeadline),
    ...games
      .filter((game) => game.gameType === 'rank' && game.startsAt !== null)
      .map((game) => Date.parse(game.startsAt ?? ''))
      .filter(Number.isFinite),
  );
}
