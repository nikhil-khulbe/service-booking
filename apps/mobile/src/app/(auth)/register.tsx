import { Link } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { registerSchema } from '@fixo/shared';
import type { AuthResponse } from '@fixo/shared';
import { api } from '@/api/client';
import { Banner, Body, Button, Chip, Field, Heading, Screen, errorMessage } from '@/components/ui';
import { ApiError } from '@/lib/apiClient';
import { useSession } from '@/state/session';

type Errors = Partial<Record<'name' | 'email' | 'password' | 'phone' | 'city', string>>;

export default function Register() {
  const { signIn } = useSession();
  const [role, setRole] = useState<'CUSTOMER' | 'PROVIDER'>('CUSTOMER');
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', city: '', bio: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function submit() {
    const parsed = registerSchema.safeParse({
      name: form.name,
      email: form.email,
      password: form.password,
      role,
      phone: form.phone.trim() || undefined,
      ...(role === 'PROVIDER' ? { city: form.city, bio: form.bio.trim() || undefined } : {}),
    });
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof Errors;
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    setError(null);
    try {
      const auth = await api.request<AuthResponse>('/auth/register', { method: 'POST', body: parsed.data, auth: false });
      await signIn(auth);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_TAKEN') setErrors({ email: 'That email is already registered. Try logging in.' });
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Heading>Create your account</Heading>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Chip label="I need a service" selected={role === 'CUSTOMER'} onPress={() => setRole('CUSTOMER')} />
        <Chip label="I'm a provider" selected={role === 'PROVIDER'} onPress={() => setRole('PROVIDER')} />
      </View>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Field label="Full name" value={form.name} onChangeText={set('name')} autoCapitalize="words" error={errors.name} />
      <Field label="Email" value={form.email} onChangeText={set('email')} keyboardType="email-address" error={errors.email} />
      <Field label="Phone (optional)" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="+919876543210" error={errors.phone} />
      <Field label="Password" value={form.password} onChangeText={set('password')} secureTextEntry placeholder="At least 8 characters" error={errors.password} />
      {role === 'PROVIDER' ? (
        <>
          <Field label="City" value={form.city} onChangeText={set('city')} autoCapitalize="words" error={errors.city} />
          <Field label="About you (optional)" value={form.bio} onChangeText={set('bio')} multiline autoCapitalize="sentences" />
        </>
      ) : null}
      <Button title="Create account" onPress={submit} loading={busy} />
      <Body muted small>
        {role === 'PROVIDER' ? 'After signing up, set your weekly hours so customers can book you.' : 'You pay securely with Razorpay when you book.'}
      </Body>
      <Link href="/login" style={{ textAlign: 'center', color: '#0F766E', fontWeight: '600', padding: 12 }}>
        Already have an account? Log in
      </Link>
    </Screen>
  );
}
