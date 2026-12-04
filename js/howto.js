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
  ['KSPI', 'Kaspi.kz', EN ? 'fintech, marketplace' : 'финтех, маркетплейс', 54540],
  ['KCEL', 'Kcell', EN ? 'telecom' : 'связь', 3432],
  ['KEGC', 'KEGOC', EN ? 'power grid' : 'электросети', 1527],
  ['KZAP', EN ? 'Kazatomprom' : 'Казатомпром', EN ? 'uranium' : 'уран', 20180.01],
  ['KZTO', EN ? 'KazTransOil' : 'КазТрансОйл', EN ? 'oil pipelines' : 'нефтепроводы', 820],
  ['KMGZ', EN ? 'KazMunayGas' : 'КазМунайГаз', EN ? 'oil and gas' : 'нефть и газ', 14621],
];
const r10 = v => Math.round(v / 10) * 10;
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
    <p>${EN ? 'Three US-listed funds in equal parts, bought through a broker with access to US exchanges. Prices are in dollars, so the tenge rate is part of the return.' : 'Три фонда с биржи США поровну; покупаются через брокера с доступом к биржам США. Цены в долларах, поэтому курс тенге входит в доходность.'}</p>${list(ETF, EN ? '1/3' : '1/3')}</div>`);
  if (w[2] > 0) blocks.push(`<div class="howto-block"><h3><span class="sw" style="background:#b391c5"></span>${EN ? 'KASE stocks' : 'Акции KASE'} — ${money(part(2))} ${EN ? 'per month' : 'в месяц'}</h3>
    <p>${EN ? 'Eight liquid Kazakhstan stocks in equal parts, bought on the Kazakhstan Stock Exchange (KASE) through a Kazakhstan broker.' : 'Восемь ликвидных казахстанских акций поровну; покупаются на Казахстанской фондовой бирже (KASE) через казахстанского брокера.'}</p>${list(KASE, '1/8')}</div>`);
  const freq = buy ? (EN ? ` In the model for this horizon and level a purchase happens about every ${String(buy.basket).replace(',', '.')} months; VTI, the most expensive unit, about every ${String(buy.VTI).replace(',', '.')} months.` : ` В модели для этого срока и уровня покупка случается примерно раз в ${buy.basket} мес.; самая дорогая бумага, VTI, — раз в ${buy.VTI} мес.`) : '';
  const steps = pid === 'M0'
    ? (EN ? ['Open a savings deposit in tenge with top-ups at a KDIF member bank.', `Top it up every month by ${money(shown)}.`, 'Keep the balance within the KDIF guarantee: above 20 million ₸ open a deposit at a second bank.']
          : ['Откройте сберегательный вклад в тенге с пополнением в банке — участнике КФГД.', `Каждый месяц пополняйте его на ${money(shown)}.`, 'Следите за гарантией КФГД: когда сумма подходит к 20 млн ₸, откройте вклад во втором банке.'])
    : (EN ? ['Open a savings deposit in tenge at a KDIF member bank and a brokerage account with access to ' + (w[2] > 0 ? 'KASE and US exchanges.' : 'US exchanges.'),
            `Every month split the contribution of ${money(shown)} as shown above: the deposit part goes to the deposit, the rest to the brokerage account.`,
            'Securities are bought only as whole units: money waits in the account until there is enough for one unit; then buy the unit that lags its share the most.' + freq,
            'Do not change the composition after a fall: the model keeps the shares fixed.',
            '13 months before the goal, sell the securities and move everything to the deposit — this is a project rule that protects against a crisis right before the goal.']
          : ['Откройте сберегательный вклад в тенге в банке — участнике КФГД и брокерский счёт с доступом ' + (w[2] > 0 ? 'к KASE и к биржам США.' : 'к биржам США.'),
            `Каждый месяц делите взнос ${money(shown)}, как показано выше: часть для вклада — на вклад, остальное — на брокерский счёт.`,
            'Бумаги покупаются только целиком: деньги ждут на счёте, пока не хватит на одну бумагу; затем покупается та, что сильнее всего отстала от своей доли.' + freq,
            'Не меняйте состав после падения: в модели доли фиксированы.',
            'За 13 месяцев до цели продайте бумаги и переведите всё на вклад — это правило проекта защищает от кризиса прямо перед целью.']);
  return `<section class="howto" data-notranslate><div class="section-title"><h2>${EN ? 'What exactly to buy' : 'Что именно покупать'} · ${safe(name)}</h2><span>${EN ? 'contribution' : 'взнос'} ${money(shown)} ${EN ? 'per month' : 'в месяц'}</span></div>
    <div class="paper howto-card">${blocks.join('')}
    <div class="howto-block"><h3>${EN ? 'How to start' : 'Как начать'}</h3><ol class="howto-steps">${steps.map(s => `<li>${safe(s)}</li>`).join('')}</ol></div>
    <p class="howto-note">${EN ? 'KBTU student project. This describes what the model assumes, not investment advice: before buying, check current prices, broker fees and taxes — the model prices are as of 31.12.2024. Amounts per part are the contribution times the share, rounded to 10 ₸.'
      : 'Учебный проект KBTU. Здесь описано, что заложено в модель, а не совет по инвестициям: перед покупкой проверьте текущие цены, комиссии брокера и налоги — цены в модели на 31.12.2024. Суммы по частям — взнос, умноженный на долю, с округлением до 10 ₸.'}</p></div></section>`;
}
