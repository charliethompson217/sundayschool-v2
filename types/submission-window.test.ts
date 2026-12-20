import { describe, expect, it } from 'vitest';

import { getFormSubmissionCutoff } from './submission-window';

describe('getFormSubmissionCutoff', () => {
  const deadline = Date.parse('2026-12-20T18:00:00Z');

  it('gives a form opened before the deadline ten minutes after close', () => {
    expect(getFormSubmissionCutoff(deadline, deadline - 1)).toBe(deadline + 600_000);
  });

  it.each([0, 1, 599_999])('keeps the deadline for a form opened %i ms at or after close', (elapsed) => {
    expect(getFormSubmissionCutoff(deadline, deadline + elapsed)).toBe(deadline);
  });
});
