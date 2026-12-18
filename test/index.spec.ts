import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import catalogJson from "../data/songs.json";
import { createBot } from "../src/bot";
import worker from "../src/index";
import { PLAN_COUNTS_PATH } from "../src/plan-counts";
import { CATALOG_KEY, clearCatalogMemoryCache, HISTORY_KEY } from "../src/storage";
import { Env } from "../src/types";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

const BOT_INFO = JSON.stringify({
	id: 999999,
	is_bot: true,
	first_name: "BCE Songs Test",
	username: "bce_test_bot",
	can_join_groups: true,
	can_read_all_group_messages: false,
	supports_inline_queries: true,
});

function testEnv(overrides: Partial<Env> = {}): Env {
	return {
		BOT_KV: env.BOT_KV,
		BOT_TOKEN: "123:test-token",
		BOT_INFO,
		TARGET_CHAT_ID: "-1001234567890",
		GITHUB_RAW_URL: "https://example.invalid/songs.json",
		...overrides,
	};
}

interface TelegramCall {
	method: string;
	payload: Record<string, unknown>;
}

function makeBotHarness(overrides: Partial<Env> = {}, memberStatus = "member") {
	const calls: TelegramCall[] = [];
	const bot = createBot(testEnv(overrides), "https://example.com");
	bot.api.config.use(async (_prev, method, payload) => {
		calls.push({ method, payload: payload as Record<string, unknown> });
		if (method === "getChatMember") {
			return { ok: true, result: { status: memberStatus, user: { id: 42, is_bot: false, first_name: "Ana" } } } as never;
		}
		if (method === "answerInlineQuery" || method === "answerCallbackQuery" || method === "deleteMessage") {
			return { ok: true, result: true } as never;
		}
		return {
			ok: true,
			result: { message_id: calls.length, date: 1700000000, chat: { id: 42, type: "private" }, text: "ok" },
		} as never;
	});
	return { bot, calls };
}

let nextUpdateId = 1;
const user = { id: 42, is_bot: false, first_name: "Ana" };
const privateChat = { id: 42, type: "private" as const, first_name: "Ana" };

function textUpdate(text: string) {
	return {
		update_id: nextUpdateId++,
		message: {
			message_id: nextUpdateId,
			date: 1700000000,
			chat: privateChat,
			from: user,
			text,
			entities: text.startsWith("/") ? [{ offset: 0, length: text.split(/\s+/)[0].length, type: "bot_command" as const }] : undefined,
		},
	};
}

function callbackUpdate(data: string) {
	return {
		update_id: nextUpdateId++,
		callback_query: {
			id: `cb-${nextUpdateId}`,
			from: user,
			chat_instance: "inst",
			data,
			message: { message_id: 1, date: 1700000000, chat: privateChat, text: "prev" },
		},
	};
}

function webAppUpdate(data: string) {
	return {
		update_id: nextUpdateId++,
		message: {
			message_id: nextUpdateId,
			date: 1700000000,
			chat: privateChat,
			from: user,
			web_app_data: { data, button_text: "Introdu alt numar" },
		},
	};
}

function inlineUpdate(query: string) {
	return {
		update_id: nextUpdateId++,
		inline_query: { id: `iq-${nextUpdateId}`, from: user, query, offset: "" },
	};
}

beforeEach(async () => {
	clearCatalogMemoryCache();
	await env.BOT_KV.put(CATALOG_KEY, JSON.stringify(catalogJson));
	await env.BOT_KV.delete("session:42");
	await env.BOT_KV.delete(HISTORY_KEY);
});

