import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { Resource } from 'sst';

import { approveSignup } from '../db/users/signup';

export async function handler(event: PreSignUpTriggerEvent): Promise<PreSignUpTriggerEvent> {
  if (event.triggerSource !== 'PreSignUp_SignUp') throw new Error('Unsupported signup method.');

  const email = event.request.userAttributes.email;
  if (!email) throw new Error('An email address is required.');

  await approveSignup(
    Resource.UsersTable.name,
    email,
    event.request.validationData ?? {},
    process.env.SIGNUP_SETUP_CODE,
  );
  return event;
}
