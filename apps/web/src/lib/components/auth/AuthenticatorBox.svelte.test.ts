// The box's states on the desktop and the phone. The way through them – scanning, copying, "Try again" – is tested
// with the setup (`routes/setup/page.test.ts`).
import { cleanup, fireEvent, render, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AuthenticatorBox from '#lib/components/auth/AuthenticatorBox.svelte';

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const GROUPS = 'JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP';
const FAIL_TEXT = 'The key couldn’t be created. Please try again in a moment.';
const LOCK_TEXT = 'Too many attempts – try again in 6 min.';
const LOCK_SR = 'Too many attempts. Try again in 6 minutes.';

type State = 'loading' | 'ready' | 'failed' | 'locked';

function box(state: State, narrow = false) {
  const onretry = vi.fn();
  const uri = `otpauth://totp/Roedy%20Hub:jordan%40example.com?secret=${SECRET}`;
  const props = $state({
    state,
    uri: state === 'ready' ? uri : '',
    secret: state === 'ready' ? SECRET : '',
    onretry,
    failText: FAIL_TEXT,
    lockText: LOCK_TEXT,
    lockSr: LOCK_SR,
    size: narrow ? 104 : 132,
    narrow,
    alertId: 'key-alert',
  });
  const view = render(AuthenticatorBox, props);
  return { view, props, onretry, ready: view.container.querySelector<HTMLElement>('.ready')!, uri };
}

afterEach(cleanup);

describe.each([
  ['desktop', false],
  ['phone', true],
] as const)('AuthenticatorBox (%s)', (_name, narrow) => {
  it('says that the key is being created; then the QR code and the key take the place kept for them', () => {
    const { view, props, ready, uri } = box('loading', narrow);
    expect(view.getByRole('status')).toHaveTextContent('Creating the key …');
    expect(view.queryByRole('img')).toBeNull();
    // Laid out, but not to be seen, heard or reached.
    expect(ready).toHaveClass('off');
    expect(ready).toHaveAttribute('aria-hidden', 'true');

    Object.assign(props, { state: 'ready', uri, secret: SECRET });
    return vi.waitFor(() => {
      expect(view.getByRole('status')).toHaveTextContent('');
      // The same layer, so that it fades in.
      expect(view.container.querySelector('.ready')).toBe(ready);
      expect(ready).not.toHaveClass('off');
      expect(ready).not.toHaveAttribute('aria-hidden');
      expect(view.getByRole('img')).toBeInTheDocument();
      expect(view.getByText(GROUPS)).toBeInTheDocument();
      expect(view.container.querySelector('.wait')).toBeNull();
    });
  });

  it('says what failed and offers "Try again"', async () => {
    const { view, onretry, ready } = box('failed', narrow);
    const alert = view.getByRole('alert');
    expect(alert).toHaveAttribute('id', 'key-alert');
    expect(alert).toHaveTextContent('Something went wrong.');
    expect(within(alert).getByText(FAIL_TEXT)).toBeInTheDocument();
    expect(ready).toHaveAttribute('aria-hidden', 'true');
    // On the phone no empty tile beside it: the text and the button take the whole width.
    expect(!!view.container.querySelector('.qr-gone')).toBe(!narrow);
    expect(alert.querySelector('.fail-text')!.classList.contains('wide')).toBe(narrow);
    const retry = within(alert).getByRole('button', { name: 'Try again' });
    expect(retry).not.toHaveAttribute('aria-disabled');
    await fireEvent.click(retry);
    expect(onretry).toHaveBeenCalledOnce();
  });

  it('locked: the ticking time is for the eyes only, "Try again" waits until it has run out', async () => {
    const { view, onretry } = box('locked', narrow);
    const alert = view.getByRole('alert');
    expect(within(alert).getByText(LOCK_TEXT)).toHaveAttribute('aria-hidden', 'true');
    expect(within(alert).getByText(LOCK_SR)).toBeInTheDocument();
    expect(view.queryByText(FAIL_TEXT)).toBeNull();
    const retry = within(alert).getByRole('button', { name: 'Try again' });
    expect(retry).toHaveAttribute('aria-disabled', 'true');
    await fireEvent.click(retry);
    expect(onretry).not.toHaveBeenCalled();
  });
});
