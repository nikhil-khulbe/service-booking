import { Body, Button, Card, Heading, Screen } from '@/components/ui';
import { useSession, useUser } from '@/state/session';

export function AccountScreen() {
  const user = useUser();
  const { signOut } = useSession();
  return (
    <Screen>
      <Heading>Account</Heading>
      <Card>
        <Body>{user.name}</Body>
        <Body muted>{user.email}</Body>
        {user.phone ? <Body muted>{user.phone}</Body> : null}
        <Body muted small>{user.role === 'PROVIDER' ? 'Provider account' : 'Customer account'}</Body>
      </Card>
      <Button title="Log out" kind="secondary" onPress={() => void signOut()} />
    </Screen>
  );
}
