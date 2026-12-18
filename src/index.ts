import { webhookCallback } from "grammy";
import { createBot } from "./bot";
import { Env } from "./types";
import { syncDrivePresentations } from "./presentations";
import { PLAN_COUNTS_PATH, planCountsPage } from "./plan-counts";

export default {
	async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
		await syncDrivePresentations(env);
	},
	async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		if (request.method === "GET" && url.pathname === PLAN_COUNTS_PATH) return planCountsPage();
		if (request.method !== "POST") {
			return new Response("BCE Songs Bot Active", { status: 200 });
		}
		if (!env.BOT_TOKEN) {
			return new Response("BOT_TOKEN is not configured", { status: 500 });
		}
		const bot = createBot(env, url.origin);
		// When WEBHOOK_SECRET is set, grammY rejects requests whose
		// X-Telegram-Bot-Api-Secret-Token header does not match (401).
		return webhookCallback(bot, "cloudflare-mod", {
			secretToken: env.WEBHOOK_SECRET || undefined,
		})(request);
	},
} satisfies ExportedHandler<Env>;
