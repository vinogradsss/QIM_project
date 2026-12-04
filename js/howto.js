// «Что именно покупать»: конкретные инструменты модели и порядок действий для выбранного портфеля.
// Цены — данные модели на 31.12.2024 (движок v5-freeze-5: KZ_P0, P0 × курс 523,54). Деление взноса по долям — только отображение.
import { safe, money } from './format.js';
import { LANG } from './lang.js';

const EN = LANG === 'en';
const W = { M0: [100, 0, 0], M1: [80, 20, 0], M2: [60, 40, 0], M3: [50, 50, 0], M4: [100 / 3, 100 / 3, 100 / 3], M5: [60, 20, 20] };
const ETF = [
  ['VTI', 'Vanguard Total Stock Market ETF', EN ? 'whole US stock market' : 'весь рынок акций США', 148625.56],
  ['VEA', 'Vanguard FTSE Developed Markets ETF', EN ? 'developed markets excluding the US' : 'развитые рынки без США', 23969.73],
  ['VWO', 'Vanguard FTSE Emerging Markets ETF', EN ? 'emerging markets' : 'развивающиеся рынки', 22338.59],
];
const KASE = [
  ['HSBK', EN ? 'Halyk Bank' : 'Народный банк (Halyk Bank)', EN ? 'bank' : 'банк', 256.41],
  ['CCBN', EN ? 'Bank CenterCredit' : 'Банк ЦентрКредит', EN ? 'bank' : 'банк', 2186.99],
  ['KCEL', 'Kcell', EN ? 'telecom' : 'связь', 3432],
  ['KEGC', 'KEGOC', EN ? 'power grid' : 'электросети', 1527],
  ['KZAP', EN ? 'Kazatomprom' : 'Казатомпром', EN ? 'uranium' : 'уран', 20180.01],
  ['KZTO', EN ? 'KazTransOil' : 'КазТрансОйл', EN ? 'oil pipelines' : 'нефтепроводы', 820],
  ['KSPI', 'Kaspi.kz', EN ? 'fintech, marketplace' : 'финтех, маркетплейс', 54540],
  ['KMGZ', EN ? 'KazMunayGas' : 'КазМунайГаз', EN ? 'oil and gas' : 'нефть и газ', 14621],
];
const r10 = v => Math.round(v / 10) * 10;
// Порядок покупок по правилу модели (ledger3): каждый месяц деньги блока копятся; выбирается бумага, сильнее всего отставшая
// от своей равной доли (при равенстве — первая в списке); покупается столько штук, сколько хватает; если не хватает на одну — ждём.
// Иллюстрация при неизменных ценах 31.12.2024, без процентов на остаток и комиссий.
function schedule(amount, rows, months = 36) {
  const N = rows.length, sh = new Array(N).fill(0), out = []; let cash = 0;
  for (let m = 1; m <= months; m++) {
    cash += amount;
    const V = cash + rows.reduce((a, r, i) => a + sh[i] * r[3], 0);
    let j = 0, best = -Infinity;
    rows.forEach((r, i) => { const d = V / N - sh[i] * r[3]; if (d > best + 1e-9) { best = d; j = i; } });
    const n = Math.floor(cash / rows[j][3] + 1e-9);
    if (n > 0) { sh[j] += n; cash -= n * rows[j][3]; }
    out.push({ m, j, n, cash, sh: sh.slice() });
  }
  return out;
}
const kzt = v => money(Math.round(v));
const TCOL = [0, 1, 2, 3, 4, 5, 6, 7].map(i => `var(--t${i})`);
const chip = (rows, j, n) => `<span class="tk" style="--tk:${TCOL[j % TCOL.length]}">${n ? `${n} × ` : ''}${rows[j][0]}</span>`;
function monthCard(x, rows, amount) {
  const r = rows[x.j], buy = x.n > 0;
  const before = buy ? x.cash + x.n * r[3] : x.cash;
  const prog = Math.min(100, before / r[3] * 100);
  const mid = buy
    ? `<div class="mc-act"><span class="mc-tag buy">${EN ? 'Buy' : 'Покупаем'}</span>${chip(rows, x.j, x.n)}</div><p class="mc-sum">${EN ? 'spend' : 'тратим'} <b>${kzt(x.n * r[3])}</b></p>`
    : `<div class="mc-act"><span class="mc-tag wait">${EN ? 'Save' : 'Копим'}</span><span class="mc-for">${EN ? 'for' : 'на'} ${chip(rows, x.j, 0)}</span></div>
       <div class="mc-bar" role="img" aria-label="${EN ? 'saved' : 'накоплено'} ${Math.round(prog)} %"><i style="width:${prog.toFixed(1)}%;background:${TCOL[x.j % TCOL.length]}"></i></div>
       <p class="mc-sum">${kzt(before)} ${EN ? 'of' : 'из'} ${kzt(r[3])}</p>`;
  const hold = rows.length <= 3 ? `<p class="mc-hold">${EN ? 'In portfolio' : 'В портфеле'}: ${rows.map((q, i) => `${q[0]} ${x.sh[i]}`).join(' · ')}</p>` : '';
  return `<li class="mc ${buy ? 'is-buy' : 'is-wait'}"><div class="mc-top"><span class="mc-m">${EN ? 'Month' : 'Месяц'} ${x.m}</span><span class="mc-in">+${kzt(amount)}</span></div>
    ${mid}<p class="mc-left">${EN ? 'Left in the account' : 'Остаток на счёте'}: <b>${kzt(x.cash)}</b></p>${hold}</li>`;
}
function planTable(amount, rows) {
  const sc = schedule(amount, rows), first = 12, last = sc[sc.length - 1];
  const val = rows.map((r, i) => last.sh[i] * r[3]), tot = val.reduce((a, b) => a + b, 0) || 1;
  const nf = v => v.toLocaleString(EN ? 'en-US' : 'ru-RU').replace(/ /g, ' ');
  const steps = EN ? [['1', 'Top up', `Add ${kzt(amount)} to the brokerage account.`], ['2', 'Find the laggard', 'Pick the security with the least money compared with its equal share.'], ['3', 'Buy or wait', 'Enough for at least one unit — buy as many as you can. Not enough — buy nothing and wait.']]
    : [['1', 'Пополнить', `Положите ${kzt(amount)} на брокерский счёт.`], ['2', 'Найти отстающую', 'Выберите бумагу, в которой меньше всего денег по сравнению с её равной долей.'], ['3', 'Купить или ждать', 'Хватает хотя бы на одну штуку — купите, сколько хватает. Не хватает — ничего не покупайте и копите.']];
  return `<div class="rule-flow">${steps.map(t => `<div><span class="rf-n">${t[0]}</span><b>${t[1]}</b><p>${safe(t[2])}</p></div>`).join('<span class="rf-arrow" aria-hidden="true">→</span>')}</div>
    <ol class="months">${sc.slice(0, first).map(x => monthCard(x, rows, amount)).join('')}</ol>
    <details class="plan-more"><summary>${EN ? 'Show months 13–36' : 'Показать месяцы 13–36'}</summary><ol class="months">${sc.slice(first).map(x => monthCard(x, rows, amount)).join('')}</ol></details>
    <div class="plan-total"><h5>${EN ? 'After 3 years (at 31.12.2024 prices)' : 'Через 3 года (при ценах на 31.12.2024)'}</h5>
      <div class="pt-bar">${rows.map((r, i) => `<i style="width:${(val[i] / tot * 100).toFixed(2)}%;background:${TCOL[i % TCOL.length]}" title="${r[0]}"></i>`).join('')}</div>
      <div class="pt-chips">${rows.map((r, i) => `<span class="tk" style="--tk:${TCOL[i % TCOL.length]}">${r[0]} · ${nf(last.sh[i])} ${EN ? 'pcs' : 'шт.'}</span>`).join('')}<span class="pt-cash">${EN ? 'in the account' : 'на счёте'}: ${kzt(last.cash)}</span></div>
      <p class="mc-note">${EN ? 'The bar shows how the money is split between securities: the shares come out almost equal, as the rule intends.' : 'Полоса показывает, как деньги разошлись по бумагам: доли получаются почти равными — так и задумано правилом.'}</p></div>`;
}
const price = v => EN ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ₸' : v.toLocaleString('ru-RU', { maximumFractionDigits: 2 }).replace(/ /g, ' ') + ' ₸';

