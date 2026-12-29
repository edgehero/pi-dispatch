import assert from "node:assert/strict";
import { after, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makePassedService, NEEDS_PASSED_KEY, PASSED_KEPT_MS } from "../src/needs-passed.mjs";

/**
 * Issue #1706: the one script that passes a request on, against a real Valkey: it compares with what the preview read, and the names go by
 * themselves. The key has a fixed name, so this file takes a database where no other test writes it. Gated on VALKEY_TEST_URL.
 */
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("passing a request REQUIRES VALKEY_TEST_URL");
const redis = url ? makeRedisClient(url.replace(/\/\d+$/, "").concat("/14")) : null;
after(async () => { if (redis) { await redis.del(NEEDS_PASSED_KEY); redis.disconnect(); } });

test("two people who pass one request on at once: the first is kept, the second hears of it; the names go after their days", { skip: url ? false : "needs VALKEY_TEST_URL" }, async () => {
  await redis.del(NEEDS_PASSED_KEY);
  const NOW = 1_800_000_000_000;
  const at = (now) => makePassedService({ redis, readTokens: () => ({ file: { tokens: [] } }), now: () => now });
  const both = await Promise.all([at(NOW).pass("q-1", { to: "sam", by: "ops", was: null }), at(NOW).pass("q-1", { to: "ops", by: "sam", was: null })]);
  assert.deepEqual(both.toSorted(), ["changed", "ok"]);
  const { rows } = await at(NOW).read();
  assert.ok(["sam", "ops"].includes(rows["q-1"].to));
  const left = await redis.pttl(NEEDS_PASSED_KEY);
  assert.ok(left > PASSED_KEPT_MS - 60_000 && left <= PASSED_KEPT_MS, String(left));
  const later = NOW + PASSED_KEPT_MS + 1;
  assert.equal(await at(later).pass("q-2", { to: "sam", by: "ops", was: null }), "ok");
  assert.deepEqual(Object.keys((await at(later).read()).rows), ["q-2"], "one of long ago goes with the next pass");
  assert.equal(await at(later).pass("q-2", { to: null, by: "ops", was: { to: "sam", by: "ops", at: later } }), "ok");
  assert.equal(await redis.exists(NEEDS_PASSED_KEY), 0);
});
