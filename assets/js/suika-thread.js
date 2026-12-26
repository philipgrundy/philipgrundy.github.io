// One of the threads that the bot thinks with. Each has its own copy of the engine and the networks and plays the same game
// along, so all that has to travel between threads is which drops to work out and what came of them.

export class Mind {
  /** module: the compiled engine and bot. networks: their trained numbers. */
  constructor(module, networks, knots = 11) {
    this.wasm = new WebAssembly.Instance(module, {}).exports;
    this.write(new Uint8Array(networks));
    this.wasm.bot_load(knots);
  }

  write(bytes) {
    const at = this.wasm.room(bytes.length); // first: it can move the memory
    new Uint8Array(this.wasm.memory.buffer, at, bytes.length).set(bytes);
  }

  read(n) {
    return Array.from(new Float64Array(this.wasm.memory.buffer, this.wasm.out(), n));
  }

  /** Do what a message asks. The answer, if there is one, is a list of numbers. */
  hear(m) {
    const w = this.wasm;
    switch (m.do) {
      case "begin":
        w.bot_begin(...m.seed);
        for (const [wait, x] of m.moves ?? []) w.bot_play(wait, x);
        if (m.fresh) w.bot_reseed(...m.fresh);
        return;
      case "play": return void w.bot_play(m.wait, m.x);
      case "later": return void w.bot_later(m.ticks);
      case "rewind": return void w.bot_rewind(m.drops);
      case "look":
        this.write(new Uint8Array(new Float64Array(m.plan).buffer));
        return this.read(w.bot_look(m.plan.length / 7));
      case "first": return this.read(w.bot_first(m.i));
      case "third": return this.read(w.bot_third(m.i, m.wait, m.x, m.gamma, m.survive));
      case "rate": return [w.bot_rate()];
      case "hash": return [Number(BigInt.asUintN(53, w.bot_hash()))]; // to check that everyone plays the same game
    }
  }
}

// As a worker: the first message brings the engine and the networks, every other one a job.
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  let mind = null;
  self.onmessage = ({ data }) => {
    if (data.do === "load") mind = new Mind(data.module, data.networks);
    const out = data.do === "load" ? [] : mind.hear(data);
    if (data.id !== undefined) self.postMessage({ id: data.id, out });
  };
}
