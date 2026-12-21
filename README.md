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
- **Torrent detail page**: sortable and filterable file list with total size, plus export of the files (CSV/JSON/Markdown/TSV). The JSON also carries the title, category, size and the per-country peer distribution.
- **Per-torrent buttons**: copy title and IMDb/TMDB/Google searches using a cleaned-up title (release tags such as `1080p.WEB-DL.x265` are stripped).
- **Cleanup**: hides empty ad slots, Twitter embeds and common popup/cookie-banner markup (it complements uBlock Origin rather than replacing it).

### Why there is no magnet or Real-Debrid button

The site identifies torrents with an internal 96-character ID. It is not a BitTorrent infohash, and the torrent pages contain no magnet link and no real infohash.
A magnet therefore cannot be built from this site, so the script does not pretend otherwise.

## Privacy

No analytics and no third-party servers, apart from the search sites you click.
History never leaves your browser.

## Caveats

Data on the site comes from public BitTorrent DHT observations. It can be wrong, especially for dynamic IPs and entries seen only once.

## Development

```sh
npm i jsdom            # in any scratch directory
node test/run.cjs /path/to/that/directory
./scripts/build-greasyfork.sh   # writes dist/ without @updateURL/@downloadURL
```

`test/fixtures/` holds trimmed copies of the real pages. The `/en/peers/` page (IP list of a torrent) has not been inspected, so it only gets a generic sortable/filterable table.

## License

MIT
