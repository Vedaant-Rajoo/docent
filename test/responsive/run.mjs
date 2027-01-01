#!/usr/bin/env node
// Zero-dependency responsive browser constraint harness for Docent.
// Uses Node 26 built-in WebSocket + raw Chrome DevTools Protocol (CDP).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildProbeExpression, evaluateInvariants } from './invariants.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const FAILURES_DIR = path.join(__dirname, 'failures');
const SNAPSHOTS_DIR = path.join(__dirname, 'snapshots');

const ALL_WIDTHS = [480, 528, 656, 657, 800, 801, 1000, 1015, 1083, 1280, 1440, 1920, 2560];
const OVERLAY_TRANSITION_WIDTHS = [1000, 1015];
const ALL_PAGES = [
  'home',
  'search',
  'watch',
  'watch-closed',
  'watch-theater',
  'channel',
  'channel-videos',
  'playlist',
  'settings',
  'settings-modal',
];

const WATCH_URL = 'https://www.youtube.com/watch?v=AF8d72mA41M';
const SEARCH_URL = 'https://www.youtube.com/results?search_query=veritasium';
const HOME_URL = 'https://www.youtube.com/';
const CHANNEL_URL = 'https://www.youtube.com/@veritasium';
const CHANNEL_VIDEOS_URL = 'https://www.youtube.com/@veritasium/videos';
const CHANNEL_PLAYLISTS_URL = 'https://www.youtube.com/@veritasium/playlists';

function parseArgs(argv) {
  const opts = {
    browser: null,
    headed: false,
    widths: ALL_WIDTHS,
    widthsExplicit: false,
    height: null,
    pages: ALL_PAGES,
    scrollbars: 'both',
    snapshots: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--headed') {
      opts.headed = true;
    } else if (arg === '--snapshots') {
      opts.snapshots = true;
    } else if (arg === '--browser' && argv[i + 1]) {
      opts.browser = argv[++i];
    } else if (arg.startsWith('--browser=')) {
      opts.browser = arg.slice('--browser='.length);
    } else if (arg.startsWith('--widths=')) {
      opts.widths = arg
        .slice('--widths='.length)
        .split(',')
        .map((n) => parseInt(n.trim(), 10))
        .filter((n) => Number.isFinite(n) && n > 0);
      opts.widthsExplicit = true;
    } else if (arg.startsWith('--height=')) {
      const h = parseInt(arg.slice('--height='.length), 10);
      if (Number.isFinite(h) && h > 0) opts.height = h;
    } else if (arg.startsWith('--pages=')) {
      const raw = arg
        .slice('--pages='.length)
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const expanded = [];
      for (const p of raw) {
        if (p === 'watch') {
          expanded.push('watch', 'watch-closed', 'watch-theater');
        } else if (p === 'watch-open') {
          expanded.push('watch');
        } else if (ALL_PAGES.includes(p)) {
          expanded.push(p);
        } else {
          throw new Error(`Unknown page "${p}". Valid: ${ALL_PAGES.join(', ')}, watch-open`);
        }
      }
      opts.pages = [...new Set(expanded)];
    } else if (arg.startsWith('--scrollbars=')) {
      const mode = arg.slice('--scrollbars='.length).toLowerCase();
      if (!['both', 'classic', 'overlay'].includes(mode)) {
        throw new Error(`Invalid --scrollbars="${mode}". Use both|classic|overlay.`);
      }
      opts.scrollbars = mode;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`Usage: node test/responsive/run.mjs [options]

Options:
  --browser=<path>          Browser binary (default: DOCENT_BROWSER, .chrome/, Helium)
  --headed                  Launch visible browser window instead of --headless=new
  --widths=480,1015,...     Comma-separated viewport widths (default: 13 boundary widths)
  --height=<px>             Fixed viewport height (default: 900 / 1080@1920 / 1440@2560)
  --pages=watch,search,...  Comma-separated pages: ${ALL_PAGES.join(', ')}
                            ("watch" runs watch, watch-closed, watch-theater; use "watch-open" for open only)
  --scrollbars=both|classic|overlay
                            Scrollbar model to test (default: both)
  --snapshots               Save PNG snapshots on pass as well as failure
  -h, --help                Show this help
`);
}

