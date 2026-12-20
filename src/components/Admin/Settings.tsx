import { useState, type FormEvent } from 'react';
import { Alert, Button, CopyButton, Group, Loader, PasswordInput, Stack, Switch, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { SignupSettingsSchema, type SignupSettings } from '@/types/signup';
import { saveSignupSettings, signupSettingsQuery } from '@/app/API/adminFunctions';
import { keys } from '@/app/API/queryKeys';

export default function Settings() {
  const queryClient = useQueryClient();
  const settings = useQuery(signupSettingsQuery);
  const [draft, setDraft] = useState<SignupSettings | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: saveSignupSettings,
    onSuccess: async (saved) => {
      await queryClient.cancelQueries({ queryKey: keys.signupSettings });
      queryClient.setQueryData(keys.signupSettings, saved);
      setDraft(null);
      void queryClient.invalidateQueries({ queryKey: keys.signupStatus });
    },
  });

  if (settings.isPending) return <Loader size="sm" />;
  if (!settings.data) {
    return (
      <Stack align="start">
        <Alert color="red">Could not load signup settings.</Alert>
        <Button variant="default" onClick={() => void settings.refetch()} loading={settings.isFetching}>
          Try again
        </Button>
      </Stack>
    );
  }

  const current = draft ?? settings.data;
  const savedCode = settings.data.inviteCode;
  const inviteUrl = new URL('/login', window.location.origin);
  if (savedCode) inviteUrl.searchParams.set('invite', savedCode);
  const changed =
    current.signupsEnabled !== settings.data.signupsEnabled ||
    current.requireInviteCode !== settings.data.requireInviteCode ||
    current.inviteCode !== savedCode;

  function edit(next: SignupSettings) {
    setCodeError(null);
    save.reset();
    setDraft(next);
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validated = SignupSettingsSchema.safeParse({ ...current, inviteCode: current.inviteCode?.trim() || null });
    if (!validated.success) {
      setCodeError(validated.error.issues[0].message);
      return;
    }
    save.mutate(validated.data);
  }

  return (
    <form onSubmit={handleSave}>
      <Stack gap="md" maw={460} align="stretch">
        <Title order={2}>Signup settings</Title>
        <Switch
          label="Allow new signups"
          description="Closing registration leaves existing accounts active."
          checked={current.signupsEnabled}
          onChange={(event) => edit({ ...current, signupsEnabled: event.currentTarget.checked })}
          disabled={save.isPending}
        />
        <Switch
          label="Require an invite code"
          description="Turn this off to allow anyone to sign up while registration is open."
          checked={current.requireInviteCode}
          onChange={(event) => edit({ ...current, requireInviteCode: event.currentTarget.checked })}
          disabled={save.isPending}
        />
        <PasswordInput
          label="Invite code"
          description="Use 12–128 letters, numbers, hyphens, or underscores. Saving a different code replaces the old one."
          error={codeError}
          autoComplete="off"
          value={current.inviteCode ?? ''}
          onChange={(event) => edit({ ...current, inviteCode: event.currentTarget.value || null })}
          disabled={save.isPending}
        />
        <Group>
          <Button type="submit" loading={save.isPending} disabled={!changed}>
            Save signup settings
          </Button>
          {settings.data.signupsEnabled && settings.data.requireInviteCode && savedCode && !changed && (
            <>
              <CopyButton value={savedCode}>
                {({ copied, copy }) => (
                  <Button variant="default" type="button" onClick={copy}>
                    {copied ? 'Code copied' : 'Copy code'}
                  </Button>
                )}
              </CopyButton>
              <CopyButton value={inviteUrl.toString()}>
                {({ copied, copy }) => (
                  <Button variant="default" type="button" onClick={copy}>
                    {copied ? 'Link copied' : 'Copy invite link'}
                  </Button>
                )}
              </CopyButton>
            </>
          )}
        </Group>
        {save.isSuccess && <Text role="status">Signup settings saved.</Text>}
        {save.isError && <Alert color="red">{save.error.message}</Alert>}
      </Stack>
    </form>
  );
}