describe("worker HTTP entrypoint", () => {
	it("responds to GET health checks", async () => {
		const ctx = createExecutionContext();
		const res = await worker.fetch(new IncomingRequest("https://example.com/"), testEnv(), ctx);
		await waitOnExecutionContext(ctx);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("BCE Songs Bot Active");
	});

	it("serves the two-field Telegram Mini App", async () => {
		const ctx = createExecutionContext();
		const res = await worker.fetch(new IncomingRequest(`https://example.com${PLAN_COUNTS_PATH}`), testEnv(), ctx);
		await waitOnExecutionContext(ctx);
		expect(res.headers.get("content-type")).toContain("text/html");
		const page = await res.text();
		expect(page).toContain('name="morning" inputmode="numeric"');
		expect(page).toContain('name="afternoon" inputmode="numeric"');
		expect(page).toContain("app.sendData(");
	});

	it("rejects POST requests with a wrong webhook secret", async () => {
		const ctx = createExecutionContext();
		const req = new IncomingRequest("https://example.com/", {
			method: "POST",
			headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "wrong" },
			body: JSON.stringify(textUpdate("/start")),
		});
		const res = await worker.fetch(req, testEnv({ WEBHOOK_SECRET: "expected-secret" }), ctx);
		await waitOnExecutionContext(ctx);
		expect(res.status).toBe(401);
	});
});

