import { FlatList, StyleSheet, Text, View } from 'react-native';
import { formatSince } from '../network/connectivity.ts';
import type { Mutation } from '../queue/mutationQueue.ts';
import { describeStatus, type SyncItem, type SyncStatus } from '../sync/syncStatus.ts';

// Every status has a text label too, so color is never the only signal.
const BADGES: Record<SyncStatus, { label: string; color: string }> = {
  waiting: { label: 'Waiting', color: '#4a5568' },
  sending: { label: 'Sending', color: '#2b6cb0' },
  failed: { label: 'Retrying', color: '#975a16' },
  blocked: { label: 'On hold', color: '#6b46c1' },
  conflict: { label: 'Conflict', color: '#c53030' },
  rejected: { label: 'Rejected', color: '#c53030' },
};

const KIND_LABELS: Record<Mutation['kind'], string> = { create: 'New', update: 'Edit', delete: 'Delete' };

function titleOf(mutation: Mutation): string {
  const title = mutation.kind === 'delete' ? undefined : mutation.payload.title;
  return `${KIND_LABELS[mutation.kind]} ${mutation.entity}${typeof title === 'string' ? `: ${title}` : ''}`;
}

function SyncRow({ item, now }: { item: SyncItem; now: number }) {
  const badge = BADGES[item.status];
  return (
    <View style={styles.row} accessible>
      <View style={styles.rowText}>
        <Text style={styles.title} numberOfLines={1}>
          {titleOf(item.mutation)}
        </Text>
        <Text style={styles.detail}>{describeStatus(item)}</Text>
        <Text style={styles.detail}>Made {formatSince(item.mutation.createdAt, now)}</Text>
      </View>
      <View style={[styles.badge, { backgroundColor: badge.color }]}>
        <Text style={styles.badgeText}>{badge.label}</Text>
      </View>
    </View>
  );
}

/** Every write still on the device with its sync status. A write leaves the list once it is synced. */
export function SyncList({ items, now }: { items: readonly SyncItem[]; now: number }) {
  return (
    <FlatList
      style={styles.list}
      data={items}
      extraData={now}
      keyExtractor={(item) => item.mutation.id}
      renderItem={({ item }) => <SyncRow item={item} now={now} />}
      ListEmptyComponent={<Text style={styles.empty}>No changes waiting to sync</Text>}
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#cbd5e0',
  },
  rowText: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '600', color: '#1a202c' },
  detail: { fontSize: 13, color: '#4a5568' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  empty: { paddingVertical: 32, textAlign: 'center', color: '#4a5568' },
});
