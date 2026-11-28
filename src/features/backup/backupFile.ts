import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { BackupError } from './backup';

const MAX_BYTES = 50 * 1024 * 1024;

/** Writes the backup to a temporary file and opens the share sheet (Save to Files, iCloud Drive, Drive…). */
export async function shareBackupFile(name: string, text: string): Promise<boolean> {
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  await file.write(text);
  if (!(await Sharing.isAvailableAsync())) return false;
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: name });
  return true;
}

/** Lets the user pick a backup file; null when they cancel. */
export async function pickBackupText(): Promise<string | null> {
  // Some Android file providers label .json files as octet-stream, so accept anything and check the content.
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  if (picked.canceled) return null;
  if (picked.result.size > MAX_BYTES) throw new BackupError('tooLarge');
  return picked.result.text();
}