function findChromeInDir(dir) {
  if (!fs.existsSync(dir)) return null;
  const candidates = [];
  const walk = (current, depth = 0) => {
    if (depth > 6) return;
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        if (
          entry.name === 'Google Chrome for Testing' ||
          entry.name === 'Google Chrome' ||
          entry.name === 'Chromium' ||
          entry.name === 'chrome'
        ) {
          try {
            fs.accessSync(full, fs.constants.X_OK);
            candidates.push(full);
          } catch {}
        }
      }
    }
  };
  walk(dir);
  return candidates[0] ?? null;
}

function detectBrowser(explicit) {
  const candidates = [
    explicit,
    process.env.DOCENT_BROWSER,
    findChromeInDir(path.join(REPO_ROOT, '.chrome')),
    '/Applications/Helium.app/Contents/MacOS/Helium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      fs.accessSync(bin, fs.constants.X_OK);
      return bin;
    } catch {}
  }
  throw new Error(
    'No Chromium-based browser binary found. Pass --browser=<path> or set DOCENT_BROWSER.'
  );
}

function heightForWidth(width, fixedHeight) {
  if (fixedHeight) return fixedHeight;
  if (width >= 2560) return 1440;
  if (width >= 1920) return 1080;
  return 900;
}

// Raw CDP client over Node 26 built-in WebSocket.
class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString());
      if (msg.id) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
          else entry.resolve(msg.result);
        }
      } else if (msg.method) {
        const key = `${msg.sessionId ?? ''}:${msg.method}`;
        for (const fn of this.listeners.get(key) ?? []) fn(msg.params);
      }
    });

    ws.addEventListener('close', () => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`CDP socket closed while awaiting ${entry.method}`));
      }
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 25000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout after ${timeoutMs}ms on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  once(method, sessionId = '', timeoutMs = 20000) {
    const key = `${sessionId}:${method}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for CDP event ${method}`));
      }, timeoutMs);
      const handler = (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      };
      const off = () => {
        const set = this.listeners.get(key);
        if (set) {
          set.delete(handler);
          if (set.size === 0) this.listeners.delete(key);
        }
      };
      if (!this.listeners.has(key)) this.listeners.set(key, new Set());
      this.listeners.get(key).add(handler);
    });
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchBrowser({ browserBin, headed, scrollbarMode }) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docent-responsive-'));
  const args = [
    `--user-data-dir=${userDataDir}`,
    `--load-extension=${REPO_ROOT}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--mute-audio',
    '--window-size=1280,900',
  ];
  if (!headed) args.push('--headless=new');
  if (scrollbarMode === 'overlay') {
    args.push('--enable-features=OverlayScrollbar');
  }
  args.push('about:blank');

  const proc = spawn(browserBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';

  const cleanup = async () => {
    if (proc.exitCode === null && !proc.killed) {
      proc.kill('SIGTERM');
      const exited = await Promise.race([
        new Promise((r) => proc.once('exit', () => r(true))),
        sleep(3000).then(() => false),
      ]);
      if (!exited && proc.exitCode === null) {
        try { proc.kill('SIGKILL'); } catch {}
        await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(1000)]);
      }
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  };

  try {
    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Browser did not report DevTools WebSocket within 15s.\nstderr:\n${stderr}`));
      }, 15000);
      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
        const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      proc.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited early (code=${code}).\nstderr:\n${stderr}`));
      });
    });

    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', (err) => reject(new Error(`WebSocket error: ${err.message || err}`)), { once: true });
    });
    const cdp = new CdpClient(ws);

    // Discover our extension ID (service worker running background.js)
    let extensionId = null;
    for (let attempt = 0; attempt < 25 && !extensionId; attempt++) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const sw = targetInfos.find(
        (t) =>
          (t.type === 'service_worker' || t.type === 'background_page') &&
          t.url.startsWith('chrome-extension://') &&
          t.url.endsWith('/background.js')
      );
      if (sw) {
        extensionId = new URL(sw.url).host;
        break;
      }
      await sleep(150);
    }

    // Open a clean page target so we never race the browser's initial startup tab load
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Emulation.setScrollbarsHidden', { hidden: scrollbarMode === 'overlay' }, sessionId);

    return {
      cdp,
      sessionId,
      extensionId,
      userDataDir,
      cleanup: async () => {
        cdp.close();
        await cleanup();
      },
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

async function evaluate(cdp, sessionId, expression, awaitPromise = false) {
  const res = await cdp.send(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise },
    sessionId
  );
  if (res.exceptionDetails) {
    const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
    throw new Error(`Page evaluation error: ${text}`);
  }
  return res.result?.value;
}

async function waitFor(cdp, sessionId, predicateExpr, timeoutMs = 15000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await evaluate(cdp, sessionId, `Boolean(${predicateExpr})`);
      if (ok) return true;
    } catch {}
    await sleep(intervalMs);
  }
  return false;
}

async function setViewport(cdp, sessionId, width, height, scrollbarMode) {
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 1, mobile: false },
    sessionId
  );
  await cdp.send('Emulation.setScrollbarsHidden', { hidden: scrollbarMode === 'overlay' }, sessionId);
  await evaluate(
    cdp,
    sessionId,
    `new Promise(resolve => {
      window.dispatchEvent(new Event('resize'));
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 260)));
    })`,
    true
  );
}

async function navigate(cdp, sessionId, url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const loaded = cdp.once('Page.loadEventFired', sessionId, 25000).catch(() => null);
    const res = await cdp.send('Page.navigate', { url }, sessionId);
    if (res?.errorText === 'net::ERR_ABORTED') {
      await sleep(350);
      continue;
    }
    if (res?.errorText) {
      throw new Error(`Navigation to ${url} failed: ${res.errorText}`);
    }
    await loaded;
    await sleep(300);
    return;
  }
  throw new Error(`Navigation to ${url} aborted repeatedly (net::ERR_ABORTED)`);
}

async function dismissTourIfOpen(cdp, sessionId) {
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      document.dispatchEvent(new CustomEvent('docent-save', { detail: { toured: true } }));
      const tour = document.querySelector('#docent-tour');
      if (tour && tour.open) tour.close();
    })()`
  );
}

