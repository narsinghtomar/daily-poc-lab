import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatSince, type Connectivity } from './src/network/connectivity.ts';
import { useConnectivity } from './src/network/useConnectivity.ts';
import { appQueue } from './src/queue/appQueue.ts';
import { randomId } from './src/queue/mutationQueue.ts';
import { usePendingMutations } from './src/queue/useMutationQueue.ts';
import { appStore } from './src/storage/mmkvStore.ts';
import { appReplayer, STALE_NOTE } from './src/sync/appReplayer.ts';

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
  const refused = pending.filter((m) => m.issue).length;

  useEffect(() => {
    void appReplayer.setOnline(status === 'online');
  }, [status]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Offline Sync</Text>
      <View
        style={[styles.pill, { backgroundColor: STATUS_COLORS[status] }]}
        accessibilityRole="text"
        accessibilityLabel={`Network status: ${status}`}
      >
        <Text style={styles.pillText}>{status.toUpperCase()}</Text>
      </View>
      <Text style={styles.detail}>Connection: {type}</Text>
      <Text style={styles.detail}>Last online: {status === 'online' ? 'now' : formatSince(lastOnlineAt, Date.now())}</Text>
      <Text style={styles.detail}>Pending writes: {pending.length}</Text>
      <Text style={styles.detail}>Refused by server: {refused}</Text>
      <Pressable style={styles.button} accessibilityRole="button" onPress={queueSampleNote}>
        <Text style={styles.buttonText}>Queue a sample note</Text>
      </Pressable>
      <Pressable style={styles.button} accessibilityRole="button" onPress={queueStaleEdit}>
        <Text style={styles.buttonText}>Queue a stale edit</Text>
      </Pressable>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  title: { fontSize: 22, fontWeight: '600' },
  pill: { paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999 },
  pillText: { color: '#fff', fontWeight: '700', letterSpacing: 1 },
  button: { paddingHorizontal: 20, paddingVertical: 12, borderRadius: 8, backgroundColor: '#2b6cb0' },
  buttonText: { color: '#fff', fontWeight: '600' },
  detail: { fontSize: 15, color: '#4a5568' },
});
