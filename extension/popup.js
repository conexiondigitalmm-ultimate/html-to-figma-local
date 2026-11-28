const $ = s => document.querySelector(s);
const vals = cls => [...document.querySelectorAll(cls)].filter(c => c.checked).map(c => c.value === 'current' ? 'current' : (isNaN(+c.value) ? c.value : +c.value));

const I18N = {
  es: {
    subtitle: 'Captura páginas como capas editables',
    viewports: 'Viewports',
    currentWidth: 'Ancho actual del navegador',
    theme: 'Tema',
    browserTheme: 'Tema del navegador',
    light: 'Claro',
    dark: 'Oscuro',
    captureFull: 'Capturar página completa',
    captureSel: 'Capturar selección (elige un elemento)',
    footer: 'Hecho by Conexión Digital MM',
    needSelection: 'Elige al menos un viewport y un tema.',
    capturingHint: 'Capturando… (se descargará un archivo .json). Cierra DevTools si da error.',
    done: 'Listo: archivo .json descargado.',
    capturingTitle: 'Capturando…',
    pleaseWait: 'Espera por favor'
  },
  en: {
    subtitle: 'Capture pages as editable layers',
    viewports: 'Viewports',
    currentWidth: 'Current browser width',
    theme: 'Theme',
    browserTheme: 'Browser theme',
    light: 'Light',
    dark: 'Dark',
    captureFull: 'Capture full page',
    captureSel: 'Capture selection (pick an element)',
    footer: 'Made by Conexión Digital MM',
    needSelection: 'Choose at least one viewport and theme.',
    capturingHint: 'Capturing… (a .json file will download). Close DevTools if it errors.',
    done: 'Done: .json file downloaded.',
    capturingTitle: 'Capturing…',
    pleaseWait: 'Please wait'
  }
};

let lang = localStorage.getItem('h2f_lang') || 'es';
let darkMode = localStorage.getItem('h2f_dark') === '1';

function t(k) { return I18N[lang][k]; }

function applyLang() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const k = el.dataset.i18n;
    if (I18N[lang][k]) el.textContent = I18N[lang][k];
  });
  $('#langBtn').textContent = lang === 'es' ? 'EN' : 'ES';
}

function applyTheme() {
  document.body.classList.toggle('dark', darkMode);
  $('#themeIco').innerHTML = darkMode
    ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>'
    : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
}

$('#langBtn').onclick = () => {
  lang = lang === 'es' ? 'en' : 'es';
  localStorage.setItem('h2f_lang', lang);
  applyLang();
};

$('#themeBtn').onclick = () => {
  darkMode = !darkMode;
  localStorage.setItem('h2f_dark', darkMode ? '1' : '0');
  applyTheme();
};

applyLang();
applyTheme();

// ---- progreso circular ----
const CIRC = 2 * Math.PI * 43;
let pct = 0, timer = null;

function setProgress(v) {
  pct = Math.max(0, Math.min(100, Math.round(v)));
  $('#ringFill').style.strokeDashoffset = CIRC * (1 - pct / 100);
  $('#ringPct').textContent = pct + '%';
}

function showLoader() {
  $('#loaderTitle').textContent = t('capturingTitle');
  $('#loaderSub').textContent = t('pleaseWait');
  setProgress(8);
  $('#loader').classList.add('show');
  clearInterval(timer);
  timer = setInterval(() => { if (pct < 92) setProgress(pct + 2); }, 350);
}

function hideLoader() {
  clearInterval(timer);
  timer = null;
  $('#loader').classList.remove('show');
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

$('#full').onclick = async () => {
  const tab = await activeTab();
  const viewports = vals('.vp'), themes = vals('.th');
  if (!viewports.length || !themes.length) { $('#msg').textContent = t('needSelection'); return; }
  $('#msg').textContent = t('capturingHint');
  $('#full').disabled = true;
  $('#sel').disabled = true;
  showLoader();
  chrome.runtime.sendMessage({ type: 'run', tabId: tab.id, viewports, themes }, res => {
    $('#full').disabled = false;
    $('#sel').disabled = false;
    if (!res) { hideLoader(); return; }
    if (res.ok) {
      setProgress(100);
      setTimeout(hideLoader, 300);
      $('#msg').textContent = t('done');
    } else {
      hideLoader();
      $('#msg').textContent = 'Error: ' + res.error;
    }
  });
};

$('#sel').onclick = async () => {
  const tab = await activeTab();
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'pickAndDownload' });
    window.close();
  } catch (e) {
    $('#msg').textContent = 'Error: ' + e.message;
  }
};