async function waitForYouTubeReady(cdp, sessionId, pageName) {
  await waitFor(
    cdp,
    sessionId,
    `document.documentElement.hasAttribute('data-docent') && document.querySelector('#docent-header')`,
    15000
  );
  await dismissTourIfOpen(cdp, sessionId);

  if (pageName === 'home') {
    await waitFor(
      cdp,
      sessionId,
      `document.querySelector('ytd-browse[page-subtype=home] ytd-rich-item-renderer, ytd-browse[page-subtype=home] #docent-start:not([hidden])')`,
      15000
    );
  } else if (pageName === 'search') {
    await waitFor(
      cdp,
      sessionId,
      `document.querySelector('ytd-search :is(ytd-video-renderer, ytd-channel-renderer, yt-lockup-view-model)')`,
      15000
    );
  } else if (pageName.startsWith('watch')) {
    await waitFor(
      cdp,
      sessionId,
      `document.querySelector('ytd-watch-flexy:not([hidden]) #movie_player .ytp-chrome-bottom') && document.querySelector('ytd-watch-flexy #above-the-fold #title')`,
      18000
    );
    // Pause playback so video does not advance to ended overlay mid-sweep.
    await evaluate(
      cdp,
      sessionId,
      `(() => {
        const p = document.querySelector('#movie_player');
        if (p && typeof p.pauseVideo === 'function') p.pauseVideo();
      })()`
    );
    await sleep(500);
  } else if (pageName === 'channel' || pageName === 'channel-videos') {
    await waitFor(
      cdp,
      sessionId,
      `(() => {
        const img = document.querySelector('.ytPageHeaderViewModelHeadlineImage img');
        return img && img.complete && img.getBoundingClientRect().width > 0;
      })()`,
      15000
    );
  } else if (pageName === 'playlist') {
    await waitFor(
      cdp,
      sessionId,
      `document.querySelector('ytd-browse[page-subtype=playlist] ytd-playlist-video-renderer, ytd-browse[page-subtype=playlist] .page-header-sidebar, ytd-browse[page-subtype=playlist] ytd-playlist-header-renderer')`,
      15000
    );
  }
}

