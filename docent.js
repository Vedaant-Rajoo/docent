// Docent adds a minimal shell across YouTube and reworks the watch page around its video.
// docent.css restyles YouTube's own nodes while <html> has data-docent. This file sets that
// attribute while enabled and adds Docent's own nodes. YouTube re-renders and re-measures
// its nodes, so Docent hides and restyles them without moving them.
//
// This file runs in the page's main world because the player API (setPlaybackRate,
// getAvailableQualityData) lives there. YouTube enforces Trusted Types in that world, so innerHTML
// throws; build nodes with createElement and textContent.
// bridge.js handles storage in the isolated world.

const $ = (selector, root = document) => root.querySelector(selector);

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.dataset.docentNode = '';
  node.append(...children);
  return node;
};

const svg = (tag, attributes, ...children) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

const icon = d => svg('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg('path', { d }));

const logo = () => svg('svg', { viewBox: '0 0 32 23', width: 32, height: 23 },
  svg('rect', { width: 32, height: 23, rx: 6.5, fill: '#f03' }), svg('path', { d: 'M12.8 6.6v9.8l8.4-4.9z', fill: '#fff' }));

const YOU = 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-5.5 8-5.5s7 1.5 8 5.5';
const CROSS = 'M6 6l12 12M18 6L6 18';
const REPORT = 'https://github.com/Vedaant-Rajoo/docent/issues/new';

// The pages Docent links to: label, address, and YouTube's own name for the page.
const HOME = ['Home', '/', 'FEwhat_to_watch'];
const FOLLOWING = ['Following', '/feed/subscriptions', 'FEsubscriptions'];
const CHANNELS = ['All channels', '/feed/channels', 'FEchannels'];
// The Library tab opens the first of these. Each of their pages lists them all.
const LIBRARY = [['History', '/feed/history', 'FEhistory', 'history'], ['Watch later', '/playlist?list=WL', 'VLWL', 'watchLater'], ['Playlists', '/feed/playlists', 'FEplaylist_aggregation', 'playlists'], ['Liked', '/playlist?list=LL', 'VLLL', 'liked']];
// Searches offered while there is no feed to show.
const TOPICS = ['Making', 'Music', 'Coding', 'Cooking', 'Travel', 'Games'];
// What a page says while it has nothing to list, signed in or signed out.
const EMPTY = {
  home: ['Nothing watched yet', 'Look something up or pick a topic. Your feed fills in as you watch.'],
  homeOut: ['Search to get started', 'Look something up or pick a topic. Your feed fills in as you watch.'],
  following: ['No channels yet', 'Follow a channel from any video and its new uploads land here.'],
  followingOut: ['See the channels you follow', 'Sign in and their new videos show up here.'],
  history: ['No watch history yet', 'Videos you watch appear here when watch history is on.'],
  watchLater: ['Watch later is empty', 'Save a video to Watch later to find it here.'],
  playlists: ['No playlists yet', 'Playlists you create or save will appear here.'],
  liked: ['No liked videos yet', 'Videos you like will appear here.'],
  libraryOut: ['Pick up where you left off', 'Sign in for your history, saved videos and playlists.'],
};
const SIGN_IN = `https://accounts.google.com/ServiceLogin?service=youtube&continue=${encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&next=/')}`;

// YouTube's ids for the panels behind the tabs beside the video.
const PANELS = {
  chapters: ['engagement-panel-macro-markers-description-chapters', 'engagement-panel-macro-markers-auto-chapters'],
  transcript: ['PAmodern_transcript_view', 'engagement-panel-searchable-transcript'],
  comments: ['engagement-panel-comments-section'],
};

let settings;
let setupTimer;
let restoreWatch = () => {};
let suspendWatch = () => {};
let shellSignedOut;
let playerControls;
// What the column shows, for which video and playlist. Setting up the same video again keeps it.
let keptPanel;
// The last video set up, so leaving theater happens once per video and the viewer can go back to it.
let theaterVideo;

// Opens a page the way YouTube's own links do, without reloading, so the mini player keeps playing.
// If YouTube ignores the request, load the address.
let navTimer, navId = 0;
const clearNav = () => {
  clearTimeout(navTimer);
  navTimer = undefined;
};
const navigate = (path, endpoint) => {
  const sameUrl = path === location.pathname + location.search;
  clearNav();
  const id = ++navId;
  let started = false;
  document.addEventListener('yt-navigate-start', () => { started = true; if (navId === id) clearNav(); }, { once: true });
  const browseId = endpoint.browseEndpoint?.browseId;
  const webPageType = endpoint.watchEndpoint ? 'WEB_PAGE_TYPE_WATCH'
    : endpoint.searchEndpoint ? 'WEB_PAGE_TYPE_SEARCH'
    : browseId?.startsWith('UC') ? 'WEB_PAGE_TYPE_CHANNEL'
    : browseId?.startsWith('VL') ? 'WEB_PAGE_TYPE_PLAYLIST'
    : 'WEB_PAGE_TYPE_BROWSE';
  $('ytd-app')?.dispatchEvent(new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: {
    endpoint: { commandMetadata: { webCommandMetadata: { url: path, webPageType } }, ...endpoint },
  } }));
  navTimer = setTimeout(() => { if (navId === id && !started && !sameUrl) location.assign(path); }, 1000);
};
// Modified clicks keep the browser's behavior.
const appLink = (path, endpoint, props, ...children) => el('a', { href: path, onclick(event) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(path, endpoint);
}, ...props }, ...children);
const browse = (browseId, params) => ({ browseEndpoint: { browseId, params } });

let guide;
let resumeVideos;

