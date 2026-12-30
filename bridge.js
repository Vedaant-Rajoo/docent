// Only this isolated-world script has extension APIs. The page receives only a copy of the settings.
const defaults = {
  enabled: true, autoScroll: true, showDislike: false, cyclePlayerOptions: false,
  shorts: false, theme: 'match', panel: 'chapters', mini: 'card', theater: true,
};
// What the page may save. YouTube's own scripts can send the event too, so nothing else is stored.
const savable = {
  shorts: [true, false], theme: ['match', 'light', 'dark'], panel: ['chapters', 'related', 'closed'],
  mini: ['card', 'slim'], theater: [true, false],
};
const refresh = () => chrome.storage.local.get(defaults)
  .then(settings => document.dispatchEvent(new CustomEvent('docent-settings', { detail: settings })))
  .catch(console.error);
chrome.storage.local.onChanged.addListener(refresh);
document.addEventListener('docent-open-settings', () => chrome.runtime.sendMessage({ type: 'open-options' }).catch(console.error));
document.addEventListener('docent-disable', () => chrome.storage.local.set({ enabled: false }).catch(console.error));
document.addEventListener('docent-save', ({ detail }) => {
  const changes = Object.fromEntries(Object.entries(detail ?? {})
    .filter(([key, value]) => Object.hasOwn(savable, key) && savable[key].includes(value)));
  if (Object.keys(changes).length) chrome.storage.local.set(changes).catch(console.error);
});
refresh();
