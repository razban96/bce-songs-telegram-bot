#!/usr/bin/env node
// Usage: node scripts/match-presentations.mjs drive-files.json [--apply]
// Input: Google Drive files.list metadata, with all pages combined into { files: [{ id, name }] }.
import { readFileSync, writeFileSync } from "node:fs";

const inventoryPath = process.argv[2];
if (!inventoryPath) throw new Error("Supply a complete Drive files.list JSON inventory");
const catalogPath = "data/songs.json";
const songs = JSON.parse(readFileSync(catalogPath, "utf8"));
const inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
if (!Array.isArray(inventory.files) || inventory.nextPageToken || inventory.incompleteSearch) {
	throw new Error("The Drive inventory must contain every page of file metadata");
}
const normalize = (title) => title.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const filesByTitle = new Map();
const songsByTitle = new Map();
for (const file of inventory.files) {
	if (typeof file.name !== "string" || !/\.pptx$/i.test(file.name) || !/^[\w-]+$/.test(file.id)) continue;
	const key = normalize(file.name.replace(/\.pptx$/i, ""));
	filesByTitle.set(key, [...(filesByTitle.get(key) ?? []), file]);
}
for (const song of songs) {
	const key = normalize(song.title);
	songsByTitle.set(key, (songsByTitle.get(key) ?? 0) + 1);
}
let matched = 0;
const used = new Set();
for (const song of songs) {
	const key = normalize(song.title);
	const candidates = filesByTitle.get(key) ?? [];
	if (candidates.length !== 1 || songsByTitle.get(key) !== 1) {
		console.log(`Unmatched or ambiguous: ${song.id} ${song.title} (${candidates.length} files)`);
		continue;
	}
	const file = candidates[0];
	const url = `https://drive.google.com/file/d/${file.id}/view`;
	if (song.presentationUrl && song.presentationUrl !== url) {
		console.log(`Existing link differs; review manually: ${song.id} ${song.title}`);
		continue;
	}
	song.presentationUrl = url;
	used.add(file.id);
	matched++;
}
for (const files of filesByTitle.values()) {
	for (const file of files) if (!used.has(file.id)) console.log(`Unused file: ${file.name}`);
}
const apply = process.argv.includes("--apply");
console.log(`${matched}/${songs.length} unique matches (${apply ? "applied" : "dry run"}).`);
if (apply) writeFileSync(catalogPath, JSON.stringify(songs, null, 2) + "\n");
