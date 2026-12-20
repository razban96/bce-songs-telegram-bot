import { buildYouVersionUrl, YOUVERSION_BASE_URL } from "./bible";
import { normalizeText } from "./search";
import { SelectedSong, Song, VerseEntry } from "./types";

/** Max songs sharing the same tonality inside ONE sermon list (Morning or Afternoon). */
export const MAX_PER_TONALITY = 5;

export const MISSING_VERSE = "Pasaj necompletat";

/**
 * Tonality identity used for the cap. Case is significant on purpose:
 * uppercase = major (e.g. "Do" = C major), lowercase = minor ("do" = C minor).
 */
export function tonalityKey(tonality: string): string {
	return tonality.trim();
}

/** Unbiased integer in [0, maxExclusive) using crypto.getRandomValues + rejection sampling. */
export function randomInt(maxExclusive: number): number {
	if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
		throw new RangeError("maxExclusive must be a positive integer");
	}
	const range = 0x1_0000_0000;
	const limit = range - (range % maxExclusive);
	const buf = new Uint32Array(1);
	let value: number;
	do {
		crypto.getRandomValues(buf);
		value = buf[0];
	} while (value >= limit);
	return value % maxExclusive;
}

export function shuffleInPlace<T>(items: T[]): T[] {
	for (let i = items.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		const temp = items[i];
		items[i] = items[j];
		items[j] = temp;
	}
	return items;
}

/** Always uniform random, regardless of how the song was selected (Mode 1, 2 or 3). */
export function pickRandomVerse(song: Song): VerseEntry {
	if (!song.verses || song.verses.length === 0) {
		return { text: MISSING_VERSE };
	}
	return song.verses[randomInt(song.verses.length)];
}

/** Handles both structured VerseEntry objects and legacy string values from older KV sessions. */
export function normalizeChosenVerse(verse: VerseEntry | string): VerseEntry {
	if (typeof verse === "string") {
		const text = verse.trim();
		if (!text || text === MISSING_VERSE) return { text: text || MISSING_VERSE };
		const url = buildYouVersionUrl(text);
		return url ? { text, url } : { text };
	}
	// Older KV catalogs and saved plans used the wrong numeric ID for EDC100.
	const legacyBase = "https://www.bible.com/ro/bible/3547/";
	if (verse.url?.startsWith(legacyBase) && verse.url.endsWith(".EDC100")) {
		return { ...verse, url: verse.url.replace(legacyBase, `${YOUVERSION_BASE_URL}/`) };
	}
	return verse;
}

export function countTonalities(items: SelectedSong[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const item of items) {
		const key = tonalityKey(item.song.tonality);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return counts;
}

export function canAddTonality(items: SelectedSong[], tonality: string): boolean {
	return (countTonalities(items).get(tonalityKey(tonality)) ?? 0) < MAX_PER_TONALITY;
}

export function tagMatchScore(song: Song, normalizedUserTags: Set<string>): number {
	if (normalizedUserTags.size === 0) return 0;
	let score = 0;
	for (const tag of new Set(song.tags.map(normalizeText))) {
		if (normalizedUserTags.has(tag)) score++;
	}
	return score;
}

export function selectSongsConstrained(params: {
	catalog: Song[];
	targetCount: number;
	existingSelection: SelectedSong[];
	/** Never selectable (e.g. songs already used in the Morning sermon of the same day). */
	globallyExcludedIds: Set<string>;
	/** Avoided when possible (recent-weeks cooldown); used only if the pool runs dry. */
	softExcludedIds?: Set<string>;
	preferredTags?: string[];
}): SelectedSong[] {
	const { catalog, targetCount, existingSelection, globallyExcludedIds, softExcludedIds, preferredTags } = params;

	const result: SelectedSong[] = existingSelection.slice(0, targetCount);
	const tonalityCount = countTonalities(result);
	const usedIds = new Set<string>(globallyExcludedIds);
	for (const item of result) usedIds.add(item.song.id);

	if (result.length >= targetCount) {
		return result;
	}

	const normalizedUserTags = new Set((preferredTags ?? []).map(normalizeText).filter(Boolean));
	const soft = softExcludedIds ?? new Set<string>();
	const available = catalog.filter((s) => !usedIds.has(s.id));
	const passes = [available.filter((s) => !soft.has(s.id)), available.filter((s) => soft.has(s.id))];

	for (const candidates of passes) {
		// Partition candidates into descending tag-match priority buckets (B_max ... B_0).
		const buckets = new Map<number, Song[]>();
		for (const song of candidates) {
			const score = tagMatchScore(song, normalizedUserTags);
			const bucket = buckets.get(score) ?? [];
			bucket.push(song);
			buckets.set(score, bucket);
		}
		const sortedScores = Array.from(buckets.keys()).sort((a, b) => b - a);

		for (const score of sortedScores) {
			for (const candidate of shuffleInPlace(buckets.get(score) ?? [])) {
				if (result.length >= targetCount) break;
				if (usedIds.has(candidate.id)) continue;
				const key = tonalityKey(candidate.tonality);
				const current = tonalityCount.get(key) ?? 0;
				if (current >= MAX_PER_TONALITY) continue;
				tonalityCount.set(key, current + 1);
				usedIds.add(candidate.id);
				result.push({ song: candidate, chosenVerse: pickRandomVerse(candidate) });
			}
			if (result.length >= targetCount) break;
		}
		if (result.length >= targetCount) break;
	}

	return result;
}

export function escapeHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeHtmlAttr(text: string): string {
	return escapeHtml(text).replace(/"/g, "&quot;");
}

export function formatSongTitle(song: Song): string {
	const title = escapeHtml(song.title);
	return song.presentationUrl ? `<a href="${escapeHtmlAttr(song.presentationUrl)}">${title}</a>` : title;
}

export function formatVerseHtml(verse: VerseEntry | string): string {
	const { text, url } = normalizeChosenVerse(verse);
	if (url && text !== MISSING_VERSE) {
		return `<a href="${escapeHtmlAttr(url)}">${escapeHtml(text)}</a>`;
	}
	return escapeHtml(text);
}

/** Upcoming Sunday (today if it is Sunday) in Romanian local time, as YYYY-MM-DD. */
export function upcomingSundayISO(now: Date = new Date()): string {
	const local = new Intl.DateTimeFormat("en-CA", {
		timeZone: "Europe/Bucharest",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(now);
	const [y, m, d] = local.split("-").map(Number);
	const date = new Date(Date.UTC(y, m - 1, d));
	date.setUTCDate(date.getUTCDate() + ((7 - date.getUTCDay()) % 7));
	return date.toISOString().slice(0, 10);
}

export function formatSermonSchedule(
	morning: SelectedSong[],
	afternoon: SelectedSong[],
	sundayISO: string = upcomingSundayISO(),
): string {
	const formatList = (title: string, items: SelectedSong[]): string => {
		const lines = items.map(
			(item, idx) =>
				`   - ${formatVerseHtml(item.chosenVerse)}\n${idx + 1}. <b>${formatSongTitle(item.song)}</b> (${escapeHtml(item.song.tonality)})`,
		);
		return `<b>${title}:</b>\n${lines.length > 0 ? lines.join("\n") : "<i>(nicio cantare)</i>"}`;
	};
	const [y, m, d] = sundayISO.split("-");
	return (
		`<b>Cantari pentru duminica ${d}.${m}.${y}</b>\n\n` +
		`${formatList("Dimineata", morning)}\n\n${formatList("Dupa-amiaza", afternoon)}`
	);
}
