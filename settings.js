const defaults = {
  enabled: true, autoScroll: true, showDislike: false, cyclePlayerOptions: false,
  shorts: false, theme: 'match', panel: 'chapters', mini: 'card', theater: true,
};
// Switches hold their setting in checked, selects in value.
const property = key => typeof defaults[key] === 'boolean' ? 'checked' : 'value';
const controls = document.getElementById('controls');
const preferences = document.getElementById('preferences');
const status = document.getElementById('status');
let fadeTimer = 0;
let clearTimer = 0;
const applyTheme = theme => {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
};
const report = (message, error, transient = false) => {
  clearTimeout(fadeTimer);
  clearTimeout(clearTimer);
  if (error) console.error(error);
  status.removeAttribute('data-fading');
  status.toggleAttribute('data-error', Boolean(error));
  if (message) {
    // Clear and reflow so repeated saves re-announce in role="status" and replay the fade-in.
    status.textContent = '';
    void status.offsetWidth;
    status.textContent = message;
  } else {
    status.textContent = '';
  }
  if (transient && message && !error) {
    fadeTimer = setTimeout(() => {
      status.setAttribute('data-fading', '');
      clearTimer = setTimeout(() => {
        status.textContent = '';
        status.removeAttribute('data-fading');
      }, 200);
    }, 2000);
  }
};
const load = async () => {
  const settings = await chrome.storage.local.get(defaults);
  for (const key of Object.keys(defaults)) document.getElementById(key)[property(key)] = settings[key];
  applyTheme(settings.theme);
  preferences.disabled = !settings.enabled;
  controls.disabled = false;
};
controls.addEventListener('change', ({ target }) => {
  if (!(target.id in defaults)) return;
  const value = target[property(target.id)];
  if (target.id === 'theme') applyTheme(value);
  chrome.storage.local.set({ [target.id]: value }).then(() => report('Saved', null, true), error => {
    load().catch(console.error);
    report('Could not save settings. Please try again.', error);
  });
});
// onChanged fires in this page too, so load() also refreshes the form after this page's own saves.
chrome.storage.local.onChanged.addListener(() => load().catch(console.error));
load().then(() => report(''), error => report('Could not load settings. Reopen this page to try again.', error));
