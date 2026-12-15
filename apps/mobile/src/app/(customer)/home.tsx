import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useServices } from '@/api/hooks';
import { Body, Card, Chip, EmptyState, ErrorState, Loading, Screen } from '@/components/ui';
import { formatMoney } from '@/lib/format';

export default function Home() {
  const services = useServices();
  const [category, setCategory] = useState<string | null>(null);
  const categories = useMemo(() => [...new Set((services.data ?? []).map((s) => s.category))], [services.data]);
  const shown = (services.data ?? []).filter((s) => !category || s.category === category);

  if (services.isPending) return <Loading />;
  if (services.isError) return <ErrorState error={services.error} onRetry={() => void services.refetch()} />;
  if (services.data.length === 0) return <EmptyState title="No services yet" hint="Check back soon." />;

  return (
    <Screen refreshControl={<RefreshControl refreshing={services.isRefetching} onRefresh={() => void services.refetch()} />}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ flexGrow: 0 }}>
        <Chip label="All" selected={!category} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip key={c} label={c} selected={category === c} onPress={() => setCategory(c)} />
        ))}
      </ScrollView>
      {shown.map((s) => (
        <Card key={s.id} onPress={() => router.push({ pathname: '/service/[id]', params: { id: s.id } })}>
          <Body>{s.name}</Body>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Body muted small>{s.category} · {s.durationMin} min</Body>
            <Body small>from {formatMoney(s.basePricePaise)}</Body>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
