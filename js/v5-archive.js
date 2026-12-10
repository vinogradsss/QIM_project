// Плашка «Архив v5» на страницах v5 (решение владельца 11.12): RU — в разметке, EN — здесь; язык сохраняется при переходе.
import { LANG } from './lang.js';
const bar = document.getElementById('v5-archive');
if (bar) {
  const a = bar.querySelector('a');
  a.href = `calc.html?lang=${LANG}`;
  if (LANG === 'en') {
    bar.setAttribute('aria-label', 'v5 archive');
    bar.querySelector('span').textContent = 'v5 archive · data as of 31.12.2024';
    a.textContent = 'Current calculator →';
  }
}
