import { draftFromText, parseDefaults } from '@/features/import/draft';
import { linkText, MAX_LINK_TEXT } from '@/features/import/link';

describe('import links', () => {
  it('reads the message a link carries', () => {
    expect(linkText(undefined)).toBeNull();
    expect(linkText('   ')).toBeNull();
    expect(linkText('  Kartinizla 250,00 TL harcama  ')).toBe('Kartinizla 250,00 TL harcama');
    expect(linkText(['first message', 'second message'])).toBe('first message\nsecond message');
  });

  it('undoes form-style "+" spaces but keeps a real plus sign', () => {
    expect(linkText('Kartinizla+250,00+TL+harcama')).toBe('Kartinizla 250,00 TL harcama');
    expect(linkText('Hesabiniza +500 TL yatirildi')).toBe('Hesabiniza +500 TL yatirildi');
  });

  it('caps very long text', () => {
    expect(linkText('a '.repeat(MAX_LINK_TEXT))?.length).toBeLessThanOrEqual(MAX_LINK_TEXT);
  });

  it('turns a linked bank SMS into a review draft', () => {
    const text = linkText('1234 ile biten kartinizla 23.11.2026 tarihinde MIGROS KADIKOY isyerinde 250,00 TL harcama yapilmistir.');
    const draft = draftFromText(text!, parseDefaults('TR', 'tr'), new Date(2026, 10, 23, 12));
    expect(draft.source).toBe('sms');
    expect(draft.candidates).toHaveLength(1);
    expect(draft.candidates[0]).toMatchObject({ amount: 250, last4: '1234', kind: 'expense' });
  });
});
