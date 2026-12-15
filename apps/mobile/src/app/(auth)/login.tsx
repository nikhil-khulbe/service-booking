import { Link } from 'expo-router';
import { useState } from 'react';
import { loginSchema } from '@fixo/shared';
import type { AuthResponse } from '@fixo/shared';
import { api } from '@/api/client';
import { Banner, Body, Button, Field, Heading, Screen, errorMessage } from '@/components/ui';
import { useSession } from '@/state/session';

export default function Login() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) return setError('Enter a valid email and your password.');
    setBusy(true);
    setError(null);
    try {
      const auth = await api.request<AuthResponse>('/auth/login', { method: 'POST', body: parsed.data, auth: false });
      await signIn(auth); // the navigator moves to the right home on its own
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Heading>Welcome back</Heading>
      <Body muted>Log in to book and manage home services.</Body>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
      <Button title="Log in" onPress={submit} loading={busy} />
      <Link href="/register" style={{ textAlign: 'center', color: '#0F766E', fontWeight: '600', padding: 12 }}>
        New here? Create an account
      </Link>
    </Screen>
  );
}
