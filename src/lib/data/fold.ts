// Search folding, shared by the prep script (Node) and the browser so both sides match:
// lowercase, strip combining accents, and spell out letters NFD does not decompose.
const EXTRA: Record<string, string> = { ß: 'ss', ø: 'o', đ: 'd', ł: 'l', æ: 'ae', œ: 'oe', ı: 'i', þ: 'th', ð: 'd' };
const EXTRA_RE = new RegExp(`[${Object.keys(EXTRA).join('')}]`, 'g');

export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(EXTRA_RE, c => EXTRA[c]);
}