// Links to the channels in the guide's subscriptions section, which YouTube orders by recent
// activity. Channels with new videos get a dot. YouTube nests the channels past the first few
// inside a "Show more" entry, so this collects channel entries at any depth.
const channelLink = (path, name, image, isNew, id) => {
  const props = { className: isNew ? 'docent-channel docent-new' : 'docent-channel', title: name };
  const children = [image ? el('img', { src: image, alt: '', loading: 'lazy' }) : el('span', { className: 'docent-all-icon' }, icon(YOU)), el('span', { textContent: name })];
  // A handle alone cannot supply the browse endpoint's channel id.
  return id ? appLink(path, browse(id, 'EgZ2aWRlb3PyBgQKAjoA'), props, ...children) : el('a', { href: path, ...props }, ...children);
};
const subscriptions = data => {
  const entries = new Map();
  const collect = node => {
    if (!node || typeof node !== 'object') return;
    const entry = node.guideEntryRenderer;
    if (!entry) return Object.values(node).forEach(collect);
    const id = entry.navigationEndpoint?.browseEndpoint?.browseId;
    const name = entry.formattedTitle?.simpleText ?? entry.formattedTitle?.runs?.[0]?.text ?? entry.title;
    const image = entry.thumbnail?.thumbnails?.[0]?.url;
    // Explore hubs (Music, Live, Gaming) also carry UC ids, but only real channels have thumbnails.
    if (!id?.startsWith('UC') || !name || !image || /^your channel$/i.test(name) || entries.has(id)) return;
    entries.set(id, channelLink(`/channel/${id}/videos`, name, image,
      entry.presentationStyle === 'GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT', id));
  };
  for (const section of data?.items ?? []) collect(section.guideSubscriptionsSectionRenderer);
  if (!entries.size) for (const section of data?.items ?? []) collect(section.guideSectionRenderer);
  return [...entries.values()];
};
const subscriptionsFromDom = () => {
  const entries = new Map();
  for (const link of document.querySelectorAll('ytd-guide-renderer a[href^="/@"], ytd-guide-renderer a[href^="/channel/UC"]')) {
    const path = link.getAttribute('href').match(/^\/(?:@[^/?#]+|channel\/UC[\w-]+)/)?.[0];
    const name = ($('yt-formatted-string, #title', link) ?? link).textContent.trim();
    const image = $('img', link)?.getAttribute('src');
    if (!path || !name || !image || /^your channel$/i.test(name) || entries.has(path)) continue;
    const id = path.startsWith('/channel/') ? path.slice(9)
      : link.closest?.('ytd-guide-entry-renderer')?.data?.navigationEndpoint?.browseEndpoint?.browseId;
    entries.set(path, channelLink(`${path}/videos`, name, image, false, id?.startsWith('UC') ? id : undefined));
  }
  return [...entries.values()];
};
const loadGuide = async () => {
  try {
    guide ??= $('ytd-app')?.guideService?.fetchGuideData?.();
    const links = subscriptions(await guide);
    if (links.length) return links;
  } catch {
    // The guide service isn't available on every page.
  }
  guide = undefined;
  return subscriptionsFromDom();
};

const timeLeft = seconds => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60), rem = minutes % 60;
  return rem ? `${hours} hr ${rem} min left` : `${hours} hr left`;
};
const reducedMotion = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
const scrollBehavior = () => reducedMotion() ? 'auto' : 'smooth';

// Videos in the watch history that were left partway, latest first. YouTube serves either of two
// renderers, at varying depths.
const unfinished = data => {
  const videos = new Map();
  const add = (id, title, length, percent) => {
    const seconds = length?.split(':').reduce((total, part) => total * 60 + Number(part), 0);
    if (!id || !title || !seconds || !(percent > 0 && percent < 95) || videos.has(id)) return;
    videos.set(id, { id, title, percent, left: timeLeft(seconds * (100 - percent) / 100), start: Math.floor(seconds * percent / 100) });
  };
  const find = (node, key) => {
    if (!node || typeof node !== 'object') return;
    if (node[key]) return node[key];
    for (const child of Object.values(node)) {
      const found = find(child, key);
      if (found) return found;
    }
  };
  const collect = node => {
    if (!node || typeof node !== 'object') return;
    const { videoRenderer: video, lockupViewModel: lockup } = node;
    if (video) add(video.videoId, video.title?.runs?.[0]?.text, video.lengthText?.simpleText,
      find(video.thumbnailOverlays, 'thumbnailOverlayResumePlaybackRenderer')?.percentDurationWatched);
    else if (lockup) {
      if (lockup.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') add(lockup.contentId, lockup.metadata?.lockupMetadataViewModel?.title?.content,
        find(lockup.contentImage, 'thumbnailBadgeViewModel')?.text, find(lockup.contentImage, 'thumbnailOverlayProgressBarViewModel')?.startPercent);
    } else Object.values(node).forEach(collect);
  };
  collect(data);
  return [...videos.values()];
};
// The history page carries its data in a script.
const fetchHistory = async () => {
  const page = await (await fetch('/feed/history')).text();
  return unfinished(JSON.parse(page.match(/var ytInitialData = (\{.+?\});<\/script>/s)?.[1] ?? 'null'));
};

// YouTube loads the account picture after the header, and Docent's button copies it.
const showAvatar = image => {
  if (image?.src) $('#docent-account')?.replaceChildren(el('img', { src: image.src, alt: '' }));
};
document.addEventListener('load', event => {
  if (event.target.closest?.('ytd-masthead #avatar-btn')) showAvatar(event.target);
  if (event.target.id === 'chatframe') themeChat();
}, true);
const menuKeys = menu => event => {
  if (!menu.hasAttribute('data-open')) return;
  const items = [...menu.querySelectorAll('.docent-menu-item')];
  if (!items.length) return;
  const index = items.indexOf(document.activeElement);
  const next = {
    ArrowDown: items[(index + 1) % items.length],
    ArrowUp: items[index <= 0 ? items.length - 1 : index - 1],
    Home: items[0],
    End: items.at(-1),
  }[event.key];
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.focus();
};
const showMenu = (open, event) => {
  const menu = $('#docent-menu');
  if (!menu || menu.hasAttribute('data-open') === open) return;
  menu.toggleAttribute('data-docent-still', Boolean(event && !event.detail) || (open && !event?.detail));
  menu.toggleAttribute('data-open', open);
  menu.inert = !open;
  menu.ariaHidden = String(!open);
  $('#docent-account').ariaExpanded = String(open);
  if (open && !event?.detail) menu.querySelector('.docent-menu-item')?.focus();
};
document.addEventListener('pointerdown', event => {
  if (!event.target.closest?.('#docent-menu, #docent-account')) showMenu(false);
  if (!event.target.closest?.('#docent-more')) showTopics(false);
}, true);

// Notifications open in a popup outside the header, so this tells docent.css they are open.
let notifications;
document.addEventListener('iron-overlay-opened', ({ target }) => {
  if (!document.documentElement.hasAttribute('data-docent') || !target.querySelector?.('ytd-multi-page-menu-renderer')) return;
  notifications = target;
  document.documentElement.toggleAttribute('data-docent-notif-open', true);
}, true);
document.addEventListener('iron-overlay-closed', ({ target }) => {
  if (target !== notifications) return;
  notifications = undefined;
  document.documentElement.toggleAttribute('data-docent-notif-open', false);
}, true);

// Never mutate <html dark>: when YouTube's appearance is "Use device theme", its router compares
// documentElement.hasAttribute('dark') to prefers-color-scheme on every navigation and forces a
// ?themeRefresh=1 hard reload if they disagree. Put dark/light on <body> instead (YouTube's
// [dark]/[light] token sheets match any element) and drive Docent's CSS from data-docent-theme.
const isDark = () => {
  const forced = settings?.enabled && ['light', 'dark'].includes(settings.theme);
  return forced ? settings.theme === 'dark' : document.documentElement.hasAttribute('dark');
};
const themeChat = () => {
  const doc = $('iframe#chatframe')?.contentDocument;
  if (!doc?.documentElement) return;
  const forced = settings?.enabled && ['light', 'dark'].includes(settings.theme);
  const dark = isDark();
  doc.documentElement.toggleAttribute('dark', dark);
  doc.documentElement.toggleAttribute('light', Boolean(forced && !dark));
  let style = doc.getElementById('docent-chat-style');
  if (!settings?.enabled) return style?.remove();
  if (!doc.head) return;
  if (!style) {
    style = doc.createElement('style');
    style.id = 'docent-chat-style';
    doc.head.append(style);
  }
  const [background, text, muted] = dark ? ['#161619', '#f4f3f0', '#a9a9af'] : ['#efefec', '#161618', '#5a5a61'];
  const css = `
    html:root, body, yt-live-chat-app, yt-live-chat-renderer {
      color-scheme: ${dark ? 'dark' : 'light'} !important;
      --yt-live-chat-background-color: ${background} !important;
      --yt-live-chat-header-background-color: ${background} !important;
      --yt-live-chat-action-panel-background-color: ${background} !important;
      --yt-live-chat-primary-text-color: ${text} !important;
      --yt-live-chat-secondary-text-color: ${muted} !important;
      --yt-live-chat-tertiary-text-color: ${muted} !important;
      --yt-spec-base-background: ${background} !important;
      --yt-spec-raised-background: ${background} !important;
      --yt-spec-text-primary: ${text} !important;
      --yt-spec-text-secondary: ${muted} !important;
      --yt-spec-outline: ${text}24 !important;
      background: ${background} !important;
      color: ${text} !important;
      border: none !important;
      box-shadow: none !important;
    }
    yt-live-chat-header-renderer #close-button, #close-button.yt-live-chat-header-renderer { display: none !important; }`;
  if (style.textContent !== css) style.textContent = css;
};
const applyTheme = () => {
  const root = document.documentElement;
  const enabled = Boolean(settings?.enabled);
  const forced = enabled && ['light', 'dark'].includes(settings.theme);
  const dark = isDark();
  if (enabled) root.dataset.docentTheme = dark ? 'dark' : 'light';
  else delete root.dataset.docentTheme;
  root.toggleAttribute('light', false);
  document.body?.toggleAttribute?.('dark', Boolean(forced && dark));
  document.body?.toggleAttribute?.('light', Boolean(forced && !dark));
  themeChat();
};
const themeObserver = new MutationObserver(() => applyTheme());

// The settings dialog. bridge.js saves a choice, and it comes back through docent-settings.
const save = change => document.dispatchEvent(new CustomEvent('docent-save', { detail: change }));
const SETTINGS = [
  ['shorts', 'Shorts on Home', 'Always there on channel pages and in search'],
  ['theme', 'Theme', '', [['Match YouTube', 'match'], ['Light', 'light'], ['Dark', 'dark']]],
  ['panel', 'Side panel opens on', 'When set to Chapters, stays closed if a video has none', [['Chapters', 'chapters'], ['Up next', 'related'], ['Closed', 'closed']]],
  ['mini', 'Mini player', 'When you leave a video that is playing', [['Card', 'card'], ['Slim bar', 'slim']]],
  ['cyclePlayerOptions', 'Player options', 'Tap speed or resolution to cycle in place, or open a dropdown', [['Dropdown', false], ['Cycle', true]]],
  ['theater', 'Remember theater mode', 'The next video opens the same way'],
];
const dialogOf = (id, label, props) => {
  let downOnBackdrop = false;
  const dialog = el('dialog', { id, className: 'docent-dialog', ariaLabel: label, tabIndex: -1,
    // YouTube's player listens for single keys anywhere on the page.
    onkeydown: event => event.stopPropagation(),
    onpointerdown(event) { downOnBackdrop = event.target === dialog; },
    onclick(event) {
      if (downOnBackdrop && event.target === dialog) dialog.close();
      downOnBackdrop = false;
    }, ...props });
  dialog.addEventListener('close', () => {
    const target = dialog.docentReturnFocus;
    dialog.docentReturnFocus = null;
    if (target?.isConnected && !$('.docent-dialog[open]')) target.focus({ preventScroll: true });
  });
  return dialog;
};
const dialogHead = (dialog, title, close) => el('div', { className: 'docent-dialog-head' }, el('h2', { textContent: title }),
  el('button', { type: 'button', title: close, ariaLabel: close, onclick: () => dialog.close() }, icon(CROSS)));
// One dialog at a time. A key press opens it at once; a click lets it ease in.
const openDialog = (id, event) => {
  const dialog = $(`#${id}`);
  const active = document.activeElement;
  const others = [...document.querySelectorAll('.docent-dialog[open]')].filter(other => other !== dialog);
  const inherited = others.find(other => other.contains?.(active))?.docentReturnFocus;
  others.forEach(other => { other.docentReturnFocus = null; other.close(); });
  if (!dialog || dialog.open) return;
  let trigger = inherited ?? active;
  if (!trigger || trigger === document.body || $('#docent-menu')?.contains?.(trigger)) trigger = $('#docent-account');
  dialog.docentReturnFocus = trigger;
  if (id === 'docent-settings') syncSettings();
  if (id === 'docent-tour') {
    const primary = dialog.querySelector('.docent-main');
    if (primary) primary.textContent = settings?.toured === true ? 'Done' : 'Start watching';
  }
  dialog.toggleAttribute('data-docent-still', !event?.detail);
  dialog.showModal();
  if (id === 'docent-settings') syncSettings(true);
  // The browser rings the first button it focuses. Only someone on the keyboard needs that.
  if (event?.detail) dialog.focus();
};
const settingsDialog = () => {
  const dialog = dialogOf('docent-settings', 'Docent settings');
  const ask = (type, label) => el('button', { type: 'button', textContent: label, onclick() { dialog.close(); document.dispatchEvent(new Event(type)); } });
  const other = (id, label) => el('button', { type: 'button', textContent: label, onclick: event => openDialog(id, event) });
  dialog.append(
    dialogHead(dialog, 'Docent settings', 'Close settings'),
    ...SETTINGS.map(([key, name, detail, choices]) => {
      const control = choices
        ? el('div', { className: 'docent-segments', ariaLabel: name },
          ...choices.map(([label, value]) =>
            Object.assign(el('button', { type: 'button', textContent: label, onclick: () => save({ [key]: value }) }), { docentChoice: [key, value] })),
          el('div', { className: 'docent-segments-active', ariaHidden: 'true' },
            ...choices.map(([label]) => el('span', { textContent: label }))))
        : Object.assign(el('button', { type: 'button', ariaLabel: name, onclick: () => save({ [key]: settings[key] !== true }) }), { docentChoice: [key, true] });
      control.setAttribute('role', choices ? 'group' : 'switch');
      return el('div', { className: 'docent-setting' },
        el('span', { className: 'docent-setting-name' }, el('strong', { textContent: name }), ...detail ? [el('small', { textContent: detail })] : []), control);
    }),
    el('hr', { className: 'docent-sep' }),
    el('div', { className: 'docent-settings-foot' }, other('docent-keys', 'Keyboard shortcuts'), other('docent-tour', 'What moved'),
      ask('docent-disable', 'Show the original YouTube'), ask('docent-open-settings', 'More settings')));
  return dialog;
};
// The keys are YouTube's, apart from the one for search and this list.
const shortcut = () => /Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
const keysDialog = () => {
  const dialog = dialogOf('docent-keys', 'Keyboard shortcuts');
  const keys = [['Search', `${shortcut()} or /`], ['Play or pause', 'K or Space'], ['Back or forward 10 seconds', 'J or L'], ['Back or forward 5 seconds', '← or →'],
    ['Slower or faster', '< or >'], ['Mute', 'M'], ['Captions', 'C'], ['Theater mode', 'T'], ['Mini player', 'I'], ['Full screen', 'F'], ['Next video', 'Shift N'], ['This list', '?']];
  const combo = key => {
    const parts = key.split(' or ');
    if (parts.length === 1) return el('kbd', { textContent: key });
    return el('span', { className: 'docent-key-combo' },
      ...parts.flatMap((part, i) => i ? [el('span', { textContent: 'or' }), el('kbd', { textContent: part })] : [el('kbd', { textContent: part })]));
  };
  dialog.append(dialogHead(dialog, 'Keyboard shortcuts', 'Close shortcuts'),
    el('div', { className: 'docent-key-list' }, ...keys.map(([what, key]) => el('div', {}, el('span', { textContent: what }), combo(key)))));
  return dialog;
};
// Shown once, on Home, and again from the settings.
const MOVED = [
  ['M9 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 2.5-5.5 6-5.5s6 2 6 5.5M16 5.5a3.5 3.5 0 0 1 0 6.2M18 15c2 .8 3 2.5 3 5', 'Channels are in Following', 'New videos first, the full list one click away.'],
  ['M5 4v16M10 4v16M14.5 4.5l4.5 15', 'Everything you saved is in Library', 'History, Watch later, playlists and liked videos.'],
  ['M4 4l16 16M9 5h6a3 3 0 0 1 3 3v6M18 18a3 3 0 0 1-3 1H9a3 3 0 0 1-3-3V7', 'Shorts are off Home', 'Turn them back on in Docent settings.'],
  ['M20 11a8 8 0 1 0-1.5 6M20 4v7h-7', 'Switch back any time', 'Click your picture, then Show the original YouTube.'],
];
const tourDialog = () => {
  const dialog = dialogOf('docent-tour', 'What moved', { onclose() {
    if (settings.toured === true) return;
    settings.toured = true;
    save({ toured: true });
  } });
  dialog.append(
    el('div', { className: 'docent-tour-head' },
      el('h1', { textContent: 'Same YouTube, less on screen' }),
      el('button', { type: 'button', title: 'Close', ariaLabel: 'Close', onclick: () => dialog.close() }, icon(CROSS))),
    ...MOVED.map(([d, title, text]) => el('div', { className: 'docent-moved' }, el('span', { className: 'docent-moved-icon' }, icon(d)),
      el('span', {}, el('strong', { textContent: title }), el('span', { textContent: text })))),
    el('div', { className: 'docent-tour-foot' },
      el('button', { type: 'button', className: 'docent-main', textContent: 'Start watching', onclick: () => dialog.close() }),
      el('button', { type: 'button', textContent: 'Show the original YouTube', onclick() { dialog.close(); document.dispatchEvent(new Event('docent-disable')); } })));
  return dialog;
};
// A short note in a corner, with a way back when there is one.
let clearToast = () => {};
const toast = (text, undo, corner = 'left') => {
  clearToast();
  let timer = null, leaveTimer = null, started = 0, remaining = undo ? 6000 : 2600, hovered = false, focused = false, leaving = false;
  const finish = () => {
    if (timer !== null) clearTimeout(timer);
    if (leaveTimer !== null) clearTimeout(leaveTimer);
    timer = leaveTimer = null;
    document.removeEventListener('visibilitychange', onVisibility);
    node.remove();
    if (clearToast === finish) clearToast = () => {};
  };
  clearToast = finish;
  const pause = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    remaining = Math.max(0, remaining - (Date.now() - started));
  };
  const resume = () => {
    if (timer !== null || leaving || hovered || focused || document.hidden) return;
    started = Date.now();
    timer = setTimeout(leave, remaining);
  };
  const leave = () => {
    if (leaving) return;
    leaving = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    node.dataset.leaving = '';
    node.addEventListener('transitionend', finish, { once: true });
    leaveTimer = setTimeout(finish, 200);
  };
  const onVisibility = () => document.hidden ? pause() : resume();
  const node = el('div', { id: 'docent-toast' }, text, ...undo ? [el('button', { type: 'button', textContent: 'Undo', onclick() { finish(); undo(); } })] : []);
  node.dataset.corner = corner;
  node.setAttribute('role', 'status');
  node.addEventListener('pointerenter', () => { hovered = true; pause(); });
  node.addEventListener('pointerleave', () => { hovered = false; resume(); });
  node.addEventListener('focusin', () => { focused = true; pause(); });
  node.addEventListener('focusout', event => {
    if (node.contains(event.relatedTarget)) return;
    focused = false;
    resume();
  });
  document.addEventListener('visibilitychange', onVisibility);
  document.body.append(node);
  resume();
};
const syncSettings = (instant = false) => {
  const dialog = $('#docent-settings');
  if (!dialog) return;
  dialog.querySelectorAll('button').forEach(button => {
    if (!button.docentChoice) return;
    const [key, value] = button.docentChoice;
    button[button.getAttribute('role') === 'switch' ? 'ariaChecked' : 'ariaPressed'] = String(settings[key] === value);
  });
  dialog.querySelectorAll('.docent-segments').forEach(group => {
    const overlay = group.querySelector('.docent-segments-active');
    const active = [...group.querySelectorAll('button')].find(button => button.ariaPressed === 'true');
    const width = overlay?.offsetWidth;
    if (!overlay || !active || !(width > 0)) {
      group.toggleAttribute('data-sliding', false);
      return;
    }
    const left = Math.max(0, active.offsetLeft - 3);
    const right = Math.max(0, width - (left + active.offsetWidth));
    if (instant) group.toggleAttribute('data-still', true);
    overlay.style.clipPath = `inset(0 ${right}px 0 ${left}px round 9px)`;
    group.toggleAttribute('data-sliding', true);
    if (instant) requestAnimationFrame(() => group.toggleAttribute('data-still', false));
  });
};
// Keep open popovers and measured segmented pills aligned when the viewport resizes.
addEventListener('resize', () => {
  showTopics(false);
  if ($('#docent-settings')?.open) syncSettings(true);
});

