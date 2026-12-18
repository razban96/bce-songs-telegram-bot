import { normalizeText } from "./search";
import { Env, Song } from "./types";

export const PRESENTATIONS_KEY = "catalog:drive-presentations";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export interface DrivePresentation {
	id: string;
	name: string;
}

function titleKey(title: string): string {
	return normalizeText(title).replace(/[^\p{L}\p{N}]/gu, "");
}

/** Only uniquely matched filenames can fill missing catalog links. */
export function applyPresentationLinks(songs: Song[], files: DrivePresentation[]): Song[] {
	const fileGroups = new Map<string, DrivePresentation[]>();
	const songCounts = new Map<string, number>();
	for (const file of files) {
		const key = titleKey(file.name.replace(/\.pptx$/i, ""));
		fileGroups.set(key, [...(fileGroups.get(key) ?? []), file]);
	}
	for (const song of songs) {
		const key = titleKey(song.title);
		songCounts.set(key, (songCounts.get(key) ?? 0) + 1);
	}
	return songs.map((song) => {
		const key = titleKey(song.title);
		const candidates = fileGroups.get(key) ?? [];
		if (song.presentationUrl || songCounts.get(key) !== 1 || candidates.length !== 1) return song;
		return { ...song, presentationUrl: `https://drive.google.com/file/d/${candidates[0].id}/view` };
	});
}

export async function listDrivePresentations(env: Env): Promise<DrivePresentation[]> {
	if (!env.DRIVE_API_KEY || !env.DRIVE_FOLDER_ID) throw new Error("Drive sync configuration is missing");
	const files = new Map<string, DrivePresentation>();
	let token: string | undefined;
	do {
		const url = new URL("https://www.googleapis.com/drive/v3/files");
		url.searchParams.set("q", `'${env.DRIVE_FOLDER_ID}' in parents and trashed = false and mimeType = '${PPTX_MIME}'`);
		url.searchParams.set("fields", "nextPageToken,incompleteSearch,files(id,name)");
		url.searchParams.set("pageSize", "100");
		if (token) url.searchParams.set("pageToken", token);
		const response = await fetch(url, { headers: { "X-Goog-Api-Key": env.DRIVE_API_KEY } });
		if (!response.ok) throw new Error(`Drive files.list returned HTTP ${response.status}`);
		const page = await response.json<{ files?: DrivePresentation[]; nextPageToken?: string; incompleteSearch?: boolean }>();
		if (page.incompleteSearch || !Array.isArray(page.files)) throw new Error("Incomplete Google Drive inventory");
		for (const file of page.files) {
			if (/^[\w-]+$/.test(file.id) && /\.pptx$/i.test(file.name)) files.set(file.id, file);
		}
		token = page.nextPageToken;
	} while (token);
	return [...files.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export async function syncDrivePresentations(env: Env): Promise<void> {
	const files = await listDrivePresentations(env);
	const next = JSON.stringify(files);
	const previous = await env.BOT_KV.get(PRESENTATIONS_KEY, "text");
	if (previous !== next) await env.BOT_KV.put(PRESENTATIONS_KEY, next);
	console.log(`Drive presentation sync: ${files.length} files, ${previous === next ? "unchanged" : "updated"}`);
}
