// Draws the Suika box on a canvas: the fruit, the one in hand, and what the bot has in mind. Units are the game's own
// (1 = 1 px of the original); the canvas can have any size.

export const LEFT = 55, RIGHT = 599, FLOOR = 708, HOLD = 80;
export const RADII = [18.375, 23.625, 33, 36, 45.75, 58.5, 68.25, 83.625, 94.125, 115.875, 135];
const LINE = 70, WALL_TOP = 24;
const NAMES = ["cherry", "strawberry", "grape", "dekopon", "persimmon", "apple", "pear", "peach", "pineapple", "melon", "watermelon"];
const POP = 170; // ms that a merged fruit takes to reach its size

/** Where a fruit of this kind can be dropped. */
export const reach = (kind, x) => Math.min(RIGHT - RADII[kind], Math.max(LEFT + RADII[kind], x));

/** The drawings from fruit.svg as pictures, `size` pixels for each unit of the game. */
export async function loadFruit(url, size) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const file = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
  const defs = new XMLSerializer().serializeToString(file.querySelector("defs"));
  const picture = async (id, r) => {
    const px = Math.ceil(2 * r * size);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${px}" height="${px}">${defs}${file.getElementById(id).innerHTML}</svg>`;
    const image = new Image();
    image.src = "data:image/svg+xml," + encodeURIComponent(svg);
    await image.decode();
    const canvas = document.createElement("canvas"); // a canvas is quicker to draw from than an SVG
    canvas.width = canvas.height = px;
    canvas.getContext("2d").drawImage(image, 0, 0, px, px);
    return canvas;
  };
  const [light, ...kinds] = await Promise.all([picture("light", 90), ...NAMES.map((name, k) => picture(name, RADII[k]))]);
  return { light, kinds };
}

/** One fruit, turned by its angle; the light always comes from the same side. */
export function drawFruit(ctx, art, kind, x, y, r, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.save();
  ctx.rotate(angle);
  ctx.drawImage(art.kinds[kind], -r, -r, 2 * r, 2 * r);
  ctx.restore();
  ctx.drawImage(art.light, -r, -r, 2 * r, 2 * r);
  ctx.restore();
}

/** Makes the canvas as sharp as the screen and returns its context, scaled to show `view` ({ x, y, w, h }). */
export function prepare(canvas, view) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientWidth * dpr * view.h / view.w);
  if (w && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext("2d"), s = canvas.width / view.w;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(s, 0, 0, s, -view.x * s, -view.y * s);
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

export function drawWalls(ctx, colours, width = 7) {
  const d = width / 2;
  ctx.strokeStyle = colours.line;
  ctx.lineWidth = width * .3;
  ctx.setLineDash([10, 9]);
  ctx.beginPath(); ctx.moveTo(LEFT + 2, LINE); ctx.lineTo(RIGHT - 2, LINE); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = colours.wall;
  ctx.lineWidth = width;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(LEFT - d, WALL_TOP); ctx.lineTo(LEFT - d, FLOOR + d); ctx.lineTo(RIGHT + d, FLOOR + d); ctx.lineTo(RIGHT + d, WALL_TOP);
  ctx.stroke();
}

export function ring(ctx, x, y, r, colour, width) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.beginPath(); ctx.arc(x, y, Math.max(r - width / 2, 1), 0, 2 * Math.PI); ctx.stroke();
}

export class BoardView {
  // Room above the box for the bars.
  static VIEW = { x: 43, y: -70, w: 568, h: 792 };

  constructor(canvas) {
    this.canvas = canvas;
    this.born = new Map(); // id -> when it appeared
    this.bursts = [];
    this.handX = null;
    this.colour();
  }

  /** Canvases cannot use CSS colours by name, so look them up (again, when the theme changes). */
  colour() {
    const css = getComputedStyle(this.canvas), get = name => css.getPropertyValue(name).trim();
    this.colours = { wall: get("--board-wall"), line: get("--board-line"), plan: get("--board-plan"), bar: get("--board-bar") };
  }

  /** Which x of the game is under this point of the screen? */
  at(clientX) {
    const box = this.canvas.getBoundingClientRect(), v = BoardView.VIEW;
    return v.x + (clientX - box.left) * v.w / box.width;
  }

  /** Everything that has come and gone since the last picture. */
  watch(fruit, dropped, now, calm) {
    const here = new Set(fruit.map(f => f.id));
    for (const f of fruit) if (!this.born.has(f.id)) this.born.set(f.id, f.id === dropped || calm ? -1e9 : now);
    for (const id of this.born.keys()) if (!here.has(id)) this.born.delete(id);
  }

  /** Two watermelons vanished here. */
  burst(x, y, now) { this.bursts.push({ x, y, now }); }

  /**
   * scene: fruit    [{ id, kind, x, y, r, angle }]
   *        hand     the fruit in hand: { kind, next, x, ready } or null
   *        bars     what the bot thinks of each spot: [{ x, height 0-1, best }]
   *        plan     where its next fruit should end up: [{ x, y, r }]
   */
  draw(art, { fruit = [], hand = null, bars = [], plan = [] }, now) {
    const ctx = prepare(this.canvas, BoardView.VIEW), c = this.colours;
    for (const b of bars) {
      ctx.fillStyle = b.best ? c.plan : c.bar;
      const h = 4 + 44 * b.height;
      ctx.beginPath(); ctx.roundRect(b.x - 5, -14 - h, 10, h, 3); ctx.fill();
    }
    if (hand) {
      ctx.strokeStyle = c.bar;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(hand.x, HOLD); ctx.lineTo(hand.x, FLOOR); ctx.stroke();
    }
    drawWalls(ctx, c);
    if (!art) return;
    for (const f of fruit) {
      const t = Math.min(1, (now - (this.born.get(f.id) ?? -1e9)) / POP);
      drawFruit(ctx, art, f.kind, f.x, f.y, f.r * (t < 1 ? .72 + .28 * t + .16 * Math.sin(Math.PI * t) : 1), f.angle);
    }
    plan.forEach((p, i) => {
      ctx.setLineDash(i ? [5, 7] : []);
      ring(ctx, p.x, p.y, p.r, c.plan, i ? 3 : 4);
    });
    ctx.setLineDash([]);
    if (hand) {
      ctx.globalAlpha = hand.ready ? 1 : .55;
      drawFruit(ctx, art, hand.kind, hand.x, HOLD, RADII[hand.kind]);
      ctx.globalAlpha = .9;
      drawFruit(ctx, art, hand.next, hand.x, 6, RADII[hand.next] * .5);
      ctx.globalAlpha = 1;
    }
    this.bursts = this.bursts.filter(b => now - b.now < 900);
    for (const b of this.bursts) {
      const t = (now - b.now) / 900, out = 1 - (1 - t) ** 3;
      ctx.globalAlpha = 1 - t;
      ring(ctx, b.x, b.y, 135 + 190 * out, c.plan, 10 * (1 - t) + 1);
      for (let i = 0; i < 18; i++) {
        const a = i * 2.4, far = (70 + 26 * (i % 5) + 230 * out) * (.75 + .05 * (i % 6));
        ctx.fillStyle = ["#ef4a66", "#43a24f", "#ffd9a0"][i % 3];
        ctx.beginPath(); ctx.arc(b.x + far * Math.cos(a), b.y + far * Math.sin(a) + 160 * t * t, 11 * (1 - t) + 2, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
}
