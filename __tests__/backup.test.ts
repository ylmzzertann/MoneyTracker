import { SCHEMA_VERSION } from '@/db/migrations';
import type { Account } from '@/db/types';
import {
  BACKUP_APP,
  BACKUP_FORMAT,
  BackupError,
  backupFileName,
  backupSettings,
  parseBackup,
  settingsAfterRestore,
  summarizeBackup,
} from '@/features/backup/backup';
import type { CardSummary } from '@/features/plan/cardSummary';
import { cardCycle } from '@/features/plan/cards';
import { buildUpcoming } from '@/features/plan/upcoming';

const sample = (patch: Record<string, unknown> = {}) =>
  JSON.stringify({
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    schema: SCHEMA_VERSION,
    createdAt: '2026-11-23T10:00:00.000Z',
    appVersion: '1.0.0',
    settings: { language: 'tr', baseCurrency: 'TRY', biometricLock: true, weekStart: 7 },
    tables: {
      accounts: [{ id: 'a1', name: 'Banka', deleted_at: null }],
      transactions: [
        { id: 't1', amount_minor: 1500, deleted_at: null },
        { id: 't2', amount_minor: 900, deleted_at: '2026-11-01T00:00:00Z' },
      ],
    },
    ...patch,
  });

const problem = (text: string) => {
  try {
    parseBackup(text);
  } catch (e) {
    return e instanceof BackupError ? e.problem : 'other';
  }
  return null;
};

describe('backup files', () => {
  it('reads a backup and fills in missing tables', () => {
    const b = parseBackup(sample());
    expect(b.tables.accounts).toHaveLength(1);
    expect(b.tables.goals).toEqual([]);
    expect(summarizeBackup(b)).toEqual({ createdAt: '2026-11-23T10:00:00.000Z', transactions: 1, accounts: 1 });
  });

  it('keeps only valid data settings, never device ones', () => {
    const b = parseBackup(sample());
    expect(b.settings).toEqual({ language: 'tr', baseCurrency: 'TRY' });
    expect(backupSettings({ theme: 'dark', reminderHour: 25, lastAccountId: null })).toEqual({ theme: 'dark', lastAccountId: null });
    expect(settingsAfterRestore(b)).toMatchObject({ language: 'tr', onboarded: true, monthlyBudgetMinor: null });
  });

  it('says what is wrong with a bad file', () => {
    expect(problem('Tarih;Tutar\n01.11.2026;100')).toBe('notBackup');
    expect(problem('{"app": "money-tracker", "format": 1')).toBe('broken');
    expect(problem(JSON.stringify({ app: 'other' }))).toBe('notBackup');
    expect(problem(sample({ schema: SCHEMA_VERSION + 1 }))).toBe('newer');
    expect(problem(sample({ format: BACKUP_FORMAT + 1 }))).toBe('newer');
    expect(problem(sample({ tables: { transactions: [{ id: 't1', nested: { a: 1 } }] } }))).toBe('broken');
    expect(problem(sample({ tables: { accounts: 'nope' } }))).toBe('broken');
  });

  it('names the file after the day', () => {
    expect(backupFileName(new Date(2026, 0, 5, 9))).toBe('money-tracker-backup-2026-01-05.json');
  });
});

describe('card payments', () => {
  const account: Account = {
    id: 'c1',
    name: 'Kart',
    type: 'credit_card',
    currency: 'TRY',
    icon: 'credit_card',
    color: '#A78BFA',
    statementDay: 10,
    dueDay: 20,
    creditLimitMinor: null,
    isShared: false,
    sortOrder: 0,
    archived: false,
    openingBalanceMinor: 0,
  };
  const now = new Date(2026, 10, 14);
  const card = (paid: number): CardSummary => ({
    account,
    cycle: cardCycle(10, 20, now),
    lastStatementAmount: 500000,
    paidSinceClose: paid,
    lastStatementDue: Math.max(0, 500000 - paid),
    currentAmount: 0,
    future: [],
    futureTotal: 0,
  });

  it('drops a paid statement from what is due and shows the rest of a partial one', () => {
    expect(buildUpcoming([], [card(0)], now).map((u) => u.type === 'card' && u.amount)).toEqual([500000]);
    expect(buildUpcoming([], [card(200000)], now).map((u) => u.type === 'card' && u.amount)).toEqual([300000]);
    expect(buildUpcoming([], [card(500000)], now)).toEqual([]);
  });
});
