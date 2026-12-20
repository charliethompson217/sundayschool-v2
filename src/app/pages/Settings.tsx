import { useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  Paper,
  PasswordInput,
  SegmentedControl,
  Stack,
  Tabs,
  Text,
  Title,
  isMantineColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { IconDeviceDesktop, IconKey, IconLogout, IconMoon, IconSun } from '@tabler/icons-react';
import { useSearchParams } from 'react-router-dom';
import { useAppearance } from '../context/appearance';
import { useAuth } from '../context/auth/useAuth';

const themeModes = [
  { label: 'Light', value: 'light', icon: IconSun },
  { label: 'Dark', value: 'dark', icon: IconMoon },
  { label: 'System', value: 'auto', icon: IconDeviceDesktop },
];
const panelBackground = 'light-dark(var(--mantine-color-white), var(--mantine-color-body))';
const secondaryText = 'light-dark(var(--mantine-color-gray-7), var(--mantine-color-dark-1))';

function AppearanceSettings() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const { lightBackground, setLightBackground, darkBackground, setDarkBackground } = useAppearance();

  return (
    <Paper withBorder radius="md" p={{ base: 'md', sm: 'lg' }} bg={panelBackground}>
      <Stack gap="lg">
        <Text size="sm" c={secondaryText}>
          Theme preferences are saved on this device.
        </Text>
        <Stack gap="xs">
          <Text id="settings-theme-mode-label" size="sm" fw={600}>
            Theme mode
          </Text>
          <SegmentedControl
            aria-labelledby="settings-theme-mode-label"
            fullWidth
            data={themeModes.map(({ label, value, icon: Icon }) => ({
              value,
              label: (
                <Box component="span" style={{ display: 'grid', justifyItems: 'center', gap: 4 }}>
                  <Icon size={18} stroke={1.6} aria-hidden="true" />
                  {label}
                </Box>
              ),
            }))}
            value={colorScheme}
            onChange={(value) => {
              if (isMantineColorScheme(value)) setColorScheme(value);
            }}
          />
        </Stack>
        <Divider />
        <Stack gap="md">
          <Stack gap="xs">
            <Text id="settings-light-background-label" size="sm" fw={600}>
              Light background
            </Text>
            <SegmentedControl
              aria-labelledby="settings-light-background-label"
              fullWidth
              data={[
                { label: 'White', value: 'white' },
                { label: 'Soft white', value: 'soft-white' },
              ]}
              value={lightBackground}
              onChange={(value) => {
                if (value === 'white' || value === 'soft-white') setLightBackground(value);
              }}
            />
          </Stack>
          <Stack gap="xs">
            <Text id="settings-dark-background-label" size="sm" fw={600}>
              Dark background
            </Text>
            <SegmentedControl
              aria-labelledby="settings-dark-background-label"
              fullWidth
              data={[
                { label: 'Pure black', value: 'black' },
                { label: 'Matte black', value: 'matte-black' },
              ]}
              value={darkBackground}
              onChange={(value) => {
                if (value === 'black' || value === 'matte-black') setDarkBackground(value);
              }}
            />
          </Stack>
        </Stack>
      </Stack>
    </Paper>
  );
}

function passwordChangeError(error: unknown) {
  const fallback = 'Could not change your password. Try again.';
  if (!(error instanceof Error)) return fallback;

  switch (error.name) {
    case 'NotAuthorizedException':
      return 'Check your current password. If your session has expired, sign in again.';
    case 'UserUnAuthenticatedException':
      return 'Sign in again to change your password.';
    case 'InvalidPasswordException':
      return error.message || 'Choose a password that meets the password requirements.';
    case 'PasswordHistoryPolicyViolationException':
      return 'Choose a password you haven’t used recently.';
    case 'LimitExceededException':
    case 'TooManyRequestsException':
      return 'Too many attempts. Try again later.';
    default:
      return fallback;
  }
}

