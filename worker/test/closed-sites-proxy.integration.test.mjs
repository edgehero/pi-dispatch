/**
 * Issue #1745, with the real egress proxy (REQ-EGRESS-ALLOWLIST, REQ-QUESTION-LIFECYCLE): a job's network is refused a site, and the To do its
 * run then asks names that site, although the agent did not. The proxy is the shipped one, with the shipped rules and the files `init` writes;
 * the refusal is read, counted and noted by the worker's own parts, over a real Valkey. Nothing leaves the network: the site is refused before
 * anything is dialled.
 *
 * It needs docker and the proxy's image, so it runs where `PI_DISPATCH_PROXY_TESTS=1` says that both are there (the pi upgrade check does), and
 * there it never skips.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { closedSiteTrusted, makeClosedSites } from "../src/closed-sites.mjs";
import { readRefusals, readRunRefusals, refusalRunKeyFor } from "../src/egress-refusals.mjs";
import { makeEgressWiring } from "../src/egress-wiring.mjs";
import { runInit } from "../src/init.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const skip = process.env.PI_DISPATCH_PROXY_TESTS === "1" ? false : "needs docker and the proxy's image: PI_DISPATCH_PROXY_TESTS=1";
const url = process.env.VALKEY_TEST_URL;
if (!skip && !url) throw new Error("the proxy's test needs VALKEY_TEST_URL");

const mark = randomBytes(4).toString("hex");
const [PROXY, NETWORK] = [`pd-closed-sites-${mark}`, `pd-closed-sites-net-${mark}`];
const SITE = `parcels-${mark}.example`;
const RUN = `gh-closed-${mark}`;
const IMAGE = /^ {4}image: (ubuntu\/squid@sha256:[0-9a-f]{64})$/m.exec(readFileSync(new URL("../deploy/docker-compose.yml", import.meta.url), "utf8"))?.[1];
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
const closers = [];
after(async () => {
	for (const close of closers.reverse()) await close();
});

test("issue #1745: a real proxy refuses a run a site, and the To do that run asks has it, counted and with where its name comes from", { skip, timeout: 240_000 }, async () => {
	assert.ok(IMAGE, "the proxy's image, pinned by digest in deploy/docker-compose.yml");
	const dir = tempDir("closed-sites-proxy-");
	runInit(dir, { out: () => {} });
	const own = (name) => join(dir, name);
	docker("network", "create", "--internal", NETWORK);
	closers.push(() => docker("network", "rm", NETWORK));
	const mounts = [["deploy/egress-proxy.conf", "/etc/squid/squid.conf"], ["egress-allowlist.conf", "/etc/pi-dispatch/allowlist.conf"], ["egress-blocklist.conf", "/etc/pi-dispatch/blocklist.conf"], ["model-endpoints.conf", "/etc/pi-dispatch/model-endpoints.conf"], ["egress-private", "/etc/pi-dispatch/private"], ["egress-grants/local", "/etc/pi-dispatch/grants"]];
	docker("run", "-d", "--name", PROXY, "--network", NETWORK, "--tmpfs", "/var/log/pi-egress:rw,size=8m,mode=1777", ...mounts.flatMap(([from, to]) => ["-v", `${own(from)}:${to}:ro,z`]), IMAGE);
	closers.push(() => docker("rm", "-f", PROXY));

	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	closers.push(() => redis.quit());
	const wiring = makeEgressWiring({ dir, armed: true, proxy: PROXY, bins: ["docker"], projects: () => [], triggersPath: own("triggers.json"), redis, host: `lab-${mark}` });
	const running = wiring.start();
	closers.push(() => running.close());
	const job = { kind: "github", repo: "acme/web", target: { type: "issue", number: 556 }, flow: "fix", trigger: { event: "issues", matched: { index: 0, type: "label", label: "pi" } } };
	const page = wiring.jobEgress.opened({ bin: "docker", proxy: PROXY, network: NETWORK, job, jobId: RUN, secrets: () => [] });
	// As a job's container asks: one CONNECT over its own network, answered by the proxy. Bash's own socket, so nothing else is needed.
	const ask = (host) => docker("run", "--rm", "--network", NETWORK, "--entrypoint", "bash", IMAGE, "-c", `for i in $(seq 1 200); do if exec 3<>/dev/tcp/${PROXY}/3128; then break; fi 2>/dev/null; sleep 0.5; done; printf 'CONNECT ${host}:443 HTTP/1.1\\r\\nHost: ${host}:443\\r\\n\\r\\n' >&3; head -1 <&3`);
	const refused = (when) => {
		const said = ask(SITE);
		assert.match(said, / 403 /, `${when}: ${JSON.stringify(said)}, and the proxy: ${docker("logs", "--tail", "20", PROXY)}`);
	};
	// The proxy is up, and the reader has seen its log once: what a log held before that is nobody's.
	refused("the first request, which waits for the proxy to start");
	await wiring.settle();
	await new Promise((resolve) => setTimeout(resolve, 2_500));
	// A line that is not certainly this job's is counted as nobody's (INT-EGRESS-REFUSALS-KEY): the span its time can be is as wide as the read took,
	// and on a busy machine that reaches past a job's first second or its end. So the run asks again, as a run does, until one is its own.
	const counted = async () => readRunRefusals(redis, RUN, await readRefusals(redis, {}));
	for (let turn = 0; turn < 10 && (await counted()).length === 0; turn += 1) {
		refused("refused by the rules, and not unreachable");
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		await wiring.settle();
	}
	assert.equal((await counted()).length, 1, `the worker counted it for this run; the day: ${JSON.stringify(await readRefusals(redis, {}))}`);
	page.close();

	// The run asks a person for work, and its agent names no site.
	const said = (writes) => ({ title: "Show when a parcel arrives", text: `The days are on https://${SITE}/delivery.`, by: "sam", writes });
	const sitesFor = (writes) => makeClosedSites({
		runsOf: async () => [],
		refused: async (ids) => {
			await wiring.settle();
			const got = await readRefusals(redis, {});
			return Promise.all(ids.map((id) => readRunRefusals(redis, id, got)));
		},
		textOf: async () => said(writes),
		filesOf: async () => new Map(),
	})({ item: "github:acme/web#556", runId: RUN });
	const [site, ...rest] = await sitesFor(true);
	assert.deepEqual([site.host, site.runs, site.reason, site.from, rest], [SITE, 1, "unlisted", { kind: "issue", by: "sam", writes: true }, []]);
	assert.ok(site.count >= 1 && closedSiteTrusted(site), "the first answer of its To do");
	const [strange] = await sitesFor(false);
	assert.equal(closedSiteTrusted(strange), false, "and never where somebody wrote it who may not start a job");
	// On the record of the To do, as every page and the terminal read it.
	const prefix = `closed:${mark}:`;
	const store = makeQuestionStore({ redis, prefix });
	closers.push(async () => {
		const keys = [...(await redis.keys(`${prefix}*`)), refusalRunKeyFor(RUN)];
		if (keys.length > 0) await redis.del(...keys);
	});
	const asked = await store.publish({ kind: "github", repo: "acme/web", target: { type: "issue", number: 556 }, flow: "fix", key: "carrier", cue: "action", options: "todo", mode: "fresh", runId: RUN, at: Date.now(), text: "Can someone ask Parcels for the days?", request: { todo: { steps: ["Mail them"] } }, triggerIndex: 0, configDigest: "a".repeat(64), closedSites: [site], continueJob: { ...job, provider: "openrouter", model: "m" } });
	assert.equal(asked.refused, undefined, JSON.stringify(asked));
	assert.deepEqual((await store.read(asked.record.id)).record.closedSites, [site]);
});
