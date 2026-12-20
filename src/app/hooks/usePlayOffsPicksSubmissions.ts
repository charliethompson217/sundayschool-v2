import { getPlayOffsPicksSubmissions, submitPlayOffsPicks } from '@/app/API/submissionFunctions';
import type { PlayOffsPicksSubmission } from '@/types/submissions';

import { usePicksSubmissions } from './usePicksSubmissions';

export function usePlayOffsPicksSubmissions(year: number) {
  return usePicksSubmissions<PlayOffsPicksSubmission>({
    seasonType: '3',
    year,
    getFn: getPlayOffsPicksSubmissions,
    submitFn: submitPlayOffsPicks,
  });
}
