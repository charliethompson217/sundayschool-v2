import { Resource } from 'sst';
import { z } from 'zod';

import { setAdmin } from '../../db/users/users';
import { withAdmin } from '../../utils/auth/cognito-auth';
import { json, parseJsonBody, parsePathParams, validateBody } from '../../utils/http';

function changeAdmin(isAdmin: boolean) {
  return withAdmin(async (event) => {
    const path = parsePathParams(event, 'userId');
    if (!path.ok) return path.response;
    const body = parseJsonBody(event);
    if (!body.ok) return body.response;
    const validated = validateBody(z.strictObject({}), body.data);
    if (!validated.ok) return validated.response;

    const result = await setAdmin(Resource.UsersTable.name, path.params.userId, isAdmin);
    if (result.status === 'not-found') return json(404, { error: 'User not found' });
    if (result.status === 'protected') return json(403, { error: 'System admins cannot be removed.' });
    return json(200, { user: result.user });
  });
}

export const grant = changeAdmin(true);
export const remove = changeAdmin(false);
