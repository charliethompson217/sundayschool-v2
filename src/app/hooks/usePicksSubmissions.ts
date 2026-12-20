import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { keys } from '@/app/API/queryKeys';
import { useAuth } from '@/app/context/auth/useAuth';

interface UsePicksSubmissionsConfig<T> {
  seasonType: '2' | '3';
  year: number;
  getFn: (year: number, signal?: AbortSignal) => Promise<Record<number, T>>;
  submitFn: (year: number, seasonType: number, week: number, submission: T) => Promise<T>;
}

export function usePicksSubmissions<T>({ seasonType, year, getFn, submitFn }: UsePicksSubmissionsConfig<T>) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const season = String(year);
  const fullQueryKey = keys.submissions(user?.id, season, seasonType);

  const query = useQuery({
    queryKey: fullQueryKey,
    queryFn: ({ signal }) => getFn(year, signal),
    enabled: user !== null,
  });

  const mutation = useMutation({
    mutationFn: ({
      year,
      seasonType,
      week,
      submission,
    }: {
      year: number;
      seasonType: number;
      week: number;
      submission: T;
    }) => submitFn(year, seasonType, week, submission),
    onSuccess: async (saved, { week }) => {
      await queryClient.cancelQueries({ queryKey: fullQueryKey });
      queryClient.setQueryData<Record<number, T>>(fullQueryKey, (current) =>
        current ? { ...current, [week]: saved } : current,
      );
      if (!user?.isPlayer) return;
      void queryClient.invalidateQueries({ queryKey: keys.adminSubmissions(season, seasonType, String(week)) });
      void queryClient.invalidateQueries({ queryKey: keys.playoffResults(season) });
      void queryClient.invalidateQueries({
        queryKey: keys.playoffBudgets(season),
        predicate: ({ queryKey }) => seasonType === '2' || (queryKey[2] === user.id && Number(queryKey[3]) > week),
      });
      if (seasonType === '2') {
        void queryClient.invalidateQueries({ queryKey: keys.weeklyResults(season, String(week)) });
        void queryClient.invalidateQueries({ queryKey: keys.seasonLeaderboard(season) });
      }
    },
  });

  return {
    submissions: query.data ?? ({} as Record<number, T>),
    isLoadingSubmissions: query.isLoading,
    isErrorSubmissions: query.isError && !query.data,
    submitPicks: (year: number, seasonType: number, week: number, submission: T) =>
      mutation.mutateAsync({ year, seasonType, week, submission }).then(() => undefined),
  };
}
