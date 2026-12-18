import { Api, Bot, BotConfig, Context, GrammyError, InlineKeyboard, InlineQueryResultBuilder, Keyboard, session, SessionFlavor } from "grammy";

type UserFromGetMe = NonNullable<BotConfig<Context>["botInfo"]>;
import { alphabeticalTags, buildTagIndex, normalizeText, searchSongs, TagInfo, topTags } from "./search";
import {
	canAddTonality,
	countTonalities,
	escapeHtml,
	formatSermonSchedule,
	formatSongTitle,
	MAX_PER_TONALITY,
	normalizeChosenVerse,
	pickRandomVerse,
	selectSongsConstrained,
	tonalityKey,
	upcomingSundayISO,
} from "./selector";
import { createKvSessionStorage, getHistory, getRecentSongIds, loadCatalog, recordPublishedSetlist } from "./storage";
import { Env, SelectedSong, Song, WizardSession } from "./types";
import { MAX_SONGS_PER_SERMON, parsePlanCounts, PLAN_COUNTS_PATH } from "./plan-counts";

export type BotContext = Context & SessionFlavor<WizardSession>;

export const DEFAULT_MORNING = 6;
export const DEFAULT_AFTERNOON = 7;
export const COOLDOWN_WEEKS = 3;
const DEFAULT_COUNTS_BUTTON = `Da, pastreaza ${DEFAULT_MORNING} / ${DEFAULT_AFTERNOON}`;
const TAGS_PER_PAGE = 16;
const TOP_TAGS = 10;

export function initialSession(): WizardSession {
	return {
		step: "idle",
		mode: null,
		morningCount: DEFAULT_MORNING,
		afternoonCount: DEFAULT_AFTERNOON,
		morningPinned: [],
		afternoonPinned: [],
		morningSongs: [],
		afternoonSongs: [],
		selectedTags: [],
	};
}

function parseBotInfo(raw: string): UserFromGetMe | undefined {
	if (!raw || !raw.trim()) return undefined;
	try {
		return JSON.parse(raw) as UserFromGetMe;
	} catch {
		console.warn("BOT_INFO is not valid JSON; falling back to getMe");
		return undefined;
	}
}

