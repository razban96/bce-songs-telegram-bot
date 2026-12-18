# Adding a song to BCE Helper

The song catalog is [`data/songs.json`](../data/songs.json). Each song has a title, musical key, Bible verses, tags, and an optional PowerPoint link.

## 1. Prepare the song

- Confirm the song title and musical key. `Sol` is major and `sol` is minor. The bot uses case to distinguish them.
- Choose suitable Bible references and Romanian tags. Reuse tags already used in the catalog when they describe the same theme.
- If you have the PowerPoint, upload the original `.pptx` file to the [songs folder](https://drive.google.com/drive/folders/1IWe4zvQJTiMRDKpTjESJgAuuFGdL7nJY). Name it after the song title. The folder is shared with anyone with the link as a viewer.

## 2. Add the catalog entry

1. Open [`data/songs.json` on GitHub](https://github.com/razban96/bce-songs-telegram-bot/blob/main/data/songs.json).
2. Search for the title and confirm this is a new song. If it already exists, edit that entry and keep its ID.
3. Use the next unused numeric ID. You can run `npm run validate` locally to see the next available ID. If editing on GitHub, inspect the existing IDs and use the highest numeric ID plus one.
4. Copy an existing record and replace the attributes. For example:

```json
{
  "id": "464",
  "title": "Titlul cantarii",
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

Use the actual ID, title, key, verses, and tags for your song. The examples are illustrative. Bible links should use the Romanian Cornilescu 2024 edition (YouVersion EDC100, ID 3914). For more than one passage, add another `{ "text", "url" }` object to `verses`. If you have no passages yet, use `"verses": []`. You can add more passages later.

You can leave out `presentationUrl`. The bot checks the Drive folder every 15 minutes and automatically links a uniquely matching filename. If a link must be set manually, verify the presentation and add the field to the song using `https://drive.google.com/file/d/FILE_ID/view`.

## 3. Validate and submit

On GitHub, click the pencil to edit the file and choose to create a new branch and pull request. Open the PR against `main`. If you use Git locally, create a branch, edit the file, and run:

```sh
npm ci
npm run validate
npm run typecheck
npm run test:run
```

Commit and push your branch, then open a PR. Wait for the required checks to pass before merging. Dependabot security updates have a separate automatic merge policy; regular song PRs require you to merge after checks pass.

## 4. Check Telegram

When the PR is merged, GitHub automatically syncs the catalog to the live bot. Confirm the [catalog sync workflow](https://github.com/razban96/bce-songs-telegram-bot/actions/workflows/sync_catalog.yml) completed successfully.

Open [@bce_helper_bot](https://t.me/bce_helper_bot), send `/status`, and use `/plan` and manual search to find the new song. If the PPTX was just uploaded, allow the next 15-minute scan and normal cache propagation. `/status` lists songs missing presentations. If the title is still unlinked, verify that the filename matches only one catalog title, there are no duplicate files, and the folder still has viewer link access.
