# Agent instructions for song catalog changes

Read this file for every request to add or edit a specific song in `data/songs.json`, including requests phrased simply as “add this song.” The authoritative catalog is `data/songs.json`. The bot loads it from Cloudflare KV and the repository's catalog sync deploys it after a merge to `main`.

## Before editing

1. Read the user-provided song information and any provided presentation or reference. Inspect the current catalog and `scripts/validate-catalog.mjs`. Check whether the song already exists using case-insensitive, diacritic-insensitive and punctuation-insensitive title matching. Review plausible variants manually; a similar title is not proof of a duplicate.
2. Resolve the requested attributes from the supplied information or reliable evidence. Preserve the song's actual title and musical key. Ask for the key or other essential facts when they cannot be established reliably; do not guess a tonality, presentation ID, or Bible reference. If the user asks for recommended Bible passages and tags, select passages relevant to the song's themes and verify their references and links.
3. Use the existing catalog's Romanian title, tag and key conventions. Reuse existing tags for the same concept when available. Run `npm run validate` to find the next free numeric ID before adding a record. Existing IDs are stable because the bot uses them for selection and history.

## Exact record format

```json
{
  "id": "464",
  "title": "Titlul exact al cantarii",
  "tonality": "Sol",
  "verses": [
    {
      "text": "Ps. 103:1-2",
      "url": "https://www.bible.com/ro/bible/3914/PSA.103.1-2.EDC100"
    }
  ],
  "tags": ["Lauda", "Inchinare"]
}
```

The ID and attributes above are examples. Always derive the actual record from the request and current catalog.

| Field | Rules |
| --- | --- |
| `id` | Unique string using the next free numeric ID, padded to at least three digits. Never change an existing ID. |
| `title` | Actual song title; preserve meaningful punctuation and wording. Match the PPTX filename where possible. |
| `tonality` | Romanian note name with case significant: `Do`, `Re`, `Mib`, `Sol`, `Fa#` for major; lowercase `do`, `re`, `mi`, `fa#` for minor. Use the verified key and existing spelling conventions. |
| `verses` | Array of `{ "text", "url" }` objects; use user-supplied references or relevant verified passages. `[]` is valid only when passages are unavailable or deliberately omitted. Each URL must be a correct YouVersion EDC100 (3914) link. |
| `tags` | Array of pertinent, non-empty Romanian tags. Prefer reusable tags already in the catalog; use `[]` only when intentionally unspecified. |
| `presentationUrl` | Optional HTTPS Google Drive preview URL in the form `https://drive.google.com/file/d/FILE_ID/view`. Add manually only for a verified corresponding PPTX. |

For Bible links, inspect `src/bible.ts` and `src/bible-books.json` for the Romanian-to-USFM book mapping. `scripts/populate-verse-links.mjs --dry-run` can preview the existing generation logic. Use the format `https://www.bible.com/ro/bible/3914/BOOK.CHAPTER.START-END.EDC100` (omit verse parts for a whole chapter). For a cross-chapter reference the helper links to the starting chapter; preserve the full reference as the display text. Check the URL and verse reference against the requested passage. Never overwrite unrelated existing verse links in a song-only change.

For PowerPoint matching, the Worker scans [the songs folder](https://drive.google.com/drive/folders/1IWe4zvQJTiMRDKpTjESJgAuuFGdL7nJY) every 15 minutes. A uniquely matching `.pptx` filename becomes a link automatically; differences in case, accents, punctuation and spaces are ignored. If no verified file is found, omit `presentationUrl`. Do not upload placeholders, create incorrect links, or alter Drive sharing outside the user's request. If the user supplies a real PPTX for upload, put it in this folder with the catalog title as its filename and verify the file metadata.

## Edit and deliver

1. Add the record to `data/songs.json` without reformatting or changing unrelated songs. For an explicit edit, keep the same ID and update only the requested fields.
2. Run `npm run validate`, `npm run typecheck`, and `npm run test:run`. Inspect the diff for unexpected changes, duplicate titles, correct attributes, and valid links.
3. Report the song's ID, title, tonality, Bible references, tags, and presentation status. If the user requests publication, create a branch and PR against `main`. Required tests, dependency audit and CodeQL must pass before any merge. Follow the user's authorization for merging or deploying.
4. Once merged, verify the `Sync Song Catalog to Cloudflare KV` workflow succeeded. `/status` in Telegram shows catalog coverage, and manual search can verify that the song is selectable. A new matching presentation may need one scheduled scan plus cache propagation to appear.
