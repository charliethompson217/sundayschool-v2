import { useState, type FormEvent } from 'react';
import { Alert, Anchor, Button, Loader, PasswordInput, Stack, Tabs, Text, TextInput, Title } from '@mantine/core';
import { useSessionStorage } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useSearchParams } from 'react-router-dom';

import { InviteCodeSchema } from '@/types/signup';
import { signupStatusQuery } from '../API/signupFunctions';
import { useAuth } from '../context/auth/useAuth';

export default function AuthPage() {
  const { isAuthenticated, signIn, signUp, confirmSignUp, resendSignUpCode } = useAuth();
  const [params, setParams] = useSearchParams();
  const signupStatus = useQuery({ ...signupStatusQuery, enabled: !isAuthenticated });
  const mode = signupStatus.data?.mode;
  const inviteFromLink = params.get('invite')?.trim() || '';

  const tab = params.get('auth');
  const [confirmationEmail, setConfirmationEmail] = useSessionStorage({
    key: 'signup-confirmation-email',
    defaultValue: '',
    getInitialValueInEffect: false,
  });
  const activeTab =
    tab === 'signup' || tab === 'signin'
      ? tab
      : confirmationEmail || inviteFromLink || mode === 'setup'
        ? 'signup'
        : 'signin';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [signupCode, setSignupCode] = useState('');
  const [confirmationCode, setConfirmationCode] = useState('');

  if (isAuthenticated) return <Navigate to="/" replace />;

  function changeTab(value: string | null, removeInvite = false) {
    if (!value) return;
    const next = new URLSearchParams(params);
    next.set('auth', value);
    if (removeInvite) next.delete('invite');
    setParams(next, { replace: true });
    setError(null);
    setNotice(null);
  }

  function beginConfirmation(address: string, removeInvite = false) {
    setConfirmationEmail(address);
    setConfirmationCode('');
    changeTab('signup', removeInvite);
  }

  async function submit(action: () => Promise<void>, fallbackError: string) {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      await action();
    } catch (err) {
      const message = err instanceof Error ? err.message.replace(/^PreSignUp failed with error /, '') : fallbackError;
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(async () => {
      const address = email.trim();
      const result = await signIn(address, password);
      if (result.nextStep.signInStep === 'CONFIRM_SIGN_UP') beginConfirmation(address);
    }, 'Sign-in failed. Try again.');
  }

  function handleSignUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || mode === 'closed') return;
    void submit(async () => {
      if (!firstName.trim() || !lastName.trim() || !username.trim()) {
        throw new Error('First name, last name, and username are required.');
      }
      if (password !== confirmPassword) throw new Error('Passwords do not match.');
      let submittedCode: string | undefined;
      if (mode === 'setup' || mode === 'invite') {
        const code = InviteCodeSchema.safeParse(mode === 'invite' && inviteFromLink ? inviteFromLink : signupCode);
        if (!code.success) {
          throw new Error(mode === 'setup' ? 'Enter the setup code for this stage.' : 'Enter a valid invite code.');
        }
        submittedCode = code.data;
      }

      const address = email.trim();
      await signUp(address, password, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        username: username.trim(),
        setupCode: mode === 'setup' ? submittedCode : undefined,
        inviteCode: mode === 'invite' ? submittedCode : undefined,
      });
      setPassword('');
      setConfirmPassword('');
      setSignupCode('');
      beginConfirmation(address, Boolean(inviteFromLink));
    }, 'Signup failed. Try again.');
  }

  function handleConfirmSignUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(async () => {
      await confirmSignUp(confirmationEmail, confirmationCode.trim());
      setEmail(confirmationEmail);
      setConfirmationEmail('');
      setConfirmationCode('');
      setPassword('');
      changeTab('signin');
      setNotice('Email confirmed.');
    }, 'Confirmation failed. Try again.');
  }

  function handleResend() {
    void submit(async () => {
      await resendSignUpCode(confirmationEmail);
      setNotice('A new confirmation code was sent.');
    }, 'Could not resend the confirmation code. Try again.');
  }

  return (
    <div style={{ maxWidth: 440, margin: 'auto', padding: '2rem' }}>
      <Tabs value={activeTab} onChange={changeTab}>
        <Tabs.List grow>
          <Tabs.Tab value="signin" disabled={submitting}>
            Sign In
          </Tabs.Tab>
          <Tabs.Tab value="signup" disabled={submitting}>
            {mode === 'setup' ? 'Setup' : 'Sign Up'}
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="signin" pt="md">
          <form onSubmit={handleSignIn}>
            <Stack>
              <TextInput
                label="Email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.currentTarget.value)}
                required
              />
              <PasswordInput
                label="Password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.currentTarget.value)}
                required
              />
              {notice && <Alert color="green">{notice}</Alert>}
              {error && activeTab === 'signin' && <Alert color="red">{error}</Alert>}
              <Button type="submit" loading={submitting}>
                Sign In
              </Button>
              {mode && mode !== 'closed' && (
                <Anchor component="button" type="button" onClick={() => changeTab('signup')} disabled={submitting}>
                  {mode === 'setup' ? 'Set up Sunday School' : 'Create an account'}
                </Anchor>
              )}
            </Stack>
          </form>
        </Tabs.Panel>

        <Tabs.Panel value="signup" pt="md">
          {confirmationEmail ? (
            <form onSubmit={handleConfirmSignUp}>
              <Stack>
                <Text>Check {confirmationEmail} for your confirmation code.</Text>
                <TextInput
                  label="Confirmation Code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  value={confirmationCode}
                  onChange={(e) => setConfirmationCode(e.currentTarget.value)}
                  required
                />
                {notice && activeTab === 'signup' && <Alert color="green">{notice}</Alert>}
                {error && activeTab === 'signup' && <Alert color="red">{error}</Alert>}
                <Button type="submit" loading={submitting}>
                  Confirm Email
                </Button>
                <Anchor component="button" type="button" onClick={handleResend} disabled={submitting}>
                  Resend code
                </Anchor>
              </Stack>
            </form>
          ) : mode && mode !== 'closed' ? (
            <form onSubmit={handleSignUp}>
              <Stack>
                {mode === 'setup' && <Title order={2}>Set up Sunday School</Title>}
                {(mode === 'setup' || (mode === 'invite' && !inviteFromLink)) && (
                  <PasswordInput
                    label={mode === 'setup' ? 'Setup Code' : 'Invite Code'}
                    description={
                      mode === 'setup' ? 'Use the stage setup code to create the system admin account.' : null
                    }
                    autoComplete="off"
                    value={signupCode}
                    onChange={(e) => setSignupCode(e.currentTarget.value)}
                    required
                  />
                )}
                <TextInput
                  label="First Name"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.currentTarget.value)}
                  required
                />
                <TextInput
                  label="Last Name"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(e) => setLastName(e.currentTarget.value)}
                  required
                />
                <TextInput
                  label="Username"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.currentTarget.value)}
                  required
                />
                <TextInput
                  label="Email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.currentTarget.value)}
                  required
                />
                <PasswordInput
                  label="Password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.currentTarget.value)}
                  required
                />
                <PasswordInput
                  label="Confirm Password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.currentTarget.value)}
                  required
                />
                {error && activeTab === 'signup' && <Alert color="red">{error}</Alert>}
                <Button type="submit" loading={submitting}>
                  {mode === 'setup' ? 'Create System Admin' : 'Sign Up'}
                </Button>
                {mode === 'invite' && inviteFromLink && (
                  <Anchor
                    component="button"
                    type="button"
                    onClick={() => changeTab('signup', true)}
                    disabled={submitting}
                  >
                    Use a different invite code
                  </Anchor>
                )}
              </Stack>
            </form>
          ) : mode === 'closed' ? (
            <Text>New signups are currently closed.</Text>
          ) : signupStatus.isError ? (
            <Stack>
              <Alert color="red">Could not load signup status.</Alert>
              <Button variant="default" onClick={() => void signupStatus.refetch()} loading={signupStatus.isFetching}>
                Try again
              </Button>
            </Stack>
          ) : (
            <Loader size="sm" />
          )}
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}
