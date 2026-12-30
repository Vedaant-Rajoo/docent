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

// Docent's mark: a rail beside a screen.
const logo = () => svg('svg', { viewBox: '0 0 28 24', width: 28, height: 24, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round' },
  svg('path', { d: 'M2.5 4v16' }), svg('rect', { x: 8, y: 3, width: 18, height: 18, rx: 4.5 }));

const YOU = 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-5.5 8-5.5s7 1.5 8 5.5';

// The Library tab opens the first of these. Each of their pages lists them all.
const LIBRARY = [['History', '/feed/history'], ['Watch later', '/playlist?list=WL'], ['Playlists', '/feed/playlists'], ['Liked', '/playlist?list=LL']];

// YouTube's ids for the panels behind the tabs beside the video.
const PANELS = {
  chapters: ['engagement-panel-macro-markers-description-chapters', 'engagement-panel-macro-markers-auto-chapters'],
  transcript: ['PAmodern_transcript_view', 'engagement-panel-searchable-transcript'],
  comments: ['engagement-panel-comments-section'],
};

let settings;
let setupTimer;
let restoreWatch = () => {};
// The column picked on the watch page, so the next video (autoplay, a playlist) opens with it.
let keptPanel;

// YouTube's own links open pages inside the app, without reloading. Use one when the page has it;
// otherwise, and for modified clicks, Docent's link keeps the browser's behavior.
const appLink = (path, props, ...children) => el('a', { href: path, onclick(event) {
  const native = $(path === '/' ? 'ytd-topbar-logo-renderer a' : `:is(ytd-guide-renderer, ytd-mini-guide-renderer) a[href="${path}"]`);
  if (!native || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  native.click();
}, ...props }, ...children);

let guide;
let resumeVideos;

// Links to the channels in the guide's subscriptions section, which YouTube orders by recent
// activity. Channels with new videos get a dot. YouTube nests the channels past the first few
// inside a "Show more" entry, so this collects channel entries at any depth.
const subscriptions = data => {
  const entries = [];
  const collect = node => {
    const entry = node?.guideEntryRenderer;
    if (entry?.thumbnail && entry.navigationEndpoint?.browseEndpoint?.browseId?.startsWith('UC')) entries.push(entry);
    else if (node && typeof node === 'object') Object.values(node).forEach(collect);
  };
  collect(data?.items?.find(item => item.guideSubscriptionsSectionRenderer));
  return entries.map(entry => {
    const name = entry.formattedTitle?.simpleText ?? entry.title;
    const isNew = entry.presentationStyle === 'GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT';
    return el('a', { className: isNew ? 'docent-channel docent-new' : 'docent-channel', title: name, href: `/channel/${entry.navigationEndpoint.browseEndpoint.browseId}/videos` },
      el('img', { src: entry.thumbnail.thumbnails[0].url, alt: '', loading: 'lazy' }), el('span', { textContent: name }));
  });
};

// Videos in the watch history that were left partway, latest first. YouTube serves either of two
// renderers, at varying depths.
const unfinished = data => {
  const videos = new Map();
  const add = (id, title, length, percent) => {
    const seconds = length?.split(':').reduce((total, part) => total * 60 + Number(part), 0);
    if (!id || !title || !seconds || !(percent > 0 && percent < 95) || videos.has(id)) return;
    const minutes = Math.max(1, Math.round(seconds * (100 - percent) / 6000));
    const left = minutes < 60 ? `${minutes} min left` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min left`;
    videos.set(id, { id, title, percent, left, start: Math.floor(seconds * percent / 100) });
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
  return [...videos.values()].slice(0, 3);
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
}, true);
const showMenu = open => {
  const menu = $('#docent-menu');
  if (!menu || menu.hidden === !open) return;
  menu.hidden = !open;
  $('#docent-account').ariaExpanded = String(open);
};
document.addEventListener('pointerdown', event => {
  if (!event.target.closest?.('#docent-menu, #docent-account')) showMenu(false);
}, true);

// A native select or cycle button covers the value shown in the player bar.
const picker = (id, label, choose) => {
  let pointer = false;
  const select = el('select', { id, ariaLabel: label, onpointerdown() { pointer = true; }, onchange() {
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
      const next = select.options[(select.selectedIndex + 1) % select.options.length];
      if (next) choose($('#movie_player'), next.value);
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
  const speed = $('#docent-speed'), quality = $('#docent-quality'), player = $('#movie_player');
  if (!speed || !quality) return;
  const rate = player.getPlaybackRate();
  // The custom speed slider in YouTube's settings sets rates the list doesn't name.
  fillPicker(speed, [...new Set([...player.getAvailablePlaybackRates(), rate])].sort((a, b) => a - b).map(value => [`${value}×`, value]), rate);
  const qualities = player.getAvailableQualityData().filter(option => option.isPlayable);
  // A preferred quality above what this video offers matches no option; show what plays instead.
  const chosen = [player.getPreferredQuality(), player.getPlaybackQuality()]
    .find(value => value === 'auto' || qualities.some(option => option.quality === value)) ?? 'auto';
  // On Auto the picker shows the resolution playing now, and its list names Auto.
  const playing = player.getPlaybackQualityLabel();
  fillPicker(quality, [...qualities.map(option => [option.qualityLabel, option.quality]), [playing ? `Auto (${playing})` : 'Auto', 'auto']],
    chosen, chosen === 'auto' ? playing || 'Auto' : undefined);
};
const listening = new WeakSet();

function setup(tries = 0) {
  clearTimeout(setupTimer);
  restoreWatch();
  restoreWatch = () => {};
  const root = document.documentElement;
  const onWatchPage = location.pathname === '/watch';
  // Dark theme only: YouTube's light-theme text colors do not suit this layout.
  const on = Boolean(settings?.enabled && root.hasAttribute('dark'));
  const wasOn = root.hasAttribute('data-docent');
  keptPanel = onWatchPage ? root.dataset.docentPanel ?? keptPanel : undefined;
  document.querySelectorAll('[data-docent-node]').forEach(node => node.remove());
  root.toggleAttribute('data-docent', on);
  root.toggleAttribute('data-docent-watch', on && onWatchPage);
  delete root.dataset.docentPanel;
  if (!on) {
    if (wasOn) dispatchEvent(new Event('resize'));
    return;
  }
  // yt-navigate-finish fires before the watch page shows the new video. On first load the
  // description isn't rendered yet, and after in-app navigation the previous video's transcript
  // button is still there. ytd-watch-flexy's video-id switches once the new metadata is in.
  if (tries < 100 && (!$('ytd-masthead') || (onWatchPage && $('ytd-watch-flexy')?.getAttribute('video-id') !== new URLSearchParams(location.search).get('v')))) {
    setupTimer = setTimeout(setup, 50, tries + 1);
    return;
  }
  if (!document.body) return;

  // Header: Docent's mark and three tabs, YouTube's search and notifications, then the account menu
  const page = location.pathname + (location.pathname === '/playlist' ? `?list=${new URLSearchParams(location.search).get('list')}` : '');
  const inLibrary = LIBRARY.some(([, path]) => path === page);
  const tab = (label, path, current) => appLink(path, { textContent: label, ariaCurrent: current ? 'page' : null });
  const item = (label, action) => typeof action === 'string'
    ? el('a', { className: 'docent-menu-item', textContent: label, href: action })
    : el('button', { type: 'button', className: 'docent-menu-item', textContent: label, onclick() { showMenu(false); action(); } });
  const signedOut = globalThis.ytcfg?.get?.('LOGGED_IN') === false;
  $('ytd-masthead').append(el('div', { id: 'docent-header' },
    appLink('/', { id: 'docent-logo', title: 'Home', ariaLabel: 'Docent home' }, logo()),
    el('nav', { id: 'docent-nav', ariaLabel: 'Main' },
      tab('Home', '/', page === '/'),
      tab('Following', '/feed/subscriptions', page === '/feed/subscriptions'),
      tab('Library', LIBRARY[0][1], inLibrary)),
    el('button', { id: 'docent-account', type: 'button', title: 'You', ariaLabel: 'You, account and settings', ariaExpanded: 'false', onclick: () => showMenu($('#docent-menu').hidden) }, icon(YOU)),
    el('div', { id: 'docent-menu', hidden: true },
      ...signedOut
        ? [item('Sign in', `https://accounts.google.com/ServiceLogin?service=youtube&continue=${encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&next=/')}`)]
        : [item('Upload or go live', '/upload'), item('Switch account', '/channel_switcher'), item('YouTube settings', '/account')],
      item('Docent settings', () => document.dispatchEvent(new Event('docent-open-settings'))),
      item('Show the original YouTube', () => document.dispatchEvent(new Event('docent-disable'))))));
  showAvatar($('ytd-masthead #avatar-btn img'));
  $('yt-searchbox')?.append(el('kbd', { id: 'docent-kbd', textContent: /Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K' }));

  // Above YouTube's own page: videos to resume on Home, channels on Following, the lists on Library
  const above = (props, ...children) => {
    const section = el('section', { id: 'docent-top', ...props }, ...children);
    $('ytd-page-manager')?.prepend(section);
    return section;
  };
  if (page === '/' && !signedOut) {
    const keep = el('div', { id: 'docent-keep' });
    const section = above({ hidden: true }, el('h2', { textContent: 'Keep watching' }), keep);
    // Fetched again only after a video has been opened.
    resumeVideos ??= fetchHistory();
    resumeVideos.then(videos => {
      if (!section.isConnected) return;
      keep.replaceChildren(...videos.map(({ id, title, percent, left, start }) => {
        const done = el('span', { className: 'docent-done' });
        done.style.width = `${percent}%`;
        return el('a', { href: `/watch?v=${id}&t=${start}s` },
          el('span', { className: 'docent-still' }, el('img', { src: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, alt: '' }), done),
          el('span', { className: 'docent-about' }, el('span', { className: 'docent-title', textContent: title }), el('span', { textContent: left })));
      }));
      section.hidden = !videos.length;
    }, () => { resumeVideos = undefined; });
  } else if (page === '/feed/subscriptions') {
    const channels = el('div', { id: 'docent-subscriptions', role: 'group', ariaLabel: 'Channels' });
    above({}, channels);
    // ponytail: one fetch per page load, so channels subscribed to since then show after a reload.
    guide ??= $('ytd-app')?.guideService?.fetchGuideData?.();
    guide?.then(data => {
      if (channels.isConnected) channels.replaceChildren(...subscriptions(data));
    }, () => { guide = undefined; });
  } else if (inLibrary) {
    above({}, el('nav', { id: 'docent-library', ariaLabel: 'Library' }, ...LIBRARY.map(([label, path]) => tab(label, path, path === page))));
  }
  if (onWatchPage) resumeVideos = undefined;
  const watch = onWatchPage && $('ytd-watch-flexy');
  if (!watch) {
    dispatchEvent(new Event('resize'));
    return;
  }
  const panels = $('#panels', watch);
  let activePanel, activeChat, opener, lastTrigger, fullscreenPanel;
  const surface = name => {
    const selector = { related: '#related', chat: '#chat-container', playlist: '#playlist:not([hidden])' }[name];
    return name === 'native' ? activePanel : selector ? $(selector, watch) : null;
  };
  const chatFrame = () => $('#chat-container ytd-live-chat-frame', watch);
  const inFullscreen = () => document.fullscreenElement || watch.hasAttribute('fullscreen');
  // ponytail: desktop watch-next data; update this path if YouTube changes how it advertises chat.
  const chatData = () => watch.data?.currentVideoEndpoint?.watchEndpoint?.videoId === watch.getAttribute('video-id')
    ? watch.data?.contents?.twoColumnWatchNextResults?.conversationBar?.liveChatRenderer : null;
  const expandChat = () => {
    activeChat = chatFrame();
    if (!activeChat || activeChat.hasAttribute('collapsed')) watch.toggleLiveChatPanel?.(false);
  };
  const panelFor = name => PANELS[name]?.map(id => $(`#panels > [target-id="${id}"]`, watch)).find(Boolean);
  // YouTube's own controls load a panel that isn't on the page yet.
  const openerFor = name => name === 'transcript' ? $('ytd-video-description-transcript-section-renderer button', watch)
    : name === 'chapters' && $('.ytp-chapter-title-content', watch)?.textContent ? $('button.ytp-chapter-title', watch) : null;
  const pageComments = () => $('ytd-comments#comments:not([hidden])', watch);
  // CSS selects one native component. Do not close, move, or rebuild it: drafts and reading
  // positions belong to YouTube. The column opens on Up next.
  const show = (name, panel) => {
    fullscreenPanel = undefined;
    activePanel?.removeAttribute('data-docent-native');
    activePanel = panel;
    panel?.setAttribute('data-docent-native', '');
    root.dataset.docentPanel = name;
    syncTabs();
  };
  const close = () => {
    const focused = surface(root.dataset.docentPanel)?.contains(document.activeElement);
    show('related');
    const target = opener?.checkVisibility() ? opener : tabs.related;
    if (focused || document.activeElement === document.body) target.focus({ preventScroll: true });
  };
  const select = name => {
    opener = tabs[name];
    if (!PANELS[name]) {
      if (name === 'chat' ? !chatData() : !surface(name)) return;
      show(name);
      if (name === 'chat') expandChat();
      return;
    }
    const panel = panelFor(name);
    // YouTube leaves a panel expanded when another tab covers it, and announces nothing on a second open.
    if (panel?.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED') show('native', panel);
    else if (openerFor(name)) openerFor(name).click();
    else if (panel) panel.showPanel?.();
    // YouTube gives some videos no comments panel. Their comments stay under the video.
    else if (name === 'comments') pageComments()?.scrollIntoView({ behavior: 'smooth' });
  };
  const tabs = Object.fromEntries([['related', 'Up next'], ['chapters', 'Chapters'], ['transcript', 'Transcript'], ['comments', 'Comments'], ['playlist', 'Playlist'], ['chat', 'Live chat']]
    .map(([name, label]) => [name, el('button', { id: `docent-tab-${name}`, type: 'button', textContent: label, onclick: () => select(name) })]));
  const tabBar = el('div', { id: 'docent-tabs', role: 'group', ariaLabel: 'About this video' }, ...Object.values(tabs));
  // Mirrors the autoplay switch in YouTube's player bar, which docent.css hides.
  const nativeAutoplay = () => $('.ytp-autonav-toggle-button', watch);
  const autoplaySwitch = el('button', { type: 'button', role: 'switch', ariaLabel: 'Autoplay', onclick() { nativeAutoplay()?.click(); syncTabs(); } });
  const autoplay = el('div', { id: 'docent-autoplay' }, el('span', { textContent: 'Play the next one automatically' }), autoplaySwitch);
  // Writes only what changed: the observer below runs this, and every write would run it again.
  const set = (node, key, value) => { if (node[key] !== value) node[key] = value; };
  const syncTabs = () => {
    if (panels && panels.previousSibling !== tabBar) panels.before(tabBar);
    const related = surface('related');
    if (related && !related.contains(autoplay)) related.prepend(autoplay);
    set(autoplay, 'hidden', !nativeAutoplay());
    set(autoplaySwitch, 'ariaChecked', String(nativeAutoplay()?.getAttribute('aria-checked') === 'true'));
    const data = chatData();
    set(tabs.chat, 'textContent', data?.isReplay ? 'Chat replay' : 'Live chat');
    set(tabs.chat, 'hidden', !data);
    set(tabs.playlist, 'hidden', !surface('playlist'));
    for (const name of Object.keys(PANELS)) set(tabs[name], 'hidden', !(panelFor(name) || openerFor(name) || (name === 'comments' && pageComments())));
    for (const [name, button] of Object.entries(tabs)) {
      set(button, 'ariaPressed', String(root.dataset.docentPanel === 'native'
        ? Boolean(PANELS[name]?.includes(activePanel?.getAttribute('target-id'))) : root.dataset.docentPanel === name));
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
  // in the bar's order. YouTube sometimes replaces the whole player, so the observer below puts them back.
  const speed = picker('docent-speed', 'Playback speed', (current, rate) => current.setPlaybackRate(Number(rate)));
  const quality = picker('docent-quality', 'Video resolution', (current, value) => current.setPlaybackQualityRange(value));
  const pip = el('button', { type: 'button', className: 'ytp-button docent-pip', title: 'Picture-in-picture', ariaLabel: 'Picture-in-picture', onclick: () => $('#movie_player').togglePictureInPicture() },
    svg('svg', { viewBox: '0 0 24 24', width: 24, height: 24, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linejoin': 'round' },
      svg('rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }),
      svg('rect', { x: 12, y: 11, width: 7, height: 6, rx: .8, fill: 'currentColor', stroke: 'none' })));
  const updatePlayer = () => {
    const current = $('#movie_player');
    const controls = current && ($('.ytp-right-controls-left', current) || $('.ytp-right-controls', current));
    if (controls && !controls.contains(speed)) {
      controls.insertBefore(speed, controls.querySelector(':scope > .ytp-settings-button'));
      speed.after(quality);
      if (document.pictureInPictureEnabled) quality.after(pip);
      // The player keeps its listeners across in-app navigation, so add this one once per player.
      if (!listening.has(current)) {
        listening.add(current);
        current.addEventListener('onPlaybackQualityChange', syncPlayer);
      }
    }
    syncPlayer();
  };
  const observer = new MutationObserver(() => {
    syncTabs();
    // YouTube can announce expansion before a delayed visibility attribute update.
    if (activePanel && !activePanel.isConnected) close();
    else if (root.dataset.docentPanel === 'chat' ? !chatData() : root.dataset.docentPanel === 'playlist' && !surface('playlist')) close();
    if (root.dataset.docentPanel === 'chat' && chatFrame() !== activeChat) expandChat();
    resumePanel();
    updatePlayer();
  });
  watch.addEventListener('yt-action', onPanelChange, true);
  watch.addEventListener('yt-chat-collapsed-changed', onChatChange, true);
  document.addEventListener('click', remember, true);
  observer.observe(watch, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'fullscreen', 'aria-checked'] });
  restoreWatch = () => {
    observer.disconnect();
    watch.removeEventListener('yt-action', onPanelChange, true);
    watch.removeEventListener('yt-chat-collapsed-changed', onChatChange, true);
    document.removeEventListener('click', remember, true);
    fullscreenPanel = undefined;
    activePanel?.removeAttribute('data-docent-native');
    watch.querySelectorAll('[data-docent-chat-entry]').forEach(card => card.removeAttribute('data-docent-chat-entry'));
  };
  const expanded = [...watch.querySelectorAll('#panels > ytd-engagement-panel-section-list-renderer[visibility=ENGAGEMENT_PANEL_VISIBILITY_EXPANDED]')]
    .filter(panel => panel.getAttribute('target-id') !== 'engagement-panel-ads').at(-1);
  show(expanded ? 'native' : 'related', expanded);
  // Leaves focus alone: autoplay must not pull the keyboard from the player.
  if (!expanded && ['playlist', 'chat'].includes(keptPanel)) select(keptPanel);
  updatePlayer();

  // YouTube sizes the player from the window, so make it measure again in Docent's layout.
  dispatchEvent(new Event('resize'));
}

document.addEventListener('yt-navigate-finish', () => setup());
document.addEventListener('DOMContentLoaded', () => setup());
new MutationObserver(() => setup()).observe(document.documentElement, { attributeFilter: ['dark'] });

document.addEventListener('docent-settings', ({ detail: next }) => {
  if (!next || typeof next.enabled !== 'boolean' || typeof next.autoScroll !== 'boolean') return;
  const changed = settings?.enabled !== next.enabled;
  settings = next;
  // docent.css shows YouTube's Dislike button for this attribute, so nothing needs rebuilding.
  document.documentElement.toggleAttribute('data-docent-dislike', next.showDislike === true);
  if (changed) setup();
  else syncPlayer();
});

// ratechange doesn't bubble, but a capturing listener on document still sees it.
document.addEventListener('ratechange', syncPlayer, true);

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
    list.scrollBy({ top: rowBox.top - listBox.top - (listBox.height - rowBox.height) / 2, behavior: 'smooth' });
  }
}, true);

// When search results load, YouTube moves focus from the search box to its guide button, which closes the
// suggestions. Docent hides that button, so blur the search box itself or the suggestions stay open.
document.addEventListener('yt-navigate-finish', event => {
  if (event.detail?.pageType !== 'search' || !document.documentElement.hasAttribute('data-docent')) return;
  $('yt-searchbox input.ytSearchboxComponentInput')?.blur();
});

addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#docent-menu')?.hidden === false) {
    showMenu(false);
    $('#docent-account').focus();
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && document.documentElement.hasAttribute('data-docent')) {
    event.preventDefault();
    const search = $('yt-searchbox input.ytSearchboxComponentInput');
    if (search === document.activeElement) search.blur();
    else search?.focus();
  }
}, true);
