/**
 * The model relay (issue #1311, `DES-MODEL-RELAY`, `INT-MODEL-RELAY`): the process that holds a job's model key so that the job does not.
 *
 * A job sends its calls here with a token of its own. The relay looks the token up in the grants the worker wrote, checks the
 * provider, the path and the model, puts the real key on, and passes the call on over TLS. The answer goes back as it comes, and
 * what it says it used is added to the job's counts.
 *
 * It reads HTTP that an agent wrote, so it stands apart from the worker and holds little: no Valkey, no forge credential, no key but
 * those in the grants of attempts that run now. It writes in one folder. It logs words and numbers, never a header, a path's query,
 * a body, a token or a key.
 */

import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { BlockList, isIPv4 } from "node:net";
import { Agent, EnvHttpProxyAgent, request as undiciRequest } from "undici";
import { MODEL_RELAY_VERSION, RELAY_BODY_MAX_BYTES, RELAY_CALL_HEADER, RELAY_HELD_MAX_BYTES, RELAY_JOB_HELD_MAX_BYTES, RELAY_JOB_REQUESTS_MAX, RELAY_PROVIDERS, RELAY_REFUSALS, RELAY_REFUSAL_TEXT, RELAY_REPLIES_KEPT, RELAY_REQUESTS_MAX, RELAY_TOKEN_RE, emptyRelayCounts, relayKeyHeader } from "./model-relay-contract.mjs";
import { readRelayCounts, readRelayGrant, relayPlace, writeRelayCounts } from "./model-relay-files.mjs";
import { createRelayReader, grantCost, relayCostMicros } from "./model-relay-usage.mjs";
import { modelsAsked, relayCallBound, relayCharge } from "./model-relay-cap.mjs";

/** A provider may think for minutes before its first byte, and between two. */
const ANSWER_SILENCE_MS = 15 * 60_000;
const CONNECT_MS = 30_000;
const BODY_MS = 5 * 60_000;
const REFUSAL_LOG_MS = 10_000;

const RELAY_LIMITS = Object.freeze({ body: RELAY_BODY_MAX_BYTES, jobHeld: RELAY_JOB_HELD_MAX_BYTES, held: RELAY_HELD_MAX_BYTES, jobRequests: RELAY_JOB_REQUESTS_MAX, requests: RELAY_REQUESTS_MAX });

/** Never passed on: what belongs to one connection, and everything that could name another key or account to a provider. */
const DROPPED = new Set(["host", "connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "transfer-encoding", "upgrade", "expect", RELAY_CALL_HEADER, "content-length", "content-type", "content-encoding", "accept-encoding", "authorization", "x-api-key", "api-key", "x-goog-api-key", "cookie", "forwarded", "via", "x-real-ip"]);
const DROPPED_BACK = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "trailer", "set-cookie", "alt-svc", "x-pi-dispatch-relay"]);

const headersOut = (req, provider, key) => {
	const out = {};
	for (const [name, value] of Object.entries(req.headers)) if (!DROPPED.has(name) && !name.startsWith("x-forwarded-") && value !== undefined) out[name] = value;
	// Plain bytes, so that what an answer used can be read as it passes.
	return { ...out, "content-type": "application/json", "accept-encoding": "identity", [RELAY_PROVIDERS[provider].header]: relayKeyHeader(provider, key) };
};

const say = (res, value) => {
	const body = JSON.stringify(value);
	res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
	res.end(body);
};

/** The token a call carries, from either header a provider's client may use. */
function tokenOf(headers) {
	const bearer = /^Bearer (\S+)$/i.exec(headers.authorization ?? "")?.[1];
	const token = bearer !== undefined && RELAY_TOKEN_RE.test(bearer) ? bearer : headers["x-api-key"];
	return typeof token === "string" && RELAY_TOKEN_RE.test(token) ? token : null;
}

/**
 * Whether a connection comes from this machine: its own addresses, and the networks of a container bridge on it. Where the relay has
 * to listen on every address (rootless Podman), this is what keeps the network the machine is on out.
 */