async function prepareWatchMode(cdp, sessionId, pageName) {
  if (pageName === 'watch') {
    // Ensure non-theater and panel open
    await evaluate(
      cdp,
      sessionId,
      `(() => {
        const flexy = document.querySelector('ytd-watch-flexy');
        if (flexy?.hasAttribute('theater')) {
          document.querySelector('#movie_player .ytp-size-button')?.click();
        }
        if (document.documentElement.dataset.docentPanel === 'closed') {
          document.querySelector('#docent-reopen')?.click();
        }
      })()`
    );
    await sleep(400);
  } else if (pageName === 'watch-closed') {
    await evaluate(
      cdp,
      sessionId,
      `(() => {
        const flexy = document.querySelector('ytd-watch-flexy');
        if (flexy?.hasAttribute('theater')) {
          document.querySelector('#movie_player .ytp-size-button')?.click();
        }
        if (document.documentElement.dataset.docentPanel !== 'closed') {
          document.querySelector('#docent-close')?.click();
        }
      })()`
    );
    await waitFor(cdp, sessionId, `document.documentElement.dataset.docentPanel === 'closed'`, 5000);
    await sleep(300);
  } else if (pageName === 'watch-theater') {
    await evaluate(
      cdp,
      sessionId,
      `(() => {
        const flexy = document.querySelector('ytd-watch-flexy');
        if (flexy && !flexy.hasAttribute('theater')) {
          document.querySelector('#movie_player .ytp-size-button')?.click();
        }
      })()`
    );
    await waitFor(cdp, sessionId, `document.querySelector('ytd-watch-flexy')?.hasAttribute('theater')`, 6000);
    await sleep(400);
  }
}

async function capturePng(cdp, sessionId, filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
  fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
}

async function discoverPlaylistUrl(cdp, sessionId) {
  await navigate(cdp, sessionId, CHANNEL_PLAYLISTS_URL);
  await waitFor(
    cdp,
    sessionId,
    `document.querySelector('a[href*="/playlist?list="]')`,
    10000
  );
  const href = await evaluate(
    cdp,
    sessionId,
    `(() => {
      const a = document.querySelector('a[href*="/playlist?list="]');
      return a ? a.href : null;
    })()`
  );
  return href || null;
}

async function sweepPage({
  cdp,
  sessionId,
  pageName,
  url,
  widths,
  fixedHeight,
  scrollbarMode,
  snapshots,
  records,
}) {
  const initialW = widths.includes(1280) ? 1280 : widths[0];
  await setViewport(cdp, sessionId, initialW, heightForWidth(initialW, fixedHeight), scrollbarMode);
  await navigate(cdp, sessionId, url);

  if (pageName === 'settings') {
    await waitFor(cdp, sessionId, `document.querySelector('#controls') && !document.querySelector('#controls').disabled`, 10000);
  } else {
    await waitForYouTubeReady(cdp, sessionId, pageName);
  }

  if (pageName.startsWith('watch')) {
    await prepareWatchMode(cdp, sessionId, pageName);
  }

  for (const width of widths) {
    const height = heightForWidth(width, fixedHeight);
    await setViewport(cdp, sessionId, width, height, scrollbarMode);

    if (pageName.startsWith('watch')) {
      await prepareWatchMode(cdp, sessionId, pageName);
      // On single-column default watch, switch to "Up next" (#related) if needed so #related single-col order is verified
      if (pageName === 'watch') {
        const stacked = await evaluate(
          cdp,
          sessionId,
          `(() => {
            const f = document.querySelector('ytd-watch-flexy');
            return Boolean(f && (!f.hasAttribute('is-two-columns_') || f.hasAttribute('is-single-column')));
          })()`
        );
        if (stacked) {
          await evaluate(
            cdp,
            sessionId,
            `(() => {
              const tab = document.querySelector('#docent-tab-related');
              if (tab && !tab.hidden && tab.getAttribute('aria-selected') !== 'true') tab.click();
            })()`
          );
          await sleep(250);
        }
      }
      // Reveal player bar controls for accurate screenshots
      await evaluate(
        cdp,
        sessionId,
        `(() => {
          const p = document.querySelector('#movie_player');
          if (p) {
            p.classList.remove('ytp-autohide');
            p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 200, clientY: 200 }));
          }
        })()`
      );
      await sleep(120);
    }

    const probe = await evaluate(
      cdp,
      sessionId,
      buildProbeExpression({ pageName, width, height, scrollbarMode })
    );
    const evaluation = evaluateInvariants(probe, { pageName, width, height });
    const failures = evaluation.results.filter((r) => r.status === 'fail');

    const slug = `${pageName}_${scrollbarMode}_${width}x${height}.png`;
    let screenshotPath = null;
    if (failures.length > 0) {
      screenshotPath = path.join(FAILURES_DIR, slug);
      await capturePng(cdp, sessionId, screenshotPath);
    } else if (snapshots) {
      screenshotPath = path.join(SNAPSHOTS_DIR, slug);
      await capturePng(cdp, sessionId, screenshotPath);
    }

    records.push({
      pageName,
      scrollbarMode,
      width,
      height,
      sbWidth: probe.scrollbarWidth,
      passed: evaluation.passed,
      results: evaluation.results,
      failures,
      screenshotPath,
    });
  }
}

