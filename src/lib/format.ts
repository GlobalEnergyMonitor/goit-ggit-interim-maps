const int = new Intl.NumberFormat('en', { maximumFractionDigits: 0 });
const dec = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

export const fmtInt = (n: number) => int.format(n);
/** capacity: whole numbers for big values, up to 2 decimals for small ones */
export const fmtCap = (n: number) => (Math.abs(n) >= 100 ? int.format(n) : dec.format(n));
/** compact capacity for tight spaces: 1,234 MW / 12.3 GW / 1.2 TW */
export function fmtMw(mw: number, unit = 'MW') {
  if (unit !== 'MW') return `${fmtCap(mw)} ${unit}`;
  if (mw >= 1e6) return `${dec.format(mw / 1e6)} TW`;
  if (mw >= 1e4) return `${new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(mw / 1e3)} GW`;
  return `${int.format(mw)} MW`;
}
/** capacity in GW for facet lists: one unit throughout so the column compares at a glance */
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const one = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
/** the unit the panel (summary, facet lists, chart, map key) shows a capacity unit in: thousands add up
 *  to unreadable totals (649.91K ttpa), so they are shown in the next unit up (650 Mtpa) */
const PANEL_UNITS: Record<string, { name: string; per: number }> = {
  MW: { name: 'GW', per: 1e3 },
  ttpa: { name: 'Mtpa', per: 1e3 },
  'million USD': { name: 'billion USD', per: 1e3 },
};
export const panelUnit = (unit: string) => PANEL_UNITS[unit] ?? { name: unit, per: 1 };
export function fmtGw(mw: number, unit = 'MW') {
  // other units (Mtpa, boe/d, …): as they are or in their panel unit, shortened from 10,000 (1.05M boe/d)
  if (unit !== 'MW') {
    const u = panelUnit(unit), v = mw / u.per, a = Math.abs(v);
    const n = a >= 1e4 ? compact.format(v) : u.per === 1 ? fmtCap(v) : a >= 100 ? int.format(v) : a >= 10 ? one.format(v) : a > 0 && a < 0.005 ? '<0.01' : dec.format(v);
    return `${n} ${u.name}`.trim();
  }
  const gw = mw / 1e3;
  if (gw === 0) return '0 GW';
  if (gw > 0 && gw < 0.05) return '<0.1 GW';
  return `${new Intl.NumberFormat('en', { maximumFractionDigits: gw < 100 ? 1 : 0, minimumFractionDigits: gw < 100 ? 1 : 0 }).format(gw)} GW`;
}
