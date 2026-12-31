# Hoopla for Libby 0.2.0

This Firefox Manifest V3 extension checks Hoopla for ebooks and audiobooks on [Libby](https://libbyapp.com/). List indicators appear to the left of the library icon. Click a gray H to check availability or a blue H to open a match. On details, the extension adds a Hoopla row below Borrow, Place Hold or Notify Me. Click the row to open a blue H match in a new tab or retry a gray H with a cross or exclamation point. The row is disabled while the spinner is visible.

The extension checks saved tag lists and details automatically. On search, popular and curated lists, it checks a book when you click its indicator. It sends the book title to Hoopla and may send the main title and primary author in one follow-up search. It compares titles and authors locally and shows available formats in the tooltip. Requests omit credentials and cookies.

Either an ebook or an audiobook can match regardless of the format in Libby. When both are found, the extension links to the ebook. Availability means a match in Hoopla’s catalog. Borrowing depends on your library.

## Install and run

Use Firefox 140 or later on desktop. The Android manifest minimum is Firefox 142. For the verified build environment, see the reviewer notes below. From the repository root run

```sh
npm ci
npm run build
```

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Select **Load Temporary Add-on** and choose `dist/manifest.json`.
3. Reload any open Libby tabs and open a book detail page. Firefox removes the temporary extension when it quits.

## Notes to reviewer

The source ZIP contains the readable TypeScript and CSS, manifest, compiler configuration, build script and locked npm dependencies. The build uses TypeScript for type checking and esbuild for bundling. The source ZIP supports the production build. The full development repository also contains the test suite and diagnostic tools.

### Build environment

- Verified on Windows x64, build 10.0.26300, with 32 logical processors, about 32 GiB RAM and over 35 GB free disk space.
- Node.js 26.15.1 and npm 11.21.3. Install Node.js from [nodejs.org](https://nodejs.org/) and check the versions with `node --version` and `npm --version`. If needed, install the verified npm version with `npm install --global npm@11.21.3`.
- The lockfile selects TypeScript 5.9.3 and esbuild 0.27.7. No global TypeScript or esbuild installation is needed.

### Reproduce the extension

Extract the source ZIP into an empty directory. Open a terminal at the archive root, where `package.json` is located, and run

```sh
npm ci
npm run build
```

The five files in `dist/` are `manifest.json`, `background.js`, `content.js`, `row.css` and `assets/hoopla-for-libby.svg`. Compare them with the same paths in the extension ZIP.

### Review the behavior

The extension reads titles, author credits and formats from Libby. It uses local storage for lookup results and a rate-limit deadline. The only remote API is Hoopla’s catalog search. The manifest declares website content transmission. A Libby session is useful for testing saved tags. No Hoopla account or test credentials are needed.

Each uncached lookup searches the full title first. A successful miss with a subtitle, parenthetical extension, recognized edition qualifier or additional results can trigger one distinct main-title-plus-author query. A qualifying match ends the lookup. Across tabs, the scheduler allows three concurrent requests with at least 500 ms between starts. HTTP 429 pauses new searches for the requested interval or 60 seconds when the header is absent or invalid. Cached results remain usable. Users can retry manually after the pause.

## Development

- `npm run dev` watches TypeScript and CSS and writes bundles to `dist/`. Restart the watcher after manifest changes. Use **Reload** in `about:debugging` and refresh Libby after edits.
- `npm run build` type-checks and bundles the extension with esbuild.
- `npm run package` builds both ZIPs using the system `tar` with ZIP support (bsdtar on Windows and macOS).
- `npm test` runs Vitest with mocked network responses and small DOM fixtures.
- `npm run lint` runs ESLint.
- `npm run format` applies Prettier.

The private reference captures in `test-data/` are ignored by Git and unnecessary for installation or testing.

## Hoopla search diagnostics

After `npm ci`, put the CSV in `diagnostics/input/`. This command sends live anonymous requests to Hoopla from Node.js, bypassing the Firefox cache.

```sh
npm run diagnose -- diagnostics/input/libbytag-hoopla---titles.csv --production
```

Use this header and quote fields containing commas, quotes or line breaks. Double embedded quotes.

```csv
Libby,title,author,isbn,Plugin Found?,Hoopla
(ebook),"A Title, Revised","Author One, Author Two",9780306406157,n,(audio)
```

Use `ebook`, `audio` or `audiobook` with optional parentheses. The Hoopla column records one verified format. Use `none` for a verified negative control or leave it blank for unknown availability. Previous results are `y`, `n` or blank. Valid ISBN-10 and ISBN-13 values are recorded for reference. Invalid and scientific-notation values become null.

Use `--production` for the bounded extension strategy. Omit it for the single-query baseline. Combine `--title "revised"` with `--missed` to narrow the input. Requests run sequentially with a default two-second delay between network calls, including fallbacks. Use `--delay-ms 3000` to change the delay. Production mode allows two requests per book and stops on a 429. Baseline mode allows two retries per query, counting each attempt, and honors Retry-After. It stops after repeated throttling or a requested wait exceeding 30 seconds. Completed records remain on disk.

Each run updates three files after every lookup in a timestamped directory under `diagnostics/reports/`.

- `summary.md` counts matches, misses, errors, changes from previous results and failure classifications. Rates use verified positives with completed searches. False positives use completed negative controls.
- `results.csv` records each outcome, selected link, available formats, qualifying match count, returned hit count, failure details and elapsed milliseconds including retries.
- `diagnostics.jsonl` includes the request, attempts, page counts, normalized fields, candidates, exclusions and matching decisions. Production reports separate the initial and fallback searches, explain the decision, and count live requests, outcomes, successful fallbacks and rate limits. Error descriptions omit raw exception text and response bodies.

The search covers page one. A miss leaves catalog presence uncertain. The additional-results flag indicates unseen hits without attributing a miss to pagination. The current search requests all titles and has no local availability filter, so availability rejection cannot be inferred.

Both local directories are ignored by Git. The packaging command includes only the five runtime files in the extension ZIP. The separate source submission excludes diagnostics and tests.

### Targeted retrieval experiments

Use a capture to reuse the original page or a CSV for a fresh search. The title filter must identify exactly one book. These commands send live requests for the selected book.

```sh
npm run experiment -- diagnostics/reports/<run-directory>/diagnostics.jsonl --title "A Title" --compare
npm run experiment -- diagnostics/input/libbytag-hoopla---titles.csv --title "A Title" --strategy main-author
```

The default order is `original`, `main-author`, `main`, `full-author`, then `pages`. Repeat `--strategy` to select a subset. Equivalent queries share one request. Pagination uses the original first page to determine whether pages two and three are needed. The default stops on the first match. Use `--compare` to continue within the budget.

Experiments wait at least two seconds between sequential requests. The five-request budget includes retries. Use `--budget 1` through `--budget 5` to lower it. HTTP 429 permits one retry within budget after the greater of two seconds and Retry-After. A second consecutive 429, a cooldown over 30 seconds, or another API error stops the experiment.

The experiment report contains a summary, a CSV row per request and a JSONL record per query page with attempts, candidate decisions and the preferred match. Captured pages use request zero.

### Offline replay

Replay a previous capture without network access. Replace the example path with your capture.

```sh
npm run replay -- diagnostics/reports/<run-directory>/diagnostics.jsonl
```

Replay uses the original books and first-page candidates, writes a separate report and compares against the captured outcomes. The CSV retains the earlier plugin result and adds the captured result. Replay durations measure local matching. Captured API failures remain errors. Replay uses a recorded fallback when available and marks eligible misses with missing fallback data as unevaluable for retrieval improvement.

## Integration

The content script discovers `.title-tile` and `.title-plank` components by DOM structure. It reads the title and complete author credit, checks the tile format class or cover, and checks local storage for each book. On saved tags, it observes uncached books within 300 pixels of the viewport. Repeated books share a lookup. Removing the last copy cancels queued work. The background shares one scheduler across tabs, with up to three active requests and at least 500 ms between starts. The Hoopla card scales with Libby's library icon. The gray H shows a spinner during a lookup, a cross for a miss, and an exclamation point for an error. Click a miss or error to request a fresh result.

The script also reads the visible `.screen-title-details` outside hidden views.

| Field          | Selector                                                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Title          | `h1.screen-title-details-title`                                                                                                        |
| Author         | `.screen-title-details-attribution`                                                                                                    |
| Ebook          | `.screen-title-details-jacket > .cover-box.data-format_book`                                                                           |
| Audiobook      | `.screen-title-details-jacket > .cover-box.data-format_audiobook`                                                                      |
| Primary action | `.title-details-actions-list > .title-actions-item > a[href*="/request"] span[role="text"]` with text Borrow or Place Hold             |
| Notify Me      | `.title-details-actions-list > .title-actions-item > button > span[role="text"]` with text Notify Me, verified on the live detail page |

The row uses Libby's `title-actions-item` and `halo` classes. The observer debounces changes for 80 ms. A response updates the row only if it still belongs to the displayed book.

The [GraphQL client](src/hoopla.ts) posts the captured `FilterSearch` operation and both fragments as JSON to `https://patron-api-gateway.hoopladigital.com/graphql`. The request uses a 10-second timeout and omits credentials. Variables have this shape.

```json
{
  "criteria": {
    "availability": "ALL_TITLES",
    "pagination": { "page": 1, "pageSize": 48 },
    "q": "The Calamity Club"
  }
}
```

The response contains `data.search.found`, `hits`, `aggregations` and `algorithm`. Each book hit supplies `title`, `primaryArtist.name`, `kind.name` and `titleId`. The background script shares concurrent searches by title and stores up to 2,000 matches and misses in Firefox local storage. Lists and details share results across both Libby formats using the full normalized title, title structure and individual author credits. Cache version 4 migrates compatible, unexpired version 3 hits with their timestamps and removes old misses. Only completed lookups are cached. Entries expire after seven days or at the next local calendar month, whichever comes first. Errors allow a fresh request.

The first request uses the full title. A successful miss can trigger one more page-one query using the main title and primary credited author. This requires a recognized subtitle, trailing parenthetical extension, edition or publication qualifier, or more results than the first page returned. Equivalent queries, errors, cancellations and any qualifying hit end the lookup. Both requests share pacing and concurrency limits, including manual refreshes.

HTTP 429 starts a shared cooldown. The extension follows Retry-After seconds or HTTP dates and uses 60 seconds for missing or invalid headers. These are local safeguards. The latest expiration is saved in extension storage for background restarts. Already-running requests may finish. Queued searches and new uncached requests receive the retryable error indicator, while cached results remain available. Manual retries during cooldown send no request. Expiration permits new searches without automatically retrying earlier ones.

The matcher compares individual author names, including inverted names with multiple given names or surname particles. A single name must be the complete credit on both sides. Commas between full names separate coauthors. Semicolons, ampersands and “and” also separate credits.

The matcher retains distinct ebook and audiobook IDs and prefers ebooks among the qualifying formats discovered by the bounded search. Within each format it ranks exact normalized titles first, then titles differing only by recognized trailing edition or publication qualifiers, then one-sided subtitles or trailing parenthetical extensions. Equivalent editions use lexical title ID order. Embedded parentheses, conflicting extensions and volume identifiers retain their meaning. Recognizable derivative descriptions such as “A Study Guide” block subtitle relaxation. The verified `https://www.hoopladigital.com/title/{titleId}` route redirects to the appropriate format page.

## Known limitations

- Available means a catalog match. Library eligibility, borrowing limits and copy availability depend on the patron's library.
- Each search covers the first 48 hits. A qualifying first-page match ends the lookup, so other formats may exist elsewhere. Ambiguous author credits, unrecognized edition qualifiers or titles outside that page can yield Not Found.
- Detection depends on English action labels and the observed Libby layout.
- On narrow lists, the two status controls leave less space for title and author text. Libby's plank button padding adds a small gap between the cards.

## Manual checks

### Lists

1. In Firefox, search for an uncached book. Check that gray indicators appear without Hoopla requests. Click one and verify that only that book is checked. Check that the blue card sits to the left of the library icon, shows the full title on hover and opens the matching Hoopla title in a new tab. Try Tab and Enter and check that the library button still works.
2. Repeat on a popular or curated list. On a saved tag, verify that uncached books are checked automatically near the viewport. Check that a miss shows a cross and a failed request shows an exclamation point. Click each to verify a fresh request.
3. Scroll down and back, change filters and pages, then open details and return. Check for one indicator per supported book and one row on details.
4. Repeat at narrow widths and in both themes. Compare the library button position and action height before and after the indicator appears on tiles and planks. Check vertical alignment, focus contrast and clearance from text, covers and actions.
5. In Firefox Network Monitor for the extension background, check that reopening a matched book from a list in details and reloading Libby reuse the result without a new Hoopla request.

### Details

1. Open an ebook in Libby. Confirm the row appears once between Borrow and Read Sample with Hoopla on the left and a spinner on the right that changes to a result.
2. Try _Drunk on Lies Sober on Truth_ by Andrew Horner as an ebook. Check that the blue H opens the correct ebook in a new tab. Try a title missing from Hoopla and click the row with the cross to recheck.
3. Open _The Calamity Club_ by Kathryn Stockett as an audiobook. Check that the row follows Borrow or Place Hold and precedes Play Sample. Confirm the link opens the audiobook.
4. Navigate between titles without refreshing, then return to search. Check that the row updates once per book and disappears on exit.
5. Load an uncached book with the network disconnected after the Libby page loads. Restore connectivity and activate the row with the exclamation point to retry.
6. Use Tab and Enter to check focus and activation. Compare spacing, dividers, hover and text contrast in both Libby themes.

Catalog examples reflect the Firefox smoke test and may change over time.
