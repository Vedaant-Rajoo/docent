// Zero-dependency geometric layout invariants for Docent responsive verification.
// Provides a self-contained browser probe expression and a pure Node evaluator.

export const INVARIANT_NAMES = [
  'zero_horizontal_overflow',
  'docent_active_no_pause',
  'header_no_overlap',
  'search_accessible',
  'watch_single_col_order',
  'watch_player_bar_clear',
  'watch_tabs_single_row',
  'watch_theater_title_peeks',
  'watch_panel_closed_bounds',
  'search_cards_in_bounds',
  'channel_avatar_circular',
  'settings_modal_pill_aligned',
  'settings_page_no_overflow',
];

const HEADER_SELECTORS = [
  '#docent-logo',
  '#docent-nav',
  'ytd-masthead #center',
  '#search-button-narrow',
  '#docent-sign-in',
  'ytd-masthead #end',
  '#docent-account',
];

/**
 * Returns a self-contained JavaScript expression string to execute inside the page
 * via CDP Runtime.evaluate({ expression, returnByValue: true }).
 */
export function buildProbeExpression({ pageName, width, height, scrollbarMode = 'classic' }) {
  const args = JSON.stringify({
    pageName,
    width,
    height,
    scrollbarMode,
    headerSelectors: HEADER_SELECTORS,
  });

  return `(() => {
    const cfg = ${args};
    const root = document.documentElement;
    const innerWidth = window.innerWidth;
    const innerHeight = window.innerHeight;
    const clientWidth = root.clientWidth;
    const scrollWidth = root.scrollWidth;

    const toRect = (r) => r ? {
      left: Math.round(r.left * 100) / 100,
      top: Math.round(r.top * 100) / 100,
      right: Math.round(r.right * 100) / 100,
      bottom: Math.round(r.bottom * 100) / 100,
      width: Math.round(r.width * 100) / 100,
      height: Math.round(r.height * 100) / 100,
    } : null;

    const isRendered = (el, { allowZeroOpacity = true } = {}) => {
      if (!el || !el.isConnected) return false;
      if (el.hidden) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
      if (!allowZeroOpacity && parseFloat(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };

    const clipRect = (r, bounds) => {
      if (!r || !bounds) return r;
      const left = Math.max(r.left, bounds.left);
      const right = Math.min(r.right, bounds.right);
      const top = Math.max(r.top, bounds.top);
      const bottom = Math.min(r.bottom, bounds.bottom);
      return {
        left: Math.round(left * 100) / 100,
        top: Math.round(top * 100) / 100,
        right: Math.round(right * 100) / 100,
        bottom: Math.round(bottom * 100) / 100,
        width: Math.round(Math.max(0, right - left) * 100) / 100,
        height: Math.round(Math.max(0, bottom - top) * 100) / 100,
      };
    };

    // Docent state
    const docent = {
      active: root.hasAttribute('data-docent'),
      pausedAttr: root.hasAttribute('data-docent-paused'),
      pausedBanner: Boolean(document.querySelector('#docent-paused')),
      panel: root.dataset?.docentPanel ?? null,
    };

    // Header elements & ancestry
    const masthead = document.querySelector('ytd-masthead');
    const mastheadVisible = isRendered(masthead);
    const headerNodes = cfg.headerSelectors.map((selector) => {
      const el = document.querySelector(selector);
      const visible = isRendered(el);
      return {
        selector,
        el,
        visible,
        rect: el ? toRect(el.getBoundingClientRect()) : null,
      };
    });
    const headerContains = [];
    for (let i = 0; i < headerNodes.length; i++) {
      for (let j = i + 1; j < headerNodes.length; j++) {
        const a = headerNodes[i].el;
        const b = headerNodes[j].el;
        if (a && b && (a.contains(b) || b.contains(a))) {
          headerContains.push([headerNodes[i].selector, headerNodes[j].selector]);
        }
      }
    }
    const header = {
      mastheadVisible,
      items: headerNodes.map(({ selector, visible, rect }) => ({ selector, visible, rect })),
      containsPairs: headerContains,
    };

    // Search accessibility (prefer rendered input in case YouTube keeps a hidden duplicate in DOM)
    const searchInputs = [...document.querySelectorAll('ytd-masthead yt-searchbox input.ytSearchboxComponentInput, yt-searchbox input.ytSearchboxComponentInput, yt-searchbox input')];
    const searchInput = searchInputs.find((el) => isRendered(el)) ?? searchInputs[0] ?? null;
    const searchbox = searchInput?.closest('yt-searchbox') ?? document.querySelector('ytd-masthead yt-searchbox, yt-searchbox');
    const narrowBtn = document.querySelector('#search-button-narrow');
    const searchAccess = {
      inputVisible: isRendered(searchInput),
      inputRect: searchInput ? toRect(searchInput.getBoundingClientRect()) : null,
      searchboxVisible: isRendered(searchbox),
      searchboxRect: searchbox ? toRect(searchbox.getBoundingClientRect()) : null,
      narrowVisible: isRendered(narrowBtn),
      narrowRect: narrowBtn ? toRect(narrowBtn.getBoundingClientRect()) : null,
    };

    // Watch page state
    const flexy = document.querySelector('ytd-watch-flexy:not([hidden])');
    let watch = { present: false };
    if (flexy) {
      const isTwoColumns = flexy.hasAttribute('is-two-columns_');
      const isSingleColumn = flexy.hasAttribute('is-single-column');
      const theater = flexy.hasAttribute('theater');
      const fullscreen = flexy.hasAttribute('fullscreen') || Boolean(document.fullscreenElement);
      const primary = flexy.querySelector('#primary');
      const secondary = flexy.querySelector('#secondary');
      const columns = flexy.querySelector('#columns');
      const primaryRect = isRendered(primary) ? toRect(primary.getBoundingClientRect()) : null;
      const secondaryRect = isRendered(secondary) ? toRect(secondary.getBoundingClientRect()) : null;
      const columnsDir = columns ? getComputedStyle(columns).flexDirection : '';
      const belowTabs = flexy.querySelector('#below > #docent-tabs');
      const stackedByLayout =
        columnsDir === 'column' ||
        Boolean(belowTabs) ||
        Boolean(primaryRect && secondaryRect && secondaryRect.top >= primaryRect.bottom - 4);

      const metadata = flexy.querySelector('ytd-watch-metadata') || flexy.querySelector('#above-the-fold');
      const tabs = flexy.querySelector('#docent-tabs') || document.querySelector('#docent-tabs');
      const tabList = tabs?.querySelector('.docent-tab-list') ?? null;
      const tabListRect = isRendered(tabList) ? toRect(tabList.getBoundingClientRect()) : null;
      const tabListOverflowX = tabList ? getComputedStyle(tabList).overflowX : 'visible';
      const tabListClipsX = tabListOverflowX !== 'visible';
      const tabButtons = tabs
        ? [...tabs.querySelectorAll('.docent-tab-list button')]
            .filter((btn) => isRendered(btn))
            .map((btn) => {
              const raw = toRect(btn.getBoundingClientRect());
              return {
                id: btn.id || '',
                text: (btn.textContent || '').trim(),
                rect: raw,
                clippedRect: tabListClipsX && tabListRect ? clipRect(raw, tabListRect) : raw,
              };
            })
        : [];
      const closeBtn = tabs?.querySelector('#docent-close') ?? null;

      // Active panel inside watch
      const panelCandidates = [
        ['panels', flexy.querySelector('#panels')],
        ['chat', flexy.querySelector('#chat-container')],
        ['playlist', flexy.querySelector('#playlist')],
        ['related', flexy.querySelector('#related')],
      ];
      let activePanelName = null;
      let activePanelRect = null;
      for (const [name, el] of panelCandidates) {
        if (isRendered(el)) {
          activePanelName = name;
          activePanelRect = toRect(el.getBoundingClientRect());
          break;
        }
      }

      // #related items for single-column vertical check
      const relatedEl = flexy.querySelector('#related');
      const relatedVisible = isRendered(relatedEl);
      const relatedItems = relatedVisible
        ? [...relatedEl.querySelectorAll('yt-lockup-view-model, ytd-compact-video-renderer')]
            .filter((el) => isRendered(el))
            .slice(0, 12)
            .map((el) => toRect(el.getBoundingClientRect()))
        : [];

      // Primary padding for panel-closed check
      const primaryCS = primary ? getComputedStyle(primary) : null;
      const primaryPaddingLeft = primaryCS ? parseFloat(primaryCS.paddingLeft) || 0 : 0;
      const primaryPaddingRight = primaryCS ? parseFloat(primaryCS.paddingRight) || 0 : 0;
      const player = flexy.querySelector('#movie_player');
      const titleEl = flexy.querySelector('#above-the-fold #title') || flexy.querySelector('ytd-watch-metadata #title');

      // Player bar controls
      const chromeBottom = player?.querySelector('.ytp-chrome-bottom') ?? null;
      const leftControls = player?.querySelector('.ytp-left-controls') ?? null;
      const rightControls = player?.querySelector('.ytp-right-controls') ?? null;
      const chromeControls = player?.querySelector('.ytp-chrome-controls') ?? null;
      const playerButtons = chromeControls
        ? [...chromeControls.querySelectorAll('button, .docent-picker, .docent-live, .docent-pip')]
            .filter((el) => {
              // Skip hidden native overlay inputs inside .docent-picker (the wrapper itself is checked)
              if (el.parentElement?.classList.contains('docent-picker')) return false;
              return isRendered(el);
            })
            .map((el) => ({
              label: el.id || el.getAttribute('aria-label') || el.className?.toString().slice(0, 48) || el.tagName,
              rect: toRect(el.getBoundingClientRect()),
            }))
        : [];

      watch = {
        present: true,
        isTwoColumns,
        isSingleColumn,
        stackedByLayout,
        panel: docent.panel,
        theater,
        fullscreen,
        metadataRect: isRendered(metadata) ? toRect(metadata.getBoundingClientRect()) : null,
        tabsVisible: isRendered(tabs),
        tabsRect: isRendered(tabs) ? toRect(tabs.getBoundingClientRect()) : null,
        tabListRect,
        tabListClipsX,
        tabButtons,
        closeRect: isRendered(closeBtn) ? toRect(closeBtn.getBoundingClientRect()) : null,
        activePanelName,
        activePanelRect,
        relatedVisible,
        relatedItems,
        primaryRect,
        primaryPaddingLeft,
        primaryPaddingRight,
        playerRect: isRendered(player) ? toRect(player.getBoundingClientRect()) : null,
        titleRect: isRendered(titleEl) ? toRect(titleEl.getBoundingClientRect()) : null,
        playerBar: {
          present: Boolean(player && isRendered(chromeBottom)),
          adShowing: Boolean(player?.classList.contains('ad-showing')),
          chromeBottomRect: isRendered(chromeBottom) ? toRect(chromeBottom.getBoundingClientRect()) : null,
          leftControlsRect: isRendered(leftControls) ? toRect(leftControls.getBoundingClientRect()) : null,
          rightControlsRect: isRendered(rightControls) ? toRect(rightControls.getBoundingClientRect()) : null,
          buttons: playerButtons,
        },
      };
    }

    // Search cards
    const searchEl = document.querySelector('ytd-search:not([hidden])');
    let searchCards = { present: false, cards: [] };
    if (searchEl) {
      const cardNodes = [...searchEl.querySelectorAll('ytd-video-renderer, ytd-channel-renderer, yt-lockup-view-model')]
        .filter((el) => {
          if (!isRendered(el)) return false;
          // Exclude items inside horizontal carousels that intentionally scroll sideways
          if (el.closest('yt-horizontal-list-renderer, #scroll-container')) return false;
          return true;
        });
      searchCards = {
        present: true,
        cards: cardNodes.slice(0, 40).map((el) => ({
          tag: el.tagName.toLowerCase(),
          rect: toRect(el.getBoundingClientRect()),
        })),
      };
    }

    // Channel avatar
    const channelHeader = document.querySelector('.ytPageHeaderViewModelHeadlineImage');
    const channelImg = channelHeader?.querySelector('img') ?? null;
    const channelAvatar = {
      headerPresent: Boolean(channelHeader),
      present: isRendered(channelImg),
      rect: isRendered(channelImg) ? toRect(channelImg.getBoundingClientRect()) : null,
    };

    // Settings modal (#docent-settings)
    const settingsDialog = document.querySelector('#docent-settings');
    let settingsModal = { open: false };
    if (settingsDialog && settingsDialog.open) {
      const groups = [...settingsDialog.querySelectorAll('.docent-segments')].map((group) => {
        const overlay = group.querySelector('.docent-segments-active');
        const buttons = [...group.querySelectorAll('button')];
        const activeIdx = buttons.findIndex((b) => b.ariaPressed === 'true' || b.getAttribute('aria-pressed') === 'true');
        const activeBtn = activeIdx >= 0 ? buttons[activeIdx] : null;
        const spans = overlay ? [...overlay.querySelectorAll('span')] : [];
        const activeSpan = activeIdx >= 0 ? spans[activeIdx] ?? null : null;
        const clipPath = overlay ? (overlay.style.clipPath || getComputedStyle(overlay).clipPath || '') : '';
        const overlayWidth = overlay?.offsetWidth ?? 0;
        const expectedLeft = activeBtn ? Math.max(0, activeBtn.offsetLeft - 3) : null;
        const expectedRight = (activeBtn && overlayWidth > 0)
          ? Math.max(0, overlayWidth - (expectedLeft + activeBtn.offsetWidth))
          : null;
        return {
          label: group.getAttribute('aria-label') || '',
          sliding: group.hasAttribute('data-sliding'),
          scrollWidth: group.scrollWidth,
          clientWidth: group.clientWidth,
          rect: toRect(group.getBoundingClientRect()),
          overlayOffsetWidth: overlayWidth,
          activeOffsetLeft: activeBtn?.offsetLeft ?? null,
          activeOffsetWidth: activeBtn?.offsetWidth ?? null,
          expectedLeft,
          expectedRight,
          clipPath,
          activeRect: activeBtn ? toRect(activeBtn.getBoundingClientRect()) : null,
          activeSpanRect: activeSpan ? toRect(activeSpan.getBoundingClientRect()) : null,
        };
      });
      settingsModal = {
        open: true,
        scrollWidth: settingsDialog.scrollWidth,
        clientWidth: settingsDialog.clientWidth,
        rect: toRect(settingsDialog.getBoundingClientRect()),
        groups,
      };
    }

    // Settings extension page (settings.html)
    const isSettingsPage = location.protocol === 'chrome-extension:' || cfg.pageName === 'settings';
    let settingsPage = { present: false, rows: [] };
    if (isSettingsPage) {
      const rows = [...document.querySelectorAll('.row')].filter((row) => isRendered(row)).map((row) => ({
        rect: toRect(row.getBoundingClientRect()),
        controls: [...row.querySelectorAll('input, select, button')].filter((el) => isRendered(el)).map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id || '',
          rect: toRect(el.getBoundingClientRect()),
        })),
      }));
      settingsPage = {
        present: true,
        scrollWidth,
        clientWidth,
        rows,
      };
    }

    return {
      url: location.href,
      pageName: cfg.pageName,
      width: cfg.width,
      height: cfg.height,
      scrollbarMode: cfg.scrollbarMode,
      innerWidth,
      innerHeight,
      clientWidth,
      scrollWidth,
      scrollbarWidth: innerWidth - clientWidth,
      docent,
      header,
      searchAccess,
      watch,
      searchCards,
      channelAvatar,
      settingsModal,
      settingsPage,
    };
  })()`;
}

