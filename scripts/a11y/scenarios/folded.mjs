import organization from './organization.mjs';
import security from './security.mjs';
import updates from './updates.mjs';

// The settings' sidebar folded into the rail of its tiles by ≡ in the header from NARROW (1000 px) on (canvas note of
// 2026-12-10, as in Roedy Mail), the page moving with it: Security with the dot of its codes running low, Updates with
// the count on its tile, and the bar of unsaved changes centred over the wider panel. In the laptop's view (one column
// of cards) and the desktop's (two columns from COLS2, 1440 px).
export default (helpers) => {
  const pick = (list, id) => {
    const found = list.find((s) => s.id === id);
    if (!found) throw new Error(`folded.mjs: no scenario "${id}"`);
    return found;
  };
  /** ≡ folds the sidebar; the slot's width moves for 220 ms. */
  const fold = (base) => async (page) => {
    await base.prepare?.(page);
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await page.getByRole('button', { name: 'Expand sidebar' }).waitFor();
    await page.waitForTimeout(400);
  };
  const views = ['laptop', 'desktop'];
  return [
    pick(security(helpers), 'security codes running low'),
    pick(updates(helpers), 'updates available'),
    pick(organization(helpers), 'organization unsaved'),
  ].map((base) => ({ ...base, id: `folded ${base.id}`, views, prepare: fold(base) }));
};
