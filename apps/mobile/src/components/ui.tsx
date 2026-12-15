import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { RefreshControlProps, TextInputProps, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { BookingStatus } from '@fixo/shared';
import { ApiError } from '@/lib/apiClient';
import { STATUS_LABEL } from '@/lib/booking';
import { colors, space } from '@/lib/theme';

/** A page: safe-area aware, optionally scrollable (with pull to refresh). */
export function Screen({
  children,
  scroll = true,
  refreshControl,
  padded = true,
}: {
  children: ReactNode;
  scroll?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  padded?: boolean;
}) {
  const pad: ViewStyle = padded ? { padding: space.lg, gap: space.md } : {};
  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      {scroll ? (
        <ScrollView contentContainerStyle={[{ flexGrow: 1 }, pad]} refreshControl={refreshControl} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, pad]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <Text style={styles.heading}>{children}</Text>;
}

export function Body({ children, muted, small }: { children: ReactNode; muted?: boolean; small?: boolean }) {
  return <Text style={[styles.body, muted && { color: colors.muted }, small && { fontSize: 13 }]}>{children}</Text>;
}

export function Card({ children, onPress }: { children: ReactNode; onPress?: () => void }) {
  const content = <View style={styles.card}>{children}</View>;
  if (!onPress) return content;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {content}
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  loading,
  disabled,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  loading?: boolean;
  disabled?: boolean;
}) {
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [styles.button, buttonStyles[kind], off && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}
    >
      {loading ? <ActivityIndicator color={kind === 'secondary' ? colors.brand : '#fff'} /> : (
        <Text style={[styles.buttonText, kind === 'secondary' && { color: colors.brand }]}>{title}</Text>
      )}
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string; error?: string }) {
  const { label, error, style, ...rest } = props;
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        {...rest}
        style={[styles.input, !!error && { borderColor: colors.danger }, style]}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

export function Chip({ label, selected, onPress, disabled }: { label: string; selected?: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      style={[styles.chip, selected && styles.chipSelected, disabled && { opacity: 0.4 }]}
    >
      <Text style={[styles.chipText, selected && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

const BADGE: Record<BookingStatus, { bg: string; fg: string }> = {
  PENDING_PAYMENT: { bg: colors.warnSoft, fg: colors.warn },
  CONFIRMED: { bg: colors.okSoft, fg: colors.ok },
  COMPLETED: { bg: colors.brandSoft, fg: colors.brandDark },
  CANCELLED: { bg: colors.border, fg: colors.muted },
  REFUNDED: { bg: colors.border, fg: colors.muted },
  EXPIRED: { bg: colors.border, fg: colors.muted },
};

export function StatusBadge({ status }: { status: BookingStatus }) {
  const { bg, fg } = BADGE[status];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: fg }]}>{STATUS_LABEL[status]}</Text>
    </View>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <View style={styles.center} accessibilityLabel={label}>
      <ActivityIndicator size="large" color={colors.brand} />
      <Body muted>{label}</Body>
    </View>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <View style={styles.center}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Body muted>{hint}</Body> : null}
      {action}
    </View>
  );
}

/** Turns any thrown value into a sentence a customer can act on. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'NETWORK') return 'No connection. Check your internet and try again.';
    if (err.code === 'RATE_LIMITED') return 'Too many attempts. Please wait a few minutes.';
    if (err.status >= 500) return 'Something went wrong on our side. Please try again.';
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <View style={styles.center}>
      <Text style={styles.emptyTitle}>Couldn't load this</Text>
      <Body muted>{errorMessage(error)}</Body>
      {onRetry ? <Button title="Try again" kind="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function Banner({ kind, children }: { kind: 'error' | 'info' | 'success'; children: ReactNode }) {
  const palette = kind === 'error' ? [colors.dangerSoft, colors.danger] : kind === 'success' ? [colors.okSoft, colors.ok] : [colors.warnSoft, colors.warn];
  return (
    <View style={[styles.banner, { backgroundColor: palette[0] }]} accessibilityRole="alert">
      <Text style={{ color: palette[1], fontSize: 14, fontWeight: '500' }}>{children}</Text>
    </View>
  );
}

const buttonStyles = StyleSheet.create({
  primary: { backgroundColor: colors.brand },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.brand },
  danger: { backgroundColor: colors.danger },
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  heading: { fontSize: 22, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, color: colors.text },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: space.lg, gap: space.xs, borderWidth: 1, borderColor: colors.border },
  button: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: space.md, fontSize: 16, backgroundColor: colors.card, color: colors.text },
  error: { color: colors.danger, fontSize: 13 },
  chip: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  chipSelected: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  badge: { alignSelf: 'flex-start', paddingVertical: 3, paddingHorizontal: 10, borderRadius: 999 },
  badgeText: { fontSize: 12, fontWeight: '700' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center' },
  banner: { padding: space.md, borderRadius: 12 },
});
