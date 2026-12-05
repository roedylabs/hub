/**
 * Sizes in bytes as text, e.g. of backups (Administration › Maintenance).
 */
import { texts } from './i18n.ts';

const t = texts({
  en: {
    bytes: ({ n }: { n: string }) => `${n} B`,
    kb: ({ n }: { n: string }) => `${n} KB`,
    mb: ({ n }: { n: string }) => `${n} MB`,
    gb: ({ n }: { n: string }) => `${n} GB`,
    tb: ({ n }: { n: string }) => `${n} TB`,
  },
  de: {
    bytes: ({ n }) => `${n} B`,
    kb: ({ n }) => `${n} KB`,
    mb: ({ n }) => `${n} MB`,
    gb: ({ n }) => `${n} GB`,
    tb: ({ n }) => `${n} TB`,
  },
});

/** Bytes as text with one decimal from KB on (1024-based). */
export function byteText(bytes: number, locale?: string): string {
  const units = [t.bytes, t.kb, t.mb, t.gb, t.tb] as const;
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const n = new Intl.NumberFormat(locale, { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);
  return (units[unit] ?? t.bytes)({ n });
}
