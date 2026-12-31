/**
 * What "No connection" over a page (`NoConnection`), the offline page
 * (`ErrorView`) and the countdown in both (`RetryCountdown`) say alike. The
 * title of both is the offline page's (`ERRS`). Not exported: texts of the
 * package, not of an app.
 */
import { texts } from './i18n.ts';

export const connectionTexts = texts({
  en: {
    checking: 'Checking the connection …',
    next: ({ time }: { time: string }) => `Trying again in ${time}`,
    try_now: 'Try now',
  },
  de: {
    checking: 'Verbindung wird geprüft …',
    next: ({ time }) => `Neuer Versuch in ${time}`,
    try_now: 'Jetzt versuchen',
  },
});