export function makeFromThisHost({ interfaces = networkInterfaces } = {}) {
	return (address) => {
		if (typeof address !== "string") return false;
		const plain = address.startsWith("::ffff:") && isIPv4(address.slice(7)) ? address.slice(7) : address;
		const list = new BlockList();
		list.addSubnet("127.0.0.0", 8);
		list.addAddress("::1", "ipv6");
		for (const [name, rows] of Object.entries(interfaces() ?? {})) {
			for (const row of rows ?? []) {
				const family = row.family === "IPv6" || row.family === 6 ? "ipv6" : "ipv4";
				list.addAddress(row.address, family);
				if (/^(?:docker|br-|podman|cni-podman)/.test(name) && typeof row.cidr === "string") list.addSubnet(row.address, Number(row.cidr.split("/")[1]), family);
			}
		}
		return list.check(plain, isIPv4(plain) ? "ipv4" : "ipv6");
	};
}

/** A request's most parts and depth. pi's own have some thousands; each part takes a hundred times its bytes once it is read. */
const PARTS_MAX = 500_000;
const DEPTH_MAX = 512;
/**
 * Whether a body is worth reading: its objects, lists, texts and separators are counted in the bytes, outside its texts. Every job shares this one process, and
 * 60 MB of `{},` would take its memory and hold up every other call for seconds.
 */
export function readableShape(bytes) {
	let parts = 0;
	let depth = 0;
	for (let at = 0; at < bytes.length; at += 1) {
		const byte = bytes[at];
		if (byte === 0x22) {
			parts += 1;
			if (parts > PARTS_MAX) return false;
			// To the end of this text: a quote with an even number of backslashes before it.
			for (;;) {
				at = bytes.indexOf(0x22, at + 1);
				if (at === -1) return true;
				let back = at - 1;
				while (bytes[back] === 0x5c) back -= 1;
				if ((at - back) % 2 === 1) break;
			}
			continue;
		}
		if (byte === 0x5d || byte === 0x7d) depth -= 1;
		else if (byte === 0x5b || byte === 0x7b || byte === 0x2c) {
			parts += 1;
			if (byte !== 0x2c) depth += 1;
			if (parts > PARTS_MAX || depth > DEPTH_MAX) return false;
		}
	}
	return true;
}
const replyKey = (id) => createHash("sha256").update(id).digest("hex").slice(0, 24);

/**
 * `createModelRelay({ folders, ... })` -> `{ server, close() }`.
 *
 * A grant with a cap (enforce mode) has each call held at the most it can cost before it is sent (`relayCallBound`), and that is in the
 * job's file before the call leaves, so a relay that stops in between has not forgotten it. A call that fits but for others under way
 * waits for them, as the run's meter does: both see a call end, and not always in the same order.
 */
