/** Longest message text a link may carry; a bank SMS is a few hundred characters. */
export const MAX_LINK_TEXT = 10_000;

/**
 * The bank message carried by an import link (moneytracker://import?text=…),
 * e.g. from an iOS Shortcuts automation that runs when the bank texts.
 * Returns null when the link has no usable text.
 */
export function linkText(param: string | string[] | undefined): string | null {
  let text = Array.isArray(param) ? param.join('\n') : param;
  if (!text) return null;
  // Form-style encoding turns spaces into "+"; a real message always has spaces.
  if (!/\s/.test(text) && text.includes('+')) text = text.replace(/\+/g, ' ');
  text = text.trim().slice(0, MAX_LINK_TEXT);
  return text || null;
}
