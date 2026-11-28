import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Chip, Txt, useGlass } from '@/components/ui';
import type { AccountView } from '@/hooks/useCatalog';
import { categoryTone, useTheme } from '@/theme';

/**
 * Two rows of account chips, "from" over "to", joined by a swap button.
 * Picking the account that is already on the other side swaps the two.
 */
export function TransferPicker({
  accounts,
  fromId,
  toId,
  onChange,
}: {
  accounts: AccountView[];
  fromId: string;
  toId: string;
  onChange: (fromId: string, toId: string) => void;
}) {
  const { t } = useTranslation();
  const { colors, isDark } = useTheme();
  const glass = useGlass();

  const pick = (side: 'from' | 'to', id: string) => {
    void Haptics.selectionAsync();
    if (side === 'from') onChange(id, id === toId ? fromId : toId);
    else onChange(id === fromId ? toId : fromId, id);
  };

  const row = (side: 'from' | 'to', value: string) => (
    <View style={styles.side}>
      <Txt tone="muted" weight="bold" size={10.5} style={styles.label}>
        {side === 'from' ? t('add.from') : t('add.to')}
      </Txt>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {accounts.map((a) => {
          const tone = categoryTone(a.color);
          return (
            <Chip
              key={a.id}
              label={a.name}
              icon={a.iconName}
              iconColor={isDark ? tone.light : tone.deep}
              selected={a.id === value}
              onPress={() => pick(side, a.id)}
            />
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.wrap}>
      {row('from', fromId)}
      <View style={styles.swapRow}>
        <View style={[styles.line, { backgroundColor: colors.hairline }]} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('add.swapAccounts')}
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            onChange(toId, fromId);
          }}
          style={({ pressed }) => [styles.swap, glass, pressed && styles.pressed]}>
          <Icon name="swap_vert" size={18} color={colors.accent} />
        </Pressable>
        <View style={[styles.line, { backgroundColor: colors.hairline }]} />
      </View>
      {row('to', toId)}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  side: { gap: 6 },
  label: { letterSpacing: 1.6, textTransform: 'uppercase', paddingHorizontal: 22 },
  chips: { gap: 8, paddingHorizontal: 20 },
  swapRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 32, marginVertical: 4 },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
  swap: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  pressed: { transform: [{ scale: 0.94 }] },
});
