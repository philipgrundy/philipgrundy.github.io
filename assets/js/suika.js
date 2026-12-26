// The Suika page. The game on the screen runs here, tick by tick, in the engine that the bot trained in (Rust as
// WebAssembly). The bot thinks in threads of its own and stays a few drops ahead. Every thread plays the same game along,
// so to follow it, all this page needs to know is when and where each fruit drops.

const v = new URL(import.meta.url).search; // "?v=1": raise it in the page and every file below is fetched afresh
const { Bot, Thread } = await import(`./suika-bot.js${v}`);
const { BoardView, HOLD, LEFT, RIGHT, loadFruit, reach, drawFruit, drawWalls, prepare, ring } = await import(`./suika-view.js${v}`);

const COOLDOWN = 36;      // ticks (1/60 s) after a drop until the next one is allowed
const AHEAD = 4;          // drops that the bot thinks ahead of the screen
const HANDOVER = 24;      // ticks it gets to think when it takes over from someone
const LATEST = 120;       // the most ticks that a slow device may let pass while the bot thinks
const TOSSED = 5;
const CLOSE = .01;        // a spot this much worse than the best one still gets a third of its height
const WATERMELON = 10;

const $ = id => document.getElementById(id);
const anySeed = () => [...crypto.getRandomValues(new Uint32Array(2))];

/** The engine, for the game on the screen. */
class Engine {
  constructor(wasm) { this.wasm = wasm; }

  read(n) { return new Float64Array(this.wasm.memory.buffer, this.wasm.out(), n); }

  show() {
    const s = this.read(this.wasm.game_show()), fruit = [];
    for (let i = 8; i < s.length; i += 6) fruit.push({ kind: s[i], x: s[i + 1], y: s[i + 2], r: s[i + 3], angle: s[i + 4], id: s[i + 5] });
    return { over: !!s[0], settled: !!s[1], current: s[2], next: s[3], drops: s[4], pairs: s[7], fruit };
  }

  /** How the box would look after this drop and the one planned after it. mark: 1 and 2 for what became of them. */
  future({ wait, x, next }) {
    const s = this.read(this.wasm.game_future(wait, x, next?.wait ?? -1, next?.x ?? -1)), fruit = [];
    for (let i = 2; i < s.length; i += 6) fruit.push({ kind: s[i], x: s[i + 1], y: s[i + 2], r: s[i + 3], angle: s[i + 4], mark: s[i + 5] });
    return { over: !!s[0], pairs: s[1], fruit };
  }
}

/** The game on the screen: who plays, how fast, and what there is to draw. `on` is told what happens. */
class Show {
  constructor(engine, on) {
    this.engine = engine;
    this.on = on;
    this.bot = null;
    this.speed = 2;
    this.paused = false;
    this.player = "bot"; // or "you", or "toss" while random fruit rains down
    this.aim = (LEFT + RIGHT) / 2;
  }

  /** A new game, from an empty box. */
  begin() {
    this.seed = anySeed();
    this.engine.wasm.game_new(...this.seed);
    this.queue = [];     // decided, not yet on the screen
    this.since = 0;      // ticks since a drop is allowed; below 0: not yet
    this.from = 0;       // the bot thinks about the board as it is then ...
    this.hold = 0;       // ... and until it has decided, time stops there
    this.lost = false;   // the bot knows that the game will be over
    this.want = null;    // where the visitor's fruit goes as soon as it may
    this.bars = []; this.plan = []; this.shown = null; this.waiting = false;
    this.hint = (this.hint ?? 0) + 1; // whatever is still being worked out for the visitor is about another game
    this.player = "bot";
    this.now = this.before = this.engine.show();
    this.hand = this.aim = (LEFT + RIGHT) / 2;
    this.fallen = 0;     // id of the fruit dropped last
    this.on.board(this.now, true);
    if (this.bot) this.wake();
  }

  /** The bot is ready. */
  join(bot) { this.bot = bot; this.wake(); }

  wake() { this.bot.begin(this.seed); this.think(); }

  /** Keep a few drops ahead. Only one of these runs at a time. */
  async think() {
    if (this.thinking || !this.bot) return;
    this.thinking = true;
    while (this.player === "bot" && !this.lost && this.queue.length < AHEAD && !this.asleep) {
      this.from ||= this.late();
      if (!this.queue.length) this.hold = Math.max(this.hold, this.from);
      const move = await this.bot.think(this.from);
      if (!move) continue; // told to stop: look again at who plays
      if (move.over) { this.lost = true; break; }
      this.from = 0;
      this.ms = move.ms;
      this.bot.play(move.wait, move.x, true);
      this.queue.push(move);
      if (this.queue.length > 1) continue;
      this.consider(move);
      if (this.since === move.from) this.foresee(move);
    }
    this.thinking = false;
  }

