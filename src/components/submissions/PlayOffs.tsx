import PlayOffsPicksForm from '@/components/submissions/PlayOffsPicksForm';
import { getPlayOffsWeekMetas } from '@/app/API/scheduleFunctions';
import { usePlayOffsPicksSubmissions } from '@/app/hooks/usePlayOffsPicksSubmissions';
import type { PlayOffsPicksSubmission } from '@/types/submissions';

import WeekListPage, { type PicksNavigation } from './WeekListPage';

export default function PlayOffs({ year, week, listLink, weekLink }: PicksNavigation) {
  const { submissions, submitPicks, isLoadingSubmissions, isErrorSubmissions } = usePlayOffsPicksSubmissions(year);

  return (
    <WeekListPage<PlayOffsPicksSubmission>
      kind="playoff"
      year={year}
      week={week}
      listLink={listLink}
      weekLink={weekLink}
      queryFn={() => getPlayOffsWeekMetas(year)}
      submissions={submissions}
      submitPicks={submitPicks}
      isLoadingSubmissions={isLoadingSubmissions}
      isErrorSubmissions={isErrorSubmissions}
      renderForm={({ weekMeta, onSubmit, existingSubmission, readOnly }) => (
        <PlayOffsPicksForm
          weekMeta={weekMeta}
          onSubmit={onSubmit}
          existingSubmission={existingSubmission}
          readOnly={readOnly}
        />
      )}
    />
  );
}
