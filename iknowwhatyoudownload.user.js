// ==UserScript==
// @name         iKnow+ for I Know What You Download
// @namespace    https://github.com/LinuxKernel44/iknow-userscript
// @version      1.0.0
// @description  Quality-of-life add-on for iknowwhatyoudownload.com: sortable and filterable tables, CSV/JSON/clipboard export, local lookup history with "new since last visit" highlighting, quick search and Real-Debrid links, and ad cleanup. Works on desktop and mobile (Violentmonkey, Tampermonkey, Greasemonkey).
// @author       LinuxKernel44
// @license      MIT
// @homepageURL  https://github.com/LinuxKernel44/iknow-userscript
// @supportURL   https://github.com/LinuxKernel44/iknow-userscript/issues
// @updateURL    https://raw.githubusercontent.com/LinuxKernel44/iknow-userscript/main/iknowwhatyoudownload.user.js
// @downloadURL  https://raw.githubusercontent.com/LinuxKernel44/iknow-userscript/main/iknowwhatyoudownload.user.js
// @icon         https://iknowwhatyoudownload.com/assets/img/utorrent2.png
// @match        https://iknowwhatyoudownload.com/*
// @match        https://*.iknowwhatyoudownload.com/*
// @run-at       document-end
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_addStyle
// @grant        GM_setClipboard
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      api.real-debrid.com
// ==/UserScript==

