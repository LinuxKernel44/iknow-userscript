# iKnow+ for I Know What You Download

An unofficial userscript that makes [iknowwhatyoudownload.com](https://iknowwhatyoudownload.com/) nicer to use on desktop and mobile.
Tested with Violentmonkey (Firefox Android and desktop); it should also work with Tampermonkey and Greasemonkey.

## Install

Open the raw file with a userscript manager installed and confirm the install. Updates arrive automatically.

<https://raw.githubusercontent.com/LinuxKernel44/iknow-userscript/main/iknowwhatyoudownload.user.js>

## Features

- **IP lookup page (`/en/peer/`)**: sortable columns (dates, sizes and text sort correctly), text filter, category filter, a "hide single sightings" toggle for entries the site flags as possible false positives, and a live row count with total size.
- **Daily and annual statistics**: text filter plus export of the top lists and IMDb posters.
- **Export**: CSV, JSON, or copy as Markdown/TSV from the floating **iK+** panel. CSV/JSON add ISO 8601 columns; CSV cells are protected against spreadsheet formula injection.
- **Local lookup history**: every looked-up IP is stored in your userscript manager's storage, with no size limit. Torrents that appeared since your previous visit session are highlighted **NEW**. Export or delete entries any time.
- **Per-torrent buttons**: copy magnet, Real-Debrid, and IMDb/TMDB/Google searches using a cleaned-up title (release tags such as `1080p.WEB-DL.x265` are stripped).
- **Cleanup**: hides empty ad slots, Twitter embeds and common popup/cookie-banner markup (it complements uBlock Origin rather than replacing it).

### About magnets

The site's torrent links use an internal 96-character ID, not a BitTorrent infohash, so a magnet cannot be built from the list pages.
The **Magnet** and **RD** buttons fetch the torrent's detail page in the background and look for a magnet link or a labeled infohash there.
If the page has none, the script says so instead of guessing.

### Real-Debrid

- Without a token: the magnet is copied and `real-debrid.com/torrents` opens so you can paste it.
- With a token (panel, Settings): the magnet is added through the official API and all files are selected. The token stays in local storage and is only sent to `api.real-debrid.com`.

## Privacy

No analytics and no third-party servers, apart from Real-Debrid (only if you set a token) and the search sites you click.
History never leaves your browser.

## Caveats

Data on the site comes from public BitTorrent DHT observations. It can be wrong, especially for dynamic IPs and entries seen only once.

## Development

```sh
npm i jsdom            # in any scratch directory
node test/run.cjs /path/to/that/directory
./scripts/build-greasyfork.sh   # writes dist/ without @updateURL/@downloadURL
```

`test/fixtures/` holds trimmed copies of the real pages; `torrent-synthetic.html` is invented and only smoke-tests the generic torrent-page code path.

## License

MIT
