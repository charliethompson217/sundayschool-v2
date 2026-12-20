import { useLocalStorage } from '@mantine/hooks';
import { createContext, useContext, useLayoutEffect } from 'react';

type LightBackground = 'white' | 'soft-white';
type DarkBackground = 'black' | 'matte-black';

export function useAppearancePreferences() {
  const [lightBackground, setLightBackground] = useLocalStorage<LightBackground>({
    key: 'app-light-background',
    defaultValue: 'white',
    getInitialValueInEffect: false,
    serialize: (value) => value,
    deserialize: (value) => (value === 'soft-white' ? value : 'white'),
  });
  const [darkBackground, setDarkBackground] = useLocalStorage<DarkBackground>({
    key: 'app-dark-background',
    defaultValue: 'black',
    getInitialValueInEffect: false,
    serialize: (value) => value,
    deserialize: (value) => (value === 'matte-black' ? value : 'black'),
  });

  useLayoutEffect(() => {
    document.documentElement.dataset.lightBackground = lightBackground;
    document.documentElement.dataset.darkBackground = darkBackground;
  }, [lightBackground, darkBackground]);

  return { lightBackground, setLightBackground, darkBackground, setDarkBackground };
}

export const AppearanceContext = createContext<ReturnType<typeof useAppearancePreferences> | null>(null);

export function useAppearance() {
  const appearance = useContext(AppearanceContext);
  if (!appearance) {
    throw new Error('useAppearance must be used within AppearanceContext.Provider');
  }
  return appearance;
}