(function () {
  'use strict';

  /* ======================================================================
   * Constants and settings
   * ==================================================================== */
  const VERSION = '1.0.0';
  const LOG = '[iKnow+]';
  const SESSION_GAP_MS = 30 * 60 * 1000;

  const DEFAULTS = {
    hideAds: true,
    historyEnabled: true,
    showRowTools: true,
    btnMagnet: true,
    btnRD: true,
    btnIMDb: true,
    btnTMDB: true,
    btnGoogle: true,
    exportVisibleOnly: false,
    rdToken: '',
    debug: false,
  };

  const store = {
    get(key, fallback) {
      try { return GM_getValue(key, fallback); } catch (e) { return fallback; }
    },
    set(key, value) { try { GM_setValue(key, value); } catch (e) { console.error(LOG, 'storage write failed', e); } },
    del(key) { try { GM_deleteValue(key); } catch (e) { /* ignore */ } },
    keys() { try { return GM_listValues(); } catch (e) { return []; } },
  };

  const settings = Object.assign({}, DEFAULTS, store.get('settings', {}));
  function saveSettings() { store.set('settings', settings); }
  function dbg(...args) { if (settings.debug) console.log(LOG, ...args); }

  /* ======================================================================
   * Small helpers
   * ==================================================================== */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function h(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === false || v == null) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return node;
  }

  const collator = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });
  const dateFmt = new Intl.DateTimeFormat('en-US', {
    month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  });
  const fmtDateTime = (ms) => dateFmt.format(new Date(ms));
  const fmtInt = (n) => Number(n).toLocaleString('en-US');

  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  /** "Dec 19, 2026, 8:41:02 PM" (UTC) -> epoch ms, or NaN. */
  function parseSiteDate(str) {
    const m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))? ?(AM|PM)$/i.exec(String(str).trim());
    if (!m) return NaN;
    const mon = MONTHS[m[1].toLowerCase()];
    if (mon === undefined) return NaN;
    let hr = parseInt(m[4], 10) % 12;
    if (/pm/i.test(m[7])) hr += 12;
    return Date.UTC(+m[3], mon, +m[2], hr, +m[5], m[6] ? +m[6] : 0);
  }
  const toIso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : '');

  const UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
  /** "19.42GB" -> bytes (binary multiples, as torrent clients display them), or NaN. */
  function parseSize(str) {
    const m = /^([\d.,]+)\s*(B|KB|MB|GB|TB)$/i.exec(String(str).trim());
    if (!m) return NaN;
    return Math.round(parseFloat(m[1].replace(/,/g, '')) * UNITS[m[2].toUpperCase()]);
  }
  function fmtBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    const names = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < names.length - 1) { n /= 1024; i++; }
    return `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${names[i]}`;
  }

  function slugify(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'export';
  }
  const todayStamp = () => new Date().toISOString().slice(0, 10);

  /* ======================================================================
   * Page detection
   * ==================================================================== */
  function pageType() {
    const p = location.pathname;
    if (/\/peer\/?$/.test(p)) return 'peer';
    if (/\/stat\/(?:[A-Za-z]{2}\/)?daily/.test(p)) return 'daily';
    if (/\/stat\/(?:[A-Za-z]{2}\/)?annual/.test(p)) return 'annual';
    if (/\/torrent\//.test(p)) return 'torrent';
    if (/\/link\/?$/.test(p)) return 'link';
    return 'other';
  }

  /* ======================================================================
   * Title cleanup and external search links
   * ==================================================================== */
  const JUNK = new RegExp(
    '\\b(?:2160p|1080[pi]|720p|576p|480p|4k|uhd|web ?dl|web ?rip|webrip|bluray|blu ray|brrip|bdrip|hdrip|hdtv|dvdrip|dvd|' +
    'x ?26[45]|h ?26[45]|hevc|avc|aac|ac3|eac3|dts|ddp? ?\\d|atmos|flac|mp3|mp4|mkv|xxx|repack|proper|multi|dual|remux|' +
    '10 ?bit|hdr10?|hdr|imageset|split scenes|complete|s\\d{1,2} ?e\\d{1,2}|s\\d{2}|season \\d+)\\b', 'i');

  /** Turns a release name into a searchable title (best effort). */
  function cleanTitle(raw) {
    const original = String(raw || '').replace(/\s+/g, ' ').trim();
    let t = original.replace(/\.(mp4|mkv|avi|flac|mp3|epub|zip|iso|exe|rar|7z|pdf)$/i, '');
    const ym = /(?:^|[\s.(\[_-])((?:19|20)\d{2})(?=$|[\s.)\]_-])/.exec(t);
    const year = ym ? ym[1] : '';
    t = t.replace(/[\[(【（][^\])】）]*[\])】）]/g, ' ').replace(/[._]+/g, ' ');
    const cuts = [];
    const jm = JUNK.exec(t);
    if (jm && jm.index > 0) cuts.push(jm.index);
    const yIdx = year ? t.search(new RegExp('\\b' + year + '\\b')) : -1;
    if (yIdx > 0) cuts.push(yIdx);
    if (cuts.length) t = t.slice(0, Math.min(...cuts));
    t = t.replace(/[-–—:\s]+$/g, '').replace(/\s+/g, ' ').trim();
    if (t.length < 2) t = original;
    return { title: t, year, query: (t + (year && !t.includes(year) ? ' ' + year : '')).trim() };
  }

  const searchUrls = {
    IMDb: (q) => 'https://www.imdb.com/find/?s=tt&q=' + encodeURIComponent(q),
    TMDB: (q) => 'https://www.themoviedb.org/search?query=' + encodeURIComponent(q),
    Google: (q) => 'https://www.google.com/search?q=' + encodeURIComponent(q),
  };

  /* ======================================================================
   * Clipboard, download, export formats
   * ==================================================================== */
  async function copyText(text) {
    try { GM_setClipboard(text, 'text'); return true; } catch (e) { /* fall through */ }
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; }
  }

  function download(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
    const a = h('a', { href: url, download: name, style: 'display:none' });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
  }

  function csvCell(v) {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralize spreadsheet formula injection from torrent names
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(ds, rows) {
    const lines = [ds.columns.map((c) => csvCell(c.label)).join(',')];
    rows.forEach((r) => lines.push(ds.columns.map((c) => csvCell(r[c.key])).join(',')));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
  function toTsv(ds, rows) {
    const clean = (v) => String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ');
    return [ds.columns.map((c) => clean(c.label)).join('\t')]
      .concat(rows.map((r) => ds.columns.map((c) => clean(r[c.key])).join('\t'))).join('\n');
  }
  function toMarkdown(ds, rows) {
    const clean = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
    return ['| ' + ds.columns.map((c) => clean(c.label)).join(' | ') + ' |',
      '| ' + ds.columns.map(() => '---').join(' | ') + ' |']
      .concat(rows.map((r) => '| ' + ds.columns.map((c) => clean(r[c.key])).join(' | ') + ' |')).join('\n');
  }
  function toJson(ds, rows) {
    return JSON.stringify({
      source: location.href,
      page_type: pageType(),
      exported_at: new Date().toISOString(),
      meta: ds.meta || {},
      count: rows.length,
      rows: rows.map((r) => { const o = {}; ds.columns.forEach((c) => { o[c.key] = r[c.key]; }); return o; }),
    }, null, 2);
  }

  /* ======================================================================
   * Global styles injected into the page
   * ==================================================================== */
  const PAGE_CSS = `
    .ikx-hide{display:none!important}
    .ikx-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%}
    .ikx-scroll .date-column{white-space:nowrap}
    .ikx-toolbar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;margin:10px 0;padding:8px 10px;background:#f5f5f5;border:1px solid #ddd;border-radius:4px;font-size:13px}
    .ikx-toolbar input[type=search],.ikx-toolbar select{min-height:34px;padding:4px 8px;border:1px solid #ccc;border-radius:4px;background:#fff;font-size:14px;max-width:100%}
    .ikx-toolbar input[type=search]{flex:1 1 200px;min-width:140px}
    .ikx-toolbar label{margin:0;font-weight:normal;display:inline-flex;gap:4px;align-items:center;cursor:pointer}
    .ikx-count{margin-left:auto;color:#555}
    th.ikx-sortable{cursor:pointer;user-select:none;white-space:nowrap}
    th.ikx-sortable:focus{outline:2px solid #337ab7;outline-offset:-2px}
    th.ikx-sortable[data-ikx-sort="asc"]::after{content:" \\25B2";font-size:9px}
    th.ikx-sortable[data-ikx-sort="desc"]::after{content:" \\25BC";font-size:9px}
    tr.ikx-new>td{background:#fff8dc!important}
    .ikx-badge{display:inline-block;margin-right:6px;padding:1px 5px;border-radius:3px;background:#f0ad4e;color:#fff;font-size:10px;font-weight:700;vertical-align:middle}
    .ikx-tools{display:inline-flex;flex-wrap:wrap;gap:4px;margin-left:8px;vertical-align:middle}
    .ikx-block-tools{display:flex;margin:6px 0}
    .ikx-btn{display:inline-block;padding:1px 7px;border:1px solid #bbb;border-radius:3px;background:#fff;color:#333!important;font-size:11px;line-height:18px;text-decoration:none!important;cursor:pointer;white-space:nowrap}
    .ikx-btn:hover{background:#eee}
    .ikx-btn[aria-busy="true"]{opacity:.5;pointer-events:none}
    @media (pointer:coarse){.ikx-btn{min-height:32px;line-height:28px;padding:1px 10px;font-size:12px}}
    .ikx-noads .ikx-ad-empty,.ikx-noads .adsbygoogle,.ikx-noads ins.adsbygoogle,.ikx-noads [id^="google_ads"],
    .ikx-noads iframe[src*="doubleclick"],.ikx-noads iframe[src*="googlesyndication"],.ikx-noads iframe[src*="adservice"],
    .ikx-noads iframe[id^="twitter-widget"],.ikx-noads iframe[title^="Twitter"],.ikx-noads .twitter-follow-button,
    .ikx-noads #onetrust-consent-sdk,.ikx-noads [id*="cookie-banner"],.ikx-noads [class*="cookie-banner"]{display:none!important}
  `;
  function addPageStyle(css) {
    try { GM_addStyle(css); } catch (e) { document.head.appendChild(h('style', { text: css })); }
  }

  /* ======================================================================
   * Floating panel + toasts (Shadow DOM so the site's Bootstrap can't leak in)
   * ==================================================================== */
  const PANEL_CSS = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
    .fab{position:fixed;right:14px;bottom:14px;z-index:2147483646;width:52px;height:52px;border-radius:50%;border:0;background:#2b6cb0;color:#fff;font-weight:700;font-size:15px;box-shadow:0 3px 10px rgba(0,0,0,.35);cursor:pointer}
    .panel{position:fixed;right:14px;bottom:76px;z-index:2147483647;width:min(400px,calc(100vw - 20px));max-height:min(78vh,720px);display:flex;flex-direction:column;background:#fff;color:#222;border:1px solid #bbb;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.35);font-size:14px}
    .panel[hidden]{display:none}
    header{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #ddd}
    header strong{font-size:16px}
    header .ver{color:#777;font-size:12px;flex:1}
    .x{border:0;background:none;font-size:20px;cursor:pointer;color:#444;min-width:36px;min-height:36px}
    .body{overflow:auto;padding:6px 12px 12px}
    details{border-bottom:1px solid #eee;padding:6px 0}
    summary{cursor:pointer;font-weight:600;padding:6px 0}
    .row{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
    button.b{min-height:36px;padding:4px 12px;border:1px solid #2b6cb0;border-radius:6px;background:#fff;color:#2b6cb0;font-size:13px;cursor:pointer}
    button.b:hover{background:#ebf4ff}
    button.b.danger{border-color:#c53030;color:#c53030}
    button.b:disabled{opacity:.45;cursor:default}
    label.opt{display:flex;gap:8px;align-items:center;margin:6px 0;min-height:28px}
    input[type=password],input[type=text]{width:100%;min-height:36px;padding:4px 8px;border:1px solid #bbb;border-radius:6px}
    .hint{color:#666;font-size:12px;margin:4px 0}
    ul.hist{list-style:none;margin:0;padding:0}
    ul.hist li{padding:6px 0;border-bottom:1px solid #f0f0f0}
    ul.hist .ip{font-weight:600;word-break:break-all}
    ul.hist .meta{color:#666;font-size:12px}
    .toast{position:fixed;left:50%;bottom:80px;transform:translateX(-50%);z-index:2147483647;max-width:min(92vw,460px);padding:10px 14px;background:#222;color:#fff;border-radius:8px;font-size:14px;box-shadow:0 4px 14px rgba(0,0,0,.4)}
    .toast[hidden]{display:none}
  `;

  const SETTING_OPTIONS = [
    ['hideAds', 'Hide ads, popups and empty ad slots'],
    ['historyEnabled', 'Keep a local lookup history (this browser only)'],
    ['showRowTools', 'Show action buttons next to each torrent'],
    ['btnMagnet', 'Button: copy magnet'],
    ['btnRD', 'Button: Real-Debrid'],
    ['btnIMDb', 'Button: search IMDb'],
    ['btnTMDB', 'Button: search TMDB'],
    ['btnGoogle', 'Button: search Google'],
    ['exportVisibleOnly', 'Export only rows that match the current filters'],
    ['debug', 'Debug logging in the browser console'],
  ];

  const UI = (() => {
    let host = null, root = null, panel = null, toastEl = null, toastTimer = 0, dataset = null;

    function ensure() {
      if (host) return;
      host = h('div', { id: 'ikx-host' });
      root = host.attachShadow({ mode: 'open' });
      root.append(h('style', { text: PANEL_CSS }));
      root.append(h('button', { class: 'fab', title: 'iKnow+ tools', 'aria-label': 'Open iKnow+ panel', text: 'iK+', onclick: () => toggle() }));
      toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite', hidden: true });
      root.append(toastEl);
      panel = buildPanel();
      root.append(panel);
      document.documentElement.appendChild(host);
    }

    function toast(msg, ms) {
      ensure();
      toastEl.textContent = msg;
      toastEl.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms || 3500);
    }

    function toggle(force) {
      ensure();
      const show = force === undefined ? panel.hidden : force;
      if (show) renderHistory();
      panel.hidden = !show;
    }

    function setDataset(ds) { dataset = ds; if (panel) refreshExportState(); }

    /* ---- export ---- */
    function currentRows() {
      if (!dataset) return [];
      return settings.exportVisibleOnly ? dataset.rows.filter((r) => !r._tr || !r._tr.classList.contains('ikx-hide')) : dataset.rows;
    }
    function baseName() { return `iknow_${slugify(dataset.name || pageType())}_${todayStamp()}`; }
    function doExport(kind) {
      if (!dataset) return toast('Nothing to export on this page.');
      const rows = currentRows();
      if (!rows.length) return toast('No rows to export (check your filters).');
      if (kind === 'csv') { download(baseName() + '.csv', toCsv(dataset, rows), 'text/csv'); toast(`Exported ${fmtInt(rows.length)} rows (CSV).`); }
      else if (kind === 'json') { download(baseName() + '.json', toJson(dataset, rows), 'application/json'); toast(`Exported ${fmtInt(rows.length)} rows (JSON).`); }
      else if (kind === 'md') copyText(toMarkdown(dataset, rows)).then((ok) => toast(ok ? `Copied ${fmtInt(rows.length)} rows as Markdown.` : 'Clipboard access failed.'));
      else if (kind === 'tsv') copyText(toTsv(dataset, rows)).then((ok) => toast(ok ? `Copied ${fmtInt(rows.length)} rows as TSV.` : 'Clipboard access failed.'));
    }
    function refreshExportState() {
      $$('[data-export]', root).forEach((b) => { b.disabled = !dataset; });
      const info = $('#exportInfo', root);
      if (info) info.textContent = dataset ? `${fmtInt(dataset.rows.length)} rows detected on this page.` : 'No exportable data detected on this page.';
    }

    /* ---- history ---- */
    function renderHistory() {
      const list = $('#histList', root);
      if (!list) return;
      list.textContent = '';
      const idx = Hist.index();
      const entries = Object.values(idx).sort((a, b) => b.lastVisit - a.lastVisit);
      $('#histCount', root).textContent = `Lookup history (${fmtInt(entries.length)})`;
      if (!entries.length) { list.append(h('li', { class: 'hint', text: 'No lookups recorded yet.' })); return; }
      entries.forEach((e) => {
        list.append(h('li', null,
          h('div', { class: 'ip', text: e.ip }),
          h('div', { class: 'meta', text: `${(e.geo || []).join(' · ')}${e.geo && e.geo.length ? ' — ' : ''}${fmtInt(e.count)} torrents, ${fmtInt(e.visits)} visit(s), last ${fmtDateTime(e.lastVisit)}` }),
          h('div', { class: 'row' },
            h('button', { class: 'b', text: 'Open', onclick: () => { location.href = `${location.origin}/en/peer/?ip=${encodeURIComponent(e.ip)}`; } }),
            h('button', { class: 'b', text: 'Export JSON', onclick: () => { download(`iknow_history_${slugify(e.ip)}_${todayStamp()}.json`, JSON.stringify({ meta: e, torrents: Hist.rows(e.ip) }, null, 2), 'application/json'); } }),
            h('button', { class: 'b danger', text: 'Delete', onclick: () => { Hist.remove(e.ip); renderHistory(); toast(`Deleted history for ${e.ip}.`); } }))));
      });
    }

    /* ---- panel ---- */
    function buildPanel() {
      const p = h('section', { class: 'panel', role: 'dialog', 'aria-label': 'iKnow+ panel', hidden: true });
      p.append(h('header', null, h('strong', { text: 'iKnow+' }), h('span', { class: 'ver', text: 'v' + VERSION }),
        h('button', { class: 'x', 'aria-label': 'Close panel', text: '\u2715', onclick: () => toggle(false) })));
      const body = h('div', { class: 'body' });
      p.append(body);

      body.append(h('details', { open: true }, h('summary', { text: 'Export this page' }),
        h('div', { class: 'row' },
          h('button', { class: 'b', 'data-export': 'csv', text: 'CSV', onclick: () => doExport('csv') }),
          h('button', { class: 'b', 'data-export': 'json', text: 'JSON', onclick: () => doExport('json') }),
          h('button', { class: 'b', 'data-export': 'md', text: 'Copy Markdown', onclick: () => doExport('md') }),
          h('button', { class: 'b', 'data-export': 'tsv', text: 'Copy TSV', onclick: () => doExport('tsv') })),
        h('div', { class: 'hint', id: 'exportInfo' }),
        h('div', { class: 'hint', text: 'Dates are the site\u2019s UTC values (MM/DD/YYYY, 12-hour); CSV/JSON also include ISO 8601 columns.' })));

      const hist = h('details', null, h('summary', { id: 'histCount', text: 'Lookup history' }),
        h('div', { class: 'row' },
          h('button', { class: 'b', text: 'Export all (JSON)', onclick: () => { download(`iknow_history_all_${todayStamp()}.json`, JSON.stringify(Hist.dump(), null, 2), 'application/json'); } }),
          h('button', { class: 'b danger', text: 'Clear all', onclick: () => { if (confirm('Delete the entire local lookup history? This cannot be undone.')) { Hist.clear(); renderHistory(); toast('History cleared.'); } } })),
        h('ul', { class: 'hist', id: 'histList' }),
        h('div', { class: 'hint', text: 'History is stored only in your userscript manager\u2019s local storage and has no size limit.' }));
      body.append(hist);

      const sets = h('details', null, h('summary', { text: 'Settings' }));
      SETTING_OPTIONS.forEach(([key, label]) => {
        const cb = h('input', { type: 'checkbox' });
        cb.checked = !!settings[key];
        cb.addEventListener('change', () => {
          settings[key] = cb.checked; saveSettings();
          if (key === 'hideAds') applyAdHiding();
          if (key === 'historyEnabled' && !cb.checked) toast('History paused. Existing entries are kept.');
          if (/^btn|showRowTools/.test(key)) toast('Reload the page to apply button changes.');
        });
        sets.append(h('label', { class: 'opt' }, cb, label));
      });
      const tok = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Real-Debrid API token (optional)', 'aria-label': 'Real-Debrid API token' });
      tok.value = settings.rdToken || '';
      sets.append(h('div', { class: 'hint', text: 'Real-Debrid: without a token the button copies the magnet and opens real-debrid.com/torrents. With a token it adds the magnet directly through the official API.' }),
        tok,
        h('div', { class: 'row' },
          h('button', { class: 'b', text: 'Save token', onclick: () => { settings.rdToken = tok.value.trim(); saveSettings(); toast(settings.rdToken ? 'Token saved locally.' : 'Token cleared.'); } }),
          h('button', { class: 'b danger', text: 'Clear token', onclick: () => { tok.value = ''; settings.rdToken = ''; saveSettings(); toast('Token cleared.'); } })),
        h('div', { class: 'hint', text: 'The token stays in local storage and is only ever sent to api.real-debrid.com.' }));
      body.append(sets);

      body.append(h('details', null, h('summary', { text: 'About' }),
        h('div', { class: 'hint', text: 'iKnow+ is an unofficial add-on. Data on the site comes from public BitTorrent DHT observations and can contain false positives, especially for dynamic IPs and entries seen only once.' })));
      queueMicrotask(refreshExportState);
      return p;
    }

    return { ensure, toast, toggle, setDataset, doExport };
  })();

  /* ======================================================================
   * Local lookup history
   * ==================================================================== */
  const Hist = {
    index() { return store.get('hist_index', {}); },
    rows(ip) { return store.get('hist_rows_' + ip, {}); },
    /** Records a snapshot and returns the set of torrent keys that are new since the previous visit session. */
    record(ip, geo, items) {
      const now = Date.now();
      const idx = this.index();
      const prev = idx[ip];
      const old = this.rows(ip);
      const keyOf = (it) => it.id || it.title;

      const newSession = !prev || now - prev.lastVisit > SESSION_GAP_MS;
      let base = store.get('hist_base_' + ip, null);
      if (newSession || !base) {
        base = prev ? Object.keys(old) : items.map(keyOf);
        store.set('hist_base_' + ip, base);
      }
      const baseSet = new Set(base);
      const newKeys = new Set();
      items.forEach((it) => {
        const k = keyOf(it);
        if (prev && !baseSet.has(k)) newKeys.add(k);
        old[k] = { title: it.title, category: it.category, size: it.size, first_seen: it.first, last_seen: it.last, path: it.path };
      });
      idx[ip] = {
        ip, geo,
        visits: (prev ? prev.visits : 0) + (newSession ? 1 : 0),
        firstVisit: prev ? prev.firstVisit : now,
        lastVisit: now,
        count: Object.keys(old).length,
      };
      store.set('hist_rows_' + ip, old);
      store.set('hist_index', idx);
      return { isFirst: !prev, newKeys };
    },
    remove(ip) {
      const idx = this.index();
      delete idx[ip];
      store.set('hist_index', idx);
      store.del('hist_rows_' + ip);
      store.del('hist_base_' + ip);
    },
    clear() { store.keys().filter((k) => k.startsWith('hist_')).forEach((k) => store.del(k)); },
    dump() {
      const idx = this.index();
      return { exported_at: new Date().toISOString(), lookups: Object.values(idx).map((e) => ({ meta: e, torrents: this.rows(e.ip) })) };
    },
  };

  /* ======================================================================
   * Magnet resolution and Real-Debrid
   * ==================================================================== */
  const magnetCache = new Map();

  function extractMagnet(doc, fallbackTitle) {
    let a = doc.querySelector('a[href^="magnet:"]');
    if (a) return a.getAttribute('href');
    a = doc.querySelector('[data-clipboard-text^="magnet:"]');
    if (a) return a.getAttribute('data-clipboard-text');
    const field = doc.querySelector('input[value^="magnet:"], textarea');
    if (field && /^magnet:/i.test((field.value || field.textContent || '').trim())) return (field.value || field.textContent).trim();
    const text = doc.body ? doc.body.textContent : '';
    const m = /(?:info\s*-?\s*hash|btih)\D{0,40}?\b([0-9a-f]{40})\b/i.exec(text);
    if (m) return `magnet:?xt=urn:btih:${m[1].toLowerCase()}&dn=${encodeURIComponent(fallbackTitle || '')}`;
    return null;
  }

  async function resolveMagnet(pageUrl, title) {
    if (magnetCache.has(pageUrl)) return magnetCache.get(pageUrl);
    const res = await fetch(pageUrl, { credentials: 'same-origin' });
    if (res.status === 403 || res.status === 503 || res.headers.get('cf-mitigated')) {
      throw new Error('Cloudflare blocked the background request. Open the torrent page once, then retry.');
    }
    if (!res.ok) throw new Error('Torrent page returned HTTP ' + res.status);
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const magnet = extractMagnet(doc, title);
    if (!magnet) throw new Error('No magnet link or infohash found on the torrent page.');
    magnetCache.set(pageUrl, magnet);
    return magnet;
  }

  function rdRequest(method, path, form, token) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method, url: 'https://api.real-debrid.com/rest/1.0' + path, timeout: 20000,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/x-www-form-urlencoded' },
        data: form ? new URLSearchParams(form).toString() : undefined,
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) { let j = null; try { j = JSON.parse(r.responseText); } catch (e) { /* empty body */ } resolve(j); }
          else reject(Object.assign(new Error('Real-Debrid HTTP ' + r.status), { status: r.status }));
        },
        onerror: () => reject(new Error('Network error talking to Real-Debrid.')),
        ontimeout: () => reject(new Error('Real-Debrid request timed out.')),
      });
    });
  }

  async function sendToRealDebrid(magnet) {
    const token = (settings.rdToken || '').trim();
    await copyText(magnet);
    if (!token) {
      UI.toast('Magnet copied. Paste it into Real-Debrid.');
      try { GM_openInTab('https://real-debrid.com/torrents', { active: true }); } catch (e) { window.open('https://real-debrid.com/torrents', '_blank', 'noopener'); }
      return;
    }
    try {
      const added = await rdRequest('POST', '/torrents/addMagnet', { magnet }, token);
      const id = added && added.id;
      if (!id) throw new Error('Real-Debrid did not return a torrent id.');
      for (let i = 0; i < 12; i++) {
        const info = await rdRequest('GET', '/torrents/info/' + id, null, token);
        if (info && info.status === 'waiting_files_selection') {
          await rdRequest('POST', '/torrents/selectFiles/' + id, { files: 'all' }, token);
          UI.toast('Added to Real-Debrid (all files selected).');
          return;
        }
        if (info && /^(error|virus|dead|magnet_error)$/.test(info.status)) throw new Error('Real-Debrid status: ' + info.status);
        await new Promise((r) => setTimeout(r, 1000));
      }
      UI.toast('Added to Real-Debrid. Select the files on real-debrid.com/torrents.', 5000);
    } catch (e) {
      if (e.status === 401 || e.status === 403) UI.toast('Real-Debrid rejected the token. Check it in iKnow+ settings.', 5000);
      else UI.toast(e.message || 'Real-Debrid request failed.', 5000);
    }
  }

  /* ======================================================================
   * Per-item action buttons
   * ==================================================================== */
  function toolButtons({ title, pageUrl, searchOnly }) {
    const wrap = h('span', { class: 'ikx-tools' });
    const { query } = cleanTitle(title);

    const action = (label, hint, fn) => h('a', {
      class: 'ikx-btn', role: 'button', tabindex: '0', title: hint, text: label,
      onclick: async (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        const btn = ev.currentTarget;
        if (btn.getAttribute('aria-busy') === 'true') return;
        btn.setAttribute('aria-busy', 'true');
        try { await fn(); } catch (e) { UI.toast(e.message || 'Something went wrong.', 5000); }
        finally { btn.removeAttribute('aria-busy'); }
      },
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') ev.currentTarget.click(); },
    });
    const link = (label, url) => h('a', { class: 'ikx-btn', href: url, target: '_blank', rel: 'noopener noreferrer nofollow', title: 'Search "' + query + '" on ' + label, text: label });

    if (!searchOnly && pageUrl) {
      if (settings.btnMagnet) wrap.append(action('Magnet', 'Copy the magnet link', async () => {
        const m = await resolveMagnet(pageUrl, title);
        UI.toast((await copyText(m)) ? 'Magnet copied.' : 'Clipboard access failed.');
      }));
      if (settings.btnRD) wrap.append(action('RD', 'Send to Real-Debrid', async () => sendToRealDebrid(await resolveMagnet(pageUrl, title))));
    }
    if (settings.btnIMDb) wrap.append(link('IMDb', searchUrls.IMDb(query)));
    if (settings.btnTMDB) wrap.append(link('TMDB', searchUrls.TMDB(query)));
    if (settings.btnGoogle) wrap.append(link('Google', searchUrls.Google(query)));
    return wrap;
  }

  /* ======================================================================
   * Table enhancer: sorting, filtering, toolbar
   * ==================================================================== */
  function detectType(rows, col) {
    const samples = rows.map((r) => (r.cells[col] ? r.cells[col].textContent.trim() : '')).filter(Boolean).slice(0, 8);
    if (!samples.length) return 'text';
    if (samples.every((s) => Number.isFinite(parseSiteDate(s)))) return 'date';
    if (samples.every((s) => Number.isFinite(parseSize(s)))) return 'size';
    if (samples.every((s) => /^-?[\d,.]+$/.test(s))) return 'num';
    return 'text';
  }
  function cellKey(tr, col, type) {
    const s = tr.cells[col] ? tr.cells[col].textContent.trim() : '';
    if (type === 'date') return parseSiteDate(s);
    if (type === 'size') return parseSize(s);
    if (type === 'num') return parseFloat(s.replace(/,/g, ''));
    return s;
  }

  function enhanceTable(table, opts) {
    opts = opts || {};
    const tbody = table.tBodies[0];
    if (!tbody) return null;
    const rows = Array.from(tbody.rows);
    const original = rows.slice();
    const heads = table.tHead && table.tHead.rows[0] ? Array.from(table.tHead.rows[0].cells) : [];
    const types = heads.map((_, i) => detectType(rows, i));
    const state = { col: -1, dir: 0 };
    const filter = { q: '', cat: '', hideSingle: false, onlyNew: false };

    const wrap = h('div', { class: 'ikx-scroll' });
    table.parentNode.insertBefore(wrap, table);
    wrap.appendChild(table);

    function applySort() {
      heads.forEach((th, i) => {
        if (i === state.col) th.setAttribute('data-ikx-sort', state.dir === 1 ? 'asc' : 'desc'); else th.removeAttribute('data-ikx-sort');
      });
      let ordered = original.slice();
      if (state.col >= 0) {
        const type = types[state.col];
        const dir = state.dir;
        ordered = original.map((tr) => ({ tr, k: cellKey(tr, state.col, type) })).sort((a, b) => {
          const an = typeof a.k === 'number', bn = typeof b.k === 'number';
          if (an && bn) {
            const aNaN = Number.isNaN(a.k), bNaN = Number.isNaN(b.k);
            if (aNaN || bNaN) return aNaN === bNaN ? 0 : aNaN ? 1 : -1;
            return (a.k - b.k) * dir;
          }
          return collator.compare(String(a.k), String(b.k)) * dir;
        }).map((x) => x.tr);
      }
      ordered.forEach((tr) => tbody.appendChild(tr));
    }
    function cycle(i) {
      if (state.col !== i) { state.col = i; state.dir = 1; }
      else if (state.dir === 1) state.dir = -1;
      else { state.col = -1; state.dir = 0; }
      applySort();
    }
    heads.forEach((th, i) => {
      th.classList.add('ikx-sortable');
      th.setAttribute('tabindex', '0');
      th.setAttribute('role', 'button');
      th.addEventListener('click', () => cycle(i));
      th.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); cycle(i); } });
    });

    const api = {
      table, rows, filter, sizeCol: types.indexOf('size'),
      onUpdate: null,
      refresh() {
        const q = filter.q.trim().toLowerCase();
        let shown = 0, bytes = 0;
        rows.forEach((tr) => {
          let ok = true;
          if (q && !tr.textContent.toLowerCase().includes(q)) ok = false;
          if (ok && filter.cat !== '' && opts.categoryCol != null) {
            const c = tr.cells[opts.categoryCol] ? tr.cells[opts.categoryCol].textContent.trim() : '';
            if (filter.cat === '__none__' ? c !== '' : c !== filter.cat) ok = false;
          }
          if (ok && filter.hideSingle && tr.hasAttribute('title')) ok = false;
          if (ok && filter.onlyNew && !tr.classList.contains('ikx-new')) ok = false;
          tr.classList.toggle('ikx-hide', !ok);
          if (ok) { shown++; if (api.sizeCol >= 0) { const b = parseSize(tr.cells[api.sizeCol].textContent); if (Number.isFinite(b)) bytes += b; } }
        });
        if (api.onUpdate) api.onUpdate({ shown, total: rows.length, bytes });
      },
    };
    return api;
  }

  function buildTableToolbar(enh, opts) {
    opts = opts || {};
    const q = h('input', { type: 'search', placeholder: 'Filter titles, categories, dates\u2026', 'aria-label': 'Filter rows' });
    const count = h('span', { class: 'ikx-count', 'aria-live': 'polite' });
    const bar = h('div', { class: 'ikx-toolbar' }, q);

    if (opts.categoryCol != null) {
      const cats = Array.from(new Set(enh.rows.map((tr) => (tr.cells[opts.categoryCol] ? tr.cells[opts.categoryCol].textContent.trim() : '')))).sort(collator.compare);
      const sel = h('select', { 'aria-label': 'Filter by category' }, h('option', { value: '', text: 'All categories' }));
      cats.forEach((c) => sel.append(h('option', { value: c === '' ? '__none__' : c, text: c === '' ? '(uncategorized)' : c })));
      sel.addEventListener('change', () => { enh.filter.cat = sel.value; enh.refresh(); });
      bar.append(sel);
    }
    if (opts.singles) {
      const cb = h('input', { type: 'checkbox' });
      cb.addEventListener('change', () => { enh.filter.hideSingle = cb.checked; enh.refresh(); });
      bar.append(h('label', { title: 'Hide rows the site flags as "Observed only once" (possible false positives)' }, cb, 'Hide single sightings'));
    }
    if (opts.newCount > 0) {
      const cb = h('input', { type: 'checkbox' });
      cb.addEventListener('change', () => { enh.filter.onlyNew = cb.checked; enh.refresh(); });
      bar.append(h('label', null, cb, `Only new (${fmtInt(opts.newCount)})`));
    }
    bar.append(count);
    q.addEventListener('input', () => { enh.filter.q = q.value; enh.refresh(); });
    enh.onUpdate = ({ shown, total, bytes }) => {
      count.textContent = `Showing ${fmtInt(shown)} of ${fmtInt(total)}` + (enh.sizeCol >= 0 ? ` \u00B7 ${fmtBytes(bytes)}` : '');
    };
    enh.refresh();
    return bar;
  }

  /* ======================================================================
   * Page handlers
   * ==================================================================== */
  const idFromHref = (href) => { const m = /\/torrent\/([0-9a-f]{32,})\b/i.exec(href || ''); return m ? m[1].toLowerCase() : ''; };
  const absUrl = (href) => { try { return new URL(href, location.origin).href; } catch (e) { return ''; } };
  const torrentPageUrl = (href) => { const u = absUrl(href); return u ? u.split('?')[0] : ''; };

  function currentIp() {
    const marker = $('#peer-client[data-ip]');
    if (marker && marker.dataset.ip) return marker.dataset.ip;
    const param = new URLSearchParams(location.search).get('ip');
    if (param) return param.trim();
    const inp = $('input[name="ip"]');
    return inp && inp.value ? inp.value.trim() : '';
  }

  function handlePeer() {
    const table = $('.panel-body table.table') || $('table.table-striped') || $('table');
    if (!table || !table.tBodies[0]) { dbg('peer table not found'); return; }
    const ip = currentIp();
    const geo = $$('.panel-body .label-primary').map((l) => l.textContent.trim()).filter(Boolean);

    const items = Array.from(table.tBodies[0].rows).map((tr) => {
      const c = tr.cells;
      const a = tr.querySelector('.name-column a') || (c[3] && c[3].querySelector('a'));
      const first = c[0] ? c[0].textContent.trim() : '';
      const last = c[1] ? c[1].textContent.trim() : '';
      const size = c[4] ? c[4].textContent.trim() : '';
      const href = a ? a.getAttribute('href') : '';
      const firstMs = parseSiteDate(first), lastMs = parseSiteDate(last), bytes = parseSize(size);
      return {
        tr, a, id: idFromHref(href), path: (href || '').split('?')[0],
        title: a ? a.textContent.replace(/\s+/g, ' ').trim() : (c[3] ? c[3].textContent.trim() : ''),
        category: c[2] ? c[2].textContent.trim() : '', first, last, size,
        row: {
          ip, first_seen_utc: first, last_seen_utc: last, first_seen_iso: toIso(firstMs), last_seen_iso: toIso(lastMs),
          category: c[2] ? c[2].textContent.trim() : '',
          title: a ? a.textContent.replace(/\s+/g, ' ').trim() : '',
          size, size_bytes: Number.isFinite(bytes) ? bytes : '',
          single_sighting: tr.hasAttribute('title') ? 'yes' : 'no',
          torrent_id: idFromHref(href), torrent_url: torrentPageUrl(href), _tr: tr,
        },
      };
    });
    dbg('peer rows', items.length, 'ip', ip);

    // History: highlight torrents that appeared since the previous visit session.
    let newKeys = new Set();
    if (settings.historyEnabled && ip && items.length) {
      newKeys = Hist.record(ip, geo, items).newKeys;
      items.forEach((it) => {
        if (newKeys.has(it.id || it.title)) {
          it.tr.classList.add('ikx-new');
          if (it.a) it.a.parentNode.insertBefore(h('span', { class: 'ikx-badge', title: 'Not seen in your previous visit', text: 'NEW' }), it.a);
        }
      });
    }

    if (settings.showRowTools) {
      items.forEach((it) => {
        if (!it.a) return;
        it.a.parentNode.append(toolButtons({ title: it.title, pageUrl: torrentPageUrl(it.a.getAttribute('href')) }));
      });
    }

    const enh = enhanceTable(table, { categoryCol: 2 });
    if (!enh) return;
    const bar = buildTableToolbar(enh, { categoryCol: 2, singles: true, newCount: newKeys.size });
    enh.table.parentNode.parentNode.insertBefore(bar, enh.table.parentNode);

    UI.setDataset({
      name: 'ip-' + ip,
      meta: { ip, labels: geo },
      columns: [
        ['ip', 'IP'], ['first_seen_utc', 'First seen (UTC)'], ['last_seen_utc', 'Last seen (UTC)'],
        ['first_seen_iso', 'First seen (ISO 8601)'], ['last_seen_iso', 'Last seen (ISO 8601)'], ['category', 'Category'],
        ['title', 'Title'], ['size', 'Size'], ['size_bytes', 'Size (bytes)'], ['single_sighting', 'Observed only once'],
        ['torrent_id', 'Torrent ID'], ['torrent_url', 'Torrent URL'],
      ].map(([key, label]) => ({ key, label })),
      rows: items.map((it) => it.row),
    });
  }

  function collectStats() {
    const rows = [];
    const trs = [];
    const tabLabels = {};
    $$('.nav-pills a[data-toggle="tab"]').forEach((a) => { tabLabels[(a.getAttribute('href') || '').replace('#', '')] = a.textContent.trim(); });

    const pageTitle = ($('h2, h3') || {}).textContent || document.title;
    const filterTargets = [];

    $$('#topTorrents .tab-pane').forEach((pane) => {
      const section = tabLabels[pane.id] || pane.id;
      $$('li', pane).forEach((li) => {
        const a = li.querySelector('a');
        if (!a) return;
        const title = a.textContent.replace(/\s+/g, ' ').trim();
        const href = a.getAttribute('href');
        const row = { section, title, torrent_id: idFromHref(href), torrent_url: torrentPageUrl(href), imdb_id: '', imdb_url: '', year: '', torrent_count: '' };
        rows.push(row);
        filterTargets.push({ el: li, text: title + ' ' + section, row });
        if (settings.showRowTools) a.parentNode.append(toolButtons({ title, pageUrl: torrentPageUrl(href) }));
      });
    });

    let section = '';
    $$('.container h3, .container figure').forEach((node) => {
      if (node.tagName === 'H3') { section = node.textContent.replace(/\s+/g, ' ').trim(); return; }
      const link = node.querySelector('a.movieTitle') || node.querySelector('figcaption a');
      if (!link) return;
      const title = link.textContent.replace(/\s+/g, ' ').trim();
      const imdbUrl = link.getAttribute('href') || '';
      const im = /(tt\d+)/.exec(imdbUrl);
      const yearEl = node.querySelector('figcaption span[style*="float"]');
      const cntEl = node.querySelector('.grey-text');
      const cm = cntEl ? /([\d,]+)/.exec(cntEl.textContent) : null;
      const row = {
        section, title, torrent_id: '', torrent_url: '', imdb_id: im ? im[1] : '', imdb_url: imdbUrl,
        year: yearEl ? yearEl.textContent.trim() : '', torrent_count: cm ? parseInt(cm[1].replace(/,/g, ''), 10) : '',
      };
      rows.push(row);
      const col = node.closest('[class*="col-"]') || node;
      filterTargets.push({ el: col, text: title + ' ' + section, row });
      const cap = node.querySelector('figcaption');
      if (cap && settings.showRowTools) cap.append(h('div', null, toolButtons({ title, searchOnly: true })));
    });
    return { rows, trs, filterTargets, pageTitle: pageTitle.replace(/\s+/g, ' ').trim() };
  }

  function handleStats() {
    const { rows, filterTargets, pageTitle } = collectStats();
    dbg('stats rows', rows.length);
    const container = $('.container');
    if (container && filterTargets.length) {
      const q = h('input', { type: 'search', placeholder: 'Filter titles on this page\u2026', 'aria-label': 'Filter titles' });
      const count = h('span', { class: 'ikx-count', 'aria-live': 'polite' });
      const bar = h('div', { class: 'ikx-toolbar' }, q, count);
      const update = () => {
        const needle = q.value.trim().toLowerCase();
        let shown = 0;
        filterTargets.forEach((t) => {
          const ok = !needle || t.text.toLowerCase().includes(needle);
          t.el.classList.toggle('ikx-hide', !ok);
          t.row._tr = ok ? null : t.el; // reused by "export only visible rows"
          if (ok) shown++;
        });
        count.textContent = `Showing ${fmtInt(shown)} of ${fmtInt(filterTargets.length)}`;
      };
      q.addEventListener('input', update);
      update();
      const firstRow = container.querySelector('.row');
      if (firstRow) firstRow.after(bar); else container.prepend(bar);
    }
    UI.setDataset({
      name: location.pathname.replace(/^\/(?:en|ru)\//, '') + (new URLSearchParams(location.search).get('statDate') || ''),
      meta: { title: pageTitle },
      columns: [['section', 'Section'], ['title', 'Title'], ['year', 'Year'], ['torrent_count', 'Torrents'], ['torrent_id', 'Torrent ID'],
        ['torrent_url', 'Torrent URL'], ['imdb_id', 'IMDb ID'], ['imdb_url', 'IMDb URL']].map(([key, label]) => ({ key, label })),
      rows,
    });
  }

  function handleTorrent() {
    // The torrent detail page was not available when this script was written, so everything here is generic and tolerant.
    const container = $('.container') || document.body;
    const heading = $('.container h1, .container h2, .container h3') || $('h1, h2, h3');
    const title = (heading ? heading.textContent : document.title).replace(/\s+/g, ' ').trim();
    const magnet = extractMagnet(document, title);
    dbg('torrent page', { title, magnet });

    if (settings.showRowTools && heading) {
      const tools = toolButtons({ title, pageUrl: '' });
      if (magnet) {
        tools.prepend(
          h('a', { class: 'ikx-btn', role: 'button', tabindex: '0', text: 'Magnet', title: 'Copy the magnet link', onclick: async (e) => { e.preventDefault(); UI.toast((await copyText(magnet)) ? 'Magnet copied.' : 'Clipboard access failed.'); } }),
          h('a', { class: 'ikx-btn', role: 'button', tabindex: '0', text: 'RD', title: 'Send to Real-Debrid', onclick: (e) => { e.preventDefault(); sendToRealDebrid(magnet); } }));
      }
      const block = h('div', { class: 'ikx-block-tools' }, tools);
      heading.after(block);
    }

    // Generic table enhancement (peer list with IPs/countries, if the page has one).
    const table = $$('table', container).sort((a, b) => b.rows.length - a.rows.length)[0];
    if (table && table.tBodies[0] && table.tBodies[0].rows.length) {
      const enh = enhanceTable(table, {});
      if (enh) {
        const bar = buildTableToolbar(enh, {});
        enh.table.parentNode.parentNode.insertBefore(bar, enh.table.parentNode);
        const heads = table.tHead && table.tHead.rows[0] ? Array.from(table.tHead.rows[0].cells).map((c) => c.textContent.trim()) : [];
        const colCount = Math.max(...enh.rows.map((r) => r.cells.length));
        const columns = Array.from({ length: colCount }, (_, i) => ({ key: 'c' + i, label: heads[i] || 'Column ' + (i + 1) }));
        UI.setDataset({
          name: 'torrent-' + (idFromHref(location.pathname) || slugify(title)).slice(0, 16),
          meta: { title, magnet: magnet || '' }, columns,
          rows: enh.rows.map((tr) => { const o = { _tr: tr }; columns.forEach((c, i) => { o[c.key] = tr.cells[i] ? tr.cells[i].textContent.replace(/\s+/g, ' ').trim() : ''; }); return o; }),
        });
        return;
      }
    }
    UI.setDataset({
      name: 'torrent-' + (idFromHref(location.pathname) || slugify(title)).slice(0, 16),
      meta: { title }, columns: [{ key: 'title', label: 'Title' }, { key: 'magnet', label: 'Magnet' }, { key: 'url', label: 'Page URL' }],
      rows: [{ title, magnet: magnet || '', url: location.href.split('?')[0] }],
    });
  }

  /* ======================================================================
   * Ad / popup cleanup
   * ==================================================================== */
  function applyAdHiding() {
    document.documentElement.classList.toggle('ikx-noads', !!settings.hideAds);
    if (!settings.hideAds) { $$('.ikx-ad-empty').forEach((n) => n.classList.remove('ikx-ad-empty')); return; }
    // The site leaves empty centered <p> ad slots (an "iknow-adaptive" placeholder comment) that waste vertical space.
    $$('p[style*="text-align"]').forEach((p) => {
      if (!p.textContent.trim() && !p.querySelector('img, iframe, ins, a, canvas, video, input, button')) p.classList.add('ikx-ad-empty');
    });
  }

  /* ======================================================================
   * Boot
   * ==================================================================== */
  function boot() {
    addPageStyle(PAGE_CSS);
    applyAdHiding();
    setTimeout(applyAdHiding, 1500);
    setTimeout(applyAdHiding, 5000);

    const type = pageType();
    dbg('page type', type, location.href);
    try {
      if (type === 'peer') handlePeer();
      else if (type === 'daily' || type === 'annual') handleStats();
      else if (type === 'torrent') handleTorrent();
    } catch (e) {
      console.error(LOG, 'page enhancement failed', e);
    }

    UI.ensure();
    try {
      GM_registerMenuCommand('Open iKnow+ panel', () => UI.toggle(true));
      GM_registerMenuCommand('Export page as CSV', () => UI.doExport('csv'));
      GM_registerMenuCommand('Export page as JSON', () => UI.doExport('json'));
    } catch (e) { /* menu commands unavailable */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
