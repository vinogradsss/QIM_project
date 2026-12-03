const byId = id => document.getElementById(id);
import { LOCALE, LANG } from './lang.js';
import { translate } from './i18n.js';
const money = value => new Intl.NumberFormat(LOCALE).format(value);
const query = new URLSearchParams(location.search);
const years = byId('years'), portfolio = byId('portfolio'), level = byId('level');
let cells = [], shownCell;
try {
  const theme = localStorage.getItem('qim-theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {}
function draw(cell) {
  const width = Math.max(245, byId('chart').clientWidth);
  const left = 62, right = width - 12, top = 20, bottom = 189;
  const min = Math.min(...cell.runs), max = Math.max(...cell.runs);
  const stride = Math.max(10, Math.ceil((max - min) / 3 / 10) * 10);
  const lo = Math.floor(min / stride) * stride, hi = Math.max(lo + stride, Math.ceil(max / stride) * stride);
  const y = v => bottom - (bottom - top) * (v - lo) / (hi - lo);
  let plot = '';
  for(let tick=lo; tick<=hi; tick+=stride) {
    plot += '<line class="grid" x1="'+left+'" x2="'+right+'" y1="'+y(tick)+'" y2="'+y(tick)+'"/><text class="axis" x="'+(left-6)+'" y="'+(y(tick)+4)+'" text-anchor="end">'+money(tick)+'</text>';
  }
  plot += '<line class="mean" x1="'+left+'" x2="'+right+'" y1="'+y(cell.mean)+'" y2="'+y(cell.mean)+'"/>';
  cell.runs.forEach((v,i) => {
    const x = left + (right-left)*(i+.5)/10;
    plot += '<line class="stem" x1="'+x+'" x2="'+x+'" y1="'+y(v)+'" y2="'+y(cell.mean)+'"/><circle class="dot" cx="'+x+'" cy="'+y(v)+'" r="5"><title>Прогон '+(i+1)+': '+money(v)+' ₸</title></circle><text class="axis" text-anchor="middle" x="'+x+'" y="210">'+(i+1)+'</text>';
  });
  byId('chart').innerHTML = '<svg role="img" aria-label="Взносы в десяти прогонах от '+money(min)+' до '+money(max)+' тенге. Подробные значения в таблице ниже." viewBox="0 0 '+width+' 230">'+plot+'</svg>';
}
function render() {
  const cell = cells.find(c => c.years===Number(years.value) && c.portfolio===portfolio.value && c.level===parseInt(level.value,10));
  if (!cell) return;
  shownCell = cell;
  const params = new URLSearchParams({years:cell.years, portfolio:cell.portfolio, level:cell.level});
  history.replaceState(null, '', '?' + params.toString());
  byId('back').href = 'index.html#result/' + cell.years + '/' + cell.portfolio + '/' + (cell.level / 100).toFixed(2);
  byId('mean').textContent=money(cell.mean)+' ₸';
  byId('shown').textContent=money(cell.display)+' ₸';
  byId('availability').textContent=cell.available?'':'По этому взносу бюджета ETF на одну бумагу недостаточно. В калькуляторе портфель помечен как недоступный.';
  byId('values').innerHTML=cell.runs.map((v,i)=>'<span><small>Прогон '+(i+1)+'</small>'+money(v)+' ₸</span>').join('');
  byId('rounding').textContent='Среднее десяти взносов составляет '+money(cell.mean)+' ₸. Для показа его округляют вверх с шагом '+money(cell.step)+' ₸. Получается '+money(cell.display)+' ₸ в месяц.';
  byId('inspect').hidden=false; byId('status').hidden=true; draw(cell);
}
function options(preferred) {
  const ids=[...new Set(cells.filter(c=>c.years===Number(years.value)).map(c=>c.portfolio))];
  portfolio.replaceChildren(...ids.map(id=>new Option(id.replace('M','М'),id)));
  portfolio.value=ids.includes(preferred)?preferred:ids[0]; render();
}
async function init() {
  const response=await fetch('data/verification.json'); if(!response.ok)throw Error('load');
  cells=(await response.json()).cells;
  years.value=['2','3','5','10'].includes(query.get('years'))?query.get('years'):'5';
  const selected=Number(query.get('level')); level.value=([50,80,90,95].includes(selected)?selected:90)+' %';
  options(query.get('portfolio')||'M0');
  years.addEventListener('change',()=>options(portfolio.value)); portfolio.addEventListener('change',render); level.addEventListener('change',render);
  new ResizeObserver(()=>{if(shownCell)draw(shownCell)}).observe(byId('chart'));
}
init().catch(()=>{byId('status').textContent='Не удалось загрузить значения. Обновите страницу.'});
if (LANG === 'en') { document.documentElement.lang = 'en'; document.title = 'Check the calculation · QIM'; translate(document.body); new MutationObserver(() => translate(document.body)).observe(document.body, { childList: true, subtree: true }); }
