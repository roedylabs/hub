// The whole of a state for the audit (`audit.mjs`), not only what axe-core decides about the part in view:
//
// - axe judges what is on the screen; a text out of view counts as passed. So whatever hides a part of itself is rolled
//   through until every text and every control was in view once (`rollThrough`), and axe runs again at each stop. What
//   never comes out from under something is a finding, unless that is an open menu or dialog or a toast: the state
//   without it shows the text.
// - axe leaves a contrast open where something lies over the text (the link that fills a row) and for single characters,
//   and passes over a placeholder and a text of signs alone. Those are measured in two pictures of the page (`judge`):
//   one without the letters, one with the letters filled out, so that a thin stroke's pale edge does not count as its
//   colour. Left out is what WCAG leaves out: a control that is out of use, with its description.
// - What other rules leave open is decided here, rule by rule (`FINE`), or is a finding.
//
// Everything runs in the page (`eyes`), in the frame's elements (open shadow roots), too. Not looked at: a text that
// nobody can bring into view (cut off without a way to scroll there), one in a transparent colour and one from a style
// sheet (`content`).

/** Stops in one state before the audit gives up: a list that never ends. */
const MAX_STOPS = 60;

/**
 * axe-core (already in the page) over what is in view, with everything it leaves open decided: the findings that no
 * earlier stop had, `{ id, impact, help, nodes: [{ target, summary }] }`.
 */
export async function judge(page, tags) {
  await page.evaluate(eyes);
  const { findings, clip } = await page.evaluate((tags) => window.__audit.judge(tags), tags);
  if (!clip) return findings;
  const cdp = await page.context().newCDPSession(page);
  // What is too pale is measured once more: where something goes between the two pictures, such as a toast, its edge
  // passes for letters.
  let at = clip;
  for (const last of [false, true]) {
    const options = { format: 'png', optimizeForSpeed: true, clip: { ...at, scale: 1 } };
    const picture = async () => (await cdp.send('Page.captureScreenshot', options)).data;
    const ground = await picture();
    await page.evaluate(() => window.__audit.fillLetters());
    const pictures = [ground, await picture()];
    const found = await page.evaluate(([pictures, last]) => window.__audit.measure(pictures, last), [pictures, last]);
    if (found.pale) findings.push(found.pale);
    if (!found.clip) break;
    at = found.clip;
  }
  await cdp.detach();
  return findings;
}

/**
 * Rolls through what hides a part of itself, from one text or control that was not in view yet to the next, and calls
 * `check` (`judge`) at each stop: the findings of all stops, with the texts that nothing brings to light. None on a page
 * that `judge` has not looked at.
 */
export async function rollThrough(page, check) {
  const found = [];
  for (;;) {
    const stops = await page.evaluate(() => window.__audit?.rollOn() ?? 0);
    if (!stops) break;
    if (stops > MAX_STOPS) throw new Error(`not rolled through after ${MAX_STOPS} stops`);
    // What the app does on scrolling: a menu closes, a list loads its next entries.
    await page.waitForTimeout(100);
    found.push(...(await check()));
  }
  return [...found, ...(await page.evaluate(() => window.__audit?.covered() ?? []))];
}

