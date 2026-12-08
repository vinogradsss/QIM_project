// QIM v6, движок — пул потоков для calc.calculate: S сценариев режутся на n срезов, каждый срез — свой Worker (worker.js).
// Задание уходит во все потоки, ответы склеиваются по порядку срезов → те же массивы W, что у localPool (тест pool.test.js).
// Трасса одного сценария (план) считается в основном потоке: это один сценарий, доли миллисекунды.
import { makeWorld, traceOne } from "./calc.js";
import { PATHS } from "./scenarios.js";

export function defaultThreads() {
  const hc = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
  return Math.max(1, Math.min(8, hc - 1));
}

export function workerPool(raw, input, { S = PATHS, n = defaultThreads(), url = new URL("./worker.js", import.meta.url) } = {}) {
  const world = makeWorld(raw, input, { S });              // основной поток: конфигурации, подписи кандидатов, трасса
  const size = Math.ceil(S / n), slices = [];
  for (let s0 = 0; s0 < S; s0 += size) slices.push([s0, Math.min(S, s0 + size)]);
  const pending = new Map();
  let seq = 0, failed = null;
  const workers = slices.map(([s0, s1], k) => {
    const w = new Worker(url, { type: "module" });
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") return;
      const p = pending.get(`${m.id}:${k}`);
      if (!p) { if (m.type === "error") failed = m.message; return; }
      pending.delete(`${m.id}:${k}`);
      if (m.type === "error") p.rej(new Error(m.message)); else p.res(m.out);
    };
    w.onerror = (e) => { failed = e.message || "ошибка потока"; for (const [, p] of pending) p.rej(new Error(failed)); pending.clear(); };
    w.postMessage({ type: "init", raw, input, S, s0, s1 });
    return w;
  });
  const concat = (parts, key) => {
    if (!parts[0][key]) return null;
    const out = new Float64Array(S);
    let o = 0;
    for (const p of parts) { out.set(p[key], o); o += p[key].length; }
    return out;
  };
  return {
    world, S, threads: workers.length,
    async run(job) {
      if (failed) throw new Error(failed);
      const id = ++seq;
      const parts = await Promise.all(workers.map((w, k) => new Promise((res, rej) => {
        pending.set(`${id}:${k}`, { res, rej });
        w.postMessage({ type: "run", id, job });
      })));
      return { W: concat(parts, "W"), fees: concat(parts, "fees"), mdd: concat(parts, "mdd"), today: concat(parts, "today") };
    },
    async trace(cand, c, s) { return traceOne(world, cand, c, s); },
    close() { for (const w of workers) w.terminate(); },
  };
}
