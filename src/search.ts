import { Song } from "./types";

/**
 * Folds Romanian diacritics (ă, â, î, ș/ş, ț/ţ) and other combining marks so
 * ASCII queries typed on mobile match accented titles and tags.
 */
export function normalizeText(input: string): string {
	return input
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
}

export function searchSongs(
	catalog: Song[],
	rawQuery: string,
	excludedIds: Set<string>,
	limit = 25,
): Song[] {
	const q = normalizeText(rawQuery);
	const eligible = catalog.filter((s) => !excludedIds.has(s.id));

	if (!q) {
		return eligible.slice(0, limit);
	}

	const tokens = q.split(" ");
	const scored: Array<{ song: Song; score: number }> = [];

	for (const song of eligible) {
		const normTitle = normalizeText(song.title);
		const normId = normalizeText(song.id);
		let score = 0;

		if (normId === q) score += 100;
		else if (normId.startsWith(q)) score += 75;

		if (normTitle === q) score += 95;
		else if (normTitle.startsWith(q)) score += 65;
		else if (normTitle.includes(q)) score += 40;
		else if (tokens.length > 1 && tokens.every((t) => normTitle.includes(t))) score += 30;

		if (song.tags.some((tag) => normalizeText(tag).includes(q))) {
			score += 25;
		}

		if (score > 0) {
			scored.push({ song, score });
		}
	}

	return scored
		.sort((a, b) => b.score - a.score || a.song.title.localeCompare(b.song.title, "ro"))
		.slice(0, limit)
		.map((entry) => entry.song);
}

export interface TagInfo {
	/** Normalized key used for matching and in callback data. */
	key: string;
	/** Human-readable label as written in songs.json (most common spelling). */
	label: string;
	count: number;
}

/** Builds the catalog's tag vocabulary, grouped case/diacritic-insensitively. */
export function buildTagIndex(catalog: Song[]): TagInfo[] {
	const byKey = new Map<string, { labels: Map<string, number>; count: number }>();
	for (const song of catalog) {
		for (const tag of new Set(song.tags)) {
			const key = normalizeText(tag);
			if (!key) continue;
			const entry = byKey.get(key) ?? { labels: new Map<string, number>(), count: 0 };
			entry.count++;
			entry.labels.set(tag.trim(), (entry.labels.get(tag.trim()) ?? 0) + 1);
			byKey.set(key, entry);
		}
	}
	return Array.from(byKey.entries()).map(([key, { labels, count }]) => ({
		key,
		label: [...labels.entries()].sort((a, b) => b[1] - a[1])[0][0],
		count,
	}));
}

export function topTags(index: TagInfo[], n = 10): TagInfo[] {
	return [...index].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)).slice(0, n);
}

export function alphabeticalTags(index: TagInfo[]): TagInfo[] {
	return [...index].sort((a, b) => a.key.localeCompare(b.key));
}
