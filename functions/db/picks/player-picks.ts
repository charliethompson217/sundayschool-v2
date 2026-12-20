import { Resource } from 'sst';

import type { PicksRecord } from '@/types/submissions';
import type { User } from '@/types/users';
import { getAllUsers } from '../users/users';

export async function getPicksRoster(): Promise<ReadonlyMap<string, User>> {
  const users = await getAllUsers(Resource.UsersTable.name);
  return new Map(users.map((user) => [user.id, user]));
}

export function filterPlayerPicks(records: readonly PicksRecord[], roster: ReadonlyMap<string, User>): PicksRecord[] {
  return records.filter(({ userId, archived_username }) => {
    const user = roster.get(userId);
    // Imported seasons can have real players who never registered an account.
    return user ? user.isPlayer : archived_username !== undefined;
  });
}