export function createBot(env: Env, workerOrigin: string): Bot<BotContext> {
	const bot = new Bot<BotContext>(env.BOT_TOKEN, { botInfo: parseBotInfo(env.BOT_INFO) });
	const storage = createKvSessionStorage(env.BOT_KV);

	// Real-time keystroke autocomplete. Registered BEFORE the session middleware and
	// reads the session read-only, so typing never triggers KV writes.
	bot.on("inline_query", async (ctx) => {
		const userId = ctx.from.id.toString();
		const [catalog, stored, recent] = await Promise.all([
			loadCatalog(env),
			storage.read(userId),
			getRecentSongIds(env.BOT_KV, COOLDOWN_WEEKS),
		]);
		const s = stored ?? initialSession();
		const excluded = new Set<string>([...s.morningPinned, ...s.afternoonPinned].map((x) => x.song.id));

		// Enforce the per-sermon tonality cap: hide songs whose key is already full.
		const current = s.step === "manual_afternoon" ? s.afternoonPinned : s.step === "manual_morning" ? s.morningPinned : [];
		const counts = countTonalities(current);
		const pool = catalog.filter((song) => (counts.get(tonalityKey(song.tonality)) ?? 0) < MAX_PER_TONALITY);

		const matches = searchSongs(pool, ctx.inlineQuery.query, excluded);
		const results = matches.map((song) => {
			const hints = [
				`Tag-uri: ${song.tags.join(", ") || "-"}`,
				`Versete: ${song.verses.length || "necompletat"}`,
			];
			if (recent.has(song.id)) hints.unshift("⟲ folosita recent");
			return InlineQueryResultBuilder.article(`pick:${song.id}`, `${song.title} (${song.tonality})`, {
				description: hints.join(" | "),
			}).text(`/pick ${song.id}`);
		});

		await ctx.answerInlineQuery(results, { cache_time: 0, is_personal: true });
	});

	bot.use(
		session({
			initial: initialSession,
			getSessionKey: (ctx) => ctx.from?.id.toString(),
			storage,
		}),
	);

	function privatePlanLink(ctx: BotContext) {
		return new InlineKeyboard().url("Introdu alt numar", `https://t.me/${ctx.me.username}?start=plan`);
	}

	async function startPlan(ctx: BotContext) {
		ctx.session = initialSession();
		const text = `Planificare cantari pentru duminica.\nPastrezi numarul implicit de cantari (${DEFAULT_MORNING} Dimineata / ${DEFAULT_AFTERNOON} Dupa-amiaza)?`;
		if (ctx.chat?.type === "private") {
			const formUrl = new URL(PLAN_COUNTS_PATH, workerOrigin);
			ctx.session.step = "awaiting_custom_counts";
			ctx.session.countsNonce = crypto.randomUUID();
			formUrl.searchParams.set("nonce", ctx.session.countsNonce);
			await ctx.reply(text, {
				reply_markup: new Keyboard()
					.text(DEFAULT_COUNTS_BUTTON)
					.row()
					.webApp("Introdu alt numar", formUrl.href)
					.resized()
					.oneTime(),
			});
			return;
		}
		await ctx.reply(text, {
			reply_markup: new InlineKeyboard()
				.text(DEFAULT_COUNTS_BUTTON, "counts:default")
				.row()
				.append(privatePlanLink(ctx)),
		});
	}

	bot.command("start", async (ctx, next) => {
		if (ctx.chat.type === "private" && ctx.match === "plan") return startPlan(ctx);
		await next();
	});

	bot.command(["start", "help"], async (ctx) => {
		await ctx.reply(
			"<b>BCE Cantari &amp; Versete</b>\n" +
				"/plan - Porneste selectia cantarilor pentru duminica\n" +
				"/random - Genereaza rapid un playlist aleatoriu (6 / 7)\n" +
				"/status - Afiseaza starea bazei de date de cantari\n" +
				"/cancel - Anuleaza sesiunea curenta\n" +
				"/chatid - Afiseaza ID-ul acestui chat\n\n" +
				`Reguli: maxim ${MAX_PER_TONALITY} cantari in aceeasi tonalitate pe serviciu, ` +
				"fara repetari in aceeasi zi, verset ales aleatoriu pentru fiecare cantare.",
			{ parse_mode: "HTML" },
		);
	});

	bot.command("plan", startPlan);

	bot.command("random", async (ctx) => {
		ctx.session = { ...initialSession(), mode: "random" };
		await finalizeGeneration(ctx, env, false);
	});

	bot.command("cancel", async (ctx) => {
		ctx.session = initialSession();
		await ctx.reply("Sesiunea a fost anulata. Foloseste /plan pentru a incepe din nou.", {
			...(ctx.chat.type === "private" ? { reply_markup: { remove_keyboard: true } } : {}),
		});
	});

	bot.command("chatid", async (ctx) => {
		await ctx.reply(`ID-ul acestui chat: <code>${ctx.chat.id}</code> (tip: ${ctx.chat.type})`, { parse_mode: "HTML" });
	});

	bot.command("status", async (ctx) => {
		const [catalog, history] = await Promise.all([loadCatalog(env), getHistory(env.BOT_KV)]);
		const tonalities = new Set(catalog.map((s) => tonalityKey(s.tonality)));
		const noVerses = catalog.filter((s) => s.verses.length === 0).length;
		const missingPresentations = catalog.filter((s) => !s.presentationUrl);
		const missingTitleList = missingPresentations.slice(0, 10).map((s) => escapeHtml(s.title)).join(", ");
		const last = history.at(-1);
		await ctx.reply(
			`<b>Baza de date</b>\n` +
				`Cantari: ${catalog.length} (${noVerses} fara versete)\n` +
				`Prezentari PowerPoint: ${catalog.length - missingPresentations.length}/${catalog.length}\n` +
				(missingPresentations.length ? `Fara prezentare: ${missingTitleList}${missingPresentations.length > 10 ? ` (+${missingPresentations.length - 10})` : ""}\n` : "") +
				`Tonalitati distincte: ${tonalities.size}\n` +
				`Tag-uri distincte: ${buildTagIndex(catalog).length}\n` +
				`Maxim pe tonalitate / serviciu: ${MAX_PER_TONALITY}\n` +
				`Pauza dupa folosire: ${COOLDOWN_WEEKS} saptamani\n` +
				`Ultima lista trimisa: ${last ? `${last.dateISO} (${last.songIds.length} cantari)` : "niciuna"}\n` +
				`Grup echipa: ${env.TARGET_CHAT_ID ? "configurat" : "neconfigurat"}`,
			{ parse_mode: "HTML" },
		);
	});

	bot.callbackQuery("counts:default", async (ctx) => {
		ctx.session = { ...initialSession(), step: "choosing_mode" };
		await ctx.answerCallbackQuery();
		await promptSelectionMode(ctx, true);
	});

	bot.callbackQuery("counts:custom", async (ctx) => {
		await ctx.answerCallbackQuery();
		if (ctx.chat?.type === "private") return startPlan(ctx);
		await ctx.reply("Deschide conversatia privata cu botul pentru a alege numarul de cantari.", {
			reply_markup: privatePlanLink(ctx),
		});
	});

	async function chooseCounts(ctx: BotContext, morning: number, afternoon: number) {
		ctx.session = { ...initialSession(), step: "choosing_mode", morningCount: morning, afternoonCount: afternoon };
		await ctx.reply("Numarul de cantari a fost salvat.", { reply_markup: { remove_keyboard: true } });
		await promptSelectionMode(ctx, false);
	}

	bot.hears(DEFAULT_COUNTS_BUTTON, async (ctx, next) => {
		if (ctx.chat.type !== "private" || ctx.session.step !== "awaiting_custom_counts" || !ctx.session.countsNonce) return next();
		await chooseCounts(ctx, DEFAULT_MORNING, DEFAULT_AFTERNOON);
	});

	bot.on("message:web_app_data", async (ctx) => {
		if (ctx.chat.type !== "private") return;
		const counts = parsePlanCounts(ctx.message.web_app_data.data);
		if (ctx.session.step !== "awaiting_custom_counts" || !ctx.session.countsNonce) {
			await ctx.reply("Formularul nu mai este activ. Foloseste /plan pentru a incepe din nou.");
			return;
		}
		if (!counts || counts.nonce !== ctx.session.countsNonce) {
			await ctx.reply(`Redeschide formularul din meniul curent si introdu doua numere intregi intre 1 si ${MAX_SONGS_PER_SERMON}.`);
			return;
		}
		await chooseCounts(ctx, counts.morning, counts.afternoon);
	});

	// Handle tag text entry
	bot.on("message:text", async (ctx, next) => {
		const text = ctx.message.text.trim();
		if (text.startsWith("/")) return next();

		if (ctx.session.step === "selecting_tags") {
			const index = buildTagIndex(await loadCatalog(env));
			const known = new Set(index.map((t) => t.key));
			const incoming = text.split(",").map(normalizeText).filter(Boolean);
			const accepted = incoming.filter((t) => known.has(t));
			const unknown = incoming.filter((t) => !known.has(t));
			ctx.session.selectedTags = Array.from(new Set([...ctx.session.selectedTags, ...accepted]));
			if (unknown.length > 0) {
				await ctx.reply(`Tag-uri necunoscute (ignorate): ${escapeHtml(unknown.join(", "))}`, { parse_mode: "HTML" });
			}
			await renderTagSelector(ctx, env, 0, false);
			return;
		}

		await next();
	});

	// Mode 1: Manual search via real-time inline autocomplete
	bot.callbackQuery("mode:1", async (ctx) => {
		ctx.session.mode = "manual";
		ctx.session.step = "manual_morning";
		ctx.session.morningPinned = [];
		ctx.session.afternoonPinned = [];
		ctx.session.selectedTags = [];
		await ctx.answerCallbackQuery();
		await renderManualPicker(ctx, true);
	});

	// Intercept song picked from autocomplete popup
	bot.hears(/^\/pick(?:@\w+)?\s+([A-Za-z0-9_-]+)/, async (ctx) => {
		const step = ctx.session.step;
		if (step !== "manual_morning" && step !== "manual_afternoon") {
			await ctx.reply("Porneste /plan si alege «Cautare manuala» pentru a adauga cantari.");
			return;
		}
		const songId = ctx.match[1];
		const catalog = await loadCatalog(env);
		const song = catalog.find((s) => s.id === songId);
		if (!song) {
			await ctx.reply("Cantarea nu a fost gasita in baza de date.");
			return;
		}

		const all = [...ctx.session.morningPinned, ...ctx.session.afternoonPinned];
		if (all.some((x) => x.song.id === song.id)) {
			await ctx.reply(`«${song.title}» este deja in lista de azi.`);
			return;
		}

		const isMorning = step === "manual_morning";
		const list = isMorning ? ctx.session.morningPinned : ctx.session.afternoonPinned;
		if (!canAddTonality(list, song.tonality)) {
			await ctx.reply(
				`Nu se poate adauga «${song.title}»: tonalitatea ${song.tonality} apare deja de ${MAX_PER_TONALITY} ori in acest serviciu.`,
			);
			return;
		}

		list.push({ song, chosenVerse: pickRandomVerse(song) });
		// Keep the chat tidy: remove the "/pick <id>" message (ignored if not permitted).
		await ctx.deleteMessage().catch(() => undefined);

		if (isMorning && list.length >= ctx.session.morningCount) {
			ctx.session.step = "manual_afternoon";
		} else if (!isMorning && list.length >= ctx.session.afternoonCount) {
			await finalizeGeneration(ctx, env, false);
			return;
		}
		await renderManualPicker(ctx, false);
	});

	bot.callbackQuery("manual:next_afternoon", async (ctx) => {
		ctx.session.step = "manual_afternoon";
		await ctx.answerCallbackQuery();
		await renderManualPicker(ctx, true);
	});

	bot.callbackQuery("manual:back_morning", async (ctx) => {
		ctx.session.step = "manual_morning";
		await ctx.answerCallbackQuery();
		await renderManualPicker(ctx, true);
	});

	bot.callbackQuery("manual:undo", async (ctx) => {
		const list = ctx.session.step === "manual_afternoon" ? ctx.session.afternoonPinned : ctx.session.morningPinned;
		const removed = list.pop();
		await ctx.answerCallbackQuery(removed ? `Scos: ${removed.song.title}` : "Lista este goala");
		await renderManualPicker(ctx, true);
	});

	bot.callbackQuery("manual:fill_rest", async (ctx) => {
		await ctx.answerCallbackQuery();
		await finalizeGeneration(ctx, env, true);
	});

	// Mode 2: Tag-prioritized randomization
	bot.callbackQuery("mode:2", async (ctx) => {
		ctx.session.mode = "tags";
		ctx.session.step = "selecting_tags";
		ctx.session.selectedTags = [];
		ctx.session.morningPinned = [];
		ctx.session.afternoonPinned = [];
		await ctx.answerCallbackQuery();
		await renderTagSelector(ctx, env, 0, true);
	});

	bot.callbackQuery(/^tag:i:(\d+):(\d+)$/, async (ctx) => {
		const page = Number(ctx.match[1]);
		const tag = alphabeticalTags(buildTagIndex(await loadCatalog(env)))[Number(ctx.match[2])];
		if (tag) {
			const set = new Set(ctx.session.selectedTags);
			if (set.has(tag.key)) set.delete(tag.key);
			else set.add(tag.key);
			ctx.session.selectedTags = Array.from(set);
		}
		ctx.session.step = "selecting_tags";
		await ctx.answerCallbackQuery();
		await renderTagSelector(ctx, env, page, true);
	});

	bot.callbackQuery(/^tag:p:(\d+)$/, async (ctx) => {
		await ctx.answerCallbackQuery();
		await renderTagSelector(ctx, env, Number(ctx.match[1]), true);
	});

	bot.callbackQuery("tags:clear", async (ctx) => {
		ctx.session.selectedTags = [];
		await ctx.answerCallbackQuery("Tag-uri sterse");
		await renderTagSelector(ctx, env, 0, true);
	});

	bot.callbackQuery("tags:type", async (ctx) => {
		ctx.session.step = "selecting_tags";
		await ctx.answerCallbackQuery();
		await ctx.reply("Scrie tag-urile separate prin virgula (ex: <code>har, cruce, iertare</code>):", {
			parse_mode: "HTML",
			reply_markup: { force_reply: true, selective: true, input_field_placeholder: "har, cruce" },
		});
	});

	bot.callbackQuery("tags:generate", async (ctx) => {
		await ctx.answerCallbackQuery();
		await finalizeGeneration(ctx, env, true);
	});

	// Mode 3: Pure constrained randomization
	bot.callbackQuery("mode:3", async (ctx) => {
		ctx.session.mode = "random";
		ctx.session.selectedTags = [];
		ctx.session.morningPinned = [];
		ctx.session.afternoonPinned = [];
		await ctx.answerCallbackQuery();
		await finalizeGeneration(ctx, env, true);
	});

	// Review actions
	bot.callbackQuery("review:regen", async (ctx) => {
		await ctx.answerCallbackQuery("Regenerez...");
		await finalizeGeneration(ctx, env, true);
	});

	bot.callbackQuery("review:verses", async (ctx) => {
		const reroll = (items: SelectedSong[]) => items.map((i) => ({ song: i.song, chosenVerse: pickRandomVerse(i.song) }));
		ctx.session.morningSongs = reroll(ctx.session.morningSongs);
		ctx.session.afternoonSongs = reroll(ctx.session.afternoonSongs);
		await ctx.answerCallbackQuery("Versete noi alese");
		await renderReview(ctx, true, []);
	});

	// Publish final schedule to management group
	bot.callbackQuery("publish:group", async (ctx) => {
		const { morningSongs, afternoonSongs } = ctx.session;
		if (morningSongs.length === 0 && afternoonSongs.length === 0) {
			await ctx.answerCallbackQuery({ text: "Nu exista o lista generata. Porneste /plan.", show_alert: true });
			return;
		}
		if (!env.TARGET_CHAT_ID) {
			await ctx.answerCallbackQuery({
				text: "Grupul echipei nu este configurat inca (TARGET_CHAT_ID). Trimite /chatid in grup si configureaza ID-ul.",
				show_alert: true,
			});
			return;
		}
		if (!(await isGroupMember(ctx.api, env.TARGET_CHAT_ID, ctx.from.id))) {
			await ctx.answerCallbackQuery({
				text: "Doar membrii grupului echipei pot trimite lista.",
				show_alert: true,
			});
			return;
		}

		const sunday = upcomingSundayISO();
		const text = formatSermonSchedule(morningSongs, afternoonSongs, sunday);
		await ctx.api.sendMessage(env.TARGET_CHAT_ID, text, {
			parse_mode: "HTML",
			link_preview_options: { is_disabled: true },
		});
		await recordPublishedSetlist(env.BOT_KV, [...morningSongs, ...afternoonSongs].map((s) => s.song.id), sunday);
		ctx.session.step = "idle";
		await ctx.answerCallbackQuery("Lista a fost trimisa pe grup!");
		await safeEdit(ctx, `${text}\n\n<i>Trimis in grupul echipei.</i>`);
	});

	bot.catch((err) => {
		console.error(`Error while handling update ${err.ctx.update.update_id}:`, err.error);
	});

	return bot;
}

