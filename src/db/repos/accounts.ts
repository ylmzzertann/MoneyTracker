import type { SQLiteDatabase } from 'expo-sqlite';

import { toLocalISO } from '@/lib/dates';
import { newId, nowUtc } from '@/lib/id';

import type { AccountType } from '../defaults';
import { LOCAL_HOUSEHOLD } from '../migrations';
import type { Account, AccountInput } from '../types';

type AccountRow = {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
  icon: string;
  color: string;
  statement_day: number | null;
  due_day: number | null;
  credit_limit_minor: number | null;
  is_shared: number;
  sort_order: number;
  archived: number;
  opening_balance_minor: number;
};

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  type: r.type,
  currency: r.currency,
  icon: r.icon,
  color: r.color,
  statementDay: r.statement_day,
  dueDay: r.due_day,
  creditLimitMinor: r.credit_limit_minor,
  isShared: r.is_shared === 1,
  sortOrder: r.sort_order,
  archived: r.archived === 1,
  openingBalanceMinor: r.opening_balance_minor,
});

export async function listAccounts(db: SQLiteDatabase, includeArchived = false): Promise<Account[]> {
  const rows = await db.getAllAsync<AccountRow>(
    `SELECT * FROM accounts WHERE deleted_at IS NULL ${includeArchived ? '' : 'AND archived = 0'}
     ORDER BY archived, sort_order, created_at`,
  );
  return rows.map(toAccount);
}

export async function getAccount(db: SQLiteDatabase, id: string): Promise<Account | null> {
  const r = await db.getFirstAsync<AccountRow>('SELECT * FROM accounts WHERE id = ?', id);
  return r ? toAccount(r) : null;
}

export async function createAccount(db: SQLiteDatabase, input: AccountInput): Promise<string> {
  const id = newId();
  const now = nowUtc();
  const order = await db.getFirstAsync<{ n: number }>('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM accounts');
  await db.runAsync(
    `INSERT INTO accounts (id, household_id, name, type, currency, icon, color, statement_day, due_day,
       credit_limit_minor, is_shared, sort_order, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    id,
    LOCAL_HOUSEHOLD,
    input.name.trim(),
    input.type,
    input.currency,
    input.icon,
    input.color,
    input.statementDay,
    input.dueDay,
    input.creditLimitMinor,
    input.isShared ? 1 : 0,
    order?.n ?? 0,
    now,
    now,
  );
  return id;
}

export async function updateAccount(db: SQLiteDatabase, id: string, input: AccountInput): Promise<void> {
  await db.runAsync(
    `UPDATE accounts SET name = ?, type = ?, currency = ?, icon = ?, color = ?, statement_day = ?, due_day = ?,
       credit_limit_minor = ?, is_shared = ?, updated_at = ? WHERE id = ?`,
    input.name.trim(),
    input.type,
    input.currency,
    input.icon,
    input.color,
    input.statementDay,
    input.dueDay,
    input.creditLimitMinor,
    input.isShared ? 1 : 0,
    nowUtc(),
    id,
  );
}

export async function setAccountArchived(db: SQLiteDatabase, id: string, archived: boolean): Promise<void> {
  await db.runAsync('UPDATE accounts SET archived = ?, updated_at = ? WHERE id = ?', archived ? 1 : 0, nowUtc(), id);
}

/**
 * Balance of every account as of `asOf` (default now): the opening balance,
 * plus income, minus expenses, minus transfers out, plus transfers in. Future
 * rows such as booked installments are left out until their date.
 */
export async function accountBalances(db: SQLiteDatabase, asOf: string = toLocalISO(new Date())): Promise<Record<string, number>> {
  const rows = await db.getAllAsync<{ id: string; balance: number }>(
    `SELECT a.id,
            a.opening_balance_minor
            + COALESCE((SELECT SUM(CASE WHEN t.kind = 'income' THEN t.amount_minor ELSE -t.amount_minor END)
                        FROM transactions t
                        WHERE t.account_id = a.id AND t.deleted_at IS NULL AND t.occurred_at <= ?), 0)
            + COALESCE((SELECT SUM(COALESCE(t.transfer_amount_minor, t.amount_minor))
                        FROM transactions t
                        WHERE t.kind = 'transfer' AND t.transfer_account_id = a.id AND t.deleted_at IS NULL
                          AND t.occurred_at <= ?), 0) AS balance
     FROM accounts a WHERE a.deleted_at IS NULL`,
    asOf,
    asOf,
  );
  return Object.fromEntries(rows.map((r) => [r.id, r.balance]));
}

/**
 * Makes today's balance equal `balanceMinor` (what the bank shows) by moving
 * the opening balance; the transactions themselves stay as they are.
 */
export async function setCurrentBalance(db: SQLiteDatabase, accountId: string, balanceMinor: number): Promise<void> {
  const account = await getAccount(db, accountId);
  if (!account) throw new Error('Account not found');
  const current = (await accountBalances(db))[accountId] ?? account.openingBalanceMinor;
  const opening = balanceMinor - (current - account.openingBalanceMinor);
  await db.runAsync('UPDATE accounts SET opening_balance_minor = ?, updated_at = ? WHERE id = ?', opening, nowUtc(), accountId);
}
