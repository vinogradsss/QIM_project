// QIM v6, движок — поток расчёта (Web Worker, type: "module"). Держит «мир» ввода на своём срезе сценариев [s0, s1)
// и по заданию оркестратора (pool.js) прогоняет кандидата при взносе c. Страница при этом не замирает.
import { makeWorld, runBatch } from "./calc.js";

let world = null;
self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      world = makeWorld(m.raw, m.input, { S: m.S, s0: m.s0, s1: m.s1 });
      self.postMessage({ type: "ready" });
    } else if (m.type === "run") {
      const out = runBatch(world, m.job);
      const transfer = [out.W, out.fees, out.mdd, out.today].filter(Boolean).map((a) => a.buffer);
      self.postMessage({ type: "done", id: m.id, out }, transfer);
    }
  } catch (err) {
    self.postMessage({ type: "error", id: m.id ?? null, message: String((err && err.message) || err) });
  }
};