async function runSettingsModalResizeCheck({
  cdp,
  sessionId,
  widths,
  fixedHeight,
  scrollbarMode,
  snapshots,
  records,
}) {
  // Open #docent-settings at a wide viewport, then resize down across target widths without reopening
  const startWidth = Math.max(1280, ...widths);
  await setViewport(cdp, sessionId, startWidth, heightForWidth(startWidth, fixedHeight), scrollbarMode);
  await navigate(cdp, sessionId, SEARCH_URL);
  await waitForYouTubeReady(cdp, sessionId, 'search');

  await evaluate(
    cdp,
    sessionId,
    `(() => {
      document.querySelector('#docent-account')?.click();
      const btn = [...document.querySelectorAll('#docent-menu .docent-menu-item')]
        .find((el) => el.textContent?.trim() === 'Docent settings');
      btn?.click();
    })()`
  );
  const opened = await waitFor(cdp, sessionId, `Boolean(document.querySelector('#docent-settings[open]'))`, 5000);
  await sleep(300);

  // Test wide -> narrow transitions (always include 480 if in widths or as fallback narrow check)
  const modalWidths = [...widths].sort((a, b) => b - a);
  if (!opened) {
    records.push({
      pageName: 'settings-modal',
      scrollbarMode,
      width: startWidth,
      height: heightForWidth(startWidth, fixedHeight),
      sbWidth: 0,
      passed: false,
      results: [{ name: 'settings_modal_pill_aligned', status: 'fail', message: 'failed to open #docent-settings modal' }],
      failures: [{ name: 'settings_modal_pill_aligned', status: 'fail', message: 'failed to open #docent-settings modal' }],
      screenshotPath: null,
    });
    return;
  }

  for (const width of modalWidths) {
    const height = heightForWidth(width, fixedHeight);
    await setViewport(cdp, sessionId, width, height, scrollbarMode);
    const probe = await evaluate(
      cdp,
      sessionId,
      buildProbeExpression({ pageName: 'settings-modal', width, height, scrollbarMode })
    );
    const evaluation = evaluateInvariants(probe, { pageName: 'settings-modal', width, height });
    const failures = evaluation.results.filter((r) => r.status === 'fail');

    const slug = `settings-modal_${scrollbarMode}_${width}x${height}.png`;
    let screenshotPath = null;
    if (failures.length > 0) {
      screenshotPath = path.join(FAILURES_DIR, slug);
      await capturePng(cdp, sessionId, screenshotPath);
    } else if (snapshots) {
      screenshotPath = path.join(SNAPSHOTS_DIR, slug);
      await capturePng(cdp, sessionId, screenshotPath);
    }

    records.push({
      pageName: 'settings-modal',
      scrollbarMode,
      width,
      height,
      sbWidth: probe.scrollbarWidth,
      passed: evaluation.passed,
      results: evaluation.results,
      failures,
      screenshotPath,
    });
  }
}

function printSummary(records, skipped) {
  const pad = (s, n) => String(s).padEnd(n);
  console.log('');
  console.log(
    `${pad('PAGE', 16)} ${pad('SCROLL', 8)} ${pad('VIEWPORT', 11)} ${pad('SB', 4)} ${pad('STATUS', 6)} DETAILS`
  );
  console.log('-'.repeat(92));

  for (const s of skipped) {
    console.log(`${pad(s.pageName, 16)} ${pad(s.scrollbarMode, 8)} ${pad('-', 11)} ${pad('-', 4)} ${pad('SKIP', 6)} ${s.reason}`);
  }

  for (const r of records) {
    const vp = `${r.width}x${r.height}`;
    const status = r.passed ? 'PASS' : 'FAIL';
    const passedCount = r.results.filter((x) => x.status === 'pass').length;
    const detail = r.passed
      ? `${passedCount} invariants ok`
      : r.failures.map((f) => `${f.name}: ${f.message}`).join(' | ');
    console.log(`${pad(r.pageName, 16)} ${pad(r.scrollbarMode, 8)} ${pad(vp, 11)} ${pad(`${r.sbWidth}px`, 4)} ${pad(status, 6)} ${detail}`);
  }

  const total = records.length;
  const failed = records.filter((r) => !r.passed);
  const failedChecks = failed.reduce((sum, r) => sum + r.failures.length, 0);
  console.log('-'.repeat(92));
  console.log(
    `Summary: ${total - failed.length}/${total} viewport checks passed, ${failed.length} failed (${failedChecks} invariant violations), ${skipped.length} skipped.`
  );
  if (failed.length > 0) {
    console.log(`Failure screenshots saved in: ${FAILURES_DIR}`);
  }
}