// Home keeps YouTube's first four categories beside the title. The rest open from More.
const chipsOf = header => [...header.querySelectorAll('#chips > yt-chip-cloud-chip-renderer, .ytChipBarViewModelChipWrapper')];
const isChosen = chip => chip.matches('[selected]') || Boolean(chip.querySelector('.ytChipShapeActive, .ytChipShapeActiveRedesign, [aria-selected=true]'));
const showTopics = (open, event) => {
  const menu = $('#docent-more-menu');
  if (!menu || menu.hasAttribute('data-open') === open) return;
  if (open) {
    menu.replaceChildren(...chipsOf(menu.closest('#header')).filter(chip => 'docentExtra' in chip.dataset).map(chip => {
      const button = el('button', { type: 'button', className: 'docent-menu-item', title: chip.textContent.trim(), textContent: chip.textContent.trim(), onclick() {
        showTopics(false);
        (chip.querySelector('button, a') ?? chip).click();
      } });
      button.setAttribute('role', 'menuitem');
      return button;
    }));
    const rect = $('#docent-more-button')?.getBoundingClientRect?.();
    menu.toggleAttribute('data-flip', Boolean(rect && rect.right < 212));
  }
  menu.toggleAttribute('data-docent-still', Boolean(event && !event.detail) || (open && !event?.detail));
  menu.toggleAttribute('data-open', open);
  menu.inert = !open;
  menu.ariaHidden = String(!open);
  $('#docent-more-button').ariaExpanded = String(open);
  if (open && !event?.detail) menu.querySelector('.docent-menu-item')?.focus();
};
// Narrows YouTube's list of channels to a name. YouTube loads more of it as the rows left leave room.
const syncChannels = () => {
  const find = $('#docent-find');
  if (!find) return;
  const words = find.value.trim().toLowerCase();
  let found = false, waiting = false, total = 0;
  document.querySelectorAll('ytd-browse:not([hidden]) :is(ytd-channel-renderer, ytd-continuation-item-renderer)').forEach(row => {
    if (row.matches('ytd-continuation-item-renderer')) { waiting = true; return; }
    total++;
    const match = (row.querySelector('#channel-title')?.textContent ?? '').toLowerCase().includes(words);
    row.toggleAttribute('data-docent-unmatched', !match);
    found ||= match;
  });
  const count = $('#docent-channel-count');
  const text = String(Math.max(count?.guideCount || 0, total));
  if (count && count.textContent !== text) count.textContent = text;
  const none = find.nextSibling, hidden = found || waiting || !words;
  if (none.hidden !== hidden) none.hidden = hidden;
};
// YouTube fills a page after it opens and again as filters change. Writes only what changed.
const syncFeed = () => {
  syncChannels();
  const start = $('#docent-start');
  const page = $('ytd-page-manager > ytd-browse:not([hidden])');
  if (start && page) {
    const nothing = start.dataset.library === 'watchLater'
      ? !page.querySelector('ytd-playlist-video-renderer, ytd-continuation-item-renderer')
      : Boolean(page.querySelector('ytd-feed-nudge-renderer, ytd-background-promo-renderer, ytd-item-section-renderer > #contents > ytd-message-renderer:first-child:last-child'))
      && !page.querySelector('ytd-video-renderer, yt-lockup-view-model, ytd-rich-item-renderer, ytd-playlist-video-renderer');
    if (start.dataset.gate !== 'true' && start.hidden === nothing) {
      start.hidden = !nothing;
      document.documentElement.toggleAttribute('data-docent-empty', nothing);
      start.parentNode.hidden = [...start.parentNode.children].every(child => child.hidden);
    }
  }
  const header = $('ytd-browse[page-subtype=home]:not([hidden]) ytd-rich-grid-renderer > #header');
  const chips = header ? chipsOf(header) : [];
  chips.forEach((chip, index) => chip.toggleAttribute('data-docent-extra', index > 3));
  let more = $('#docent-more');
  if (chips.length > 4) {
    if (!header.contains(more)) {
      more?.remove();
      const moreButton = el('button', {
        id: 'docent-more-button', type: 'button', ariaExpanded: 'false', ariaHasPopup: 'menu',
        onclick: event => showTopics(!$('#docent-more-menu').hasAttribute('data-open'), event),
      }, el('span'), icon('M7 10l5 5 5-5'));
      moreButton.setAttribute('aria-controls', 'docent-more-menu');
      const moreMenu = el('div', { id: 'docent-more-menu', inert: true, ariaHidden: 'true' });
      moreMenu.setAttribute('role', 'menu');
      moreMenu.addEventListener('keydown', menuKeys(moreMenu));
      more = el('div', { id: 'docent-more' }, moreButton, moreMenu);
      more.addEventListener('focusout', event => {
        if (moreMenu.hasAttribute('data-open') && !more.contains(event.relatedTarget)) showTopics(false);
      });
      (header.querySelector('#chips-wrapper') ?? header).append(more);
    }
    const chosen = chips.slice(4).find(isChosen);
    const button = more.firstChild, label = chosen?.textContent.trim() ?? 'More';
    if (button.firstChild.textContent !== label) button.firstChild.textContent = label;
    if (button.ariaPressed !== String(Boolean(chosen))) button.ariaPressed = String(Boolean(chosen));
  } else more?.remove();
  const shelf = settings?.shorts === true && $('ytd-browse[page-subtype=home]:not([hidden]) ytd-rich-shelf-renderer[is-shorts] #title-container');
  if (shelf && !shelf.querySelector('.docent-hide-shorts')) {
    shelf.append(el('button', { type: 'button', className: 'docent-hide-shorts', textContent: 'Hide from Home', onclick: () => save({ shorts: false }) }));
  }
};
let feedFrame;
const feedObserver = new MutationObserver(() => {
  feedFrame ??= requestAnimationFrame(() => { feedFrame = undefined; syncFeed(); });
});

// The mini player is YouTube's. Its own command also opens the page before the video, so when a link
// leaves a playing video, Docent gives the command and swaps in the page the link asked for.
let leaving, openingMini = false;
const openMini = () => {
  if (openingMini) return;
  openingMini = true;
  try {
    const button = $('#movie_player .ytp-miniplayer-button');
    if (button) button.click();
    else $('ytd-watch-flexy')?.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true,
      detail: { actionName: 'yt-activate-miniplayer-from-watch-action', args: null, optionalAction: false, returnValue: [] } }));
  } finally {
    // The native command can navigate on a later tick, including when opened from the menu.
    setTimeout(() => {
      // If activation was ignored, resume the original link once, without intercepting it again.
      const pending = leaving;
      leaving = undefined;
      if (pending) ($('ytd-app') ?? document).dispatchEvent(new CustomEvent('yt-navigate', {
        bubbles: true, composed: true, detail: pending,
      }));
      openingMini = false;
      syncMini();
    }, 100);
  }
};
document.addEventListener('yt-navigate', event => {
  const endpoint = event.detail?.endpoint;
  if (!endpoint) return;
  const url = endpoint.commandMetadata?.webCommandMetadata?.url;
  if (url && /^\/(watch|shorts)\b/.test(url)) {
    leaving = undefined;
    return;
  }
  if (leaving) {
    event.detail.endpoint = leaving.endpoint;
    leaving = undefined;
    return;
  }
  if (openingMini || !url || location.pathname !== '/watch' || !document.documentElement.hasAttribute('data-docent')) return;
  if (![1, 3].includes($('#movie_player')?.getPlayerState?.())) return;
  leaving = event.detail;
  event.stopImmediatePropagation();
  openMini();
}, true);

