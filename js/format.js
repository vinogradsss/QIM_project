import { LANG } from './lang.js';
// Только оформление. Числа приходят готовыми из data/*.json; здесь ничего не считается и не округляется.
// safe и plural перенесены из frontend/format.js (сайт v4).
export const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Целое число тенге с разделителем разрядов (неразрывный пробел) и знаком ₸.
export const money = v => Number.isInteger(v) ? String(v).replace(/\B(?=(\d{3})+(?!\d))/g, LANG === 'en' ? ',' : ' ') + ' ₸' : '—';
// Русская форма множественного числа: plural(1,'год','года','лет') → 'год', 3 → 'года', 11 → 'лет'.
export const plural = (n,one,few,many) => { const a=Math.abs(n)%100, b=a%10; return a>10&&a<20 ? many : b===1 ? one : b>=2&&b<=4 ? few : many; };
export const years = n => LANG === 'en' ? `${n} ${n === 1 ? 'year' : 'years'}` : `${n} ${plural(n,'год','года','лет')}`;
// Уровень из ключа данных: "0.90" → "90". Это строковая замена, не расчёт.
export const levelPct = key => ({'0.50':'50','0.80':'80','0.90':'90','0.95':'95'})[key] ?? '—';
