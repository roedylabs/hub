// A film made of stills of the web app. It has no time of its own: every picture is taken once the page is at rest, and
// says how long it stays; the pointer and the change from one picture to the next are drawn in between. So the film is
// the same on every computer, however slow.

// The file is an animated WebP. The browser encodes its pictures, each only where it differs from the one before, and
// `animation()` puts them together, so that no image library is needed.

/** Milliseconds of a picture while something moves. */
const STEP = 40;

/**
 * Draws the film's pictures in a page of the browser and encodes of each only what differs from the one before. Runs
 * in that page: nothing from outside the function is there.
 */
async function encode({ stills, frames, width, height, scale, window: win, edge, quality }) {
  const bitmap = async ([png, x, y]) => [
    await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()),
    x,
    y,
  ];
  const layers = await Promise.all(
    stills.map(async ({ inside, above }) => ({
      inside: await Promise.all(inside.map(bitmap)),
      above: await Promise.all(above.map(bitmap)),
    })),
  );
  const canvas = new OffscreenCanvas(width * scale, height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const outline = (inset) => {
    ctx.beginPath();
    ctx.roundRect(win.x + inset, win.y + inset, win.width - 2 * inset, win.height - 2 * inset, win.radius - inset);
  };
  const pointer = ({ x, y, press = 0, touch }) => {
    ctx.save();
    ctx.translate(x, y);
    if (press) {
      ctx.globalAlpha = 0.35 * (1 - press);
      ctx.fillStyle = '#8a7a6c';
      ctx.beginPath();
      ctx.arc(0, 0, 8 + 16 * press, 0, 7);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (touch) {
      ctx.globalAlpha = touch;
      ctx.fillStyle = 'rgb(110 98 88 / 45%)';
      ctx.strokeStyle = 'rgb(255 255 255 / 85%)';
      ctx.lineWidth = 2;
      ctx.arc(0, 0, 17, 0, 7);
    } else {
      ctx.fillStyle = '#1b1512';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      const arrow = [0, 0, 0, 17.5, 4.1, 13.7, 7, 20.3, 9.9, 19, 7.1, 12.6, 12.6, 12.6];
      for (let i = 0; i < arrow.length; i += 2) ctx.lineTo(arrow[i], arrow[i + 1]);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };
  const draw = (frame) => {
    const show = (layer) => {
      const put = (still) => {
        for (const [image, x, y] of layers[still][layer])
          ctx.drawImage(image, x, y, image.width / scale, image.height / scale);
      };
      // What goes away thins out only where nothing takes its place.
      ctx.globalAlpha = frame.over && layer === 'above' ? 1 - frame.over.share : 1;
      put(frame.still);
      ctx.globalAlpha = frame.over?.share ?? 0;
      if (frame.over) put(frame.over.still);
      ctx.globalAlpha = 1;
    };
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.save();
    outline(0);
    ctx.clip();
    show('inside');
    if (frame.pointer) pointer(frame.pointer);
    ctx.restore();
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    outline(0.5);
    ctx.stroke();
    show('above');
    return new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
  };
  /** What differs between two pictures, widened to even corners; `null` for nothing. */
  const change = (before, after) => {
    const { width: w, height: h } = canvas;
    if (!before) return { x: 0, y: 0, width: w, height: h };
    let [left, top, right, bottom] = [w, h, -1, -1];
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i++)
        if (before[i] !== after[i]) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          bottom = y;
        }
    if (right < 0) return null;
    left -= left % 2;
    top -= top % 2;
    return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  };
  const pictures = [];
  let before;
  for (const frame of frames) {
    const after = draw(frame);
    const part = change(before, after);
    before = after;
    if (!part) {
      pictures.at(-1).ms += frame.ms;
      continue;
    }
    const cut = new OffscreenCanvas(part.width, part.height);
    cut.getContext('2d').drawImage(canvas, -part.x, -part.y);
    // What is there for the blink of an eye needs no more than half the quality.
    const blob = await cut.convertToBlob({ type: 'image/webp', quality: frame.over ? quality / 2 : quality });
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()), (byte) => String.fromCharCode(byte));
    pictures.push({ ...part, ms: frame.ms, data: btoa(bytes.join('')) });
  }
  return pictures;
}

const u24 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255]);

function chunk(id, body) {
  const head = Buffer.alloc(8);
  head.write(id, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length & 1)]);
}

