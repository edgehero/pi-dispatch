/**
 * Pins (issue #1192, `INT-ARTIFACT-PINS-KEY`): the kept files and pages Overview shows first, the same on every console.
 * A person (an operator, from the console), an agent (its `dispatch_artifact_pin` tool, through the same console
 * action) and a resident (its `pin_page` tool, for its own pages, through its worker) pin; 8 in all, shared.
 *
 * THE KEYS. `artifact:pins`, a hash: field the pin's id, `run|<host>|<run id>|<name>` or
 * `resident|<host>|<resident>|<name>` (`|` is in none of those charsets, so an id splits back into exactly its four
 * parts), value the pin as JSON (`{ v: 1, kind, host, subject, name, type, by: { role, who }, at }`). And
 * `artifact:pins:held`, a hash: field `<host>|<resident>|<name>`, value the time in ms until which that resident may not
 * pin that page again, written when a person unpins a page its resident pinned, so a resident that pins on a timer does
 * not put back what a person took away; an expired field is pruned by the next unpin.
 *
 * ONE WRITE EACH, IN LUA. A pin is added only where it is absent, the hash holds fewer than `ARTIFACT_PINS_MAX`, and,
 * for a resident's own pin, its page is not held: so two consoles and a worker pinning at once never make nine.
 * Never throws for a refusal: each answer is one word (`added`, `exists`, `full`, `held`, `removed`, `missing`), and
 * only a Valkey that did not answer throws, carrying the client's own marks (`valkeyMayStillRun`), as `setDesired` does.
 *
 * Neither key holds a byte of a file: a pin names where the file is, and every console reads the file from its host when
 * it draws the pin, under the frame's rules.
 */
import { ARTIFACT_NAME_RE, ARTIFACT_TYPES } from "./artifacts-record.mjs";
import { RESIDENT_NAME_RE } from "./container-names.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const ARTIFACT_PINS_KEY = "artifact:pins";
export const ARTIFACT_PINS_HELD_KEY = "artifact:pins:held";
/** The most pins Overview shows, shared by people, agents and residents (the owner's decision, #1192). */
export const ARTIFACT_PINS_MAX = 8;
/** How long a person's unpin of a resident's page keeps its resident from pinning it again. */
export const ARTIFACT_PIN_HOLD_MS = 7 * 24 * 60 * 60 * 1000;
export const ARTIFACT_PIN_KINDS = Object.freeze(["run", "resident"]);
export const ARTIFACT_PIN_ROLES = Object.freeze(["operator", "agent", "resident"]);
/** What a write answers, one word each. */
export const ARTIFACT_PIN_ANSWERS = Object.freeze(["added", "exists", "full", "held", "removed", "missing"]);

const RUN_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;
const WHO_RE = /^[A-Za-z0-9._@-]{1,64}$/;
const OP_TIMEOUT_MS = 3_000;
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

/** Whether `subject` is a run id (`run`) or a resident's name (`resident`), by the worker's own rules. */
function subjectOk(kind, subject) {
	if (typeof subject !== "string") return false;
	if (kind === "run") return RUN_ID_RE.test(subject);
	return kind === "resident" && RESIDENT_NAME_RE.test(subject) && !subject.includes("--") && !subject.includes("pi-");
}

/** A pin's id, or null for parts that are not one pin's. */
export function artifactPinId({ kind, host, subject, name }) {
	if (!ARTIFACT_PIN_KINDS.includes(kind) || typeof host !== "string" || !WORKER_NAME_RE.test(host) || !subjectOk(kind, subject) || typeof name !== "string" || !ARTIFACT_NAME_RE.test(name)) return null;
	return `${kind}|${host}|${subject}|${name}`;
}

/** A resident's hold field, `<host>|<resident>|<name>`. */
export const artifactPinHoldField = ({ host, subject, name }) => `${host}|${subject}|${name}`;

/** The pin a stored value says, held to every rule, or null. The value's own parts must make the id it is stored under. */
export function parseArtifactPin(id, text) {
	let raw;
	try { raw = typeof text === "string" ? JSON.parse(text) : text; } catch { return null; }
	if (!object(raw) || raw.v !== 1) return null;
	const { kind, host, subject, name, type, by, at } = raw;
	const own = artifactPinId({ kind, host, subject, name });
	if (own === null || own !== id) return null;
	if (!ARTIFACT_TYPES.includes(type) || !object(by) || !ARTIFACT_PIN_ROLES.includes(by.role) || typeof by.who !== "string" || !WHO_RE.test(by.who)) return null;
	if (!Number.isSafeInteger(at) || at <= 0) return null;
	return { id, kind, host, subject, name, type, by: { role: by.role, who: by.who }, at };
}