const PLAY = { d: 'M8 5l11 7-11 7z', fill: 'currentColor' }, PAUSE = { d: 'M8 5v14M16 5v14', 'stroke-width': 3.4 };
const miniButton = (id, label, d, onclick) => el('button', { id: `docent-mini-${id}`, type: 'button', title: label, ariaLabel: label, onclick }, icon(d));
const syncMini = () => {
  const mini = document.documentElement.hasAttribute('data-docent') && $('ytd-miniplayer.ytdMiniplayerComponentVisible, ytd-miniplayer[active]');
  const player = mini && $('#movie_player', mini);
  const id = player ? player.getVideoData?.()?.video_id : undefined;
  // The video in the mini player has no place among those to resume.
  document.querySelectorAll('#docent-keep > [data-video]').forEach(card => { card.hidden = Boolean(id) && card.dataset.video === id; });
  const info = player && $('.ytdMiniplayerInfoBarContent', mini);
  if (!info || !player.getPlayerState || !player.getCurrentTime || !player.getDuration) return;
  if (!$('#docent-mini-controls', info)) {
    document.querySelectorAll('#docent-mini-controls, #docent-mini-top, #docent-mini-progress').forEach(node => node.remove());
    const current = () => $('#movie_player');
    info.append(el('div', { id: 'docent-mini-controls', onclick: event => event.stopPropagation() },
      miniButton('play', 'Pause', '', () => current().getPlayerState() === 1 ? current().pauseVideo() : current().playVideo()),
      miniButton('next', 'Next video', 'M5 5l10 7-10 7zM19 5v14', () => current().nextVideo()),
      miniButton('size', 'Make bigger', 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7', () => save({ mini: 'card' })),
      miniButton('close', 'Close', CROSS, closeMini)));
    mini.append(
      el('div', { id: 'docent-mini-top' },
        miniButton('smaller', 'Make smaller', 'M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7', () => save({ mini: 'slim' })),
        miniButton('back', 'Back to the video', 'M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5', () => $('.ytp-miniplayer-expand-watch-page-button', mini)?.click())),
      el('div', { id: 'docent-mini-progress' }, el('span')));
    $('.ytdMiniplayerInfoBarSubtitle h1', info)?.append(el('span', { id: 'docent-mini-left' }));
  }
  const playing = player.getPlayerState() === 1, play = $('#docent-mini-play');
  if (play.dataset.playing !== String(playing)) {
    play.dataset.playing = String(playing);
    play.title = play.ariaLabel = playing ? 'Pause' : 'Play';
    play.replaceChildren(icon(''));
    for (const [name, value] of Object.entries(playing ? PAUSE : PLAY)) play.firstChild.firstChild.setAttribute(name, value);
  }
  const time = player.getCurrentTime(), length = player.getDuration(), known = length > 0 && !player.getVideoData?.()?.isLive;
  $('#docent-mini-progress > span').style.transform = known ? `scaleX(${Math.max(0, Math.min(1, time / length))})` : 'scaleX(0)';
  const left = $('#docent-mini-left'), text = known ? ` · ${timeLeft(length - time)}` : '';
  if (left && left.textContent !== text) left.textContent = text;
};
const closeMini = () => {
  const player = $('#movie_player'), id = player.getVideoData?.()?.video_id;
  const time = Math.floor(player.getCurrentTime()), done = time / player.getDuration();
  $('ytd-miniplayer .ytp-miniplayer-close-button')?.click();
  resumeVideos = undefined;
  syncMini();
  // YouTube's history keeps the place only for a signed-in viewer.
  if (!id || isSignedOut() || !(done > 0 && done < .95)) return;
  toast('Saved to Keep watching', () => navigate(`/watch?v=${id}&t=${time}s`, { watchEndpoint: { videoId: id, startTimeSeconds: time } }), 'right');
};
for (const type of ['play', 'pause', 'timeupdate']) document.addEventListener(type, syncMini, true);
document.addEventListener('yt-action', event => {
  if (/^yt-(de)?activate-miniplayer$|^yt-miniplayer-/.test(event.detail?.actionName)) setTimeout(syncMini);
}, true);

// A native select or cycle button covers the value shown in the player bar.
const picker = (id, label, choose) => {
  let pointer = false, pending;
  const select = el('select', { id, ariaLabel: label, onpointerdown() { pointer = true; }, onchange() {
    pending = undefined;
    choose($('#movie_player'), this.value);
    syncPlayer();
    // A mouse pick hands the keyboard back to YouTube's shortcuts. On Windows and Linux each arrow press
    // on a closed select is a change, so blurring then would send the next arrow to the player.
    if (pointer) this.blur();
    pointer = false;
  }, onblur() { pointer = false; } });
  return el('span', { className: 'docent-picker' },
    el('span', { ariaHidden: 'true' }), select,
    el('button', { type: 'button', hidden: true, onclick(event) {
      syncPlayer();
      const player = $('#movie_player');
      if (!player) return;
      // Paused streams may report the previous preference until playback resumes.
      const paused = id === 'docent-quality' && player.getPlayerState?.() === 2;
      const from = select.value;
      if (paused && pending?.player === player && pending.from === from
          && [...select.options].some(option => option.value === pending.to)) select.value = pending.to;
      const next = select.options[(select.selectedIndex + 1) % select.options.length];
      if (next) {
        pending = paused ? { player, from, to: next.value } : undefined;
        choose(player, next.value);
        if (id === 'docent-quality') toast(`Resolution: ${next.text}`);
      }
      syncPlayer();
      if (event.detail) this.blur();
    } }));
};
// Writes only what changed. The watch page's observer runs this, and every write would run it again.
const fillPicker = (select, choices, value, text) => {
  if (String([...select.options].map(option => [option.textContent, option.value])) !== String(choices)) {
    select.replaceChildren(...choices.map(([label, choice]) => new Option(label, choice)));
  }
  select.value = value;
  const chosen = select.options[select.selectedIndex]?.text ?? '';
  const title = `${select.ariaLabel}: ${chosen}`;
  text ??= chosen;
  if (select.previousSibling.textContent !== text) select.previousSibling.textContent = text;
  if (select.parentNode.title !== title) select.parentNode.title = title;
  const button = select.nextSibling;
  const action = `${title}. Activate to cycle.`;
  if (button.ariaLabel !== action) button.ariaLabel = action;
  const cycle = settings?.cyclePlayerOptions === true;
  if (select.hidden !== cycle) {
    const focused = document.activeElement === (cycle ? select : button);
    select.hidden = cycle;
    button.hidden = !cycle;
    if (focused) (cycle ? button : select).focus();
  }
};

// Shows the choices the player offers for this video and what it plays. YouTube lists the higher
// qualities only once the video starts, and its own menu can change the preferred quality without an
// event, so this runs on speed and quality changes and on the watch page's mutations.
const syncPlayer = () => {
  syncLive();
  const speed = $('#docent-speed'), quality = $('#docent-quality'), player = $('#movie_player');
  if (!speed || !quality || !player?.getPlaybackRate || !player.getAvailablePlaybackRates) return;
  const rate = player.getPlaybackRate();
  // The custom speed slider in YouTube's settings sets rates the list doesn't name.
  fillPicker(speed, [...new Set([...player.getAvailablePlaybackRates(), rate])].sort((a, b) => a - b).map(value => [`${value}×`, value]), rate);
  let qualities = player.getAvailableQualityData?.()?.filter(option => option.isPlayable) ?? [];
  if (!qualities.length) {
    const labels = { tiny: '144p', small: '240p', medium: '360p', large: '480p', highres: 'High res' };
    qualities = (player.getAvailableQualityLevels?.() ?? []).filter(level => !['auto', 'default', 'unknown'].includes(level))
      .map(quality => ({ quality, qualityLabel: labels[quality] ?? quality.replace(/^hd(\d+)$/, '$1p') }));
  }
  // A preferred quality above what this video offers matches no option; show what plays instead.
  const chosen = [player.getPreferredQuality?.(), player.getPlaybackQuality?.()]
    .find(value => value === 'auto' || qualities.some(option => option.quality === value)) ?? 'auto';
  // On Auto the picker shows the resolution playing now, and its list names Auto.
  const playing = player.getPlaybackQualityLabel?.();
  fillPicker(quality, [...qualities.map(option => [option.qualityLabel, option.quality]), [playing ? `Auto (${playing})` : 'Auto', 'auto']],
    chosen, chosen === 'auto' ? playing || 'Auto' : undefined);
};
const listening = new WeakSet();
const isSignedOut = () => globalThis.ytcfg?.get?.('LOGGED_IN') === false;
// A live stream shows where it plays in the speed picker's place, and a click catches up.
const syncLive = () => {
  const live = $('#docent-live'), player = $('#movie_player');
  if (!live) return;
  const hidden = !player?.getVideoData?.()?.isLive;
  if (live.hidden !== hidden) live.hidden = hidden;
  const speed = $('#docent-speed')?.parentNode;
  if (speed && speed.hidden === hidden) speed.hidden = !hidden;
  if (hidden) return;
  const atHead = player.isAtLiveHead() === true;
  if (live.hasAttribute('data-live') !== atHead) live.toggleAttribute('data-live', atHead);
  const text = atHead ? 'Live' : 'Go live', label = live.lastElementChild;
  if (label.textContent !== text) label.textContent = text;
};

// Why a video cannot play, for the reasons Docent has words for. YouTube's own screen stays for the rest,
// such as a check that the viewer is not a bot. Private and members-only are known by YouTube's English text.
const BLOCKED = {
  private: ['This video is private', 'Only people the owner picked can watch it.', 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z'],
  removed: ['This video is gone', 'It was removed by its owner or by YouTube.', 'M4 6h16v12H4zM4 4l16 16'],
  age: ['This video is for viewers 18 and over', 'YouTube needs to confirm your age once. Docent never sees your details.', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v5M12 16v.01', 'Confirm on YouTube'],
  members: ['For members of this channel', 'Join the channel to watch this one. YouTube handles the payment.', 'M12 4l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z', 'See membership'],
};
const blockedBy = watch => {
  const status = watch?.hasAttribute('player-unavailable') && watch.playerData?.playabilityStatus;
  if (!status) return;
  const words = `${status.reason} ${status.errorScreen?.playerInterstitialRenderer?.content?.interstitialViewModel?.title?.content}`;
  if (status.status === 'ERROR') return 'removed';
  if (status.desktopLegacyAgeGateReason) return 'age';
  if (/private video/i.test(words)) return 'private';
  if (status.errorScreen?.playerLegacyDesktopYpcOfferRenderer?.offerId === 'sponsors_only_video' || /members-only|join this channel/i.test(words)) return 'members';
};
const blockedScreen = (watch, kind) => {
  const [title, text, d, action] = BLOCKED[kind];
  const channel = $('ytd-watch-metadata #channel-name a', watch)?.textContent.trim();
  // YouTube's button asks for the age, or shows what membership costs.
  const act = () => {
    const own = kind === 'members' ? $('#sponsor-button button', watch) : $('#error-screen button, #error-screen a', watch);
    if (own) own.click();
    else location.assign(SIGN_IN);
  };
  return el('section', { id: 'docent-blocked' }, el('span', { className: 'docent-blocked-icon' }, icon(d)),
    el('h1', { textContent: kind === 'members' && channel ? `For members of ${channel}` : title }), el('p', { textContent: text }),
    action ? el('button', { type: 'button', className: 'docent-main', textContent: action, onclick: act })
      : appLink('/', browse(HOME[2]), { className: 'docent-back-home', textContent: 'Back to Home' }));
};

// What plays after a video: the next one in its playlist, or the one YouTube picked.
const upNext = data => {
  const page = data?.contents?.twoColumnWatchNextResults;
  const listed = page?.playlist?.playlist?.contents?.map(item => item.playlistPanelVideoRenderer).filter(Boolean);
  if (listed) {
    const video = listed[listed.findIndex(item => item.selected) + 1];
    return video && { id: video.videoId, title: video.title?.simpleText, about: [video.shortBylineText?.runs?.[0]?.text, video.lengthText?.simpleText] };
  }
  const id = page?.autoplay?.autoplay?.sets?.[0]?.autoplayVideo?.watchEndpoint?.videoId;
  const find = (node, test) => {
    if (!node || typeof node !== 'object') return;
    const found = test(node);
    if (found) return found;
    for (const child of Object.values(node)) {
      const deeper = find(child, test);
      if (deeper) return deeper;
    }
  };
  return id && find(page.secondaryResults, ({ lockupViewModel: lockup, compactVideoRenderer: video }) => {
    if (lockup?.contentId === id) {
      const about = lockup.metadata?.lockupMetadataViewModel;
      return { id, title: about?.title?.content, about: [about?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content,
        find(lockup.contentImage, node => node.thumbnailBadgeViewModel?.text)] };
    }
    if (video?.videoId === id) return { id, title: video.title?.simpleText, about: [video.shortBylineText?.runs?.[0]?.text, video.lengthText?.simpleText] };
  });
};
// The end of a video. YouTube's own countdown keeps running out of sight, and this shows and cancels it.
let endedTimer, endedLeaveTimer;
const syncEnded = () => {
  const player = $('#movie_player');
  const slimMini = Boolean(player?.closest?.('ytd-miniplayer') && document.documentElement.dataset.docentMini === 'slim');
  const over = !slimMini && document.documentElement.hasAttribute('data-docent-watch') && player?.getPlayerState?.() === 0 && !player.classList.contains('ad-showing');
  const shown = $('#docent-ended');
  const next = over && (shown?.docentNext ?? upNext($('ytd-watch-flexy')?.data));
  if (!next?.title) {
    clearInterval(endedTimer);
    endedTimer = undefined;
    if (shown && !('leaving' in shown.dataset)) {
      shown.dataset.leaving = '';
      clearTimeout(endedLeaveTimer);
      endedLeaveTimer = setTimeout(() => { endedLeaveTimer = undefined; shown.remove(); }, 160);
    }
    return;
  }
  if (endedLeaveTimer !== undefined) {
    clearTimeout(endedLeaveTimer);
    endedLeaveTimer = undefined;
  }
  if (shown && 'leaving' in shown.dataset) delete shown.dataset.leaving;
  const counting = () => {
    const overlay = $('.ytp-autonav-endscreen-countdown-overlay', player);
    const seconds = overlay && overlay.style.display !== 'none' && $('.ytp-autonav-endscreen-upnext-header-countdown-number', overlay)?.textContent.trim();
    return /^\d+$/.test(seconds) ? seconds : '';
  };
  if (!shown) {
    const cancel = el('button', { type: 'button', textContent: 'Cancel', onclick() { $('.ytp-autonav-endscreen-upnext-cancel-button', player)?.click(); syncEnded(); } });
    const playIcon = svg('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'currentColor', stroke: 'none' }, svg('path', { d: 'M8 5l11 7-11 7z', stroke: 'none' }));
    const card = el('div', { id: 'docent-ended', onclick: event => event.stopPropagation() }, el('img', { src: `https://i.ytimg.com/vi/${next.id}/mqdefault.jpg`, alt: '' }),
      el('div', {}, el('span', { className: 'docent-ended-note' }), el('h2', { textContent: next.title }), el('span', { textContent: next.about.filter(Boolean).join(' · ') }),
        el('div', { className: 'docent-ended-buttons' },
          el('button', { type: 'button', className: 'docent-main', onclick: () => player.nextVideo() }, playIcon, 'Play'),
          el('button', { type: 'button', className: 'docent-replay', onclick() { player.seekTo(0); player.playVideo(); } }, icon('M4 11a8 8 0 1 1 1.5 6M4 5v6h6'), 'Replay'), cancel)));
    card.docentNext = next;
    player.append(card);
    endedTimer ??= setInterval(syncEnded, 250);
  }
  const seconds = counting(), note = $('.docent-ended-note', player), text = seconds ? `Playing in ${seconds}` : 'Up next';
  if (note.textContent !== text) note.textContent = text;
  if (note.parentNode.lastElementChild.lastElementChild.hidden !== !seconds) note.parentNode.lastElementChild.lastElementChild.hidden = !seconds;
};
for (const type of ['play', 'ended', 'seeking', 'timeupdate']) document.addEventListener(type, syncEnded, true);

// Docent steps aside on a page it no longer knows, and leaves YouTube's version as it is. The header stays.
let healthTimer;
const pause = () => {
  const root = document.documentElement;
  settleObserver.disconnect();
  restoreWatch();
  restoreWatch = suspendWatch = () => {};
  for (const id of ['top', 'tabs', 'reopen', 'autoplay', 'blocked', 'paused']) $(`#docent-${id}`)?.remove();
  for (const name of ['watch', 'gate', 'empty', 'channels', 'blocked', 'comments', 'to-watch']) root.toggleAttribute(`data-docent-${name}`, false);
  delete root.dataset.docentPanel;
  root.toggleAttribute('data-docent-paused', true);
  const note = el('section', { id: 'docent-paused' },
    el('div', {}, el('h1', { textContent: 'Docent is paused here' }), el('span', { textContent: 'YouTube changed this page. You are seeing its own version until Docent catches up. Everything else works.' })),
    el('div', {}, el('a', { textContent: 'Report it', href: REPORT, target: '_blank', rel: 'noreferrer' }), el('button', { type: 'button', className: 'docent-main', textContent: 'Try again', onclick: () => setup() })));
  note.setAttribute('role', 'status');
  ($('ytd-page-manager') ?? document.body).prepend(note);
  scheduleResize();
};
// The parts of a page Docent cannot do without.
const isKnown = () => location.pathname === '/watch' ? Boolean($('ytd-watch-flexy #secondary-inner') && $('ytd-watch-flexy #below'))
  : location.pathname !== '/' || Boolean($('ytd-browse[page-subtype=home] :is(ytd-rich-grid-renderer, ytd-section-list-renderer, ytd-feed-nudge-renderer)'));

let resizeFrame, settingUp = false;
const scheduleResize = () => {
  resizeFrame ??= requestAnimationFrame(() => {
    resizeFrame = undefined;
    dispatchEvent(new Event('resize'));
  });
};
const settleObserver = new MutationObserver(() => {
  if (settings?.enabled && location.pathname === '/watch' && isSettled($('ytd-watch-flexy'))) setup();
});
const tab = ([, path, id], current, label) => appLink(path, browse(id), { textContent: label, ariaCurrent: current ? 'page' : null });
const ensureShell = (page, inLibrary, signedOut) => {
  const masthead = $('ytd-masthead');
  if (!masthead || !document.body) return;
  // YouTube's app builds its row inside the masthead some time after the page's HTML arrives.
  const row = $('ytd-masthead > #container') ?? masthead;
  let header = $('#docent-header');
  if (!header?.isConnected || shellSignedOut !== signedOut) {
    shellSignedOut = signedOut;
    header?.remove();
    const item = (label, action) => {
      const node = typeof action === 'string'
        ? el('a', { className: 'docent-menu-item', textContent: label, href: action })
        : el('button', { type: 'button', className: 'docent-menu-item', textContent: label, onclick(event) { showMenu(false); action(event); } });
      node.setAttribute('role', 'menuitem');
      return node;
    };
    const account = el('button', {
      id: 'docent-account', type: 'button', title: 'You', ariaLabel: 'You, account and settings',
      ariaExpanded: 'false', ariaHasPopup: 'menu',
      onclick: event => showMenu(!$('#docent-menu').hasAttribute('data-open'), event),
    }, icon(YOU));
    account.setAttribute('aria-controls', 'docent-menu');
    const menu = el('div', { id: 'docent-menu', inert: true, ariaHidden: 'true' },
      ...signedOut ? [] : [
        item('Upload or go live', '/upload'),
        item('Switch account', '/channel_switcher'),
        item('YouTube settings', '/account'),
        el('hr', { className: 'docent-sep' }),
      ],
      item('Docent settings', event => openDialog('docent-settings', event)),
      item('Keyboard shortcuts', event => openDialog('docent-keys', event)),
      item('Show the original YouTube', () => document.dispatchEvent(new Event('docent-disable'))));
    menu.setAttribute('role', 'menu');
    menu.addEventListener('keydown', menuKeys(menu));
    const onMenuFocusOut = event => {
      if (menu.hasAttribute('data-open') && !menu.contains(event.relatedTarget) && !account.contains(event.relatedTarget)) showMenu(false);
    };
    menu.addEventListener('focusout', onMenuFocusOut);
    account.addEventListener('focusout', onMenuFocusOut);
    header = el('div', { id: 'docent-header' },
      el('div', { className: 'docent-lead' },
        appLink('/', browse(HOME[2]), { id: 'docent-logo', title: 'YouTube home', ariaLabel: 'YouTube home' }, logo()),
        el('nav', { id: 'docent-nav', ariaLabel: 'Main' },
          tab(HOME, page === '/', 'Home'),
          tab(FOLLOWING, [FOLLOWING[1], CHANNELS[1]].includes(page), 'Following'),
          tab(LIBRARY[0], inLibrary, 'Library'))),
      ...signedOut ? [el('a', { id: 'docent-sign-in', className: 'docent-sign-in', textContent: 'Sign in', href: SIGN_IN })] : [],
      account, menu);
    row.append(header);
  } else {
    if (header.parentNode !== row) row.append(header);
    const active = [page === '/', [FOLLOWING[1], CHANNELS[1]].includes(page), inLibrary];
    const navLinks = $('#docent-nav', header)?.children;
    if (navLinks) for (let i = 0; i < active.length; i++) {
      if (navLinks[i]) navLinks[i].ariaCurrent = active[i] ? 'page' : null;
    }
  }
  if (!$('#docent-settings')?.isConnected) document.body.append(settingsDialog());
  if (!$('#docent-keys')?.isConnected) document.body.append(keysDialog());
  if (!$('#docent-tour')?.isConnected) document.body.append(tourDialog());
  showAvatar($('ytd-masthead #avatar-btn img'));
  const searchbox = $('yt-searchbox');
  if (searchbox && !$('#docent-kbd', searchbox)) searchbox.append(el('kbd', { id: 'docent-kbd', textContent: shortcut() }));
};
const ensurePlayerControls = () => playerControls ??= {
  speed: picker('docent-speed', 'Playback speed', (current, rate) => current.setPlaybackRate(Number(rate))),
  live: el('button', { id: 'docent-live', type: 'button', className: 'ytp-button docent-live', hidden: true, title: 'Jump to live', ariaLabel: 'Jump to live', onclick() { $('#movie_player').seekToLiveHead(); syncLive(); } },
    el('span', { className: 'docent-live-dot' }), el('span')),
  quality: picker('docent-quality', 'Video resolution', (current, value) => current.setPlaybackQualityRange(value)),
  pip: el('button', { type: 'button', className: 'ytp-button docent-pip', title: 'Picture-in-picture', ariaLabel: 'Picture-in-picture', onclick: () => $('#movie_player').togglePictureInPicture() },
    svg('svg', { viewBox: '0 0 24 24', width: 24, height: 24, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linejoin': 'round' },
      svg('rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }),
      svg('rect', { x: 12, y: 11, width: 7, height: 6, rx: .8, fill: 'currentColor', stroke: 'none' }))),
};
function setup(tries = 0) {
  if (settingUp) return;
  settingUp = true;
  try {
    build(tries);
  } catch (error) {
    console.error('Docent could not set up this page.', error);
    pause();
  } finally {
    settingUp = false;
  }
}
// Whether the watch page shows the address's video. A video that is gone never gets an id.
const isSettled = watch => watch?.getAttribute('video-id') === new URLSearchParams(location.search).get('v') || (!watch?.getAttribute('video-id') && Boolean(blockedBy(watch)));
function build(tries) {
  clearTimeout(setupTimer);
  settleObserver.disconnect();
  const root = document.documentElement;
  const onWatchPage = location.pathname === '/watch';
  const on = Boolean(settings?.enabled);
  const wasOn = root.hasAttribute('data-docent');
  const wasWatch = root.hasAttribute('data-docent-watch');
  const prevBlocked = root.hasAttribute('data-docent-blocked');
  const prevPaused = root.hasAttribute('data-docent-paused');
  const prevClosed = root.dataset.docentPanel === 'closed';
  if (!on) {
    restoreWatch();
    restoreWatch = suspendWatch = () => {};
    keptPanel = theaterVideo = shellSignedOut = playerControls = undefined;
    clearToast();
    clearTimeout(endedLeaveTimer);
    endedLeaveTimer = undefined;
    clearTimeout(healthTimer);
    clearInterval(endedTimer);
    endedTimer = undefined;
    feedObserver.disconnect();
    document.querySelectorAll('[data-docent-node]').forEach(node => node.remove());
    for (const name of ['docent', 'docent-watch', 'docent-gate', 'docent-empty', 'docent-channels', 'docent-paused', 'docent-blocked', 'docent-comments', 'docent-to-watch', 'docent-notif-open']) {
      root.toggleAttribute(`data-${name}`, false);
    }
    delete root.dataset.docentPanel;
    applyTheme();
    if (wasOn) scheduleResize();
    return;
  }
  const page = location.pathname + (location.pathname === '/playlist' ? `?list=${new URLSearchParams(location.search).get('list')}` : '');
  const libraryPage = LIBRARY.find(([, path]) => path === page)?.[3];
  const inLibrary = Boolean(libraryPage);
  const signedOut = isSignedOut();
  // yt-navigate-finish fires before the watch page shows the new video. Keep the persistent shell,
  // tabs, panel state and player controls intact while waiting for ytd-watch-flexy's video-id to settle.
  const waitingWatch = onWatchPage ? $('ytd-watch-flexy') : null;
  if (tries < 100 && (!$('ytd-masthead') || (onWatchPage && !isSettled(waitingWatch)))) {
    suspendWatch();
    for (const id of ['top', 'blocked', 'paused', 'ended']) $(`#docent-${id}`)?.remove();
    for (const name of ['gate', 'empty', 'channels', 'paused', 'blocked']) root.toggleAttribute(`data-docent-${name}`, false);
    root.toggleAttribute('data-docent', true);
    root.toggleAttribute('data-docent-watch', onWatchPage);
    applyTheme();
    if (onWatchPage) root.dataset.docentPanel ??= settings.panel === 'closed' ? 'closed' : 'opening';
    else delete root.dataset.docentPanel;
    feedObserver.disconnect();
    clearTimeout(healthTimer);
    ensureShell(page, inLibrary, signedOut);
    if (waitingWatch) settleObserver.observe(waitingWatch, { attributes: true, attributeFilter: ['video-id', 'player-unavailable'] });
    setupTimer = setTimeout(setup, 50, tries + 1);
    return;
  }
  if (!document.body) return;
  restoreWatch();
  restoreWatch = suspendWatch = () => {};
  if (!onWatchPage) keptPanel = theaterVideo = undefined;
  clearToast();
  clearTimeout(endedLeaveTimer);
  endedLeaveTimer = undefined;
  clearTimeout(healthTimer);
  clearInterval(endedTimer);
  endedTimer = undefined;
  feedObserver.disconnect();
  for (const id of ['top', 'tabs', 'reopen', 'autoplay', 'blocked', 'paused', 'ended']) $(`#docent-${id}`)?.remove();
  if (!onWatchPage && playerControls) {
    Object.values(playerControls).forEach(node => node.remove());
    playerControls = undefined;
  }
  root.toggleAttribute('data-docent', true);
  root.toggleAttribute('data-docent-watch', onWatchPage);
  root.toggleAttribute('data-docent-gate', false);
  root.toggleAttribute('data-docent-empty', false);
  root.toggleAttribute('data-docent-channels', false);
  root.toggleAttribute('data-docent-paused', false);
  root.toggleAttribute('data-docent-blocked', false);
  root.toggleAttribute('data-docent-comments', false);
  root.toggleAttribute('data-docent-to-watch', false);
  if (!onWatchPage) delete root.dataset.docentPanel;
  applyTheme();
  ensureShell(page, inLibrary, signedOut);

  // Above YouTube's own page: videos to resume on Home, channels on Following, the lists on Library.
  // A page with nothing to list says so there, with a way to begin.
  const kind = page === '/' ? 'home' : page === FOLLOWING[1] ? 'following' : page === CHANNELS[1] ? 'channels' : inLibrary ? 'library' : null;
  if (kind) {
    const gate = signedOut && kind !== 'home';
    const about = kind === 'channels' ? 'following' : kind;
    const [title, text] = EMPTY[signedOut ? `${about}Out` : libraryPage ?? about];
    const start = el('div', { id: 'docent-start', hidden: !gate }, el('h1', { textContent: title }), el('p', { textContent: text }),
      gate ? el('a', { className: 'docent-sign-in', textContent: 'Sign in', href: SIGN_IN })
        : el('div', { className: 'docent-topics', ariaLabel: 'Topics', hidden: kind !== 'home' }, ...TOPICS.map(topic =>
          appLink(`/results?search_query=${topic}`, { searchEndpoint: { query: topic } }, { className: 'docent-topic', textContent: topic }))));
    if (libraryPage) start.dataset.library = libraryPage;
    start.dataset.gate = String(gate);
    root.toggleAttribute('data-docent-gate', gate);
    root.toggleAttribute('data-docent-channels', kind === 'channels' && !gate);
    const top = el('section', { id: 'docent-top' });
    $('ytd-page-manager')?.prepend(top);
    if (kind === 'home' && !signedOut) {
      const cards = el('div', { id: 'docent-keep', ariaBusy: 'false' });
      const keep = el('div', { hidden: true }, el('h2', { textContent: 'Keep watching' }), cards);
      top.append(keep);
      // Holds the row's place while it loads, so the feed below doesn't jump.
      if (!resumeVideos) {
        cards.ariaBusy = 'true';
        cards.append(...[78, 64, 70].map(width => {
          const line = el('span', { className: 'docent-bone' });
          line.style.width = `${width}%`;
          return el('div', { className: 'docent-keep-bone', ariaHidden: 'true' }, el('span', { className: 'docent-bone' }), el('span', {}, line, el('span', { className: 'docent-bone' })));
        }));
        keep.hidden = false;
      }
      // Fetched again only after a video has been opened.
      resumeVideos ??= fetchHistory();
      resumeVideos.then(videos => {
        if (!top.isConnected) return;
        // A video taken off the row comes back once it has been watched further.
        const keyOf = ({ id, percent }) => `${id}:${Math.floor(percent)}`;
        const drop = dropped => {
          settings.dropped = dropped;
          save({ dropped });
          fill();
        };
        const fill = () => {
          const dropped = settings.dropped ?? [];
          const shown = videos.filter(video => !dropped.includes(keyOf(video))).slice(0, 3);
          cards.ariaBusy = 'false';
          cards.replaceChildren(...shown.map(video => {
            const { id, title, percent, left, start: seconds } = video;
            const done = el('span', { className: 'docent-done' });
            done.style.width = `${percent}%`;
            const card = el('div', { className: 'docent-keep-card' },
              appLink(`/watch?v=${id}&t=${seconds}s`, { watchEndpoint: { videoId: id, startTimeSeconds: seconds } }, {},
                el('span', { className: 'docent-still' }, el('img', { src: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, alt: '' }), done),
                el('span', { className: 'docent-about' }, el('span', { className: 'docent-title', textContent: title }), el('span', { textContent: left }))),
              el('button', { type: 'button', title: 'Remove from Keep watching', ariaLabel: `Remove ${title} from Keep watching`, onclick(event) {
                const before = settings.dropped ?? [];
                drop([...before, keyOf(video)].slice(-50));
                // Someone on the keyboard stays in the row.
                if (!event.detail) $('#docent-keep button')?.focus();
                toast('Removed from Keep watching', () => drop(before));
              } }, icon(CROSS)));
            card.dataset.video = id;
            return card;
          }));
          keep.hidden = !shown.length;
          top.hidden = [...top.children].every(child => child.hidden);
          syncMini();
        };
        fill();
      }, () => { resumeVideos = undefined; cards.ariaBusy = 'false'; keep.hidden = true; top.hidden = start.hidden; });
    } else if (kind === 'following' && !gate) {
      const channels = el('div', { id: 'docent-subscriptions', ariaLabel: 'Channels' });
      channels.setAttribute('role', 'group');
      top.append(channels);
      loadGuide().then(links => {
        if (channels.isConnected && links.length) channels.replaceChildren(...links, appLink(CHANNELS[1], browse(CHANNELS[2]), { className: 'docent-channel docent-all' },
          el('span', { className: 'docent-all-icon' }, icon('M5 7h14M5 12h14M5 17h9')), el('span', { textContent: CHANNELS[0] })));
      });
    } else if (kind === 'channels' && !gate) {
      // YouTube's own list follows, with its order, notification and unfollow controls.
      const count = el('span', { id: 'docent-channel-count' });
      const none = el('p', { hidden: true, textContent: 'No channel by that name.' });
      none.setAttribute('role', 'status');
      top.append(el('div', { id: 'docent-channels' },
        el('div', { className: 'docent-channels-head' },
          appLink(FOLLOWING[1], browse(FOLLOWING[2]), { title: 'Back to Following', ariaLabel: 'Back to Following' }, icon('M15 5l-7 7 7 7')),
          el('h1', { textContent: CHANNELS[0] }), count),
        el('input', { id: 'docent-find', type: 'search', value: '', placeholder: 'Find a channel', ariaLabel: 'Find a channel', autocomplete: 'off', oninput: syncChannels }),
        none));
      loadGuide().then(links => {
        if (!count.isConnected) return;
        count.guideCount = links.length;
        syncChannels();
      });
    } else if (kind === 'library' && !gate) {
      top.append(el('nav', { id: 'docent-library', ariaLabel: 'Library' }, ...LIBRARY.map(list => tab(list, list[1] === page, list[0]))));
    }
    top.append(start);
    top.hidden = [...top.children].every(child => child.hidden);
    if ($('ytd-page-manager')) feedObserver.observe($('ytd-page-manager'), { childList: true, subtree: true, attributes: true, attributeFilter: ['selected', 'aria-selected', 'hidden'] });
    syncFeed();
  }
  syncMini();
  if (onWatchPage) resumeVideos = undefined;
  if (page === '/' && settings.toured === false) openDialog('docent-tour', { detail: 1 });
  // YouTube fills a page after it opens, so a missing part counts only once it has had time.
  healthTimer = setTimeout(() => { if (navigator.onLine && !blockedBy($('ytd-watch-flexy')) && !isKnown()) pause(); }, 12000);
  const watch = onWatchPage && $('ytd-watch-flexy');
  if (!watch) {
    if (!wasOn || wasWatch || prevBlocked || prevPaused) scheduleResize();
    return;
  }
  const blocked = blockedBy(watch);
  if (blocked) {
    delete root.dataset.docentPanel;
    root.dataset.docentBlocked = blocked;
    watch.before(blockedScreen(watch, blocked));
    if (!prevBlocked) scheduleResize();
    return;
  }
  const panels = $('#panels', watch);
  const videoId = watch.getAttribute('video-id');
  const playlistId = new URLSearchParams(location.search).get('list');
  let activePanel, activeChat, opener, lastTrigger, fullscreenPanel, lastTab, wanted, wantedTimer, asked;
  const surface = name => {
    const selector = { related: '#related', chat: '#chat-container', playlist: '#playlist:not([hidden])' }[name];
    return name === 'native' ? activePanel : selector ? $(selector, watch) : null;
  };
  const chatFrame = () => $('#chat-container ytd-live-chat-frame', watch);
  const inFullscreen = () => document.fullscreenElement || watch.hasAttribute('fullscreen');
  // ponytail: desktop watch-next data; update this path if YouTube changes how it advertises chat.
  const videoData = () => watch.data?.currentVideoEndpoint?.watchEndpoint?.videoId === watch.getAttribute('video-id') ? watch.data : null;
  const chatData = () => videoData()?.contents?.twoColumnWatchNextResults?.conversationBar?.liveChatRenderer ?? null;
  const expandChat = () => {
    activeChat = chatFrame();
    if (!activeChat || activeChat.hasAttribute('collapsed')) watch.toggleLiveChatPanel?.(false);
    themeChat();
  };
  let requested;
  const isExpanded = panel => panel?.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
  const hasTranscript = panel => panel?.querySelector('transcript-segment-view-model, ytd-transcript-renderer, ytd-transcript-search-panel-renderer');
  const expandedPanels = () => [...watch.querySelectorAll('#panels > ytd-engagement-panel-section-list-renderer[visibility=ENGAGEMENT_PANEL_VISIBILITY_EXPANDED]')]
    .filter(panel => panel.isConnected && panel.getAttribute('target-id') !== 'engagement-panel-ads');
  const matchesRequest = (panel, name) => isExpanded(panel) && !(name === 'chapters' && hasTranscript(panel));
  const panelFor = name => (name === 'transcript' && expandedPanels().find(hasTranscript))
    || PANELS[name]?.map(id => $(`#panels > [target-id="${id}"]`, watch)).find(Boolean);
  // YouTube's own controls load a panel that isn't on the page yet.
  const openerFor = name => name === 'transcript' ? $('ytd-video-description-transcript-section-renderer button', watch)
    : name === 'chapters' && $('.ytp-chapter-title-content', watch)?.textContent ? $('button.ytp-chapter-title', watch) : null;
  const pageComments = () => $('ytd-comments#comments:not([hidden])', watch);
  // CSS selects one native component. Do not close, move, or rebuild it: drafts and reading
  // positions belong to YouTube.
  const show = (name, panel) => {
    const wasClosed = root.dataset.docentPanel === 'closed';
    fullscreenPanel = undefined;
    if (name !== 'opening') {
      wanted = undefined;
      clearTimeout(wantedTimer);
    }
    requested = undefined;
    activePanel?.removeAttribute('data-docent-native');
    activePanel = panel;
    panel?.setAttribute('data-docent-native', '');
    root.dataset.docentPanel = name;
    keptPanel = { videoId, playlistId, name };
    lastTab = pressedTab() ?? lastTab;
    syncTabs();
    // The player takes the column's room, or gives it back.
    if (wasClosed !== (name === 'closed')) scheduleResize();
  };
  // The panel showing is gone, so the column goes back to the list that is always there.
  const close = () => {
    const focused = surface(root.dataset.docentPanel)?.contains(document.activeElement);
    const next = surface('playlist') ? 'playlist' : 'related';
    show(next);
    const target = opener?.checkVisibility() ? opener : tabs[next];
    if (focused || document.activeElement === document.body) target.focus({ preventScroll: true });
  };
  const closeColumn = () => {
    show('closed');
    keptPanel.byViewer = true;
    reopen.focus({ preventScroll: true });
  };
  const pressedTab = () => {
    const name = root.dataset.docentPanel;
    if (name === 'native') {
      // YouTube's combined "In this video" panel has no id, so the tab that opened it stands for it.
      if (hasTranscript(activePanel)) return 'transcript';
      const id = activePanel?.getAttribute('target-id');
      return Object.keys(PANELS).find(key => id ? PANELS[key].includes(id) : opener === tabs[key]);
    }
    return name === 'opening' ? wanted : tabs[name] && name;
  };
  // Comments without a panel stay under the video, so they cannot open the column.
  const canOpen = name => name && !tabs[name].hidden && (name !== 'comments' || panelFor(name));
  const reopenTab = () => canOpen(lastTab) ? lastTab : Object.keys(tabs).find(canOpen) ?? 'related';
  const select = name => {
    opener = tabs[name];
    if (!PANELS[name]) {
      if (name === 'chat' ? !chatData() : !surface(name)) return;
      show(name);
      if (name === 'chat') expandChat();
      return;
    }
    requested = ['chapters', 'transcript'].includes(name) ? name : undefined;
    const panel = panelFor(name);
    // YouTube leaves a panel expanded when another tab covers it, and announces nothing on a second open.
    if (matchesRequest(panel, name)) show('native', panel);
    else if (openerFor(name)) openerFor(name).click();
    else if (panel) panel.showPanel?.();
    // YouTube gives some videos no comments panel. Their comments stay under the video.
    else if (name === 'comments') pageComments()?.scrollIntoView({ behavior: scrollBehavior() });
  };
  const tabs = Object.fromEntries([['playlist', 'Playlist'], ['chat', 'Chat'], ['chapters', 'Chapters'], ['transcript', 'Transcript'], ['comments', 'Comments'], ['related', 'Up next']]
    .map(([name, label]) => {
      const button = el('button', { id: `docent-tab-${name}`, type: 'button', textContent: label, onclick: () => select(name) });
      button.setAttribute('role', 'tab');
      return [name, button];
    }));
  const tabList = el('div', { className: 'docent-tab-list', ariaLabel: 'About this video', onkeydown(event) {
    const visibleTabs = Object.values(tabs).filter(button => !button.hidden);
    if (!visibleTabs.length) return;
    const index = visibleTabs.indexOf(document.activeElement);
    const next = {
      ArrowRight: visibleTabs[(index + 1) % visibleTabs.length],
      ArrowLeft: visibleTabs[index <= 0 ? visibleTabs.length - 1 : index - 1],
      Home: visibleTabs[0],
      End: visibleTabs.at(-1),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    for (const button of Object.values(tabs)) set(button, 'tabIndex', button === next ? 0 : -1);
    next.focus({ preventScroll: true });
    reveal(next);
  } }, ...Object.values(tabs));
  tabList.setAttribute('role', 'tablist');
  const tabBar = el('div', { id: 'docent-tabs' },
    tabList,
    el('button', { id: 'docent-close', type: 'button', title: 'Close side panel', ariaLabel: 'Close side panel', onclick: closeColumn }, icon('M6 6l12 12M18 6L6 18')));
  // Leads YouTube's buttons under the video while the column is closed.
  const reopenLabel = el('span');
  const reopen = el('button', { id: 'docent-reopen', type: 'button', hidden: true, onclick() {
    const name = reopenTab();
    select(name);
    tabs[name].focus({ preventScroll: true });
  } }, icon('M6 5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM15.5 5v14'), reopenLabel);
  // Mirrors the autoplay switch in YouTube's player bar, which docent.css hides.
  const nativeAutoplay = () => $('.ytp-autonav-toggle-button', watch);
  const autoplaySwitch = el('button', { type: 'button', onclick() { nativeAutoplay()?.click(); syncTabs(); } });
  autoplaySwitch.setAttribute('role', 'switch');
  autoplaySwitch.setAttribute('aria-labelledby', 'docent-autoplay-label');
  const autoplay = el('div', { id: 'docent-autoplay' }, el('span', { id: 'docent-autoplay-label', textContent: 'Play the next one automatically' }), autoplaySwitch);
  // Writes only what changed: the observer below runs this, and every write would run it again.
  const set = (node, key, value) => { if (node[key] !== value) node[key] = value; };
  // The box that holds the panels: beside the video in two columns, under it in one. YouTube moves them between the two.
  const panelBox = () => surface('related')?.closest?.('#secondary-inner, #below');
  // Brings a tab into the row's view, without scrolling the page to it.
  const reveal = button => {
    const row = tabList.getBoundingClientRect?.(), box = button?.getBoundingClientRect?.();
    if (!row?.width || !box?.width) return false;
    const past = Math.min(0, box.left - row.left - 4) || Math.max(0, box.right - row.right + 4);
    if (past) tabList.scrollBy({ left: past, behavior: scrollBehavior() });
    return true;
  };
  let revealed;
  const syncTabs = () => {
    const related = surface('related');
    if (panels) {
      if (panels.previousSibling !== tabBar) panels.before(tabBar);
    } else if (panelBox() && tabBar.parentNode !== panelBox()) panelBox().prepend(tabBar);
    if (related && !related.contains(autoplay)) related.prepend(autoplay);
    set(autoplay, 'hidden', !nativeAutoplay());
    set(autoplaySwitch, 'ariaChecked', String(nativeAutoplay()?.getAttribute('aria-checked') === 'true'));
    const data = chatData();
    set(tabs.chat, 'textContent', data?.isReplay ? 'Chat replay' : 'Chat');
    set(tabs.chat, 'hidden', !data);
    set(tabs.playlist, 'hidden', !surface('playlist'));
    // Comments with a tab don't also run on under the video.
    if (root.hasAttribute('data-docent-comments') !== Boolean(panelFor('comments'))) root.toggleAttribute('data-docent-comments', Boolean(panelFor('comments')));
    for (const name of Object.keys(PANELS)) set(tabs[name], 'hidden', !(panelFor(name) || openerFor(name) || (name === 'comments' && pageComments())));
    // A playlist decides what plays next.
    set(tabs.related, 'hidden', !tabs.playlist.hidden);
    const selected = pressedTab();
    const visibleTabs = Object.values(tabs).filter(button => !button.hidden);
    const focusedTab = visibleTabs.includes(document.activeElement) ? document.activeElement : null;
    const tabbable = focusedTab || (selected && !tabs[selected]?.hidden && tabs[selected]) || visibleTabs[0];
    for (const [name, button] of Object.entries(tabs)) {
      set(button, 'ariaSelected', String(name === selected));
      set(button, 'tabIndex', button === tabbable ? 0 : -1);
    }
    // Once for each choice, window width and set of tabs, so the viewer can scroll the row meanwhile.
    const row = selected && [selected, globalThis.innerWidth, ...visibleTabs.map(button => button.id)].join();
    if (row && row !== revealed && reveal(tabs[selected])) revealed = row;
    const actions = $('ytd-watch-metadata #actions', watch);
    if (actions && actions.firstElementChild !== reopen) actions.prepend(reopen);
    set(reopen, 'hidden', root.dataset.docentPanel !== 'closed');
    if (!reopen.hidden) {
      const label = tabs[reopenTab()].textContent, before = reopenLabel.textContent;
      set(reopenLabel, 'textContent', label);
      // In a narrow window the button is its icon alone.
      set(reopen, 'title', `Open ${label}`);
      set(reopen, 'ariaLabel', `Open ${label}`);
      // YouTube fits its buttons into the room this one leaves, and measures that only on a resize.
      if (before && before !== label) scheduleResize();
    }
    watch.querySelectorAll('ytd-watch-metadata yt-carousel-item-view-model').forEach(card =>
      card.toggleAttribute('data-docent-chat-entry', Boolean(data && card.data?.teaserType === 'WATCH_UI_TEASER_TYPE_LIVE_CHAT')));
  };
  const onPanelChange = event => {
    if (event.detail?.actionName !== 'yt-engagement-panel-visible-changed') return;
    const visibility = event.detail.args?.[1];
    const panel = event.target.closest?.('ytd-engagement-panel-section-list-renderer');
    // Promotional panels can expand on load. They must not replace Up next.
    if (!panel || panel.parentElement !== panels || panel.getAttribute('target-id') === 'engagement-panel-ads') return;
    if (visibility === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED') {
      const focused = document.activeElement;
      if (panel !== activePanel) opener = focused && watch.contains(focused) && (tabBar.contains(focused) || !focused.closest('#secondary')) ? focused : lastTrigger;
      show('native', panel);
    } else if (['ENGAGEMENT_PANEL_VISIBILITY_HIDDEN', 'ENGAGEMENT_PANEL_VISIBILITY_COLLAPSED'].includes(visibility) && panel === activePanel) {
      if (inFullscreen()) fullscreenPanel = panel;
      else if (fullscreenPanel !== panel) close();
    }
  };
  const onChatChange = event => {
    if (event.target !== activeChat || event.detail !== true || root.dataset.docentPanel !== 'chat') return;
    if (inFullscreen()) fullscreenPanel = event.target;
    else if (fullscreenPanel !== event.target) close();
  };
  const resumePanel = () => {
    if (inFullscreen() || !fullscreenPanel) return;
    const panel = fullscreenPanel;
    requestAnimationFrame(() => {
      if (fullscreenPanel !== panel || !panel.isConnected || inFullscreen()) return;
      fullscreenPanel = undefined;
      if (panel === activePanel) panel.showPanel?.();
      else if (root.dataset.docentPanel === 'chat' && panel === chatFrame()) expandChat();
    });
  };
  const remember = event => {
    const button = event.target.closest?.('button, a, [role=button]');
    if (button && watch.contains(button) && !button.closest('#secondary')) lastTrigger = button;
  };
  // Player: speed and resolution pickers, then picture-in-picture, in front of YouTube's settings button.
  // YouTube's own picture-in-picture button comes after fullscreen, so this one calls the same player API
  // in the bar's order. Reuse the same nodes across videos; YouTube sometimes replaces the whole player,
  // so the observer below puts them back.
  const { speed, live, quality, pip } = ensurePlayerControls();
  const updatePlayer = () => {
    const current = $('#movie_player');
    const controls = current && ($('.ytp-right-controls-left', current) || $('.ytp-right-controls', current));
    if (controls && !controls.contains(speed)) {
      controls.insertBefore(speed, controls.querySelector(':scope > .ytp-settings-button'));
      speed.after(live, quality);
      if (document.pictureInPictureEnabled) quality.after(pip);
      // The player keeps its listeners across in-app navigation, so add this one once per player.
      if (!listening.has(current)) {
        listening.add(current);
        current.addEventListener('onPlaybackQualityChange', syncPlayer);
      }
    }
    syncPlayer();
  };
  // Every menu on the page shares one popup. The one from the buttons under the video also offers the mini player.
  const mini = el('button', { type: 'button', className: 'docent-menu-item docent-mini-item', textContent: 'Open in mini player', onclick() {
    mini.closest('tp-yt-iron-dropdown')?.close();
    openMini();
  } });
  const onPopup = event => {
    const list = event.target.querySelector?.('ytd-menu-popup-renderer #items');
    if (!list) return;
    if (event.target.positionTarget?.closest?.('ytd-watch-metadata #actions')) {
      list.append(mini);
      event.target.refit?.();
    } else mini.remove();
  };
  let watchFrame;
  const refreshWatch = () => {
    watchFrame = undefined;
    if (blockedBy(watch)) return setup();
    if (requested) {
      const candidate = panelFor(requested);
      if (matchesRequest(candidate, requested)) show('native', candidate);
    }
    syncTabs();
    if (wanted) open();
    // YouTube can announce expansion before a delayed visibility attribute update.
    if (activePanel && !activePanel.isConnected) close();
    else if (root.dataset.docentPanel === 'chat' ? !chatData() : root.dataset.docentPanel === 'playlist' && !surface('playlist')) close();
    if (root.dataset.docentPanel === 'chat' && chatFrame() !== activeChat) expandChat();
    resumePanel();
    updatePlayer();
  };
  const observer = new MutationObserver(() => {
    watchFrame ??= requestAnimationFrame(refreshWatch);
  });
  watch.addEventListener('yt-action', onPanelChange, true);
  watch.addEventListener('yt-chat-collapsed-changed', onChatChange, true);
  document.addEventListener('click', remember, true);
  document.addEventListener('iron-overlay-opened', onPopup, true);
  observer.observe(watch, { childList: true, subtree: true, attributes: true, attributeFilter: ['visibility', 'hidden', 'fullscreen', 'aria-checked', 'player-unavailable'] });
  suspendWatch = () => {
    observer.disconnect();
    if (watchFrame !== undefined) {
      cancelAnimationFrame(watchFrame);
      watchFrame = undefined;
    }
    watch.removeEventListener('yt-action', onPanelChange, true);
    watch.removeEventListener('yt-chat-collapsed-changed', onChatChange, true);
    document.removeEventListener('click', remember, true);
    document.removeEventListener('iron-overlay-opened', onPopup, true);
    clearTimeout(wantedTimer);
  };
  restoreWatch = () => {
    suspendWatch();
    fullscreenPanel = undefined;
    requested = undefined;
    activePanel?.removeAttribute('data-docent-native');
    watch.querySelectorAll('[data-docent-chat-entry]').forEach(card => card.removeAttribute('data-docent-chat-entry'));
  };
  const expanded = expandedPanels().at(-1);
  // What the column opens on. YouTube's data names what a video has before its components are on the page.
  const first = () => {
    const kept = keptPanel;
    if (kept?.videoId === videoId && (kept.name !== 'native' || expanded)) return kept.name === 'opening' ? opening() : kept.name;
    if (kept?.byViewer && kept.name === 'closed' && playlistId && kept.playlistId === playlistId) return 'closed';
    return opening();
  };
  const opening = () => {
    const choice = settings.panel ?? 'chapters';
    if (choice === 'closed') return 'closed';
    if (surface('playlist') || videoData()?.contents?.twoColumnWatchNextResults?.playlist) return 'playlist';
    if (chatData() && !chatData().isReplay) return 'chat';
    if (choice === 'related') return 'related';
    return videoData()?.engagementPanels?.some(panel => PANELS.chapters.includes(panel.engagementPanelSectionListRenderer?.targetId)) ? 'chapters' : 'closed';
  };
  // Opens the wanted tab once YouTube has rendered it. The viewer's own choice, or show() for any reason, ends the wait.
  const open = () => {
    const name = wanted;
    if (asked && !panelFor(name)) return;
    if (!(name === 'chat' ? chatData() : surface(name) ?? panelFor(name) ?? openerFor(name))) return;
    // Autoplay must not pull the keyboard from the player.
    const focused = document.activeElement;
    select(name);
    asked = true;
    // YouTube can announce a panel late, so don't wait for that to show it.
    if (wanted && panelFor(name)) show('native', panelFor(name));
    if (document.activeElement !== focused) focused?.focus?.({ preventScroll: true });
    opener = undefined;
  };
  const start = first();
  if (start === 'native') show('native', expanded);
  else if (['closed', 'related'].includes(start)) {
    const byViewer = keptPanel?.byViewer;
    show(start);
    if (start === 'closed') keptPanel.byViewer = byViewer;
  } else {
    wanted = start;
    show('opening');
    open();
    // A component that never comes must not leave an empty column.
    if (wanted) wantedTimer = setTimeout(() => show(start === 'chapters' ? 'closed' : 'related'), 8000);
  }
  // YouTube remembers theater between videos. Without that setting, each new video starts beside its column.
  if (theaterVideo !== videoId) {
    theaterVideo = videoId;
    if (settings.theater === false && watch.hasAttribute('theater')) $('.ytp-size-button', watch)?.click();
  }
  updatePlayer();

  // YouTube sizes the player from the window; only re-measure when the layout actually changed.
  if (!wasOn || !wasWatch || prevBlocked || prevPaused || prevClosed !== (root.dataset.docentPanel === 'closed')) {
    scheduleResize();
  }
}

document.addEventListener('yt-navigate-start', event => {
  clearTimeout(setupTimer);
  suspendWatch();
  if (settings?.enabled && event.detail?.pageType === 'watch') {
    document.documentElement.toggleAttribute('data-docent-to-watch', true);
  }
});
document.addEventListener('yt-navigate-error', () => {
  document.documentElement.toggleAttribute('data-docent-to-watch', false);
  setup();
});
document.addEventListener('yt-navigate-finish', () => {
  if (document.documentElement.hasAttribute('data-docent') && $('ytd-masthead')?.hasAttribute?.('show-input')) {
    $('ytd-masthead #back-button')?.click?.();
  }
  setup();
});
document.addEventListener('DOMContentLoaded', () => setup());
themeObserver.observe(document.documentElement, { attributeFilter: ['dark'] });

document.addEventListener('docent-settings', ({ detail: next }) => {
  if (!next || typeof next.enabled !== 'boolean' || typeof next.autoScroll !== 'boolean') return;
  const changed = settings?.enabled !== next.enabled;
  settings = next;
  if (next.enabled && location.pathname === '/watch' && next.panel === 'closed' && !document.documentElement.dataset.docentPanel) {
    document.documentElement.dataset.docentPanel = 'closed';
  }
  // docent.css shows YouTube's Dislike button for this attribute, so nothing needs rebuilding.
  const disliked = document.documentElement.hasAttribute('data-docent-dislike');
  document.documentElement.toggleAttribute('data-docent-dislike', next.showDislike === true);
  // The button takes room in YouTube's row, which is measured again only on a resize.
  if (!changed && disliked !== (next.showDislike === true) && location.pathname === '/watch') scheduleResize();
  document.documentElement.toggleAttribute('data-docent-shorts', next.shorts === true);
  document.documentElement.dataset.docentMini = next.mini === 'slim' ? 'slim' : 'card';
  applyTheme();
  if (changed) setup();
  else {
    syncPlayer();
    syncSettings();
    syncFeed();
    syncEnded();
  }
});
// Request settings in case bridge.js's initial storage read resolved before this listener attached.
document.dispatchEvent(new Event('docent-ready'));

// ratechange doesn't bubble, but a capturing listener on document still sees it.
document.addEventListener('ratechange', syncPlayer, true);
document.addEventListener('timeupdate', syncLive, true);

// YouTube stops scrolling the transcript along with the video once the reader scrolls it. Docent
// scrolls the active row back into view whenever the pointer is off the transcript. The rows sit
// in nested overflow boxes, so scroll the nearest one that can scroll.
document.addEventListener('timeupdate', () => {
  // Fullscreen hides #panels (docent.css), so the visibility check below covers it.
  if (!settings?.autoScroll || document.documentElement.dataset.docentPanel !== 'native') return;
  // The active row in either transcript layout, transcript-segment-view-model or the older
  // ytd-transcript-segment-renderer.
  const panel = $('#panels > [data-docent-native]');
  const row = panel?.querySelector('.ytwTranscriptSegmentViewModelHostActive, ytd-transcript-segment-renderer.active');
  if (!row?.checkVisibility() || panel.matches(':hover')) return;
  let list = row.parentElement;
  while (list && !(list.scrollHeight > list.clientHeight && /auto|scroll/.test(getComputedStyle(list).overflowY))) list = list.parentElement;
  const rowBox = row.getBoundingClientRect(), listBox = list?.getBoundingClientRect();
  if (listBox && (rowBox.top < listBox.top || rowBox.bottom > listBox.bottom)) {
    list.scrollBy({ top: rowBox.top - listBox.top - (listBox.height - rowBox.height) / 2, behavior: scrollBehavior() });
  }
}, true);

// When search results load, YouTube moves focus from the search box to its guide button, which closes the
// suggestions. Docent hides that button, so blur the search box itself or the suggestions stay open.
let searchFrame;
const dismissSearch = () => {
  if (!document.documentElement.hasAttribute('data-docent')) return;
  const input = $('yt-searchbox input, input#search');
  input?.blur();
  if (input?.getAttribute('aria-expanded') === 'true') input.setAttribute('aria-expanded', 'false');
  const suggestions = $('yt-searchbox .ytSearchboxComponentSuggestionsContainer, yt-searchbox [role=listbox]');
  if (input && suggestions && !suggestions.hidden) {
    suggestions.hidden = true;
    input.addEventListener('focus', () => { suggestions.hidden = false; }, { once: true });
  }
};
const closeSearch = () => {
  dismissSearch();
  searchFrame ??= requestAnimationFrame(() => { searchFrame = undefined; dismissSearch(); });
};
for (const type of ['yt-navigate-start', 'yt-navigate-finish']) document.addEventListener(type, event => {
  if (event.detail?.pageType === 'search' || location.pathname === '/results') closeSearch();
});
document.addEventListener('submit', event => {
  if (event.target.closest?.('yt-searchbox')) closeSearch();
}, true);

addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#docent-menu')?.hasAttribute('data-open')) {
    event.preventDefault();
    event.stopPropagation();
    showMenu(false, { detail: 0 });
    $('#docent-account').focus();
  }
  if (event.key === 'Escape' && $('#docent-more-menu')?.hasAttribute('data-open')) {
    event.preventDefault();
    event.stopPropagation();
    showTopics(false, { detail: 0 });
    $('#docent-more-button').focus();
  }
  // YouTube's own list of keys names some that Docent moves, so Docent's opens in its place.
  if (event.key === '?' && document.documentElement.hasAttribute('data-docent') && !event.composedPath()[0].closest?.('input, textarea, select, [contenteditable]:not([contenteditable=false])')) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if ($('#docent-keys')?.open) $('#docent-keys').close();
    else openDialog('docent-keys');
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && document.documentElement.hasAttribute('data-docent')) {
    if ($('.docent-dialog[open]')) return;
    event.preventDefault();
    const search = $('yt-searchbox input.ytSearchboxComponentInput');
    // In a narrow window YouTube's search waits behind a button, and another leaves it.
    const press = id => { const button = $(`ytd-masthead #${id}`); if (button?.checkVisibility()) button.click(); };
    if (search === document.activeElement) {
      search.blur();
      press('back-button');
    } else {
      press('search-button-narrow');
      search?.focus();
    }
  }
}, true);
