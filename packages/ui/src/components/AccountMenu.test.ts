// Taken over from Roedy Mail (`apps/web/src/lib/components/AccountMenu.test.ts`).
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AccountMenu from './AccountMenu.svelte';
import { hideTooltip } from '../actions/tooltip.svelte.ts';
import { ui } from '../state/ui.svelte.ts';
import type { AccountMenuValues } from '../shell.ts';
import { toastLift } from '../toast-lift.svelte.ts';

afterEach(() => {
  hideTooltip();
  ui.reset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function values(patch: Partial<AccountMenuValues> = {}): AccountMenuValues {
  return {
    isMobile: false,
    initials: 'JD',
    userName: 'Doe, Jane',
    userEmail: 'jane@example.com',
    modeSeg: [
      { label: 'Light', icon: 'ti-sun', on: false, onClick: () => {} },
      { label: 'Dark', icon: 'ti-moon', on: true, onClick: () => {} },
    ],
    langSeg: [
      { id: 'de', code: 'DE', name: 'Deutsch', label: 'DE Deutsch', on: true, onClick: () => {} },
      { id: 'en', code: 'EN', name: 'English', label: 'EN English', on: false, onClick: () => {} },
    ],
    accountHref: '/hub/account/profile',
    openAccountSettings: () => {},
    logout: () => {},
    ...patch,
  };
}

describe('account menu', () => {
  it('shows account, theme, language and sign-out', async () => {
    const light = vi.fn();
    const logout = vi.fn();
    const openAccountSettings = vi.fn();
    const v = values({ logout, openAccountSettings });
    v.modeSeg[0]!.onClick = light;
    const english = vi.fn();
    v.langSeg[1]!.onClick = english;
    const { getAllByRole, getByRole, getByText, queryByRole } = render(AccountMenu, { ...v, id: 'account-pop' });
    // Named group behind the avatar instead of `role="menu"` (disclosure pattern).
    const pop = getByRole('group', { name: 'Doe, Jane' });
    expect(pop).toHaveAttribute('data-pop');
    expect(pop).toHaveAttribute('id', 'account-pop');
    expect(queryByRole('menu')).toBeNull();
    expect(queryByRole('menuitem')).toBeNull();
    expect(getByText('Doe, Jane')).toBeInTheDocument();
    expect(getByText('jane@example.com')).toBeInTheDocument();
    expect(getByRole('radio', { name: 'Dark' })).toBeChecked();
    await fireEvent.click(getByRole('radio', { name: 'Light' }));
    expect(light).toHaveBeenCalled();
    // Name from the visible abbreviation and the language name (WCAG 2.5.3), in its own language (WCAG 3.1.2).
    const en = getByRole('radio', { name: 'EN English' });
    expect(en).toHaveTextContent('EN');
    expect(en).toHaveAttribute('lang', 'en');
    expect(en).not.toBeChecked();
    expect(getByRole('radio', { name: 'DE Deutsch' })).toBeChecked();
    await fireEvent.click(en);
    expect(english).toHaveBeenCalled();
    // The codes only, in this order.
    expect(
      getAllByRole('radio')
        .slice(2)
        .map((r) => r.getAttribute('aria-label')),
    ).toEqual(['DE Deutsch', 'EN English']);
    expect(getByText('Appearance')).toBeInTheDocument();
    // "Manage account" leads to Account's Profile, a link the app opens itself; a modifier click is the browser's.
    const manage = getByRole('link', { name: 'Manage account' });
    expect(manage).toHaveAttribute('href', '/hub/account/profile');
    await fireEvent.click(manage, { ctrlKey: true });
    expect(openAccountSettings).not.toHaveBeenCalled();
    await fireEvent.click(manage);
    expect(openAccountSettings).toHaveBeenCalled();
    // Without administrator rights no administration; no settings of the hub's own (the gear is the open app's).
    expect(queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(queryByRole('link', { name: 'Settings' })).toBeNull();
    await fireEvent.click(getByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalled();
  });

  it('shows a long name and address whole, and lets an address go on in the next line', async () => {
    const address = 'maximiliane.example-testmann_1@mail.example.com';
    const { container, rerender } = render(AccountMenu, values({ userEmail: address }));
    const breaks = (part: string) =>
      container
        .querySelector(part)!
        .innerHTML.replaceAll(/<!--.*?-->/g, '')
        .replaceAll('<wbr aria-hidden="true">', '|');
    const parts = 'maximiliane.|example-|testmann_|1@|mail.|example.|com';
    expect([breaks('.name'), breaks('.email')]).toEqual(['Doe, Jane', parts]);
    // Without a name of its own the account goes by its address.
    await rerender(values({ userName: address, userEmail: address }));
    expect([breaks('.name'), breaks('.email')]).toEqual([parts, parts]);
  });

  it('offers the administration to administrators, after “Manage account”', async () => {
    const openAdmin = vi.fn();
    const { getAllByRole, getByRole } = render(AccountMenu, values({ adminHref: '/hub/admin/users', openAdmin }));
    expect(getAllByRole('link').map((l) => l.textContent?.trim())).toEqual(['Manage account', 'Administration']);
    const admin = getByRole('link', { name: 'Administration' });
    expect(admin).toHaveAttribute('href', '/hub/admin/users');
    await fireEvent.click(admin);
    expect(openAdmin).toHaveBeenCalled();
  });

  it('shows the content without a popover on mobile, without a row of its own for settings', async () => {
    const openAdmin = vi.fn();
    const { queryByRole, getByRole, getAllByRole } = render(
      AccountMenu,
      values({ isMobile: true, adminHref: '/hub/admin/users', openAdmin }),
    );
    expect(queryByRole('group', { name: 'Doe, Jane' })).toBeNull();
    expect(getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    const links = getAllByRole('link').map((l) => l.textContent?.trim());
    expect(links).toEqual(['Manage account', 'Administration']);
    await fireEvent.click(getByRole('link', { name: 'Administration' }));
    expect(openAdmin).toHaveBeenCalled();
  });

  it('keeps "Sign out" free of a toast on the phone, where it is the last row of the sheet', async () => {
    const leave = vi.fn();
    const add = vi.spyOn(toastLift, 'addSheet').mockReturnValue(leave);
    const { getByRole, rerender } = render(AccountMenu, values({ isMobile: true }));
    expect(add).toHaveBeenCalledExactlyOnceWith(getByRole('button', { name: 'Sign out' }), true);
    // The popover hangs from the header, far from where toasts are.
    await rerender(values());
    expect(leave).toHaveBeenCalledOnce();
    expect(add).toHaveBeenCalledOnce();
  });

  it('measures how far down it hangs: again in another window, and once notices push it out of the window', () => {
    // What the avatar and the menu lie in, which ends where the menu begins: jsdom has no layout.
    const anchor = document.createElement('div');
    let bottom = 58;
    vi.spyOn(anchor, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 46, bottom));
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(anchor);
    const watching = new Map<Element, () => void>();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        measure: () => void;
        constructor(measure: () => void) {
          this.measure = measure;
        }
        observe = (el: Element) => void watching.set(el, this.measure);
        disconnect = () => watching.clear();
      },
    );
    const { getByRole, unmount } = render(AccountMenu, values());
    const pop = getByRole('group', { name: 'Doe, Jane' });
    const from = () => pop.style.getPropertyValue('--from');
    expect(from()).toBe('58px');
    bottom = 94;
    dispatchEvent(new Event('resize'));
    expect(from()).toBe('94px');
    bottom = 130;
    watching.get(pop)!();
    expect(from()).toBe('130px');

    unmount();
    bottom = 58;
    dispatchEvent(new Event('resize'));
    expect(from()).toBe('130px');
    expect(watching.size).toBe(0);
  });

  it('leaves the administration out for users', () => {
    const { queryByRole } = render(AccountMenu, values({ isMobile: true }));
    expect(queryByRole('link', { name: 'Administration' })).toBeNull();
    expect(queryByRole('link', { name: 'Settings' })).toBeNull();
  });
});
