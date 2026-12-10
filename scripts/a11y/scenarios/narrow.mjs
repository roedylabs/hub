import organization from './organization.mjs';
import security from './security.mjs';
import updates from './updates.mjs';

// The settings' frame on the narrow desktop (canvas notes "Settings · narrow desktop" and "Administration · narrow
// desktop"), a tablet in portrait: the sidebar as the rail of its tiles – with the dot of Security's codes running
// low, the count of the updates available on the tile of Updates –, the whole sidebar laid over the page by the
// button on top of the rail, and the bar of unsaved changes over the page's one column. Only in the narrow view
// (`views`).
export default (helpers) => {
  const pick = (list, id) => {
    const found = list.find((s) => s.id === id);
    if (!found) throw new Error(`narrow.mjs: no scenario "${id}"`);
    return found;
  };
  const low = pick(security(helpers), 'security codes running low');
  const available = pick(updates(helpers), 'updates available');
  const unsaved = pick(organization(helpers), 'organization unsaved');
  /** The button on top of the rail lays the whole sidebar over the page. */
  const expand = (base) => async (page) => {
    await base.prepare(page);
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await page.getByRole('button', { name: 'Collapse sidebar' }).waitFor();
  };
  const views = ['narrow'];
  return [
    { ...low, id: 'narrow settings rail', views },
    { ...low, id: 'narrow settings sidebar over the page', views, prepare: expand(low) },
    { ...available, id: 'narrow administration rail', views },
    { ...available, id: 'narrow administration sidebar over the page', views, prepare: expand(available) },
    { ...unsaved, id: 'narrow organization unsaved', views },
  ];
};
