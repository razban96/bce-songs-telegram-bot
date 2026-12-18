export interface VerseEntry {
	text: string;
	url?: string;
}

export interface Song {
	id: string;
	title: string;
	presentationUrl?: string;
	tonality: string;
	verses: VerseEntry[];
	tags: string[];
}

export type WizardStep =
	| "idle"
	| "awaiting_custom_counts"
	| "choosing_mode"
	| "manual_morning"
	| "manual_afternoon"
	| "selecting_tags"
	| "review";

export type SelectionMode = "manual" | "tags" | "random";

export interface SelectedSong {
	song: Song;
	chosenVerse: VerseEntry;
}

export interface WizardSession {
	step: WizardStep;
	countsNonce?: string;
	mode: SelectionMode | null;
	morningCount: number;
	afternoonCount: number;
	/** Songs picked by hand in Mode 1; kept so "Regenerate" only re-rolls the auto-filled part. */
	morningPinned: SelectedSong[];
	afternoonPinned: SelectedSong[];
	/** Final (pinned + auto-filled) lists shown in the review step. */
	morningSongs: SelectedSong[];
	afternoonSongs: SelectedSong[];
	/** Normalized (lowercase, diacritic-free) tags chosen in Mode 2. */
	selectedTags: string[];
}

export interface HistoryEntry {
	/** ISO date (YYYY-MM-DD) of the Sunday the setlist was published for. */
	dateISO: string;
	songIds: string[];
}

export interface Env {
	BOT_KV: KVNamespace;
	/** Secret: Telegram bot token from @BotFather. */
	BOT_TOKEN: string;
	/** Secret (optional): value Telegram sends in X-Telegram-Bot-Api-Secret-Token. */
	WEBHOOK_SECRET?: string;
	/** JSON of getMe result; empty string makes grammY call getMe on cold start. */
	BOT_INFO: string;
	/** Management group chat id; empty string disables publishing. */
	TARGET_CHAT_ID: string;
	GITHUB_RAW_URL: string;
	DRIVE_FOLDER_ID?: string;
	DRIVE_API_KEY?: string;
}