export function createModelRelay({ folders, now = () => Date.now(), log = () => {}, fromThisHost = makeFromThisHost(), send = undiciRequest, dispatcher = null, origins = {}, limits = RELAY_LIMITS, env = process.env, release = null }) {
	const options = { connect: { timeout: CONNECT_MS }, headersTimeout: ANSWER_SILENCE_MS, bodyTimeout: ANSWER_SILENCE_MS };
	// env-internal HTTPS_PROXY: the host's own convention for outgoing requests, not a setting of pi-dispatch's.
	// env-internal NO_PROXY: the same convention's exceptions.
	const httpsProxy = env.HTTPS_PROXY || env.https_proxy;
	const through = dispatcher ?? (httpsProxy ? new EnvHttpProxyAgent({ ...options, httpsProxy, noProxy: env.NO_PROXY ?? env.no_proxy ?? "" }) : new Agent(options));
	/** Per attempt: its counts, how many requests are open and how many bytes of bodies are held. */
	const jobs = new Map();
	let open = 0;
	let held = 0;

	const jobOf = (id) => {
		let job = jobs.get(id);
		if (job === undefined) {
			// A relay that starts again goes on counting; what was open when it stopped was never answered.
			const before = readRelayCounts(folders, id) ?? emptyRelayCounts(id);
			job = { counts: { ...before, unread: before.unread + before.open, open: 0 }, requests: 0, held: 0, holding: 0, ended: new EventEmitter().setMaxListeners(0) };
			jobs.set(id, job);
		}
		return job;
	};
	/** A job can be refused as often as it likes, so a word is logged once in ten seconds, with how often it was since. */
	const said = new Map();
	const sayAtTimes = (event, key, fields) => {
		const last = said.get(`${event} ${key}`) ?? { at: -Infinity, since: 0 };
		last.since += 1;
		if (now() - last.at >= REFUSAL_LOG_MS) {
			log(event, { ...fields, times: last.since });
			last.at = now();
			last.since = 0;
		}
		said.set(`${event} ${key}`, last);
	};
	/** False where the job's file could not be written: a call that would then be lost to the record is not sent. */
	const save = (job) => {
		try {
			writeRelayCounts(folders, job.counts);
			return true;
		} catch (error) {
			sayAtTimes("model_relay_counts_unwritten", "", { code: error?.code ?? null });
			return false;
		}
	};
	const refuse = (res, word, job = null) => {
		if (job !== null) {
			job.counts.refused[word] = (job.counts.refused[word] ?? 0) + 1;
			save(job);
		}
		sayAtTimes("model_relay_refused", word, { word });
		if (res.headersSent) return void res.destroy();
		const body = JSON.stringify({ type: "error", error: { type: `model-relay-${word}`, message: RELAY_REFUSAL_TEXT[word] } });
		res.writeHead(RELAY_REFUSALS[word], { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-pi-dispatch-relay": word, connection: "close" });
		res.end(body);
	};

	/**
	 * The whole body, or the word that refuses it. What it holds is counted while it is held, and `size` is what is still to be given
	 * back: nothing for a refused one, whose rest runs off unread and uncounted.
	 */
	const bodyOf = (req, job) => new Promise((resolve) => {
		let chunks = [];
		let size = 0;
		const refused = (word) => {
			req.off("data", onData);
			job.held -= size;
			held -= size;
			size = 0;
			chunks = [];
			done({ word, size });
			req.resume();
		};
		const done = (answer) => {
			clearTimeout(timer);
			for (const [event, on] of [["end", onEnd], ["close", onGone]]) req.off(event, on);
			resolve(answer);
		};
		const onData = (chunk) => {
			size += chunk.length;
			job.held += chunk.length;
			held += chunk.length;
			if (size > limits.body) return refused("request-too-large");
			if (job.held > limits.jobHeld || held > limits.held) return refused("relay-busy");
			chunks.push(chunk);
		};
		const onEnd = () => done({ body: Buffer.concat(chunks), size });
		const onGone = () => refused("request-unreadable");
		const timer = setTimeout(onGone, BODY_MS);
		req.on("data", onData);
		req.on("end", onEnd);
		// It stays: an error nobody listens to would end the process. `close` follows it.
		req.on("error", () => {});
		req.on("close", onGone);
	});

	const serve = async (req, res) => {
		if (!fromThisHost(req.socket.remoteAddress)) return void req.socket.destroy();
		if (req.method === "GET" && req.url === "/health") {
			return say(res, { relay: "pi-dispatch", version: MODEL_RELAY_VERSION, place: relayPlace(folders), ...(release === null ? {} : { release }) });
		}
		const token = tokenOf(req.headers);
		const grant = token === null ? null : readRelayGrant(folders, token);
		if (grant === null) return refuse(res, "token-unknown");
		const job = jobOf(grant.id);
		if (grant.expiresAt <= now()) return refuse(res, "token-expired", job);
		// The worker's own look before a job starts: the grant it wrote is the grant this relay reads.
		if (req.method === "GET" && req.url === "/grant") {
			return say(res, { id: grant.id, providers: Object.keys(grant.providers) });
		}
		const [, name, path, query] = /^\/([a-z]+)(\/[A-Za-z0-9_/-]*)(\?[A-Za-z0-9_=&.%-]{0,256})?$/.exec(req.url) ?? [];
		if (name === undefined || !Object.hasOwn(RELAY_PROVIDERS, name)) return refuse(res, "route-not-served", job);
		if (!Object.hasOwn(grant.providers, name)) return refuse(res, "provider-not-granted", job);
		const provider = RELAY_PROVIDERS[name];
		const served = provider.routes.find((row) => row.path === path);
		if (req.method !== "POST" || served === undefined) return refuse(res, "route-not-served", job);
		if (open >= limits.requests || job.requests >= limits.jobRequests) return refuse(res, "relay-busy", job);

		open += 1;
		job.requests += 1;
		let size = 0;
		try {
			const read = await bodyOf(req, job);
			size = read.size;
			if (read.word !== undefined) return refuse(res, read.word, job);
			if (!readableShape(read.body)) return refuse(res, "request-too-large", job);
			let body;
			try {
				// Broken UTF-8 is refused: written out again each such byte becomes three.
				body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(read.body));
				read.body = null;
			} catch {
				return refuse(res, "request-unreadable", job);
			}
			const entry = grant.providers[name];
			const asked = modelsAsked(body);
			if (typeof body?.model !== "string" || asked.some((id) => typeof id !== "string" || (entry.models !== null && !entry.models.includes(id)))) return refuse(res, "model-not-granted", job);
			// A setup kept at OpenRouter names models that are not in the request.
			if (entry.models !== null && body.preset !== undefined) return refuse(res, "model-not-granted", job);
			// An answer that is fetched later, or that another request asks for, would pass uncounted.
			if (body.background === true) return refuse(res, "route-not-served", job);
			// What was read is what is sent: of a name given twice the provider might take the other one.
			const bytes = Buffer.from(JSON.stringify(body));
			const { model } = body;
			const tier = typeof body.service_tier === "string" ? body.service_tier : null;
			const free = served.usage === "free";
			const bound = free || grant.capMicros === null ? null : relayCallBound({ provider: name, usage: served.usage, model, body, bytes: bytes.length, cost: grantCost(entry, name, model, served.usage), replyTokens: (id) => job.counts.replies[replyKey(String(id))] });
			// Read once more it takes twice its size, and a call may wait long.
			body = null;
			await forward({ req, res, job, token, grant, name, provider, served, path, query, entry, model, tier, free, bound, bytes });
		} finally {
			open -= 1;
			job.requests -= 1;
			job.held -= size;
			held -= size;
		}
	};

	const forward = async ({ req, res, job, token, grant, name, provider, served, path, query, entry, model, tier, free, bound, bytes }) => {
		if (bound !== null && !(await hold({ job, res, cap: grant.capMicros, bound }))) return res.destroyed ? undefined : refuse(res, "over-cap", job);
		const letGo = () => {
			if (bound === null) return;
			job.holding -= bound.micros;
			job.counts.chargedMicros -= bound.micros;
			job.ended.emit("call");
		};
		// Reading a slow request and waiting for room take time, and the job may have ended or its sandbox been put to wait since.
		const still = readRelayGrant(folders, token);
		if (still === null || still.expiresAt <= now()) {
			letGo();
			return refuse(res, still === null ? "token-unknown" : "token-expired", job);
		}
		if (!free) {
			job.counts.calls += 1;
			job.counts.open += 1;
			if (!save(job)) {
				job.counts.calls -= 1;
				job.counts.open -= 1;
				letGo();
				return refuse(res, "relay-busy", job);
			}
		}
		let found = null;
		let named = null;
		let answered = false;
		let ended = false;
		const gone = new AbortController();
		const onGone = () => gone.abort();
		res.on("close", onGone);
		try {
			const answer = await send(`${origins[name] ?? provider.origin}${path}${query ?? ""}`, { method: "POST", headers: headersOut(req, name, entry.key), body: bytes, dispatcher: through, signal: gone.signal });
			answered = answer.statusCode >= 200 && answer.statusCode < 300;
			const back = {};
			for (const [header, value] of Object.entries(answer.headers)) if (!DROPPED_BACK.has(header) && value !== undefined) back[header] = value;
			res.writeHead(answer.statusCode, back);
			const reader = answered && !free ? createRelayReader(served.usage, { stream: /^text\/event-stream\b/i.test(String(answer.headers["content-type"] ?? "")) }) : null;
			try {
				for await (const chunk of answer.body) {
					reader?.push(chunk);
					if (!res.write(chunk)) await new Promise((resolve) => {
						const on = () => {
							res.off("drain", on);
							res.off("close", on);
							resolve();
						};
						res.on("drain", on);
						res.on("close", on);
					});
				}
				ended = true;
				res.end();
			} finally {
				found = reader?.end() ?? null;
				named = reader?.named() ?? null;
			}
		} catch (error) {
			if (!res.headersSent && !gone.signal.aborted) {
				log("model_relay_provider_unreachable", { provider: name, code: typeof error?.code === "string" ? error.code : null });
				refuse(res, "provider-unreachable", job);
			} else res.destroy();
		} finally {
			res.off("close", onGone);
			if (!free) settle({ job, name, served, model, entry, found: found === null ? null : { ...found, tier: found.tier ?? tier }, named, answered: answered || gone.signal.aborted, cut: !ended, bound, outside: req.headers[RELAY_CALL_HEADER] === undefined });
		}
	};

	/**
	 * Holds a call's bound where it fits under the cap, now or once a call under way ends. Looked at and held in one step, or two that wait
	 * would both take the same room. A call that has to be alone takes what is left, and that becomes its bound: past the cap by one such call at most.
	 */
	const hold = async ({ job, res, cap, bound }) => {
		for (;;) {
			const { chargedMicros } = job.counts;
			const { micros } = bound;
			if (bound.alone ? job.holding === 0 && chargedMicros < cap : chargedMicros + micros <= cap) {
				if (bound.alone) bound.micros = cap - chargedMicros;
				job.holding += bound.micros;
				job.counts.chargedMicros += bound.micros;
				return true;
			}
			if (job.holding === 0 || chargedMicros - job.holding + micros > cap) return false;
			const more = await new Promise((resolve) => {
				const done = (answer) => () => {
					clearTimeout(timer);
					job.ended.off("call", onEnd);
					res.off("close", onGone);
					resolve(answer);
				};
				const onEnd = done(true);
				const onGone = done(false);
				const timer = setTimeout(done(false), ANSWER_SILENCE_MS);
				job.ended.on("call", onEnd);
				res.on("close", onGone);
			});
			if (!more || res.destroyed) return false;
		}
	};

	const settle = ({ job, name, served, model, entry, found, named, answered, cut, bound, outside }) => {
		const { counts } = job;
		counts.open -= 1;
		let cost = null;
		const price = (read, lift = false) => relayCostMicros({ provider: name, model, found: read, cost: grantCost(entry, name, model, served.usage), usage: served.usage, lift });
		if (found !== null) {
			for (const key of ["input", "output", "cacheRead", "cacheWrite"]) counts[key] += Math.round(found.usage[key]);
			if (found.whole && found.id !== null) {
				const key = replyKey(found.id);
				delete counts.replies[key];
				counts.replies[key] = Math.round(found.usage.input + found.usage.output + found.usage.cacheRead + found.usage.cacheWrite);
				const old = Object.keys(counts.replies);
				if (old.length > RELAY_REPLIES_KEPT) delete counts.replies[old[0]];
			}
			cost = price(found);
			if (cost === null) counts.unpriced += 1;
			else counts.costMicros += cost;
			if (cut && !found.whole) counts.cut += 1;
		} else if (answered) counts.unread += 1;
		else counts.failed += 1;
		if (outside && (found !== null || answered)) {
			counts.outside += 1;
			counts.outsideMicros += cost ?? 0;
		}
		if (bound !== null) {
			job.holding -= bound.micros;
			counts.chargedMicros += relayCharge({ bound, found, named, answered, cut: cut && found?.whole !== true, price: (read) => price(read, true) }) - bound.micros;
		}
		save(job);
		job.ended.emit("call");
	};

	const server = createServer({ requestTimeout: BODY_MS, headersTimeout: 30_000, maxHeaderSize: 32 * 1024 }, (req, res) => {
		serve(req, res).catch((error) => {
			log("model_relay_failed", { code: typeof error?.code === "string" ? error.code : null });
			res.destroy();
		});
	});
	// Issue #1311: an attempt whose grant and counts are gone is over, and its numbers need not stay in memory.
	const tidy = setInterval(() => {
		for (const [id, job] of jobs) if (job.requests === 0 && readRelayCounts(folders, id) === null) jobs.delete(id);
	}, 60_000);
	tidy.unref();
	return {
		server,
		/** Whether a call is under way. */
		busy: () => open > 0,
		/** Take no more, give the calls under way `drainMs`, then cut what is left. */
		async close({ drainMs = 0 } = {}) {
			clearInterval(tidy);
			await new Promise((resolve) => {
				const cut = setTimeout(() => server.closeAllConnections(), drainMs);
				server.close(() => {
					clearTimeout(cut);
					resolve();
				});
				server.closeIdleConnections();
			});
			// Not `close()`, which waits for a provider that may never answer: whoever asked is gone by now.
			if (dispatcher === null) await through.destroy().catch(() => {});
		},
	};
}
