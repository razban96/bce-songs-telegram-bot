import bibleBooks from "./bible-books.json";
import { normalizeText } from "./search";

export const YOUVERSION_VERSION_ID = 3914;
export const YOUVERSION_VERSION_CODE = "EDC100";
export const YOUVERSION_BASE_URL = `https://www.bible.com/ro/bible/${YOUVERSION_VERSION_ID}`;

const BOOK_TO_USFM: Record<string, string> = bibleBooks.books;
const CROSS_CHAPTER_LAST_VERSE: Record<string, number> = bibleBooks.crossChapterLastVerse;

export interface ParsedVerseReference {
	usfmBook: string;
	chapter: number;
	startVerse?: number;
	endVerse?: number;
}

function normalizeBookKey(rawBook: string): string {
	return normalizeText(rawBook).replace(/\./g, "").replace(/\s+/g, " ").trim();
}

/**
 * Parses a Romanian Bible reference such as:
 * - "Ps. 103:1-2"
 * - "Ps. 134"
 * - "Ioan 3:16"
 * - "Filip. 3:12-15a"
 * - "Galateni 4:28-5:1" (cross-chapter: highlights to end of starting chapter)
 */
export function parseVerseReference(raw: string): ParsedVerseReference | undefined {
	const trimmed = raw.trim();
	// Pattern: <book> <chapter>[:<startVerse>[letter][-<endChapter>:?<endVerse>[letter]]]
	const match = trimmed.match(/^(.+?)\s+(\d+)(?::(\d+)[a-zA-Z]?(?:-(?:(\d+):)?(\d+)[a-zA-Z]?)?)?$/);
	if (!match) return undefined;

	const [, rawBook, chStr, startVStr, endChStr, endVStr] = match;
	const usfmBook = BOOK_TO_USFM[normalizeBookKey(rawBook)];
	if (!usfmBook) return undefined;

	const chapter = Number(chStr);
	if (!Number.isInteger(chapter) || chapter <= 0) return undefined;

	if (!startVStr) {
		return { usfmBook, chapter };
	}

	const startVerse = Number(startVStr);
	if (!Number.isInteger(startVerse) || startVerse <= 0) return undefined;

	// Cross-chapter range (e.g. Galateni 4:28-5:1): YouVersion pages are single-chapter,
	// so link through the end of the starting chapter when known, else the starting verse.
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

/** Builds a YouVersion EDC100 URL for a Romanian verse reference, or undefined if unparseable. */
export function buildYouVersionUrl(raw: string): string | undefined {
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
