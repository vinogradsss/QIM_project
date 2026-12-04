// Перевод интерфейса на английский: заменяет готовые русские фразы в отрисованной странице.
// Числа не трогает (их формат задаёт format.js по языку). Работает только при LANG === 'en'.
import { LANG } from './lang.js';
const D = {
  'Расчёт': 'Calculator', 'Риски': 'Risks', 'Методика': 'Methodology', 'Разделы': 'Sections', 'QIM, главная': 'QIM, home',
  'План накоплений': 'Savings plan', 'Цены на ': 'Prices as of ', 'Риски портфеля': 'Portfolio risks', 'Как устроен расчёт': 'How the calculation works',
  'Данные до декабря 2024 года': 'Data up to December 2024', 'Не является инвестиционной рекомендацией': 'Not investment advice',
  'Для расчёта включите JavaScript.': 'Enable JavaScript to calculate.', 'Переключить тему': 'Switch theme',
  'Включить светлую тему': 'Switch to light theme', 'Включить тёмную тему': 'Switch to dark theme',
  'Загрузка расчёта…': 'Loading the calculation…', 'Срок, лет': 'Horizon, years', 'Уровень сценариев': 'Scenario level',
  'Взнос по уровням': 'Contribution by level', 'тыс. ₸ в месяц': 'thousand ₸ per month', 'Доля сценариев модели': 'Share of model scenarios',
  ' · × недоступно': ' · × unavailable', 'Для этого портфеля взносы на выбранный срок отсутствуют в меню.': 'No contributions for this portfolio and horizon.',
  'Как получена сумма': 'How the amount was obtained', 'Взнос до округления': 'Before rounding', 'Исходный взнос': 'Raw contribution',
  'После округления': 'After rounding', 'Округление вверх до трёх значащих цифр с шагом не меньше 10 ₸.': 'Rounded up to three significant digits, step at least 10 ₸.',
  'Исходные данные по прогонам': 'Source data by run', 'расчётный взнос —': 'level the estimated contribution is',
  'При уровне': 'At the', 'в месяц': 'per month', 'Портфель недоступен': 'Portfolio unavailable', 'Проверить расчёт': 'Check the calculation',
  'Портфели': 'Portfolios', 'Портфель': 'Portfolio', 'Состав': 'Composition', 'Взнос в месяц': 'Monthly contribution', 'Подробности': 'Details',
  'Выбран': 'Selected', 'Недоступен. ': 'Unavailable. ', 'Недоступен': 'Unavailable', 'недоступен': 'unavailable',
  'Показать расчёт портфеля': 'Show calculation for portfolio', 'Риски портфеля ': 'Risks of portfolio ', 'Риски вклада': 'Deposit risks',
  'Что проверили': 'What we checked', 'Открыть исследование': 'Open the study', 'ячеек': 'cells',
  'Повторный расчёт меню. Максимальное расхождение —': 'Menu recalculated. Maximum difference —', 'проверки': 'checks',
  'Положение кризисных окон в сценариях.': 'Placement of crisis windows in scenarios.', 'месяцев': 'months',
  'История модели с марта 2016 по декабрь 2024 года.': 'Model history from March 2016 to December 2024.',
  'Изменение взноса при уровне 90 %, %': 'Change in contribution at the 90% level, %',
  'Диапазон для вклада М0': 'Range for deposit M0', 'Диапазоны по проверенным портфелям с бумагами': 'Ranges for the checked portfolios with securities',
  'на сроках 3, 5 и 10 лет. Каждый сценарий сравнивается со своей базой без кризиса.': 'over 3, 5 and 10 years. Each scenario is compared with its own no-crisis base.',
  'Для этого срока стресс не рассчитывался.': 'Stress was not calculated for this horizon.',
  'К выбору уровня и портфеля': 'Back to level and portfolio', 'К расчёту': 'Back to calculation',
  'Последний год · с переводом во вклад': 'Last year · with switch to deposit', 'Последний год · без перевода': 'Last year · without switch',
  'За 1–2 года до цели · с переводом': '1–2 years before goal · with switch', 'Падение ставки по вкладу в первый год': 'Deposit rate drop in year 1',
  'Анализ портфелей': 'Portfolio analysis', 'Анализ': 'Analysis', 'Девять проверок портфелей М0–М5 методами курса. Данные те же, что в модели: история 2016-03…2024-12 и готовые взносы с вкладки «Расчёт»; новых допущений нет. Короткий итог: на 3–5 лет бумаги почти не снижают взнос; на 10–20 лет выигрывают портфели, где кроме фондов есть акции KASE (М4, М5); надбавка к вкладу на девяти годах истории статистически не значима, поэтому сайт не называет ни один портфель лучшим.': 'Nine checks of portfolios M0–M5 using course methods. The data are the same as in the model: 2016-03…2024-12 history and the ready contributions from the Calculation tab; no new assumptions. In short: over 3–5 years securities barely lower the contribution; over 10–20 years the portfolios with KASE stocks besides funds (M4, M5) win; the premium over the deposit is not statistically significant on nine years of history, so the site does not call any portfolio the best.',
  'Исследования курса': 'Course studies', 'Исследования': 'Studies', 'Загрузка…': 'Loading…',
  'Эти исследования сделаны в прежней версии проекта (v4: цель — первый взнос за жильё, данные до 2026-10). В расчёте взноса v5 они не участвуют, но объясняют, почему методика устроена именно так: почему портфели заданы заранее, а не подобраны оптимизатором; какие активы похожи друг на друга; что сильнее всего двигает взнос; как модель выдерживает кризисы. Каждое исследование привязано к неделе курса.': 'These studies were done in the previous version of the project (v4: goal — a home down payment, data up to 2026-10). They are not used in the v5 contribution calculation, but explain why the methodology is built this way: why portfolios are fixed in advance rather than chosen by an optimizer; which assets are similar; what moves the contribution most; how the model handles crises. Each study is linked to a course week. The study texts are in Russian.',
  // research.html
  'Проверить расчёт · QIM': 'Check the calculation · QIM', 'Исследование': 'Study', 'К расчёту ↗': 'To calculator ↗', 'Методика · v5-freeze-5': 'Methodology · v5-freeze-5',
  'Откуда берётся взнос': 'Where the contribution comes from',
  'Выберите результат и проследите его от десяти отдельных прогонов до суммы, которую показывает калькулятор.': 'Pick a result and trace it from ten separate runs to the amount shown by the calculator.',
  'Десять повторов': 'Ten runs', 'Срок': 'Horizon', '2 года': '2 years', '3 года': '3 years', '5 лет': '5 years', '10 лет': '10 years',
  'Средний взнос': 'Average contribution', 'Округлённый порог': 'Rounded threshold', 'Взнос в отдельном прогоне, ₸': 'Contribution in a single run, ₸', 'Среднее': 'Average',
  'Каждая точка — отдельная выборка из 40 000 сценариев. Пунктир показывает среднее десяти взносов.': 'Each dot is a separate sample of 40,000 scenarios. The dashed line shows the average of ten contributions.', 'Каждая точка — отдельная выборка из 40 000 сценариев. Пунктир показывает среднее десяти взносов.': 'Each dot is a separate sample of 40,000 scenarios. The dashed line shows the average of ten contributions.',
  'Посмотреть значения и округление': 'See values and rounding', 'Загружаем проверенные значения…': 'Loading verified values…', 'Что проверено': 'What was verified',
  ' из ': ' of ', 'Суммы на экране': 'Amounts on screen',
  'Для каждой рассчитанной ячейки мы сверили среднее десяти повторов и округление вверх с опубликованной таблицей.': 'For each calculated cell we checked the average of ten runs and the upward rounding against the published table.',
  'Независимый пересчёт': 'Independent recalculation',
  'В исследовании повторили пять контрольных результатов отдельным кодом. Расхождение — 0 ₸. Оба расчёта использовали общий генератор сценариев.': 'The study reproduced five control results with separate code. Difference — 0 ₸. Both calculations used the same scenario generator.',
  'История модели': 'Model history',
  'Выборка охватывает март 2016 — декабрь 2024 года. Срок в десять лет выходит за длину этой истории, поэтому результат обозначен как проекция.': 'The sample covers March 2016 — December 2024. A ten-year horizon goes beyond this history, so the result is labelled a projection.',
  'Границы проверки': 'Limits of the check', 'Март 2016 — декабрь 2024': 'March 2016 — December 2024', 'Данные для модели': 'Model data',
  'Из этой истории взяты ставки, цены и курсы. По ней построены сценарии накопления.': 'Rates, prices and exchange rates are taken from this history; savings scenarios are built from it.',
  'Восстановление версии v5': 'Restoring version v5', 'Повторяемость': 'Reproducibility',
  'В чистой копии сверили 564 файла. Все 60 ячеек основного меню совпали до тенге. Ещё 72 проверки подтвердили выбор временных окон для стресс-сценариев.': 'In a clean copy 564 files were checked. All 60 cells of the main menu matched to the tenge. Another 72 checks confirmed the choice of time windows for stress scenarios.',
  'С ноября 2026': 'Since November 2026', 'Проверка на новых данных': 'Check on new data',
  'Для проверки одномесячного прогноза нужны как минимум 18 месячных наблюдений. Первый итог возможен в мае 2028 года. Для сроков 3–10 лет точность на независимой истории пока не установлена.': 'Checking a one-month forecast needs at least 18 monthly observations. The first result is possible in May 2028. For 3–10 year horizons accuracy on independent history is not yet established.',
  'Исходные значения': 'Source values',
  'В каждом прогоне модель подбирает взнос для выбранной доли сценариев. После усреднения долю успешных сценариев для показанной суммы отдельно не измеряли.': 'In each run the model finds the contribution for the chosen share of scenarios. After averaging, the share of successful scenarios for the displayed amount was not measured separately.',
  'В файле проверки доступны 640 значений, их группировка по срокам и портфелям, а также контрольные суммы исходных файлов. Они позволяют повторить усреднение и проверить округление.': 'The verification file contains 640 values, grouped by horizon and portfolio, plus checksums of the source files, so the averaging and rounding can be reproduced.',
  'Скачать данные проверки · JSON': 'Download verification data · JSON', 'Скачать таблицу сайта · JSON': 'Download site table · JSON',
  'QIM · Учебный проект KBTU. Не является инвестиционной рекомендацией.': 'QIM · KBTU student project. Not investment advice.',
  'Прогон ': 'Run ', 'Взносы в десяти прогонах от ': 'Contributions in ten runs from ', ' тенге. Подробные значения в таблице ниже.': ' tenge. Detailed values in the table below.',
  'По этому взносу бюджета ETF на одну бумагу недостаточно. В калькуляторе портфель помечен как недоступный.': 'At this contribution the ETF budget is not enough for one security. The calculator marks the portfolio as unavailable.',
  'Среднее десяти взносов составляет ': 'The average of ten contributions is ', ' ₸. Для показа его округляют вверх с шагом ': ' ₸. For display it is rounded up with a step of ',
  ' ₸. Получается ': ' ₸. The result is ', ' ₸ в месяц.': ' ₸ per month.', 'Не удалось загрузить значения. Обновите страницу.': 'Could not load the values. Please reload the page.',
  'уровень': 'level', 'Уровень': 'Level', 'взнос': 'contribution', ' за ': ' over ', 'мес.': 'mo.',
};
const KEYS = Object.keys(D).sort((a, b) => b.length - a.length);
function tr(s) {
  let out = s;
  for (const k of KEYS) if (out.includes(k)) out = out.split(k).join(D[k]);
  return out.replace(/М([0-5])/g, 'M$1').replace(/(\d) %/g, '$1%');
}
export function translate(root = document.body) {
  if (LANG !== 'en' || !root) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement?.closest('[data-notranslate]') && /[А-Яа-яЁё]|\d %/.test(n.nodeValue)) n.nodeValue = tr(n.nodeValue);
  root.querySelectorAll('[aria-label],[title]').forEach(el => {
    if (el.closest('[data-notranslate]')) return;
    for (const a of ['aria-label', 'title']) { const v = el.getAttribute(a); if (v && /[А-Яа-яЁё]/.test(v)) el.setAttribute(a, tr(v)); }
  });
}
export const METHOD_EN = `
<h2>Scenarios and threshold</h2><p>Each of 10 runs contains 40,000 scenarios. Scenarios are built from 12-month blocks of history from March 2016 to December 2024; deposit rates, security prices and the exchange rate change in them.</p>
<p>For the chosen level the threshold is checked in each run. At the 90% level, in each run the model finds the single contribution with which the goal is reached in at least 90% of that run’s scenarios. For the chosen horizon, portfolio and level the ten contributions are averaged; the average is rounded for display.</p>
<p>The contribution is rounded up to three significant digits with a step of at least 10 ₸. Up to 2 years — deposit only. Up to 5 years — estimate; longer — projection. Stress is checked for horizons from 3 years.</p>
<h2>Any amount and 1–20 years for the deposit</h2><p>For deposit M0 the contribution is proportional to the goal (up to rounding to 10 ₸ in each run): in a check on 2,600 calculations — 13 amounts from 1 to 100 million ₸, 5 horizons, 4 levels, 10 runs — the difference from direct recalculation was 0 ₸. So for the deposit the site shows the contribution for any amount from 500,000 to 500,000,000 ₸ and horizons from 1 to 20 years. Each horizon was recalculated by the model engine; 2, 3, 5 and 10 years matched the menu to 0 ₸. Horizons longer than 8.8 years go beyond the model’s history.</p>
<p>Portfolios with securities are different: securities are bought only as whole units, and with a small contribution money waits longer on the deposit. So portfolios M1–M5 are calculated directly by the engine for 13 amounts from 1 to 100 million ₸ over 3, 5, 10 and 20 years, and between these amounts an approximation is shown: the contribution-to-goal ratio changes linearly in the logarithm of the amount. This rule is still “proposed”: against the threshold written before the 03.12 check the approximation formally did not pass, so the direct calculation at 13 amounts remains the reference. Recalculation showed an error of at most 0.1% for available portfolios; larger errors (up to 1.6–2.3%) occur only for unavailable portfolios. Availability is checked anew for every amount: the contribution to a block must cover the price of the cheapest security.</p>
<h2>Model assumptions</h2><p>Softer deposit assumption (Ya2). For the long-run deposit rate the model takes average actual inflation in Kazakhstan from March 2016 to December 2024 and adds a base real rate.</p>
<p>ETF assumption (T1). In the scenario with foreign funds the model relies on the average return for March 2016 — December 2024.</p>
<h2>Portfolio composition</h2>
<ul><li>M0 — deposit only;</li><li>M1 — deposit 80%, ETF funds 20%;</li><li>M2 — deposit 60%, ETF funds 40%;</li><li>M3 — deposit 50%, ETF funds 50%;</li><li>M4 — one third each: deposit, ETF funds, KASE stocks;</li><li>M5 — deposit 60%, ETF funds 20%, KASE stocks 20%.</li></ul>
<p>ETF funds — VTI (USA), VEA (developed markets excluding the USA) and VWO (emerging markets), in equal parts.</p>
<p>The calculation uses individual stocks that were trading on KASE at the time of selection (“survivors”). Securities already delisted were not included.</p>
<p>Over 10 years the monthly contribution is small, about 60,000 ₸. For M1, M4 and M5 the share for foreign funds is below the price of the cheapest security (VWO, 22,339 ₸ as of 31.12.2024 in the model data), so it cannot be bought at any level. Therefore for 10 years at 10 million ₸ only M0, M2 and M3 are available.</p>
<h2>Why history ends in 2024</h2><p>The model is estimated on 2016–2024 on purpose: 2025–2026 are kept aside to test the forecast honestly. The calculation starts from December 2024; moving the start to the current date is the next step (decision R28).</p>`;
