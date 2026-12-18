import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
import { applyPresentationLinks, PRESENTATIONS_KEY, syncDrivePresentations } from "../src/presentations";
import { CATALOG_KEY, clearCatalogMemoryCache, loadCatalog } from "../src/storage";
import { Env, Song } from "../src/types";

const song: Song = { id: "1", title: "Rugăciunea mi-o-nalț", tonality: "Do", verses: [], tags: [] };
const file = { id: "file-1", name: "Rugaciunea mi-o nalt.pptx" };

describe("Drive presentation sync", () => {
	it("matches a unique normalized title and preserves explicit links", () => {
		expect(applyPresentationLinks([song], [file])[0].presentationUrl).toBe("https://drive.google.com/file/d/file-1/view");
		expect(applyPresentationLinks([{ ...song, presentationUrl: "https://example.com" }], [file])[0].presentationUrl).toBe("https://example.com");
	});
	it("leaves ambiguous matches unlinked", () => {
		expect(applyPresentationLinks([song], [file, { ...file, id: "file-2" }])[0].presentationUrl).toBeUndefined();
		expect(applyPresentationLinks([song, { ...song, id: "2" }], [file]).every((s) => !s.presentationUrl)).toBe(true);
	});
	it("discovers a new file across pages and retains its link after a catalog replacement", async () => {
		const cfg: Env = { BOT_KV: env.BOT_KV, BOT_TOKEN: "test", BOT_INFO: "", TARGET_CHAT_ID: "", GITHUB_RAW_URL: "https://example.invalid", DRIVE_API_KEY: "test", DRIVE_FOLDER_ID: "folder" };
		await env.BOT_KV.put(CATALOG_KEY, JSON.stringify([song]));
		const fetchMock = vi.spyOn(globalThis, "fetch");
		try {
			fetchMock.mockResolvedValueOnce(Response.json({ files: [] }));
			await syncDrivePresentations(cfg);
			clearCatalogMemoryCache();
			expect((await loadCatalog(cfg))[0].presentationUrl).toBeUndefined();
			fetchMock.mockResolvedValueOnce(Response.json({ files: [], nextPageToken: "second" }));
			fetchMock.mockResolvedValueOnce(Response.json({ files: [file] }));
			await syncDrivePresentations(cfg);
			expect(await env.BOT_KV.get(PRESENTATIONS_KEY, "json")).toEqual([file]);
			await env.BOT_KV.put(CATALOG_KEY, JSON.stringify([{ ...song, tags: ["new"] }]));
			clearCatalogMemoryCache();
			expect((await loadCatalog(cfg))[0].presentationUrl).toBe("https://drive.google.com/file/d/file-1/view");
			fetchMock.mockResolvedValueOnce(Response.json({ files: [], nextPageToken: "second" }));
			fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
			await expect(syncDrivePresentations(cfg)).rejects.toThrow("HTTP 503");
			expect(await env.BOT_KV.get(PRESENTATIONS_KEY, "json")).toEqual([file]);
		} finally {
			fetchMock.mockRestore();
			clearCatalogMemoryCache();
		}
	});
});
