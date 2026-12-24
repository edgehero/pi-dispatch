import assert from "node:assert/strict";
import { test } from "node:test";
import { IMPLICIT_SECRET_PROFILE, ROUTE_FRESH_MS, capabilityTokens, hostsPlacedOn, jobNeeds, parseCaps, routeForgeJob, serializeCaps } from "../src/capabilities.mjs";
import { placeJob } from "../src/job-placement.mjs";
import { DEFAULT_SECRETS_PROFILE, secretsArmed } from "../src/secrets.mjs";

const host = (name, caps, { routes = "true", staleMs = 0, mcpSignIns } = {}) => ({ name, caps, routes, staleMs, mcpSignIns });

// --- what a host advertises ------------------------------------------------------------------------------

test("a host advertises profile NAMES, never the paths behind them", () => {
	// The registry's content rule is names, integers and digests -- never a path. A resolver path is
	// operator topology everywhere and carries the OS account name on Windows, and the receiver only needs
	// to know WHICH host can serve a job, never what it runs to do it.
	const caps = capabilityTokens({
		secretProfiles: { prod: "/opt/vault/read.sh", staging: "/opt/vault/stage.sh" },
		waitProfiles: { ci: "/usr/local/bin/green.sh" },
	});
	assert.deepEqual(caps, ["s:prod", "s:staging", "w:ci"]);
	assert.equal(serializeCaps(caps).includes("/"), false, "no path can reach the registry through this");
});

test("the advertisement is SORTED, so a row does not churn every beat", () => {
	const a = capabilityTokens({ secretProfiles: { b: 1, a: 1 }, waitProfiles: { c: 1 } });
	const b = capabilityTokens({ waitProfiles: { c: 1 }, secretProfiles: { a: 1, b: 1 } });
	assert.deepEqual(a, b);
});

test("a peer's advertisement is re-validated, because a peer wrote it", () => {
	// These rows cross a trust boundary and this value decides where money-spending work goes. An unknown
	// class letter, a path-shaped name and an empty half all have to fall out rather than become a token
	// some future reader treats as meaningful.
	assert.deepEqual([...parseCaps("s:prod,x:evil,s:../../etc,w:ci,,:bad,s:,w")], ["s:prod", "w:ci"]);
	assert.deepEqual([...parseCaps(undefined)], [], "an absent field is no capability, never a crash");
});

// --- what a job needs ------------------------------------------------------------------------------------

test("a job needs exactly what the worker would refuse it for", () => {
	assert.deepEqual(jobNeeds({ secretsProfile: "prod" }), ["s:prod"]);
	assert.deepEqual(jobNeeds({ waitFor: [{ profile: "ci" }, { after: "2026-01-01" }] }), ["w:ci"]);
	assert.deepEqual(jobNeeds({ secretsProfile: "prod", waitFor: [{ profile: "ci" }] }), ["s:prod", "w:ci"]);
	assert.deepEqual(jobNeeds({}), [], "an ordinary delivery needs nothing and must pay nothing");
	assert.deepEqual(jobNeeds({ secretsProfile: "../etc/passwd" }), [], "a name this deployment would not accept is not a need");
});

test("a job with secrets and no profile needs the implicit default profile (#704)", () => {
	// The worker resolves such a job through `default`, so a host without it refuses the job pre-spend;
	// the need must say so, or the job takes the coin flip routing exists to remove.
	assert.equal(IMPLICIT_SECRET_PROFILE, DEFAULT_SECRETS_PROFILE, "the receiver-safe copy must stay the worker's constant");
	assert.deepEqual(jobNeeds({ secrets: { STRIPE_KEY: "op://v/i/f" } }), ["s:default"]);
	assert.deepEqual(jobNeeds({ secrets: { STRIPE_KEY: "op://v/i/f" }, secretsProfile: "prod" }), ["s:prod"], "an explicit profile is the need, never both");
	assert.deepEqual(jobNeeds({ secrets: {} }), [], "an empty map asks for nothing");
	assert.deepEqual(jobNeeds({ secretsProfile: "", secrets: { A: "x" } }), ["s:default"], "an empty profile string is no profile");
	// The need and the worker's own "armed" predicate agree on every shape: a job needs a profile exactly
	// when the worker would resolve one for it.
	for (const job of [{}, { secrets: {} }, { secrets: { A: "x" } }, { secretsProfile: "p" }, { secretsProfile: "" }, { secrets: null }]) {
		assert.equal(jobNeeds(job).some((n) => n.startsWith("s:")), secretsArmed(job), JSON.stringify(job));
	}
});

