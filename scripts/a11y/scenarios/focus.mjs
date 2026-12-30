import en from '../../../apps/web/messages/en.json' with { type: 'json' };
import appearance from './appearance.mjs';
import apps from './apps.mjs';
import header from './header.mjs';
import home from './home.mjs';
import language from './language.mjs';
import maintenance from './maintenance.mjs';
import toasts from './toasts.mjs';

// The focus ring of each kind of control, reached by keyboard alone: around a tile and a row that are one link, around a
// segment beside others, beside the chosen tile, whose frame comes close, inside a menu and inside the frame's account
// menu, which cut off what is over their edge, on the toast's dark ground, and around a button that is faded because it
// does nothing yet. The audit measures the ring on every side (`focus`). A button as it is: the offline page's "Try
// now"; a line of chips that scrolls: "search scopes by keyboard" (`search.mjs`). Then once around each sheet of the
// frame: Tab stays in it, back from its first control to its last and on to the first again. And into the sheet that the
// frame's account menu turns into when the window becomes narrow, off the avatar, which is behind it then.
export default (helpers) => {
  const pick = (list, id) => {
    const found = list(helpers).find((s) => s.id === id);
    if (!found) throw new Error(`focus.mjs: no scenario "${id}"`);
    return found;
  };
  /** What a key gets the focus to, by its text or its name, in the frame's elements too. */
  const focused = (page) =>
    page.evaluate(() => {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      return el?.textContent.trim() || el?.getAttribute('aria-label');
    });
  /** `key`, until `name` has the focus. */
  const go = async (page, key, name) => {
    for (let presses = 0; presses < 60; presses++) {
      await page.keyboard.press(key);
      if ((await focused(page)) === name) return;
    }
    throw new Error(`focus.mjs: ${key} does not lead to "${name}"`);
  };
  const on = (what, base, focus, key = 'Tab') => ({
    ...base,
    id: `focus ${what}`,
    views: ['desktop', 'mobile'],
    prepare: async (page) => {
      await base.prepare?.(page);
      await go(page, key, focus);
    },
    focus,
  });
  const around = (sheet, first, last) => ({
    ...pick(header, `frame ${sheet}`),
    id: `focus around the ${sheet}`,
    views: ['mobile'],
    prepare: async (page) => {
      await pick(header, `frame ${sheet}`).prepare(page);
      for (const [key, name] of [
        ['Tab', first],
        ['Shift+Tab', last],
        ['Tab', first],
      ]) {
        await page.keyboard.press(key);
        const there = await focused(page);
        if (there !== name) throw new Error(`focus.mjs: ${key} leads to "${there}", not to "${name}"`);
      }
    },
    focus: first,
  });
  const menu = pick(header, 'frame account menu');
  const turned = {
    ...menu,
    id: 'focus into the sheet of a narrower window',
    views: ['mobile'],
    prepare: async (page) => {
      const size = page.viewportSize();
      const inFrame = page.locator('roedy-account-menu');
      const has = async (part, what) => {
        if (!(await part.evaluate((el) => el.getRootNode().activeElement === el)))
          throw new Error(`focus.mjs: ${what} does not have the focus`);
      };
      await page.setViewportSize({ width: 1024, height: size.height });
      await menu.prepare(page);
      await has(inFrame.getByRole('button', { name: helpers.SESSION.user.name, exact: true }), 'the avatar');
      await page.setViewportSize(size);
      await has(inFrame.locator('[aria-modal="true"]'), 'the sheet over the avatar');
      await page.keyboard.press('Tab');
    },
    focus: en.account_menu_manage,
  };
  const undo = pick(toasts, 'toast with undo over a question');
  const deleted = async (page) => {
    await page.locator('[aria-label^="Delete the backup of "]').first().dispatchEvent('click');
    await page.getByText('Backup deleted').waitFor();
  };
  const restore = pick(maintenance, 'maintenance restore');
  // The dialog puts the focus into its field a moment after it opens.
  const asked = async (page) => {
    await restore.prepare(page);
    await page.locator('[aria-modal="true"] input:focus').waitFor();
  };
  // With large text the tiles stand closest on the phone. A scheme that is not saved: the choice goes back, the focus
  // stays beside it.
  const large = pick(appearance, 'appearance large compact');
  const { 'PUT settings': fails } = pick(appearance, 'appearance save failed').opts;
  const { appearance_mode_system: system, appearance_mode_dark: dark } = en;
  const refused = async (page) => {
    await page.getByRole('radio', { name: system, checked: true }).waitFor();
    await go(page, 'Tab', system);
    await go(page, 'ArrowLeft', dark);
    await page.locator('.toast[role="alert"]').first().waitFor();
    await page.getByRole('radio', { name: system, checked: true }).waitFor();
  };

  return [
    on('on a tile', pick(home, 'home'), 'Mail'),
    on('on a row', pick(apps, 'apps list'), 'Notes, /notes · 1 user, Offline'),
    on('on a segment', pick(appearance, 'appearance'), en.appearance_font_medium),
    {
      ...large,
      id: 'focus beside the chosen tile',
      views: ['mobile'],
      opts: { ...large.opts, 'PUT settings': fails },
      prepare: refused,
      focus: dark,
    },
    on('in a menu', pick(language, 'language menu time'), `${en.region_time_24} · 12:58`, 'ArrowDown'),
    on('in the frame', pick(header, 'frame account menu'), 'Sign out'),
    on('in a toast', { ...undo, prepare: deleted }, 'Undo'),
    on('on a faded button', { ...restore, prepare: asked }, en.mt_bk_restore_ok),
    around('bell', en.bell_mark_all, en.bell_all),
    around('switcher', 'Start', 'Notes'),
    around('account menu', en.account_menu_manage, en.account_menu_sign_out),
    turned,
  ];
};