export async function isGroupMember(api: Api, chatId: string, userId: number): Promise<boolean> {
	try {
		const member = await api.getChatMember(chatId, userId);
		if (member.status === "creator" || member.status === "administrator" || member.status === "member") return true;
		return member.status === "restricted" && member.is_member;
	} catch (err) {
		console.warn("getChatMember failed", err);
		return false;
	}
}

/** Edits the callback's message when possible, otherwise sends a new message. */
async function show(
	ctx: BotContext,
	text: string,
	keyboard: InlineKeyboard | undefined,
	preferEdit: boolean,
): Promise<void> {
	const options = {
		parse_mode: "HTML" as const,
		reply_markup: keyboard,
		link_preview_options: { is_disabled: true },
	};
	if (preferEdit && ctx.callbackQuery?.message) {
		try {
			await ctx.editMessageText(text, options);
			return;
		} catch (err) {
			if (err instanceof GrammyError && err.description.includes("message is not modified")) return;
			// e.g. message too old to edit: fall through and send a new one
		}
	}
	await ctx.reply(text, options);
}

async function safeEdit(ctx: BotContext, text: string): Promise<void> {
	await show(ctx, text, undefined, true);
}

async function promptSelectionMode(ctx: BotContext, preferEdit: boolean): Promise<void> {
	const msg =
		`Configurat: <b>${ctx.session.morningCount} Dimineata</b> / <b>${ctx.session.afternoonCount} Dupa-amiaza</b>.\n` +
		`Alege metoda de selectie:`;
	const kb = new InlineKeyboard()
		.text("1. Cautare manuala (Autocomplete)", "mode:1")
		.row()
		.text("2. Randomizare prioritizata pe Tag-uri", "mode:2")
		.row()
		.text("3. Randomizare pura", "mode:3");
	await show(ctx, msg, kb, preferEdit);
}

