import { Resource } from 'sst';

import { getSignupStatus } from '../../db/users/signup';
import { json } from '../../utils/http';

export async function handler() {
  const mode = await getSignupStatus(Resource.SignupStatusRead.name);
  return json(200, { mode }, { 'Cache-Control': 'no-store' });
}
