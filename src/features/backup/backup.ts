import type { SQLiteDatabase, SQLiteStatement } from 'expo-sqlite';

import { SCHEMA_VERSION, seedSystemCategories } from '@/db/migrations';
import type { SettingsState } from '@/store/settings';

/**
 * A backup is one JSON file with every row of every table (soft-deleted rows
 * too, so imports keep recognising what was removed) and the settings that
 * belong to the data. It is restored by replacing everything on the phone.
 */
export const BACKUP_APP = 'money-tracker';
export const BACKUP_FORMAT = 1;

/** Every table that holds user data; restore empties and refills each one. */
export const BACKUP_TABLES = [
  'accounts',
  'categories',
  'merchants',
  'transactions',
  'transaction_splits',
  'fx_rates',
  'budgets',
  'recurring_rules',
  'installment_plans',
  'goals',
  'goal_contributions',
  'import_hints',
] as const;

type Value = string | number | null;
export type BackupRow = Record<string, Value>;

/** Settings that describe the data; device ones (lock, reminder permission) stay with the phone. */
const SETTING_CHECKS: { [K in keyof SettingsState]?: (v: unknown) => boolean } = {
  language: (v) => v === 'system' || v === 'en' || v === 'tr',
  region: (v) => v === 'US' || v === 'TR' || v === 'OTHER',
  baseCurrency: (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v),
  theme: (v) => v === 'system' || v === 'light' || v === 'dark',
  weekStart: (v) => v === 0 || v === 1,
  hideAmounts: (v) => typeof v === 'boolean',
  notifyBudgets: (v) => typeof v === 'boolean',
  reminderHour: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23,
  lastAccountId: (v) => v === null || typeof v === 'string',
  lastExpenseCategoryId: (v) => v === null || typeof v === 'string',
  lastIncomeCategoryId: (v) => v === null || typeof v === 'string',
};

export type Backup = {
  app: typeof BACKUP_APP;
  format: typeof BACKUP_FORMAT;
  /** Database schema version the rows were written with. */
  schema: number;
  createdAt: string;
  appVersion: string;
  settings: Partial<SettingsState>;
  tables: Record<string, BackupRow[]>;
};

export type BackupProblem = 'notBackup' | 'newer' | 'broken' | 'tooLarge';

export class BackupError extends Error {
  constructor(readonly problem: BackupProblem) {
    super(`Backup error: ${problem}`);
  }
}

/** The settings worth carrying over, checked one by one. */
export function backupSettings(settings: Partial<SettingsState>): Partial<SettingsState> {
  const out: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(SETTING_CHECKS)) {
    const value = (settings as Record<string, unknown>)[key];
    if (value !== undefined && check(value)) out[key] = value;
  }
  return out as Partial<SettingsState>;
}

export async function buildBackup(db: SQLiteDatabase, settings: SettingsState, appVersion: string, now = new Date()): Promise<Backup> {
  const tables: Record<string, BackupRow[]> = {};
  for (const table of BACKUP_TABLES) tables[table] = await db.getAllAsync<BackupRow>(`SELECT * FROM ${table}`);
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    schema: SCHEMA_VERSION,
    createdAt: now.toISOString(),
    appVersion,
    settings: backupSettings(settings),
    tables,
  };
}

export function backupFileName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `money-tracker-backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

const isValue = (v: unknown): v is Value => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads a backup file's text; throws a BackupError saying what is wrong with it. */
export function parseBackup(text: string, schemaVersion = SCHEMA_VERSION): Backup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BackupError(text.trimStart().startsWith('{') ? 'broken' : 'notBackup');
  }
  if (!isObject(json) || json.app !== BACKUP_APP) throw new BackupError('notBackup');
  if (json.format !== BACKUP_FORMAT || typeof json.schema !== 'number') throw new BackupError(typeof json.format === 'number' && json.format > BACKUP_FORMAT ? 'newer' : 'broken');
  if (json.schema > schemaVersion) throw new BackupError('newer');
  if (!isObject(json.tables) || typeof json.createdAt !== 'string') throw new BackupError('broken');

  const tables: Record<string, BackupRow[]> = {};
  for (const table of BACKUP_TABLES) {
    const rows = json.tables[table] ?? [];
    if (!Array.isArray(rows)) throw new BackupError('broken');
    for (const row of rows) {
      if (!isObject(row) || !Object.values(row).every(isValue)) throw new BackupError('broken');
    }
    tables[table] = rows as BackupRow[];
  }
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    schema: json.schema,
    createdAt: json.createdAt,
    appVersion: typeof json.appVersion === 'string' ? json.appVersion : '',
    settings: isObject(json.settings) ? backupSettings(json.settings as Partial<SettingsState>) : {},
    tables,
  };
}

/** What the confirmation tells the user about a backup. */
export function summarizeBackup(b: Backup): { createdAt: string; transactions: number; accounts: number } {
  const live = (rows: BackupRow[] | undefined) => (rows ?? []).filter((r) => r.deleted_at === null || r.deleted_at === undefined).length;
  return { createdAt: b.createdAt, transactions: live(b.tables.transactions), accounts: live(b.tables.accounts) };
}

/**
 * Replaces all data with the backup's, all or nothing. Columns are matched by
 * name, so a backup from an older schema fills the columns it knows and the
 * newer ones take their defaults.
 */
export async function restoreBackup(db: SQLiteDatabase, backup: Backup): Promise<void> {
  const statements: SQLiteStatement[] = [];
  try {
    await db.withTransactionAsync(async () => {
      for (const table of BACKUP_TABLES) {
        const columns = new Set((await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`)).map((c) => c.name));
        await db.execAsync(`DELETE FROM ${table}`);
        const prepared = new Map<string, SQLiteStatement>();
        for (const row of backup.tables[table] ?? []) {
          const keys = Object.keys(row).filter((k) => columns.has(k));
          if (keys.length === 0) continue;
          const signature = keys.join(',');
          let statement = prepared.get(signature);
          if (!statement) {
            statement = await db.prepareAsync(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`);
            prepared.set(signature, statement);
            statements.push(statement);
          }
          await statement.executeAsync(keys.map((k) => row[k]));
        }
      }
    });
  } finally {
    for (const statement of statements) await statement.finalizeAsync().catch(() => {});
  }
  await seedSystemCategories(db);
}

/** Settings to apply after a restore: the backup's, on top of the defaults the app needs. */
export function settingsAfterRestore(backup: Backup): Partial<SettingsState> {
  // monthlyBudgetMinor is the phase-1 budget; clearing it stops it being copied over the restored budgets.
  return { ...backup.settings, onboarded: true, fabHintSeen: true, monthlyBudgetMinor: null };
}