test("the default need on a mixed fleet routes only to an advertiser, else the shared queue (#704)", () => {
	const needs = jobNeeds({ secrets: { A: "x" } });
	// An older host whose `default` is overlay-declared advertises nothing for it: it is passed over.
	assert.equal(routeForgeJob({ hosts: [host("new1", "s:default"), host("old1", "")], needs, jobId: "j" }), "new1");
	// Nobody advertises it (every host older, or none declares it): abstention 3, today's behaviour.
	assert.equal(routeForgeJob({ hosts: [host("old1", ""), host("old2", "w:ci")], needs, jobId: "j" }), null);
	// Everybody advertises it (the recommended deployment): the shared queue, byte-identical to before.
	assert.equal(routeForgeJob({ hosts: [host("a", "s:default"), host("b", "s:default")], needs, jobId: "j" }), null);
	// THE REGRESSION that sets the upgrade order (workers before the receiver): beside a second need, an older
	// host serving `default` from its overlay advertises only `w:ci`, so the route it had is lost.
	const both = jobNeeds({ secrets: { A: "x" }, waitFor: [{ profile: "ci" }] });
	const mixed = [host("oldA", "w:ci"), host("b", "")];
	assert.equal(routeForgeJob({ hosts: mixed, needs: ["w:ci"], jobId: "j" }), "oldA", "before #704 the job was routed to A");
	assert.equal(routeForgeJob({ hosts: mixed, needs: both, jobId: "j" }), null, "a new receiver over an old A: the shared queue");
	assert.equal(routeForgeJob({ hosts: [host("A", "s:default,w:ci"), host("b", "")], needs: both, jobId: "j" }), "A", "an upgraded A advertises its overlay default");
});

// --- the routing rule, one test per abstention -----------------------------------------------------------

const two = [host("mini1", "s:prod,w:ci"), host("mini2", "w:ci")];

test("ABSTAIN 1: a job that binds nothing is never routed", () => {
	assert.equal(routeForgeJob({ hosts: two, needs: [], jobId: "j" }), null);
});

test("ABSTAIN 2: when EVERY live host can serve it, the shared queue is better", () => {
	// Not merely equivalent -- better. The shared queue load-balances, and declaring the same profiles on
	// every host is exactly what the docs tell operators to do, so the recommended deployment is
	// byte-identical to before this existed.
	assert.equal(routeForgeJob({ hosts: two, needs: ["w:ci"], jobId: "j" }), null);
});

test("ABSTAIN 3: when NO host can serve it, the existing pre-spend refusal is the honest answer", () => {
	// `secret-profile-unknown` already names what to fix. Inventing a new terminal state for "nobody has
	// this" would be a second way to say the same thing, and a worse one, since the job would never reach
	// the gate that explains itself.
	assert.equal(routeForgeJob({ hosts: two, needs: ["s:nowhere"], jobId: "j" }), null);
});

test("ABSTAIN 4: a capable host with no queue of its own cannot be routed to", () => {
	// Only a host that DECLARED a name drains a queue. An undeclared one reads the shared queue only, so
	// routing to it would be routing into a queue nothing drains -- a job that never runs at all.
	assert.equal(routeForgeJob({ hosts: [host("mini1", "s:prod", { routes: "false" }), host("mini2", "")], needs: ["s:prod"], jobId: "j" }), null);
	assert.equal(routeForgeJob({ hosts: [], needs: ["s:prod"], jobId: "j" }), null, "an unreadable registry routes nothing");
});

test("otherwise the job goes to a host that can actually serve it", () => {
	assert.equal(routeForgeJob({ hosts: two, needs: ["s:prod"], jobId: "j" }), "mini1");
	assert.equal(routeForgeJob({ hosts: two, needs: ["s:prod", "w:ci"], jobId: "j" }), "mini1", "ALL needs must be met by ONE host");
});

