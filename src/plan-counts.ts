export const PLAN_COUNTS_PATH = "/plan-counts";
export const MAX_SONGS_PER_SERMON = 15;

export function parsePlanCounts(data: string) {
	try {
		const value = JSON.parse(data);
		if (!value || typeof value.nonce !== "string") return null;
		const { morning, afternoon, nonce } = value;
		const validCount = (count: unknown): count is number =>
			typeof count === "number" && Number.isInteger(count) && count >= 1 && count <= MAX_SONGS_PER_SERMON;
		if (!validCount(morning) || !validCount(afternoon)) return null;
		return { morning, afternoon, nonce };
	} catch {
		return null;
	}
}

export function planCountsPage(): Response {
	const max = MAX_SONGS_PER_SERMON;
	return new Response(`<!doctype html>
<html lang="ro">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>Număr de cântări</title>
	<script src="https://telegram.org/js/telegram-web-app.js"></script>
	<style>
		:root { color-scheme: light dark; font: 16px system-ui, sans-serif; }
		body { background: var(--tg-theme-bg-color, Canvas); color: var(--tg-theme-text-color, CanvasText); margin: 0; }
		main { max-width: 24rem; margin: auto; padding: 1.5rem; }
		h1 { font-size: 1.5rem; margin: 0 0 .5rem; }
		p { margin: 0 0 1.25rem; }
		form, label { display: grid; gap: .5rem; }
		form { gap: 1rem; }
		input, button { box-sizing: border-box; width: 100%; font: inherit; padding: .8rem; border-radius: .6rem; }
		input { border: 1px solid currentColor; background: var(--tg-theme-secondary-bg-color, Field); color: inherit; }
		button { border: 0; background: var(--tg-theme-button-color, #175ea8); color: var(--tg-theme-button-text-color, white); }
		#feedback:empty { display: none; }
	</style>
</head>
<body>
	<main>
		<h1>Număr de cântări</h1>
		<p id="range">Introdu câte un număr întreg între 1 și ${max}.</p>
		<form id="counts">
			<label>Dimineață
				<input name="morning" inputmode="numeric" pattern="[0-9]+" required aria-describedby="range" autocomplete="off">
			</label>
			<label>După-amiază
				<input name="afternoon" inputmode="numeric" pattern="[0-9]+" required aria-describedby="range" autocomplete="off">
			</label>
			<button type="submit">Continuă</button>
			<p id="feedback" role="alert"></p>
		</form>
	</main>
	<script>
		const app = window.Telegram?.WebApp;
		const nonce = new URLSearchParams(location.search).get("nonce");
		const form = document.getElementById("counts");
		const feedback = document.getElementById("feedback");
		const button = form.querySelector("button");
		const fields = [form.elements.morning, form.elements.afternoon];
		app?.ready();
		for (const field of fields) {
			field.addEventListener("input", () => {
				field.setCustomValidity("");
				feedback.textContent = "";
			});
		}
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			for (const field of fields) {
				if (!/^[0-9]+$/.test(field.value) || Number(field.value) < 1 || Number(field.value) > ${max}) {
					field.setCustomValidity("Introdu un număr întreg între 1 și ${max}.");
					field.reportValidity();
					return;
				}
			}
			if (!app || !nonce) {
				feedback.textContent = "Deschide formularul din comanda /plan în Telegram.";
				return;
			}
			button.disabled = true;
			try {
				app.sendData(JSON.stringify({
					nonce,
					morning: Number(fields[0].value),
					afternoon: Number(fields[1].value),
				}));
			} catch {
				button.disabled = false;
				feedback.textContent = "Datele nu au fost trimise. Încearcă din nou.";
			}
		});
	</script>
</body>
</html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
