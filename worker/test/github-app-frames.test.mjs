import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createServer } from "node:http";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { tempDir } from "./helpers/temp-dir.mjs";
import { flattenPem } from "../src/env-registry.mjs";
import { makeGithubAppSession, runGithubAppFrames } from "../src/github-app-frames.mjs";
import { GITHUB_APP_LIMITS, githubAppFrameOf, githubCallbackOf } from "../src/setup-contract.mjs";
import { loadHostSealKey, openSealed } from "../src/host-seal.mjs";
import { normalizeAppPrivateKey } from "../src/config.mjs";

// Issue #1265 (closes OQ-054, INT-CONSOLE-SETUP-HOST "The GitHub App"): `setup github --frames`, the manifest flow the
// console's browser drives. Everything here is offline: GitHub is a loopback stub, fetch is pinned to it and refuses any
// other host, and the listener is the real one on 127.0.0.1.

const { publicKey: PUBLIC_PEM, privateKey: PRIVATE_PEM } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs1", format: "pem" } });
const HOOK_SECRET = "hooksecret-6b1d".repeat(4);
const CLIENT_SECRET = "clientsecret-90fe".repeat(4);
const CODE = "goodcode-4471";

/** A loopback GitHub: the manifest conversion (201 for `CODE`, once; 422 otherwise) and the App's installations. */
async function stubGithub({ installations = [{ id: 987654, account: { login: "edgehero" } }] } = {}) {
	const calls = [];
	let converted = false;
	const server = createServer((req, res) => {
		const url = new URL(req.url, "http://127.0.0.1");
		calls.push({ method: req.method, path: url.pathname, auth: req.headers.authorization ?? null });
		const json = (status, body) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(body));
		};
		const m = /^\/app-manifests\/([^/]+)\/conversions$/.exec(url.pathname);
		if (req.method === "POST" && m) {
			if (decodeURIComponent(m[1]) !== CODE || converted) return json(422, { message: "code expired" });
			converted = true;
			return json(201, { id: 4242, slug: "pi-dispatch-testbox", owner: { login: "edgehero" }, html_url: "https://github.com/apps/pi-dispatch-testbox", pem: PRIVATE_PEM, webhook_secret: HOOK_SECRET, client_secret: CLIENT_SECRET, client_id: "Iv1.x" });
		}
		if (req.method === "GET" && url.pathname === "/app/installations") {
			const jwt = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
			const [h, p, s] = jwt.split(".");
			const verify = createVerify("RSA-SHA256");
			verify.update(`${h}.${p}`);
			if (!s || !verify.verify(PUBLIC_PEM, Buffer.from(s, "base64url"))) return json(401, { message: "bad jwt" });
			return json(200, installations);
		}
		return json(404, {});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { root: `http://127.0.0.1:${server.address().port}`, calls, conversions: () => calls.filter((c) => c.method === "POST").length, close: () => new Promise((r) => server.close(r)) };
}

/** fetch, pinned: a loopback address or nothing (issue #1102's rule for a test). */
const loopbackFetch = async (url, opts) => {
	if (new URL(url).hostname !== "127.0.0.1") throw new Error(`a test reached past loopback: ${url}`);
	return fetch(url, opts);
};

function deployment(env = "GITHUB_AUTH_SOURCE=gh\nGITHUB_APP_ID=\nGITHUB_APP_PRIVATE_KEY_PATH=\nWEBHOOK_SECRET=\n") {
	const dir = fs.realpathSync(tempDir("gh-frames-"));
	fs.chmodSync(dir, 0o700);
	fs.writeFileSync(join(dir, ".env"), env, { mode: 0o600 });
	return dir;
}

/** A session with its frames, its answers by ref, and a command helper. */
async function session({ dir = deployment(), github, start = { shape: "webhook", webhookUrl: "https://hooks.example.test/github", name: "pi-dispatch-testbox" }, limits } = {}) {
	const frames = [];
	const s = makeGithubAppSession({ send: (f) => frames.push(JSON.parse(JSON.stringify(f))), dir, apiRoot: github.root, fetchFn: loopbackFetch, ...(limits ? { limits } : {}) });
	let ref = 0;
	const answerOf = (r) => frames.find((f) => f.t === "answer" && f.ref === r);
	await s.start(ref, start);
	const open = answerOf(0)?.open;
	const command = async (msg) => {
		ref += 1;
		await s.command({ ref, ...msg });
		return answerOf(ref);
	};
	return { s, dir, frames, open, command };
}

async function formOf(open) {
	const res = await fetch(open.url);
	const html = await res.text();
	const state = /\?state=([A-Za-z0-9_-]+)"/.exec(html)?.[1] ?? null;
	return { res, html, state };
}