async function runMode({ browserBin, headed, scrollbarMode, pages, widths, fixedHeight, snapshots, records, skipped }) {
  const session = await launchBrowser({ browserBin, headed, scrollbarMode });
  try {
    const { cdp, sessionId, extensionId } = session;
    let playlistUrl = null;

    for (const pageName of pages) {
      if (pageName === 'settings') {
        if (!extensionId) {
          skipped.push({ pageName, scrollbarMode, reason: 'could not determine extension ID' });
          continue;
        }
        await sweepPage({
          cdp,
          sessionId,
          pageName,
          url: `chrome-extension://${extensionId}/settings.html`,
          widths,
          fixedHeight,
          scrollbarMode,
          snapshots,
          records,
        });
      } else if (pageName === 'settings-modal') {
        await runSettingsModalResizeCheck({
          cdp,
          sessionId,
          widths,
          fixedHeight,
          scrollbarMode,
          snapshots,
          records,
        });
      } else if (pageName === 'playlist') {
        if (!playlistUrl) {
          playlistUrl = await discoverPlaylistUrl(cdp, sessionId);
        }
        if (!playlistUrl) {
          skipped.push({ pageName, scrollbarMode, reason: 'no public Veritasium playlist found' });
          continue;
        }
        await sweepPage({
          cdp,
          sessionId,
          pageName,
          url: playlistUrl,
          widths,
          fixedHeight,
          scrollbarMode,
          snapshots,
          records,
        });
      } else {
        const urlMap = {
          home: HOME_URL,
          search: SEARCH_URL,
          watch: WATCH_URL,
          'watch-closed': WATCH_URL,
          'watch-theater': WATCH_URL,
          channel: CHANNEL_URL,
          'channel-videos': CHANNEL_VIDEOS_URL,
        };
        await sweepPage({
          cdp,
          sessionId,
          pageName,
          url: urlMap[pageName],
          widths,
          fixedHeight,
          scrollbarMode,
          snapshots,
          records,
        });
      }
    }
  } finally {
    await session.cleanup();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  const browserBin = detectBrowser(opts.browser);
  console.log(`Browser:    ${browserBin}`);
  console.log(`Pages:      ${opts.pages.join(', ')}`);
  console.log(`Widths:     ${opts.widths.join(', ')}`);
  console.log(`Scrollbars: ${opts.scrollbars} (${opts.headed ? 'headed' : 'headless'})`);

  const records = [];
  const skipped = [];

  if (opts.scrollbars === 'classic' || opts.scrollbars === 'both') {
    await runMode({
      browserBin,
      headed: opts.headed,
      scrollbarMode: 'classic',
      pages: opts.pages,
      widths: opts.widths,
      fixedHeight: opts.height,
      snapshots: opts.snapshots,
      records,
      skipped,
    });
  }

  if (opts.scrollbars === 'overlay') {
    await runMode({
      browserBin,
      headed: opts.headed,
      scrollbarMode: 'overlay',
      pages: opts.pages,
      widths: opts.widths,
      fixedHeight: opts.height,
      snapshots: opts.snapshots,
      records,
      skipped,
    });
  } else if (opts.scrollbars === 'both') {
    const watchPages = opts.pages.filter((p) => p.startsWith('watch'));
    const overlayWidths = opts.widthsExplicit
      ? opts.widths.filter((w) => OVERLAY_TRANSITION_WIDTHS.includes(w))
      : OVERLAY_TRANSITION_WIDTHS;
    if (watchPages.length > 0 && overlayWidths.length > 0) {
      await runMode({
        browserBin,
        headed: opts.headed,
        scrollbarMode: 'overlay',
        pages: watchPages,
        widths: overlayWidths,
        fixedHeight: opts.height,
        snapshots: opts.snapshots,
        records,
        skipped,
      });
    }
  }

  printSummary(records, skipped);
  const anyFailed = records.some((r) => !r.passed) || skipped.length > 0;
  process.exit(anyFailed ? 1 : 0);
}

main().catch((err) => {
  console.error(err.stack || err.message || err);
  process.exit(1);
});
