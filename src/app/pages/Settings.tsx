import {
  Button,
  SegmentedControl,
  Stack,
  Text,
  Title,
  isMantineColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useAppearance } from '../context/appearance';
import { useAuth } from '../context/auth/useAuth';

export default function SettingsRoute() {
  const { signOut, isAuthenticated } = useAuth();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const { lightBackground, setLightBackground, darkBackground, setDarkBackground } = useAppearance();

  return (
    <Stack gap="lg">
      <Title order={1}>Settings</Title>
      <Stack gap="md">
        <Title order={2} size="h3">
          Appearance
        </Title>
        <Stack gap="xs" align="flex-start">
          <Text id="settings-theme-mode-label" fw={500}>
            Theme mode
          </Text>
          <SegmentedControl
            aria-labelledby="settings-theme-mode-label"
            data={[
              { label: 'Light', value: 'light' },
              { label: 'Dark', value: 'dark' },
              { label: 'System', value: 'auto' },
            ]}
            value={colorScheme}
            onChange={(value) => {
              if (isMantineColorScheme(value)) {
                setColorScheme(value);
              }
            }}
          />
        </Stack>
        <Stack gap="xs" align="flex-start">
          <Text id="settings-light-background-label" fw={500}>
            Light background
          </Text>
          <SegmentedControl
            aria-labelledby="settings-light-background-label"
            data={[
              { label: 'White', value: 'white' },
              { label: 'Soft white', value: 'soft-white' },
            ]}
            value={lightBackground}
            onChange={(value) => {
              if (value === 'white' || value === 'soft-white') {
                setLightBackground(value);
              }
            }}
          />
        </Stack>
        <Stack gap="xs" align="flex-start">
          <Text id="settings-dark-background-label" fw={500}>
            Dark background
          </Text>
          <SegmentedControl
            aria-labelledby="settings-dark-background-label"
            data={[
              { label: 'Pure black', value: 'black' },
              { label: 'Matte black', value: 'matte-black' },
            ]}
            value={darkBackground}
            onChange={(value) => {
              if (value === 'black' || value === 'matte-black') {
                setDarkBackground(value);
              }
            }}
          />
        </Stack>
      </Stack>
      {isAuthenticated && (
        <Button color="red" variant="outline" onClick={signOut} w="fit-content">
          Log out
        </Button>
      )}
    </Stack>
  );
}
