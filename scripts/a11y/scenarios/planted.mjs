import header from './header.mjs';
import log from './log.mjs';
import users from './users.mjs';

// The audit on itself: faults planted in the hub's pages where only rolling and measuring find them (`whole-page.mjs`)
// – far down a page, under the link that fills a row, in a row that scrolls sideways and in the sheet of the hub's frame.
// Each place gets a text a little too pale (`light` and `dark`, 4.3:1) and the same with enough contrast (4.6:1), the
// first one also what axe passes over (placeholders and dashes) or leaves open, and texts that something hides for good.
// A state passes if just the faults are found (`finds`: rule, id and contrast).
export default (helpers) => {
  const pick = (list, id) => {
    const found = list.find((s) => s.id === id);
    if (!found) throw new Error(`planted.mjs: no scenario "${id}"`);
    return found;
  };
  /** By id: the colour, its ground and, for one that fades, its opacity. */
  const TEXTS = {
    light: ['#7a7a7a', '#ffffff'],
    'fine-light': ['#757575', '#ffffff'],
    dark: ['#717171', '#000000'],
    'fine-dark': ['#767676', '#000000'],
    faded: ['#000000', '#ffffff', 0.522],
    'fine-faded': ['#000000', '#ffffff', 0.541],
  };
  const PALE = [
    ['color-contrast', 'light', 4.29],
    ['color-contrast', 'dark', 4.3],
    ['color-contrast', 'faded', 4.29],
  ];
  /** Puts the texts and `more` (HTML) at the end of the last element that `place` finds, `gap` px after its content. */
  const plant = (page, place, { gap = 0, more = '' } = {}) =>
    page
      .locator(place)
      .last()
      .evaluate(
        (el, [texts, gap, more]) => {
          const box = document.createElement('div');
          box.style.cssText = `flex-shrink: 0; padding: ${gap}px 0 8px ${gap}px; font-size: 14px`;
          box.innerHTML =
            Object.entries(texts)
              .map(
                ([id, [color, ground, opacity = 1]]) =>
                  `<div style="background: ${ground}; width: 120px"><p id="${id}" style="margin: 0; color: ${color}; opacity: ${opacity}">Planted text</p></div>`,
              )
              .join('') + more;
          el.append(box);
        },
        [TEXTS, gap, more],
      );
  /** The state `id` of a module with something planted in it. */
  const planted = (id, view, base, place, { finds = [], ...how } = {}) => ({
    ...base,
    id: `planted ${id}`,
    views: [view],
    focus: undefined,
    finds: [...PALE, ...finds],
    prepare: async (page) => {
      await base.prepare?.(page);
      await plant(page, place, how);
    },
  });

  return [
    // The hidden scroll area (`veiled`) stands before the hidden text: it has to be in view when the audit ends.
    planted('far down a page', 'mobile', pick(log(helpers), 'log'), 'main section', {
      more: `<style>#empty::placeholder { color: #7a7a7a } #fine-empty::placeholder { color: #757575 }</style>
        <input id="empty" aria-label="Name" placeholder="Planted text" style="padding: 8px; color: #000000; background: #ffffff">
        <input id="fine-empty" aria-label="Name" placeholder="Planted text" style="padding: 8px; color: #000000; background: #ffffff">
        <p style="margin: 0; background: #ffffff"><span id="signs" style="color: #7a7a7a">––</span>
        <span id="fine-signs" style="color: #757575">––</span></p>
        <button id="named" aria-label="Store" style="padding: 8px">Save now</button>
        <button id="described" aria-describedby="nowhere" aria-controls="menu" aria-haspopup="menu" aria-expanded="false" style="padding: 8px">Sort</button>
        <button id="fine-closed" aria-controls="menu" aria-haspopup="menu" aria-expanded="false" style="padding: 8px">Filter</button>
        <div style="position: relative; height: 40px"><div id="veiled" role="group" aria-label="Names" tabindex="0"
        style="height: 40px; overflow: auto">Never seen<p style="height: 60px"></p></div>
        <span style="position: absolute; inset: 0; background: #ffffff"></span></div>
        <p style="position: relative; margin: 0"><span id="covered">Never seen</span>
        <span style="position: absolute; inset: 0; background: #ffffff"></span></p>`,
      finds: [
        ['color-contrast', 'empty', 4.29],
        ['color-contrast', 'signs', 4.29],
        ['label-content-name-mismatch', 'named'],
        ['aria-valid-attr-value', 'described'],
        ['covered', 'veiled'],
        ['covered', 'covered'],
      ],
    }),
    planted('under a link', 'desktop', pick(users(helpers), 'users list'), 'main li .names'),
    planted('in a row', 'mobile', pick(users(helpers), 'users list'), 'main [role="radiogroup"]', { gap: 400 }),
    planted('in a sheet', 'mobile', pick(header(helpers), 'frame account menu'), 'roedy-account-menu .body', {
      gap: 900,
    }),
  ];
};
