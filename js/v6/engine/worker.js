// QIM v6, движок — поток расчёта (Web Worker, type: "module"). Держит «мир» ввода на своём срезе сценариев [s0, s1)
// и по заданию оркестратора (pool.js) прогоняет кандидата при взносе c. Страница при этом не замирает.
import { makeWorld, runBatch } from "./calc.js";

let world = null, raw = null;
const shared = { sets: new Map(), bases: new Map() };       // сценарии и базы по сроку — на всю жизнь потока (сессию страницы)
self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      if (m.raw) raw = m.raw;                                 // справочники приходят один раз; повторный init — только ввод
      world = makeWorld(raw, m.input, { S: m.S, s0: m.s0, s1: m.s1, shared });
      if (m.med) self.postMessage({ type: "med", key: world.medKey, med: world.medTonia() });   // медиана TONIA для основного потока (2.9)
      self.postMessage({ type: "ready" });
    } else if (m.type === "run") {
      const t0 = performance.now();
      const out = runBatch(world, m.job);
      out.ms = performance.now() - t0;
      const transfer = [out.W, out.W2, out.fees, out.mdd, out.today].filter(Boolean).map((a) => a.buffer);
      self.postMessage({ type: "done", id: m.id, out }, transfer);
    }
  } catch (err) {
    self.postMessage({ type: "error", id: m.id ?? null, message: String((err && err.message) || err) });
  }
};
