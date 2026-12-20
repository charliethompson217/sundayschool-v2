import { getRegularSeasonPicksSubmissions, submitRegularSeasonPicks } from '@/app/API/submissionFunctions';
import type { RegularSeasonPicksSubmission } from '@/types/submissions';

import { usePicksSubmissions } from './usePicksSubmissions';

export function useRegularSeasonPicksSubmissions(year: number) {
  return usePicksSubmissions<RegularSeasonPicksSubmission>({
    seasonType: '2',
    year,
    getFn: getRegularSeasonPicksSubmissions,
    submitFn: submitRegularSeasonPicks,
  });
}
