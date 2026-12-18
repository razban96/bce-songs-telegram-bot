#!/usr/bin/env node
// Validates data/songs.json before it is synced to Cloudflare KV.
// Usage: node scripts/validate-catalog.mjs [path/to/songs.json]
import { readFileSync } from "node:fs";

const path = process.argv[2] ?? "data/songs.json";
const errors = [];
let songs;

try {
	songs = JSON.parse(readFileSync(path, "utf8"));
} catch (err) {
	console.error(`Cannot parse ${path}: ${err.message}`);
	process.exit(1);
}

if (!Array.isArray(songs) || songs.length === 0) {
	console.error("Catalog must be a non-empty JSON array");
	process.exit(1);
}

const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;
const isValidVerse = (v) => {
	if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
	if (!Object.keys(v).every((k) => k === "text" || k === "url")) return false;
	if (!isNonEmptyString(v.text) || !isNonEmptyString(v.url)) return false;
	try {
		return new URL(v.url).protocol === "https:";
	} catch {
		return false;
	}
};
const ids = new Set();

songs.forEach((s, index) => {
	const where = `entry #${index + 1}${s && s.title ? ` ("${s.title}")` : ""}`;
	if (typeof s !== "object" || s === null || Array.isArray(s)) {
		errors.push(`${where}: must be an object`);
		return;
	}
	if (!isNonEmptyString(s.id)) errors.push(`${where}: missing "id"`);
	else if (!/^[A-Za-z0-9_-]{1,32}$/.test(s.id)) errors.push(`${where}: id "${s.id}" may only contain letters, digits, "_" or "-" (max 32 chars)`);
	else if (ids.has(s.id)) errors.push(`${where}: duplicate id "${s.id}"`);
	else ids.add(s.id);

	if (!isNonEmptyString(s.title)) errors.push(`${where}: missing "title"`);
	if (!isNonEmptyString(s.tonality)) errors.push(`${where}: missing "tonality"`);
	if (!Array.isArray(s.verses) || !s.verses.every(isValidVerse)) errors.push(`${where}: "verses" must be an array of { text, url } objects with valid https:// URLs (may be empty)`);
	if (!Array.isArray(s.tags) || !s.tags.every(isNonEmptyString)) errors.push(`${where}: "tags" must be an array of non-empty strings`);

	if (s.presentationUrl !== undefined && (typeof s.presentationUrl !== "string" || !/^https:\/\/drive\.google\.com\/file\/d\/[\w-]+\/view$/.test(s.presentationUrl))) errors.push(`${where}: invalid Google Drive presentation URL`);
	const allowed = new Set(["id", "title", "tonality", "verses", "tags", "presentationUrl"]);
	for (const key of Object.keys(s)) {
		if (!allowed.has(key)) errors.push(`${where}: unknown field "${key}"`);
	}
});

if (errors.length > 0) {
	console.error(`songs.json validation failed with ${errors.length} error(s):`);
	for (const e of errors) console.error(`  - ${e}`);
	process.exit(1);
}

const numericIds = [...ids].filter((id) => /^\d+$/.test(id)).map(Number);
const nextId = String((numericIds.length ? Math.max(...numericIds) : 0) + 1).padStart(3, "0");
const withoutVerses = songs.filter((s) => s.verses.length === 0).length;
console.log(`Validated ${songs.length} songs successfully (${withoutVerses} without verses). Next free id: "${nextId}".`);
