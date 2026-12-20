import { lazy } from 'react';

import { usePlayOffsPicksSubmissions } from '@/app/hooks/usePlayOffsPicksSubmissions';
import type { PlayOffsPicksSubmission } from '@/types/submissions';

import WeekListPage, { type PicksNavigation } from './WeekListPage';

const PlayOffsPicksForm = lazy(() => import('@/components/submissions/PlayOffsPicksForm'));

export default function PlayOffs({ year, week, weeks, listLink, weekLink }: PicksNavigation) {
  const { submissions, submitPicks, isLoadingSubmissions, isErrorSubmissions } = usePlayOffsPicksSubmissions(year);

  return (
    <WeekListPage<PlayOffsPicksSubmission>
      kind="playoff"
      year={year}
      week={week}
      weeks={weeks}
      listLink={listLink}
      weekLink={weekLink}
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
