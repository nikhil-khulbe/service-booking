import { router, useLocalSearchParams } from 'expo-router';
import { RefreshControl, View } from 'react-native';
import { useServiceProviders } from '@/api/hooks';
import { Body, Card, EmptyState, ErrorState, Heading, Loading, Screen } from '@/components/ui';
import { formatMoney } from '@/lib/format';

export default function ServiceProviders() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useServiceProviders(id);

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const { service, providers } = q.data;

  return (
    <Screen refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}>
      <Heading>{service.name}</Heading>
      <Body muted>{service.durationMin} minutes · {service.category}</Body>
      {providers.length === 0 ? (
        <EmptyState title="No providers yet" hint="Nobody offers this service right now." />
      ) : (
        providers.map((p) => (
          <Card key={p.id} onPress={() => router.push({ pathname: '/book/[providerId]', params: { providerId: p.id, serviceId: service.id } })}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Body>{p.name}</Body>
              <Body>{formatMoney(p.pricePaise)}</Body>
            </View>
            <Body muted small>
              {p.ratingCount > 0 ? `★ ${p.ratingAvg.toFixed(1)} (${p.ratingCount})` : 'New'} · {p.city}
            </Body>
            {p.bio ? <Body muted small>{p.bio}</Body> : null}
          </Card>
        ))
      )}
    </Screen>
  );
}