/** The chunks of a WebP file as `[id, whole chunk, its data]`. */
function chunks(file) {
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WEBP') throw new Error('no WebP');
  const found = [];
  for (let at = 12; at < file.length;) {
    const size = file.readUInt32LE(at + 4);
    const end = at + 8 + size + (size & 1);
    found.push([file.toString('latin1', at, at + 4), file.subarray(at, end), file.subarray(at + 8, at + 8 + size)]);
    at = end;
  }
  return found;
}

/**
 * The animation of `frames`, shown `loops` times (0: for ever). A frame is a WebP (`data`) of `width` × `height` that
 * replaces the picture from `x`, `y` on – both even, as the format counts in steps of two – and stays for `ms`.
 */
function animation(frames, { width, height, loops }) {
  const images = frames.map(({ data, x, y, width, height, ms }) => {
    if (x % 2 || y % 2) throw new Error(`a frame cannot start at ${x}, ${y}`);
    const picture = chunks(data).filter(([id]) => ['ALPH', 'VP8 ', 'VP8L'].includes(id));
    // 2: put in place of what was there, not blended with it.
    const head = [u24(x / 2), u24(y / 2), u24(width - 1), u24(height - 1), u24(ms), Buffer.from([2])];
    return chunk('ANMF', Buffer.concat([...head, ...picture.map(([, whole]) => whole)]));
  });
  const body = Buffer.concat([
    Buffer.from('WEBP', 'latin1'),
    // 0x12: animated, with transparency.
    chunk('VP8X', Buffer.concat([Buffer.from([0x12, 0, 0, 0]), u24(width - 1), u24(height - 1)])),
    chunk('ANIM', Buffer.from([0, 0, 0, 0, loops & 255, loops >> 8])),
    ...images,
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** A PNG as a WebP, encoded in `page`, an empty one of the browser. */
export async function webp(page, png, quality) {
  const data = await page.evaluate(
    async ([png, quality]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext('2d').drawImage(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
    },
    [png.toString('base64'), quality],
  );
  return Buffer.from(data, 'base64');
}

export class Film {
  #stills = [];
  #frames = [];
  #pointer = null;
  #look;

  /**
   * `width` × `height` CSS pixels, `scale` pixels of the film each, with a `window` in it: where it is (`x`, `y`,
   * `width`, `height`), its round corners (`radius`) and the colour of its `edge`.
   */
  constructor(look) {
    this.#look = look;
  }

  #add(frame) {
    const { still, pointer = this.#pointer } = this.#frames.at(-1) ?? {};
    this.#frames.push({ still, pointer, ms: STEP, ...frame });
  }

  /**
   * Changes to a still, over `fade` pictures in between, and shows it for `ms`: the PNGs `inside` the window and
   * `above` it, each as `[png, x, y]`.
   */
  show({ inside, above = [] }, ms, fade = 0) {
    const base64 = (layer) => layer.map(([png, x, y]) => [png.toString('base64'), x, y]);
    const still = this.#stills.push({ inside: base64(inside), above: base64(above) }) - 1;
    for (let i = 1; i <= fade; i++) this.#add({ over: { still, share: i / (fade + 1) } });
    this.#add({ still, ms });
  }

  /** Moves the mouse to `x`, `y`, starting and ending slowly. */
  glide(x, y, ms) {
    const from = this.#pointer ?? { x: x + 260, y: this.#look.height + 30 };
    const steps = Math.round(ms / STEP);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const way = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
      this.#add({ pointer: { x: from.x + (x - from.x) * way, y: from.y + (y - from.y) * way } });
    }
    this.#pointer = { x, y };
  }

  /** The mouse button, where the pointer is. */
  click() {
    for (const press of [0.2, 0.45, 0.75]) this.#add({ pointer: { ...this.#pointer, press } });
    this.#add({ pointer: this.#pointer });
  }

  /** A finger on `x`, `y`. */
  tap(x, y) {
    for (const touch of [0.35, 0.7, 1, 1]) this.#add({ pointer: { x, y, touch } });
    for (const press of [0.3, 0.65]) this.#add({ pointer: { x, y, touch: 1 - press, press } });
    this.#add({ pointer: null });
  }

  get seconds() {
    return this.#frames.reduce((sum, { ms }) => sum + ms, 0) / 1000;
  }

  /** The film as an animated WebP that plays `loops` times, encoded in `page`, an empty one of the browser. */
  async encode(page, { quality, loops }) {
    const { width, height, scale } = this.#look;
    const film = { ...this.#look, stills: this.#stills, frames: this.#frames, quality };
    const frames = (await page.evaluate(encode, film)).map((frame) => ({
      ...frame,
      data: Buffer.from(frame.data, 'base64'),
    }));
    return animation(frames, { width: width * scale, height: height * scale, loops });
  }
}
