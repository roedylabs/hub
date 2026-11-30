// Taken over from Roedy Mail (`apps/web/src/lib/components/auth/MessageBox.svelte.test.ts`).
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import MessageBox from '#lib/components/auth/MessageBox.svelte';

describe('MessageBox', () => {
  it('shows an error as a red sentence with an X, a success and a hint in their tones', () => {
    const err = render(MessageBox, { role: 'alert', text: 'Invalid code.' });
    const alert = err.getByRole('alert');
    expect(alert).toHaveClass('plain', 'err');
    expect(alert).toHaveTextContent('Invalid code.');
    err.unmount();
    const ok = render(MessageBox, { role: 'status', tone: 'ok', text: 'Token accepted.' });
    expect(ok.getByRole('status')).toHaveClass('plain', 'ok');
    ok.unmount();
    const soft = render(MessageBox, { role: 'status', tone: 'soft', text: 'Caps Lock is on.', strong: true });
    expect(soft.getByRole('status')).toHaveClass('soft');
    expect(soft.getByText('Caps Lock is on.')).toHaveClass('strong');
  });

  it('hides a ticking sentence from screen readers, which hear the still one', () => {
    const view = render(MessageBox, {
      role: 'alert',
      text: 'Too many attempts – try again in 15 min.',
      sr: 'Too many attempts. Try again in 15 minutes.',
    });
    expect(view.getByText('Too many attempts – try again in 15 min.')).toHaveAttribute('aria-hidden', 'true');
    expect(view.getByText('Too many attempts. Try again in 15 minutes.')).toHaveClass('sr-only');
  });
});
