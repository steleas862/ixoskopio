import { type ReactNode } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { CREAM, DIM, FONT } from './room';

/** A sheet of black glass for instructions and choices. */
export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}
export function CardTitle({ children }: { children: ReactNode }) {
  return <Text style={s.title}>{children}</Text>;
}
export function CardText({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  return <Text style={[s.text, strong && { color: CREAM, fontWeight: '600' }]}>{children}</Text>;
}

const s = StyleSheet.create({
  card: {
    backgroundColor: 'rgba(13,13,15,0.95)', borderRadius: 26, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: 'rgba(255,255,255,0.11)', padding: 20, gap: 12,
    shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 24, shadowOffset: { width: 0, height: 12 },
  },
  title: { fontFamily: FONT, fontSize: 21, fontWeight: '600', color: CREAM },
  text: { fontFamily: FONT, fontSize: 15.5, lineHeight: 22, color: DIM },
});
