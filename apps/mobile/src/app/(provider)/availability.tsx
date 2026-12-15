import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { availabilitySchema } from '@fixo/shared';
import type { AvailabilityRuleDto } from '@fixo/shared';
import { useAvailability, useSaveAvailability } from '@/api/hooks';
import { Banner, Body, Button, Card, ErrorState, Heading, Loading, Screen, errorMessage } from '@/components/ui';
import { WEEKDAY_NAME, WEEK_ORDER, addWindow, nudge, removeWindow, sameRules } from '@/lib/availability';
import { formatMinute } from '@/lib/format';
import { colors } from '@/lib/theme';

function Step({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ fontSize: 18, color: colors.brand }}>{label.startsWith('Earlier') || label.startsWith('Shorten') ? '−' : '+'}</Text>
    </Pressable>
  );
}

export default function Availability() {
  const q = useAvailability();
  const save = useSaveAvailability();
  const [rules, setRules] = useState<AvailabilityRuleDto[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (q.data) setRules(q.data.rules);
  }, [q.data]);

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;

  const dirty = !sameRules(rules, q.data.rules);
  const check = availabilitySchema.safeParse({ rules });
  const edit = (next: AvailabilityRuleDto[]) => {
    setRules(next);
    setSaved(false);
  };

  return (
    <Screen>
      <Heading>Weekly hours</Heading>
      <Body muted>Customers can book you inside these windows (Indian time). Bookings you already have are not affected by changes.</Body>
      {saved ? <Banner kind="success">Saved. Customers see the new hours now.</Banner> : null}
      {save.isError ? <Banner kind="error">{errorMessage(save.error)}</Banner> : null}
      {rules.length === 0 ? <Banner kind="info">No hours set, so nobody can book you yet.</Banner> : null}

      {WEEK_ORDER.map((day) => {
        const dayRules = rules.map((r, index) => ({ r, index })).filter(({ r }) => r.weekday === day);
        return (
          <Card key={day}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Body>{WEEKDAY_NAME[day]}</Body>
              <Pressable onPress={() => edit(addWindow(rules, day))} accessibilityRole="button" hitSlop={8}>
                <Text style={{ color: colors.brand, fontWeight: '600' }}>+ Add hours</Text>
              </Pressable>
            </View>
            {dayRules.length === 0 ? <Body muted small>Off</Body> : null}
            {dayRules.map(({ r, index }) => (
              <View key={index} style={{ gap: 6, paddingVertical: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Step label="Earlier start" onPress={() => edit(nudge(rules, index, 'startMinute', -30))} />
                  <Body>{formatMinute(r.startMinute)}</Body>
                  <Step label="Later start" onPress={() => edit(nudge(rules, index, 'startMinute', 30))} />
                  <Body muted>to</Body>
                  <Step label="Shorten end" onPress={() => edit(nudge(rules, index, 'endMinute', -30))} />
                  <Body>{formatMinute(r.endMinute)}</Body>
                  <Step label="Later end" onPress={() => edit(nudge(rules, index, 'endMinute', 30))} />
                </View>
                <Pressable onPress={() => edit(removeWindow(rules, index))} accessibilityRole="button" hitSlop={8}>
                  <Text style={{ color: colors.danger, fontSize: 13 }}>Remove</Text>
                </Pressable>
              </View>
            ))}
          </Card>
        );
      })}

      <Button
        title={dirty ? 'Save hours' : 'Saved'}
        disabled={!dirty || !check.success}
        loading={save.isPending}
        onPress={() => save.mutate(rules, { onSuccess: () => setSaved(true) })}
      />
    </Screen>
  );
}