function list(rows, share) {
  return `<div class="scroll"><table class="howto-table"><thead><tr><th>${EN ? 'Ticker' : 'Тикер'}</th><th>${EN ? 'Name' : 'Название'}</th><th>${EN ? 'What it is' : 'Что это'}</th><th>${EN ? 'Share of block' : 'Доля в блоке'}</th><th>${EN ? 'Price of 1 unit, 31.12.2024' : 'Цена 1 бумаги, 31.12.2024'}</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><b>${r[0]}</b></td><td>${safe(r[1])}</td><td>${safe(r[2])}</td><td>${share}</td><td>${price(r[3])}</td></tr>`).join('')}</tbody></table></div>`;
}

export function howTo(pid, shown, name, buy) {
  const w = W[pid]; if (!w || !Number.isInteger(shown)) return '';
  const part = i => r10(shown * w[i] / 100);
  const blocks = [];
  blocks.push(`<div class="howto-block"><h3><span class="sw" style="background:#4b9376"></span>${EN ? 'Deposit' : 'Вклад'} — ${money(part(0))} ${EN ? 'per month' : 'в месяц'}</h3>
    <p>${EN ? 'A savings deposit in tenge with top-ups at a bank that participates in the Kazakhstan Deposit Insurance Fund (KDIF). In the model the deposit earns the TONIA rate. The KDIF guarantee for a savings tenge deposit is up to 20 million ₸ per bank; if savings grow larger, split them between banks.'
      : 'Сберегательный вклад в тенге с пополнением в банке — участнике Казахстанского фонда гарантирования депозитов (КФГД). В модели вклад приносит ставку TONIA. Гарантия КФГД по сберегательному вкладу в тенге — до 20 млн ₸ в одном банке; если накопления больше, их делят между банками.'}</p></div>`);
  if (w[1] > 0) blocks.push(`<div class="howto-block"><h3><span class="sw" style="background:#b4cc73"></span>${EN ? 'ETF funds' : 'Фонды ETF'} — ${money(part(1))} ${EN ? 'per month' : 'в месяц'}</h3>
    <p>${EN ? 'Three US-listed funds in equal parts, bought through a broker with access to US exchanges. Prices are in dollars, so the tenge rate is part of the return.' : 'Три фонда с биржи США поровну; покупаются через брокера с доступом к биржам США. Цены в долларах, поэтому курс тенге входит в доходность.'}</p>${list(ETF, EN ? '1/3' : '1/3')}
    <h4>${EN ? 'Month-by-month purchase plan' : 'План покупок по месяцам'}</h4>${planTable(part(1), ETF)}</div>`);
  if (w[2] > 0) blocks.push(`<div class="howto-block"><h3><span class="sw" style="background:#b391c5"></span>${EN ? 'KASE stocks' : 'Акции KASE'} — ${money(part(2))} ${EN ? 'per month' : 'в месяц'}</h3>
    <p>${EN ? 'Eight liquid Kazakhstan stocks in equal parts, bought on the Kazakhstan Stock Exchange (KASE) through a Kazakhstan broker.' : 'Восемь ликвидных казахстанских акций поровну; покупаются на Казахстанской фондовой бирже (KASE) через казахстанского брокера.'}</p>${list(KASE, '1/8')}
    <h4>${EN ? 'Month-by-month purchase plan' : 'План покупок по месяцам'}</h4>${planTable(part(2), KASE)}</div>`);
  const freq = buy ? (EN ? ` In the model for this horizon and level a purchase happens about every ${String(buy.basket).replace(',', '.')} months; VTI, the most expensive unit, about every ${String(buy.VTI).replace(',', '.')} months.` : ` В модели для этого срока и уровня покупка случается примерно раз в ${buy.basket} мес.; самая дорогая бумага, VTI, — раз в ${buy.VTI} мес.`) : '';
  const steps = pid === 'M0'
    ? (EN ? ['Open a savings deposit in tenge with top-ups at a KDIF member bank.', `Top it up every month by ${money(shown)}.`, 'Keep the balance within the KDIF guarantee: above 20 million ₸ open a deposit at a second bank.']
          : ['Откройте сберегательный вклад в тенге с пополнением в банке — участнике КФГД.', `Каждый месяц пополняйте его на ${money(shown)}.`, 'Следите за гарантией КФГД: когда сумма подходит к 20 млн ₸, откройте вклад во втором банке.'])
    : (EN ? ['Open a savings deposit in tenge at a KDIF member bank and a brokerage account with access to ' + (w[2] > 0 ? 'KASE and US exchanges.' : 'US exchanges.'),
            `Every month split the contribution of ${money(shown)} as shown above: the deposit part goes to the deposit, the rest to the brokerage account.`,
            'Securities are bought only as whole units, in the order shown in the month-by-month plan above: money waits in the account until there is enough for the security that lags its share the most.' + freq,
            'Do not change the composition after a fall: the model keeps the shares fixed.',
            '13 months before the goal, sell the securities and move everything to the deposit — this is a project rule that protects against a crisis right before the goal.']
          : ['Откройте сберегательный вклад в тенге в банке — участнике КФГД и брокерский счёт с доступом ' + (w[2] > 0 ? 'к KASE и к биржам США.' : 'к биржам США.'),
            `Каждый месяц делите взнос ${money(shown)}, как показано выше: часть для вклада — на вклад, остальное — на брокерский счёт.`,
            'Бумаги покупаются только целиком и по очереди, как в плане по месяцам выше: деньги ждут на счёте, пока не хватит на бумагу, которая сильнее всего отстала от своей доли.' + freq,
            'Не меняйте состав после падения: в модели доли фиксированы.',
            'За 13 месяцев до цели продайте бумаги и переведите всё на вклад — это правило проекта защищает от кризиса прямо перед целью.']);
  return `<section class="howto" data-notranslate><div class="section-title"><h2>${EN ? 'What exactly to buy' : 'Что именно покупать'} · ${safe(name)}</h2><span>${EN ? 'contribution' : 'взнос'} ${money(shown)} ${EN ? 'per month' : 'в месяц'}</span></div>
    <div class="paper howto-card">${blocks.join('')}
    <div class="howto-block"><h3>${EN ? 'How to start' : 'Как начать'}</h3><ol class="howto-steps">${steps.map(s => `<li>${safe(s)}</li>`).join('')}</ol></div>
    <p class="howto-note">${EN ? 'KBTU student project. This describes what the model assumes, not investment advice: before buying, check current prices, broker fees and taxes — the model prices are as of 31.12.2024. Amounts per part are the contribution times the share, rounded to 10 ₸.'
      : 'Учебный проект KBTU. Здесь описано, что заложено в модель, а не совет по инвестициям: перед покупкой проверьте текущие цены, комиссии брокера и налоги — цены в модели на 31.12.2024. Суммы по частям — взнос, умноженный на долю, с округлением до 10 ₸.'}</p></div></section>`;
}
