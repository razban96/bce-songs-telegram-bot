# BCE Songs & Verses Telegram Bot

Serverless Telegram bot on **Cloudflare Workers** (`grammY` + TypeScript + Workers KV) for curating Sunday worship setlists (Morning and Afternoon sermons) and assigning a random Bible passage to each song.

## Rules & Behavior

- **Zero runtime AI/LLM calls**: deterministic search and cryptographically uniform sampling (`crypto.getRandomValues`).
- **Default counts**: 6 Morning / 7 Afternoon (customizable per session, 1–15 each).
- **Per-sermon tonality cap (≤ 5)**: at most 5 songs with the same tonality per sermon (Morning and Afternoon counted separately). Case is significant: uppercase = major (`Do`), lowercase = minor (`do`). Enforced in both manual and automatic modes.
- **No same-day duplicates**: songs picked for Morning cannot appear in Afternoon.
- **3-week cooldown**: songs published in the last 3 Sundays are avoided during automatic selection (still pickable manually with a recent indicator; used as fallback only if the pool runs dry).
- **Universal random verse assignment**: every selected song receives one uniformly random verse from its `verses` array (rendered as a clickable YouVersion `EDC100` Cornilescu 2024 link, or `Pasaj necompletat` if `verses` is empty).
- **Selection modes**:
  1. Manual inline autocomplete (`@BotName` with Romanian diacritic folding) + optional random fill for remaining slots.
  2. Tag-prioritized randomization (top 10 most frequent tags, paginated A–Z browser, and comma-separated text input).
  3. Pure constrained randomization (`/random` or Mode 3).
- **Publishing**: anyone can plan and preview; only members of `TARGET_CHAT_ID` (verified via `getChatMember`) can publish to the team group.

## Adding Songs (`data/songs.json`)

See [Adding a song to BCE Helper](docs/ADDING_SONGS.md) for the contributor workflow, or [song catalog agent instructions](data/AGENTS.md) for AI-assisted changes.

Edit [data/songs.json](data/songs.json) via Pull Request. Each entry has:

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

Run `npm run validate` to check the schema and see the next free `id`. Merging to `main` automatically syncs `data/songs.json` to Cloudflare KV (`catalog:songs`).

Songs can optionally include `presentationUrl`, a Google Drive file URL of the form `https://drive.google.com/file/d/FILE_ID/view`. Their titles become clickable in the manual picker, setlist preview and published setlist. Keep the Drive folder accessible to the intended viewers.

The production Worker checks the configured `DRIVE_FOLDER_ID` every 15 minutes using its `DRIVE_API_KEY` secret (a Google Cloud API key restricted to Google Drive API). The folder must allow anyone with the link to view it. The Worker stores the complete PPTX filename inventory in `catalog:drive-presentations` and matches it against the current song catalog when loaded, so catalog updates cannot overwrite discovered links. Unique normalized matches fill missing URLs, and explicit URLs take precedence. Check `/status` for linked-song coverage. If a filename or catalog title is ambiguous, resolve the duplicate or supply an explicit URL. A failed Drive request preserves the previous inventory and is recorded in Worker logs.

To match new presentations in bulk, export a complete Google Drive `files.list` inventory as JSON (`{ "files": [{ "id": "...", "name": "Song.pptx" }] }`, combining all pages). Run `node scripts/match-presentations.mjs drive-files.json` to report exact normalized title matches and exceptions, then repeat with `--apply` to update the catalog. Existing conflicting links are preserved for review.

## Local Development

```bash
npm ci
cp .dev.vars.example .dev.vars   # fill in BOT_TOKEN
npm run validate
npm run typecheck
npm run test:run
npm run dev
```

## Security updates and protected main

`main` requires a pull request, an up-to-date branch, successful `test`, `dependency-audit`, and both CodeQL checks, plus clean CodeQL results. The Dependabot security auto-merge workflow runs after PR checks and every 15 minutes. It only considers PRs linked to open Dependabot alerts, verifies bot authorship and signed commits, and allows dependency manifest/lockfile modifications or existing GitHub Actions ref-only updates. All required checks must explicitly succeed. GitHub enforces the branch rules again when the workflow attempts the merge. After merging, it dispatches the production deployment and a fresh security scan using the repository's built-in workflow token.

## Bot Commands

- `/plan` — Start interactive setlist planning
- `/random` — Quick random 6 / 7 setlist
- `/status` — Show catalog stats and configuration status
- `/cancel` — Reset current session
- `/chatid` — Print the current chat's ID (useful for setting `TARGET_CHAT_ID`)