/** Runs in the page: installs `window.__audit`, which remembers what was seen and reported in this state. */
function eyes() {
  if (window.__audit) return;

  /** Everything that was in the page when axe ran. */
  const known = new WeakSet();
  /** Texts and controls that were in view, free of anything over them, when axe ran. */
  const seen = new WeakSet();
  /** Texts of which a part was free as axe ran, or that something without a fault keeps covered (`look`). */
  const enough = new WeakSet();
  /** How often a text or control was rolled to: still not seen after that, something covers it as axe runs. */
  const tries = new Map();
  /** What was reported, per rule: at the next stop axe finds it again. */
  const told = new Map();
  /** The texts whose contrast is left to measure at this stop, and the part of the window that shows them all. */
  let open = [];
  let clip = null;
  let stops = 0;
  let stop = '';

  // --- The page as a person sees it: rectangles in pixels of the window, whatever the font size's `zoom` ----------

  const parent = (el) => el.assignedSlot ?? el.parentElement ?? el.getRootNode().host ?? null;
  const holds = (outer, el) => {
    for (let at = el; at; at = parent(at)) if (at === outer) return true;
    return false;
  };
  const inside = (el, selector) => {
    for (let at = el; at; at = parent(at)) if (at.matches(selector)) return true;
    return false;
  };
  function* every(root = document) {
    for (const el of root.querySelectorAll('*')) {
      yield el;
      if (el.shadowRoot) yield* every(el.shadowRoot);
    }
  }

  /** `{ ...box }` leaves a `DOMRect` empty: a rectangle to go on with is a plain object. */
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  const WINDOW = () => rect(0, 0, innerWidth, innerHeight);
  const cut = (a, b) => ({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  });
  /** `box` shows enough of `a` to judge it: 60 % of it or, where `a` is larger than what it lies in, of that. */
  const mostly = (a, box) => {
    const c = cut(a, box);
    return (
      c.right - c.left >= Math.max(2, 0.6 * Math.min(a.width, box.width)) &&
      c.bottom - c.top >= Math.max(2, 0.6 * Math.min(a.height, box.height))
    );
  };

  const field = (el) => el.matches('input, textarea');
  const CONTROL = 'a[href], button, input, select, textarea, summary, [tabindex="0"]';
  /** The lines of an element's own text; a field's whole box, as its value or placeholder is not in the document. */
  const lines = (el) => {
    if (field(el)) return el.value || el.placeholder ? [el.getBoundingClientRect()] : [];
    const rects = [];
    const range = document.createRange();
    for (const node of el.childNodes)
      if (node.nodeType === Node.TEXT_NODE && /\S/.test(node.data)) {
        range.selectNodeContents(node);
        rects.push(...range.getClientRects());
      }
    return rects.filter((r) => r.width > 1 && r.height > 1);
  };
  /** What has to come into view of an element: the lines of its text, a control without one itself. */
  const parts = (el) => {
    const text = lines(el);
    if (text.length || !el.matches(CONTROL)) return text;
    const box = el.getBoundingClientRect();
    return box.width > 1 && box.height > 1 ? [box] : [];
  };
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });

  /** The page itself: the window cuts it off, by the `overflow` of `<html>` or, without one there, of `<body>`. */
  const PAGE = document.documentElement;
  const cuts = (at) => {
    const { overflowX, overflowY } = getComputedStyle(at);
    return overflowX !== 'visible' || overflowY !== 'visible';
  };
  const overflow = (at) => {
    if (at !== PAGE) return getComputedStyle(at);
    const { overflowX, overflowY } = getComputedStyle(cuts(PAGE) ? PAGE : document.body);
    const ofWindow = (value) => (value === 'visible' ? 'auto' : value);
    return { overflowX: ofWindow(overflowX), overflowY: ofWindow(overflowY) };
  };
  const frameOf = (at) => (at === PAGE ? WINDOW() : at.getBoundingClientRect());
  const rolls = (at, side = 'both') => {
    const { overflowX, overflowY } = overflow(at);
    const y = /auto|scroll/.test(overflowY) && at.scrollHeight > at.clientHeight + 1;
    const x = /auto|scroll/.test(overflowX) && at.scrollWidth > at.clientWidth + 1;
    return side === 'x' ? x : side === 'y' ? y : x || y;
  };
  /**
   * What cuts an element's content off, from the inside out. Something `absolute` leaves out what it is not placed in,
   * and something `fixed` everything around it.
   */
  function* cutters(el) {
    let position = 'static';
    for (let at = el; at && position !== 'fixed'; at = parent(at)) {
      const cs = getComputedStyle(at);
      if (at !== PAGE && position === 'absolute' && cs.position === 'static') continue;
      position = cs.position;
      if (at === PAGE || (cuts(at) && (at !== document.body || cuts(PAGE)))) yield at;
    }
  }
  /** The part of the window in which an element's content shows, with the size of the smallest frame around it. */
  const opening = (el) => {
    let box = WINDOW();
    let { width, height } = box;
    for (const at of cutters(el)) {
      const frame = frameOf(at);
      box = cut(box, frame);
      width = Math.min(width, frame.width);
      height = Math.min(height, frame.height);
    }
    return { ...box, width, height };
  };
  /** The areas to roll for `el` to come into view, from the inside out; `null` if nobody can bring it there. */
  const areas = (el) => {
    const found = [];
    let [box] = parts(el);
    for (const at of cutters(el)) {
      const frame = frameOf(at);
      if (rolls(at)) {
        found.push(at);
        box = frame;
      } else if (!mostly(box, frame)) return null;
    }
    return mostly(box, WINDOW()) ? found : null;
  };

  // --- What lies over a text ---------------------------------------------------------------------------------------

  const paints = (el, pseudo) => {
    const cs = getComputedStyle(el, pseudo);
    if (pseudo && cs.content === 'none') return false;
    const ground = !/^rgba\(.*, 0\)$|\/ 0\)$/.test(cs.backgroundColor) || cs.backgroundImage !== 'none';
    return ground || cs.backdropFilter !== 'none' || el.matches('img, canvas, video, iframe');
  };
  /** The elements at a point from the front to the back, those in the frame's elements in place of their host. */
  const stack = (x, y) => {
    const found = new Set();
    // A shadow root names what lies around it, too, other elements of the frame among them.
    const asked = new Set();
    const into = (root) => {
      asked.add(root);
      for (const el of root.elementsFromPoint(x, y)) {
        if (el.shadowRoot && !asked.has(el.shadowRoot)) into(el.shadowRoot);
        found.add(el);
      }
    };
    into(document);
    return found;
  };
  /** What lies over the page for a while: by its role, or as the app marks a popover, the veil of a dialog and a toast. */
  const LAYER =
    'dialog, [popover], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-pop], .scrim, .toast';
  /** Whether `el` is part of an open menu or dialog, or the box around one. */
  const opened = (el) => inside(el, LAYER) || [...el.children].some((at) => at.matches(LAYER));
  /**
   * What `el` belongs to that lies over the page: an open layer or a bar that stays in place; `null` for the page. Its
   * own parts stand over each other with a `z-index` of one digit, what opens over it with one of two or more.
   */
  const layerOf = (el) => {
    for (let at = el; at; at = parent(at)) {
      const { position, zIndex } = getComputedStyle(at);
      if (at.matches(LAYER) || /fixed|sticky/.test(position) || Number(zIndex) >= 10) return at;
    }
    return null;
  };
  /** The shadows such layers throw on the page: `[layer, how far one reaches]`. */
  const shadows = () =>
    [...every()].flatMap((el) => {
      const { boxShadow } = getComputedStyle(el);
      const layer = boxShadow !== 'none' && shown(el) && layerOf(el);
      if (!layer) return [];
      const box = el.getBoundingClientRect();
      return boxShadow
        .split(/,(?![^(]*\))/)
        .filter((shadow) => !shadow.includes('inset'))
        .map((shadow) => {
          const [x, y, blur, spread] = shadow.match(/-?[\d.]+(?=px)/g).map(Number);
          const by = blur + spread;
          return [
            layer,
            { left: box.left + x - by, top: box.top + y - by, right: box.right + x + by, bottom: box.bottom + y + by },
          ];
        });
    });
  const middle = (box) => [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  /** Whether the middle of `box`, a part of `el`, lies in one of the shadows (`shades`): it is darker there. */
  const inShade = (el, box, shades) => {
    const [x, y] = middle(box);
    return shades.some(
      ([at, { left, top, right, bottom }]) => left < x && x < right && top < y && y < bottom && !holds(at, el),
    );
  };
  /** What hides `el` in the middle of `box`: the elements in front with a ground there; `null` if it is not there. */
  const inFront = (el, box) => {
    const found = [];
    for (const at of stack(...middle(box))) {
      if (holds(el, at)) return found;
      // An element around `el` lies in front of it only with its `::before` or `::after`.
      const hides = holds(at, el) ? paints(at, '::before') || paints(at, '::after') : paints(at);
      if (hides && shown(at)) found.push(at);
    }
    return null;
  };
  /** Whether an open dialog or its ground covers all of `area`: what lies in it is out of use. */
  const curtain = (front, area) => {
    const frame = cut(frameOf(area), WINDOW());
    return front.filter(opened).some((at) => {
      const box = at.getBoundingClientRect();
      const [left, top] = [Math.max(box.left, frame.left), Math.max(box.top, frame.top)];
      return (
        Math.min(box.right, frame.right) - left >= 0.98 * (frame.right - frame.left) &&
        Math.min(box.bottom, frame.bottom) - top >= 0.98 * (frame.bottom - frame.top)
      );
    });
  };
  const behindCurtain = (area) => curtain(inFront(area, cut(frameOf(area), WINDOW())) ?? [], area);
  /**
   * Pieces of `el`'s text that nothing covers or darkens, `whole` if one of its lines is free from end to end. Under
   * what lies there for a while, or in a shadow alone, a text is no fault: another state shows it.
   */
  const look = (el, shades) => {
    const box = opening(el);
    const page = areas(el)?.at(-1) ?? PAGE;
    const free = [];
    let whole = false;
    let behind = false;
    for (const line of parts(el)) {
      if (!mostly(line, box)) continue;
      const part = cut(line, box);
      const width = part.right - part.left;
      const n = Math.ceil(width / 48);
      const before = free.length;
      for (let i = 0; i < n; i++) {
        const piece = { ...part, left: part.left + (i * width) / n, right: part.left + ((i + 1) * width) / n };
        const front = inFront(el, piece);
        const shade = inShade(el, piece, shades);
        if (front?.length === 0 && !shade) free.push(piece);
        else if (front && (!front.length || front.some(opened))) enough.add(el);
        behind ||= curtain(front ?? [], page);
      }
      whole ||= free.length - before === n;
    }
    return { free, whole, behind };
  };

  // --- The styles of a look at the page ----------------------------------------------------------------------------

  const sheet = new CSSStyleSheet();
  let dressed = [];
  /** `css` over the whole page, in the frame's elements, too; nothing moves meanwhile. `null` takes it off again. */
  const dress = (css) => {
    if (css === null) {
      for (const root of dressed) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== sheet);
      dressed = [];
      return;
    }
    sheet.replaceSync(
      `*, *::before, *::after { transition: none !important; animation-play-state: paused !important; caret-color: transparent !important; } ${css}`,
    );
    if (dressed.length) return;
    dressed = [document, ...[...every()].map((el) => el.shadowRoot).filter(Boolean)];
    for (const root of dressed) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  };
  /** Everything answers to `elementsFromPoint`, what lets the pointer through, too. */
  const TOUCHABLE = '* { pointer-events: auto !important; }';
  const letters = (css) => `[data-audit], [data-audit]::placeholder { ${css} }`;

  // --- axe ---------------------------------------------------------------------------------------------------------

  const words = (text) =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  /** What axe leaves open and is fine, per rule; anything else is a finding, a rule that is not here, too. */
  const FINE = {
    // The visible words are in the name, whatever stands between them; initials in a circle are a picture, no label.
    'label-content-name-mismatch': (el) => {
      const label = words(el.innerText);
      return label.length <= 2 || words(el.getAttribute('aria-label') ?? '').includes(label);
    },
    // Large enough, only partly covered: by what lies over the page (an open menu, or a bar it was rolled under), or a
    // list by its own entries, which are the targets.
    'target-size': (el) => {
      const box = el.getBoundingClientRect();
      const over = (at) => {
        const { left, top, right, bottom } = cut(at.getBoundingClientRect(), box);
        const layer = left < right && top < bottom && shown(at) && layerOf(at);
        return layer && !holds(layer, el);
      };
      return box.width >= 24 && box.height >= 24 && (!el.matches(CONTROL) || [...every()].some(over));
    },
    // What `aria-controls` names is there only while it is open. Of several attributes in doubt axe tells one: the texts
    // that name and describe the control have to be there, too.
    'aria-valid-attr-value': (el, { all }) =>
      el.getAttribute('aria-expanded') === 'false' &&
      all.every(({ data }) => data?.needsReview?.startsWith('aria-controls=')) &&
      ['aria-labelledby', 'aria-describedby']
        .flatMap((name) => el.getAttribute(name)?.match(/\S+/g) ?? [])
        .every((id) => el.getRootNode().getElementById(id)),
    // An open dialog, and the page behind it out of use: there is nothing to skip.
    bypass: () => [...every()].some((el) => el.matches('[aria-modal="true"]')),
  };

  const news = (rule, nodes) => {
    if (!told.has(rule)) told.set(rule, new WeakSet());
    const old = told.get(rule);
    return nodes.filter(({ element }) => !old.has(element) && old.add(element));
  };
  /** A short path to an element, for the report. */
  const selector = (el) => {
    const path = [];
    for (let at = el; at && path.length < 3; at = parent(at))
      path.unshift(at.id ? `#${at.id}` : [at.localName, ...at.classList].join('.').replaceAll(/\.svelte-\w+/g, ''));
    return path.join(' > ');
  };
  const report = ({ id, impact, help, nodes }) => ({
    id,
    impact,
    help: stop ? `${help} (rolled to “${stop}”)` : help,
    nodes: nodes.map(({ target, failureSummary, any }) => {
      const ratio = any.find((check) => check.id === CONTRAST.id)?.data?.contrastRatio;
      return { target: target.join(' ') + (ratio ? ` (${ratio.toFixed(2)}:1)` : ''), summary: failureSummary };
    }),
  });
  /** The description of controls that are all out of use, which WCAG leaves out; their labels axe leaves out itself. */
  const outOfUse = (el) => {
    const id = el.closest('[id]')?.id;
    const controls = id ? [...el.getRootNode().querySelectorAll(`[aria-describedby~="${CSS.escape(id)}"]`)] : [];
    return controls.length > 0 && controls.every((at) => at.matches(':disabled, [aria-disabled="true"]'));
  };
  /**
   * A text that axe passes over: the placeholder of a field, which it judges by the colour of the value, and signs
   * without a letter or a digit, such as a dash. An emoji is a picture.
   */
  const passedOver = (el) => {
    const own = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.data);
    const signs = /^[^\p{L}\p{N}\p{Extended_Pictographic}]+$/u.test(own.join('').trim());
    return (
      (field(el) ? el.matches(':placeholder-shown') : signs) &&
      !inside(el, ':disabled, [aria-disabled="true"], [inert]')
    );
  };
  /** The rule of axe whose findings the measured ones join. */
  const CONTRAST = {
    id: 'color-contrast',
    impact: 'serious',
    help: 'Elements must meet minimum color contrast ratio thresholds',
  };

  async function judge(tags) {
    const inView = (el) => {
      if (seen.has(el) || !parts(el).length || !shown(el)) return false;
      const box = opening(el);
      return parts(el).some((line) => mostly(line, box));
    };
    const all = [...every()];
    const fresh = all.filter(inView);
    // At a later stop only what came into view, and what came into the page.
    const include = [...fresh, ...all.filter((el) => !known.has(el) && known.has(parent(el)))];
    for (const el of all) known.add(el);
    if (stop && !include.length) return { findings: [], clip: null };
    // The bar the app draws lies over all of the area it scrolls, clear but for the bar itself (`scrollbar.ts`): axe
    // would leave every text there open.
    const bars = all.filter((el) => el.matches('[data-scrollbar]'));
    for (const bar of bars) bar.style.visibility = 'hidden';
    const result = await window.axe.run(stop ? { include } : document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations', 'incomplete'],
      elementRef: true,
    });
    for (const bar of bars) bar.style.visibility = '';
    const undecided = result.incomplete.filter(({ id }) => id !== CONTRAST.id);
    const faults = ({ id, nodes }) => nodes.filter((node) => !FINE[id]?.(node.element, node));
    const findings = [
      // What rolling brought under a bar is the audit's own doing.
      ...result.violations.map((v) => (stop && v.id === 'target-size' ? { ...v, nodes: faults(v) } : v)),
      ...undecided.map((v) => ({ ...v, nodes: faults(v) })),
    ]
      .map((v) => ({ ...v, nodes: news(v.id, v.nodes) }))
      .filter(({ nodes }) => nodes.length);

    const left = new Map(result.incomplete.find(({ id }) => id === CONTRAST.id)?.nodes.map((n) => [n.element, n]));
    const doubts = [];
    for (const el of fresh) {
      const node = left.get(el) ?? (passedOver(el) && { element: el, target: [selector(el)] });
      if (node && !outOfUse(el)) doubts.push([el, node]);
      else seen.add(el);
    }
    return { findings: findings.map(report), clip: toMeasure(doubts) };
  }

  // --- Measuring ---------------------------------------------------------------------------------------------------

  /**
   * Takes the letters of these texts (`[el, node]`, as axe reports it) off the page for the first picture, as far as
   * nothing lies over them: the part of the window to take it of, `null` without any.
   */
  function toMeasure(texts) {
    open = [];
    if (!texts.length) return null;
    dress(TOUCHABLE);
    const shades = shadows();
    for (const [el, node] of texts) {
      const { free, whole, behind } = look(el, shades);
      if (whole || behind) seen.add(el);
      if (behind || !free.length || !lines(el).length) continue;
      enough.add(el);
      open.push({ node, free });
    }
    dress(null);
    if (!open.length) return null;
    for (const { node } of open) node.element.dataset.audit = '';
    dress(letters('-webkit-text-fill-color: transparent !important;'));
    const pieces = open.flatMap(({ free }) => free);
    const edge = (side, of) => of(...pieces.map((piece) => piece[side]));
    const [x, y] = [edge('left', Math.min), edge('top', Math.min)].map((v) => Math.max(0, Math.floor(v) - 2));
    const [right, bottom] = [edge('right', Math.max), edge('bottom', Math.max)].map((v) => Math.ceil(v) + 2);
    clip = { x, y, width: Math.min(innerWidth, right) - x, height: Math.min(innerHeight, bottom) - y };
    return clip;
  }

  const fillLetters = () =>
    dress(
      letters('-webkit-text-fill-color: currentcolor !important; -webkit-text-stroke: 3px currentcolor !important;'),
    );

  const pixels = async (png) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]));
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  };
  const light = (data, i) => {
    const [r, g, b] = [0, 1, 2].map((c) => {
      const v = data[i + c] / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
  };
  /**
   * The contrast of the letters in a piece of a line, cell by cell (12 px wide), the lowest one; `null` where no letter
   * shows. A pixel counts if it and all around it differ between the pictures, so it lies within the filled letter; of
   * these nine the one furthest from its ground has the letter's colour. What is under a quarter of a cell, such as a
   * line behind the text or the stroke of the letter next to it, does not decide.
   */
  const contrastIn = (ground, filled, piece) => {
    // Two pixels of either end are left to the letters next to it.
    const room = Math.min(2, (piece.right - piece.left) / 4);
    const [left, right] = [Math.max(1, Math.round(piece.left + room)), Math.round(piece.right - room)];
    const [top, bottom] = [Math.max(1, Math.round(piece.top)), Math.round(piece.bottom)];
    const [endX, endY] = [Math.min(ground.width - 1, right), Math.min(ground.height - 1, bottom)];
    const wide = endX - left + 2;
    const at = (x, y) => (y * ground.width + x) * 4;
    /** How far the two pictures are apart, for the piece and the pixels around it. */
    const apart = new Uint16Array(Math.max(0, wide * (endY - top + 2)));
    for (let y = top - 1, n = 0; y <= endY; y++)
      for (let x = left - 1; x <= endX; x++, n++)
        for (let c = 0, i = at(x, y); c < 3; c++) apart[n] += Math.abs(ground.data[i + c] - filled.data[i + c]);
    let lowest = null;
    for (let from = left; from < endX; from += 12) {
      const ratios = [];
      for (let y = top; y < endY; y++)
        for (let x = from; x < Math.min(from + 12, endX); x++) {
          let [least, most, ink] = [Infinity, 0, 0];
          for (let dy = -1; least && dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const by = apart[(y + dy - top + 1) * wide + x + dx - left + 1];
              least = Math.min(least, by);
              if (by > most) [most, ink] = [by, at(x + dx, y + dy)];
            }
          if (!least) continue;
          const [letter, under] = [light(filled.data, ink), light(ground.data, at(x, y))];
          ratios.push(Math.max(letter, under) / Math.min(letter, under));
        }
      if (ratios.length < 4) continue;
      ratios.sort((a, b) => a - b);
      lowest = Math.min(lowest ?? Infinity, ratios[ratios.length >> 2]);
    }
    return lowest;
  };

  /**
   * The texts left open that are too pale, from the pictures without the letters and with them filled out: as a finding
   * (`pale`) or, unless this is the `last` time, to be measured again (`clip`).
   */
  async function measure(pictures, last) {
    // First back to the page's own colours, then to its transitions: none of them starts.
    for (const { node } of open) delete node.element.dataset.audit;
    dress('');
    const texts = open.map(({ node, free }) => {
      const { color, fontSize, fontWeight, webkitTextFillColor } = getComputedStyle(node.element);
      const size = parseFloat(fontSize) * (node.element.currentCSSZoom ?? 1);
      const clear = [color, webkitTextFillColor].some((c) => /^rgba\(.*, 0\)$|\/ 0\)$/.test(c));
      return { node, free, clear, need: size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700) ? 3 : 4.5 };
    });
    dress(null);
    const [ground, filled] = await Promise.all(pictures.map(pixels));
    const pale = [];
    for (const { node, free, clear, need } of texts) {
      if (clear) continue;
      const found = free
        .map(({ left, top, right, bottom }) => rect(left - clip.x, top - clip.y, right - clip.x, bottom - clip.y))
        .map((piece) => contrastIn(ground, filled, piece))
        .filter((ratio) => ratio !== null);
      // No letter in either picture: they have the colour of their ground.
      const ratio = found.length ? Math.min(...found) : 1;
      if (ratio >= need) continue;
      const any = [{ id: CONTRAST.id, data: { contrastRatio: ratio } }];
      pale.push({ ...node, any, failureSummary: `Measured in a picture; ${need}:1 is needed` });
    }
    if (!last) return { clip: toMeasure(pale.map((node) => [node.element, node])) };
    const nodes = news(CONTRAST.id, pale);
    return { pale: nodes.length ? report({ ...CONTRAST, nodes }) : null };
  }

  // --- Rolling -----------------------------------------------------------------------------------------------------

  /** Moves `area` until `el` stands `at` (0 to 1) of the way down and across it. */
  const roll = (area, el, at) => {
    const frame = frameOf(area);
    const [box] = parts(el);
    const zoom = area.currentCSSZoom ?? 1;
    const by = (from, to) => {
      const room = frame[to] - frame[from] - (box[to] - box[from]);
      return (box[from] - frame[from] - Math.max(12, room * at)) / zoom;
    };
    area.scrollBy({
      left: rolls(area, 'x') ? by('left', 'right') : 0,
      top: rolls(area, 'y') ? by('top', 'bottom') : 0,
      behavior: 'instant',
    });
  };

  /**
   * What was not in view yet and somebody can bring there, with the areas to roll for it; without what is out of use, and
   * what a sheet holds that the finger drags (`swipe.ts`): it showed that before.
   */
  const unseen = () =>
    [...every()]
      .filter((el) => !seen.has(el) && parts(el).length && shown(el) && !inside(el, '[inert], [style*="translate:"]'))
      .map((el) => ({ el, around: areas(el) }))
      .filter(({ around }) => around);

  function rollOn() {
    const left = unseen().filter(({ around }) => around.length);
    if (!left.length) return 0;
    dress(TOUCHABLE);
    // A layer closes when the page rolls: its content comes first.
    const waiting = left
      .filter(({ around }) => !around.some(behindCurtain))
      .map((one) => ({ ...one, layer: inside(one.el, LAYER) }))
      .sort((a, b) => b.layer - a.layer);
    // To the start of its area, as far as something sticks there below that, otherwise further down.
    const free = ({ el, around }) =>
      [0, 0.1, 0.2, 0.3, 0.5, 0.75, 1].some((at) => {
        // An area around the innermost one only if it has to: the page closes a menu when it rolls.
        for (const [i, area] of around.entries()) if (!i || !mostly(parts(el)[0], opening(area))) roll(area, el, at);
        return look(el, shadows()).whole;
      });
    const next = waiting.find((one) => (tries.get(one.el) ?? 0) < 2 && free(one));
    dress(null);
    if (!next) return 0;
    tries.set(next.el, (tries.get(next.el) ?? 0) + 1);
    stop = (next.el.innerText || next.el.value || next.el.placeholder || next.el.getAttribute('aria-label') || '-')
      .trim()
      .slice(0, 40);
    return ++stops;
  }

  /** The texts and controls that were free nowhere, though nothing that lies there for a while is to blame. */
  function covered() {
    const left = unseen();
    if (!left.length) return [];
    dress(TOUCHABLE);
    const shades = shadows();
    const nodes = left
      .filter(({ el, around }) => !around.some(behindCurtain) && !look(el, shades).behind && !enough.has(el))
      .map(({ el }) => ({ target: selector(el), summary: 'Covered wherever it is rolled to' }));
    dress(null);
    return nodes.length
      ? [{ id: 'covered', impact: 'serious', help: 'A text must come out from under what lies over it', nodes }]
      : [];
  }

  window.__audit = { judge, fillLetters, measure, rollOn, covered };
}
