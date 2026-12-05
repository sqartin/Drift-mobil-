// Tiny i18n: English source text is the key, other languages are dictionaries keyed by that English text.
// t('Score {0} in one run', fmt(n)) -> placeholders {0}, {1}... are filled after the lookup.
// The language is a setting; changing it reloads the page so every screen is rebuilt in the new language.
import { settings } from '../settings';
import { TR } from './tr';
import { TR_GAME } from './tr-game';

export type Lang = 'en' | 'tr';
export const LANGS: { id: Lang; name: string }[] = [{ id: 'tr', name: 'Türkçe' }, { id: 'en', name: 'English' }];

const DICTS: Record<Lang, Record<string, string> | null> = { en: null, tr: { ...TR_GAME, ...TR } };
/** English keys without a translation (dev check: tools/i18ncheck.cjs reads window.__i18nMissing) */
const missing = new Set<string>();
if (typeof window !== 'undefined') (window as any).__i18nMissing = missing;

export const lang = (): Lang => (settings().language === 'tr' ? 'tr' : 'en');

export function t(en: string, ...args: (string | number)[]): string {
  const d = DICTS[lang()];
  let s = en;
  if (d) { const v = d[en]; if (v !== undefined) s = v; else missing.add(en); }
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (args[+i] !== undefined ? String(args[+i]) : m)) : s;
}

// CSS text-transform: uppercase follows the document language (Turkish i -> İ)
if (typeof document !== 'undefined') document.documentElement.lang = lang();

/** a number with the language's digit grouping (12.000 in Turkish, 12,000 in English) */
export const num = (n: number) => n.toLocaleString(lang() === 'tr' ? 'tr-TR' : 'en-US');
export const dateStr = (d: Date) => d.toLocaleDateString(lang() === 'tr' ? 'tr-TR' : 'en-US');