function describeTonalities(items: SelectedSong[]): string {
	const counts = countTonalities(items);
	if (counts.size === 0) return "";
	const parts = [...counts.entries()].map(([k, n]) => `${escapeHtml(k)}×${n}${n >= MAX_PER_TONALITY ? " (plin)" : ""}`);
	return `\n<i>Tonalitati: ${parts.join(", ")}</i>`;
}

async function renderManualPicker(ctx: BotContext, preferEdit: boolean): Promise<void> {
	const isMorning = ctx.session.step === "manual_morning";
	const currentList = isMorning ? ctx.session.morningPinned : ctx.session.afternoonPinned;
	const target = isMorning ? ctx.session.morningCount : ctx.session.afternoonCount;
	const label = isMorning ? "Dimineata" : "Dupa-amiaza";

	const listText =
		currentList.length > 0
			? currentList.map((s, i) => `${i + 1}. ${formatSongTitle(s.song)} (${escapeHtml(s.song.tonality)})`).join("\n")
			: "Nicio cantare selectata inca.";

	const kb = new InlineKeyboard().switchInlineCurrent(`🔎 Cauta cantare (${label})`, "").row();
	if (currentList.length > 0) kb.text("↩ Sterge ultima", "manual:undo").row();
	if (isMorning) kb.text("Treci la Dupa-amiaza ->", "manual:next_afternoon").row();
	else kb.text("<- Inapoi la Dimineata", "manual:back_morning").row();
	kb.text("Completeaza restul aleatoriu", "manual:fill_rest");

	const text =
		`<b>Selectie Manuala — ${label} (${currentList.length}/${target})</b>\n${listText}` +
		describeTonalities(currentList) +
		`\n\nApasa «Cauta cantare» si scrie titlul, numarul sau un tag.`;
	await show(ctx, text, kb, preferEdit);
}

