import { lazy } from 'react';

import { useRegularSeasonPicksSubmissions } from '@/app/hooks/useRegularSeasonPicksSubmissions';
import type { RegularSeasonPicksSubmission } from '@/types/submissions';

import WeekListPage, { type PicksNavigation } from './WeekListPage';

const RegularSeasonPicksForm = lazy(() => import('@/components/submissions/RegularSeasonPicksForm'));

export default function RegularSeason({ year, week, weeks, listLink, weekLink }: PicksNavigation) {
  const { submissions, submitPicks, isLoadingSubmissions, isErrorSubmissions } = useRegularSeasonPicksSubmissions(year);

  return (
    <WeekListPage<RegularSeasonPicksSubmission>
      kind="regular"
      year={year}
      week={week}
      weeks={weeks}
      listLink={listLink}
      weekLink={weekLink}
      submissions={submissions}
      submitPicks={submitPicks}
      isLoadingSubmissions={isLoadingSubmissions}
      isErrorSubmissions={isErrorSubmissions}
      rankNeedsResubmission={(meta, picks) =>
        picks.rankedPicks.length > 0 && picks.rankLineupVersion !== meta.rank_lineup_version
      }
      renderForm={({ weekMeta, onSubmit, existingSubmission }) => (
        <RegularSeasonPicksForm weekMeta={weekMeta} onSubmit={onSubmit} existingSubmission={existingSubmission} />
      )}
    />
  );
}
