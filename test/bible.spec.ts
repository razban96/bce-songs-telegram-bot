import { describe, expect, it } from "vitest";
import catalogJson from "../data/songs.json";
import { buildYouVersionUrl, parseVerseReference } from "../src/bible";

describe("bible URL builder", () => {
	it("builds YouVersion EDC100 links for single verses, ranges, and whole chapters", () => {
		expect(buildYouVersionUrl("Ioan 3:16")).toBe("https://www.bible.com/ro/bible/3914/JHN.3.16.EDC100");
		expect(buildYouVersionUrl("Ps. 103:1-2")).toBe("https://www.bible.com/ro/bible/3914/PSA.103.1-2.EDC100");
		expect(buildYouVersionUrl("Ps. 134")).toBe("https://www.bible.com/ro/bible/3914/PSA.134.EDC100");
	});

	it("handles Romanian diacritics, abbreviations, and sub-verse suffixes", () => {
		expect(buildYouVersionUrl("Țefania 3:14-17")).toBe("https://www.bible.com/ro/bible/3914/ZEP.3.14-17.EDC100");
		expect(buildYouVersionUrl("1 Împ. 8:28-30")).toBe("https://www.bible.com/ro/bible/3914/1KI.8.28-30.EDC100");
		expect(buildYouVersionUrl("Jud. 13:15-18")).toBe("https://www.bible.com/ro/bible/3914/JDG.13.15-18.EDC100");
		expect(buildYouVersionUrl("Iuda 1:20-21")).toBe("https://www.bible.com/ro/bible/3914/JUD.1.20-21.EDC100");
		expect(buildYouVersionUrl("Filip. 3:12-15a")).toBe("https://www.bible.com/ro/bible/3914/PHP.3.12-15.EDC100");
		expect(buildYouVersionUrl("Rom. 1:20a")).toBe("https://www.bible.com/ro/bible/3914/ROM.1.20.EDC100");
	});

	it("links cross-chapter ranges to the end of the starting chapter", () => {
		expect(buildYouVersionUrl("Galateni 4:28-5:1")).toBe("https://www.bible.com/ro/bible/3914/GAL.4.28-31.EDC100");
		expect(buildYouVersionUrl("1 Tes. 4:13-5:6")).toBe("https://www.bible.com/ro/bible/3914/1TH.4.13-18.EDC100");
		expect(buildYouVersionUrl("1 Ioan 1:9-2:2")).toBe("https://www.bible.com/ro/bible/3914/1JN.1.9-10.EDC100");
		expect(buildYouVersionUrl("Luca 9:57-10:2")).toBe("https://www.bible.com/ro/bible/3914/LUK.9.57-62.EDC100");
		expect(buildYouVersionUrl("Exod. 19:23-20:7")).toBe("https://www.bible.com/ro/bible/3914/EXO.19.23-25.EDC100");
	});

	it("returns undefined for unparseable text", () => {
		expect(parseVerseReference("Pasaj necompletat")).toBeUndefined();
		expect(buildYouVersionUrl("Pasaj necompletat")).toBeUndefined();
	});

	it("ensures every verse entry in data/songs.json has a valid EDC100 URL matching its reference", () => {
		for (const song of catalogJson) {
			for (const verse of song.verses as Array<{ text: string; url: string }>) {
				expect(verse.text.trim().length).toBeGreaterThan(0);
				expect(verse.url).toBe(buildYouVersionUrl(verse.text));
				expect(verse.url).toMatch(/^https:\/\/www\.bible\.com\/ro\/bible\/3914\/[A-Z0-9]+\.\d+(\.\d+(-\d+)?)?\.EDC100$/);
			}
		}
	});
});
