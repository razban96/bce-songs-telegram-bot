import { StorageAdapter } from "grammy";
import { buildYouVersionUrl } from "./bible";
import { Env, HistoryEntry, Song, VerseEntry, WizardSession } from "./types";
import { applyPresentationLinks, DrivePresentation, PRESENTATIONS_KEY } from "./presentations";

export const CATALOG_KEY = "catalog:songs";
export const HISTORY_KEY = "history:recent";
const CATALOG_MEMORY_TTL_MS = 60_000;

async function putWithRetry(kv: KVNamespace, key: string, value: string, options?: KVNamespacePutOptions): Promise<void> {
	try {
		await kv.put(key, value, options);
	} catch (err) {
		// KV allows 1 write/second to the same key; retry once after a short pause.
		await new Promise((resolve) => setTimeout(resolve, 1100));
		await kv.put(key, value, options);
	}
}

/**
 * grammY session adapter over KV (24h TTL). grammY writes the session back after
 * every update that *reads* it, so we skip writes whose JSON is unchanged to stay
 * well inside the KV free-tier write quota and the 1 write/sec/key limit.
 */
export function createKvSessionStorage(kv: KVNamespace, ttlSeconds = 86400): StorageAdapter<WizardSession> {
	const lastSeen = new Map<string, string>();
	return {
		async read(key: string): Promise<WizardSession | undefined> {
			const raw = await kv.get(`session:${key}`, "text");
			if (raw === null) return undefined;
			lastSeen.set(key, raw);
			try {
				return JSON.parse(raw) as WizardSession;
			} catch {
				return undefined;
			}
		},
		async write(key: string, value: WizardSession): Promise<void> {
			const raw = JSON.stringify(value);
			if (lastSeen.get(key) === raw) return;
			await putWithRetry(kv, `session:${key}`, raw, { expirationTtl: ttlSeconds });
			lastSeen.set(key, raw);
		},
		async delete(key: string): Promise<void> {
			lastSeen.delete(key);
			await kv.delete(`session:${key}`);
		},
	};
}

function sanitizeVerse(raw: unknown): VerseEntry | null {
	if (typeof raw === "string") {
		const text = raw.trim();
		if (!text) return null;
		const url = buildYouVersionUrl(text);
		return url ? { text, url } : { text };
	}
	if (raw && typeof raw === "object" && !Array.isArray(raw)) {
		const v = raw as Partial<VerseEntry>;
		if (typeof v.text !== "string") return null;
		const text = v.text.trim();
		if (!text) return null;
		if (typeof v.url === "string" && v.url.trim().startsWith("https://")) {
			return { text, url: v.url.trim() };
		}
		const fallbackUrl = buildYouVersionUrl(text);
		return fallbackUrl ? { text, url: fallbackUrl } : { text };
	}
	return null;
}

/** Drops malformed entries and trims fields so the bot never crashes on a bad PR. */
export function sanitizeCatalog(input: unknown): Song[] {
	if (!Array.isArray(input)) return [];
	const seen = new Set<string>();
	const songs: Song[] = [];
	for (const raw of input) {
		if (!raw || typeof raw !== "object") continue;
		const s = raw as Partial<Song>;
		if (typeof s.id !== "string" || typeof s.title !== "string" || typeof s.tonality !== "string") continue;
		const id = s.id.trim();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		songs.push({
			id,
			title: s.title.trim(),
			...(typeof s.presentationUrl === "string" && /^https:\/\/drive\.google\.com\/file\/d\/[\w-]+\/view$/.test(s.presentationUrl) ? { presentationUrl: s.presentationUrl } : {}),
			tonality: s.tonality.trim(),
			verses: Array.isArray(s.verses)
				? s.verses.map(sanitizeVerse).filter((v): v is VerseEntry => v !== null)
				: [],
			tags: Array.isArray(s.tags) ? s.tags.filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.trim()) : [],
		});
	}
	return songs;
}

let memoryCatalog: { songs: Song[]; loadedAt: number } | null = null;

export function clearCatalogMemoryCache(): void {
	memoryCatalog = null;
}

export async function loadCatalog(env: Env): Promise<Song[]> {
	if (memoryCatalog && Date.now() - memoryCatalog.loadedAt < CATALOG_MEMORY_TTL_MS) {
		return memoryCatalog.songs;
	}

	const [rawCatalog, files] = await Promise.all([
		env.BOT_KV.get(CATALOG_KEY, "json"),
		env.BOT_KV.get<DrivePresentation[]>(PRESENTATIONS_KEY, "json"),
	]);
	const cached = applyPresentationLinks(sanitizeCatalog(rawCatalog), files ?? []);
	if (cached.length > 0) {
		memoryCatalog = { songs: cached, loadedAt: Date.now() };
		return cached;
	}

	// Fallback: fetch directly from the public GitHub raw endpoint and hydrate KV
	const response = await fetch(env.GITHUB_RAW_URL);
	if (!response.ok) {
		throw new Error(`Failed to fetch catalog from GitHub: ${response.status}`);
	}
	const songs = sanitizeCatalog(await response.json());
	if (songs.length === 0) {
		throw new Error("Catalog fetched from GitHub is empty or invalid");
	}
	await putWithRetry(env.BOT_KV, CATALOG_KEY, JSON.stringify(songs));
	const linked = applyPresentationLinks(songs, files ?? []);
	memoryCatalog = { songs: linked, loadedAt: Date.now() };
	return linked;
}

export async function getHistory(kv: KVNamespace): Promise<HistoryEntry[]> {
	return (await kv.get<HistoryEntry[]>(HISTORY_KEY, "json")) ?? [];
}

export async function getRecentSongIds(kv: KVNamespace, maxWeeks = 3): Promise<Set<string>> {
	const recent = (await getHistory(kv)).slice(-maxWeeks);
	const ids = new Set<string>();
	for (const entry of recent) {
		for (const id of entry.songIds) {
			ids.add(id);
		}
	}
	return ids;
}

/** Stores the published setlist; re-publishing for the same Sunday replaces that entry. */
export async function recordPublishedSetlist(kv: KVNamespace, songIds: string[], sundayISO: string): Promise<void> {
	const history = (await getHistory(kv)).filter((h) => h.dateISO !== sundayISO);
	history.push({ dateISO: sundayISO, songIds });
	history.sort((a, b) => a.dateISO.localeCompare(b.dateISO));
	await putWithRetry(kv, HISTORY_KEY, JSON.stringify(history.slice(-8)));
}
