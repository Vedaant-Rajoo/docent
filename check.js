// Self-check with Node's stdlib and a stub DOM: node check.js (Node 26).
// It does not replace visual checks against YouTube.
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const { setImmediate } = require('node:timers/promises');

const node = () => ({ dataset: {}, children: [], get firstChild() { return this.children[0]; }, setAttribute(key, value) { this[key] = value; }, append(...children) {
  for (const child of children) {
    if (typeof child === 'string') { this.textContent = child; continue; }
    if (this.children.length) this.children.at(-1).nextSibling = child;
    this.children.push(Object.assign(child, { parentNode: this, previousSibling: this.children.at(-1) }));
  }
} });
const { subscriptions, unfinished } = vm.runInNewContext(`${fs.readFileSync(`${__dirname}/docent.js`, 'utf8')}\n({ subscriptions, unfinished })`, {
  document: { createElement: node, addEventListener() {} },
  addEventListener() {},
  MutationObserver: class { observe() {} },
});

const channel = (browseId, name, presentationStyle = 'GUIDE_ENTRY_PRESENTATION_STYLE_NONE') => ({ guideEntryRenderer: {
  navigationEndpoint: { browseEndpoint: { browseId } },
  thumbnail: { thumbnails: [{ url: `https://yt3.ggpht.com/${browseId}` }] },
  formattedTitle: { simpleText: name },
  presentationStyle,
} });
const guide = { items: [
  { guideSectionRenderer: { items: [channel('UCyou', 'Your channel')] } },
  { guideSubscriptionsSectionRenderer: { items: [
    channel('UCa', 'A', 'GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT'),
    { guideCollapsibleEntryRenderer: { expandableItems: [
      channel('UCb', 'B'),
      { guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: 'FEchannels' } }, formattedTitle: { simpleText: 'All subscriptions' } } },
    ] } },
  ] } },
] };

// deepStrictEqual rejects the vm realm's Array prototype, so Array.from copies the result into this realm.
const links = Array.from(subscriptions(guide), link => [link.title, link.href, link.className, link.children[0].src]);
assert.deepStrictEqual(links, [
  ['A', '/channel/UCa/videos', 'docent-channel docent-new', 'https://yt3.ggpht.com/UCa'],
  ['B', '/channel/UCb/videos', 'docent-channel', 'https://yt3.ggpht.com/UCb'],
]);
assert.strictEqual(subscriptions(null).length, 0);

// Keep watching reads both of the history page's renderers and skips finished, unstarted, live and repeated videos.
const oldVideo = (videoId, length, percentDurationWatched) => ({ videoRenderer: {
  videoId, title: { runs: [{ text: `Old ${videoId}` }] }, lengthText: length && { simpleText: length },
  thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: {} }, percentDurationWatched && { thumbnailOverlayResumePlaybackRenderer: { percentDurationWatched } }],
} });
const newVideo = (contentId, text, startPercent, contentType = 'LOCKUP_CONTENT_TYPE_VIDEO') => ({ lockupViewModel: {
  contentId, contentType, metadata: { lockupMetadataViewModel: { title: { content: `New ${contentId}` } } },
  contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: {
    badges: [{ thumbnailBadgeViewModel: { text } }], progressBar: { thumbnailOverlayProgressBarViewModel: { startPercent } },
  } }] } },
} });
const resume = (...contents) => JSON.parse(JSON.stringify(unfinished({ contents: [{ itemSectionRenderer: { contents } }] })));
assert.deepStrictEqual(resume(oldVideo('a', '26:30', 28), newVideo('b', '3:00:00', 50), oldVideo('a', '26:30', 28)), [
  { id: 'a', title: 'Old a', percent: 28, left: '19 min left', start: 445 },
  { id: 'b', title: 'New b', percent: 50, left: '1 hr 30 min left', start: 5400 },
]);
assert.deepStrictEqual(resume(oldVideo('done', '10:00', 100), oldVideo('new', '10:00'), oldVideo('live', undefined, 40), newVideo('live', 'LIVE', 40), newVideo('list', '10:00', 40, 'LOCKUP_CONTENT_TYPE_PLAYLIST')), []);
assert.strictEqual(resume(...['a', 'b', 'c', 'd'].map(id => oldVideo(id, '10:00', 50))).length, 4);
assert.strictEqual(unfinished(null).length, 0);

const signal = () => {
  const listeners = [];
  return { addListener: listener => listeners.push(listener), fire: (...args) => listeners.forEach(listener => listener(...args)) };
};

// deepStrictEqual compares prototypes, and the scripts under test run in realms of their own.
const plain = value => JSON.parse(JSON.stringify(value));

