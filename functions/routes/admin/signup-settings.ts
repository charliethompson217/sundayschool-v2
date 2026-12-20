import { Resource } from 'sst';

import { SignupSettingsSchema } from '@/types/signup';
import { getSignupSettings, updateSignupSettings } from '../../db/users/signup';
import { withAdmin } from '../../utils/auth/cognito-auth';
import { json, parseJsonBody, validateBody } from '../../utils/http';

const headers = { 'Cache-Control': 'no-store' };

export const get = withAdmin(async () => {
  const settings = await getSignupSettings(Resource.UsersTable.name);
  return json(200, settings, headers);
});

export const update = withAdmin(async (event) => {
  const body = parseJsonBody(event);
  if (!body.ok) return body.response;
  const validated = validateBody(SignupSettingsSchema, body.data);
  if (!validated.ok) return validated.response;

  const settings = await updateSignupSettings(Resource.UsersTable.name, validated.data);
  return json(200, settings, headers);
});
