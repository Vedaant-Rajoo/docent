// Only this isolated-world script has extension APIs. The page receives only a copy of the settings.
const refresh = () => chrome.storage.local.get({ enabled: true, autoScroll: true, showDislike: false, cyclePlayerOptions: false })
  .then(settings => document.dispatchEvent(new CustomEvent('docent-settings', { detail: settings })))
  .catch(console.error);
chrome.storage.local.onChanged.addListener(refresh);
document.addEventListener('docent-open-settings', () => chrome.runtime.sendMessage({ type: 'open-options' }).catch(console.error));
document.addEventListener('docent-disable', () => chrome.storage.local.set({ enabled: false }).catch(console.error));
refresh();
