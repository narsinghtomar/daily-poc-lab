import { StyleSheet, Text, View } from 'react-native';

interface Props {
  message: string;
  /** For example "3 min ago". */
  lastOnline: string;
}

/** Shown only when the device is known to be offline, never while that is still being checked. */
export function OfflineBanner({ message, lastOnline }: Props) {
  return (
    <View style={styles.banner} accessible accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={styles.title}>You are offline</Text>
      <Text style={styles.text}>{message}</Text>
      <Text style={styles.text}>Last online: {lastOnline}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { padding: 12, borderRadius: 8, backgroundColor: '#9b2c2c', gap: 2 },
  title: { color: '#fff', fontWeight: '700', fontSize: 15 },
  text: { color: '#fff', fontSize: 14 },
});
