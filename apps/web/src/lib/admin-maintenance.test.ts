import { describe, expect, it } from 'vitest';
import { ApiError } from '@roedy/ui';
import { draftOf, errorsOf, messageError, messageErrorText, MODE0, sizeText } from '#lib/admin-maintenance.svelte.ts';

describe('admin maintenance', () => {
  it('checks a notice like the server', () => {
    expect(messageError('')).toBeNull();
    expect(messageError('Back soon\nPromise')).toBeNull();
    expect(messageError(` ${'x'.repeat(500)} `)).toBeNull();
    expect(messageError('x'.repeat(501))).toBe('too_long');
    expect(messageError('a\tb')).toBe('invalid');
    expect(messageErrorText('too_long')).toBe('The notice can’t be longer than 500 characters.');
  });

  it('takes field errors from a 422', () => {
    const error = new ApiError(422, {
      error: 'invalid',
      fields: { 'message.en': { code: 'too_long' }, until: { code: 'past' }, other: { code: 'x' } },
    });
    expect(errorsOf(error)).toEqual({ en: 'too_long', until: 'past' });
    expect(errorsOf(new ApiError(500, { error: 'internal' }))).toEqual({});
  });

  it('has inputs from the stored state and sizes as text', () => {
    expect(draftOf(MODE0)).toEqual({ en: '', de: '', until: '' });
    expect(sizeText(1024 * 1024)).toBe('1 MB');
  });
});
