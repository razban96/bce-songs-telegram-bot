import assert from "node:assert/strict";
import test from "node:test";
import { allChecksPassed, eligible, protectionsActive, requiredChecks } from "./dependabot-automerge.mjs";

const repository = "owner/repo";
const pr = { state: "open", draft: false, user: { login: "dependabot[bot]" }, base: { ref: "main" }, head: { repo: { full_name: repository }, ref: "dependabot/npm_and_yarn/test" } };
const commits = [{ author: { login: "dependabot[bot]" }, commit: { verification: { verified: true } } }];
const files = [{ filename: "package-lock.json", status: "modified" }];

test("only same-repository, bot-signed dependency changes are eligible", () => {
	assert.equal(eligible(pr, commits, files, repository), true);
	assert.equal(eligible({ ...pr, user: { login: "human" } }, commits, files, repository), false);
	assert.equal(eligible(pr, [{ ...commits[0], commit: { verification: { verified: false } } }], files, repository), false);
	assert.equal(eligible(pr, commits, [{ filename: ".github/workflows/deploy.yml", status: "modified" }], repository), false);
	const workflowBump = { filename: ".github/workflows/deploy.yml", status: "modified", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-      - uses: actions/checkout@v4\n+      - uses: actions/checkout@v5" };
	assert.equal(eligible(pr, commits, [workflowBump], repository), true);
	assert.equal(eligible(pr, commits, [{ ...workflowBump, patch: workflowBump.patch.replace("actions/checkout@v5", "other/action@v5") }], repository), false);
	assert.equal(eligible(pr, commits, [{ ...workflowBump, patch: "@@ -1 +1 @@\n-      contents: read\n+      contents: write" }], repository), false);
	assert.equal(eligible({ ...pr, draft: true }, commits, files, repository), false);
});

test("missing, skipped, pending, and failed checks refuse a merge", () => {
	const checks = [...requiredChecks].map(([name, workflow]) => ({ name, workflow, state: "SUCCESS" }));
	assert.equal(allChecksPassed(checks), true);
	for (const state of ["FAILURE", "PENDING", "SKIPPED", "CANCELLED", "NEUTRAL"]) {
		assert.equal(allChecksPassed(checks.map((check) => check.name === "dependency-audit" ? { ...check, state } : check)), false);
	}
	assert.equal(allChecksPassed(checks.slice(1)), false);
	assert.equal(allChecksPassed([...checks, checks[0]]), false);
});

test("missing or weakened branch protection refuses a merge", () => {
	const rules = [{ type: "pull_request" }, { type: "required_status_checks", parameters: { strict_required_status_checks_policy: true, required_status_checks: [...requiredChecks.keys()].map((context) => ({ context, integration_id: 15368 })) } }, { type: "code_scanning", parameters: { code_scanning_tools: [{ tool: "CodeQL", alerts_threshold: "all", security_alerts_threshold: "all" }] } }];
	assert.equal(protectionsActive(rules), true);
	assert.equal(protectionsActive(rules.slice(0, -1)), false);
	assert.equal(protectionsActive([]), false);
});
