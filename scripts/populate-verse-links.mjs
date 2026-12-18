#!/usr/bin/env node
// Populates YouVersion EDC100 (3914) links for all verses in data/songs.json.
// Usage: node scripts/populate-verse-links.mjs [--dry-run]
import { readFileSync, writeFileSync } from "node:fs";

const YOUVERSION_VERSION_ID = 3914;
const YOUVERSION_VERSION_CODE = "EDC100";
const YOUVERSION_BASE_URL = `https://www.bible.com/ro/bible/${YOUVERSION_VERSION_ID}`;

const { books: BOOK_TO_USFM, crossChapterLastVerse: CROSS_CHAPTER_LAST_VERSE } = JSON.parse(
	readFileSync("src/bible-books.json", "utf8"),
);

function normalizeBookKey(input) {
	return input
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/\./g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function parseVerseReference(raw) {
	const trimmed = raw.trim();
	const match = trimmed.match(/^(.+?)\s+(\d+)(?::(\d+)[a-zA-Z]?(?:-(?:(\d+):)?(\d+)[a-zA-Z]?)?)?$/);
	if (!match) return undefined;

	const [, rawBook, chStr, startVStr, endChStr, endVStr] = match;
	const usfmBook = BOOK_TO_USFM[normalizeBookKey(rawBook)];
	if (!usfmBook) return undefined;

	const chapter = Number(chStr);
	if (!Number.isInteger(chapter) || chapter <= 0) return undefined;

	if (!startVStr) return { usfmBook, chapter };

	const startVerse = Number(startVStr);
	if (!Number.isInteger(startVerse) || startVerse <= 0) return undefined;

	if (endChStr) {
		const lastVerse = CROSS_CHAPTER_LAST_VERSE[`${usfmBook}.${chapter}`];
		return {
			usfmBook,
			chapter,
			startVerse,
			endVerse: lastVerse && lastVerse > startVerse ? lastVerse : undefined,
		};
	}

	const endVerse = endVStr ? Number(endVStr) : undefined;
	return {
		usfmBook,
		chapter,
		startVerse,
		endVerse: endVerse && endVerse > startVerse ? endVerse : undefined,
	};
}

function buildYouVersionUrl(raw) {
	const parsed = parseVerseReference(raw);
	if (!parsed) return undefined;
	const versePart =
		parsed.startVerse === undefined
			? ""
			: parsed.endVerse !== undefined
				? `.${parsed.startVerse}-${parsed.endVerse}`
				: `.${parsed.startVerse}`;
	return `${YOUVERSION_BASE_URL}/${parsed.usfmBook}.${parsed.chapter}${versePart}.${YOUVERSION_VERSION_CODE}`;
}

function splitCompoundVerse(text) {
	if (text === "Efes. 1:17-23. Colos. 1:9-12") {
		return ["Efes. 1:17-23", "Colos. 1:9-12"];
	}
	return [text];
}

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const catalogPath = "data/songs.json";

const songs = JSON.parse(readFileSync(catalogPath, "utf8"));
const unparsed = [];
const uniqueEntries = new Map();

const updated = songs.map((song) => {
	const nextVerses = [];
	for (const v of song.verses) {
		const rawText = typeof v === "string" ? v : v?.text;
		for (const piece of splitCompoundVerse(String(rawText).trim())) {
			const parsed = parseVerseReference(piece);
			const url = buildYouVersionUrl(piece);
			if (!parsed || !url) {
				unparsed.push({ id: song.id, title: song.title, verse: piece });
				continue;
			}
			uniqueEntries.set(url, parsed);
			nextVerses.push({ text: piece, url });
		}
	}
	return { ...song, verses: nextVerses };
});

if (unparsed.length > 0) {
	console.error("Failed to parse verses:", unparsed);
	process.exit(1);
}

console.log(`Mapped ${updated.length} songs (${uniqueEntries.size} unique verse URLs).`);

if (!dryRun) {
	writeFileSync(catalogPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
	console.log(`Updated ${catalogPath}.`);
}
