// Язык интерфейса: ?lang=en|ru в адресе, запоминается в браузере. По умолчанию — русский.
export const LANG = (() => {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'en' || q === 'ru') { localStorage.setItem('qim-lang', q); return q; }
    return localStorage.getItem('qim-lang') === 'en' ? 'en' : 'ru';
  } catch { return 'ru'; }
})();
export const LOCALE = LANG === 'en' ? 'en-US' : 'ru-RU';