describe("bot flows", () => {
	it("accepts only current, valid custom counts from Telegram and generates the requested setlist", async () => {
		const { bot, calls } = makeBotHarness();
		await bot.handleUpdate(textUpdate("/start plan"));
		const markup = calls.at(-1)?.payload.reply_markup as { keyboard: Array<Array<{ web_app?: { url: string } }>> };
		const url = new URL(markup.keyboard[1][0].web_app!.url);
		expect(url.origin).toBe("https://example.com");
		expect(url.pathname).toBe(PLAN_COUNTS_PATH);
		const nonce = url.searchParams.get("nonce");
		expect(nonce).toBeTruthy();

		await bot.handleUpdate(textUpdate("5 6"));
		for (const values of [
			{ nonce, morning: 0, afternoon: 6 },
			{ nonce, morning: 5, afternoon: -1 },
			{ nonce, morning: 5.5, afternoon: 6 },
			{ nonce, morning: 5, afternoon: 16 },
			{ nonce, morning: "5", afternoon: 6 },
			{ nonce: "old-form", morning: 5, afternoon: 6 },
		]) {
			await bot.handleUpdate(webAppUpdate(JSON.stringify(values)));
		}
		expect(await env.BOT_KV.get("session:42", "json")).toMatchObject({
			step: "awaiting_custom_counts", morningCount: 6, afternoonCount: 7,
		});

		const submitted = JSON.stringify({ nonce, morning: 5, afternoon: 6 });
		await bot.handleUpdate(webAppUpdate(submitted));
		expect(calls.at(-2)?.payload.reply_markup).toEqual({ remove_keyboard: true });
		expect(calls.at(-1)?.payload.text).toContain("5 Dimineata</b> / <b>6 Dupa-amiaza");
		await bot.handleUpdate(callbackUpdate("mode:3"));
		await bot.handleUpdate(webAppUpdate(submitted));
		const session = await env.BOT_KV.get<{ step: string; morningSongs: unknown[]; afternoonSongs: unknown[] }>("session:42", "json");
		expect(session?.step).toBe("review");
		expect(session?.morningSongs).toHaveLength(5);
		expect(session?.afternoonSongs).toHaveLength(6);
	});

	it("still lets private chats accept the default counts from the planning keyboard", async () => {
		const { bot, calls } = makeBotHarness();
		await bot.handleUpdate(textUpdate("/plan"));
		await bot.handleUpdate(textUpdate("Da, pastreaza 6 / 7"));
		expect(calls.at(-1)?.payload.text).toContain("6 Dimineata</b> / <b>7 Dupa-amiaza");
	});

	it("answers inline_query with cache_time=0 and is_personal=true (CHK-04) and enforces the 5-per-tonality cap in manual mode", async () => {
		const { bot, calls } = makeBotHarness();
		await bot.handleUpdate(textUpdate("/plan"));
		await bot.handleUpdate(callbackUpdate("counts:default"));
		await bot.handleUpdate(callbackUpdate("mode:1"));

		// Pick 5 songs in "Do"
		const doSongs = catalogJson.filter((s) => s.tonality === "Do").slice(0, 6);
		for (const s of doSongs.slice(0, 5)) {
			await bot.handleUpdate(textUpdate(`/pick ${s.id}`));
		}

		// Inline autocomplete must hide the 6th "Do" song because "Do" already has 5 picks
		calls.length = 0;
		await bot.handleUpdate(inlineUpdate(doSongs[5].title));
		const inlineAnswer = calls.find((c) => c.method === "answerInlineQuery");
		expect(inlineAnswer).toBeDefined();
		expect(inlineAnswer!.payload.cache_time).toBe(0);
		expect(inlineAnswer!.payload.is_personal).toBe(true);
		const resultIds = (inlineAnswer!.payload.results as Array<{ id: string }>).map((r) => r.id);
		expect(resultIds).not.toContain(`pick:${doSongs[5].id}`);

		// Direct /pick of the 6th "Do" song is refused
		calls.length = 0;
		await bot.handleUpdate(textUpdate(`/pick ${doSongs[5].id}`));
		const reply = calls.find((c) => c.method === "sendMessage");
		expect(String(reply?.payload.text)).toContain("apare deja de 5 ori");

		// A "do" (minor) song IS still allowed because uppercase=major and lowercase=minor
		const minorDo = catalogJson.find((s) => s.tonality === "do")!;
		await bot.handleUpdate(textUpdate(`/pick ${minorDo.id}`));
		// That completes morning (6/6), advancing to afternoon
		const session = await env.BOT_KV.get<{ step: string; morningPinned: unknown[] }>("session:42", "json");
		expect(session?.step).toBe("manual_afternoon");
		expect(session?.morningPinned).toHaveLength(6);
	});

	it("generates a setlist in Mode 3 and allows only group members to publish", async () => {
		const nonMember = makeBotHarness({}, "left");
		await nonMember.bot.handleUpdate(textUpdate("/random"));
		const preview = nonMember.calls.find((c) => c.method === "sendMessage");
		expect(preview?.payload.link_preview_options).toEqual({ is_disabled: true });
		expect(String(preview?.payload.text)).toMatch(/<a href="https:\/\/www\.bible\.com\/ro\/bible\/3914\/[^"]+">/);

		nonMember.calls.length = 0;
		await nonMember.bot.handleUpdate(callbackUpdate("publish:group"));
		expect(nonMember.calls.some((c) => c.method === "sendMessage")).toBe(false);
		const denied = nonMember.calls.find((c) => c.method === "answerCallbackQuery");
		expect(String(denied?.payload.text)).toContain("Doar membrii");

		const member = makeBotHarness({}, "member");
		member.calls.length = 0;
		await member.bot.handleUpdate(callbackUpdate("publish:group"));
		const sent = member.calls.find((c) => c.method === "sendMessage");
		expect(sent?.payload.chat_id).toBe("-1001234567890");
		expect(sent?.payload.link_preview_options).toEqual({ is_disabled: true });
		expect(String(sent?.payload.text)).toMatch(/<a href="https:\/\/www\.bible\.com\/ro\/bible\/3914\/[^"]+">/);
		const history = await env.BOT_KV.get<Array<{ songIds: string[] }>>(HISTORY_KEY, "json");
		expect(history).toHaveLength(1);
		expect(history![0].songIds).toHaveLength(13);
	});

	it("shows a helpful alert when TARGET_CHAT_ID is not configured yet", async () => {
		const { bot, calls } = makeBotHarness({ TARGET_CHAT_ID: "" });
		await bot.handleUpdate(textUpdate("/random"));
		calls.length = 0;
		await bot.handleUpdate(callbackUpdate("publish:group"));
		const alert = calls.find((c) => c.method === "answerCallbackQuery");
		expect(String(alert?.payload.text)).toContain("TARGET_CHAT_ID");
		expect(calls.some((c) => c.method === "sendMessage")).toBe(false);
	});

	it("re-rolls auto-filled songs on Regenerate while preserving manual picks", async () => {
		const { bot } = makeBotHarness();
		await bot.handleUpdate(textUpdate("/plan"));
		await bot.handleUpdate(callbackUpdate("counts:default"));
		await bot.handleUpdate(callbackUpdate("mode:1"));
		await bot.handleUpdate(textUpdate("/pick 001"));
		await bot.handleUpdate(callbackUpdate("manual:fill_rest"));

		const first = await env.BOT_KV.get<{ morningSongs: Array<{ song: { id: string } }> }>("session:42", "json");
		expect(first!.morningSongs[0].song.id).toBe("001");
		expect(first!.morningSongs).toHaveLength(6);

		await bot.handleUpdate(callbackUpdate("review:regen"));
		const second = await env.BOT_KV.get<{ morningSongs: Array<{ song: { id: string } }> }>("session:42", "json");
		expect(second!.morningSongs[0].song.id).toBe("001");
		expect(second!.morningSongs).toHaveLength(6);
		// Very high probability that the 5 auto-filled songs are not identical
		expect(second!.morningSongs.map((s) => s.song.id)).not.toEqual(first!.morningSongs.map((s) => s.song.id));
	});

	it("supports Mode 2 tag toggles and /chatid + /status", async () => {
		const { bot, calls } = makeBotHarness();
		await bot.handleUpdate(textUpdate("/chatid"));
		expect(String(calls.at(-1)?.payload.text)).toContain("42");

		await bot.handleUpdate(textUpdate("/status"));
		expect(String(calls.at(-1)?.payload.text)).toContain("463");

		await bot.handleUpdate(textUpdate("/plan"));
		await bot.handleUpdate(callbackUpdate("counts:default"));
		await bot.handleUpdate(callbackUpdate("mode:2"));
		// Browse A-Z page 1 and toggle tag index 0
		await bot.handleUpdate(callbackUpdate("tag:p:1"));
		await bot.handleUpdate(callbackUpdate("tag:i:1:0"));
		await bot.handleUpdate(callbackUpdate("tags:generate"));
		const session = await env.BOT_KV.get<{ step: string; morningSongs: unknown[]; afternoonSongs: unknown[] }>(
			"session:42",
			"json",
		);
		expect(session?.step).toBe("review");
		expect(session?.morningSongs).toHaveLength(6);
		expect(session?.afternoonSongs).toHaveLength(7);
	});

	it("publishes corrected EDC100 links for both plain references and old URLs in KV sessions", async () => {
		await env.BOT_KV.put(
			"session:42",
			JSON.stringify({
				step: "review",
				mode: "random",
				morningCount: 1,
				afternoonCount: 1,
				morningPinned: [],
				afternoonPinned: [],
				morningSongs: [{ song: catalogJson[0], chosenVerse: "Ps. 103:1-2" }],
				afternoonSongs: [{
					song: catalogJson[1],
					chosenVerse: { text: "Luca 12:35-38", url: "https://www.bible.com/ro/bible/3547/LUK.12.35-38.EDC100" },
				}],
				selectedTags: [],
			}),
		);
		const { bot, calls } = makeBotHarness({}, "member");
		await bot.handleUpdate(callbackUpdate("publish:group"));
		const sent = calls.find((c) => c.method === "sendMessage");
		expect(String(sent?.payload.text)).toContain('<a href="https://www.bible.com/ro/bible/3914/PSA.103.1-2.EDC100">Ps. 103:1-2</a>');
		expect(String(sent?.payload.text)).toContain('<a href="https://www.bible.com/ro/bible/3914/LUK.12.35-38.EDC100">Luca 12:35-38</a>');
	});
});