async function renderTagSelector(ctx: BotContext, env: Env, page: number, preferEdit: boolean): Promise<void> {
	const index = buildTagIndex(await loadCatalog(env));
	const alpha = alphabeticalTags(index);
	const alphaPos = new Map(alpha.map((t, i) => [t.key, i]));
	const selected = new Set(ctx.session.selectedTags);
	const totalPages = Math.max(1, Math.ceil(alpha.length / TAGS_PER_PAGE));
	const safePage = Math.min(Math.max(0, page), totalPages);

	const shown: TagInfo[] =
		safePage === 0 ? topTags(index, TOP_TAGS) : alpha.slice((safePage - 1) * TAGS_PER_PAGE, safePage * TAGS_PER_PAGE);

	const kb = new InlineKeyboard();
	shown.forEach((tag, idx) => {
		const active = selected.has(tag.key);
		kb.text(`${active ? "✅ " : ""}${tag.label} (${tag.count})`, `tag:i:${safePage}:${alphaPos.get(tag.key)}`);
		if (idx % 2 === 1) kb.row();
	});
	kb.row();
	if (safePage === 0) {
		kb.text("Toate tag-urile (A-Z) ->", "tag:p:1").row();
	} else {
		kb.text(safePage === 1 ? "<- Populare" : "<-", `tag:p:${safePage - 1}`);
		kb.text(`${safePage}/${totalPages}`, `tag:p:${safePage}`);
		if (safePage < totalPages) kb.text("->", `tag:p:${safePage + 1}`);
		kb.row();
	}
	kb.text("✍ Scrie tag-uri", "tags:type");
	if (selected.size > 0) kb.text("Sterge tot", "tags:clear");
	kb.row().text("Genereaza Playlist ->", "tags:generate");

	const labels = new Map(index.map((t) => [t.key, t.label]));
	const selectedText =
		selected.size > 0 ? [...selected].map((k) => escapeHtml(labels.get(k) ?? k)).join(", ") : "niciunul";
	const text =
		`<b>Selectie pe Tag-uri</b>${safePage === 0 ? " — cele mai folosite" : ` — A-Z (pagina ${safePage}/${totalPages})`}\n` +
		`Apasa pe tag-uri sau foloseste «Scrie tag-uri». Cantarile cu cele mai multe tag-uri potrivite au prioritate.\n` +
		`Tag-uri active: <code>${selectedText}</code>`;
	await show(ctx, text, kb, preferEdit);
}

