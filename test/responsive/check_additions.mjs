// Static CSS invariant checks for Docent's responsive architecture.
// Written in the zero-dependency style of check.js; Wave 2 wires this into check.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Strips CSS block comments while preserving string literals (including data-URI SVGs).
 */
function stripCssComments(source) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end === -1) break;
      out += ' ';
      i = end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Parses nested CSS blocks into a tree of { prelude, body, declarations, children }.
 * Handles quoted strings and parentheses safely.
 */
function parseCssBlocks(css) {
  const clean = stripCssComments(css);
  const parseRange = (start, end) => {
    const blocks = [];
    const decls = [];
    let i = start;
    let bufStart = start;
    let quote = null;
    let parenDepth = 0;

    while (i < end) {
      const ch = clean[i];
      if (quote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
      if (ch === '(') { parenDepth++; i++; continue; }
      if (ch === ')' && parenDepth > 0) { parenDepth--; i++; continue; }

      if (parenDepth === 0 && ch === ';') {
        const stmt = clean.slice(bufStart, i).trim();
        if (stmt) decls.push(stmt);
        bufStart = i + 1;
        i++;
        continue;
      }

      if (parenDepth === 0 && ch === '{') {
        const prelude = clean.slice(bufStart, i).trim();
        // Find matching closing brace
        let depth = 1;
        let j = i + 1;
        let innerQuote = null;
        while (j < end && depth > 0) {
          const c = clean[j];
          if (innerQuote) {
            if (c === '\\') { j += 2; continue; }
            if (c === innerQuote) innerQuote = null;
            j++;
            continue;
          }
          if (c === '"' || c === "'") { innerQuote = c; j++; continue; }
          if (c === '{') depth++;
          else if (c === '}') depth--;
          j++;
        }
        const bodyStart = i + 1;
        const bodyEnd = j - 1;
        const body = clean.slice(bodyStart, bodyEnd);
        const nested = parseRange(bodyStart, bodyEnd);
        blocks.push({
          prelude,
          body,
          declarations: nested.decls,
          children: nested.blocks,
        });
        bufStart = j;
        i = j;
        continue;
      }
      i++;
    }
    const tail = clean.slice(bufStart, end).trim();
    if (tail) decls.push(tail);
    return { blocks, decls };
  };

  return parseRange(0, clean.length).blocks;
}

/**
 * Splits a CSS selector list on top-level commas (ignoring commas inside (...) or [...]).
 */
function splitSelectors(prelude) {
  const parts = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let quote = null;
  for (let i = 0; i < prelude.length; i++) {
    const ch = prelude[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === ',' && paren === 0 && bracket === 0) {
      parts.push(prelude.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = prelude.slice(start).trim();
  if (last) parts.push(last);
  return parts;
}

function walkBlocks(blocks, visitor, ancestors = []) {
  for (const block of blocks) {
    visitor(block, ancestors);
    if (block.children.length) {
      walkBlocks(block.children, visitor, [...ancestors, block]);
    }
  }
}

function isMediaLe1080(prelude) {
  if (!/^@media\b/i.test(prelude)) return false;
  return (
    /max-width\s*:\s*1080px/i.test(prelude) ||
    /width\s*<=\s*1080px/i.test(prelude) ||
    /1080px\s*>=\s*width/i.test(prelude)
  );
}

function isMedia1000(prelude) {
  if (!/^@media\b/i.test(prelude)) return false;
  return (
    /max-width\s*:\s*1000px/i.test(prelude) ||
    /width\s*<=\s*1000px/i.test(prelude) ||
    /1000px\s*>=\s*width/i.test(prelude)
  );
}

/**
 * Runs static responsive CSS invariant assertions against Docent's source files.
 * Throws assert.AssertionError listing every violation if any check fails.
 */
export function runResponsiveChecks({ css, js = '', settingsHtml = '' }) {
  assert.strictEqual(typeof css, 'string', 'runResponsiveChecks requires css string');
  const failures = [];
  const check = (ok, message) => { if (!ok) failures.push(message); };

  const cssClean = stripCssComments(css);
  const topBlocks = parseCssBlocks(css);

  // 1. All top-level rules in docent.css scoped under html[data-docent] or @keyframes
  const unscopedTop = [];
  for (const block of topBlocks) {
    if (/^@keyframes\b/i.test(block.prelude)) continue;
    const selectors = splitSelectors(block.prelude);
    const bad = selectors.filter((s) => !/^html\[data-docent\b/.test(s));
    if (bad.length > 0) unscopedTop.push(bad.join(', '));
  }
  check(
    unscopedTop.length === 0,
    `all top-level docent.css rules must be scoped under html[data-docent] or @keyframes (unscoped: ${unscopedTop.join(' | ')})`
  );

  // 2. No 1px @media width dead-zone gaps (e.g., max-width: Npx paired with min-width: (N+1)px)
  const maxWidths = new Set();
  const minWidths = new Set();
  walkBlocks(topBlocks, (block) => {
    if (!/^@media\b/i.test(block.prelude)) return;
    for (const m of block.prelude.matchAll(/max-width\s*:\s*(\d+(?:\.\d+)?)px/gi)) maxWidths.add(parseFloat(m[1]));
    for (const m of block.prelude.matchAll(/width\s*<=\s*(\d+(?:\.\d+)?)px/gi)) maxWidths.add(parseFloat(m[1]));
    for (const m of block.prelude.matchAll(/(\d+(?:\.\d+)?)px\s*>=\s*width/gi)) maxWidths.add(parseFloat(m[1]));
    for (const m of block.prelude.matchAll(/min-width\s*:\s*(\d+(?:\.\d+)?)px/gi)) minWidths.add(parseFloat(m[1]));
    for (const m of block.prelude.matchAll(/width\s*>=\s*(\d+(?:\.\d+)?)px/gi)) minWidths.add(parseFloat(m[1]));
    for (const m of block.prelude.matchAll(/(\d+(?:\.\d+)?)px\s*<=\s*width/gi)) minWidths.add(parseFloat(m[1]));
  });
  const deadZones = [];
  for (const n of maxWidths) {
    for (const m of minWidths) {
      if (Math.abs(m - (n + 1)) < 0.001) deadZones.push(`(${n}px / ${m}px)`);
    }
  }
  check(
    deadZones.length === 0,
    `docent.css must not have 1px @media width dead-zone gaps (found: ${deadZones.join(', ')})`
  );

  // 3. Watch stacking keyed off is-two-columns_ or is-single-column (no width @media stacking #columns)
  let hasMediaWatchStack = false;
  let hasFlexyAttrWatchStack = false;
  walkBlocks(topBlocks, (block, ancestors) => {
    const insideWidthMedia = ancestors.some((a) => /^@media\b/i.test(a.prelude) && /width/i.test(a.prelude));
    const fullSelector = [...ancestors.map((a) => a.prelude), block.prelude].join(' ');
    const stacksColumns = /#columns\b/.test(block.prelude) &&
      block.declarations.some((d) => /\bflex-direction\s*:\s*column\b/i.test(d));
    if (stacksColumns) {
      if (insideWidthMedia && /ytd-watch-flexy/.test(fullSelector)) hasMediaWatchStack = true;
      if (/ytd-watch-flexy[^{]*(?:is-two-columns_|is-single-column)/.test(fullSelector)) hasFlexyAttrWatchStack = true;
    }
  });
  check(
    !hasMediaWatchStack,
    'watch stacking must not use a width @media query on #columns — key off ytd-watch-flexy[is-single-column] / [is-two-columns_]'
  );
  check(
    hasFlexyAttrWatchStack,
    'watch stacking must set flex-direction: column on #columns inside a ytd-watch-flexy[is-single-column] / [is-two-columns_] rule'
  );

  // 4. .page-header-sidebar present in both playlist base and <= 1080px rules
  let hasPlaylistSidebarBase = false;
  let hasPlaylistSidebarNarrow = false;
  walkBlocks(topBlocks, (block, ancestors) => {
    const insideLe1080 = ancestors.some((a) => isMediaLe1080(a.prelude));
    const insideAnyMedia = ancestors.some((a) => /^@media\b/i.test(a.prelude));
    const prelude = block.prelude;
    const isPlaylistSidebarRule =
      /page-subtype\s*=\s*["']?playlist["']?/i.test(prelude) &&
      /\.page-header-sidebar\b/.test(prelude);
    if (isPlaylistSidebarRule) {
      if (insideLe1080) hasPlaylistSidebarNarrow = true;
      else if (!insideAnyMedia) hasPlaylistSidebarBase = true;
    }
    // Also support @media (<= 1080px) nested inside a playlist rule
    if (isMediaLe1080(prelude)) {
      const parentPlaylist = ancestors.some((a) => /page-subtype\s*=\s*["']?playlist["']?/i.test(a.prelude));
      if (parentPlaylist && /\.page-header-sidebar\b/.test(block.body)) {
        hasPlaylistSidebarNarrow = true;
      }
    }
  });
  check(
    hasPlaylistSidebarBase,
    'playlist base CSS rules must include .page-header-sidebar'
  );
  check(
    hasPlaylistSidebarNarrow,
    'playlist <= 1080px @media CSS rules must include .page-header-sidebar'
  );

  // 5. Channel avatar .ytPageHeaderViewModelHeadlineImage has flex: none or flex-shrink: 0
  let avatarHasNoShrink = false;
  walkBlocks(topBlocks, (block) => {
    const selectors = splitSelectors(block.prelude);
    const targetsAvatarBox = selectors.some((s) => /\.ytPageHeaderViewModelHeadlineImage\s*$/.test(s));
    if (!targetsAvatarBox) return;
    if (block.declarations.some((d) => /\bflex\s*:\s*(?:none|0\s+0\b)/i.test(d) || /\bflex-shrink\s*:\s*0\b/i.test(d))) {
      avatarHasNoShrink = true;
    }
  });
  check(
    avatarHasNoShrink,
    'channel avatar .ytPageHeaderViewModelHeadlineImage must set flex: none or flex-shrink: 0'
  );

  // 6. Modern #header:has(> chip-bar-view-model) has flex-wrap: wrap
  let chipHeaderWraps = false;
  walkBlocks(topBlocks, (block, ancestors) => {
    const matchesChipHeader = (p) => /#header:has\(\s*>\s*chip-bar-view-model\s*\)/.test(p);
    if (matchesChipHeader(block.prelude)) {
      if (/\bflex-wrap\s*:\s*wrap\b/i.test(block.body)) chipHeaderWraps = true;
    } else if (ancestors.some((a) => matchesChipHeader(a.prelude))) {
      if (block.declarations.some((d) => /\bflex-wrap\s*:\s*wrap\b/i.test(d))) chipHeaderWraps = true;
    }
  });
  check(
    chipHeaderWraps,
    'modern #header:has(> chip-bar-view-model) must set flex-wrap: wrap'
  );

  // 7. .ytp-chrome-bottom defines a CSS container AND at least one @container docent-bar query exists
  let playerBarHasContainer = false;
  let hasDocentBarContainerQuery = false;
  walkBlocks(topBlocks, (block) => {
    if (/^@container\s+docent-bar\b/i.test(block.prelude)) {
      hasDocentBarContainerQuery = true;
    }
    const selectors = splitSelectors(block.prelude);
    const targetsChromeBottom = selectors.some((s) => /\.ytp-chrome-bottom\s*$/.test(s));
    if (!targetsChromeBottom) return;
    if (block.declarations.some((d) => /^\s*container(?:-type)?\s*:/i.test(d))) {
      playerBarHasContainer = true;
    }
  });
  check(
    playerBarHasContainer,
    '.ytp-chrome-bottom must define a CSS container (container: or container-type:)'
  );
  check(
    hasDocentBarContainerQuery,
    'docent.css must include at least one @container docent-bar query'
  );

  // 8. settings.html .row has flex-wrap: wrap
  if (settingsHtml) {
    const styleMatch = settingsHtml.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
    const settingsCss = styleMatch ? styleMatch[1] : '';
    const settingsBlocks = parseCssBlocks(settingsCss);
    let settingsRowWraps = false;
    walkBlocks(settingsBlocks, (block) => {
      const selectors = splitSelectors(block.prelude);
      const targetsRow = selectors.some((s) => /(?:^|[\s>+~])\.row\s*$/.test(s));
      if (!targetsRow) return;
      if (block.declarations.some((d) => /\bflex-wrap\s*:\s*wrap\b/i.test(d))) {
        settingsRowWraps = true;
      }
    });
    check(
      settingsRowWraps,
      'settings.html .row must set flex-wrap: wrap'
    );
  }

  // Keep reference to js param for forward-compatibility with Wave 2 static checks
  void js;
  void cssClean;

  assert.strictEqual(
    failures.length,
    0,
    `Responsive static CSS invariant failures (${failures.length}):\n  - ${failures.join('\n  - ')}`
  );
  return { ok: true, count: settingsHtml ? 8 : 7 };
}

// Allow direct standalone invocation: node test/responsive/check_additions.mjs
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const css = fs.readFileSync(path.join(root, 'docent.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'docent.js'), 'utf8');
  const settingsHtml = fs.readFileSync(path.join(root, 'settings.html'), 'utf8');
  runResponsiveChecks({ css, js, settingsHtml });
  console.log('ok: responsive static CSS invariants');
}
