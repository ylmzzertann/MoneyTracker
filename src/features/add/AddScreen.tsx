import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Orb } from '@/components/Orb';
import { Sky } from '@/components/Sky';
import { Chip, GlassCircle, GlassPill, Segmented, Txt, useGlass } from '@/components/ui';
import { loadRates } from '@/db/repos/fx';
import { createInstallmentPurchase } from '@/db/repos/installments';
import { advanceRule, getRule } from '@/db/repos/recurring';
import { createTransaction, createTransfer, getTransaction, getTransfer, updateTransaction, updateTransfer } from '@/db/repos/transactions';
import type { EntryKind, TransactionInput, TransferInput, TxKind } from '@/db/types';
import { AmountSheet } from '@/features/plan/AmountSheet';
import { INSTALLMENT_CHOICES, splitInstallments } from '@/features/plan/installments';
import { checkBudgetAlerts } from '@/features/plan/usePlanRunner';
import { useAccounts, useCategories, type AccountView } from '@/hooks/useCatalog';
import { useFormat } from '@/hooks/useFormat';
import { useQuery } from '@/hooks/useQuery';
import { isSameDay, parseLocalISO, startOfDay, toLocalISO } from '@/lib/dates';
import { convertMinor } from '@/lib/fx';
import { bumpData } from '@/store/dataVersion';
import { useSettings } from '@/store/settings';
import { showToast } from '@/store/toast';
import { categoryTone, font, useTheme } from '@/theme';

import { AmountDial } from './AmountDial';
import { CategoryPicker } from './CategoryPicker';
import { DayStrip } from './DayStrip';
import { Keypad } from './Keypad';
import { TransferPicker } from './TransferPicker';

/** Where money usually goes from an account: a bank pays the card, a card is paid from a bank. */
function defaultTarget(accounts: AccountView[], from: AccountView | undefined): AccountView | undefined {
  const others = accounts.filter((a) => a.id !== from?.id);
  const preferred = from?.type === 'credit_card' ? others.find((a) => a.type === 'bank') : others.find((a) => a.type === 'credit_card');
  return preferred ?? others[0];
}

