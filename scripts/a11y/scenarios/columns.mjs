import notifications from './notifications.mjs';
import profile from './profile.mjs';
import security from './security.mjs';
import users from './users.mjs';

// A settings page from the narrow desktop (NARROW, 1000 px) to under its two columns (COLS2, 1440 px), a laptop: the
// full sidebar, the cards in one column up to the panel's width – Profile with the banner of the only administrator,
// Security with its codes running low, Notifications and a person's page. Only in the laptop view (`views`); the
// phone's view (390 px) is a small phone (under SMALL_PHONE, 427 px) already.
export default (helpers) => {
  const pick = (list, id) => {
    const found = list.find((s) => s.id === id);
    if (!found) throw new Error(`columns.mjs: no scenario "${id}"`);
    return found;
  };
  const views = ['laptop'];
  return [
    { ...pick(profile(helpers), 'profile only administrator'), id: 'one column profile', views },
    { ...pick(security(helpers), 'security codes running low'), id: 'one column security', views },
    { ...pick(notifications(helpers), 'notifications'), id: 'one column notifications', views },
    { ...pick(users(helpers), 'person account'), id: 'one column person', views },
  ];
};
