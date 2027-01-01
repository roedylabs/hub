/**
 * How far down a menu of the header hangs (`AccountMenu`, `AppsMenu`), for its largest height: its styles take
 * `--from`, where the button above it ends. Not the same everywhere, notices may lie above the header. They can come
 * and go while the menu is open; it is measured again once some of it is out of the window.
 */
import type { Attachment } from 'svelte/attachments';
import { rectOf } from '../zoom.ts';

export const hang: Attachment<HTMLElement> = (pop) => {
  const measure = () => {
    if (pop.offsetParent) pop.style.setProperty('--from', `${rectOf(pop.offsetParent).bottom}px`);
  };
  measure();
  addEventListener('resize', measure, { passive: true });
  const observer =
    typeof IntersectionObserver === 'function' ? new IntersectionObserver(measure, { threshold: 1 }) : undefined;
  observer?.observe(pop);
  return () => {
    removeEventListener('resize', measure);
    observer?.disconnect();
  };
};
