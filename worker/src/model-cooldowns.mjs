/** Read-only configured cooldown observations, shared by failover and console. No keyspace enumeration. */
import { createHash } from "node:crypto";
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { providerFailureOf } from "./model-failover-protocol.mjs";

export const MODEL_COOLDOWN_MAX_MS = 6 * 60 * 60 * 1000;
export const MODEL_RECHECK_MS = 60_000;
const digest = (value) => createHash("sha256").update(value).digest("hex");
export const modelCooldownKey = (ref) => `dispatch:model-cooldown:${digest(ref)}`;

/**
 * Issue #1605: a cooldown belongs to the payer the provider refused. An API key's is the key above, as it always was. A login's is
 * a field of this hash, named by its id: another login of the same provider, and the API key, are not at that limit. One hash a model,
 * so a reader that knows the model alone (doctor, the Models page, a person's Clear) finds every payer's. A payer that is neither is
 * another field, whose name no login's id can be (`LOGIN_ID_RE` has no colon).
 */
export const loginCooldownsKey = (ref) => `dispatch:model-cooldown:logins:${digest(ref)}`;

/** One stored cooldown as the row it is, or a throw for one no worker writes. */
function cooldownOf(raw) {
	let row;
	try { row = JSON.parse(raw); } catch { throw new Error("invalid model cooldown"); }
	if (!providerFailureOf(row) || !Number.isSafeInteger(row.until) || row.until < 0 || row.until > 253_402_300_799_999 || row.kind === "context-overflow") throw new Error("invalid model cooldown");
	return { kind: row.kind, until: row.until };
}

/** The cooldown of `ref` for the payer: `login` the id of the login its calls run on, null for an API key. Null for none. */
export async function readModelCooldown(redis, ref, { now = () => Date.now(), login = null } = {}) {
	const raw = login === null ? await redis.get(modelCooldownKey(ref)) : await redis.hget(loginCooldownsKey(ref), login);
	if (raw === null || raw === undefined) return null;
	const row = cooldownOf(raw);
	return row.until > now() ? { ref, ...row } : null;
}

/** Every payer's cooldown of `ref`, as stored: `[{ login, raw }]`, the API key's first with `login` null, then by id. A field that is no login's is another kind of payer's and not said here. */
export async function readCooldownRows(redis, ref) {
	const [key, logins] = await Promise.all([redis.get(modelCooldownKey(ref)), redis.hgetall(loginCooldownsKey(ref))]);
	const rows = Object.entries(logins ?? {}).filter(([login]) => LOGIN_ID_RE.test(login)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([login, raw]) => ({ login, raw }));
	return key === null || key === undefined ? rows : [{ login: null, raw: key }, ...rows];
}

/** What cools down now of `refs`: `{ ref, kind, until }`, with `login` on a login's. */
export async function readModelCooldowns(redis, refs, { now = () => Date.now() } = {}) {
	const read = await Promise.all([...new Set(refs)].map(async (ref) => (await readCooldownRows(redis, ref)).map(({ login, raw }) => ({ ref, ...cooldownOf(raw), ...(login !== null && { login }) }))));
	return read.flat().filter((row) => row.until > now());
}
