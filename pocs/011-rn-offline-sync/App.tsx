import { useEffect, useMemo } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { formatSince, type Connectivity } from './src/network/connectivity.ts';
import { useConnectivity } from './src/network/useConnectivity.ts';
import { appQueue } from './src/queue/appQueue.ts';
import { randomId } from './src/queue/mutationQueue.ts';
import { usePendingMutations } from './src/queue/useMutationQueue.ts';
import { appStore } from './src/storage/mmkvStore.ts';
import { appReplayer, STALE_NOTE } from './src/sync/appReplayer.ts';
import { offlineMessage, toSyncItems } from './src/sync/syncStatus.ts';
import { useReplayActivity } from './src/sync/useReplayActivity.ts';
import { OfflineBanner } from './src/ui/OfflineBanner.tsx';
import { SyncList } from './src/ui/SyncList.tsx';
import { useNow } from './src/ui/useNow.ts';

const STATUS_COLORS: Record<Connectivity, string> = {
  online: '#1f9d55',
  offline: '#c53030',
  unknown: '#718096',
};

function queueSampleNote() {
  appQueue.enqueue({
    kind: 'create',
    entity: 'note',
    entityId: randomId(),
    payload: { title: 'Sample note' },
  });
  void appReplayer.run();
}

/** Edits a note using an old version of it, so the server reports a conflict. */
function queueStaleEdit() {
  appQueue.enqueue({ kind: 'update', ...STALE_NOTE, payload: { title: 'Edited from an old copy' } });
  void appReplayer.run();
}

export default function App() {
  const { status, type, lastOnlineAt } = useConnectivity(appStore);
  const pending = usePendingMutations(appQueue);
  const activity = useReplayActivity(appReplayer);
  const items = useMemo(() => toSyncItems(pending, activity), [pending, activity]);
  const now = useNow();

  useEffect(() => {
    void appReplayer.setOnline(status === 'online');
  }, [status]);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Offline Sync</Text>
          <View
            style={[styles.pill, { backgroundColor: STATUS_COLORS[status] }]}
            accessible
            accessibilityLabel={`Network status: ${status}`}
          >
            <Text style={styles.pillText}>{status.toUpperCase()}</Text>
          </View>
        </View>
        {status === 'offline' && (
          <OfflineBanner message={offlineMessage(items)} lastOnline={formatSince(lastOnlineAt, now)} />
        )}
        <Text style={styles.detail}>
          Connection: {type} · Not synced: {items.length}
        </Text>
        <SyncList items={items} now={now} />
        <Pressable style={styles.button} accessibilityRole="button" onPress={queueSampleNote}>
          <Text style={styles.buttonText}>Queue a sample note</Text>
        </Pressable>
        <Pressable style={styles.button} accessibilityRole="button" onPress={queueStaleEdit}>
          <Text style={styles.buttonText}>Queue a stale edit</Text>
        </Pressable>
        <StatusBar style="auto" />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 22, fontWeight: '600' },
  pill: { paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999 },
  pillText: { color: '#fff', fontWeight: '700', letterSpacing: 1 },
  button: { paddingHorizontal: 20, paddingVertical: 12, borderRadius: 8, backgroundColor: '#2b6cb0', alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '600' },
  detail: { fontSize: 15, color: '#4a5568' },
});
