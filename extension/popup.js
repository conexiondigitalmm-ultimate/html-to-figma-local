const $ = s => document.querySelector(s);
const vals = cls => [...document.querySelectorAll(cls)].filter(c => c.checked).map(c => c.value === 'current' ? 'current' : (isNaN(+c.value) ? c.value : +c.value));

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

$('#full').onclick = async () => {
  const tab = await activeTab();
  const viewports = vals('.vp'), themes = vals('.th');
  if (!viewports.length || !themes.length) { $('#msg').textContent = 'Elige al menos un viewport y un tema.'; return; }
  $('#msg').textContent = 'Capturando… (se descargará un archivo .json). Cierra DevTools si da error.';
  chrome.runtime.sendMessage({ type: 'run', tabId: tab.id, viewports, themes }, res => {
    if (!res) return;
    $('#msg').textContent = res.ok ? 'Listo: archivo descargado.' : 'Error: ' + res.error;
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
