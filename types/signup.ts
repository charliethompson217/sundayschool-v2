import { z } from 'zod';

export const InviteCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{12,128}$/, 'Use 12–128 letters, numbers, hyphens, or underscores.');

export const SignupSettingsSchema = z
  .strictObject({
    signupsEnabled: z.boolean(),
    requireInviteCode: z.boolean().default(true),
    inviteCode: InviteCodeSchema.nullable(),
  })
  .refine(
    ({ signupsEnabled, requireInviteCode, inviteCode }) => !signupsEnabled || !requireInviteCode || inviteCode !== null,
    {
      path: ['inviteCode'],
      message: 'Set an invite code before allowing signups.',
    },
  );

export type SignupSettings = z.infer<typeof SignupSettingsSchema>;

export const SignupStatusSchema = z.object({ mode: z.enum(['setup', 'invite', 'open', 'closed']) });
export type SignupMode = z.infer<typeof SignupStatusSchema>['mode'];