test("among the machines that can serve it, a job goes to the one that holds its MCP sign-in", async () => {
	const signIn = (server, ownerHost, state = "connected") => ({ server, ownerHost, state });
	const rows = [signIn("files", "b"), signIn("mail", "c")];
	const fleet = [host("a", "s:prod", { mcpSignIns: rows }), host("b", "s:prod", { mcpSignIns: rows }), host("c", "")];
	const at = (mcp, hosts = fleet, needs = ["s:prod"]) => new Set(Array.from({ length: 40 }, (_, i) => routeForgeJob({ hosts, needs, mcp, jobId: `j${i}` })));
	assert.deepEqual(at(["files"]), new Set(["b"]), "a would refuse it, and nobody takes a job off its own queue");
	assert.deepEqual(at(["other", "files"]), new Set(["b"]));
	for (const mcp of [undefined, [], ["other"], ["mail"], ["files", "mail"]]) assert.deepEqual(at(mcp), new Set(["a", "b"]), `${mcp}: no one capable machine holds it all`);
	assert.deepEqual(at(["files"], [host("a", "s:prod", { mcpSignIns: [signIn("files", "b", "left-over")] }), host("b", "s:prod"), host("c", "")]), new Set(["a", "b"]), "one left over is nobody's");
	assert.deepEqual(at(["files"], fleet.slice(0, 2)), new Set([null]), "every machine can serve it: the shared queue hands it on");
	assert.deepEqual(at(["files"], fleet, []), new Set([null]));
	assert.deepEqual(hostsPlacedOn({ hosts: fleet, needs: ["s:prod"], mcp: ["files"] }), ["b"], "and the console says the same");
	const place = placeJob({ readHosts: () => fleet });
	assert.deepEqual(new Set(await Promise.all(Array.from({ length: 12 }, (_, i) => place(`j${i}`, { secretsProfile: "prod", mcp: ["files"] })))), new Set(["pi-jobs@b"]), "and a job the worker starts itself");
});

test("a host must be BEATING to attract work, not merely unexpired", () => {
	// The 90s TTL answers "has this host definitely gone" and is deliberately six missed beats so a blip
	// cannot evict a working host from the panel. A routing decision needs the opposite polarity: a job
	// routed onto a dead host's queue sits there until it returns, and nothing else will take it.
	const stale = [host("mini1", "s:prod", { staleMs: ROUTE_FRESH_MS + 1 }), host("mini2", "")];
	assert.equal(routeForgeJob({ hosts: stale, needs: ["s:prod"], jobId: "j" }), null);
	const fresh = [host("mini1", "s:prod", { staleMs: ROUTE_FRESH_MS - 1 }), host("mini2", "")];
	assert.equal(routeForgeJob({ hosts: fresh, needs: ["s:prod"], jobId: "j" }), "mini1");
	const undatable = [{ name: "mini1", caps: "s:prod", routes: "true" }, host("mini2", "")];
	assert.equal(routeForgeJob({ hosts: undatable, needs: ["s:prod"], jobId: "j" }), null, "a row we cannot date is not evidence of life");
});

test("the choice is DETERMINISTIC per job and spread across capable hosts", () => {
	// Deterministic because a forge redelivery must land the same way: the jobId is the dedup id, so a
	// redelivery that chose a different host would still dedup, and the two decisions must agree about
	// where the surviving job went. Spread because a delivery fanned out into replicas is meant to run in
	// parallel, and piling every replica onto one machine would defeat that.
	const many = [host("a", "s:prod"), host("b", "s:prod"), host("c", "s:prod"), host("d", "")];
	const pick = (id) => routeForgeJob({ hosts: many, needs: ["s:prod"], jobId: id });
	assert.equal(pick("gh:acme/web:d-1"), pick("gh:acme/web:d-1"));
	const counts = {};
	for (let i = 0; i < 3000; i++) {
		const q = pick(`gh:acme/web:delivery-${i}`);
		counts[q] = (counts[q] ?? 0) + 1;
	}
	assert.deepEqual(Object.keys(counts).sort(), ["a", "b", "c"], "never the host that cannot serve it");
	for (const n of Object.values(counts)) assert.ok(n > 700 && n < 1300, `even spread, got ${JSON.stringify(counts)}`);
});

test("host ORDER does not change the answer, so two receivers agree", () => {
	const forward = [host("a", "s:prod"), host("b", "s:prod"), host("z", "")];
	const reversed = [host("z", ""), host("b", "s:prod"), host("a", "s:prod")];
	for (const id of ["j1", "j2", "j3", "j4"]) {
		assert.equal(routeForgeJob({ hosts: forward, needs: ["s:prod"], jobId: id }), routeForgeJob({ hosts: reversed, needs: ["s:prod"], jobId: id }));
	}
});
test("a host advertises its health probes by name, a peer's row keeps them, and no job is routed on one (issue #1316)", () => {
	const caps = capabilityTokens({ healthProbes: { coverage: "/private/coverage", "bad name": "/x" } });
	assert.deepEqual(caps, ["h:coverage"]);
	assert.deepEqual([...parseCaps("h:coverage,h:../x,s:vault")], ["h:coverage", "s:vault"]);
});
