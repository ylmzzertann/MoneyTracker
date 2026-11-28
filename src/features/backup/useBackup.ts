import Constants from 'expo-constants';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useFormat } from '@/hooks/useFormat';
import { confirmAsync } from '@/lib/confirm';
import { bumpData } from '@/store/dataVersion';
import { useSettings } from '@/store/settings';
import { showToast } from '@/store/toast';

import { BackupError, backupFileName, buildBackup, parseBackup, restoreBackup, settingsAfterRestore, summarizeBackup } from './backup';
import { pickBackupText, shareBackupFile } from './backupFile';

/** Backing up to a file and restoring from one, with the messages and the confirmation around them. */
export function useBackup() {
  const { t } = useTranslation();
  const db = useSQLiteContext();
  const { date } = useFormat();
  const setSettings = useSettings((s) => s.set);
  const [busy, setBusy] = useState(false);

  const problemMessage = (e: unknown) => t(`backup.${e instanceof BackupError ? e.problem : 'broken'}`);

  const backup = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await buildBackup(db, useSettings.getState(), Constants.expoConfig?.version ?? '1.0.0');
      const shared = await shareBackupFile(backupFileName(), JSON.stringify(data));
      if (shared) setSettings({ lastBackupAt: new Date().toISOString() });
      else showToast({ message: t('common.error') });
    } catch {
      showToast({ message: t('common.error') });
    }
    setBusy(false);
  };

  /** Resolves true when the data was replaced. */
  const restore = async (): Promise<boolean> => {
    if (busy) return false;
    let text: string | null;
    try {
      text = await pickBackupText();
    } catch (e) {
      showToast({ message: problemMessage(e) });
      return false;
    }
    if (text === null) return false;

    let parsed;
    try {
      parsed = parseBackup(text);
    } catch (e) {
      showToast({ message: problemMessage(e) });
      return false;
    }
    const summary = summarizeBackup(parsed);
    const confirmed = await confirmAsync({
      title: t('backup.restoreTitle'),
      message: t('backup.restoreBody', {
        date: date(new Date(summary.createdAt), { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        count: summary.transactions,
      }),
      confirmLabel: t('backup.restoreConfirm'),
      cancelLabel: t('common.cancel'),
      destructive: true,
    });
    if (!confirmed) return false;

    setBusy(true);
    try {
      await restoreBackup(db, parsed);
      setSettings(settingsAfterRestore(parsed));
      bumpData();
      showToast({ message: t('backup.restored') });
      return true;
    } catch {
      showToast({ message: t('common.error') });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { backup, restore, busy };
}