  /**
   * On most devices the bot is well ahead of the screen: 0. Where thinking takes longer than playing, the screen would
   * stop at every drop. Then the bot thinks about the board as it will be by the time it is done, this many ticks later.
   */
  late() {
    if (this.speed > 4) return 0; // fast forward: better that the screen waits than that the bot plays worse
    const left = this.queue.reduce((sum, move) => sum + move.wait + COOLDOWN, -this.since);
    const more = Math.ceil((this.ms ?? 0) * .06 * this.speed * 1.1 - left);
    return more > 3 ? Math.min(more, LATEST) : 0;
  }

  /** What the bot thinks about the fruit in hand: goes up on the board as soon as it is that fruit's turn. */
  consider(move) {
    const best = move.options[0], spots = new Map();
    for (const o of move.options) spots.set(o.x, Math.max(spots.get(o.x) ?? -9, o.worth));
    this.bars = [...spots].map(([x, worth]) => ({ x, height: Math.exp((Math.min(worth, best.worth) - best.worth) / CLOSE), best: x === best.x }));
    this.on.thought(move);
  }

  /** The board is the one that this move was decided on: see where its fruit will end up. */
  foresee(move) {
    this.shown = move;
    this.plan = this.engine.future(move.options[0]).fruit.filter(f => f.mark).sort((a, b) => a.mark - b.mark);
    this.on.moment(move, this.engine);
  }

  /** The visitor plays from the board on the screen. */
  takeOver() {
    this.bot.rewind(this.now.drops);
    this.queue = []; this.lost = false; this.bars = []; this.plan = []; this.from = 0;
    this.player = "you";
    this.aim = this.hand;
    this.yours = this.now; // what it was like before
    this.rate();
  }

  /** Back to the bot. It gets a moment to think while the fruit goes on moving. */
  handBack() {
    this.want = null; this.hint++;
    this.bot.stop();
    this.from = this.since > 0 ? this.since + HANDOVER : 0;
    this.hold = this.from;
    this.player = "bot";
    this.bars = []; this.plan = [];
    this.think();
  }

  toss() {
    if (this.player === "bot") this.bot.rewind(this.now.drops);
    this.queue = []; this.lost = false; this.bars = []; this.plan = []; this.from = 0;
    this.player = "toss";
    this.left = TOSSED;
  }

  /** After each of the visitor's drops: what does the bot make of this, and where would it go? */
  async rate() {
    const turn = ++this.hint, current = () => turn === this.hint && this.player === "you" && !this.now.over;
    if (!this.bot) return;
    const worth = await this.bot.rate();
    if (current()) this.on.worth(worth);
    if (!this.on.hints() || !current()) return;
    const move = await this.bot.think();
    if (!move || move.over || !current()) return;
    this.consider(move);
  }

  drop(x) {
    this.engine.wasm.game_drop(x);
    this.since = -COOLDOWN;
    this.hold = this.queue.length ? 0 : this.from; // the bot is on the next one already
    this.hand = x;
    this.now = this.engine.show();
    this.fallen = this.now.fruit.at(-1).id;
    this.before = this.now;
    this.on.board(this.now);
  }

  /** One tick, or a drop. False if time stands still: the game is over, or the bot is still thinking. */
  step() {
    if (this.now.over || !this.bot) return false;
    this.waiting = false;
    if (this.player === "bot") {
      const move = this.queue[0];
      if (move) {
        if (this.since === move.from && this.shown !== move) this.foresee(move);
        if (this.since >= move.wait) {
          this.queue.shift();
          this.drop(move.x);
          if (this.queue[0]) this.consider(this.queue[0]);
          this.think();
          return true;
        }
      } else if (this.since >= this.hold && !this.lost) {
        this.waiting = true;
        return false;
      }
    } else if (this.player === "toss") {
      if (this.since >= 0) {
        const x = reach(this.now.current, LEFT + Math.random() * (RIGHT - LEFT));
        this.bot.play(this.since, x);
        this.drop(x);
        if (--this.left === 0) { this.player = "bot"; this.from = this.hold = 0; this.think(); this.on.player(); }
        return true;
      }
    } else if (this.want !== null && this.since >= 0) {
      const x = reach(this.now.current, this.want);
      this.want = null;
      this.bot.play(this.since, x);
      this.bars = [];
      this.drop(x);
      this.rate();
      return true;
    } else if (this.now.settled && this.since > 30) { // nothing moves: let the clock rest too
      this.before = this.now;
      return true;
    }
    this.engine.wasm.game_tick();
    this.since++;
    this.before = this.now;
    this.now = this.engine.show();
    this.on.board(this.now);
    return true;
  }

