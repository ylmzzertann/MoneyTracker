import type { ConfirmOptions } from './confirm';

/** Web: React Native's Alert does nothing in the browser, so use the browser's own dialog. */
export function confirmAsync({ title, message }: ConfirmOptions): Promise<boolean> {
  return Promise.resolve(window.confirm(`${title}\n\n${message}`));
}