/** A pin's stored value, or null for one that would not read back as itself. */
export function artifactPinValue(pin) {
	const id = artifactPinId(pin ?? {});
	if (id === null) return null;
	const value = JSON.stringify({ v: 1, kind: pin.kind, host: pin.host, subject: pin.subject, name: pin.name, type: pin.type, by: pin.by, at: pin.at });
	return parseArtifactPin(id, value) === null ? null : { id, value };
}

/** `promise` under this module's timer, or under the client's own bound alone when `timeoutMs` is null (`setDesired`'s rule). */
function bounded(promise, timeoutMs = OP_TIMEOUT_MS) {
	if (timeoutMs === null) return promise;
	let timer;
	return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("valkey did not answer"), { code: "ETIMEDOUT" })), timeoutMs); })]).finally(() => clearTimeout(timer));
}

const ADD = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return 'exists' end
if ARGV[4] ~= '' then
  local hold = redis.call('HGET', KEYS[2], ARGV[4])
  if hold and tonumber(hold) and tonumber(hold) > tonumber(ARGV[5]) then return 'held' end
end
if redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then return 'full' end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 'added'`;

const REMOVE = `
if redis.call('HDEL', KEYS[1], ARGV[1]) == 0 then return 'missing' end
if ARGV[2] ~= '' then redis.call('HSET', KEYS[2], ARGV[2], ARGV[3]) end
local held = redis.call('HGETALL', KEYS[2])
for i = 1, #held, 2 do
  if tonumber(held[i + 1]) == nil or tonumber(held[i + 1]) <= tonumber(ARGV[4]) then redis.call('HDEL', KEYS[2], held[i]) end
end
return 'removed'`;

/**
 * Add `pin` (its parts, `type`, `by` and `at`): `added`, `exists`, `full` or `held`. `held` is judged only for a
 * resident's pin of its own page (`by.role` `resident`), at `nowMs`. Throws only where Valkey did not answer.
 */
export async function addArtifactPin(redis, pin, { nowMs, max = ARTIFACT_PINS_MAX, timeoutMs = OP_TIMEOUT_MS } = {}) {
	const stored = artifactPinValue(pin);
	if (stored === null) throw new Error("not a pin");
	const hold = pin.by.role === "resident" ? artifactPinHoldField(pin) : "";
	return String(await bounded(redis.eval(ADD, 2, ARTIFACT_PINS_KEY, ARTIFACT_PINS_HELD_KEY, stored.id, stored.value, String(max), hold, String(nowMs)), timeoutMs));
}

/**
 * Remove the pin `id`: `removed` or `missing`. `holdUntilMs` (a resident's page a person unpinned) writes its hold in the
 * same step; every hold past `nowMs` is pruned there too. Throws only where Valkey did not answer.
 */
export async function removeArtifactPin(redis, id, { nowMs, holdUntilMs = null, timeoutMs = OP_TIMEOUT_MS } = {}) {
	const [kind, host, subject, name] = String(id).split("|");
	if (artifactPinId({ kind, host, subject, name }) !== id) throw new Error("not a pin id");
	const hold = holdUntilMs !== null && kind === "resident" ? artifactPinHoldField({ host, subject, name }) : "";
	return String(await bounded(redis.eval(REMOVE, 2, ARTIFACT_PINS_KEY, ARTIFACT_PINS_HELD_KEY, id, hold, hold === "" ? "" : String(holdUntilMs), String(nowMs)), timeoutMs));
}

/**
 * Every pin, oldest first (`at`, then id), and how many stored values were not pins (`unreadable`, never drawn), or
 * `{ unread: <code> }` where Valkey did not answer. More than the limit is read and drawn as stored: a pin is never
 * hidden because another was written by an older or a hand-made write.
 */
export async function readArtifactPins(redis, { timeoutMs = OP_TIMEOUT_MS } = {}) {
	let raw;
	try {
		raw = (await bounded(redis.hgetall(ARTIFACT_PINS_KEY), timeoutMs)) ?? {};
	} catch (error) {
		return { unread: typeof error?.code === "string" ? error.code : "error" };
	}
	const pins = [];
	let unreadable = 0;
	for (const [id, value] of Object.entries(raw)) {
		const pin = parseArtifactPin(id, value);
		if (pin) pins.push(pin);
		else unreadable += 1;
	}
	pins.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return { pins, unreadable };
}

/** The holds still in force at `nowMs`, by field, or null where Valkey did not answer. */
export async function readArtifactPinHolds(redis, { nowMs, timeoutMs = OP_TIMEOUT_MS } = {}) {
	try {
		const raw = (await bounded(redis.hgetall(ARTIFACT_PINS_HELD_KEY), timeoutMs)) ?? {};
		const out = new Map();
		for (const [field, until] of Object.entries(raw)) if (Number(until) > nowMs) out.set(field, Number(until));
		return out;
	} catch {
		return null;
	}
}
