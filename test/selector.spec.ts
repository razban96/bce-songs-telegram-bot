import { describe, expect, it } from "vitest";
import catalogJson from "../data/songs.json";
import { sanitizeCatalog } from "../src/storage";
import {
	canAddTonality,
	countTonalities,
	formatSermonSchedule,
	MAX_PER_TONALITY,
	MISSING_VERSE,
	pickRandomVerse,
	randomInt,
	selectSongsConstrained,
	upcomingSundayISO,
} from "../src/selector";
import { SelectedSong, Song, VerseEntry } from "../src/types";

const catalog = sanitizeCatalog(catalogJson);

function song(
	id: string,
	tonality: string,
	tags: string[] = [],
	verses: VerseEntry[] = [{ text: "Ioan 3:16", url: "https://www.bible.com/ro/bible/3914/JHN.3.16.EDC100" }],
): Song {
	return { id, title: `Cantare ${id}`, tonality, tags, verses };
}

describe("selector", () => {
	it("uses a cap of 5 songs per tonality", () => {
		expect(MAX_PER_TONALITY).toBe(5);
	});

	it("never exceeds the tonality cap and never repeats songs on the same day (CHK-06)", () => {
		for (let run = 0; run < 300; run++) {
			const morning = selectSongsConstrained({
				catalog,
				targetCount: 15,
				existingSelection: [],
				globallyExcludedIds: new Set(),
			});
			const afternoon = selectSongsConstrained({
				catalog,
				targetCount: 15,
				existingSelection: [],
				globallyExcludedIds: new Set(morning.map((m) => m.song.id)),
			});
			expect(morning).toHaveLength(15);
			expect(afternoon).toHaveLength(15);
			for (const list of [morning, afternoon]) {
				for (const n of countTonalities(list).values()) expect(n).toBeLessThanOrEqual(MAX_PER_TONALITY);
				expect(new Set(list.map((s) => s.song.id)).size).toBe(list.length);
			}
			const morningIds = new Set(morning.map((m) => m.song.id));
			expect(afternoon.some((a) => morningIds.has(a.song.id))).toBe(false);
		}
	});

	it("stops at 5 when the catalog only has one tonality", () => {
		const mono = Array.from({ length: 20 }, (_, i) => song(`s${i}`, "Sol"));
		const result = selectSongsConstrained({ catalog: mono, targetCount: 7, existingSelection: [], globallyExcludedIds: new Set() });
		expect(result).toHaveLength(5);
	});

	it("treats uppercase (major) and lowercase (minor) tonalities as different keys", () => {
		const mixed = [...Array.from({ length: 5 }, (_, i) => song(`M${i}`, "Do")), ...Array.from({ length: 5 }, (_, i) => song(`m${i}`, "do"))];
		const result = selectSongsConstrained({ catalog: mixed, targetCount: 10, existingSelection: [], globallyExcludedIds: new Set() });
		expect(result).toHaveLength(10);
	});

	it("counts manual picks toward the cap", () => {
		const pinned: SelectedSong[] = Array.from({ length: 5 }, (_, i) => ({ song: song(`p${i}`, "Re"), chosenVerse: { text: "x" } }));
		expect(canAddTonality(pinned, "Re")).toBe(false);
		expect(canAddTonality(pinned, "re")).toBe(true);
		const pool = [...Array.from({ length: 5 }, (_, i) => song(`r${i}`, "Re")), song("la", "La")];
		const result = selectSongsConstrained({ catalog: pool, targetCount: 7, existingSelection: pinned, globallyExcludedIds: new Set() });
		expect(result.map((r) => r.song.id)).toEqual(["p0", "p1", "p2", "p3", "p4", "la"]);
	});

	it("prioritizes songs matching the most selected tags (CHK-07)", () => {
		const pool = [
			song("two", "Do", ["Har", "Cruce"]),
			song("one-a", "Re", ["Har"]),
			song("one-b", "Mi", ["Cruce"]),
			...Array.from({ length: 10 }, (_, i) => song(`zero${i}`, "Fa", ["Lauda"])),
		];
		for (let run = 0; run < 50; run++) {
			const result = selectSongsConstrained({
				catalog: pool,
				targetCount: 4,
				existingSelection: [],
				globallyExcludedIds: new Set(),
				preferredTags: ["har", "CRUCE"],
			});
			expect(result[0].song.id).toBe("two");
			expect(new Set(result.slice(1, 3).map((r) => r.song.id))).toEqual(new Set(["one-a", "one-b"]));
			expect(result[3].song.id.startsWith("zero")).toBe(true);
		}
	});

	it("avoids cooldown songs but falls back to them when the pool is too small", () => {
		const pool = [song("a", "Do"), song("b", "Re"), song("c", "Mi")];
		const soft = new Set(["a", "b"]);
		const two = selectSongsConstrained({ catalog: pool, targetCount: 1, existingSelection: [], globallyExcludedIds: new Set(), softExcludedIds: soft });
		expect(two.map((s) => s.song.id)).toEqual(["c"]);
		const all = selectSongsConstrained({ catalog: pool, targetCount: 3, existingSelection: [], globallyExcludedIds: new Set(), softExcludedIds: soft });
		expect(all[0].song.id).toBe("c");
		expect(all).toHaveLength(3);
	});

	it("includes songs without verses and shows a placeholder", () => {
		const s = song("nv", "Do", [], []);
		expect(pickRandomVerse(s)).toEqual({ text: MISSING_VERSE });
		const result = selectSongsConstrained({ catalog: [s], targetCount: 1, existingSelection: [], globallyExcludedIds: new Set() });
		expect(result[0].chosenVerse).toEqual({ text: MISSING_VERSE });
	});

	it("draws verses uniformly at random from the song's verses (CHK-08)", () => {
		const s = song("v", "Do", [], [{ text: "A" }, { text: "B" }, { text: "C" }]);
		const counts = new Map<string, number>();
		const N = 9000;
		for (let i = 0; i < N; i++) {
			const v = pickRandomVerse(s).text;
			counts.set(v, (counts.get(v) ?? 0) + 1);
		}
		expect([...counts.keys()].sort()).toEqual(["A", "B", "C"]);
		for (const n of counts.values()) expect(Math.abs(n - N / 3)).toBeLessThan(N * 0.05);
	});

	it("randomInt stays in range", () => {
		for (let i = 0; i < 1000; i++) {
			const v = randomInt(7);
			expect(v).toBeGreaterThanOrEqual(0);
			expect(v).toBeLessThan(7);
		}
	});

	it("computes the upcoming Sunday in Romanian time", () => {
		expect(upcomingSundayISO(new Date("2026-12-13T10:00:00Z"))).toBe("2026-12-13"); // Sunday
		expect(upcomingSundayISO(new Date("2026-12-14T10:00:00Z"))).toBe("2026-12-20"); // Monday
		expect(upcomingSundayISO(new Date("2026-12-12T22:30:00Z"))).toBe("2026-12-13"); // Sat 22:30Z = Sun 00:30 EET
	});

	it("puts each verse directly before its song and preserves hyperlinks and HTML escaping", () => {
		const linked: SelectedSong = {
			song: { ...song("x", "Do"), title: "Tu & <Eu>", presentationUrl: "https://drive.google.com/file/d/example/view" },
			chosenVerse: { text: "Ps. 23", url: "https://www.bible.com/ro/bible/3914/PSA.23.EDC100" },
		};
		const missing: SelectedSong = {
			song: song("y", "Re", [], []),
			chosenVerse: { text: MISSING_VERSE },
		};
		const text = formatSermonSchedule([linked, missing], [missing], "2026-12-20");
		expect(text).toBe(
			"<b>Cantari pentru duminica 20.12.2026</b>\n\n" +
				"<b>Dimineata:</b>\n" +
				'   - <a href="https://www.bible.com/ro/bible/3914/PSA.23.EDC100">Ps. 23</a>\n' +
				'1. <b><a href="https://drive.google.com/file/d/example/view">Tu &amp; &lt;Eu&gt;</a></b> (Do)\n' +
				`   - ${MISSING_VERSE}\n2. <b>Cantare y</b> (Re)\n\n` +
				`<b>Dupa-amiaza:</b>\n   - ${MISSING_VERSE}\n1. <b>Cantare y</b> (Re)`,
		);
	});
});
