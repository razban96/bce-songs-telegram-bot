import { describe, expect, it } from "vitest";
import catalogJson from "../data/songs.json";
import { buildTagIndex, normalizeText, searchSongs, topTags } from "../src/search";
import { sanitizeCatalog } from "../src/storage";
import { Song } from "../src/types";

const catalog = sanitizeCatalog(catalogJson);

describe("search", () => {
	it("folds Romanian diacritics, both comma-below and cedilla forms (CHK-05)", () => {
		expect(normalizeText("Mântuire")).toBe("mantuire");
		expect(normalizeText("Ăsta ÎȘI Țară")).toBe("asta isi tara");
		expect(normalizeText("şi ţară")).toBe("si tara");
		expect(normalizeText("  Har   ce  curge ")).toBe("har ce curge");
	});

	it("matches ASCII queries against accented titles", () => {
		const songs: Song[] = [
			{ id: "1", title: "Îndurare și har", tonality: "Do", verses: [], tags: [] },
			{ id: "2", title: "Altă cântare", tonality: "Re", verses: [], tags: [] },
		];
		expect(searchSongs(songs, "indurare si", new Set()).map((s) => s.id)).toEqual(["1"]);
		expect(searchSongs(songs, "cantare", new Set()).map((s) => s.id)).toEqual(["2"]);
	});

	it("ranks id and title prefix matches first and respects exclusions", () => {
		const results = searchSongs(catalog, "10000", new Set());
		expect(results[0].title).toBe("10000 motive");
		expect(searchSongs(catalog, "001", new Set())[0].id).toBe("001");
		expect(searchSongs(catalog, "10000", new Set(["001"])).some((s) => s.id === "001")).toBe(false);
	});

	it("finds songs by tag", () => {
		const results = searchSongs(catalog, "craciun", new Set(), 50);
		expect(results.length).toBeGreaterThan(5);
		expect(results.every((s) => s.tags.some((t) => normalizeText(t).includes("craciun")) || normalizeText(s.title).includes("craciun"))).toBe(true);
	});

	it("caps results at the Telegram-friendly limit", () => {
		expect(searchSongs(catalog, "", new Set())).toHaveLength(25);
	});

	it("builds the tag vocabulary with the most frequent tags first", () => {
		const index = buildTagIndex(catalog);
		const top = topTags(index, 3).map((t) => t.label);
		expect(top).toEqual(["Lauda", "Inchinare", "Har"]);
	});
});
