import { getRegularGameType } from '@/types/regular-season-schedule';
import type { ScheduleGame } from '@/types/schedules';
import type { RegularSeasonPicksSubmission } from '@/types/submissions';
import { getTeamName } from '@/types/teams';

type PlayerPicks = RegularSeasonPicksSubmission & { name: string; teamName: string };

function gameSlots(scheduled: string[], submitted: string[], minimum: number) {
  // Keep picks for games that were removed or reclassified after submission.
  const ids = [...new Set([...scheduled, ...submitted.sort()])];
  return Array.from({ length: Math.max(minimum, ids.length) }, (_, index) => ids.at(index));
}

function csvCell(value: string | number): string {
  if (typeof value === 'number') return String(value);

  // Keep player-supplied text from being interpreted as a spreadsheet formula.
  const text = /^\s*[=+@-]/.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function buildWeeklyPicksCsv(players: readonly PlayerPicks[], games: readonly ScheduleGame[]): string {
  const scheduled = [...games].sort(
    (a, b) => (a.espn?.start_time ?? '').localeCompare(b.espn?.start_time ?? '') || a.game_id.localeCompare(b.game_id),
  );
  const rankedSlots = gameSlots(
    scheduled.filter((game) => getRegularGameType(game) === 'rank').map((game) => game.game_id),
    players.flatMap(({ rankedPicks }) => rankedPicks.map(({ gameId }) => gameId)),
    16,
  );
  const filedSlots = gameSlots(
    scheduled.filter((game) => getRegularGameType(game) === 'file').map((game) => game.game_id),
    players.flatMap(({ filedPicks }) => filedPicks.map(({ gameId }) => gameId)),
    4,
  );
  const header = [
    'Full Name',
    'Team-Name',
    ...rankedSlots.map((_, index) => `Game ${index + 1}`),
    ...rankedSlots.map((_, index) => `Their Ranking of game ${index + 1}`),
    ...filedSlots.map((_, index) => `File Pick ${index + 1}`),
  ];

  const rows = [...players]
    .sort((a, b) => a.name.localeCompare(b.name) || a.teamName.localeCompare(b.teamName))
    .map(({ name, teamName, rankedPicks, filedPicks }) => {
      const ranked = new Map(
        rankedPicks.map(({ gameId, winner }, index) => [
          gameId,
          { winner: getTeamName(winner, 'mascot'), confidence: rankedPicks.length - index },
        ]),
      );
      const filed = new Map(filedPicks.map(({ gameId, winner }) => [gameId, getTeamName(winner, 'mascot')]));

      return [
        name,
        teamName,
        ...rankedSlots.map((id) => (id === undefined ? '' : (ranked.get(id)?.winner ?? ''))),
        ...rankedSlots.map((id) => (id === undefined ? '' : (ranked.get(id)?.confidence ?? ''))),
        ...filedSlots.map((id) => (id === undefined ? '' : (filed.get(id) ?? ''))),
      ];
    });

  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