async function finalizeGeneration(ctx: BotContext, env: Env, preferEdit: boolean): Promise<void> {
	const catalog = await loadCatalog(env);
	const cooldownIds = await getRecentSongIds(env.BOT_KV, COOLDOWN_WEEKS);
	const s = ctx.session;

	// Manual picks may be stale if songs.json changed; refresh them from the catalog.
	const byId = new Map<string, Song>(catalog.map((song) => [song.id, song]));
	const refresh = (items: SelectedSong[]) =>
		items
			.filter((i) => byId.has(i.song.id))
			.map((i) => ({ song: byId.get(i.song.id)!, chosenVerse: normalizeChosenVerse(i.chosenVerse) }));
	s.morningPinned = refresh(s.morningPinned);
	s.afternoonPinned = refresh(s.afternoonPinned);

	const morning = selectSongsConstrained({
		catalog,
		targetCount: s.morningCount,
		existingSelection: s.morningPinned,
		globallyExcludedIds: new Set(s.afternoonPinned.map((x) => x.song.id)),
		softExcludedIds: cooldownIds,
		preferredTags: s.selectedTags,
	});

	const afternoon = selectSongsConstrained({
		catalog,
		targetCount: s.afternoonCount,
		existingSelection: s.afternoonPinned,
		globallyExcludedIds: new Set(morning.map((m) => m.song.id)),
		softExcludedIds: cooldownIds,
		preferredTags: s.selectedTags,
	});

	s.morningSongs = morning;
	s.afternoonSongs = afternoon;
	s.step = "review";

	const warnings: string[] = [];
	if (morning.length < s.morningCount) warnings.push(`Dimineata: doar ${morning.length}/${s.morningCount} cantari posibile.`);
	if (afternoon.length < s.afternoonCount)
		warnings.push(`Dupa-amiaza: doar ${afternoon.length}/${s.afternoonCount} cantari posibile.`);
	await renderReview(ctx, preferEdit, warnings);
}

async function renderReview(ctx: BotContext, preferEdit: boolean, warnings: string[]): Promise<void> {
	const s = ctx.session;
	const modeLabel = s.mode === "manual" ? "manual + aleatoriu" : s.mode === "tags" ? "prioritate pe tag-uri" : "aleatoriu";
	const preview =
		formatSermonSchedule(s.morningSongs, s.afternoonSongs) +
		`\n\n<i>Mod: ${modeLabel}. Max ${MAX_PER_TONALITY} cantari / tonalitate / serviciu.</i>` +
		(warnings.length ? `\n⚠ ${escapeHtml(warnings.join(" "))}` : "");
	const kb = new InlineKeyboard()
		.text("📤 Trimite in Grup", "publish:group")
		.row()
		.text("🔄 Regenereaza", "review:regen")
		.text("📖 Alte versete", "review:verses");
	await show(ctx, preview, kb, preferEdit);
}
