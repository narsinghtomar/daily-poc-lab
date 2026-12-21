import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import { formatSince, type Connectivity } from './src/network/connectivity.ts';
import { useConnectivity } from './src/network/useConnectivity.ts';
import { appStore } from './src/storage/mmkvStore.ts';

const STATUS_COLORS: Record<Connectivity, string> = {
  online: '#1f9d55',
  offline: '#c53030',
  unknown: '#718096',
};

export default function App() {
  const { status, type, lastOnlineAt } = useConnectivity(appStore);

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
  detail: { fontSize: 15, color: '#4a5568' },
});
