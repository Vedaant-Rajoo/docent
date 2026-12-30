// Only this isolated-world script has extension APIs. The page receives only a copy of the settings.
const defaults = {
  enabled: true, autoScroll: true, showDislike: false, cyclePlayerOptions: false,
  shorts: false, theme: 'match', panel: 'chapters', mini: 'card', theater: true,
  toured: false, dropped: [],
};
// What the page may save. YouTube's own scripts can send the event too, so nothing else is stored.
const savable = {
  shorts: [true, false], theme: ['match', 'light', 'dark'], panel: ['chapters', 'related', 'closed'],
  mini: ['card', 'slim'], theater: [true, false], cyclePlayerOptions: [true, false], toured: [true],
};
// Videos taken off Keep watching: each id with how much of it had been watched.
const isDropped = value => Array.isArray(value) && value.length <= 50 && value.every(entry => /^[\w-]{11}:\d{1,3}$/.test(entry));
const refresh = () => chrome.storage.local.get(defaults)
  .then(settings => document.dispatchEvent(new CustomEvent('docent-settings', { detail: settings })))
  .catch(console.error);
chrome.storage.local.onChanged.addListener(refresh);
// docent.js runs in the main world and may register its listener after the initial storage read finishes.
document.addEventListener('docent-ready', refresh);
document.addEventListener('docent-open-settings', () => chrome.runtime.sendMessage({ type: 'open-options' }).catch(console.error));
document.addEventListener('docent-disable', () => chrome.storage.local.set({ enabled: false }).catch(console.error));
document.addEventListener('docent-save', ({ detail }) => {
  const changes = Object.fromEntries(Object.entries(detail ?? {})
    .filter(([key, value]) => key === 'dropped' ? isDropped(value) : Object.hasOwn(savable, key) && savable[key].includes(value)));
  if (Object.keys(changes).length) chrome.storage.local.set(changes).catch(console.error);
});
refresh();
