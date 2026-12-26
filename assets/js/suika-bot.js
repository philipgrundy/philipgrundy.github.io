// The bot, in charge of its threads. For one move they look at the board and agree on 12 to 48 first drops worth trying.
// Each first drop is a job: simulate it, then the best drops of the next fruit after it, and let the network judge how
// everything looks once still. In a full box the ten best plans go one drop further, for every fruit that may come.
// The same comparisons as in learn/agent.py (decide_guided), so it plays the same drops, however many threads there are.

const GAMMA = 0.997;    // what a point counts one drop later
const SURVIVE = 0.01;   // points for a drop that does not end the game; a pair of watermelons is 1
const PLANS = 10;       // plans that go one drop further in a full box
const KEEP = 2;         // second drops of the chosen plan that the next move tries again
const SURE = 12;        // there are always at least this many first drops

/** A thread behind messages. `post` sends one to it; `hear` is called with every answer. */
export class Thread {
  constructor(worker) {
    this.worker = worker;
    this.open = new Map();
    this.count = 0;
    worker.onmessage = ({ data }) => {
      this.open.get(data.id)?.(data.out);
      this.open.delete(data.id);
    };
  }

  tell(message, transfer) { this.worker.postMessage(message, transfer); }

  ask(message) {
    const id = this.count++;
    return new Promise(done => { this.open.set(id, done); this.tell({ ...message, id }); });
  }
}

export class Bot {
  constructor(threads) {
    this.threads = threads;
    this.plan = [];
    this.turn = 0; // goes up whenever what it is thinking about no longer matters
  }

  tell(message) { for (const t of this.threads) t.tell(message); }

  /** Start a game: its seed, the drops played so far as [wait, x], and a seed for new fruit from there on. */
  begin(seed, moves, fresh) { this.stop(); this.tell({ do: "begin", seed, moves, fresh }); }

  /** Forget the thought it is in and the plan it had. */
  stop() { this.turn++; this.plan = []; }

  /** A drop, `wait` ticks after it was allowed. Its own drops keep the plan alive. */
  play(wait, x, own = false) {
    if (!own) this.stop();
    this.tell({ do: "play", wait, x });
  }

  /** Take back all but the first so many drops. */
  rewind(drops) { this.stop(); this.tell({ do: "rewind", drops }); }

  /** Its network's opinion of the board, about 0 (lost) to 4.8. */
  async rate() { return (await this.threads[0].ask({ do: "rate" }))[0]; }

  /**
   * Decide the next drop. from: think about the board as it will be this many ticks after a drop is allowed.
   * Returns null if it was told to stop meanwhile, { over: true } if the game is lost, else
   *   from       as given
   *   wait, x    when (ticks after a drop is allowed) and where
   *   worth      how good it thinks things are going
   *   options    every first drop it worked out, best first: wait (-1: once still; else ticks after `from`), x, worth,
   *              next (the drop it has in mind after that), chosen
   *   tries      drops simulated, and ms, how long that took
   */
  async think(from = 0) {
    const turn = ++this.turn, stopped = () => turn !== this.turn, t0 = performance.now();
    if (from) this.tell({ do: "later", ticks: from });
    const plan = this.plan.flatMap(p => [p.wait, p.x, ...(p.thirds ?? [-1, -1, -1, -1, -1])]);
    this.plan = [];
    let looked = null;
    const looks = this.threads.map(t => t.ask({ do: "look", plan }));
    looks[0].then(out => { looked = out; });
    // The first jobs go out together with the look, so that no thread has to wait for the answer to it.
    const count = () => (looked ? (looked.length - 4) / 2 : SURE);
    const firsts = await this.share(count, i => ({ do: "first", i }), stopped, looks[0]);
    if (stopped()) return null;
    if (looked[0]) return { over: true };
    const [, still, full, long] = looked;

    let tries = firsts.length;
    const picks = firsts.map((out, i) => {
      const [first, ...seconds] = fives(out);
      const now = (first.over ? 0 : SURVIVE) + first.clears;
      for (const s of seconds) s.worth = s.clears + GAMMA * ((s.over ? 0 : SURVIVE) + GAMMA * s.value);
      tries += seconds.length;
      const best = seconds.reduce((a, b) => (a && a.worth >= b.worth ? a : b), null);
      return { i, ...first, seconds, best, glance: now + GAMMA * first.value, worth: first.over ? now : SURVIVE + best.worth };
    }).sort((a, b) => b.glance - a.glance);

    let race = picks;
    if (long) {
      const deep = picks.filter(p => !p.over).sort((a, b) => b.best.worth - a.best.worth).slice(0, PLANS);
      const open = deep.filter(p => !p.best.over);
      const thirds = await this.share(() => open.length, n => {
        const { i, best: { wait, x } } = open[n];
        return { do: "third", i, wait, x, gamma: GAMMA, survive: SURVIVE };
      }, stopped);
      if (stopped()) return null;
      open.forEach((p, n) => {
        p.best.thirds = [0, 2, 4, 6, 8].map(k => thirds[n][k]);
        p.best.mean = [1, 3, 5, 7, 9].reduce((sum, k) => sum + thirds[n][k], 0) / 5;
        p.worth = SURVIVE + GAMMA * SURVIVE + p.best.mean;
        tries += 10;
      });
      race = picks.filter(p => p.over || deep.includes(p));
    }
    const chosen = race.reduce((a, b) => (b.worth > a.worth ? b : a));
    this.plan = [...chosen.seconds].sort((a, b) => !!b.thirds - !!a.thirds || b.worth - a.worth).slice(0, KEEP);
    // For whoever wants to look: the options, best first. Those that did not go the last drop further were behind after
    // two drops; put them on the scale of the ones that did, but not before them. Lost is lost.
    const raced = new Set(race), through = race.filter(p => p.best?.thirds);
    const shift = through.reduce((sum, p) => sum + p.worth - SURVIVE - p.best.worth, 0) / (through.length || 1);
    const last = Math.min(...through.map(p => p.worth));
    const options = picks
      .map(p => ({ wait: p.wait, x: p.x, worth: raced.has(p) ? p.worth : Math.min(p.worth + shift, last), next: p.best && { wait: p.best.wait, x: p.best.x }, chosen: p === chosen }))
      .sort((a, b) => b.chosen - a.chosen || b.worth - a.worth);
    return {
      from, wait: from + (chosen.wait < 0 ? still : chosen.wait), x: chosen.x, worth: chosen.worth,
      options, tries, full, long: !!long, ms: performance.now() - t0,
    };
  }

  /** Have the threads work off jobs 0 to count(): two at a time each, so that the next one is there when one is done. */
  async share(count, job, stopped, known) {
    const out = [];
    let next = 0;
    const hand = async t => {
      while (!stopped()) {
        if (next >= count()) {
          if (!known) return;
          await known;
          known = null;
          continue;
        }
        const i = next++;
        out[i] = await t.ask(job(i));
      }
    };
    await Promise.all(this.threads.flatMap(t => [hand(t), hand(t)]));
    return out;
  }
}

function fives(out) {
  const list = [];
  for (let k = 0; k < out.length; k += 5) list.push({ wait: out[k], x: out[k + 1], over: !!out[k + 2], clears: out[k + 3], value: out[k + 4] });
  return list;
}