async function check() {
  const values = {};
  const writes = [];
  const onChanged = signal();
  const local = {
    onChanged,
    get: async defaults => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, key in values ? values[key] : value])),
    set: async changes => {
      const changed = Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, { oldValue: values[key], newValue: value }]));
      Object.assign(values, changes);
      writes.push(changes);
      onChanged.fire(changed, 'local');
    },
  };
  const badge = {};
  let optionsOpened = 0;
  const chrome = {
    storage: { local },
    action: {
      onClicked: signal(),
      setTitle: async ({ title }) => { badge.title = title; },
      setBadgeText: async ({ text }) => { badge.text = text; },
      setBadgeBackgroundColor: async () => {},
    },
    runtime: {
      onMessage: signal(),
      openOptionsPage: async () => { optionsOpened++; },
      sendMessage: async message => { chrome.runtime.onMessage.fire(message); },
    },
  };
  const background = vm.createContext({ chrome, console });
  vm.runInContext(fs.readFileSync(`${__dirname}/background.js`, 'utf8'), background);
  await setImmediate();
  assert.strictEqual(badge.title, 'Disable Docent');
  assert.strictEqual(badge.text, '');

  // A click turns off globally. Two rapid clicks must both count. The second must not read the same
  // stale value as the first.
  chrome.action.onClicked.fire();
  await vm.runInContext('toggles', background);
  assert.strictEqual(badge.text, 'OFF');
  chrome.action.onClicked.fire();
  chrome.action.onClicked.fire();
  await vm.runInContext('toggles', background);
  assert.deepStrictEqual(writes.map(write => write.enabled), [false, true, false]);

  const document = new EventTarget();
  const received = [];
  document.addEventListener('docent-settings', event => received.push(event.detail));
  vm.runInNewContext(fs.readFileSync(`${__dirname}/bridge.js`, 'utf8'), { chrome, document, CustomEvent, console });
  await setImmediate();
  const added = { shorts: false, theme: 'match', panel: 'chapters', mini: 'card', theater: true };
  const kept = { toured: false, dropped: [] };
  assert.deepStrictEqual(plain(received.at(-1)), { enabled: false, autoScroll: true, showDislike: false, cyclePlayerOptions: false, ...added, ...kept });
  await local.set({ enabled: true, autoScroll: false, showDislike: false });
  await setImmediate();
  assert.deepStrictEqual(plain(received.at(-1)), { enabled: true, autoScroll: false, showDislike: false, cyclePlayerOptions: false, ...added, ...kept });
  document.dispatchEvent(new Event('docent-open-settings'));
  assert.strictEqual(optionsOpened, 1);
  document.dispatchEvent(new Event('docent-disable'));
  await setImmediate();
  assert.strictEqual(received.at(-1).enabled, false, 'the account menu turns Docent off everywhere');
  await local.set({ enabled: true });
  await setImmediate();
  // The settings dialog saves through the bridge, which stores only the choices it knows.
  const save = async detail => {
    document.dispatchEvent(new CustomEvent('docent-save', { detail }));
    await setImmediate();
  };
  for (const [key, ...choices] of [['shorts', true, false], ['theme', 'light', 'dark', 'match'], ['panel', 'related', 'closed', 'chapters'], ['mini', 'slim', 'card'], ['theater', false, true]]) {
    for (const choice of choices) {
      await save({ [key]: choice });
      assert.strictEqual(received.at(-1)[key], choice, `the dialog saves ${key}: ${choice}`);
    }
  }
  const written = writes.length;
  for (const detail of [null, undefined, 'dark', {}, { shorts: 'true' }, { theme: 'blue' }, { panel: null }, { theater: 1 }, { enabled: false }, { toString: true }, { other: true }, { toured: false }, { dropped: 'aZjYr87r1b8:50' }, { dropped: ['../x:1'] }, { dropped: Array(51).fill('aZjYr87r1b8:50') }]) await save(detail);
  assert.strictEqual(writes.length, written, 'the page cannot store other keys or values');
  await save({ mini: 'slim', theme: 'blue', enabled: false });
  assert.deepStrictEqual({ ...writes.at(-1) }, { mini: 'slim' }, 'valid choices are kept without the rest');
  await save({ mini: 'card' });
  await save({ toured: true, dropped: ['aZjYr87r1b8:50'] });
  assert.deepStrictEqual(plain([received.at(-1).toured, received.at(-1).dropped]), [true, ['aZjYr87r1b8:50']]);

  const attributes = new Set(['dark', 'data-docent', 'data-docent-watch']);
  let removed = 0;
  let resized = 0;
  const page = new EventTarget();
  page.documentElement = {
    dataset: { docentPanel: 'native' }, hasAttribute: key => attributes.has(key),
    toggleAttribute: (key, on) => on ? attributes.add(key) : attributes.delete(key),
  };
  page.querySelectorAll = selector => selector === '[data-docent-node]' ? [{ remove() { removed++; } }] : [];
  const observers = [], frames = [], fetched = [];
  let historyPage = '';
  const main = vm.createContext({
    document: page, Event, URLSearchParams, location: { pathname: '/watch' }, clearTimeout,
    Option: class { constructor(text, value) { this.textContent = text; this.value = String(value); } get text() { return this.textContent; } },
    addEventListener() {}, dispatchEvent() { resized++; }, navigator: { platform: 'MacIntel', onLine: true }, setInterval() {}, clearInterval() {},
    // Docent catches its own failures and pauses. Here they fail the check.
    console: { error: (_, error) => { throw error; } },
    fetch: async url => { fetched.push(url); return { text: async () => historyPage }; },
    requestAnimationFrame: callback => frames.push(callback),
    getComputedStyle: () => ({ overflowY: 'auto' }),
    MutationObserver: class { constructor(callback) { this.callback = (records = []) => callback(records); observers.push(this); } observe(target) { this.target = target; this.connected = true; } disconnect() { this.connected = false; } takeRecords() { return []; } },
    CustomEvent, setTimeout() {},
  });
  vm.runInContext(fs.readFileSync(`${__dirname}/docent.js`, 'utf8'), main);
  for (const detail of ['broken', null, { enabled: 'false', autoScroll: true }, { enabled: false, autoScroll: 'true' }, { enabled: true }]) {
    page.dispatchEvent(new CustomEvent('docent-settings', { detail }));
  }
  assert.strictEqual(removed, 0, 'malformed settings must not change the page');
  page.dispatchEvent(new CustomEvent('docent-settings', { detail: { enabled: false, autoScroll: true } }));
  assert.strictEqual(attributes.has('data-docent'), false);
  assert.strictEqual(attributes.has('data-docent-watch'), false);
  assert.strictEqual(page.documentElement.dataset.docentPanel, undefined);
  assert.strictEqual(removed, 1);
  assert.strictEqual(resized, 1);

  // Home has no player or watch metadata.
  const created = [];
  // Moves an element under a parent, as the DOM does: an element has one place at a time.
  const place = (parent, element, index = parent.children.length) => {
    const siblings = element.parentNode?.children;
    if (siblings?.includes(element)) siblings.splice(siblings.indexOf(element), 1);
    parent.children.splice(Math.min(index, parent.children.length), 0, element);
    element.parentNode = parent;
  };
  let optionWrites = 0;
  page.createElement = tag => {
    const element = node();
    element.tagName = tag.toUpperCase();
    element.hidden = false;
    element.showModal = () => { element.open = true; };
    element.close = () => { element.open = false; element.onclose?.(); };
    element.toggleAttribute = () => {};
    const descend = (each, found = []) => { for (const child of each.children ?? []) { found.push(child); descend(child, found); } return found; };
    element.querySelectorAll = selector => descend(element).filter(child => child.tagName === selector.toUpperCase());
    element.addEventListener = () => {};
    element.style = {};
    element.contains = other => element === other || element.children.some(child => child.contains?.(other));
    element.prepend = child => place(element, child, 0);
    element.replaceChildren = (...children) => { element.children = []; element.append(...children); };
    element.isConnected = true;
    element.checkVisibility = () => element.isConnected;
    element.focus = () => { page.activeElement = element; };
    element.blur = () => { if (page.activeElement === element) page.activeElement = page.body; };
    element.remove = () => {
      element.isConnected = false;
      created.splice(created.indexOf(element), 1);
      const siblings = element.parentNode?.children;
      if (siblings?.includes(element)) siblings.splice(siblings.indexOf(element), 1);
    };
    element.after = (...elements) => elements.forEach((next, offset) => place(element.parentNode, next, element.parentNode.children.indexOf(element) + 1 + offset));
    if (tag === 'select') {
      element.selectedIndex = -1;
      Object.defineProperties(element, {
        options: { get: () => element.children },
        value: { get: () => element.children[element.selectedIndex]?.value ?? '', set: value => { element.selectedIndex = element.children.findIndex(option => option.value === String(value)); } },
      });
      element.replaceChildren = (...options) => { element.children = options; element.selectedIndex = options.length ? 0 : -1; optionWrites++; };
    }
    created.push(element);
    return element;
  };
  page.createElementNS = (_, tag) => page.createElement(tag);
  page.body = page.createElement('body');
  created.length = 0;
  const masthead = node(), pageManager = { children: [], prepend: child => place(pageManager, child, 0) };
  const shellNode = selector => ({ 'ytd-masthead': masthead, 'ytd-page-manager': pageManager })[selector]
    ?? (selector.startsWith('#docent-') ? created.find(element => element.id === selector.slice(1)) : null);
  page.querySelector = selector => shellNode(selector) ?? null;
  page.querySelectorAll = selector => selector === '[data-docent-node]' ? created.filter(element => 'docentNode' in element.dataset) : [];
  const byId = id => created.find(element => element.id === id);
  const navigate = (pathname, search = '') => {
    Object.assign(main.location, { pathname, search });
    page.dispatchEvent(new Event('yt-navigate-finish'));
  };
  const tabStates = id => byId(id).children.map(tab => [tab.textContent, tab.href, tab.ariaCurrent]);
  Object.assign(main.location, { pathname: '/', search: '' });
  historyPage = `<script>var ytInitialData = ${JSON.stringify({ contents: [oldVideo('resume', '10:00', 50)] })};</script>`;
  const setPage = (enabled, cyclePlayerOptions = false) => page.dispatchEvent(new CustomEvent('docent-settings', { detail: { enabled, autoScroll: true, cyclePlayerOptions } }));
  setPage(true);
  assert.strictEqual(attributes.has('data-docent'), true);
  assert.strictEqual(attributes.has('data-docent-watch'), false);
  assert.deepStrictEqual(tabStates('docent-nav'), [['Home', '/', 'page'], ['Following', '/feed/subscriptions', null], ['Library', '/feed/history', null]]);
  assert.strictEqual(byId('docent-tabs'), undefined, 'the video tabs belong to watch pages');
  assert.deepStrictEqual(byId('docent-keep').children.map(card => card.className), Array(3).fill('docent-keep-bone'), 'Keep watching holds its place while the history loads');
  await setImmediate();
  assert.strictEqual(byId('docent-top').hidden, false);
  assert.strictEqual(byId('docent-start').hidden, true, 'a feed needs no introduction');
  const keepLinks = () => byId('docent-keep').children.map(card => card.children[0].href);
  assert.deepStrictEqual(keepLinks(), ['/watch?v=resume&t=300s']);
  // A video taken off the row stays off until it has been watched further, unless that is undone.
  const drops = [];
  page.addEventListener('docent-save', event => { if (event.detail.dropped) drops.push([...event.detail.dropped]); });
  byId('docent-keep').children[0].children[1].onclick({ detail: 1 });
  assert.deepStrictEqual([keepLinks(), byId('docent-top').hidden, byId('docent-toast').textContent], [[], true, 'Removed from Keep watching']);
  byId('docent-toast').children[0].onclick();
  assert.deepStrictEqual([keepLinks(), byId('docent-top').hidden], [['/watch?v=resume&t=300s'], false]);
  assert.deepStrictEqual(drops, [['resume:50'], []]);
  page.dispatchEvent(new Event('yt-navigate-finish'));
  assert.deepStrictEqual(fetched, ['/feed/history'], 'the history is read once until a video opens');

  // Docent's links open pages inside YouTube's app, and load the address if YouTube ignores that.
  const app = { children: [], dispatchEvent: event => { app.asked = event; if (app.answers) page.dispatchEvent(new Event('yt-navigate-start')); } };
  const later = [], loaded = [];
  main.setTimeout = callback => later.push(callback);
  main.location.assign = path => loaded.push(path);
  page.querySelector = selector => selector === 'ytd-app' ? app : shellNode(selector) ?? null;
  app.answers = true;
  let prevented = false;
  byId('docent-logo').onclick({ preventDefault: () => { prevented = true; } });
  later.shift()();
  assert.strictEqual(prevented, true, 'an in-app navigation replaces the page load');
  assert.strictEqual(app.asked.type, 'yt-navigate');
  assert.strictEqual(app.asked.detail.endpoint.browseEndpoint.browseId, 'FEwhat_to_watch');
  byId('docent-logo').onclick({ metaKey: true, preventDefault: () => assert.fail('a modified click keeps the link') });
  assert.strictEqual(loaded.length, 0);
  app.answers = false;
  byId('docent-nav').children[1].onclick({ preventDefault() {} });
  later.shift()();
  assert.deepStrictEqual(loaded, ['/feed/subscriptions']);

  // Leaving a playing video by a link opens YouTube's mini player, whose own command goes to another page.
  main.location.pathname = '/watch';
  let playerState = 1, commands = 0, reached;
  const leave = url => {
    reached = undefined;
    page.dispatchEvent(new CustomEvent('yt-navigate', { detail: { endpoint: { commandMetadata: { webCommandMetadata: { url } } } } }));
    return reached;
  };
  page.addEventListener('yt-navigate', event => { reached = event.detail.endpoint.commandMetadata.webCommandMetadata.url; });
  const leavingWatch = { dispatchEvent: () => { commands++; leave('/'); } };
  page.querySelector = selector => selector === 'ytd-watch-flexy' ? leavingWatch : selector === '#movie_player' ? { getPlayerState: () => playerState } : shellNode(selector) ?? null;
  assert.strictEqual(leave('/results?search_query=x'), '/results?search_query=x', 'the link keeps its page');
  assert.strictEqual(commands, 1);
  leave('/watch?v=next');
  playerState = 2;
  leave('/feed/history');
  assert.strictEqual(commands, 1, 'another video or a paused one opens no mini player');
  main.location.pathname = '/';
  // Closing it says where the video went and offers it again, unless there is nothing to resume.
  let closed = 0, minute = 5;
  const miniPlayer = { getVideoData: () => ({ video_id: 'left' }), getCurrentTime: () => minute * 60, getDuration: () => 600 };
  page.querySelector = selector => selector === '#movie_player' ? miniPlayer : selector.endsWith('.ytp-miniplayer-close-button') ? { click: () => closed++ }
    : selector === 'ytd-app' ? app : shellNode(selector) ?? null;
  vm.runInContext('closeMini()', main);
  const toast = byId('docent-toast');
  assert.strictEqual(toast.textContent, 'Saved to Keep watching');
  toast.children[0].onclick();
  assert.strictEqual(byId('docent-toast'), undefined);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(app.asked.detail.endpoint.watchEndpoint)), { videoId: 'left', startTimeSeconds: 300 });
  minute = 10;
  vm.runInContext('closeMini()', main);
  assert.strictEqual(byId('docent-toast'), undefined, 'a finished video is not kept');
  assert.strictEqual(closed, 2);
  page.querySelector = selector => shellNode(selector) ?? null;

  // The settings dialog shows what is saved, and asks the bridge to save choices.
  const saved = [];
  page.addEventListener('docent-save', event => saved.push(JSON.parse(JSON.stringify(event.detail))));
  const configure = (extra = {}) => page.dispatchEvent(new CustomEvent('docent-settings', { detail: { enabled: true, autoScroll: true, shorts: false, theme: 'match', panel: 'chapters', mini: 'card', theater: true, ...extra } }));
  configure();
  const dialog = byId('docent-settings');
  byId('docent-menu').children.find(entry => entry.textContent === 'Docent settings').onclick({ detail: 1 });
  assert.strictEqual(dialog.open, true);
  const buttons = () => dialog.querySelectorAll('button');
  const chosen = () => buttons().filter(button => button.ariaPressed === 'true' || button.ariaChecked === 'true').map(button => button.textContent ?? button.ariaLabel);
  assert.deepStrictEqual(chosen(), ['Match YouTube', 'Chapters', 'Card', 'Remember theater mode']);
  buttons().find(button => button.textContent === 'Light').onclick();
  buttons().find(button => button.ariaLabel === 'Shorts on Home').onclick();
  assert.deepStrictEqual(saved, [{ theme: 'light' }, { shorts: true }]);
  configure({ theme: 'light', shorts: true, mini: 'slim' });
  assert.deepStrictEqual(chosen(), ['Shorts on Home', 'Light', 'Chapters', 'Slim bar', 'Remember theater mode']);
  assert.strictEqual(byId('docent-settings'), dialog, 'a saved choice keeps the dialog open');
  assert.strictEqual(attributes.has('dark'), false, 'the light theme overrides YouTube\'s');
  assert.strictEqual(attributes.has('light'), true);
  assert.strictEqual(attributes.has('data-docent-shorts'), true);
  assert.strictEqual(page.documentElement.dataset.docentMini, 'slim');
  configure();
  assert.strictEqual(attributes.has('dark'), true, 'Match YouTube gives its theme back');
  assert.strictEqual(attributes.has('light'), false);
  attributes.delete('dark');
  observers.find(observer => observer.target === page.documentElement).callback();
  configure({ theme: 'dark' });
  assert.strictEqual(attributes.has('dark'), true);
  configure();
  assert.strictEqual(attributes.has('dark'), false, 'a change made in YouTube is followed');
  attributes.add('dark');
  observers.find(observer => observer.target === page.documentElement).callback();
  dialog.close();

  // The account menu opens from its button, and closes from outside or after a choice.
  const account = byId('docent-account'), menuPanel = byId('docent-menu');
  const press = inside => {
    const event = new Event('pointerdown');
    Object.defineProperty(event, 'target', { value: { closest: () => inside ? {} : null } });
    page.dispatchEvent(event);
  };
  assert.strictEqual(menuPanel.hidden, true);
  account.onclick();
  assert.deepStrictEqual([menuPanel.hidden, account.ariaExpanded], [false, 'true']);
  press(true);
  assert.strictEqual(menuPanel.hidden, false);
  press(false);
  assert.deepStrictEqual([menuPanel.hidden, account.ariaExpanded], [true, 'false']);
  account.onclick();
  const asked = [];
  for (const type of ['docent-open-settings', 'docent-disable']) page.addEventListener(type, () => asked.push(type));
  buttons().find(button => button.textContent === 'More settings').onclick();
  menuPanel.children.find(entry => entry.textContent === 'Show the original YouTube').onclick({ detail: 1 });
  assert.strictEqual(menuPanel.hidden, true, 'choosing an entry closes the menu');
  assert.deepStrictEqual(asked, ['docent-open-settings', 'docent-disable']);

  // What moved shows once, on Home, and closing it any way is enough.
  configure({ toured: false });
  navigate('/feed/history');
  assert.strictEqual(byId('docent-tour').open, undefined);
  navigate('/');
  assert.strictEqual(byId('docent-tour').open, true);
  byId('docent-tour').close();
  assert.deepStrictEqual(saved.at(-1), { toured: true });
  navigate('/');
  assert.strictEqual(byId('docent-tour').open, undefined);
  configure();

  // A page YouTube has changed shows as YouTube made it, under a note.
  vm.runInContext('pause()', main);
  assert.deepStrictEqual([attributes.has('data-docent'), attributes.has('data-docent-paused'), byId('docent-top'), byId('docent-paused').children[0].children[0].textContent], [true, true, undefined, 'Docent is paused here']);
  byId('docent-paused').children[1].children[1].onclick();
  assert.deepStrictEqual([attributes.has('data-docent-paused'), byId('docent-paused')], [false, undefined]);

  // Why a video cannot play, from YouTube's own answer.
  const reason = playabilityStatus => { main.blockedCase = { hasAttribute: () => true, playerData: { playabilityStatus } }; return vm.runInContext('blockedBy(blockedCase)', main); };
  assert.deepStrictEqual([
    { status: 'ERROR', reason: 'This video is unavailable' }, { status: 'LOGIN_REQUIRED', reason: 'Private video' }, { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age', desktopLegacyAgeGateReason: 1 },
    { status: 'UNPLAYABLE', reason: 'Join this channel to get access to members-only content like this video.' }, { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' }, { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' },
  ].map(reason), ['removed', 'private', 'age', 'members', undefined, undefined]);

  // What plays next: the playlist's next video, or the one YouTube picked, with the words from its card.
  const next = contents => { main.nextCase = { contents: { twoColumnWatchNextResults: contents } }; return JSON.parse(JSON.stringify(vm.runInContext('upNext(nextCase)', main) ?? null)); };
  const listed = (videoId, selected) => ({ playlistPanelVideoRenderer: { videoId, selected, title: { simpleText: videoId }, lengthText: { simpleText: '1:00' }, shortBylineText: { runs: [{ text: 'C' }] } } });
  assert.deepStrictEqual(next({ playlist: { playlist: { contents: [listed('a', true), listed('b')] } } }), { id: 'b', title: 'b', about: ['C', '1:00'] });
  assert.strictEqual(next({ playlist: { playlist: { contents: [listed('a'), listed('b', true)] } } }), null);
  const picked = newVideo('n', '9:02', 0);
  picked.lockupViewModel.metadata.lockupMetadataViewModel.metadata = { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: 'Channel' } }] }] } };
  assert.deepStrictEqual(next({ autoplay: { autoplay: { sets: [{ autoplayVideo: { watchEndpoint: { videoId: 'n' } } }] } }, secondaryResults: { results: [newVideo('m', '1:00', 0), picked] } }), { id: 'n', title: 'New n', about: ['Channel', '9:02'] });
  assert.strictEqual(next({}), null);

  navigate('/feed/channels');
  assert.strictEqual(tabStates('docent-nav')[1][2], 'page', 'All channels belongs to Following');
  assert.ok(byId('docent-find'));
  assert.strictEqual(attributes.has('data-docent-channels'), true);
  navigate('/feed/subscriptions');
  assert.strictEqual(attributes.has('data-docent-channels'), false);
  assert.strictEqual(tabStates('docent-nav')[1][2], 'page');
  assert.ok(byId('docent-subscriptions'), 'channels sit above Following');
  navigate('/playlist', '?list=WL&si=x');
  assert.strictEqual(tabStates('docent-nav')[2][2], 'page', 'Watch later belongs to Library');
  assert.deepStrictEqual(tabStates('docent-library').map(([label,, current]) => [label, current]), [['History', null], ['Watch later', 'page'], ['Playlists', null], ['Liked', null]]);
  navigate('/playlist', '?list=PLother');
  assert.strictEqual(byId('docent-library'), undefined, 'other playlists are not the library');
  main.ytcfg = { get: () => false };
  navigate('/');
  assert.strictEqual(byId('docent-keep'), undefined, 'signed out, there is no history to resume');
  assert.ok(byId('docent-sign-in'));
  assert.deepStrictEqual(byId('docent-menu').children.map(entry => entry.textContent), ['Docent settings', 'Keyboard shortcuts', 'Show the original YouTube']);
  assert.strictEqual(attributes.has('data-docent-gate'), false);
  navigate('/feed/history');
  assert.deepStrictEqual([attributes.has('data-docent-gate'), byId('docent-start').hidden, byId('docent-start').children[0].textContent], [true, false, 'Pick up where you left off']);
  navigate('/');
  delete main.ytcfg;
  setPage(false);
  assert.strictEqual(created.filter(element => 'docentNode' in element.dataset).length, 0);

  // Native actions own the shared column, including panels Docent has never heard of.
  const panels = { children: [], before: element => { panels.previousSibling = element; }, querySelectorAll: () => panels.children.filter(panel => panel.hasAttribute('data-docent-native')) };
  const makePanel = id => {
    const attributes = new Map([['target-id', id], ['visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN']]);
    const panel = {
      parentElement: panels, isConnected: true,
      getAttribute: key => attributes.get(key) ?? null, hasAttribute: key => attributes.has(key),
      setAttribute: (key, value) => attributes.set(key, value), removeAttribute: key => attributes.delete(key),
      closest: () => panel, querySelector: () => null, contains: element => element === panel,
    };
    panels.children.push(panel);
    return panel;
  };
  const chapters = makePanel('engagement-panel-macro-markers-description-chapters');
  const comments = makePanel('engagement-panel-comments-section');
  const ask = makePanel('PAyouchat');
  const transcript = makePanel('PAmodern_transcript_view');
  const other = makePanel('unrecognized-native-panel');
  const ads = makePanel('engagement-panel-ads');
  ads.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
  const watch = new EventTarget();
  let videoId = 'native-panel-test', dataVideoId, chatInfo, dataPanels = [], theater = false, sizeClicks = 0, chat, playlist, chatCollapsed = true, chatRequests = 0;
  const cards = ['WATCH_UI_TEASER_TYPE_LIVE_CHAT', 'WATCH_UI_TEASER_TYPE_CHAPTERS'].map(teaserType => {
    const attributes = new Set();
    return {
      data: { teaserType }, hasAttribute: key => attributes.has(key),
      toggleAttribute: (key, on) => on ? attributes.add(key) : attributes.delete(key),
      removeAttribute: key => attributes.delete(key),
    };
  });
  Object.defineProperty(watch, 'data', { get: () => ({
    currentVideoEndpoint: { watchEndpoint: { videoId: dataVideoId ?? videoId } },
    contents: { twoColumnWatchNextResults: { conversationBar: chatInfo ? { liveChatRenderer: chatInfo } : undefined } },
    engagementPanels: dataPanels.map(targetId => ({ engagementPanelSectionListRenderer: { targetId } })),
  }) });
  const chatFocus = { focus: () => { page.activeElement = chatFocus; } };
  const chatContainer = {
    contains: element => element === chatFocus,
    querySelector: () => chat ? chatFocus : null,
  };
  const trigger = {
    checkVisibility: () => true, focus: () => { page.activeElement = trigger; },
    closest: selector => selector === '#secondary' ? null : trigger,
  };
  const related = {
    children: [], prepend: child => related.children.unshift(child),
    contains: element => related.children.some(child => child.contains(element)),
  };
  const autonav = { on: true, getAttribute: () => String(autonav.on), click: () => { autonav.on = !autonav.on; } };
  let transcriptOpener = null, chapterTitle = null, pageComments = null;
  // YouTube's player: the right-hand controls Docent joins and the API its pickers read.
  const makePlayer = () => {
    const controls = { children: ['ytp-autonav-toggle', 'ytp-subtitles-button', 'ytp-settings-button'].map(className => ({ className })) };
    controls.contains = element => controls.children.includes(element);
    controls.insertBefore = (element, before) => place(controls, element, before ? controls.children.indexOf(before) : undefined);
    controls.querySelector = selector => controls.children.find(child => selector === `:scope > .${child.className}`) ?? null;
    const player = {
      controls, listeners: [], rate: 1, rates: [0.25, 0.5, 1, 1.5, 2], preferred: 'auto', playing: 'hd1080',
      qualities: [{ quality: 'hd2160', qualityLabel: '2160p', isPlayable: false }, { quality: 'hd1080', qualityLabel: '1080p', isPlayable: true }, { quality: 'hd720', qualityLabel: '720p', isPlayable: true }],
      querySelector: selector => selector === '.ytp-right-controls-left' ? controls : null,
      addEventListener: (type, listener) => player.listeners.push([type, listener]),
      focus() {},
      getPlaybackRate: () => player.rate, setPlaybackRate: rate => { player.rate = rate; }, getAvailablePlaybackRates: () => player.rates,
      getAvailableQualityData: () => player.qualities, getPreferredQuality: () => player.preferred, getPlaybackQuality: () => player.playing,
      getPlaybackQualityLabel: () => player.qualities.find(option => option.quality === player.playing)?.qualityLabel ?? '',
      setPlaybackQualityRange: quality => { player.preferred = quality; },
      togglePictureInPicture: () => { player.pip = !player.pip; },
    };
    return player;
  };
  let player = makePlayer();
  const bar = () => player.controls.children.map(child => child.children?.[1]?.id || child.className);
  const fullBar = ['ytp-autonav-toggle', 'ytp-subtitles-button', 'docent-speed', 'ytp-button docent-live', 'docent-quality', 'ytp-button docent-pip', 'ytp-settings-button'];
  page.pictureInPictureEnabled = true;
  watch.getAttribute = key => key === 'video-id' ? videoId : null;
  watch.hasAttribute = key => key === 'theater' && theater;
  // The row of buttons under the video, which YouTube can render again.
  let actions = page.createElement('div');
  watch.contains = element => element === trigger || Boolean(byId('docent-tabs')?.contains(element));
  watch.querySelector = selector => {
    if (selector === '#panels') return panels;
    if (selector === 'ytd-watch-metadata #actions') return actions;
    if (selector === '.ytp-size-button') return { click: () => { sizeClicks++; theater = !theater; } };
    if (selector === '#chat-container') return chatInfo ? chatContainer : null;
    if (selector === '#chat-container ytd-live-chat-frame') return chat;
    if (selector === '#playlist:not([hidden])') return playlist;
    if (selector.startsWith('#panels > [target-id=')) return panels.children.find(panel => panel.isConnected && selector.includes(`"${panel.getAttribute('target-id')}"`)) ?? null;
    if (selector === '.ytp-autonav-toggle-button') return autonav;
    if (selector === 'ytd-video-description-transcript-section-renderer button') return transcriptOpener;
    if (selector.includes('ytp-chapter-title')) return chapterTitle;
    if (selector === 'ytd-comments#comments:not([hidden])') return pageComments;
    if (selector === '#related') return related;
    return null;
  };
  watch.querySelectorAll = selector => selector === 'ytd-watch-metadata yt-carousel-item-view-model' ? cards
    : selector === '[data-docent-chat-entry]' ? cards.filter(card => card.hasAttribute('data-docent-chat-entry'))
    : panels.children.filter(panel => panel.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
  page.querySelector = selector => {
    if (selector === 'ytd-watch-flexy') return watch;
    if (selector === '#panels > [data-docent-native]') return panels.querySelectorAll()[0] ?? null;
    if (selector === '.ytp-size-button') assert.fail('theater is the viewer\'s choice');
    if (selector === '#movie_player') return player;
    return shellNode(selector) ?? null;
  };
  page.querySelectorAll = selector => selector === '[data-docent-node]' ? created.filter(element => 'docentNode' in element.dataset) : [];
  main.location.pathname = '/watch';
  main.location.search = `?v=${videoId}`;
  const notify = (panel, visibility = 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED') => {
    panel.setAttribute('visibility', visibility);
    const event = new CustomEvent('yt-action', { detail: { actionName: 'yt-engagement-panel-visible-changed', args: [panel.data, visibility] } });
    Object.defineProperty(event, 'target', { value: panel });
    watch.dispatchEvent(event);
  };
  const notifyChat = (collapsed, target = chat) => {
    if (target === chat) chatCollapsed = collapsed;
    const event = new CustomEvent('yt-chat-collapsed-changed', { detail: collapsed });
    Object.defineProperty(event, 'target', { value: target });
    watch.dispatchEvent(event);
  };
  watch.toggleLiveChatPanel = collapsed => {
    chatRequests++;
    if (chat) notifyChat(collapsed);
  };
  Object.defineProperty(actions, 'firstElementChild', { get: () => actions.children[0] ?? null });
  const timers = [];
  // The check on whether the page is known runs much later, and has nothing to do with these.
  main.setTimeout = (callback, wait, ...args) => wait === 12000 ? 0 : timers.push(() => callback(...args));
  // The flows below start from Up next. The opening rules have their own checks at the end.
  const setWatch = extra => page.dispatchEvent(new CustomEvent('docent-settings', { detail: { enabled: true, autoScroll: true, cyclePlayerOptions: false, panel: 'related', ...extra } }));
  page.activeElement = trigger;
  setWatch();
  const panelObserver = observers.at(-1);
  const tab = name => byId(`docent-tab-${name}`);
  const pressed = () => byId('docent-tabs').children[0].children.filter(button => button.ariaPressed === 'true').map(button => button.textContent);
  const visible = () => byId('docent-tabs').children[0].children.filter(button => !button.hidden).map(button => button.textContent);
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'ads cannot take the column');
  assert.deepStrictEqual(visible(), ['Chapters', 'Transcript', 'Comments', 'Up next'], 'chat and playlist tabs wait until the video has them');
  assert.deepStrictEqual(pressed(), ['Up next']);
  assert.strictEqual(panels.previousSibling, byId('docent-tabs'), 'the tabs lead the column');

  // The autoplay switch drives YouTube's own.
  const autoplay = byId('docent-autoplay').children[1];
  assert.strictEqual(related.children[0], byId('docent-autoplay'));
  assert.strictEqual(autoplay.ariaChecked, 'true');
  autoplay.onclick();
  assert.deepStrictEqual([autonav.on, autoplay.ariaChecked], [false, 'false']);
  autonav.on = true;
  panelObserver.callback();
  assert.strictEqual(autoplay.ariaChecked, 'true', 'a change made by YouTube shows too');

  // The player bar: speed and resolution pickers show what the player offers and plays, follow changes
  // made elsewhere, and set the player through its API.
  assert.deepStrictEqual(bar(), fullBar, 'captions, then speed, resolution and picture-in-picture, precede settings');
  const speed = created.find(element => element.id === 'docent-speed');
  const quality = created.find(element => element.id === 'docent-quality');
  const shown = select => [select.previousSibling.textContent, select.value, select.parentNode.title];
  assert.deepStrictEqual(Array.from(speed.options, option => option.value), ['0.25', '0.5', '1', '1.5', '2']);
  assert.deepStrictEqual(shown(speed), ['1×', '1', 'Playback speed: 1×']);
  assert.deepStrictEqual(Array.from(quality.options, option => option.textContent), ['1080p', '720p', 'Auto (1080p)'], 'only playable qualities are offered');
  assert.deepStrictEqual(shown(quality), ['1080p', 'auto', 'Video resolution: Auto (1080p)'], 'Auto shows the resolution playing now');
  speed.value = '1.5';
  page.activeElement = speed;
  speed.onpointerdown();
  speed.onchange();
  assert.strictEqual(player.rate, 1.5);
  assert.deepStrictEqual(shown(speed), ['1.5×', '1.5', 'Playback speed: 1.5×']);
  assert.strictEqual(page.activeElement, page.body, 'a mouse pick hands the keyboard back to YouTube');
  page.activeElement = speed;
  speed.value = '1';
  speed.onchange();
  assert.strictEqual(page.activeElement, speed, 'a keyboard change keeps focus in the picker');
  player.rate = 1.05;
  page.dispatchEvent(new Event('ratechange'));
  assert.deepStrictEqual(Array.from(speed.options, option => option.value), ['0.25', '0.5', '1', '1.05', '1.5', '2'], 'a custom speed from YouTube joins the list');
  assert.deepStrictEqual(shown(speed), ['1.05×', '1.05', 'Playback speed: 1.05×']);
  player.preferred = 'hd720';
  panelObserver.callback();
  assert.deepStrictEqual(shown(quality), ['720p', 'hd720', 'Video resolution: 720p'], 'YouTube\'s menu changes the preference without an event');
  quality.value = 'auto';
  quality.onchange();
  assert.strictEqual(player.preferred, 'auto');
  assert.strictEqual(player.listeners.length, 1);
  const [[qualityEvent, onQuality]] = player.listeners;
  assert.strictEqual(qualityEvent, 'onPlaybackQualityChange');
  player.playing = 'hd720';
  onQuality();
  assert.deepStrictEqual(shown(quality), ['720p', 'auto', 'Video resolution: Auto (720p)']);
  player.preferred = 'hd2160';
  panelObserver.callback();
  assert.deepStrictEqual(shown(quality), ['720p', 'hd720', 'Video resolution: 720p'], 'a preference this video cannot play shows what plays');

  // Cycling uses the same choices, refreshing stale player state before each activation.
  const speedButton = speed.nextSibling, qualityButton = quality.nextSibling;
  const setCycle = cyclePlayerOptions => page.dispatchEvent(new CustomEvent('docent-settings', { detail: { enabled: true, autoScroll: true, panel: 'related', cyclePlayerOptions } }));
  assert.strictEqual(speed.hidden, false);
  assert.strictEqual(speedButton.hidden, true, 'existing installs keep dropdowns');
  assert.strictEqual(speedButton.tagName, 'BUTTON', 'native buttons supply Enter and Space activation');
  assert.strictEqual(speedButton.type, 'button');
  page.activeElement = speed;
  setCycle(true);
  assert.strictEqual(created.find(element => element.id === 'docent-speed'), speed, 'switching mode keeps the player controls');
  assert.strictEqual(speed.hidden, true);
  assert.strictEqual(quality.hidden, true);
  assert.strictEqual(speedButton.hidden, false);
  assert.strictEqual(qualityButton.hidden, false);
  assert.strictEqual(page.activeElement, speedButton, 'switching mode transfers focus from the hidden control');
  speedButton.onclick({ detail: 0 });
  assert.strictEqual(player.rate, 1.5, 'a custom rate advances to the next supported speed');
  assert.deepStrictEqual(shown(speed), ['1.5×', '1.5', 'Playback speed: 1.5×']);
  assert.strictEqual(speedButton.ariaLabel, 'Playback speed: 1.5×. Activate to cycle.');
  assert.strictEqual(page.activeElement, speedButton, 'keyboard activation keeps focus for repeated cycling');
  player.rates = [0.5, 1, 2];
  player.rate = 2;
  speedButton.onclick({ detail: 1 });
  assert.strictEqual(player.rate, 0.5, 'cycling refreshes available rates and wraps from the current speed');
  assert.strictEqual(page.activeElement, page.body, 'a pointer activation returns YouTube shortcuts');
  player.rate = 1.05;
  speedButton.onclick({ detail: 0 });
  assert.strictEqual(player.rate, 2, 'an external custom speed is read even before an observer callback');
  player.rates = [];
  speedButton.onclick({ detail: 0 });
  assert.strictEqual(player.rate, 2, 'a single speed remains safe to activate');
  player.rates = [0.25, 0.5, 1, 1.5, 2];
  player.preferred = 'hd1080';
  qualityButton.onclick({ detail: 0 });
  assert.strictEqual(player.preferred, 'hd720', 'cycling starts from the current preference without an observer callback');
  qualityButton.onclick({ detail: 0 });
  assert.strictEqual(player.preferred, 'auto');
  assert.strictEqual(qualityButton.ariaLabel, 'Video resolution: Auto (720p). Activate to cycle.');
  qualityButton.onclick({ detail: 0 });
  assert.strictEqual(player.preferred, 'hd1080', 'Auto wraps to the first playable quality, skipping unavailable options');
  const availableQualities = player.qualities;
  player.qualities = [];
  qualityButton.onclick({ detail: 0 });
  assert.strictEqual(player.preferred, 'auto', 'an empty quality list still offers Auto');
  assert.strictEqual(qualityButton.ariaLabel, 'Video resolution: Auto. Activate to cycle.');
  player.qualities = availableQualities;
  page.activeElement = qualityButton;
  setCycle(false);
  assert.strictEqual(quality.hidden, false);
  assert.strictEqual(qualityButton.hidden, true);
  assert.strictEqual(page.activeElement, quality, 'turning cycling off transfers keyboard focus back to the dropdown');
  quality.value = 'hd720';
  quality.onchange();
  assert.strictEqual(player.preferred, 'hd720', 'the dropdown still selects normally after cycling is disabled');
  page.activeElement = trigger;
  setCycle('true');
  assert.strictEqual(speed.hidden, false, 'only boolean true enables cycling');
  assert.strictEqual(page.activeElement, trigger, 'a settings change never takes focus from elsewhere');
  setCycle(true);
  // Docent's writes are page mutations too, so unchanged state must not write again.
  let textWrites = 0;
  for (const label of [speed.previousSibling, quality.previousSibling]) {
    let text = label.textContent;
    Object.defineProperty(label, 'textContent', { get: () => text, set: value => { text = value; textWrites++; } });
  }
  for (const control of [speed, quality, speedButton, qualityButton]) {
    for (const key of ['hidden', 'ariaLabel']) {
      let current = control[key];
      Object.defineProperty(control, key, { get: () => current, set: value => { current = value; textWrites++; } });
    }
  }
  const optionsBefore = optionWrites;
  panelObserver.callback();
  panelObserver.callback();
  assert.strictEqual(optionWrites + textWrites, optionsBefore, 'an unchanged player must not wake the observer again');
  setCycle(false);
  const pip = created.find(element => element.className === 'ytp-button docent-pip');
  assert.strictEqual(pip.ariaLabel, 'Picture-in-picture');
  pip.onclick();
  assert.strictEqual(player.pip, true, 'picture-in-picture goes through the player API');
  player.preferred = 'auto';
  player.playing = 'hd1080';
  page.activeElement = trigger;
  notify(ads);
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'passive ad panels must not replace Up next');
  notify(chapters);
  assert.deepStrictEqual(panels.querySelectorAll(), [chapters]);
  assert.deepStrictEqual(pressed(), ['Chapters']);
  notify(ask);
  assert.deepStrictEqual(pressed(), [], 'panels without a tab press none');
  notify(transcript);
  assert.deepStrictEqual(panels.querySelectorAll(), [transcript], 'Ask and transcript cannot occupy the column together');
  notify(other);
  assert.deepStrictEqual(panels.querySelectorAll(), [other], 'unknown and lazy native panels need no new control');
  other.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  panelObserver.callback();
  assert.deepStrictEqual(panels.querySelectorAll(), [other], 'native expansion can precede a delayed visibility update');
  watch.dispatchEvent(new CustomEvent('yt-action', { detail: { actionName: 'yt-engagement-panel-visible-changed', args: [] } }));
  assert.deepStrictEqual(panels.querySelectorAll(), [other], 'malformed events cannot change ownership');
  page.activeElement = other;
  notify(other, 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'closing returns to Up next, not to an old panel');
  assert.strictEqual(page.activeElement, trigger, 'closing restores the native entry point focus');

  notify(chapters);
  chapters.showPanel = () => notify(chapters);
  page.fullscreenElement = {};
  notify(chapters, 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  assert.deepStrictEqual(panels.querySelectorAll(), [chapters], 'fullscreen suspends the current component');
  page.fullscreenElement = null;
  panelObserver.callback();
  frames.shift()();
  assert.strictEqual(chapters.getAttribute('visibility'), 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED', 'exit restores through the native panel API');
  notify(chapters, 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');

  // Tabs open YouTube's panels through its own controls, or the panel's API when there is none.
  for (const panel of [chapters, comments, transcript]) panel.showPanel = () => notify(panel);
  page.activeElement = tab('comments');
  tab('comments').onclick();
  assert.deepStrictEqual(panels.querySelectorAll(), [comments]);
  assert.deepStrictEqual(pressed(), ['Comments']);
  tab('related').onclick();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related');
  assert.strictEqual(panels.querySelectorAll().length, 0);
  assert.deepStrictEqual(pressed(), ['Up next']);
  assert.strictEqual(related.children.length, 1, 'Up next keeps one autoplay switch');
  comments.showPanel = () => assert.fail('a panel YouTube still has expanded announces nothing');
  tab('comments').onclick();
  assert.deepStrictEqual(panels.querySelectorAll(), [comments], 'returning to a covered panel shows it again');
  page.activeElement = comments;
  notify(comments, 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  assert.strictEqual(page.activeElement, tab('comments'), 'closing a panel returns focus to its tab');
  let openerClicks = 0;
  transcriptOpener = { click: () => { openerClicks++; notify(transcript); } };
  transcript.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  tab('transcript').onclick();
  assert.strictEqual(openerClicks, 1);
  assert.deepStrictEqual(pressed(), ['Transcript']);
  notify(transcript, 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  transcriptOpener = null;
  for (const panel of [chapters, comments, transcript]) panel.isConnected = false;
  panelObserver.callback();
  assert.deepStrictEqual(visible(), ['Up next'], 'a video without chapters, a transcript or comments has no tabs for them');
  let scrolledToComments = 0;
  pageComments = { scrollIntoView: () => { scrolledToComments++; } };
  chapterTitle = { textContent: '', click: () => notify(chapters) };
  panelObserver.callback();
  assert.deepStrictEqual(visible(), ['Comments', 'Up next']);
  tab('comments').onclick();
  assert.strictEqual(scrolledToComments, 1, 'without a comments panel, the tab goes to the comments under the video');
  chapterTitle.textContent = 'Intro';
  panelObserver.callback();
  assert.deepStrictEqual(visible(), ['Chapters', 'Comments', 'Up next']);
  pageComments = chapterTitle = null;
  for (const panel of [chapters, comments, transcript]) panel.isConnected = true;
  panelObserver.callback();

  // Autoscroll follows the selected native transcript, and settings changes preserve the panel.
  let scrolled = 0;
  const list = { scrollHeight: 600, clientHeight: 200, getBoundingClientRect: () => ({ top: 0, bottom: 200, height: 200 }), scrollBy: ({ top }) => { scrolled += top; } };
  const row = { parentElement: list, checkVisibility: () => true, getBoundingClientRect: () => ({ top: 300, bottom: 320, height: 20 }) };
  transcript.querySelector = () => row;
  transcript.matches = () => false;
  notify(transcript);
  page.dispatchEvent(new Event('timeupdate'));
  assert.strictEqual(scrolled, 210);
  const shell = byId('docent-header');
  page.dispatchEvent(new CustomEvent('docent-settings', { detail: { enabled: true, autoScroll: false, panel: 'related' } }));
  assert.strictEqual(byId('docent-header'), shell, 'autoscroll settings must not rebuild the view');
  const showDislike = value => page.dispatchEvent(new CustomEvent('docent-settings', { detail: { enabled: true, autoScroll: false, panel: 'related', showDislike: value } }));
  showDislike(true);
  assert.strictEqual(attributes.has('data-docent-dislike'), true);
  assert.strictEqual(byId('docent-header'), shell, 'showing Dislike must not rebuild the view');
  showDislike('true');
  assert.strictEqual(attributes.has('data-docent-dislike'), false, 'only a real true shows Dislike');
  page.dispatchEvent(new Event('timeupdate'));
  assert.strictEqual(scrolled, 210);
  notify(transcript, 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');

  chatInfo = {};
  panelObserver.callback();
  assert.strictEqual(tab('chat').hidden, false, 'watch data exposes chat before its iframe exists');
  assert.strictEqual(tab('chat').textContent, 'Chat');
  assert.strictEqual(cards[0].hasAttribute('data-docent-chat-entry'), true);
  assert.strictEqual(cards[1].hasAttribute('data-docent-chat-entry'), false, 'other metadata entry points stay available');
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'availability cannot open a panel');
  tab('chat').onclick();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'chat');
  assert.strictEqual(chatRequests, 1, 'a lazy chat is opened through YouTube');
  chat = { isConnected: true, hasAttribute: () => chatCollapsed };
  notifyChat(true);
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'chat', 'initial lazy collapse cannot cancel the requested panel');
  panelObserver.callback();
  assert.strictEqual(chatCollapsed, false, 'a late chat iframe completes the pending open');
  assert.deepStrictEqual(pressed(), ['Chat']);
  tab('related').onclick();
  notifyChat(false);
  panelObserver.callback();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'background chat updates cannot replace Up next');
  assert.deepStrictEqual(pressed(), ['Up next']);
  tab('chat').onclick();
  notify(comments);
  assert.deepStrictEqual(pressed(), ['Comments'], 'native panels replace chat');
  notify(comments, 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'native close does not reopen chat');
  tab('chat').onclick();
  notifyChat(true);
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'native chat close returns to Up next');

  chatInfo = { isReplay: true };
  panelObserver.callback();
  assert.strictEqual(tab('chat').textContent, 'Chat replay');
  tab('chat').onclick();
  page.fullscreenElement = {};
  notifyChat(true);
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'chat', 'fullscreen suspends chat');
  page.fullscreenElement = null;
  panelObserver.callback();
  frames.shift()();
  assert.strictEqual(chatCollapsed, false, 'fullscreen exit restores the selected chat through YouTube');
  tab('related').onclick();

  playlist = { contains: () => false };
  panelObserver.callback();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'late playlists cannot choose a panel');
  assert.strictEqual(tab('playlist').hidden, false);
  tab('playlist').onclick();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'playlist');
  playlist = undefined;
  panelObserver.callback();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related');
  tab('chat').onclick();
  dataVideoId = 'old-video';
  panelObserver.callback();
  assert.strictEqual(tab('chat').hidden, true, 'stale video data cannot advertise chat');
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related');
  dataVideoId = undefined;
  chatInfo = undefined;
  panelObserver.callback();
  assert.strictEqual(tab('chat').hidden, true, 'a leftover iframe does not imply chat availability');
  assert.strictEqual(cards[0].hasAttribute('data-docent-chat-entry'), false);
  chat = undefined;

  notify(chapters);
  chapters.isConnected = false;
  panelObserver.callback();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related', 'removing a panel cannot leave an empty column');
  chapters.isConnected = true;
  for (const panel of panels.children) panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  videoId = 'next-video';
  main.location.search = `?v=${videoId}`;
  page.dispatchEvent(new Event('yt-navigate-finish'));
  assert.strictEqual(panelObserver.connected, false);
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'related');
  assert.strictEqual(tab('chat').hidden, true, 'navigation clears the previous chat capability');
  assert.strictEqual(panels.querySelectorAll().length, 0);
  // yt-navigate-finish fires before the watch page shows the new video, so setup waits for it. Meanwhile
  // no panel is selected, and that state must show Up next's column, or the player jumps on every load.
  playlist = { contains: () => false };
  tab('playlist').onclick();
  main.location.search = '?v=later-video';
  page.dispatchEvent(new Event('yt-navigate-finish'));
  assert.strictEqual(page.documentElement.dataset.docentPanel, undefined, 'the previous panel is dropped while the next video loads');
  assert.match(fs.readFileSync(`${__dirname}/docent.css`, 'utf8'), /\[data-docent-panel\]:not\(\[data-docent-panel=related\]\) ytd-watch-flexy #related/, 'no selected panel still shows Up next');
  videoId = 'later-video';
  const focusedBefore = page.activeElement;
  timers.shift()();
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'playlist', 'the next video in a playlist keeps the playlist open');
  assert.strictEqual(page.activeElement, focusedBefore, 'reopening on autoplay leaves focus alone');
  playlist = undefined;
  assert.strictEqual(timers.length, 0);
  notify(chapters);
  chatInfo = {};
  observers.at(-1).callback();
  setCycle(true);
  assert.strictEqual(page.documentElement.dataset.docentPanel, 'native', 'changing picker mode preserves the open panel');
  page.dispatchEvent(new Event('yt-navigate-finish'));
  assert.strictEqual(created.find(element => element.id === 'docent-speed').hidden, true, 'navigation keeps cycle mode');
  assert.strictEqual(cards[0].hasAttribute('data-docent-chat-entry'), true);
  assert.deepStrictEqual(bar(), fullBar, 'setup reruns and navigation leave one of each player control');
  assert.strictEqual(player.listeners.length, 1, 'and one quality listener on the player');
  const replaced = player;
  player = makePlayer();
  observers.at(-1).callback();
  assert.deepStrictEqual(bar(), fullBar, 'a rebuilt player gets the controls back');
  assert.deepStrictEqual(replaced.controls.children.map(child => child.className), ['ytp-autonav-toggle', 'ytp-subtitles-button', 'ytp-settings-button']);
  assert.strictEqual(player.listeners.length, 1);
  assert.deepStrictEqual(shown(created.find(element => element.id === 'docent-quality')), ['1080p', 'auto', 'Video resolution: Auto (1080p)'], 'the new player\'s state, not the old one\'s');
  created.find(element => element.id === 'docent-speed').nextSibling.onclick({ detail: 0 });
  assert.strictEqual(player.rate, 1.5, 'cycle buttons target the replacement player');
  assert.strictEqual(replaced.rate, 2, 'the previous player stays untouched');
  setPage(false, true);
  assert.strictEqual(chapters.getAttribute('visibility'), 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED', 'disabling must not rewrite native visibility');
  notify(other);
  assert.strictEqual(page.documentElement.dataset.docentPanel, undefined, 'disabled layout ignores native events');
  assert.strictEqual(panels.querySelectorAll().length, 0);
  assert.strictEqual(observers.at(-1).connected, false);
  assert.strictEqual(cards.some(card => card.hasAttribute('data-docent-chat-entry')), false);
  assert.deepStrictEqual(bar(), ['ytp-autonav-toggle', 'ytp-subtitles-button', 'ytp-settings-button'], 'disabling leaves YouTube\'s controls as they were');
  setPage(true, true);
  assert.deepStrictEqual(bar(), fullBar, 're-enabling adds each control once');
  assert.strictEqual(player.listeners.length, 1);
  assert.strictEqual(created.find(element => element.id === 'docent-speed').hidden, true, 're-enabling preserves cycling');

  // What the column opens on: the setting, unless the video brings a playlist or a live chat.
  const column = () => page.documentElement.dataset.docentPanel;
  const watchVideo = (id, list) => {
    for (const panel of panels.children) panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    videoId = id;
    main.location.search = `?v=${id}${list ? `&list=${list}` : ''}`;
    page.dispatchEvent(new Event('yt-navigate-finish'));
  };
  const noPanels = connected => { for (const panel of [chapters, comments, transcript]) panel.isConnected = connected; };
  chatInfo = undefined;
  setWatch({ panel: undefined });
  page.activeElement = trigger;
  dataPanels = [chapters.getAttribute('target-id')];
  chapters.showPanel = () => { page.activeElement = chapters; };
  watchVideo('with-chapters');
  assert.deepStrictEqual([column(), pressed()], ['native', ['Chapters']], 'videos open on their chapters');
  assert.strictEqual(page.activeElement, trigger, 'opening by itself leaves focus alone');
  noPanels(false);
  watchVideo('late-chapters');
  assert.strictEqual(column(), 'opening', 'the column keeps its place until YouTube renders the chapters');
  assert.strictEqual(visible().includes('Chapters'), false);
  noPanels(true);
  observers.at(-1).callback();
  assert.deepStrictEqual([column(), pressed()], ['native', ['Chapters']]);
  noPanels(false);
  watchVideo('impatient');
  tab('related').onclick();
  noPanels(true);
  observers.at(-1).callback();
  assert.strictEqual(column(), 'related', 'a choice made while waiting stands');
  noPanels(false);
  watchVideo('never');
  timers.at(-1)();
  assert.strictEqual(column(), 'closed', 'chapters that never come leave no empty column');
  noPanels(true);
  dataPanels = [];
  watchVideo('no-chapters');
  assert.strictEqual(column(), 'closed', 'a video without chapters leaves the column closed');

  // Closing hands the room to the player, and the button under the video brings the last tab back.
  const reopen = () => byId('docent-reopen');
  assert.strictEqual(actions.children[0], reopen());
  assert.strictEqual(reopen().hidden, false);
  assert.strictEqual(reopen().children[1].textContent, 'Chapters', 'without a last tab, the first one opens');
  tab('related').onclick();
  assert.strictEqual(reopen().hidden, true);
  let measured = resized;
  byId('docent-close').onclick();
  assert.deepStrictEqual([column(), pressed(), resized - measured], ['closed', [], 1], 'the player measures again');
  assert.strictEqual(page.activeElement, reopen());
  assert.strictEqual(reopen().children[1].textContent, 'Up next');
  measured = resized;
  reopen().onclick();
  assert.deepStrictEqual([column(), page.activeElement === tab('related'), resized - measured], ['related', true, 1]);
  byId('docent-close').onclick();
  actions = page.createElement('div');
  Object.defineProperty(actions, 'firstElementChild', { get: () => actions.children[0] ?? null });
  observers.at(-1).callback();
  assert.strictEqual(actions.children[0], reopen(), 'the button returns when YouTube renders its row again');
  let prepends = 0;
  const { prepend } = actions;
  actions.prepend = child => { prepends++; prepend(child); };
  observers.at(-1).callback();
  assert.strictEqual(prepends, 0, 'an unchanged row must not wake the observer again');
  setWatch({ panel: 'closed' });
  page.dispatchEvent(new Event('yt-navigate-finish'));
  assert.strictEqual(column(), 'closed', 'setting the same video up again keeps the column');
  notify(comments);
  assert.strictEqual(column(), 'native', 'YouTube\'s own controls open a closed column');

  dataPanels = [chapters.getAttribute('target-id')];
  playlist = { contains: () => false };
  watchVideo('closed-setting', 'PL1');
  assert.strictEqual(column(), 'closed', 'the closed setting covers playlists and chapters');
  setWatch({ panel: undefined });
  watchVideo('first', 'PL1');
  assert.deepStrictEqual([column(), visible()[0], visible().includes('Up next')], ['playlist', 'Playlist', false], 'a playlist decides what is next');
  byId('docent-close').onclick();
  watchVideo('second', 'PL1');
  assert.strictEqual(column(), 'closed', 'a closed column stays closed through a playlist');
  watchVideo('third', 'PL2');
  assert.strictEqual(column(), 'playlist', 'another playlist starts over');
  playlist = undefined;
  chatInfo = {};
  watchVideo('live');
  assert.deepStrictEqual([column(), pressed()], ['chat', ['Chat']], 'a live stream opens on its chat');
  chatInfo = { isReplay: true };
  watchVideo('replay');
  assert.deepStrictEqual(pressed(), ['Chapters'], 'a replay follows the setting');
  chatInfo = undefined;

  // Theater carries over as YouTube remembers it, unless the setting says each video starts without it.
  theater = true;
  watchVideo('theater-kept');
  assert.strictEqual(sizeClicks, 0);
  setWatch({ theater: false });
  watchVideo('theater-reset');
  assert.deepStrictEqual([sizeClicks, theater], [1, false]);
  theater = true;
  page.dispatchEvent(new Event('yt-navigate-finish'));
  assert.strictEqual(sizeClicks, 1, 'theater chosen for this video stays');
  theater = false;

  // Live, the speed picker gives its place to a button that catches up.
  const live = byId('docent-live'), speedPicker = byId('docent-speed').parentNode;
  assert.deepStrictEqual([live.hidden, speedPicker.hidden], [true, false]);
  const marks = new Set();
  live.hasAttribute = key => marks.has(key);
  live.toggleAttribute = (key, on) => on ? marks.add(key) : marks.delete(key);
  Object.defineProperty(live, 'lastElementChild', { get: () => live.children.at(-1) });
  let atHead = false;
  Object.assign(player, { getVideoData: () => ({ isLive: true }), isAtLiveHead: () => atHead, seekToLiveHead: () => { atHead = true; } });
  page.dispatchEvent(new Event('timeupdate'));
  assert.deepStrictEqual([live.hidden, speedPicker.hidden, live.children[1].textContent, marks.has('data-live')], [false, true, 'Go live', false]);
  live.onclick();
  assert.deepStrictEqual([live.children[1].textContent, marks.has('data-live')], ['Live', true]);

  // YouTube's menus share one popup. Only the one under the video offers the mini player.
  const items = page.createElement('div');
  const openPopup = underVideo => {
    const event = new Event('iron-overlay-opened');
    Object.defineProperty(event, 'target', { value: { querySelector: () => items, positionTarget: { closest: () => underVideo ? {} : null } } });
    page.dispatchEvent(event);
  };
  openPopup(true);
  assert.deepStrictEqual(items.children.map(entry => entry.textContent), ['Open in mini player']);
  openPopup(false);
  assert.strictEqual(items.children.length, 0);

  // The options page saves changes and follows a toggle made from another extension surface.
  const inputs = Object.fromEntries(['enabled', 'autoScroll', 'showDislike', 'cyclePlayerOptions', ...Object.keys(added)].map(id => [id, { id }]));
  let change;
  inputs.controls = { addEventListener: (_, listener) => { change = listener; } };
  inputs.preferences = {};
  inputs.status = { toggleAttribute() {} };
  vm.runInNewContext(fs.readFileSync(`${__dirname}/settings.js`, 'utf8'), { chrome, document: { getElementById: id => inputs[id] }, console });
  await setImmediate();
  assert.strictEqual(inputs.enabled.checked, true);
  assert.strictEqual(inputs.autoScroll.checked, false);
  assert.strictEqual(inputs.showDislike.checked, false, 'Dislike stays hidden by default');
  assert.strictEqual(inputs.cyclePlayerOptions.checked, false, 'cycling stays off by default');
  assert.deepStrictEqual([inputs.shorts.checked, inputs.theme.value, inputs.panel.value, inputs.mini.value, inputs.theater.checked], Object.values(added));
  inputs.theme.value = 'light';
  await change({ target: inputs.theme });
  await setImmediate();
  assert.strictEqual(received.at(-1).theme, 'light', 'the options page saves a select');
  await save({ theme: 'dark' });
  assert.strictEqual(inputs.theme.value, 'dark', 'the options page follows the dialog');
  await save({ theme: 'match' });
  // Every choice offered by the options page is one the bridge accepts.
  const settingsPage = fs.readFileSync(`${__dirname}/settings.html`, 'utf8');
  for (const [key, choices] of Object.entries({ theme: ['match', 'light', 'dark'], panel: ['chapters', 'related', 'closed'], mini: ['card', 'slim'] })) {
    const [, options] = settingsPage.match(new RegExp(`<select id="${key}">(.*?)</select>`, 's'));
    assert.deepStrictEqual([...options.matchAll(/value="(\w+)"/g)].map(([, value]) => value), choices);
  }
  inputs.autoScroll.checked = true;
  await change({ target: inputs.autoScroll });
  assert.strictEqual(values.autoScroll, true);
  assert.strictEqual(inputs.status.textContent, 'Saved');
  inputs.cyclePlayerOptions.checked = true;
  await change({ target: inputs.cyclePlayerOptions });
  await setImmediate();
  assert.strictEqual(values.cyclePlayerOptions, true, 'the options page persists cycling');
  assert.strictEqual(received.at(-1).cyclePlayerOptions, true, 'the bridge forwards cycling changes');
  await local.set({ cyclePlayerOptions: false });
  await setImmediate();
  assert.strictEqual(inputs.cyclePlayerOptions.checked, false, 'the options page follows external changes');
  await local.set({ enabled: false });
  await setImmediate();
  assert.strictEqual(inputs.enabled.checked, false);
  assert.strictEqual(inputs.preferences.disabled, true);
  console.log('ok: subscriptions, keep watching, header tabs, account menu, mini player, settings dialog, toolbar toggle, settings and bridge, video tabs, native panels, opening, closing and reopening the column, live/replay chat, player bar, navigation, disable cleanup');
}
check();
