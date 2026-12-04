// Исследования прежней версии проекта (v4): готовые JSON с таблицами, графиками и выводами. Только отображение.
import { safe } from './format.js';
import { LANG, LOCALE } from './lang.js';

const PAL = ['#4b9376', '#d9a441', '#6c8fd1', '#b391c5', '#b4cc73', '#8fb3a0'];
const W = 640, H = 250, L = 56, R = 14, TOP = 14, B = 46;
const num = v => typeof v === 'number' ? v.toLocaleString(LOCALE, { maximumFractionDigits: 3 }).replace('-', '−') : safe(v ?? '—');
function scale(min, max) { if (min === max) { min -= 1; max += 1; } return { min, max }; }
function axisY(min, max, y) {
  const out = []; for (let i = 0; i <= 4; i++) { const v = min + (max - min) * i / 4; out.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${num(+v.toPrecision(3))}</text>`); }
  return out.join('');
}
const col = (z, k) => z?.color ?? PAL[k % PAL.length];
const legend = (names, cols = []) => names.length > 1 ? `<p class="legend">${names.map((n, i) => `<span class="lg-item"><span class="lg" style="background:${cols[i] ?? PAL[i % PAL.length]}"></span>${safe(n)}</span>`).join(' ')}</p>` : '';
function lineOrBar(c) {
  const x = c.x ?? [], s = (c.series ?? []).filter(z => Array.isArray(z.values)); if (!x.length || !s.length) return '';
  const all = s.flatMap(z => z.values).filter(v => typeof v === 'number');
  const lo = Math.min(...all), hi = Math.max(...all), pd = c.zero === false ? (hi - lo) * .08 : 0;
  const { min, max } = c.zero === false ? scale(lo - pd, hi + pd) : scale(Math.min(0, ...all), Math.max(0, ...all));
  const y = v => TOP + (1 - (v - min) / (max - min)) * (H - TOP - B);
  const step = (W - L - R) / x.length, xc = i => L + step * (i + .5);
  let body = '';
  if (c.type === 'bar') {
    const bw = step * .8 / s.length;
    body = s.map((z, k) => z.values.map((v, i) => typeof v !== 'number' ? '' : `<rect x="${xc(i) - step * .4 + k * bw}" y="${Math.min(y(v), y(0))}" width="${bw - 1}" height="${Math.abs(y(v) - y(0))}" style="fill:${col(z, k)}"><title>${safe(z.name)}: ${num(v)}</title></rect>`).join('')).join('');
  } else {
    body = s.map((z, k) => `<path d="${z.values.map((v, i) => `${i ? 'L' : 'M'}${xc(i)},${y(v)}`).join('')}" class="line" style="stroke:${col(z, k)}"/>${z.values.map((v, i) => typeof v === 'number' ? `<circle cx="${xc(i)}" cy="${y(v)}" r="3.5" style="fill:${col(z, k)}"><title>${safe(z.name)}: ${num(v)}</title></circle>` : '').join('')}`).join('');
  }
  const every = Math.ceil(x.length / 10);
  const xl = x.map((v, i) => i % every ? '' : `<text x="${xc(i)}" y="${H - B + 16}" text-anchor="middle">${safe(String(v).slice(0, 12))}</text>`).join('');
  return `<svg class="ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="${safe(c.title)}"><g class="ax">${axisY(min, max, y)}${xl}</g>${min <= 0 && max >= 0 ? `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" class="zero"/>` : ''}${body}</svg>${legend(s.map(z => z.name), s.map((z, k) => col(z, k)))}`;
}
function scatter(c) {
  const p = c.points ?? []; if (!p.length) return '';
  const xs = scale(Math.min(...p.map(q => q.x)), Math.max(...p.map(q => q.x))), ys = scale(Math.min(...p.map(q => q.y)), Math.max(...p.map(q => q.y)));
  const pad = v => ({ min: v.min - (v.max - v.min) * .06, max: v.max + (v.max - v.min) * .06 });
  const X = pad(xs), Y = pad(ys);
  const x = v => L + (v - X.min) / (X.max - X.min) * (W - L - R), y = v => TOP + (1 - (v - Y.min) / (Y.max - Y.min)) * (H - TOP - B);
  return `<svg class="ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="${safe(c.title)}"><g class="ax">${axisY(Y.min, Y.max, y)}<text x="${W - R}" y="${H - 6}" text-anchor="end">${safe(c.x_label ?? '')} →</text></g>
    ${p.map(q => `<circle cx="${x(q.x)}" cy="${y(q.y)}" r="${q.small ? 2.5 : 5}" style="fill:${q.color ?? PAL[(q.group ?? 0) % PAL.length]}"><title>${safe(q.label)}: ${num(q.x)}; ${num(q.y)}</title></circle><text x="${x(q.x) + 6}" y="${y(q.y) + 3}" class="pt">${safe(String(q.label).split(' ')[0])}</text>`).join('')}</svg>${legend(c.groups ?? [])}`;
}
function heatmap(c) {
  const lab = c.labels ?? [], m = c.matrix ?? []; if (!lab.length) return '';
  const n = lab.length, cs = Math.min(36, 520 / n), off = 50, w = off + cs * n + 4, h = off + cs * n + 4;
  const col = v => v >= 0 ? `rgba(75,147,118,${Math.abs(v)})` : `rgba(180,35,24,${Math.abs(v)})`;
  return `<svg class="ch heat" viewBox="0 0 ${w} ${h}" role="img" aria-label="${safe(c.title)}">${lab.map((l, i) => `<text x="${off - 4}" y="${off + cs * i + cs * .65}" text-anchor="end">${safe(l)}</text><text x="${off + cs * i + cs / 2}" y="${off - 6}" text-anchor="middle">${safe(l)}</text>`).join('')}
    ${m.map((row, i) => row.map((v, j) => `<rect x="${off + cs * j}" y="${off + cs * i}" width="${cs - 1}" height="${cs - 1}" style="fill:${col(v)}"><title>${safe(lab[i])} – ${safe(lab[j])}: ${num(v)}</title></rect>${n <= 8 ? `<text x="${off + cs * j + cs / 2}" y="${off + cs * i + cs * .62}" text-anchor="middle" class="hv" style="fill:${Math.abs(v) > .55 ? '#fff' : 'currentColor'}">${num(Math.round(v * 100) / 100)}</text>` : ''}`).join('')).join('')}</svg>`;
}
function chart(c) {
  const body = c.type === 'scatter' ? scatter(c) : c.type === 'heatmap' ? heatmap(c) : (c.type === 'line' || c.type === 'bar') ? lineOrBar(c) : '';
  return body ? `<figure class="study-chart"><figcaption>${safe(c.title)}</figcaption>${body}${c.note ? `<p class="caption">${safe(c.note)}</p>` : ''}</figure>` : '';
}
const table = t => `<div class="study-table"><p class="t-title">${safe(t.title)}</p><div class="scroll"><table><thead><tr>${t.columns.map(c => `<th>${safe(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => `<tr>${t.columns.map((_, i) => `<td>${num(r[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${t.note ? `<p class="caption">${safe(t.note)}</p>` : ''}</div>`;
const UI_ALIAS = [['Эффективное число позиций','Число позиций с учётом весов'],['эффективное число позиций','число позиций с учётом весов'],['goal_optimal','кандидат «по цели»']];
export function study(d, open = false, tag = 'v4') { let html = studyInner(d, open, tag); for (const [a, b] of UI_ALIAS) html = html.replaceAll(a, b); return html; }
function studyInner(d, open = false, tag = 'v4') {
  return `<details class="paper study" ${open ? 'open' : ''}><summary><span class="wk">${tag} · ${safe(d.course_week ?? '')}</span><h2>${safe(d.title)}</h2></summary>
    <p class="q"><b>${LANG === 'en' ? 'Question' : 'Вопрос'}:</b> ${safe(d.question ?? '')}</p>
    <p class="verdict"><b>${LANG === 'en' ? 'Answer' : 'Ответ'}:</b> ${safe(d.verdict ?? '')}</p>
    <div class="study-charts">${(d.charts ?? []).map(chart).join('')}</div>
    ${(d.tables ?? []).map(table).join('')}
    <details class="proof"><summary>${LANG === 'en' ? 'Method and limitations' : 'Метод и ограничения'}</summary><p>${safe(d.method ?? '')}</p>${d.data ? `<p class="caption">${safe(`${d.data.first_month}…${d.data.last_month}, n = ${d.data.n}`)}</p>` : ''}<ul>${(d.limitations ?? []).map(l => `<li>${safe(l)}</li>`).join('')}</ul></details></details>`;
}
export async function loadStudies(loadJson) {
  const ids = await loadJson('data/studies/index.json');
  return (await Promise.all(ids.map(id => loadJson(`data/studies/${id}.json`).catch(() => null)))).filter(Boolean);
}
