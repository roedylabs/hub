// Transitional: the settings moved from `/account/…` to `/settings/…` and "Confirm email" to
// `/confirm-email?token=…`. Until the server's links (mails, notices, `GET session`) follow in the
// next part, the old addresses lead to the new ones; that part removes this file.
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

const CONFIRM = 'confirm-email/';

export const load: PageLoad = ({ params, url }) => {
  if (params.rest.startsWith(CONFIRM)) {
    redirect(307, `/confirm-email?token=${encodeURIComponent(params.rest.slice(CONFIRM.length))}`);
  }
  redirect(307, `/settings${params.rest ? `/${params.rest}` : ''}${url.search}`);
};
