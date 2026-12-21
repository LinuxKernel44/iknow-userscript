// jsdom smoke tests for the userscript. Usage: node test/run.cjs <path-to-jsdom-module-dir>
const fs = require('fs');
const path = require('path');
const { JSDOM } = require(path.join(process.argv[2], 'node_modules/jsdom'));
const SCRIPT = fs.readFileSync(path.join(__dirname, '../iknowwhatyoudownload.user.js'), 'utf8');
let failures = 0;
const ok = (c, m) => { if (!c) { failures++; console.log('  FAIL', m); } else console.log('  ok  ', m); };

function run(fixture, url, storage = {}) {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', fixture), 'utf8');
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const clip = [];
  const downloads = [];
  w.GM_getValue = (k, d) => (k in storage ? JSON.parse(JSON.stringify(storage[k])) : d);
  w.GM_setValue = (k, v) => { storage[k] = JSON.parse(JSON.stringify(v)); };
  w.GM_deleteValue = (k) => { delete storage[k]; };
  w.GM_listValues = () => Object.keys(storage);
  w.GM_addStyle = (css) => { const s = w.document.createElement('style'); s.textContent = css; w.document.head.appendChild(s); };
  w.GM_setClipboard = (t) => clip.push(t);
  w.GM_openInTab = () => {};
  w.GM_registerMenuCommand = () => {};
  w.GM_xmlhttpRequest = () => {};
  w.URL.createObjectURL = (b) => { downloads.push(b); return 'blob:x'; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () {};
  w.eval(SCRIPT);
  return { w, d: w.document, clip, downloads, storage };
}
const shadow = (d) => d.getElementById('ikx-host').shadowRoot;

console.log('peer page');
{
  const s = {};
  let r = run('peer.html', 'https://iknowwhatyoudownload.com/en/peer/?ip=192.99.169.117', s);
  const rows = [...r.d.querySelectorAll('tbody tr')];
  ok(rows.length === 7, '7 rows parsed');
  ok(r.d.querySelectorAll('.ikx-toolbar').length === 1, 'toolbar injected');
  ok(r.d.querySelectorAll('.ikx-tools').length === 7, 'row tools on each row');
  ok(r.d.querySelector('.ikx-ad-empty'), 'empty ad slot flagged');
  ok(!r.d.querySelector('.ikx-badge'), 'no NEW badges on first visit');
  ok(s.hist_index && s.hist_index['192.99.169.117'].count === 7, 'history recorded');
  // sort by size desc (click twice)
  const th = r.d.querySelectorAll('thead th')[4];
  th.click(); th.click();
  const sizes = [...r.d.querySelectorAll('tbody tr')].map((t) => t.cells[4].textContent);
  ok(sizes[0] === '19.42GB' && sizes[sizes.length - 1] === '321.74KB', 'size sort desc: ' + sizes.join(','));
  // sort by first-seen asc
  const th0 = r.d.querySelectorAll('thead th')[0]; th0.click();
  ok(r.d.querySelector('tbody tr').cells[0].textContent.startsWith('Dec 10'), 'date sort asc');
  // filter
  const q = r.d.querySelector('.ikx-toolbar input[type=search]'); q.value = 'dune'; q.dispatchEvent(new r.w.Event('input'));
  ok([...r.d.querySelectorAll('tbody tr')].filter((t) => !t.classList.contains('ikx-hide')).length === 1, 'text filter');
  q.value = ''; q.dispatchEvent(new r.w.Event('input'));
  const sel = r.d.querySelector('.ikx-toolbar select'); sel.value = '__none__'; sel.dispatchEvent(new r.w.Event('change'));
  ok([...r.d.querySelectorAll('tbody tr')].filter((t) => !t.classList.contains('ikx-hide')).length === 2, 'uncategorized filter = 2');
  sel.value = ''; sel.dispatchEvent(new r.w.Event('change'));
  const cb = r.d.querySelector('.ikx-toolbar input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new r.w.Event('change'));
  ok([...r.d.querySelectorAll('tbody tr')].filter((t) => !t.classList.contains('ikx-hide')).length === 1, 'hide single sightings leaves 1');
  // export
  const sr = shadow(r.d);
  sr.querySelector('[data-export=csv]').click();
  ok(r.downloads.length === 1, 'CSV download triggered');
  r.downloads[0].text().then((t) => {
    ok(t.includes("'=HYPERLINK"), 'CSV formula injection neutralized');
    ok(t.includes('2026-12-19T20:41:02.000Z'), 'ISO date column (UTC) correct');
    ok(t.split('\r\n').length === 9, 'CSV has header + 7 rows');
  });
  sr.querySelector('[data-export=md]').click();
  ok(r.clip.length === 1 && r.clip[0].startsWith('| IP |'), 'markdown copy');
  // second visit in same session after a new row appears -> NEW badge
  s.hist_rows_x = 1;
  const base = s.hist_base_192_99_169_117;
  // simulate: remove one torrent from baseline, then reload within the same session
  const key = s['hist_base_192.99.169.117'].shift();
  r = run('peer.html', 'https://iknowwhatyoudownload.com/en/peer/?ip=192.99.169.117', s);
  ok(r.d.querySelectorAll('tr.ikx-new').length === 1 && r.d.querySelectorAll('.ikx-badge').length === 1, 'NEW highlight for a torrent absent from baseline');
  ok(s.hist_index['192.99.169.117'].visits === 1, 'reload in same session does not bump visits');
  // history disabled
  const s2 = { settings: { historyEnabled: false } };
  r = run('peer.html', 'https://iknowwhatyoudownload.com/en/peer/?ip=1.2.3.4', s2);
  ok(!s2.hist_index, 'history disabled records nothing');
}

console.log('double execution (two managers, one page)');
{
  const r = run('peer.html', 'https://iknowwhatyoudownload.com/en/peer/?ip=192.99.169.117');
  r.w.eval(SCRIPT);
  ok(r.d.querySelectorAll('.ikx-toolbar').length === 1, 'single toolbar after second run');
  ok(r.d.querySelectorAll('.ikx-tools').length === 7, 'no duplicated row tools');
  ok(r.d.querySelectorAll('#ikx-host').length === 1, 'single panel host');
}

console.log('title cleaning (via row tools)');
{
  const r = run('peer.html', 'https://iknowwhatyoudownload.com/en/peer/?ip=192.99.169.117');
  const links = [...r.d.querySelectorAll('a.ikx-btn[href*="google"]')].map((a) => decodeURIComponent(a.href.split('q=')[1]));
  ok(links.includes('Frequently Asked Questions About Time Travel 2009'), 'cleans release name: ' + links[5]);
  ok(links.includes('Hi-Res Masters 100 Tracks in 192kHz to Test your Speakers 2025'), 'keeps title, strips [..] and moves year');
  ok(links.includes('Dune'), 'simple title untouched');
}

console.log('daily page');
{
  const r = run('daily.html', 'https://iknowwhatyoudownload.com/en/stat/CA/daily');
  ok(r.d.querySelectorAll('#topTorrents li .ikx-tools').length === 3, 'tools on 3 list items');
  ok(r.d.querySelectorAll('figure .ikx-tools').length === 1, 'search-only tools on figure');
  const sr = shadow(r.d); sr.querySelector('[data-export=json]').click();
  r.downloads[0].text().then((t) => {
    const j = JSON.parse(t);
    ok(j.count === 4 && j.rows[3].imdb_id === 'tt21357150' && j.rows[0].section === 'Top Torrents', 'daily JSON rows');
  });
}

console.log('annual page');
{
  const r = run('annual.html', 'https://iknowwhatyoudownload.com/en/stat/annual');
  const sr = shadow(r.d); sr.querySelector('[data-export=json]').click();
  r.downloads[0].text().then((t) => {
    const j = JSON.parse(t);
    ok(j.rows[0].torrent_count === 14224 && j.rows[0].year === '1989–' && j.rows[0].title === 'The Simpsons', 'annual figure parsed');
  });
}

console.log('torrent page');
{
  const r = run('torrent.html', 'https://iknowwhatyoudownload.com/en/torrent/7f15e431189c2647da757679fb49964aed3509bdc9787fd36a3e988fa6f044ede36a8ad33faf19b15a3874b1bf42092c/hi_res');
  ok(r.d.querySelectorAll('#title ~ .ikx-tools a').length === 4, 'copy + 3 search buttons after title');
  ok(!r.d.querySelector('.ikx-btn[title*="agnet"], .ikx-btn[title*="Real-Debrid"]'), 'no magnet / Real-Debrid buttons');
  const th = r.d.querySelectorAll('table.torrentFiles thead th');
  ok(th.length === 2, 'header row created for files table');
  th[1].click(); th[1].click();
  const first = r.d.querySelectorAll('table.torrentFiles tbody tr');
  ok(first[0].cells.length === 1, 'disclaimer row stays on top after sorting');
  ok(first[1].cells[1].textContent === '206.41MB' && first[first.length - 1].cells[1].textContent === '0B', 'files sorted by size desc');
  const q = r.d.querySelector('.ikx-toolbar input[type=search]'); q.value = 'blakey'; q.dispatchEvent(new r.w.Event('input'));
  ok(r.d.querySelector('.ikx-count').textContent.startsWith('Showing 1 of 4'), 'filter counts only file rows: ' + r.d.querySelector('.ikx-count').textContent);
  shadow(r.d).querySelector('[data-export=json]').click();
  r.downloads[0].text().then((t) => {
    const j = JSON.parse(t);
    ok(j.count === 4 && j.meta.category === 'Music' && j.meta.size === '19.42GB', 'torrent meta parsed');
    ok(j.meta.torrent_id.startsWith('7f15e431') && j.meta.countries.length === 2 && j.meta.countries[0].code === 'RU' && j.meta.countries[0].peers === 52, 'country stats parsed');
    ok(j.rows.find((x) => x.name.startsWith('041')).name.includes('Art Blakey & The Jazz'), 'entities decoded in file names');
    ok(j.rows[0].extension === 'flac', 'extension derived');
  });
}
setTimeout(() => { console.log(failures ? `\n${failures} FAILED` : '\nall passed'); process.exit(failures ? 1 : 0); }, 200);