function boxesOverlap(a, b, tolerance = 1) {
  if (!a || !b) return false;
  const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlapX > tolerance && overlapY > tolerance;
}

function parseInsetClipPath(clipPath) {
  if (!clipPath) return null;
  const m = clipPath.match(
    /inset\(\s*([-\d.]+)(?:px)?\s+([-\d.]+)(?:px)?\s+([-\d.]+)(?:px)?\s+([-\d.]+)(?:px)?/
  );
  if (!m) return null;
  return {
    top: parseFloat(m[1]),
    right: parseFloat(m[2]),
    bottom: parseFloat(m[3]),
    left: parseFloat(m[4]),
  };
}

function pass(name, message = 'ok') {
  return { name, status: 'pass', message };
}

function fail(name, message) {
  return { name, status: 'fail', message };
}

function skip(name, message = 'n/a') {
  return { name, status: 'skip', message };
}

/**
 * Evaluates all 13 responsive invariants against a probe snapshot.
 */
export function evaluateInvariants(probe, context = {}) {
  const pageName = context.pageName ?? probe.pageName;
  const isSettingsPage = pageName === 'settings';
  const isWatchPage = pageName === 'watch' || pageName === 'watch-closed' || pageName === 'watch-theater';
  const isSearchPage = pageName === 'search';
  const isChannelPage = pageName === 'channel' || pageName === 'channel-videos';
  const isSettingsModal = pageName === 'settings-modal';
  const results = [];

  // 1. zero_horizontal_overflow
  if (probe.scrollWidth <= probe.clientWidth + 1) {
    results.push(pass('zero_horizontal_overflow', `scrollWidth=${probe.scrollWidth} <= clientWidth=${probe.clientWidth}`));
  } else {
    results.push(fail('zero_horizontal_overflow', `horizontal overflow: scrollWidth=${probe.scrollWidth} > clientWidth=${probe.clientWidth} (+${probe.scrollWidth - probe.clientWidth}px)`));
  }

  // 2. docent_active_no_pause
  if (isSettingsPage) {
    results.push(skip('docent_active_no_pause', 'settings page'));
  } else {
    const problems = [];
    if (!probe.docent.active) problems.push('missing html[data-docent]');
    if (probe.docent.pausedAttr) problems.push('html[data-docent-paused] present');
    if (probe.docent.pausedBanner) problems.push('#docent-paused banner present');
    if (problems.length === 0) results.push(pass('docent_active_no_pause'));
    else results.push(fail('docent_active_no_pause', problems.join('; ')));
  }

  // 3. header_no_overlap
  if (isSettingsPage || !probe.header.mastheadVisible) {
    results.push(skip('header_no_overlap', isSettingsPage ? 'settings page' : 'masthead hidden'));
  } else {
    const visible = probe.header.items.filter((item) => item.visible && item.rect);
    const containsSet = new Set(
      probe.header.containsPairs.flatMap(([a, b]) => [`${a}::${b}`, `${b}::${a}`])
    );
    const issues = [];
    for (const item of visible) {
      if (item.rect.left < -1 || item.rect.right > probe.innerWidth + 1) {
        issues.push(`${item.selector} out of viewport [${item.rect.left}, ${item.rect.right}] vs [0, ${probe.innerWidth}]`);
      }
    }
    for (let i = 0; i < visible.length; i++) {
      for (let j = i + 1; j < visible.length; j++) {
        const a = visible[i];
        const b = visible[j];
        if (containsSet.has(`${a.selector}::${b.selector}`)) continue;
        if (boxesOverlap(a.rect, b.rect, 1)) {
          const ox = Math.round((Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left)) * 10) / 10;
          const oy = Math.round((Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top)) * 10) / 10;
          issues.push(`${a.selector} overlaps ${b.selector} by ${ox}x${oy}px`);
        }
      }
    }
    if (issues.length === 0) results.push(pass('header_no_overlap', `${visible.length} header elements clear`));
    else results.push(fail('header_no_overlap', issues.join('; ')));
  }

  // 4. search_accessible
  if (isSettingsPage) {
    results.push(skip('search_accessible', 'settings page'));
  } else {
    const sa = probe.searchAccess;
    const inputOk =
      sa.inputVisible &&
      sa.inputRect &&
      sa.inputRect.width >= 96 &&
      sa.inputRect.left >= -1 &&
      sa.inputRect.right <= probe.innerWidth + 1 &&
      (!sa.searchboxRect || (sa.searchboxRect.width >= 96 && sa.searchboxRect.left >= -1 && sa.searchboxRect.right <= probe.innerWidth + 1));
    const narrowOk =
      sa.narrowVisible &&
      sa.narrowRect &&
      sa.narrowRect.width >= 32 &&
      sa.narrowRect.height >= 32 &&
      sa.narrowRect.left >= -1 &&
      sa.narrowRect.right <= probe.innerWidth + 1;
    if (inputOk) {
      results.push(pass('search_accessible', `input width=${sa.inputRect.width}px`));
    } else if (narrowOk) {
      results.push(pass('search_accessible', `#search-button-narrow ${sa.narrowRect.width}x${sa.narrowRect.height}px`));
    } else {
      const detail = `input=${sa.inputVisible ? `${sa.inputRect?.width}px [${sa.inputRect?.left}, ${sa.inputRect?.right}]` : 'hidden'}, narrowBtn=${sa.narrowVisible ? `${sa.narrowRect?.width}x${sa.narrowRect?.height}px` : 'hidden'}`;
      results.push(fail('search_accessible', `neither search input (>=96px in viewport) nor #search-button-narrow (>=32x32px) accessible (${detail})`));
    }
  }

  // 5. watch_single_col_order
  const w = probe.watch;
  const isStackedWatch = Boolean(w.present && (!w.isTwoColumns || w.isSingleColumn || w.stackedByLayout));
  if (!isWatchPage) {
    results.push(skip('watch_single_col_order', 'not watch'));
  } else if (!w.present) {
    results.push(fail('watch_single_col_order', 'ytd-watch-flexy not present on watch page'));
  } else if (!isStackedWatch || w.panel === 'closed' || w.fullscreen) {
    results.push(skip('watch_single_col_order', w.panel === 'closed' ? 'panel closed' : 'two-column'));
  } else {
    const issues = [];
    if (!w.metadataRect) issues.push('watch metadata not visible');
    if (!w.tabsRect) issues.push('#docent-tabs not visible');
    if (w.metadataRect && w.tabsRect && w.metadataRect.bottom > w.tabsRect.top + 2) {
      issues.push(`metadata.bottom (${w.metadataRect.bottom}) > tabs.top (${w.tabsRect.top}) + 2`);
    }
    if (w.tabsRect && w.activePanelRect && w.tabsRect.bottom > w.activePanelRect.top + 2) {
      issues.push(`tabs.bottom (${w.tabsRect.bottom}) > ${w.activePanelName}.top (${w.activePanelRect.top}) + 2`);
    }
    if (w.relatedVisible && w.relatedItems.length >= 2) {
      let multiColPair = null;
      for (let i = 0; i < w.relatedItems.length && !multiColPair; i++) {
        for (let j = i + 1; j < w.relatedItems.length; j++) {
          const a = w.relatedItems[i];
          const b = w.relatedItems[j];
          const sameRow = Math.abs(a.top - b.top) < Math.min(a.height, b.height) * 0.5;
          const horizontallyApart = Math.abs(a.left - b.left) > 20;
          if (sameRow && horizontallyApart) {
            multiColPair = `item[${i}]@(${a.left},${a.top}) & item[${j}]@(${b.left},${b.top})`;
            break;
          }
        }
      }
      if (multiColPair) {
        issues.push(`#related reflowed into multi-column grid (${multiColPair})`);
      }
    }
    if (issues.length === 0) results.push(pass('watch_single_col_order'));
    else results.push(fail('watch_single_col_order', issues.join('; ')));
  }

  // 6. watch_player_bar_clear
  if (!isWatchPage) {
    results.push(skip('watch_player_bar_clear', 'not watch'));
  } else if (!w.present) {
    results.push(fail('watch_player_bar_clear', 'ytd-watch-flexy not present on watch page'));
  } else if (w.playerBar?.adShowing) {
    results.push(skip('watch_player_bar_clear', 'ad showing'));
  } else if (!w.playerBar?.present) {
    results.push(fail('watch_player_bar_clear', 'player bar absent with no ad showing'));
  } else {
    const pb = w.playerBar;
    const issues = [];
    if (pb.leftControlsRect && pb.rightControlsRect && pb.leftControlsRect.right > pb.rightControlsRect.left + 1) {
      issues.push(
        `.ytp-left-controls.right (${pb.leftControlsRect.right}) > .ytp-right-controls.left (${pb.rightControlsRect.left}) + 1`
      );
    }
    if (pb.chromeBottomRect) {
      const cb = pb.chromeBottomRect;
      for (const btn of pb.buttons) {
        const r = btn.rect;
        if (r.left < cb.left - 2 || r.right > cb.right + 2 || r.top < cb.top - 4 || r.bottom > cb.bottom + 4) {
          issues.push(`player control "${btn.label}" [${r.left},${r.top},${r.right},${r.bottom}] outside .ytp-chrome-bottom [${cb.left},${cb.top},${cb.right},${cb.bottom}]`);
        }
      }
    }
    if (issues.length === 0) results.push(pass('watch_player_bar_clear', `${pb.buttons.length} controls clear`));
    else results.push(fail('watch_player_bar_clear', issues.join('; ')));
  }

  // 7. watch_tabs_single_row
  if (!isWatchPage || !w.present || !w.tabsVisible || w.panel === 'closed') {
    results.push(skip('watch_tabs_single_row', !isWatchPage ? 'not watch' : 'tabs hidden'));
  } else {
    const issues = [];
    const btns = w.tabButtons;
    if (btns.length === 0) {
      issues.push('no visible tab buttons in #docent-tabs .docent-tab-list');
    } else {
      const tops = btns.map((b) => b.rect.top);
      const minTop = Math.min(...tops);
      const maxTop = Math.max(...tops);
      if (maxTop - minTop > 2) {
        issues.push(`tab buttons wrapped onto multiple rows (top spread ${Math.round((maxTop - minTop) * 10) / 10}px: ${btns.map((b) => `${b.text}@${b.rect.top}`).join(', ')})`);
      }
      if (w.closeRect) {
        if (w.tabListClipsX && w.tabListRect && boxesOverlap(w.tabListRect, w.closeRect, 1)) {
          issues.push(`.docent-tab-list overlaps #docent-close`);
        }
        for (const btn of btns) {
          const checkRect = btn.clippedRect ?? btn.rect;
          if (checkRect.width > 0.5 && boxesOverlap(checkRect, w.closeRect, 1)) {
            issues.push(`tab "${btn.text}" overlaps #docent-close`);
          }
        }
      }
    }
    if (issues.length === 0) results.push(pass('watch_tabs_single_row', `${btns.length} tabs on 1 row`));
    else results.push(fail('watch_tabs_single_row', issues.join('; ')));
  }

  // 8. watch_theater_title_peeks
  if (pageName === 'watch-theater' && (!w.present || !w.theater)) {
    results.push(fail('watch_theater_title_peeks', !w.present ? 'ytd-watch-flexy missing' : 'watch-theater page did not enter [theater] mode'));
  } else if (!isWatchPage || !w.present || !w.theater || probe.innerHeight < 850) {
    results.push(skip('watch_theater_title_peeks', !w.theater ? 'not theater' : `height ${probe.innerHeight} < 850`));
  } else if (!w.titleRect) {
    results.push(fail('watch_theater_title_peeks', '#above-the-fold #title not visible'));
  } else if (w.titleRect.top < probe.innerHeight) {
    results.push(pass('watch_theater_title_peeks', `title.top=${w.titleRect.top} < innerHeight=${probe.innerHeight}`));
  } else {
    results.push(fail('watch_theater_title_peeks', `title pushed below fold: title.top=${w.titleRect.top} >= innerHeight=${probe.innerHeight}`));
  }

  // 9. watch_panel_closed_bounds
  if (pageName === 'watch-closed' && (!w.present || w.panel !== 'closed')) {
    results.push(fail('watch_panel_closed_bounds', !w.present ? 'ytd-watch-flexy missing' : `watch-closed page panel="${w.panel}" (expected "closed")`));
  } else if (!isWatchPage || !w.present || w.panel !== 'closed' || !w.isTwoColumns || w.theater || w.fullscreen) {
    results.push(skip('watch_panel_closed_bounds', w.panel !== 'closed' ? 'panel not closed' : 'not two-col default'));
  } else if (!w.primaryRect) {
    results.push(fail('watch_panel_closed_bounds', '#primary not visible'));
  } else {
    const issues = [];
    const contentLeft = w.primaryRect.left + w.primaryPaddingLeft;
    const contentRightGap = probe.clientWidth - (w.primaryRect.right - w.primaryPaddingRight);
    if (contentLeft < 16) {
      issues.push(`#primary left inset ${Math.round(contentLeft * 10) / 10}px < 16px (rect.left=${w.primaryRect.left}, paddingLeft=${w.primaryPaddingLeft})`);
    }
    if (contentRightGap < 16) {
      issues.push(`#primary right inset ${Math.round(contentRightGap * 10) / 10}px < 16px (rect.right=${w.primaryRect.right}, paddingRight=${w.primaryPaddingRight}, clientWidth=${probe.clientWidth})`);
    }
    if (w.primaryRect.width > 1810) {
      issues.push(`#primary width ${w.primaryRect.width}px > 1810px`);
    }
    if (issues.length === 0) {
      results.push(pass('watch_panel_closed_bounds', `width=${w.primaryRect.width}px, inset=${Math.round(contentLeft)}px/${Math.round(contentRightGap)}px`));
    } else {
      results.push(fail('watch_panel_closed_bounds', issues.join('; ')));
    }
  }

  // 10. search_cards_in_bounds
  if (!isSearchPage) {
    results.push(skip('search_cards_in_bounds', 'not search'));
  } else if (!probe.searchCards.present || probe.searchCards.cards.length === 0) {
    results.push(fail('search_cards_in_bounds', 'no visible search result cards found'));
  } else {
    const out = [];
    for (let i = 0; i < probe.searchCards.cards.length; i++) {
      const c = probe.searchCards.cards[i];
      if (c.rect.left < -1 || c.rect.right > probe.innerWidth + 1) {
        out.push(`${c.tag}[${i}] [${c.rect.left}, ${c.rect.right}] vs [0, ${probe.innerWidth}]`);
      }
    }
    if (out.length === 0) {
      results.push(pass('search_cards_in_bounds', `${probe.searchCards.cards.length} cards in bounds`));
    } else {
      results.push(fail('search_cards_in_bounds', `${out.length} card(s) out of bounds: ${out.slice(0, 3).join('; ')}`));
    }
  }

  // 11. channel_avatar_circular
  if (!isChannelPage) {
    results.push(skip('channel_avatar_circular', 'not channel'));
  } else if (!probe.channelAvatar.present || !probe.channelAvatar.rect) {
    results.push(fail('channel_avatar_circular', '.ytPageHeaderViewModelHeadlineImage img not visible'));
  } else {
    const r = probe.channelAvatar.rect;
    const diff = Math.abs(r.width - r.height);
    if (diff <= 1.5 && r.width >= 56) {
      results.push(pass('channel_avatar_circular', `${r.width}x${r.height}px`));
    } else {
      results.push(fail('channel_avatar_circular', `avatar distorted or too small: ${r.width}x${r.height}px (|w-h|=${Math.round(diff * 100) / 100}px, expected <=1.5px and w>=56px)`));
    }
  }

  // 12. settings_modal_pill_aligned
  if (!isSettingsModal && !probe.settingsModal.open) {
    results.push(skip('settings_modal_pill_aligned', 'settings modal not open'));
  } else if (!probe.settingsModal.open) {
    results.push(fail('settings_modal_pill_aligned', '#docent-settings modal is not open'));
  } else {
    const sm = probe.settingsModal;
    const issues = [];
    if (sm.scrollWidth > sm.clientWidth + 1) {
      issues.push(`#docent-settings horizontal overflow: scrollWidth=${sm.scrollWidth} > clientWidth=${sm.clientWidth}`);
    }
    if (sm.rect && (sm.rect.left < -1 || sm.rect.right > probe.innerWidth + 1)) {
      issues.push(`#docent-settings outside viewport [${sm.rect.left}, ${sm.rect.right}]`);
    }
    for (const g of sm.groups) {
      if (g.scrollWidth > g.clientWidth + 1) {
        issues.push(`group "${g.label}" overflows (${g.scrollWidth} > ${g.clientWidth})`);
      }
      if (g.sliding) {
        const parsed = parseInsetClipPath(g.clipPath);
        if (!parsed) {
          issues.push(`group "${g.label}" missing parsable clip-path ("${g.clipPath}")`);
        } else if (g.expectedLeft !== null && g.expectedRight !== null) {
          const leftDelta = Math.abs(parsed.left - g.expectedLeft);
          const rightDelta = Math.abs(parsed.right - g.expectedRight);
          if (leftDelta > 2 || rightDelta > 2) {
            issues.push(`group "${g.label}" pill misaligned after resize: clip=(L:${parsed.left},R:${parsed.right}) vs expected=(L:${g.expectedLeft},R:${g.expectedRight})`);
          }
        }
      }
      if (g.activeRect && g.activeSpanRect) {
        const spanLeftDelta = Math.abs(g.activeSpanRect.left - g.activeRect.left);
        const spanWidthDelta = Math.abs(g.activeSpanRect.width - g.activeRect.width);
        if (spanLeftDelta > 2 || spanWidthDelta > 2) {
          issues.push(`group "${g.label}" active overlay span misaligned (dLeft=${Math.round(spanLeftDelta * 10) / 10}px, dWidth=${Math.round(spanWidthDelta * 10) / 10}px)`);
        }
      }
    }
    if (issues.length === 0) results.push(pass('settings_modal_pill_aligned', `${sm.groups.length} segmented controls aligned`));
    else results.push(fail('settings_modal_pill_aligned', issues.join('; ')));
  }

  // 13. settings_page_no_overflow
  if (!isSettingsPage) {
    results.push(skip('settings_page_no_overflow', 'not settings page'));
  } else {
    const sp = probe.settingsPage;
    const issues = [];
    if (sp.scrollWidth > sp.clientWidth + 1) {
      issues.push(`settings.html overflow: scrollWidth=${sp.scrollWidth} > clientWidth=${sp.clientWidth}`);
    }
    if (sp.rows.length === 0) {
      issues.push('no visible .row elements found on settings.html');
    }
    for (let i = 0; i < sp.rows.length; i++) {
      const row = sp.rows[i];
      if (row.rect.left < -1 || row.rect.right > probe.innerWidth + 1) {
        issues.push(`.row[${i}] out of bounds [${row.rect.left}, ${row.rect.right}] vs [0, ${probe.innerWidth}]`);
      }
      for (const ctrl of row.controls) {
        if (ctrl.rect.left < -1 || ctrl.rect.right > probe.innerWidth + 1) {
          issues.push(`control ${ctrl.tag}#${ctrl.id} out of bounds [${ctrl.rect.left}, ${ctrl.rect.right}] vs [0, ${probe.innerWidth}]`);
        }
      }
    }
    if (issues.length === 0) results.push(pass('settings_page_no_overflow', `${sp.rows.length} rows in bounds`));
    else results.push(fail('settings_page_no_overflow', issues.join('; ')));
  }

  const passed = results.every((r) => r.status !== 'fail');
  return { passed, results };
}