export function AddScreen() {
  const { t } = useTranslation();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { colors } = useTheme();
  const glass = useGlass();
  const params = useLocalSearchParams<{ id?: string; categoryId?: string; kind?: EntryKind; ruleId?: string; due?: string }>();
  const editId = params.id ?? null;
  const { money } = useFormat();
  const catalog = useCategories();
  const accounts = useAccounts();
  const lastAccountId = useSettings((s) => s.lastAccountId);
  const lastExpense = useSettings((s) => s.lastExpenseCategoryId);
  const lastIncome = useSettings((s) => s.lastIncomeCategoryId);
  const setSettings = useSettings((s) => s.set);
  const baseCurrency = useSettings((s) => s.baseCurrency);
  const existing = useQuery(`tx:${editId ?? ''}`, (d) => (editId ? getTransaction(d, editId) : Promise.resolve(null))).data;
  const existingTransfer = useQuery(`transfer:${editId ?? ''}`, (d) => (editId ? getTransfer(d, editId) : Promise.resolve(null))).data;
  const fx = useQuery('fx', loadRates).data;
  // Paying a recurring bill: the rule fills in the form.
  const ruleId = editId ? null : (params.ruleId ?? null);
  const rule = useQuery(`rule:${ruleId ?? ''}`, (d) => (ruleId ? getRule(d, ruleId) : Promise.resolve(null))).data;
  const due = params.due ?? rule?.nextDue ?? null;

  const [kind, setKind] = useState<EntryKind>(params.kind === 'income' || params.kind === 'transfer' ? params.kind : 'expense');
  const [amount, setAmount] = useState(0);
  const [rootId, setRootId] = useState<string | null>(null);
  const [subId, setSubId] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [merchant, setMerchant] = useState('');
  const [editingMerchant, setEditingMerchant] = useState(false);
  const [keypad, setKeypad] = useState(false);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [installments, setInstallments] = useState(1);
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  // Amount received on the other side of a cross-currency transfer, valid for the amount and accounts in `key`.
  const [received, setReceived] = useState<{ key: string; value: number } | null>(null);
  const [receivedSheet, setReceivedSheet] = useState(false);

  // Editing: copy the stored transaction into the form once it has loaded.
  if (existing && catalog && loadedId !== existing.id) {
    const catId = existing.splits[0]?.categoryId ?? null;
    const root = catId ? catalog.rootOf(catId) : undefined;
    setLoadedId(existing.id);
    setKind(existing.kind);
    setAmount(existing.amountMinor);
    setRootId(root?.id ?? null);
    setSubId(root && catId !== root.id ? catId : null);
    setAccountId(existing.accountId);
    setDay(startOfDay(parseLocalISO(existing.occurredAt)));
    setMerchant(existing.merchantName ?? '');
  }
  if (existingTransfer && loadedId !== existingTransfer.id) {
    setLoadedId(existingTransfer.id);
    setKind('transfer');
    setAmount(existingTransfer.amountMinor);
    setFromId(existingTransfer.fromAccountId);
    setToId(existingTransfer.toAccountId);
    setDay(startOfDay(parseLocalISO(existingTransfer.occurredAt)));
    setReceived({
      key: `${existingTransfer.amountMinor}:${existingTransfer.fromAccountId}:${existingTransfer.toAccountId}`,
      value: existingTransfer.toAmountMinor,
    });
  }
  if (rule && catalog && loadedId !== `rule:${rule.id}`) {
    const root = catalog.rootOf(rule.categoryId);
    const dueDay = due ? startOfDay(parseLocalISO(due)) : startOfDay(new Date());
    setLoadedId(`rule:${rule.id}`);
    setKind(rule.kind);
    setAmount(rule.amountMinor);
    setRootId(root?.id ?? null);
    setSubId(root && rule.categoryId !== root.id ? rule.categoryId : null);
    setAccountId(rule.accountId);
    setDay(dueDay > startOfDay(new Date()) ? startOfDay(new Date()) : dueDay);
    setMerchant(rule.name);
  }

  const isTransfer = kind === 'transfer';
  const categoryKind: TxKind = kind === 'income' ? 'income' : 'expense';
  const list = catalog?.topLevel(categoryKind) ?? [];
  const wanted = params.categoryId ?? (kind === 'expense' ? lastExpense : lastIncome);
  const wantedCat = wanted ? catalog?.byId.get(wanted) : undefined;
  const wantedOk = wantedCat && wantedCat.kind === kind ? wantedCat : undefined;
  const effRoot = rootId ?? (wantedOk ? (catalog?.rootOf(wantedOk.id)?.id ?? null) : (list[0]?.id ?? null));
  const effSub = rootId ? subId : wantedOk?.parentId ? wantedOk.id : null;
  const account = accounts?.find((a) => a.id === (accountId ?? lastAccountId)) ?? accounts?.[0];
  const fromAccount = accounts?.find((a) => a.id === (fromId ?? accountId ?? lastAccountId)) ?? accounts?.[0];
  const toAccount = accounts?.find((a) => a.id === toId && a.id !== fromAccount?.id) ?? defaultTarget(accounts ?? [], fromAccount);
  const currency = (isTransfer ? fromAccount?.currency : account?.currency) ?? baseCurrency;
  const crossCurrency = isTransfer && !!fromAccount && !!toAccount && fromAccount.currency !== toAccount.currency;
  const receivedKey = `${amount}:${fromAccount?.id}:${toAccount?.id}`;
  const toAmount = !crossCurrency
    ? amount
    : received?.key === receivedKey
      ? received.value
      : fx && fromAccount && toAccount
        ? convertMinor(amount, fromAccount.currency, toAccount.currency, fx.rates)
        : null;
  const editedAt = existing?.occurredAt ?? existingTransfer?.occurredAt ?? null;
  const showInstallments = !editId && !rule && kind === 'expense' && account?.type === 'credit_card';
  const count = showInstallments ? installments : 1;

  const shake = useSharedValue(0);
  const lift = useSharedValue(0);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const liftStyle = useAnimatedStyle(() => ({ transform: [{ translateY: lift.value }] }));

  const refuse = (message: string) => {
    shake.set(withSequence(withTiming(-8, { duration: 50 }), withTiming(8, { duration: 50 }), withTiming(0, { duration: 50 })));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    showToast({ message });
  };

  // Editing keeps the original time on the same day; a new entry gets now (today) or noon (another day).
  const occurredAtFor = () => {
    if (editedAt && isSameDay(parseLocalISO(editedAt), day)) return editedAt;
    const now = new Date();
    return toLocalISO(isSameDay(day, now) ? now : new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12));
  };

  const finish = (message: string) => {
    bumpData();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast({ message });
    router.back();
  };

  const saveTransfer = async () => {
    if (amount <= 0) return refuse(t('add.needAmount'));
    if (!fromAccount || !toAccount || fromAccount.id === toAccount.id) return refuse(t('add.needTwoAccounts'));
    if (!toAmount || toAmount <= 0) {
      refuse(t('add.needRate'));
      return setReceivedSheet(true);
    }
    const input: TransferInput = {
      fromAccountId: fromAccount.id,
      toAccountId: toAccount.id,
      amountMinor: amount,
      currency: fromAccount.currency,
      toAmountMinor: toAmount,
      occurredAt: occurredAtFor(),
      note: existingTransfer?.note ?? existing?.note ?? null,
      source: existingTransfer?.source ?? existing?.source ?? 'manual',
    };
    setSaving(true);
    try {
      if (editId) await updateTransfer(db, editId, input);
      else await createTransfer(db, input);
    } catch {
      setSaving(false);
      lift.set(withSpring(0));
      return refuse(t('common.error'));
    }
    finish(editId ? t('add.updated') : t('add.savedTransfer'));
  };

  const save = async () => {
    if (saving) return;
    if (kind === 'transfer') return saveTransfer();
    const categoryId = effSub ?? effRoot;
    if (amount <= 0) return refuse(t('add.needAmount'));
    if (!categoryId) return refuse(t('add.needCategory'));
    if (!account) return refuse(t('add.needAccount'));
    const input: TransactionInput = {
      kind,
      accountId: account.id,
      amountMinor: amount,
      currency: account.currency,
      occurredAt: occurredAtFor(),
      merchantName: merchant.trim() || null,
      note: existing?.note ?? existingTransfer?.note ?? null,
      channel: catalog?.byId.get(categoryId)?.channel ?? existing?.channel ?? null,
      source: rule ? 'recurring' : (existing?.source ?? existingTransfer?.source ?? 'manual'),
      externalId: rule && due ? `rec:${rule.id}:${due}` : undefined,
      splits: [{ categoryId, amountMinor: amount }],
    };
    setSaving(true);
    try {
      if (editId) await updateTransaction(db, editId, input);
      else if (count > 1) await createInstallmentPurchase(db, input, count);
      else if (rule) {
        await createTransaction(db, input, { recurringRuleId: rule.id });
        await advanceRule(db, rule, due ?? rule.nextDue);
      } else await createTransaction(db, input);
    } catch {
      setSaving(false);
      lift.set(withSpring(0));
      return refuse(t('common.error'));
    }
    setSettings(
      kind === 'expense'
        ? { lastAccountId: account.id, lastExpenseCategoryId: categoryId }
        : { lastAccountId: account.id, lastIncomeCategoryId: categoryId },
    );
    finish(editId ? t('add.updated') : count > 1 ? t('add.savedInstallments', { count }) : t('add.saved'));
    void checkBudgetAlerts(db).catch(() => {});
  };

  const flick = usePanGesture({
    runOnJS: true,
    activeOffsetY: [-8, 8],
    onUpdate: (e) => {
      lift.set(Math.min(0, e.translationY) * 0.6);
    },
    onDeactivate: (e) => {
      if (e.translationY < -60 || e.velocityY < -700) {
        lift.set(withTiming(-height, { duration: 260 }));
        void save();
      } else {
        lift.set(withSpring(0));
      }
    },
    onFinalize: (e) => {
      if (e.canceled) lift.set(withSpring(0));
    },
  });
  const tapSave = useTapGesture({ maxDistance: 10, runOnJS: true, onActivate: () => void save() });
  const saveGesture = useExclusiveGestures(flick, tapSave);

  const dialSize = Math.round(Math.min(width - 60, 300, Math.max(220, height - 540 - (showInstallments ? 56 : 0))));
  const cycleAccount = () => {
    if (!accounts || accounts.length === 0 || !account) return;
    const i = accounts.findIndex((a) => a.id === account.id);
    setAccountId(accounts[(i + 1) % accounts.length].id);
    void Haptics.selectionAsync();
  };

  return (
    <View style={styles.flex}>
      <Sky />
      <View style={[styles.flex, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 12) }]}>
        <View style={styles.header}>
          <GlassCircle icon="close" label={t('common.close')} onPress={() => router.back()} />
          <Segmented
            accessibilityLabel={t('add.titleNew')}
            itemWidth={width >= 390 ? 76 : 70}
            value={kind}
            onChange={(k) => {
              setKind(k);
              setRootId(null);
              setSubId(null);
            }}
            options={[
              { value: 'expense', label: t('kind.expense') },
              { value: 'income', label: t('kind.income') },
              { value: 'transfer', label: t('kind.transfer') },
            ]}
          />
          <GlassCircle icon={keypad ? 'donut_large' : 'dialpad'} label={keypad ? t('add.wheels') : t('add.keypad')} onPress={() => setKeypad(!keypad)} />
        </View>

        <DayStrip value={day} onChange={setDay} />

        <Animated.View style={[styles.amountArea, shakeStyle]}>
          {keypad ? (
            <Keypad value={amount} currency={currency} onChange={setAmount} />
          ) : (
            <AmountDial size={dialSize} value={amount} currency={currency} onChange={setAmount} onPressAmount={() => setKeypad(true)} />
          )}
        </Animated.View>

        {isTransfer ? (
          fromAccount && toAccount ? (
            <TransferPicker
              accounts={accounts ?? []}
              fromId={fromAccount.id}
              toId={toAccount.id}
              onChange={(from, to) => {
                setFromId(from);
                setToId(to);
              }}
            />
          ) : (
            <View style={styles.needAccounts}>
              <Txt tone="soft" size={13.5} style={styles.needText}>
                {t('add.needTwoAccounts')}
              </Txt>
              <GlassPill icon="add" iconColor={colors.accent} label={t('accounts.add')} onPress={() => router.push('/settings/accounts')} />
            </View>
          )
        ) : (
          <CategoryPicker
            categories={list}
            rootId={effRoot}
            subId={effSub}
            onChange={(r, s) => {
              setRootId(r);
              setSubId(s);
            }}
          />
        )}

        {isTransfer ? (
          <View style={styles.meta}>
            {crossCurrency && toAccount ? (
              <GlassPill
                icon="currency_exchange"
                iconColor={colors.accent}
                label={toAmount ? t('add.receives', { amount: money(toAmount, toAccount.currency) }) : t('add.receivedAdd')}
                accessibilityLabel={t('add.receivedTitle')}
                onPress={() => setReceivedSheet(true)}
                style={styles.receivedPill}
              />
            ) : (
              <Txt tone="faint" size={11.5} style={styles.transferHint}>
                {t('add.transferHint')}
              </Txt>
            )}
          </View>
        ) : (
          <View style={styles.meta}>
            {account && (
              <GlassPill
                icon={account.iconName}
                iconColor={categoryTone(account.color).light}
                label={account.name}
                accessibilityLabel={`${t('add.account')}: ${account.name}`}
                onPress={accounts && accounts.length > 1 ? cycleAccount : undefined}
                style={styles.metaPill}
              />
            )}
            {editingMerchant ? (
              <View style={[styles.merchantInput, glass]}>
                <Icon name="storefront" size={18} color={colors.textSoft} />
                <TextInput
                  autoFocus
                  value={merchant}
                  onChangeText={setMerchant}
                  onSubmitEditing={() => setEditingMerchant(false)}
                  onBlur={() => setEditingMerchant(false)}
                  placeholder={t('add.merchantPlaceholder')}
                  placeholderTextColor={colors.textFaint}
                  returnKeyType="done"
                  accessibilityLabel={t('add.merchant')}
                  style={[styles.input, { color: colors.text, fontFamily: font.semibold }]}
                />
              </View>
            ) : (
              <GlassPill icon="storefront" label={merchant || t('add.merchantAdd')} onPress={() => setEditingMerchant(true)} style={styles.metaPill} />
            )}
          </View>
        )}

        {showInstallments && (
          <View style={styles.installments}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.installmentChips}>
              {INSTALLMENT_CHOICES.map((n) => (
                <Chip
                  key={n}
                  label={n === 1 ? t('add.singlePayment') : t('add.installmentChip', { count: n })}
                  selected={installments === n}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setInstallments(n);
                  }}
                />
              ))}
            </ScrollView>
            {installments > 1 && amount > 0 && (
              <Txt tone="muted" size={11} style={styles.installmentHint}>
                {t('add.installmentHint', { count: installments, amount: money(splitInstallments(amount, installments)[installments - 1], currency) })}
              </Txt>
            )}
          </View>
        )}

        <View style={styles.saveArea}>
          <Icon name="keyboard_double_arrow_up" size={22} color={colors.accent} style={styles.arrows} />
          <GestureDetector gesture={saveGesture}>
            <Animated.View
              style={liftStyle}
              accessible
              accessibilityRole="button"
              accessibilityLabel={editId ? t('add.swipeToUpdate') : t('common.save')}
              accessibilityActions={[{ name: 'activate' }]}
              onAccessibilityAction={() => void save()}>
              <Orb icon="check" size={62} />
            </Animated.View>
          </GestureDetector>
          <Txt tone="faint" size={10.5} style={styles.saveHint}>
            {t('add.flickToSave')}
          </Txt>
        </View>
      </View>

      {receivedSheet && toAccount && (
        <AmountSheet
          title={t('add.receivedTitle')}
          subtitle={toAccount.name}
          currency={toAccount.currency}
          initial={toAmount ?? 0}
          onSubmit={(v) => {
            setReceived({ key: receivedKey, value: v });
            setReceivedSheet(false);
          }}
          onClose={() => setReceivedSheet(false)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 },
  amountArea: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 220 },
  meta: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingHorizontal: 16, marginTop: 10 },
  metaPill: { maxWidth: 180, height: 40 },
  merchantInput: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, borderRadius: 999, paddingHorizontal: 14, minWidth: 180 },
  input: { flex: 1, fontSize: 13, paddingVertical: 0 },
  saveArea: { alignItems: 'center', gap: 6, marginTop: 14 },
  installments: { marginTop: 10, gap: 4 },
  installmentChips: { gap: 8, paddingHorizontal: 16 },
  installmentHint: { textAlign: 'center' },
  needAccounts: { alignItems: 'center', gap: 12, paddingHorizontal: 32, minHeight: 120, justifyContent: 'center' },
  needText: { textAlign: 'center', lineHeight: 20 },
  receivedPill: { height: 40, maxWidth: 300 },
  transferHint: { textAlign: 'center', height: 40, lineHeight: 40 },
  arrows: { opacity: 0.7 },
  saveHint: { letterSpacing: 0.4 },
});
