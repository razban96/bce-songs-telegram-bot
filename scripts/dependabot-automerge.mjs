import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const requiredChecks = new Map([
	["test", "Test & Deploy Worker"],
	["dependency-audit", "Security checks"],
	["CodeQL (actions)", "Security checks"],
	["CodeQL (javascript-typescript)", "Security checks"],
]);

function dependencyOnlyChange(file) {
	if (file.status !== "modified") return false;
	if (file.filename === "package.json" || file.filename === "package-lock.json") return true;
	if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file.filename) || typeof file.patch !== "string") return false;
	// An Actions update may change only the ref of an existing uses: entry, never
	// replace its action, alter conditions/permissions, or otherwise edit the workflow.
	const actionRef = /^(\s*(?:-\s+)?uses:\s+[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?@)[\w./-]+(?:\s+#.*)?$/;
	const removed = [];
	const added = [];
	for (const line of file.patch.split("\n")) {
		if (!/^[+-]/.test(line)) continue;
		const match = line.slice(1).match(actionRef);
		if (!match) return false;
		(line.startsWith("+") ? added : removed).push(match[1]);
	}
	return removed.length > 0 && removed.length === added.length &&
		removed.length === file.deletions && added.length === file.additions &&
		removed.every((action, index) => action === added[index]);
}

export function eligible(pr, commits, files, repository) {
	return pr.state === "open" && !pr.draft && pr.user.login === "dependabot[bot]" &&
		pr.base.ref === "main" && pr.head.repo?.full_name === repository &&
		pr.head.ref.startsWith("dependabot/") && commits.length > 0 &&
		commits.every((commit) => commit.author?.login === "dependabot[bot]" && commit.commit.verification.verified) &&
		files.length > 0 && files.every(dependencyOnlyChange);
}

export function allChecksPassed(checks) {
	return [...requiredChecks].every(([name, workflow]) => {
		const matching = checks.filter((check) => check.name === name && check.workflow === workflow);
		return matching.length === 1 && matching[0].state === "SUCCESS";
	});
}

export function protectionsActive(rules) {
	const checks = rules.find((rule) => rule.type === "required_status_checks")?.parameters;
	const scan = rules.find((rule) => rule.type === "code_scanning")?.parameters;
	return Boolean(rules.some((rule) => rule.type === "pull_request") &&
		checks?.strict_required_status_checks_policy === true &&
		[...requiredChecks.keys()].every((name) => checks.required_status_checks.some((check) => check.context === name && check.integration_id === 15368)) &&
		scan?.code_scanning_tools.some((tool) => tool.tool === "CodeQL" && tool.alerts_threshold === "all" && tool.security_alerts_threshold === "all"));
}

function gh(args) {
	return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function api(path, args = []) {
	return JSON.parse(gh(["api", path, ...args]));
}

function paged(path) {
	return JSON.parse(gh(["api", path, "--paginate", "--slurp"])).flat();
}

function dispatch(workflow) {
	// GITHUB_TOKEN merges do not reliably trigger push workflows, but dispatch always does.
	gh(["workflow", "run", workflow, "--ref", "main"]);
}

async function main() {
	const repository = process.env.GH_REPO;
	if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error("GH_REPO is invalid");
	const [owner, name] = repository.split("/");
	const prefix = `repos/${repository}`;
	if (!protectionsActive(api(`${prefix}/rules/branches/main`))) {
		console.log("Required main protections are not active; skipping automatic merges.");
		return;
	}
	// The native security-alert association is authoritative. PR text and labels are not used.
	const query = `query($owner:String!,$name:String!,$endCursor:String){repository(owner:$owner,name:$name){vulnerabilityAlerts(first:100,states:[OPEN],after:$endCursor){nodes{dependabotUpdate{pullRequest{number}}} pageInfo{hasNextPage endCursor}}}}`;
	const result = gh(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "--paginate", "--jq", ".data.repository.vulnerabilityAlerts.nodes[] | .dependabotUpdate.pullRequest.number // empty"]);
	const candidates = [...new Set(result.split(/\s+/).filter(Boolean).map(Number))];
	console.log(`Found ${candidates.length} open security-linked PR(s).`);
	for (const number of candidates) {
		if (!Number.isSafeInteger(number) || number < 1) throw new Error("Invalid PR number from GitHub");
		const pr = api(`${prefix}/pulls/${number}`);
		const commits = paged(`${prefix}/pulls/${number}/commits?per_page=100`);
		const files = paged(`${prefix}/pulls/${number}/files?per_page=100`);
		if (!eligible(pr, commits, files, repository)) {
			console.log(`PR #${number} is outside automatic merge policy.`);
			continue;
		}
		let checks;
		try {
			checks = JSON.parse(gh(["pr", "checks", String(number), "--required", "--json", "name,state,workflow"]));
		} catch {
			console.log(`PR #${number}: required checks are pending, failing, or unavailable.`);
			continue;
		}
		if (!allChecksPassed(checks)) {
			console.log(`PR #${number}: required checks have not all succeeded.`);
			continue;
		}
		try {
			// GitHub enforces branch rules at merge time. Pin the verified PR head to reject races.
			const merged = api(`${prefix}/pulls/${number}/merge`, ["--method", "PUT", "-f", `sha=${pr.head.sha}`, "-f", "merge_method=merge"]);
			if (!merged.merged) throw new Error("GitHub did not merge the PR");
			console.log(`Merged security PR #${number}.`);
		} catch {
			console.log(`PR #${number}: merge blocked by GitHub; will retry after checks or rebase.`);
			continue;
		}
		dispatch("deploy.yml");
		dispatch("security.yml");
		// Strict checks require other PRs to be rebased and retested against the new main.
		return;
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main();
}
