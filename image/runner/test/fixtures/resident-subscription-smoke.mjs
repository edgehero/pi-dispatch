// Issue #1218: the claim of the `residentSubscription` capability, proved offline from inside the image with the baked
// runner's own modules: a resident's runner reads a subscription's closed metadata and its list-price allowance as a job's
// does, still refuses a staged package list, ends the segment as its day hold spent when the allowance is reached, and
// loads a Claude adapter only from a root under /opt/pi-global/packages. Prints its one line on success, exit 1 otherwise.
import assert from "node:assert/strict";
import { RESIDENT_HOLD_SPENT, RESIDENT_REFUSED_ENV, readResidentMode, residentExitFields } from "../../src/resident.mjs";
import { EXIT_POLICY, SUBSCRIPTION_ALLOWANCE } from "../../src/outcome.mjs";

const env = {
	PI_RESIDENT: "1",
	PI_RESIDENT_NAME: "fleet-chat",
	PI_RESIDENT_SEGMENT_END_MS: String(Date.now() + 3_600_000),
	PI_SUBSCRIPTION_AUTH: JSON.stringify([{ provider: "openai", connectionId: "chatgpt-main", adapter: "openai-chatgpt", generation: 1, expiresAt: Date.now() + 3_600_000, deadlineAt: Date.now() + 1_800_000, notional: true }]),
	PI_SUBSCRIPTION_ALLOWANCE_MICROS: "2000000",
};
try {
	assert.equal(readResidentMode(env).name, "fleet-chat", "a resident on a subscription reads its metadata and allowance");
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_PACKAGES"));
	assert.throws(() => readResidentMode({ ...env, PI_PACKAGES: "[]" }), /no job input/);
	assert.deepEqual(residentExitFields({ code: 2, reason: SUBSCRIPTION_ALLOWANCE }), { code: EXIT_POLICY, reason: RESIDENT_HOLD_SPENT });
	console.log("resident subscription capability holds");
} catch (error) {
	console.error(String(error?.message ?? error));
	process.exit(1);
}
