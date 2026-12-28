# Hoopla for Libby

This Firefox Manifest V3 extension checks Hoopla for ebooks and audiobooks on [Libby](https://libbyapp.com/). Matching books on lists show a blue Hoopla link to the left of the library icon. On details, the extension adds a Hoopla row below Borrow, Place Hold or Notify Me. **Available** opens the title in a new tab. **Lookup failed** retries on click. **Checking…** and **Not Found** are disabled.

The extension sends titles to Hoopla as books approach the viewport or when you open details. It compares author and format locally. It uses anonymous requests and needs no Hoopla account or configuration.

## Install and run

Use Firefox 140 or later, Node.js 22.13 or later, and npm. From the repository root run

```sh
npm ci
npm run build
```

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Select **Load Temporary Add-on** and choose `dist/manifest.json`.
3. Reload any open Libby tabs and open a book detail page. Firefox removes the temporary extension when it quits.

## Development

- `npm run dev` watches TypeScript and CSS and writes bundles to `dist/`. Restart the watcher after manifest changes. Use **Reload** in `about:debugging` and refresh Libby after edits.
- `npm run build` type-checks and bundles the extension with esbuild.
- `npm test` runs Vitest with mocked network responses and small DOM fixtures.
- `npm run lint` runs ESLint.
- `npm run format` applies Prettier.

The private reference captures in `test-data/` are ignored by Git and unnecessary for installation or testing.

## Integration

The content script discovers `.title-tile` and `.title-plank` components by DOM structure. It reads the title and complete author credit, checks the tile format class or cover, and observes each book within 300 pixels of the viewport. Repeated books share a lookup. Removing the last copy cancels queued work. The background runs up to three searches at once. Only matches display the original 41 × 31 Hoopla image.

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

The response contains `data.search.found`, `hits`, `aggregations` and `algorithm`. Each book hit supplies `title`, `primaryArtist.name`, `kind.name` and `titleId`. The background script shares concurrent searches by title and stores up to 2,000 matches and misses in Firefox local storage. Lists and details share results keyed by normalized title, author and format. Entries expire after seven days or at the next local calendar month, whichever comes first. Errors allow a fresh request.

The matcher requires the same format and normalized author. It prefers an exact normalized title and allows a subtitle on one side. Multiple distinct IDs at the best match level yield Not Found. The verified `https://www.hoopladigital.com/title/{titleId}` route redirects to the appropriate format page.

## Known limitations

- Available means a catalog match. Library eligibility, borrowing limits and copy availability depend on the patron's library.
- The search covers the first 48 hits. Different author credits, ambiguous editions or titles outside that page can yield Not Found.
- Detection depends on English action labels and the observed Libby layout.

## Manual checks

### Lists

1. In Firefox, search for a book with a known match. Check that the blue image sits about 4px to the left of the library icon, shows the full title on hover and opens the matching Hoopla title in a new tab. Try Tab and Enter and check that the library button still works.
2. Repeat on a popular or curated list and a saved tag. Check that missing matches and failed lookups leave the list clear of Hoopla messages.
3. Scroll down and back, change filters and pages, then open details and return. Check for one indicator per matching book and one row on details.
4. Repeat at narrow widths and in both themes. Compare the library button position and action height before and after the indicator appears on tiles and planks. Check vertical alignment, focus contrast and clearance from text, covers and actions.
5. In Firefox Network Monitor for the extension background, check that reopening a matched book from a list in details and reloading Libby reuse the result without a new Hoopla request.

### Details

1. Open an ebook in Libby. Confirm the row appears once between Borrow and Read Sample and changes from Checking… to a result.
2. Try _Drunk on Lies Sober on Truth_ by Andrew Horner as an ebook. Check that Available opens the correct ebook in a new tab. Try a title missing from Hoopla and confirm Not Found is disabled.
3. Open _The Calamity Club_ by Kathryn Stockett as an audiobook. Check that the row follows Borrow or Place Hold and precedes Play Sample. Confirm the link opens the audiobook.
4. Navigate between titles without refreshing, then return to search. Check that the row updates once per book and disappears on exit.
5. Load an uncached book with the network disconnected after the Libby page loads. Restore connectivity and activate Lookup failed to retry.
6. Use Tab and Enter to check focus and activation. Compare spacing, dividers, hover and text contrast in both Libby themes.

Catalog examples reflect the Firefox smoke test and may change over time.