const callback = (port, query) => fetch(`http://127.0.0.1:${port}/callback${query}`);
/** Every secret this setup ever held, and the tokens that guard it: none may be in a frame. */
const leaks = (frames, extra = []) => {
	const text = JSON.stringify(frames);
	return [PRIVATE_PEM.split("\n")[1], flattenPem(PRIVATE_PEM).slice(40, 120), HOOK_SECRET, CLIENT_SECRET, CODE, ...extra].filter((s) => s && text.includes(s));
};

test("the start: a loopback listener, the form behind its door posting the manifest with this setup's state, nothing else served", async () => {
	const github = await stubGithub();
	const { s, open, frames } = await session({ github });
	try {
		assert.match(open.url, /^http:\/\/127\.0\.0\.1:\d+\/start\/[A-Za-z0-9_-]{43}$/);
		assert.equal(open.port, Number(new URL(open.url).port));
		assert.ok(githubAppFrameOf(frames[0]), "the answer holds to the contract's shape");
		const { res, html, state } = await formOf(open);
		assert.equal(res.status, 200);
		assert.match(res.headers.get("content-security-policy"), /form-action https:\/\/github\.com;/);
		assert.equal(res.headers.get("referrer-policy"), "no-referrer", "GitHub never sees the door");
		assert.equal(res.headers.get("cache-control"), "no-store");
		assert.match(state, /^[A-Za-z0-9_-]{43}$/);
		assert.match(html, /action="https:\/\/github\.com\/settings\/apps\/new\?state=/);
		assert.match(html, new RegExp(`127\\.0\\.0\\.1:${open.port}/callback`), "GitHub comes back to the loopback listener");
		assert.match(html, /hooks\.example\.test/);
		const again = await fetch(open.url);
		assert.equal(again.status, 410, "the form is served once per door");
		assert.match(await again.text(), /already opened, and it is served once/);
		assert.ok(!(await fetch(open.url).then((r) => r.text())).includes(state), "the state is never handed out twice");
		const wrongDoor = await fetch(open.url.replace(/[A-Za-z0-9_-]{43}$/, "A".repeat(43)));
		assert.equal(wrongDoor.status, 404, "the form only behind its door: the state stays the setup's");
		assert.equal((await fetch(`http://127.0.0.1:${open.port}/`)).status, 404);
		assert.equal((await fetch(open.url, { method: "POST" })).status, 405);
		assert.deepEqual(leaks(frames, [state, open.url.split("/").at(-1)]).filter((x) => x !== open.url.split("/").at(-1)), [], "the state is never in a frame");
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("an organization's App posts to the organization's form", async () => {
	const github = await stubGithub();
	const { s, open } = await session({ github, start: { shape: "no-webhook", org: "acme-co", name: "pi-dispatch-acme" } });
	try {
		const { html } = await formOf(open);
		assert.match(html, /action="https:\/\/github\.com\/organizations\/acme-co\/settings\/apps\/new\?state=/);
		assert.match(html, /no-webhook\.invalid/);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("GitHub's way back: the state checked, the code converted once, the App's facts in a frame and no secret", async () => {
	const github = await stubGithub();
	const { s, open, frames } = await session({ github });
	try {
		const { state } = await formOf(open);
		const res = await callback(open.port, `?code=${CODE}&state=${state}`);
		assert.equal(res.status, 200);
		assert.match(await res.text(), /GitHub created the App/);
		const created = frames.find((f) => f.t === "created");
		assert.deepEqual(created.app, { id: 4242, slug: "pi-dispatch-testbox", owner: "edgehero", htmlUrl: "https://github.com/apps/pi-dispatch-testbox" });
		assert.deepEqual(githubAppFrameOf(created), created);
		assert.equal(github.conversions(), 1);
		assert.deepEqual(leaks(frames, [state]), []);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("hostile: a missing state, a wrong one and another setup's are refused before GitHub is asked", async () => {
	const github = await stubGithub();
	const a = await session({ github });
	const b = await session({ github });
	try {
		const stateA = (await formOf(a.open)).state;
		const stateB = (await formOf(b.open)).state;
		assert.notEqual(stateA, stateB, "each setup its own state");
		const missing = await callback(a.open.port, `?code=${CODE}`);
		assert.equal(missing.status, 400);
		const wrong = await callback(a.open.port, `?code=${CODE}&state=${"x".repeat(43)}`);
		assert.equal(wrong.status, 400);
		const other = await callback(a.open.port, `?code=${CODE}&state=${stateB}`);
		assert.equal(other.status, 400, "a callback for another setup");
		const twice = await callback(a.open.port, `?code=${CODE}&state=${stateA}&state=${stateA}`);
		assert.equal(twice.status, 400, "a state given twice is no state");
		// A callback with no state of this setup's is counted, never said: a page in any browser on this host can make one.
		assert.deepEqual(a.frames.filter((f) => f.t === "refused"), []);
		assert.equal(a.s.strays(), 4);
		assert.equal(github.conversions(), 0, "nothing reached GitHub");
		assert.equal(a.frames.some((f) => f.t === "created"), false);
		// The pasted way: B's address handed to A is refused the same way.
		const pasted = await a.command({ callback: `http://127.0.0.1:${a.open.port}/callback?code=${CODE}&state=${stateB}` });
		assert.equal(pasted.reason, "state-mismatch");
		assert.equal(github.conversions(), 0);
	} finally {
		await a.s.end("cancelled");
		await b.s.end("cancelled");
		await github.close();
	}
});

test("hostile: a replayed code is converted once only, and a second callback with any code is refused", async () => {
	const github = await stubGithub();
	const { s, open, frames, command } = await session({ github });
	try {
		const { state } = await formOf(open);
		assert.equal((await callback(open.port, `?code=${CODE}&state=${state}`)).status, 200);
		const replay = await callback(open.port, `?code=${CODE}&state=${state}`);
		assert.equal(replay.status, 409);
		const another = await callback(open.port, `?code=othercode&state=${state}`);
		assert.equal(another.status, 409);
		const pasted = await command({ callback: `http://127.0.0.1:${open.port}/callback?code=${CODE}&state=${state}` });
		assert.equal(pasted.reason, "code-used");
		assert.equal(github.conversions(), 1, "converted once");
		assert.deepEqual(frames.filter((f) => f.t === "refused").map((f) => f.reason), ["code-used", "code-used"]);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("hostile: a pasted address that is not the listener's is refused by its shape, before any state or code is judged", async () => {
	const github = await stubGithub();
	const { s, open, command } = await session({ github });
	try {
		const { state } = await formOf(open);
		const q = `?code=${CODE}&state=${state}`;
		for (const address of [
			`http://localhost:${open.port}/callback${q}`,
			`https://127.0.0.1:${open.port}/callback${q}`,
			`http://127.0.0.1:${open.port + 1}/callback${q}`,
			`http://127.0.0.1:${open.port}/start${q}`,
			`http://127.0.0.1:${open.port}/callback/${q}`,
			`http://user@127.0.0.1:${open.port}/callback${q}`,
			`http://127.0.0.1:${open.port}/callback${q}#x`,
			`http://evil.example/callback${q}`,
			"not an address",
		]) assert.equal((await command({ callback: address })).reason, "callback-not-listener", address);
		assert.equal((await command({ callback: `http://127.0.0.1:${open.port}/callback?state=${state}` })).reason, "code-missing");
		assert.equal((await command({ callback: `http://127.0.0.1:${open.port}/callback?code=${CODE}` })).reason, "state-missing");
		assert.equal(github.conversions(), 0);
		const ok = await command({ callback: `http://127.0.0.1:${open.port}/callback${q}` });
		assert.equal(ok.state, "applied");
		assert.equal(ok.app.slug, "pi-dispatch-testbox");
		assert.equal(github.conversions(), 1);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("hostile: a browser callback with no code is refused, and so is anything the LAN side is asked but the form", async () => {
	const github = await stubGithub();
	// The LAN side binds where the test can reach it: a listener that records the address asked and binds loopback.
	const asked = [];
	const real = async (host, handler) => {
		asked.push(host);
		const { createServer } = await import("node:http");
		const server = createServer(handler);
		await new Promise((r) => server.listen(0, "127.0.0.1", r));
		return { port: server.address().port, close: () => { server.close(); server.closeIdleConnections?.(); } };
	};
	const frames = [];
	const s = makeGithubAppSession({ send: (f) => frames.push(f), dir: deployment(), apiRoot: github.root, fetchFn: loopbackFetch, listen: real });
	try {
		await s.start(0, { shape: "no-webhook", name: "pi-dispatch-lan", lan: "192.168.1.20" });
		const open = frames[0].open;
		assert.deepEqual(asked, ["127.0.0.1", "192.168.1.20"], "loopback first, then the console's LAN address");
		assert.match(open.url, /^http:\/\/192\.168\.1\.20:\d+\/start\/[A-Za-z0-9_-]{43}$/, "the form is served on the LAN address");
		const lanPort = Number(new URL(open.url).port);
		const door = open.url.split("/").at(-1);
		const form = await fetch(`http://127.0.0.1:${lanPort}/start/${door}`);
		assert.equal(form.status, 200, "the LAN side serves the form");
		const state = /\?state=([A-Za-z0-9_-]+)"/.exec(await form.text())[1];
		assert.match(await form.headers.get("content-security-policy"), /form-action https:\/\/github\.com/);
		// The LAN side's one use is done: it closed once the form was served.
		await assert.rejects(fetch(`http://127.0.0.1:${lanPort}/callback?code=${CODE}&state=${state}`), "the LAN side closed after the form");
		assert.match(await (await fetch(`http://127.0.0.1:${open.port}/callback?state=${state}`)).text(), /carries no code/);
		assert.deepEqual(frames.filter((f) => f.t === "refused").map((f) => f.reason), ["code-missing"]);
		assert.equal(github.conversions(), 0);
		assert.equal((await fetch(`http://127.0.0.1:${open.port}/callback?code=${CODE}&state=${state}`)).status, 200, "the loopback side takes it");
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("hostile: the LAN side never takes GitHub's way back, even before its form is opened", async () => {
	const github = await stubGithub();
	const real = async (host, handler) => {
		const { createServer } = await import("node:http");
		const server = createServer(handler);
		await new Promise((r) => server.listen(0, "127.0.0.1", r));
		return { port: server.address().port, close: () => { server.close(); server.closeIdleConnections?.(); } };
	};
	const frames = [];
	const s = makeGithubAppSession({ send: (f) => frames.push(f), dir: deployment(), apiRoot: github.root, fetchFn: loopbackFetch, listen: real });
	try {
		await s.start(0, { shape: "no-webhook", name: "pi-dispatch-lan", lan: "192.168.1.20" });
		const lanPort = Number(new URL(frames[0].open.url).port);
		assert.equal((await fetch(`http://127.0.0.1:${lanPort}/callback?code=${CODE}&state=x`)).status, 404);
		assert.equal(github.conversions(), 0);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("hostile: the loopback side answers its own name alone, and junk callbacks fill nothing the person reads", async () => {
	const github = await stubGithub();
	const { s, open, frames } = await session({ github });
	const { request } = await import("node:http");
	const ask = (path, host) => new Promise((resolve, reject) => {
		const req = request({ host: "127.0.0.1", port: open.port, path, headers: { host }, setHost: false }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); });
		req.on("error", reject);
		req.end();
	});
	try {
		const door = open.url.split("/").at(-1);
		assert.equal(await ask(`/start/${door}`, `evil.example:${open.port}`), 421, "a name made to point here gets no form");
		assert.equal(await ask(`/callback?code=${CODE}&state=x`, `evil.example:${open.port}`), 421);
		assert.equal(await ask(`/callback?code=${CODE}&state=x`, "127.0.0.1"), 421, "nor the address without its port");
		assert.equal(s.strays(), 0, "refused before it was judged");
		assert.equal(await ask(`/start/${door}`, `localhost:${open.port}`), 200, "localhost is this host's own name");
		for (let i = 0; i < 10; i++) assert.equal(await ask(`/callback?state=junk${i}`, `127.0.0.1:${open.port}`), 400);
		assert.equal(await ask(`/callback?code=..&state=junk`, `127.0.0.1:${open.port}`), 400);
		assert.deepEqual(frames.filter((f) => f.t === "refused"), [], "no junk takes a place the person's own refusals need");
		assert.equal(s.strays(), 11);
		assert.equal(github.conversions(), 0);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("hostile: a code that is no token is refused on the browser's way back as on the pasted one, before GitHub is asked", async () => {
	const github = await stubGithub();
	const { s, open, frames, command } = await session({ github });
	try {
		const { state } = await formOf(open);
		for (const code of ["..", ".", "a.b", "a~b", "%2e%2e", "a%2Fb"]) {
			assert.equal((await callback(open.port, `?code=${code}&state=${state}`)).status, 400, code);
			assert.equal((await command({ callback: `http://127.0.0.1:${open.port}/callback?code=${code}&state=${state}` })).reason, "code-missing", code);
		}
		assert.deepEqual([...new Set(frames.filter((f) => f.t === "refused").map((f) => f.reason))], ["code-missing"], "said: it carried this setup's state");
		assert.equal(github.conversions(), 0);
		assert.ok(!github.calls.some((c) => c.path === "/conversions"), "never another endpoint");
		assert.equal((await callback(open.port, `?code=${CODE}&state=${state}`)).status, 200);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("the form is refused once GitHub created the App, and the LAN side is closed by then", async () => {
	const github = await stubGithub();
	const real = async (host, handler) => {
		const { createServer } = await import("node:http");
		const server = createServer(handler);
		await new Promise((r) => server.listen(0, "127.0.0.1", r));
		return { port: server.address().port, close: () => { server.close(); server.closeIdleConnections?.(); } };
	};
	const frames = [];
	const s = makeGithubAppSession({ send: (f) => frames.push(f), dir: deployment(), apiRoot: github.root, fetchFn: loopbackFetch, listen: real });
	try {
		await s.start(0, { shape: "no-webhook", name: "pi-dispatch-lan", lan: "192.168.1.20" });
		const open = frames[0].open;
		const door = open.url.split("/").at(-1);
		const html = await (await fetch(`http://127.0.0.1:${open.port}/start/${door}`)).text();
		const state = /\?state=([A-Za-z0-9_-]+)"/.exec(html)[1];
		await assert.rejects(fetch(`http://127.0.0.1:${new URL(open.url).port}/start/${door}`), "served on loopback: the LAN side closed too");
		assert.equal((await fetch(`http://127.0.0.1:${open.port}/callback?code=${CODE}&state=${state}`)).status, 200);
		assert.equal((await fetch(`http://127.0.0.1:${open.port}/start/${door}`)).status, 410, "after created");
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("githubCallbackOf: the contract's own judge of a pasted address", () => {
	assert.deepEqual(githubCallbackOf("http://127.0.0.1:5000/callback?code=abc&state=def", 5000), { code: "abc", state: "def" });
	assert.deepEqual(githubCallbackOf("http://127.0.0.1:5000/callback?code=abc&state=def", 5001), { refusal: "callback-not-listener" });
	assert.deepEqual(githubCallbackOf("http://127.0.0.1:5000/callback?code=a b&state=def", 5000), { refusal: "callback-not-listener" });
	assert.deepEqual(githubCallbackOf("http://127.0.0.1:5000/callback?code=a%0Ab&state=def", 5000), { refusal: "code-missing" });
	assert.deepEqual(githubCallbackOf(["http://127.0.0.1:5000/callback?code=abc&state=def"], 5000), { refusal: "callback-not-listener" });
});

test("hostile: a late callback after the setup ended finds no listener, and a pasted one is refused as ended", async () => {
	const github = await stubGithub();
	const { s, open, frames, command } = await session({ github });
	const { state } = await formOf(open);
	const ended = await command({ end: true });
	assert.equal(ended.state, "applied");
	assert.deepEqual(frames.at(-1), { t: "ended", reason: "cancelled" });
	await assert.rejects(callback(open.port, `?code=${CODE}&state=${state}`), "the listener is closed");
	assert.equal((await command({ callback: `http://127.0.0.1:${open.port}/callback?code=${CODE}&state=${state}` })).reason, "session-ended");
	assert.equal(github.conversions(), 0);
	await s.ended();
	await github.close();
});

test("the setup ends by itself when GitHub's way back does not come, and its listener with it", async () => {
	const github = await stubGithub();
	const { s, open, frames } = await session({ github, limits: { ...GITHUB_APP_LIMITS, callbackMs: 30 } });
	assert.equal(await s.ended(), "callback-timeout");
	assert.deepEqual(frames.at(-1), { t: "ended", reason: "callback-timeout" });
	await assert.rejects(fetch(open.url));
	await github.close();
});

test("a conversion GitHub refuses ends the setup: its code is spent", async () => {
	const github = await stubGithub();
	const { s, open, frames } = await session({ github });
	const { state } = await formOf(open);
	const res = await callback(open.port, `?code=expired-one&state=${state}`);
	assert.equal(res.status, 400);
	assert.equal(await s.ended(), "conversion-failed");
	assert.equal(frames.some((f) => f.t === "created"), false);
	await github.close();
});

async function created({ github: stub, ...opts } = {}) {
	const github = await stubGithub(stub);
	const got = await session({ github, ...opts });
	const { state } = await formOf(got.open);
	assert.equal((await callback(got.open.port, `?code=${CODE}&state=${state}`)).status, 200);
	return { ...got, github, state };
}

test("write: planned with names and values that are no secret, refused on a stale digest, then the key at 0600 and the App's lines", async () => {
	const { s, dir, frames, command, github, state } = await created();
	try {
		const planned = await command({ plan: "write" });
		assert.equal(planned.state, "planned");
		assert.deepEqual(githubAppFrameOf(planned), planned);
		assert.equal(planned.plan.pemFile, "github-app-pi-dispatch-testbox.pem");
		assert.deepEqual(planned.plan.lines.map((l) => [l.key, l.before.value, l.after.value]), [["GITHUB_AUTH_SOURCE", "gh", "app"], ["GITHUB_APP_ID", null, "4242"], ["GITHUB_APP_PRIVATE_KEY_PATH", null, join(dir, "github-app-pi-dispatch-testbox.pem")]]);
		assert.equal(planned.plan.webhookSecret, "write");
		assert.equal((await command({ write: { expected: "0".repeat(64) } })).reason, "plan-stale");
		assert.equal(fs.existsSync(join(dir, planned.plan.pemFile)), false, "nothing written on a stale digest");
		const done = await command({ write: { expected: planned.digest } });
		assert.equal(done.state, "applied");
		const pem = join(dir, planned.plan.pemFile);
		assert.equal(fs.statSync(pem).mode & 0o777, 0o600);
		assert.equal(fs.readFileSync(pem, "utf8"), PRIVATE_PEM);
		const env = fs.readFileSync(join(dir, ".env"), "utf8");
		assert.match(env, /^GITHUB_AUTH_SOURCE=app$/m);
		assert.match(env, /^GITHUB_APP_ID=4242$/m);
		assert.ok(env.includes(`GITHUB_APP_PRIVATE_KEY_PATH=${pem}`) || env.includes(`GITHUB_APP_PRIVATE_KEY_PATH='${pem}'`));
		assert.match(env, new RegExp(`^WEBHOOK_SECRET=${HOOK_SECRET}$`, "m"));
		assert.equal(fs.statSync(join(dir, ".env")).mode & 0o077, 0);
		assert.equal((await command({ plan: "write" })).reason, "key-file-exists", "written once");
		assert.deepEqual(leaks(frames, [state]), []);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("write: a .env changed since the plan is stale; an existing webhook secret is kept; no key file is written over", async () => {
	const dir = deployment("GITHUB_AUTH_SOURCE=gh\nWEBHOOK_SECRET=kept-secret-1234567\n");
	const { s, command, github } = await created({ dir });
	try {
		const planned = await command({ plan: "write" });
		assert.equal(planned.plan.webhookSecret, "kept");
		fs.appendFileSync(join(dir, ".env"), "PI_CONCURRENCY=2\n");
		assert.equal((await command({ write: { expected: planned.digest } })).reason, "plan-stale");
		const again = await command({ plan: "write" });
		fs.writeFileSync(join(dir, again.plan.pemFile), "someone else's key", { mode: 0o600 });
		assert.equal((await command({ write: { expected: again.digest } })).reason, "key-file-exists");
		assert.equal(fs.readFileSync(join(dir, again.plan.pemFile), "utf8"), "someone else's key", "never written over");
		fs.unlinkSync(join(dir, again.plan.pemFile));
		const third = await command({ plan: "write" });
		assert.equal((await command({ write: { expected: third.digest } })).state, "applied");
		assert.match(fs.readFileSync(join(dir, ".env"), "utf8"), /^WEBHOOK_SECRET=kept-secret-1234567$/m);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("write: the key file is made by an exclusive create, so one that appears after the plan's look is never written over", async () => {
	// The plan's own look sees no file here; a file that appears in that window is the race the exclusive create closes.
	const dir = deployment();
	const github = await stubGithub();
	const frames = [];
	const fsNoLook = { ...fs, existsSync: (p) => (String(p).endsWith(".pem") ? false : fs.existsSync(p)) };
	const s = makeGithubAppSession({ send: (f) => frames.push(JSON.parse(JSON.stringify(f))), dir, fs: fsNoLook, apiRoot: github.root, fetchFn: loopbackFetch });
	try {
		await s.start(0, { shape: "no-webhook", name: "pi-dispatch-race" });
		const open = frames[0].open;
		const { state } = await formOf(open);
		assert.equal((await callback(open.port, `?code=${CODE}&state=${state}`)).status, 200);
		await s.command({ ref: 1, plan: "write" });
		const planned = frames.find((f) => f.ref === 1);
		fs.writeFileSync(join(dir, planned.plan.pemFile), "someone else's key", { mode: 0o600 });
		await s.command({ ref: 2, write: { expected: planned.digest } });
		assert.equal(frames.find((f) => f.ref === 2).reason, "key-file-exists");
		assert.equal(fs.readFileSync(join(dir, planned.plan.pemFile), "utf8"), "someone else's key");
		assert.doesNotMatch(fs.readFileSync(join(dir, ".env"), "utf8"), /GITHUB_APP_ID=4242/, "nothing of the App written");
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("write: a .env write that stops part way is partial, and names the lines it wrote, by name alone", async () => {
	const dir = deployment();
	const github = await stubGithub();
	const frames = [];
	let renames = 0;
	// The second rename into the .env fails: the source's line landed, the App's id and key path did not.
	const flaky = { ...fs, renameSync: (from, to) => { if (String(to).endsWith(".env") && ++renames === 2) throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); return fs.renameSync(from, to); } };
	const s = makeGithubAppSession({ send: (f) => frames.push(JSON.parse(JSON.stringify(f))), dir, fs: flaky, apiRoot: github.root, fetchFn: loopbackFetch });
	try {
		await s.start(0, { shape: "webhook", webhookUrl: "https://hooks.example.test/github", name: "pi-dispatch-partial" });
		const open = frames[0].open;
		const { state } = await formOf(open);
		assert.equal((await callback(open.port, `?code=${CODE}&state=${state}`)).status, 200);
		await s.command({ ref: 1, plan: "write" });
		const planned = frames.find((f) => f.ref === 1);
		await s.command({ ref: 2, write: { expected: planned.digest } });
		const got = frames.find((f) => f.ref === 2);
		assert.deepEqual([got.state, got.reason, got.written], ["partial", "env-unsafe", ["GITHUB_AUTH_SOURCE"]]);
		assert.deepEqual(githubAppFrameOf(got), got, "the contract carries the names");
		assert.match(fs.readFileSync(join(dir, ".env"), "utf8"), /^GITHUB_AUTH_SOURCE=app$/m);
		assert.equal(githubAppFrameOf({ ...got, written: ["not a name"] }), null);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("write: refused before the App exists, and over a .env that is not private", async () => {
	const github = await stubGithub();
	const { s, command } = await session({ github });
	try {
		assert.equal((await command({ plan: "write" })).reason, "not-created");
	} finally {
		await s.end("cancelled");
		await github.close();
	}
	const loose = deployment();
	const c = await created({ dir: loose });
	try {
		fs.chmodSync(join(loose, ".env"), 0o644);
		assert.equal((await c.command({ plan: "write" })).reason, "env-unsafe");
	} finally {
		await c.s.end("cancelled");
		await c.github.close();
	}
});

test("the merge identity: its own key file and MERGE_APP_* lines, never the jobs' App's or the auth source", async () => {
	const { s, dir, command, github } = await created({ start: { shape: "merge-identity", name: "pi-dispatch-merge-box" } });
	try {
		const planned = await command({ plan: "write" });
		assert.equal(planned.plan.pemFile, "merge-app-pi-dispatch-testbox.pem");
		assert.deepEqual(planned.plan.lines.map((l) => l.key), ["MERGE_APP_ID", "MERGE_APP_PRIVATE_KEY_PATH"]);
		assert.equal(planned.plan.webhookSecret, "none");
		assert.equal((await command({ write: { expected: planned.digest } })).state, "applied");
		const env = fs.readFileSync(join(dir, ".env"), "utf8");
		assert.match(env, /^MERGE_APP_ID=4242$/m);
		assert.match(env, /^GITHUB_AUTH_SOURCE=gh$/m);
		const inst = await command({ plan: "installation" });
		assert.equal((await command({ installation: { id: 987654, expected: inst.digest } })).state, "applied");
		assert.match(fs.readFileSync(join(dir, ".env"), "utf8"), /^MERGE_APP_INSTALLATION_ID=987654$/m);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("installation: read back with the App's own JWT, only after the write, an unknown id refused, then written", async () => {
	const { s, dir, command, github } = await created({ github: { installations: [{ id: 111, account: { login: "edgehero" } }, { id: 222, account: { login: "acme-co" } }] } });
	try {
		assert.equal((await command({ plan: "installation" })).reason, "not-written");
		const w = await command({ plan: "write" });
		await command({ write: { expected: w.digest } });
		const planned = await command({ plan: "installation" });
		assert.equal(planned.state, "planned");
		assert.deepEqual(planned.plan, { installations: [{ id: 111, account: "edgehero" }, { id: 222, account: "acme-co" }], more: 0, current: { set: false, value: null } });
		assert.ok(github.calls.some((c) => c.path === "/app/installations" && /^Bearer /.test(c.auth)));
		assert.equal((await command({ installation: { id: 333, expected: planned.digest } })).reason, "installation-unknown");
		assert.equal((await command({ installation: { id: 222, expected: planned.digest } })).state, "applied");
		assert.match(fs.readFileSync(join(dir, ".env"), "utf8"), /^GITHUB_APP_INSTALLATION_ID=222$/m);
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("installation: none yet is said, not guessed", async () => {
	const { s, command, github } = await created({ github: { installations: [] } });
	try {
		const w = await command({ plan: "write" });
		await command({ write: { expected: w.digest } });
		assert.equal((await command({ plan: "installation" })).reason, "installations-none");
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("seal: the key sealed to another host's key for one request, opened there to the very PEM the worker reads back", async () => {
	const { s, command, github, frames, state } = await created();
	const other = loadHostSealKey({ dir: fs.realpathSync(tempDir("gh-frames-host-")) }).key;
	const binding = { id: "b".repeat(32), host: "build4", key: "GITHUB_APP_PRIVATE_KEY", op: "env-set", requestedAt: 1_800_000_000_000 };
	try {
		assert.equal((await command({ seal: { sealKey: other.sealKey, sealKeyId: other.keyId, binding } })).reason, "not-written", "never before the key is written here");
		const w = await command({ plan: "write" });
		await command({ write: { expected: w.digest } });
		assert.equal((await command({ seal: { sealKey: other.sealKey, sealKeyId: other.keyId, binding: { ...binding, key: "WEBHOOK_SECRET" } } })).reason, "seal-refused", "the App's key as its own key name alone");
		assert.equal((await command({ seal: { sealKey: other.sealKey, sealKeyId: other.keyId, binding: { ...binding, op: "env-unset" } } })).reason, "seal-refused");
		const got = await command({ seal: { sealKey: other.sealKey, sealKeyId: other.keyId, binding } });
		assert.equal(got.state, "applied");
		assert.deepEqual(githubAppFrameOf(got), got);
		const opened = openSealed({ sealed: got.sealed, hostKey: other, binding });
		assert.ok(opened.value, JSON.stringify(Object.keys(opened)));
		const value = opened.value.toString("utf8");
		assert.equal(value, flattenPem(PRIVATE_PEM));
		assert.equal(normalizeAppPrivateKey(value), PRIVATE_PEM.trim(), "the worker's own reader gives the PEM back");
		assert.equal(openSealed({ sealed: got.sealed, hostKey: other, binding: { ...binding, host: "build5" } }).value, undefined, "bound to its host");
		assert.deepEqual(leaks(frames, [state]), [], "only ciphertext left the child");
	} finally {
		await s.end("cancelled");
		await github.close();
	}
});

test("the CLI's frames mode: a start on stdin, its answer on stdout, an end, and exit 0", async () => {
	const github = await stubGithub();
	const input = new PassThrough();
	const lines = [];
	const done = runGithubAppFrames({ input, out: (line) => lines.push(JSON.parse(line)), deps: { dir: deployment(), apiRoot: github.root, fetchFn: loopbackFetch } });
	input.write(`${JSON.stringify({ ref: 0, start: { shape: "no-webhook", name: "pi-dispatch-cli" } })}\n`);
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(lines[0].t, "answer");
	assert.equal(lines[0].state, "applied");
	input.write("not json\n");
	input.write(`${JSON.stringify({ ref: 1, plan: "write" })}\n`);
	input.write(`${JSON.stringify({ ref: 2, end: true })}\n`);
	assert.equal(await done, 0);
	assert.deepEqual(lines.slice(1).map((l) => [l.t, l.ref ?? null, l.reason]), [["answer", 1, "not-created"], ["answer", 2, "ready"], ["ended", null, "cancelled"]]);
	await github.close();
});

test("the CLI's frames mode: a first line that is no start ends it, and stdin's close ends a setup", async () => {
	const github = await stubGithub();
	const input = new PassThrough();
	const lines = [];
	const done = runGithubAppFrames({ input, out: (line) => lines.push(JSON.parse(line)), deps: { dir: deployment(), apiRoot: github.root, fetchFn: loopbackFetch } });
	input.write(`${JSON.stringify({ ref: 0, start: { shape: "webhook", name: "x" } })}\n`);
	assert.equal(await done, 0);
	assert.deepEqual(lines.map((l) => l.reason), ["invalid-request", "invalid-request"]);
	const input2 = new PassThrough();
	const lines2 = [];
	const done2 = runGithubAppFrames({ input: input2, out: (line) => lines2.push(JSON.parse(line)), deps: { dir: deployment(), apiRoot: github.root, fetchFn: loopbackFetch } });
	input2.write(`${JSON.stringify({ ref: 0, start: { shape: "no-webhook", name: "pi-dispatch-x" } })}\n`);
	await new Promise((r) => setTimeout(r, 100));
	input2.end();
	assert.equal(await done2, 0);
	assert.deepEqual(lines2.at(-1), { t: "ended", reason: "cancelled" });
	await github.close();
});