  /** What to draw `part` (0-1) of the way from the last tick to the next, `ms` after the last picture. */
  scene(part, ms) {
    const from = new Map(this.before.fruit.map(f => [f.id, f])), mix = (a, b) => a + (b - a) * part;
    const fruit = this.now.fruit.map(f => {
      const b = from.get(f.id);
      return b ? { ...f, x: mix(b.x, f.x), y: mix(b.y, f.y), angle: mix(b.angle, f.angle) } : f;
    });
    const { current: kind, next } = this.now;
    const goal = this.player === "you" ? this.aim : this.queue[0]?.x ?? this.hand;
    this.hand += (goal - this.hand) * (1 - Math.exp(-ms * (this.player === "you" ? 1.5 : this.speed) / 70));
    const hand = this.now.over ? null : { kind, next, x: reach(kind, this.hand), ready: this.since >= 0 };
    return { fruit, hand, bars: this.bars, plan: this.plan };
  }
}

/** One decision opened up: some of the drops it weighed, best to worst, each with the box as it would be two drops on. */
class Futures {
  static VIEW = { x: 46, y: 12, w: 562, h: 705 };
  static ROW = 6;

  constructor(list, colours) {
    this.list = list;
    this.colours = colours;
    this.items = [];
    this.wanted = false; // the visitor would like to see the next one
    this.art = null;
  }

  /** The drops of this move, while the engine's board is the one that it was decided on. */
  take(move, engine) {
    this.wanted = false;
    const boxes = move.options.map((o, i) => ({ rank: i + 1, worth: o.worth, ...engine.future(o) }));
    // Many drops come to the same thing in the end; show each box once. If that leaves too few, look more closely.
    let different;
    for (const px of [20, 6, 1]) {
      different = [];
      for (const box of boxes) if (!different.some(d => alike(d.fruit, box.fruit, px))) different.push(box);
      if (different.length >= Futures.ROW) break;
    }
    this.show(different);
  }

  /** One row of these boxes, or two: { rank, worth, over, fruit }, best first. */
  show(boxes) {
    const rows = boxes.length >= 2 * Futures.ROW && !matchMedia("(max-width:800px)").matches ? 2 : 1;
    const n = Math.min(rows * Futures.ROW, boxes.length);
    this.items = Array.from({ length: n }, (_, i) => boxes[Math.round(i * (boxes.length - 1) / Math.max(n - 1, 1))]);
    const marks = boxes.filter(box => !box.over).map(box => box.worth), low = Math.min(...marks), span = Math.max(...marks) - low || 1;
    this.list.replaceChildren(...this.items.map(({ rank, worth, over }) => {
      const li = document.createElement("li"), canvas = document.createElement("canvas"), p = document.createElement("p"), mark = document.createElement("span");
      canvas.setAttribute("aria-hidden", "true");
      p.append(rank === 1 ? "Its choice" : nth(rank), Object.assign(document.createElement("span"), { textContent: over ? "lost" : worth.toFixed(3) }));
      mark.className = "mark";
      mark.style.setProperty("--n", over ? 0 : Math.max(.03, (worth - low) / span));
      li.append(canvas, p, mark);
      return li;
    }));
    this.draw();
  }

  draw() {
    if (!this.art) return;
    this.items.forEach((item, i) => {
      const canvas = this.list.children[i].firstChild, ctx = prepare(canvas, Futures.VIEW), c = this.colours();
      drawWalls(ctx, c, 12);
      for (const f of item.fruit) drawFruit(ctx, this.art, f.kind, f.x, f.y, f.r, f.angle);
      for (const f of item.fruit) if (f.mark) ring(ctx, f.x, f.y, f.r, c.plan, 11);
    });
  }
}

/** The same fruit in the same places, give or take some pixels? */
function alike(a, b, px) {
  return a.length === b.length && a.every(f => b.some(g => g.kind === f.kind && Math.hypot(g.x - f.x, g.y - f.y) < px));
}

