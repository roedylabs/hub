// A toast over an open dialog: "Add app" that fails over its form, "App added" over the pairing code (on the phone a
// sheet with one button), and "Backup deleted" with "Undo" over the question before a restore, each on the desktop, the
// narrow desktop and two phones; "Invite people" that fails on a laptop, whose window is so low that the toast goes above
// the buttons; "Sign out" that fails, the last row of the account sheet on every phone. The browser says what lies on top at its place, since a covered text is on the page as well. The dialog's
// main button stays free, on the desktop Cancel too, and neither a press on the toast nor its "Undo" closes the dialog or
// takes the focus out of it; on the desktop Tab leads from the dialog to "Undo", and Enter presses it: held, it does not
// go on to answer the question, whose word is typed. In a window too low for that question the word's field scrolls, down
// to the toast on a phone: it stays clear of the field there too, and of its middle on a phone held sideways, which with
// its keyboard has no room for both. On the phone the main button scrolls there as well: its middle stays free.
import { ADMIN_APPS, ICONS, PAIRING } from '../apps-data.mjs';

export default ({ mock, button, USER }) => {
  const views = ['desktop', 'narrow', 'mobile', 'small'];
  const inDialog = (page) => page.evaluate(() => !!document.activeElement?.closest('[aria-modal="true"]'));

  /**
   * The toast `text` lies over the dialog and takes the press; the dialog's button `main` is free, on the desktop all of
   * them and the field of a word to type.
   */
  const over = async (page, dialog, main, text) => {
    await dialog.waitFor();
    const toast = page.locator('.toast').filter({ hasText: text });
    await toast.waitFor();
    // The dialog takes the focus a moment after it opens.
    await page.waitForFunction(() => !!document.activeElement?.closest('[aria-modal="true"]'));
    const { x, y, problems } = await dialog.getByRole('button', { name: main, exact: true }).evaluate((ok) => {
      const toast = document.querySelector('.toast');
      const t = toast.getBoundingClientRect();
      const [x, y] = [t.left + t.width / 2, t.top + t.height / 2];
      const covers = (el, px, py) => !el.contains(document.elementFromPoint(px, py));
      const problems = [t.left + 12, x, t.right - 12]
        .filter((px) => covers(toast, px, y))
        .map((px) => `the toast is covered at ${Math.round(px)}, ${Math.round(y)}`);
      if (t.bottom > innerHeight || t.top < 0) problems.push('the toast is outside the window');
      // The phone's sheet has Cancel under the action, where the toast may lie.
      for (const control of innerWidth < 640 ? [ok] : ok.closest('.foot').querySelectorAll('button, input')) {
        const c = control.getBoundingClientRect();
        if (t.left < c.right && c.left < t.right && t.top < c.bottom && c.top < t.bottom)
          problems.push(`the toast lies on "${control.textContent.trim() || 'the field'}"`);
      }
      return { x, y, problems };
    });
    if (problems.length) throw new Error(problems.join('; '));
    await page.mouse.click(x, y);
    if (!(await dialog.isVisible())) throw new Error('a press on the toast closed the dialog');
    if (!(await inDialog(page))) throw new Error('a press on the toast took the focus out of the dialog');
    return toast;
  };

  /** In a window so low that the question scrolls, down to its field: the toast stays above the field and the buttons. */
  const overLow = async (page, dialog, toast) => {
    const size = page.viewportSize();
    // On a phone so low that the buttons scroll as well, out of the window.
    await page.setViewportSize(size.width < 640 ? { ...size, height: 290 } : { width: 740, height: 360 });
    await page.waitForFunction(() => document.querySelector('[role="alertdialog"] .tight')?.scrollTop > 0);
    // It is measured in the frame after that.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const { y, height } = await toast.boundingBox();
    const field = dialog.getByRole('textbox');
    if (y < 0) throw new Error('the toast is outside a low window');
    for (const control of [field, ...(await dialog.getByRole('button').all())])
      if (y + height > (await control.boundingBox()).y)
        throw new Error('the toast covers the field or a button in a low window');
    // A press would reach the field, in its middle.
    await field.click({ trial: true, timeout: 3000 });
    if (size.width < 640) {
      // Scrolled by hand from end to end, the action comes to where the toast sits otherwise.
      const under = await dialog.getByRole('button', { name: 'Restore', exact: true }).evaluate(async (ok) => {
        const room = ok.closest('.tight');
        const under = [];
        for (let at = 0; at <= room.scrollHeight - room.clientHeight; at += 10) {
          room.scrollTop = at;
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const { left, right, top, bottom } = ok.getBoundingClientRect();
          if (document.elementFromPoint((left + right) / 2, (top + bottom) / 2)?.closest('.toast')) under.push(at);
        }
        return under;
      });
      if (under.length) throw new Error(`the toast covers "Restore" in a low window, scrolled ${under.join(', ')} px`);
    } else {
      // A phone held sideways, with its keyboard.
      await page.setViewportSize({ width: 740, height: 130 });
      await field.click({ trial: true, timeout: 3000 });
      if ((await toast.boundingBox()).y < 0) throw new Error('the toast is outside the lowest window');
    }
    await page.setViewportSize(size);
  };

  /** Tab leads through the dialog to `undo` and round again, Shift+Tab the other way; Enter, held, presses it. */
  const byKeyboard = async (page, undo) => {
    const onUndo = () => undo.evaluate((el) => el === document.activeElement);
    const press = async (key, there, where) => {
      await page.keyboard.press(key);
      if (!(await there(page))) throw new Error(`${key} did not lead ${where}`);
    };
    let tabs = 0;
    do await page.keyboard.press('Tab');
    while (!(await onUndo()) && (await inDialog(page)) && ++tabs < 9);
    if (!(await onUndo())) throw new Error('Tab did not lead from the dialog to "Undo"');
    await press('Tab', inDialog, 'from "Undo" back into the dialog');
    await press('Shift+Tab', onUndo, 'from the dialog\'s first element to "Undo"');
    await press('Shift+Tab', inDialog, 'from "Undo" back into the dialog');
    await press('Tab', onUndo, 'from the dialog\'s last element to "Undo"');
    await page.keyboard.down('Enter');
    await undo.waitFor({ state: 'detached' });
    // The next ones while it is held go to what has the focus now.
    for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
  };

  const [mail, , calendar] = ADMIN_APPS;
  const adding = (id, answer, then) => ({
    id: `toast over ${id}`,
    path: '/hub/admin/apps',
    views,
    opts: mock({
      signedIn: true,
      routes: { ...ICONS, 'GET admin/apps': { body: { apps: [mail] } }, 'POST admin/apps': answer },
    }),
    prepare: async (page) => {
      await page.getByRole('switch', { name: 'Mail switched on' }).waitFor();
      await button(page, 'Add app');
      await page.locator('#ap-slug:focus').waitFor();
      await page.locator('#ap-slug').fill('wiki');
      await page.locator('#ap-int').fill('http://wiki.internal:3000');
      await page.locator('#st-fm-ok').dispatchEvent('click');
      await then(page);
    },
  });

  const BACKUPS = {
    backups: ['2026-11-28T03:00:00Z', '2026-11-27T03:00:00Z'].map((at, i) => ({
      id: `b${i}`,
      at,
      size: 5_112_000,
      auto: true,
    })),
    auto: true,
    every: 'daily',
    keep: 30,
    next_at: '2099-01-01T03:00:00Z',
  };

  const inviting = {
    id: 'toast over a high dialog in a low window',
    path: '/hub/admin/users',
    views: ['laptop'],
    opts: mock({
      signedIn: true,
      routes: {
        ...ICONS,
        'GET users': {
          body: {
            users: [
              {
                id: USER.id,
                status: 'active',
                name: USER.name,
                email: USER.email,
                role: 'admin',
                mfa: false,
                created_at: '2026-11-07T18:00:00Z',
                last_seen_at: '2026-11-28T18:00:00Z',
              },
            ],
          },
        },
        'GET admin/system-mail': { body: { status: 'ok' } },
        'GET admin/apps': { body: { apps: [mail] } },
        'POST invites': { status: 500, body: { error: 'internal' } },
      },
    }),
    prepare: async (page) => {
      await page.getByText(USER.email).first().waitFor();
      await button(page, 'Invite');
      await page.getByLabel('Email addresses').first().fill('quinn@example.com');
      await page.locator('#st-fm-ok').dispatchEvent('click');
      const dialog = page.getByRole('dialog', { name: 'Invite people' });
      await over(page, dialog, 'Send invitation', 'That didn’t work. Please try again.');
    },
  };

  const signingOut = {
    id: 'toast over the account sheet',
    path: '/hub/start',
    accent: 'honey',
    views: ['mobile', 'small', 'tiny'],
    opts: mock({ signedIn: true, routes: { 'POST auth/logout': { status: 500, body: { error: 'internal' } } } }),
    prepare: async (page) => {
      await page.getByRole('button', { name: USER.name }).click();
      const sheet = page.getByRole('dialog', { name: USER.name });
      await sheet.getByRole('button', { name: 'Sign out' }).click();
      await over(page, sheet, 'Sign out', 'Couldn’t sign out.');
    },
  };

  return [
    inviting,
    signingOut,
    adding('a form', { status: 500, body: { error: 'internal' } }, (page) =>
      over(page, page.getByRole('dialog', { name: 'Add app' }), 'Add', 'That didn’t work. Please try again.'),
    ),
    adding(
      'the pairing code',
      { status: 201, body: { app: { ...calendar, slug: 'wiki', id: 'app-wiki' }, pairing: PAIRING } },
      (page) => over(page, page.getByRole('dialog', { name: 'Pairing code for wiki' }), 'Done', 'App /wiki added'),
    ),
    {
      id: 'toast with undo over a question',
      path: '/hub/admin/maintenance',
      views,
      opts: mock({
        signedIn: true,
        routes: {
          // Ten seconds for "Undo".
          'GET settings': { body: { version: 1, settings: { lang: 'en', mode: null, undo_delay: 10 } } },
          'GET admin/maintenance': {
            body: { on: true, message: { en: '', de: '' }, until: null, since: '2026-11-28T18:00:00Z' },
          },
          'GET admin/storage': {
            body: { database: 4_831_000, free: 0, compacted_at: null, backups: { size: 10_224_000, count: 2 } },
          },
          'GET admin/backups': { body: BACKUPS },
        },
      }),
      prepare: async (page) => {
        const rows = page.locator('[aria-label^="Restore the backup of "]');
        await rows.nth(1).waitFor();
        await page.locator('[aria-label^="Delete the backup of "]').first().dispatchEvent('click');
        await page.getByText('Backup deleted').waitFor();
        await rows.first().dispatchEvent('click');
        const dialog = page.getByRole('alertdialog', { name: 'Restore backup?' });
        const toast = await over(page, dialog, 'Restore', 'Backup deleted');
        await overLow(page, dialog, toast);
        const undo = toast.getByRole('button', { name: 'Undo' });
        // Enter in the field would restore the backup now.
        await dialog.getByRole('textbox').fill('RESTORE');
        if (page.viewportSize().width < 640) await undo.click();
        else await byKeyboard(page, undo);
        await toast.waitFor({ state: 'detached' });
        if ((await rows.count()) !== 2) throw new Error('"Undo" did not bring the backup back');
        if (!(await dialog.isVisible())) throw new Error('"Undo" closed the dialog');
        if (!(await inDialog(page))) throw new Error('the focus was lost with "Undo"');
      },
    },
  ];
};