function AccountSettings() {
  const { user, signOut, changePassword } = useAuth();
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ color: 'red' | 'green'; message: string } | null>(null);
  const passwordFormRef = useRef<HTMLFormElement>(null);

  if (!user) return null;

  const name = `${user.firstName} ${user.lastName}`.trim() || user.username;

  function closePasswordDialog() {
    if (submitting) return;
    passwordFormRef.current?.reset();
    setPasswordDialogOpen(false);
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const currentPassword = String(fields.get('currentPassword') ?? '');
    const newPassword = String(fields.get('newPassword') ?? '');
    if (newPassword !== fields.get('confirmPassword')) {
      setFeedback({ color: 'red', message: 'The new passwords do not match.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      await changePassword(currentPassword, newPassword);
      form.reset();
      setPasswordDialogOpen(false);
      setFeedback({ color: 'green', message: 'Your password has been changed.' });
    } catch (error) {
      setFeedback({ color: 'red', message: passwordChangeError(error) });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Paper withBorder radius="md" p={{ base: 'md', sm: 'lg' }} bg={panelBackground}>
      <Stack gap="lg">
        <Group wrap="nowrap" gap="sm">
          <Avatar name={name} color="blue" size="md" aria-hidden="true" />
          <div style={{ overflowWrap: 'anywhere' }}>
            <Text fw={600}>{name}</Text>
            <Text size="sm" c={secondaryText}>
              {user.email}
            </Text>
          </div>
        </Group>
        <Divider />
        <Stack gap="xs" align="flex-start">
          <Button
            variant="default"
            leftSection={<IconKey size={17} aria-hidden="true" />}
            onClick={() => {
              setFeedback(null);
              setPasswordDialogOpen(true);
            }}
          >
            Change password
          </Button>
          {feedback?.color === 'green' && <Alert color="green">{feedback.message}</Alert>}
        </Stack>
        <Divider />
        <Button
          color="red"
          variant="subtle"
          leftSection={<IconLogout size={17} aria-hidden="true" />}
          onClick={signOut}
          w="fit-content"
        >
          Log out
        </Button>
      </Stack>

      <Modal
        opened={passwordDialogOpen}
        onClose={closePasswordDialog}
        title="Change password"
        centered
        closeOnEscape={!submitting}
        closeOnClickOutside={!submitting}
        closeButtonProps={{ 'aria-label': 'Close password dialog', disabled: submitting }}
      >
        <form ref={passwordFormRef} method="post" onSubmit={handleChangePassword}>
          <Stack gap="md">
            <input type="hidden" name="username" autoComplete="username" value={user.email} />
            <PasswordInput
              label="Current password"
              name="currentPassword"
              autoComplete="current-password"
              data-autofocus
              required
              readOnly={submitting}
            />
            <PasswordInput
              label="New password"
              name="newPassword"
              autoComplete="new-password"
              required
              readOnly={submitting}
            />
            <PasswordInput
              label="Confirm new password"
              name="confirmPassword"
              autoComplete="new-password"
              required
              readOnly={submitting}
            />
            {feedback?.color === 'red' && <Alert color="red">{feedback.message}</Alert>}
            <Group justify="flex-end" gap="sm">
              <Button variant="default" onClick={closePasswordDialog} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Update password
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Paper>
  );
}

export default function SettingsRoute() {
  const [params, setParams] = useSearchParams();
  const activeTab = params.get('tab') === 'account' ? 'account' : 'appearance';

  function changeTab(value: string | null) {
    if (!value || value === activeTab) return;
    const next = new URLSearchParams(params);
    next.set('tab', value);
    setParams(next);
  }

  return (
    <Stack gap="lg" maw={640} mx="auto" py={{ base: 'xs', sm: 'lg' }}>
      <Title order={1}>Settings</Title>
      <Tabs value={activeTab} onChange={changeTab} keepMounted={false}>
        <Tabs.List aria-label="Settings sections" grow>
          <Tabs.Tab value="appearance">Appearance</Tabs.Tab>
          <Tabs.Tab value="account">Account</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="appearance" pt="md">
          <AppearanceSettings />
        </Tabs.Panel>
        <Tabs.Panel value="account" pt="md">
          <AccountSettings />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