const nth = n => n + (n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");

/** Something did not come through the line: not the browser's fault. */
class Missing extends Error {}

async function get(url) {
  const response = await fetch(url).catch(error => { throw new Missing(`${url}: ${error.message}`); });
  if (!response.ok) throw new Missing(`${url}: ${response.status}`);
  return response;
}

async function download(url, progress) {
  const response = await get(url), all = Number(response.headers.get("content-length")), parts = [];
  if (!response.body || !all) return response.arrayBuffer();
  let got = 0;
  for (const reader = response.body.getReader(); ;) {
    const { done, value } = await reader.read().catch(error => { throw new Missing(`${url}: ${error.message}`); });
    if (done) break;
    parts.push(value);
    progress(Math.min(1, (got += value.length) / all));
  }
  return new Blob(parts).arrayBuffer();
}

function page() {
  const view = new BoardView($("board"));
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let art = null, show = null, pairs = 0, visible = true, last = 0, owed = 0, flash = 0;

  const note = (text, button) => {
    $("note").hidden = !text;
    $("note-text").textContent = text ?? "";
    $("again").hidden = !button;
  };
  const say = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

  const MOODS = [[3.6, "Looking good"], [3.2, "A bit messy"], [2.4, "In trouble"], [.01, "Nearly lost"], [-9, "Lost"]];
  function worth(w) {
    const mood = MOODS.findIndex(([from]) => w >= from);
    say("mood", MOODS[mood][1]);
    $("meter").style.setProperty("--n", Math.min(1, Math.max(w ? .04 : 0, (w - 1) / 3.7)));
    $("meter").dataset.mood = Math.min(mood, 3);
  }

  const on = {
    worth,
    hints: () => $("plan").checked,
    board(now, fresh) {
      if (fresh) pairs = now.pairs;
      view.watch(now.fruit, show?.fallen, performance.now(), fresh);
      say("pairs", now.pairs.toLocaleString("en-GB"));
      say("drops", now.drops.toLocaleString("en-GB"));
      if (now.pairs > pairs) {
        const left = new Set(now.fruit.map(f => f.id)), gone = show.before.fruit.filter(f => f.kind === WATERMELON && !left.has(f.id));
        const middle = key => gone.reduce((sum, f) => sum + f[key], 0) / (gone.length || 1);
        if (gone.length) view.burst(middle("x"), middle("y"), performance.now());
        flash = performance.now() + 1700;
        $("news").textContent = `Double watermelon! ${now.pairs} so far.`;
        pairs = now.pairs;
      }
      if (now.over) over(now);
    },
    thought(move) {
      say("tries", move.tries.toLocaleString("en-GB"));
      say("time", `${(move.ms / 1000).toFixed(2)} s`);
      worth(move.worth);
    },
    moment(move, engine) {
      if (!futures.wanted) return;
      futures.take(move, engine);
      say("futures-from", "Its next drop in the game above, opened up.");
      say("futures-count", `${move.options.length} drops`);
    },
    player() {
      const you = show.player === "you";
      $("take").textContent = you ? "Let the bot play" : "Take over";
      $("toss").disabled = $("take").disabled = show.player === "toss";
      $("toss").disabled ||= you;
      $("hint").textContent = $("hint").dataset[you ? "you" : "bot"];
      $("board").classList.toggle("yours", you);
      $("board").tabIndex = you ? 0 : -1;
      $("board").setAttribute("role", you ? "application" : "img");
      $("board").setAttribute("aria-label", you ? "Your game. Left and right arrows move the fruit, space drops it." : "The bot's game: fruit falling into a box and merging into bigger fruit.");
      if (!you) return;
      say("tries", "–"); say("time", "–");
    },
  };
  const futures = new Futures($("futures"), () => view.colours);

  function over(now) {
    const many = (n, what) => `${n.toLocaleString("en-GB")} ${what}${n === 1 ? "" : "s"}`;
    const { player } = show, since = player === "you" ? show.yours : { drops: 0, pairs: 0 };
    const drops = many(now.drops - since.drops, "drop"), doubles = now.pairs - since.pairs;
    const made = doubles ? ` and made ${many(doubles, "double watermelon")}` : "";
    const text = { you: `Game over. You lasted ${drops}${made}.`, bot: `The bot lost this one. It lasted ${drops}${made}.`,
      toss: "Game over. That was one random fruit too many." }[player];
    note(text, true);
    worth(0);
    $("news").textContent = text;
  }

  const awake = () => show?.bot && !show.paused && visible && !document.hidden;
  function frame(time) {
    const ms = Math.min(time - (last || time), 100);
    last = time;
    if (awake()) {
      show.asleep = false;
      owed += ms * .06 * (show.player === "you" ? 1 : show.speed);
      while (owed >= 1) { owed--; if (!show.step()) { owed = 0; break; } }
      show.think();
    } else if (show) show.asleep = !visible || document.hidden;
    if (show && visible) {
      const scene = show.scene(show.waiting || !awake() ? 1 : owed, awake() ? ms : 0);
      const plans = $("plan").checked;
      view.draw(art, plans ? scene : { ...scene, bars: [], plan: [] }, performance.now());
      $("flash").classList.toggle("on", performance.now() < flash);
    }
    requestAnimationFrame(frame);
  }

  function pause(yes) {
    show.paused = yes;
    $("pause").textContent = yes ? "Play" : "Pause";
  }

  function controls() {
    const begin = () => { note(null); show.begin(); on.player(); pause(false); };
    $("take").onclick = () => {
      if (show.now.over) return;
      show.player === "you" ? show.handBack() : show.takeOver();
      on.player();
      pause(false);
      if (show.player === "you") $("board").focus({ preventScroll: true });
    };
    $("toss").onclick = () => { if (!show.now.over) { show.toss(); on.player(); pause(false); } };
    $("pause").onclick = () => pause(!show.paused);
    $("new").onclick = $("again").onclick = begin;
    $("fresh").onclick = async () => {
      if (show.now.over) begin();
      if (show.player === "you") $("take").click();
      futures.wanted = true;
      $("fresh").disabled = true;
      // The game rests while the box is out of sight, as it mostly is from down here: go on to the next drop by hand.
      while (futures.wanted && !show.now.over) {
        show.asleep = false;
        show.think();
        if (awake() || !show.step()) await new Promise(done => setTimeout(done, 10));
      }
      $("fresh").disabled = false;
    };
    for (const radio of document.querySelectorAll("[name=speed]")) radio.onchange = () => { show.speed = Number(radio.value); };
    show.speed = Number(document.querySelector("[name=speed]:checked").value);
    $("plan").onchange = () => { if (show.player === "you") show.rate(); };

    // The visitor's hand: point and let go, or arrow keys and space.
    const board = $("board"), yours = () => show.player === "you" && !show.now.over;
    const aim = e => { show.aim = reach(show.now.current, view.at(e.clientX)); };
    board.onpointerdown = board.onpointermove = e => { if (yours()) aim(e); };
    board.onpointerup = e => { if (yours() && e.button === 0) { aim(e); show.want = show.aim; } };
    board.onkeydown = e => {
      if (!yours()) return;
      const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (way) show.aim = reach(show.now.current, show.aim + way * (e.shiftKey ? 60 : 15));
      else if (e.key === " " || e.key === "Enter") show.want = show.aim;
      else return;
      e.preventDefault();
    };
  }

  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe($("board"));
  document.addEventListener("themechange", () => { view.colour(); futures.draw(); });
  let resized = 0;
  addEventListener("resize", () => { clearTimeout(resized); resized = setTimeout(() => futures.draw(), 150); });
  requestAnimationFrame(frame);

  return (async () => {
    const data = new URL("../suika/", import.meta.url), file = name => new URL(name + v, data);
    const size = Math.min(devicePixelRatio || 1, 2) * 470 / BoardView.VIEW.w;
    const networks = download(file("networks.bin"), part => { if (show) note(`Loading the bot: ${Math.round(100 * part)}%`); });
    networks.catch(() => {}); // told below
    const [module, example, big, small] = await Promise.all([
      get(file("brain.wasm")).then(r => r.arrayBuffer()).then(WebAssembly.compile), get(file("example.json")).then(r => r.json()), loadFruit(file("fruit.svg"), size), loadFruit(file("fruit.svg"), .5),
    ]);
    art = big; futures.art = small;
    show = new Show(new Engine((await WebAssembly.instantiate(module, {})).exports), on);
    controls();
    show.begin();
    futures.show(example.map(box => ({ ...box, fruit: box.fruit.map(([kind, x, y, r, angle, mark]) => ({ kind, x, y, r, angle, mark })) })));
    const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    const bytes = await networks;
    const threads = Array.from({ length: count }, () => {
      const worker = new Worker(new URL(`./suika-thread.js${v}`, import.meta.url), { type: "module" });
      worker.onerror = trouble;
      const thread = new Thread(worker);
      thread.tell({ do: "load", module, networks: bytes });
      return thread;
    });
    note(null);
    for (const b of document.querySelectorAll("main button")) b.disabled = false;
    if (still) pause(true);
    show.join(new Bot(threads));
    on.player();
    window.suika = { show, view, futures }; // for a look inside from the console
  })().catch(trouble);

  function trouble(error) {
    console.error(error);
    note(error instanceof Missing ? "The bot didn't load. Refreshing the page usually helps."
      : "Sorry, the bot can't run in this browser. A current version of Chrome, Edge, Firefox or Safari should do it.");
  }
}

page();
