import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import { theme, resolver } from './theme.ts';
import { MantineProvider } from '@mantine/core';
import { DatesProvider } from '@mantine/dates';
import { Amplify } from 'aws-amplify';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/auth/AuthProvider.tsx';
import { AppearanceContext, useAppearancePreferences } from './context/appearance.ts';

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: import.meta.env.VITE_USER_POOL_ID,
      userPoolClientId: import.meta.env.VITE_USER_POOL_CLIENT_ID,
      identityPoolId: import.meta.env.VITE_IDENTITY_POOL_ID,
    },
  },
});

const queryClient = new QueryClient();

export const Providers: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const appearance = useAppearancePreferences();

  return (
    <QueryClientProvider client={queryClient}>
      <MantineProvider theme={theme} cssVariablesResolver={resolver} defaultColorScheme="auto">
        <DatesProvider settings={{ locale: 'en' }}>
          <AppearanceContext.Provider value={appearance}>
            <AuthProvider>{children}</AuthProvider>
          </AppearanceContext.Provider>
        </DatesProvider>
      </MantineProvider>
    </QueryClientProvider>
  );
};
