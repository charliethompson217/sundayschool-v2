export const SUBMISSION_GRACE_PERIOD_MS = 10 * 60 * 1000;

export function getFormSubmissionCutoff(deadline: number, openedAt: number): number {
  return openedAt < deadline ? deadline + SUBMISSION_GRACE_PERIOD_MS : deadline;
}
