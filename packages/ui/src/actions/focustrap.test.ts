// Taken over from Roedy Mail (`apps/web/src/lib/actions/focustrap.test.ts`).
import { fireEvent } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attach, Stateful } from './attached.test.svelte.ts';
import { focustrap, tabbables } from './focustrap.ts';

type Inertable = HTMLElement & { inert?: boolean };

/** Open traps, so that the module-wide stack is empty after each test. */
let open: (() => void)[] = [];

/** Traps the focus in `node`; the returned function closes the dialog, as the end of the test does otherwise. */
function trap(node: HTMLElement): () => void {
  const detach = attach(node, focustrap);
  open.push(detach);
  return detach;
}

function $(id: string): Inertable {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

/** Background with an opener, next to it a dialog with three buttons. */
function page(): void {
  document.body.innerHTML = `
    <div id="app">
      <header id="head"><button id="opener">Open</button></header>
      <main id="main"><button id="other">Other</button></main>
      <div id="wrap">
        <p id="sib">Beside</p>
        <div id="dialog" role="dialog" aria-modal="true" tabindex="-1">
          <button id="first">First</button>
          <button id="middle">Middle</button>
          <button id="last">Last</button>
        </div>
      </div>
    </div>
    <aside id="behind">Already inert</aside>
    <script id="script"></script>
  `;
}

/** Waits until MutationObserver and microtasks have run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  for (const close of open.reverse()) close();
  open = [];
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.innerHTML = '';
});

describe('tabbables', () => {
  it('skips disabled, hidden and tabindex=-1 elements', () => {
    document.body.innerHTML = `
      <div id="root">
        <button id="ok">Button</button>
        <button disabled>Disabled</button>
        <button tabindex="-1">No tab stop</button>
        <button hidden>Hidden</button>
        <input type="hidden" />
        <a>No href</a>
        <a id="link" href="#x">Link</a>
        <div id="inert-box"><button>Inert</button></div>
        <input id="field" />
        <div id="custom" tabindex="0">Custom element</div>
        <select id="choice"><option>1</option></select>
        <textarea id="text" disabled></textarea>
      </div>
    `;
    $('inert-box').inert = true;
    expect(tabbables($('root')).map((el) => el.id)).toEqual(['ok', 'link', 'field', 'custom', 'choice']);
  });

  it('evaluates inert only inside the dialog, not on its ancestors', () => {
    document.body.innerHTML = `<div id="outer"><div id="root"><button id="ok">Button</button></div></div>`;
    // A dialog below an inert ancestor (level 1 sheet behind level 2) keeps its elements.
    $('outer').inert = true;
    expect(tabbables($('root')).map((el) => el.id)).toEqual(['ok']);
  });
});

describe('focustrap', () => {
  describe('background', () => {
    it('makes everything next to the dialog inert and releases it on close', () => {
      page();
      $('behind').inert = true;
      const close = trap($('dialog'));

      for (const id of ['head', 'main', 'sib', 'behind']) expect($(id).inert, id).toBe(true);
      // The dialog, its ancestors and parts without rendering stay untouched.
      for (const id of ['dialog', 'wrap', 'app', 'script']) expect($(id).inert, id).toBeFalsy();

      // What appears next to it later (toast) stays operable.
      const toast = document.createElement('div') as Inertable;
      document.body.append(toast);
      expect(toast.inert).toBeFalsy();

      close();
      for (const id of ['head', 'main', 'sib']) expect($(id).inert, id).toBe(false);
      // What was inert before stays so.
      expect($('behind').inert).toBe(true);
    });
  });

  describe('live regions and tabindex', () => {
    it('keeps an already visible toast, other live regions and the backdrop next to it operable', () => {
      page();
      const toast = document.createElement('div') as Inertable;
      toast.setAttribute('role', 'status');
      const alert = document.createElement('div') as Inertable;
      alert.setAttribute('role', 'alert');
      const announcer = document.createElement('div') as Inertable;
      announcer.setAttribute('aria-live', 'assertive');
      // A backdrop next to the dialog (sheet) closes on click.
      const scrim = document.createElement('div') as Inertable;
      scrim.dataset.scrim = '';
      $('wrap').prepend(scrim);
      $('app').append(toast, alert, announcer);
      const close = trap($('dialog'));
      for (const el of [toast, alert, announcer, scrim]) expect(el.inert).toBeFalsy();
      expect($('main').inert).toBe(true);
      close();
    });

    it('makes a dialog without tabindex focusable and keeps an existing one', async () => {
      page();
      const plain = document.createElement('div');
      plain.innerHTML = '<button id="gone">Check</button>';
      document.body.append(plain);
      trap(plain);
      expect(plain.getAttribute('tabindex')).toBe('-1');
      // Content change: the focused button disappears, the dialog takes focus.
      $('gone').focus();
      $('gone').remove();
      await settle();
      expect(document.activeElement).toBe(plain);

      const own = document.createElement('div');
      own.tabIndex = 0;
      document.body.append(own);
      trap(own);
      expect(own.getAttribute('tabindex')).toBe('0');
    });
  });

  describe('Tab at the edge', () => {
    it('jumps with Tab from the last to the first element', async () => {
      page();
      trap($('dialog'));
      $('last').focus();
      expect(await fireEvent.keyDown($('last'), { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe($('first'));
    });

    it('jumps with Shift+Tab from the first to the last element and from the dialog itself', async () => {
      page();
      trap($('dialog'));
      $('first').focus();
      expect(await fireEvent.keyDown($('first'), { key: 'Tab', shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe($('last'));

      $('dialog').focus();
      expect(await fireEvent.keyDown($('dialog'), { key: 'Tab', shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe($('last'));
    });

    it('also redirects from elements without a tab stop before the first or after the last', async () => {
      page();
      const after = document.createElement('pre');
      after.tabIndex = -1;
      $('dialog').append(after);
      const before = document.createElement('pre');
      before.tabIndex = -1;
      $('dialog').prepend(before);
      trap($('dialog'));
      after.focus();
      expect(await fireEvent.keyDown(after, { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe($('first'));
      before.focus();
      expect(await fireEvent.keyDown(before, { key: 'Tab', shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe($('last'));
      // Tab from the dialog itself goes to the first element in the browser anyway.
      $('dialog').focus();
      expect(await fireEvent.keyDown($('dialog'), { key: 'Tab' })).toBe(true);
    });

    it('leaves Tab inside the dialog to the browser', async () => {
      page();
      trap($('dialog'));
      $('first').focus();
      expect(await fireEvent.keyDown($('first'), { key: 'Tab' })).toBe(true);
      $('middle').focus();
      expect(await fireEvent.keyDown($('middle'), { key: 'Tab', shiftKey: true })).toBe(true);
      expect(document.activeElement).toBe($('middle'));
    });

    it('pulls focus from body into the dialog', async () => {
      page();
      trap($('dialog'));
      expect(document.activeElement).toBe(document.body);
      expect(await fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe($('first'));

      $('first').blur();
      expect(await fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe($('last'));
    });

    it('sets focus on the dialog if it contains nothing focusable', async () => {
      document.body.innerHTML = `
        <button id="opener">Open</button>
        <div id="dialog" role="dialog" tabindex="-1"><p>Text only</p></div>
      `;
      trap($('dialog'));
      expect(await fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe($('dialog'));
      expect(await fireEvent.keyDown($('dialog'), { key: 'Tab', shiftKey: true })).toBe(false);
      expect(document.activeElement).toBe($('dialog'));
    });

    it('focuses the only element anew while it has no ring: in Firefox, after a script has put the focus there', async () => {
      page();
      $('middle').remove();
      $('last').remove();
      trap($('dialog'));
      const only = $('first');
      only.focus();
      const focused = vi.fn();
      only.addEventListener('focus', focused);
      let ring = false;
      vi.spyOn(only, 'matches').mockImplementation((selector) => selector === ':focus-visible' && ring);

      expect(await fireEvent.keyDown(only, { key: 'Tab' })).toBe(false);
      expect(focused).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(only);

      ring = true;
      expect(await fireEvent.keyDown(only, { key: 'Tab', shiftKey: true })).toBe(false);
      expect(focused).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(only);
    });

    it('skips Tab with Ctrl, Alt or Meta and already handled events', async () => {
      page();
      trap($('dialog'));
      $('last').focus();
      for (const mod of ['ctrlKey', 'altKey', 'metaKey']) {
        expect(await fireEvent.keyDown($('last'), { key: 'Tab', [mod]: true }), mod).toBe(true);
        expect(document.activeElement).toBe($('last'));
      }
      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      event.preventDefault();
      $('last').dispatchEvent(event);
      expect(document.activeElement).toBe($('last'));
    });

    it('stops listening to Tab after the last trap closes', async () => {
      page();
      trap($('dialog'))();
      $('last').focus();
      expect(await fireEvent.keyDown($('last'), { key: 'Tab' })).toBe(true);
      expect(document.activeElement).toBe($('last'));
    });
  });

  describe('a toast next to the dialog', () => {
    /** A toast with "Undo" in the shell, as the component draws it. */
    function toast(): HTMLElement {
      const el = document.createElement('div');
      el.setAttribute('role', 'status');
      el.innerHTML = '<span>Backup deleted</span><button id="undo">Undo</button>';
      $('app').append(el);
      return el;
    }
    /** Tab with the focus where it is; whether the browser moves it on its own. */
    const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });

    it('leads from the last element to "Undo" and on to the first, and back', async () => {
      page();
      toast();
      trap($('dialog'));
      $('last').focus();
      expect(await tab()).toBe(false);
      expect(document.activeElement).toBe($('undo'));
      expect(await tab()).toBe(false);
      expect(document.activeElement).toBe($('first'));
      expect(await tab(true)).toBe(false);
      expect(document.activeElement).toBe($('undo'));
      expect(await tab(true)).toBe(false);
      expect(document.activeElement).toBe($('last'));
      // From nowhere it still goes into the dialog first.
      $('last').blur();
      await tab();
      expect(document.activeElement).toBe($('first'));
      $('first').blur();
      await tab(true);
      expect(document.activeElement).toBe($('last'));
    });

    it('leads to "Undo" also from a dialog with nothing to focus, and back to it', async () => {
      page();
      $('dialog').innerHTML = '<p>Text only</p>';
      trap($('dialog'));
      $('dialog').focus();
      // The toast that comes while the dialog is open counts as well.
      toast();
      for (const back of [false, true]) {
        await tab(back);
        expect(document.activeElement).toBe($('undo'));
        await tab(back);
        expect(document.activeElement).toBe($('dialog'));
      }
    });

    it('takes no other way out: not to what is inert, hidden or outside a live region', async () => {
      page();
      // A card behind the dialog that says loading failed, with "Try again".
      $('main').innerHTML = '<div role="alert">Loading failed<button id="retry">Try again</button></div>';
      const without = toast();
      without.querySelector('button')!.hidden = true;
      trap($('dialog'));
      const tip = document.createElement('button');
      document.body.append(tip);
      $('last').focus();
      await tab();
      expect(document.activeElement).toBe($('first'));
      await tab(true);
      expect(document.activeElement).toBe($('last'));
    });

    it('does not take the buttons of a live region in the dialog for one next to it', async () => {
      page();
      $('dialog').insertAdjacentHTML('afterbegin', '<div role="alert"><button id="again">Try again</button></div>');
      // Nor one around the dialog.
      $('wrap').setAttribute('aria-live', 'polite');
      trap($('dialog'));
      $('again').focus();
      expect(await tab()).toBe(true);
      $('last').focus();
      await tab();
      expect(document.activeElement).toBe($('again'));
    });

    it('brings the focus back into the dialog when the toast goes, pressed or in time', async () => {
      page();
      const undo = toast();
      trap($('dialog'));
      $('last').focus();
      await tab();
      undo.remove();
      expect(document.activeElement).toBe(document.body);
      await settle();
      expect(document.activeElement).toBe($('dialog'));

      // The focus has gone on meanwhile: it stays there.
      const next = toast();
      $('last').focus();
      await tab();
      $('middle').focus();
      next.remove();
      await settle();
      expect(document.activeElement).toBe($('middle'));
    });

    describe('Escape', () => {
      const escape = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      /** What closes the dialog for the page, on `window` like a layout: where the key came from. */
      const from: (EventTarget | null)[] = [];
      const layout = (event: KeyboardEvent) => {
        from.push(event.target);
        event.preventDefault();
      };
      beforeEach(() => {
        from.length = 0;
        addEventListener('keydown', layout);
      });
      afterEach(() => removeEventListener('keydown', layout));

      it('counts on "Undo" as pressed in the dialog, which may refuse it, and leads back there', async () => {
        page();
        toast();
        trap($('dialog'));
        $('undo').focus();
        expect(await escape()).toBe(false);
        expect(from).toEqual([$('dialog')]);
        expect(document.activeElement).toBe($('dialog'));
        // The dialog takes the key itself, for example while its action runs: nothing behind it hears of it.
        const refuse = vi.fn((event: KeyboardEvent) => event.stopPropagation());
        $('dialog').addEventListener('keydown', refuse);
        $('undo').focus();
        expect(await escape()).toBe(true);
        expect(refuse).toHaveBeenCalledOnce();
        expect(from).toHaveLength(1);
      });

      it('stays where it was pressed otherwise: in the dialog, on the body, on what handles it, without a dialog', async () => {
        page();
        const status = toast();
        const close = trap($('dialog'));
        $('middle').focus();
        await escape();
        $('middle').blur();
        await escape();
        $('undo').focus();
        const own = (event: KeyboardEvent) => event.preventDefault();
        status.addEventListener('keydown', own);
        await escape();
        status.removeEventListener('keydown', own);
        close();
        $('undo').focus();
        await escape();
        expect(from).toEqual([$('middle'), document.body, $('undo'), $('undo')]);
      });
    });
  });

  describe('return', () => {
    it('returns focus to the opener on close', () => {
      page();
      $('opener').focus();
      const close = trap($('dialog'));
      $('middle').focus();
      close();
      expect(document.activeElement).toBe($('opener'));
    });

    it('also returns if the dialog is already removed and focus is on body', () => {
      page();
      $('opener').focus();
      const close = trap($('dialog'));
      $('middle').focus();
      $('dialog').remove();
      expect(document.activeElement).toBe(document.body);
      close();
      expect(document.activeElement).toBe($('opener'));
    });

    it('takes the last left element if the component moves focus into the dialog first', () => {
      page();
      $('opener').focus();
      // The component focuses its field before the trap is there.
      $('first').focus();
      const close = trap($('dialog'));
      close();
      expect(document.activeElement).toBe($('opener'));
    });

    it('takes no earlier left element if focus is on body when opening', () => {
      page();
      // Focused earlier, then left (e.g. Safari: a clicked button takes no focus).
      $('other').focus();
      $('other').blur();
      expect(document.activeElement).toBe(document.body);
      const close = trap($('dialog'));
      $('middle').focus();
      close();
      expect(document.activeElement).not.toBe($('other'));
    });

    it('leaves focus where it is if it is outside the dialog by now', () => {
      page();
      $('opener').focus();
      const close = trap($('dialog'));
      // For example a button in a toast that appeared after opening.
      const toast = document.createElement('button');
      toast.textContent = 'Undo';
      document.body.append(toast);
      toast.focus();
      close();
      expect(document.activeElement).toBe(toast);
    });

    it('tries again after a microtask while the opener is still inert', async () => {
      page();
      $('opener').focus();
      // The opener lies in an area the component itself keeps inert (`behind`).
      $('head').inert = true;
      const close = trap($('dialog'));
      $('middle').focus();
      close();
      expect(document.activeElement).toBe($('middle'));
      // Svelte releases the area right afterwards.
      $('head').inert = false;
      await Promise.resolve();
      expect(document.activeElement).toBe($('opener'));
    });

    it('wins even if the dialog below has focused itself meanwhile', async () => {
      // Level 1 sheet with the opener, inert while level 2 is open (`behind`).
      page();
      const lower = $('dialog');
      const upper = document.createElement('div');
      upper.innerHTML = '<button>Yes</button>';
      document.body.append(upper);
      trap(lower);
      $('middle').focus();
      const close = trap(upper);
      lower.inert = true;
      upper.querySelector('button')?.focus();
      close();
      expect(document.activeElement).not.toBe($('middle'));
      // In the same pass: Svelte releases level 1, its effect focuses the panel.
      lower.inert = false;
      lower.focus();
      await Promise.resolve();
      expect(document.activeElement).toBe($('middle'));
    });

    it('does not jump to an opener that is no longer in the document', () => {
      page();
      $('opener').focus();
      const close = trap($('dialog'));
      $('middle').focus();
      $('opener').remove();
      close();
      expect(document.activeElement).toBe($('middle'));
    });

    it('goes to what the page has built in the opener’s place meanwhile, by its ID, but not on another page', () => {
      const path = location.pathname;
      const shown: Element[] = [];
      Element.prototype.scrollIntoView = function (this: Element) {
        shown.push(this);
      };
      /** Opens the dialog, builds the opener's surroundings anew and closes it, on the page `at`. */
      const rebuild = (at: string) => {
        page();
        $('opener').focus();
        const close = trap($('dialog'));
        $('middle').focus();
        $('head').innerHTML = '<button>Before</button><button id="opener">Open</button>';
        history.pushState(null, '', at);
        close();
      };
      rebuild(path);
      expect(document.activeElement).toBe($('opener'));
      expect(shown).toEqual([$('opener')]); // it may be elsewhere by now
      rebuild('/another/page');
      expect(document.activeElement).toBe($('middle'));
      history.pushState(null, '', path);

      // The page has not changed: it stays where it is.
      $('opener').focus();
      trap($('dialog'))();
      expect(document.activeElement).toBe($('opener'));
      expect(shown).toHaveLength(1);
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('waits for the close: not when state changes that the dialog reads as it becomes focusable', () => {
      page();
      $('opener').focus();
      const dialog = new Stateful();
      dialog.innerHTML = '<button id="inside">Inside</button>';
      document.body.append(dialog);
      const close = trap(dialog);
      expect(dialog).toHaveAttribute('tabindex', '-1');
      $('inside').focus();
      dialog.change();
      expect(document.activeElement).toBe($('inside'));
      close();
      expect(document.activeElement).toBe($('opener'));
    });
  });

  describe('stack', () => {
    function stacked(): void {
      page();
      const second = document.createElement('div');
      second.id = 'dialog2';
      second.setAttribute('role', 'dialog');
      second.tabIndex = -1;
      second.innerHTML = `<button id="yes">Yes</button><button id="no">No</button>`;
      document.body.append(second);
    }

    it('makes the lower dialog inert and releases it with focus on the opener', () => {
      stacked();
      $('opener').focus();
      trap($('dialog'));
      $('middle').focus();
      const closeTop = trap($('dialog2'));
      $('yes').focus();

      expect($('app').inert).toBe(true);
      expect($('dialog2').inert).toBeFalsy();

      closeTop();
      expect($('app').inert).toBe(false);
      expect($('dialog').inert).toBeFalsy();
      // The background of the lower dialog stays inert, now also the closed upper one.
      expect($('head').inert).toBe(true);
      expect($('dialog2').inert).toBe(true);
      expect(document.activeElement).toBe($('middle'));
    });

    it('takes the last one in the document as topmost dialog, not the most recently mounted', () => {
      stacked();
      trap($('dialog2'));
      // The lower dialog remounts (e.g. when switching between desktop and mobile).
      trap($('dialog'));
      expect($('dialog2').inert).toBeFalsy();
      expect($('app').inert).toBe(true);
    });

    it('redirects Tab only in the topmost dialog', async () => {
      stacked();
      trap($('dialog'));
      trap($('dialog2'));
      $('no').focus();
      expect(await fireEvent.keyDown($('no'), { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe($('yes'));
      // If focus is in the lower dialog (jsdom does not know inert), Tab pulls it into the upper one.
      $('last').focus();
      expect(await fireEvent.keyDown($('last'), { key: 'Tab' })).toBe(false);
      expect(document.activeElement).toBe($('yes'));
    });

    it('keeps the upper trap when a lower dialog closes', () => {
      stacked();
      $('opener').focus();
      const closeLower = trap($('dialog'));
      $('middle').focus();
      trap($('dialog2'));
      $('yes').focus();
      closeLower();
      expect(document.activeElement).toBe($('yes'));
      expect($('app').inert).toBe(true);
      expect($('dialog2').inert).toBeFalsy();
    });
  });

  describe('content change', () => {
    it('sets focus on the dialog if the focused element disappears', async () => {
      page();
      trap($('dialog'));
      $('middle').focus();
      $('middle').remove();
      expect(document.activeElement).toBe(document.body);
      await settle();
      expect(document.activeElement).toBe($('dialog'));
    });

    it('keeps focus on a content change while it stays in the dialog', async () => {
      page();
      trap($('dialog'));
      $('first').focus();
      $('dialog').append(document.createElement('p'));
      await settle();
      expect(document.activeElement).toBe($('first'));
    });

    it('reacts only in the topmost dialog', async () => {
      page();
      const second = document.createElement('div');
      second.id = 'dialog2';
      second.tabIndex = -1;
      second.innerHTML = `<button id="yes">Yes</button>`;
      document.body.append(second);
      trap($('dialog'));
      trap($('dialog2'));

      $('first').remove();
      await settle();
      expect(document.activeElement).toBe(document.body);

      $('yes').remove();
      await settle();
      expect(document.activeElement).toBe($('dialog2'));
    });

    it('stops observing after close', async () => {
      page();
      trap($('dialog'))();
      $('middle').focus();
      $('middle').remove();
      await settle();
      expect(document.activeElement).toBe(document.body);
    });
  });
});
