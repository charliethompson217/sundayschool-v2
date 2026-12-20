import { Resource } from 'sst';
import { z } from 'zod';

import { setPlayerActive } from '../../db/users/users';
import { withAdmin } from '../../utils/auth/cognito-auth';
import { json, parseJsonBody, parsePathParams, validateBody } from '../../utils/http';

const ActiveStatusSchema = z.strictObject({ isActive: z.boolean() });

export const handler = withAdmin(async (event) => {
  const path = parsePathParams(event, 'userId');
  if (!path.ok) return path.response;
  const body = parseJsonBody(event);
  if (!body.ok) return body.response;
  const validated = validateBody(ActiveStatusSchema, body.data);
  if (!validated.ok) return validated.response;

  const result = await setPlayerActive(Resource.UsersTable.name, path.params.userId, validated.data.isActive);
  if (result.status === 'not-found') return json(404, { error: 'User not found' });
  if (result.status === 'not-player') return json(409, { error: 'This account is outside the player roster.' });
  return json(200, { user: result.user });
});
