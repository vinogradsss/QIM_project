// QIM v6, движок — пул потоков для calc.calculate: S сценариев режутся на n срезов, каждый срез — свой Worker (worker.js).
// Задание уходит во все потоки, ответы склеиваются по порядку срезов → те же массивы W, что у localPool (тест pool.test.js).
// Трасса одного сценария (план) считается в основном потоке: это один сценарий, доли миллисекунды.
import { makeWorld, traceOne } from "./calc.js";
import { PATHS } from "./scenarios.js";

export function defaultThreads() {
  const hc = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
  return Math.max(1, Math.min(8, hc));                     // все ядра (hardwareConcurrency), не больше 8: замер 09.12 — 16 потоков на 8 физ. ядрах медленнее
}

export function workerPool(raw, input, { S = PATHS, n = defaultThreads(), url = new URL("./worker.js", import.meta.url) } = {}) {
  const shared = { sets: new Map(), bases: new Map() };
  let world = makeWorld(raw, input, { S, shared });          // основной поток: конфигурации, подписи кандидатов, трасса
  const size = Math.ceil(S / n), slices = [];
  for (let s0 = 0; s0 < S; s0 += size) slices.push([s0, Math.min(S, s0 + size)]);
  const pending = new Map();
  let seq = 0, failed = null;
  let readyN = 0, readyRes;
  const ready = new Promise((r) => { readyRes = r; });
  // медиана TONIA (ожидаемый путь КФГД) — по всем S, 0,2–0,4 с: её считает поток 0, основной поток только ждёт (2.9, пауза)
  let medRes = null;
  const askMed = (wd) => {
    if (shared.meds && shared.meds.has(wd.medKey)) return { med: false, p: Promise.resolve() };
    return { med: true, p: new Promise((r) => { medRes = r; }) };
  };
  let mq = askMed(world);
  const workers = slices.map(([s0, s1], k) => {
    const w = new Worker(url, { type: "module" });
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") { if (++readyN === slices.length) readyRes(); return; }
      if (m.type === "med") { (shared.meds ||= new Map()).set(m.key, m.med); if (medRes) { medRes(); medRes = null; } return; }
      const p = pending.get(`${m.id}:${k}`);
      if (!p) { if (m.type === "error") failed = m.message; return; }
      pending.delete(`${m.id}:${k}`);
      if (m.type === "error") p.rej(new Error(m.message)); else p.res(m.out);
    };
    w.onerror = (e) => { failed = e.message || "ошибка потока"; for (const [, p] of pending) p.rej(new Error(failed)); pending.clear(); };
    w.postMessage({ type: "init", raw, input, S, s0, s1, med: k === 0 && mq.med });
    return w;
  });
  const concat = (parts, key) => {
    if (!parts[0][key]) return null;
    const out = new Float64Array(S);
    let o = 0;
    for (const p of parts) { out.set(p[key], o); o += p[key].length; }
    return out;
  };
  // задание на части сценариев (idx — номера по всем S): каждому потоку — номера его среза; ответ W — в порядке idx
  async function runIdx(job) {
    const id = ++seq, parts = slices.map(() => []);
    job.idx.forEach((s, k) => parts[Math.min(slices.length - 1, Math.floor(s / size))].push(k));
    const W = new Float64Array(job.idx.length);
    await Promise.all(workers.map((w, k) => {
      if (!parts[k].length) return null;
      return new Promise((res, rej) => {
        pending.set(`${id}:${k}`, { res: (out) => { parts[k].forEach((pos, i) => { W[pos] = out.W[i]; }); res(); }, rej });
        w.postMessage({ type: "run", id, job: { ...job, idx: Int32Array.from(parts[k], (pos) => job.idx[pos]) } });
      });
    }));
    return { W };
  }
  const api = {
    world, S, threads: workers.length, ready, medReady: mq.p,
    /** Новый ввод в тех же потоках (сессия): справочники не пересылаются, сценарии того же срока не строятся заново. */
    reinit(input2) {
      world = makeWorld(raw, input2, { S, shared }); api.world = world;
      mq = askMed(world); api.medReady = mq.p;
      workers.forEach((w, k) => w.postMessage({ type: "init", input: input2, S, s0: slices[k][0], s1: slices[k][1], med: k === 0 && mq.med }));
      return api;
    },
    async run(job) {
      if (failed) throw new Error(failed);
      if (job.idx) return runIdx(job);
      const id = ++seq;
      const parts = await Promise.all(workers.map((w, k) => new Promise((res, rej) => {
        pending.set(`${id}:${k}`, { res, rej });
        w.postMessage({ type: "run", id, job });
      })));
      api.busy = (api.busy || 0) + parts.reduce((a, x) => a + (x.ms || 0), 0);
      return { W: concat(parts, "W"), W2: concat(parts, "W2"), fees: concat(parts, "fees"), mdd: concat(parts, "mdd"), today: concat(parts, "today") };
    },
    async trace(cand, c, s) { return traceOne(world, cand, c, s); },
    close() { for (const w of workers) w.terminate(); },
  };
  return api;
}
