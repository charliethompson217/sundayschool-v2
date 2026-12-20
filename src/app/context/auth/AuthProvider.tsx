import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  signIn,
  signUp,
  signOut,
  confirmSignUp,
  resendSignUpCode,
  getCurrentUser,
  resetPassword,
  confirmResetPassword,
  updatePassword,
} from 'aws-amplify/auth';

import { AuthContext, type SignUpAttributes } from './AuthContext';
import { keys } from '@/app/API/queryKeys';
import { getMe } from '@/app/API/userFunctions';

function clearPickDrafts() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith('regular-picks:') || key?.startsWith('playoff-picks:')) sessionStorage.removeItem(key);
    }
  } catch {
    // Browser storage can be disabled.
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const client = useQueryClient();
  const authChannelRef = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('sunday-school-auth');
    authChannelRef.current = channel;
    channel.onmessage = () => {
      clearPickDrafts();
      window.location.reload();
    };
    return () => channel.close();
  }, []);

  const profile = useQuery({
    queryKey: keys.profile,
    queryFn: async ({ signal }) => {
      const account = await getCurrentUser().catch(() => null);
      return account ? getMe(signal) : null;
    },
    staleTime: 30_000,
  });
  const user = profile.data ?? null;

  const login = useMutation({
    mutationFn: async ({ email, password }: { email: string; password: string }) => {
      const result = await signIn({ username: email, password });
      if (result.isSignedIn) {
        clearPickDrafts();
        try {
          await client.cancelQueries({ queryKey: keys.profile });
          await client.fetchQuery({ queryKey: keys.profile, queryFn: ({ signal }) => getMe(signal), staleTime: 0 });
        } catch (error) {
          await signOut();
          client.setQueryData(keys.profile, null);
          throw error;
        } finally {
          authChannelRef.current?.postMessage(null);
        }
      }
      return result;
    },
    gcTime: 0,
  });

  const register = useMutation({
    mutationFn: ({ email, password, attributes }: { email: string; password: string; attributes: SignUpAttributes }) =>
      signUp({
        username: email,
        password,
        options: {
          userAttributes: {
            email,
            given_name: attributes.firstName,
            family_name: attributes.lastName,
            preferred_username: attributes.username,
          },
          validationData: {
            ...(attributes.setupCode ? { setupCode: attributes.setupCode } : {}),
            ...(attributes.inviteCode ? { inviteCode: attributes.inviteCode } : {}),
          },
        },
      }),
    onError: () => void client.invalidateQueries({ queryKey: keys.signupStatus }),
    gcTime: 0,
  });

  const confirm = useMutation({
    mutationFn: ({ email, code }: { email: string; code: string }) =>
      confirmSignUp({ username: email, confirmationCode: code }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.signupStatus });
      void client.invalidateQueries({ queryKey: keys.users });
    },
    gcTime: 0,
  });

  const resend = useMutation({ mutationFn: (email: string) => resendSignUpCode({ username: email }), gcTime: 0 });

  const logout = useMutation({
    mutationFn: async () => {
      await signOut();
      clearPickDrafts();
      authChannelRef.current?.postMessage(null);
      await client.cancelQueries();
      client.setQueryData(keys.profile, null);
      client.removeQueries({
        predicate: ({ queryKey }) => queryKey[0] !== keys.profile[0] && queryKey[0] !== keys.signupStatus[0],
      });
      client.getMutationCache().clear();
    },
  });

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: user !== null,
        isLoading: profile.isPending,
        signIn: async (email, password) => {
          try {
            return await login.mutateAsync({ email, password });
          } finally {
            login.reset();
          }
        },
        signUp: async (email, password, attributes) => {
          try {
            return await register.mutateAsync({ email, password, attributes });
          } finally {
            register.reset();
          }
        },
        signOut: logout.mutateAsync,
        confirmSignUp: async (email, code) => {
          try {
            return await confirm.mutateAsync({ email, code });
          } finally {
            confirm.reset();
          }
        },
        resendSignUpCode: resend.mutateAsync,
        requestPasswordReset: async (email) => {
          await resetPassword({ username: email });
        },
        confirmPasswordReset: (email, code, newPassword) =>
          confirmResetPassword({ username: email, confirmationCode: code, newPassword }),
        changePassword: (currentPassword, newPassword) => updatePassword({ oldPassword: currentPassword, newPassword }),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
