import RegularSeasonPicksForm from '@/components/submissions/RegularSeasonPicksForm';
import { getRegularSeasonWeekMetas } from '@/app/API/scheduleFunctions';
import { useRegularSeasonPicksSubmissions } from '@/app/hooks/useRegularSeasonPicksSubmissions';
import type { RegularSeasonPicksSubmission } from '@/types/submissions';

import WeekListPage, { type PicksNavigation } from './WeekListPage';

export default function RegularSeason({ year, week, listLink, weekLink }: PicksNavigation) {
  const { submissions, submitPicks, isLoadingSubmissions, isErrorSubmissions } = useRegularSeasonPicksSubmissions(year);

  return (
    <WeekListPage<RegularSeasonPicksSubmission>
      kind="regular"
      year={year}
      week={week}
      listLink={listLink}
      weekLink={weekLink}
      queryFn={() => getRegularSeasonWeekMetas(year)}
      submissions={submissions}
      submitPicks={submitPicks}
      isLoadingSubmissions={isLoadingSubmissions}
      isErrorSubmissions={isErrorSubmissions}
      renderForm={({ weekMeta, onSubmit, existingSubmission }) => (
        <RegularSeasonPicksForm weekMeta={weekMeta} onSubmit={onSubmit} existingSubmission={existingSubmission} />
      )}
    />
  );
}
