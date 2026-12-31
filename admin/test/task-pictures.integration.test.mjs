import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { TASK_PICTURE_PREFIX, TASK_PICTURES_INDEX, makeTaskPictures, workPicturesKey } from "@edgehero/pi-dispatch/task-pictures";
import { keepTaskPicture, makeTaskPictureService, picturesOfForm } from "../src/task-picture-view.mjs";

/**
 * Issue #1697 from the console's side, over a real Valkey: what a file has to be before it is kept, what is kept of it, and what a preview finds of a
 * form's pictures. The worker's side is task-pictures.integration.test.mjs there. Database 3; every key it writes is taken away again.
 */
const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the task picture tests REQUIRE VALKEY_TEST_URL");
const skip = BASE ? false : "needs VALKEY_TEST_URL";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** The same picture with words of its maker behind its pixels. */
const TELLS = (() => { const words = Buffer.from("tEXtComment\0made on SECRET-HOST"); const chunk = Buffer.alloc(8 + words.length); chunk.writeUInt32BE(words.length - 4, 0); words.copy(chunk, 4); chunk.writeUInt32BE(crc32(words), 4 + words.length); return Buffer.concat([PNG.subarray(0, 33), chunk, PNG.subarray(33)]); })();

async function world(t) {
  const url = Object.assign(new URL(BASE), { pathname: "/3" }).toString();
  const redis = makeRedisClient(url), ids = [], keys = [];
  redis.on("error", () => {});
  t.after(async () => {
    try {
      if (ids.length > 0) { await redis.del(ids.map((id) => `${TASK_PICTURE_PREFIX}${id}`)); await redis.hdel(TASK_PICTURES_INDEX, ...ids); }
      if (keys.length > 0) await redis.del(keys);
    } finally {
      redis.disconnect();
    }
  });
  const add = async (bytes = PNG) => { const got = await keepTaskPicture({ url, bytes, by: "rob" }); if (got.picture) ids.push(got.picture.id); return got; };
  return { url, redis, keys, add, service: makeTaskPictureService({ redis }) };
}

test("a picture is kept as it was built again, for an hour, without what it said of its maker; a file that is none reaches no store (issue #1697)", { skip }, async (t) => {
  const w = await world(t);
  const { picture, digest } = await w.add(TELLS);
  assert.match(picture.id, /^task-[a-f0-9]{32}$/);
  const { picture: kept } = await w.service.read(picture.id);
  assert.equal(kept.data.includes("SECRET-HOST"), false);
  assert.deepEqual([createHash("sha256").update(kept.data).digest("hex"), kept.type, picture.width, picture.height], [digest, "image/png", 1, 1]);
  const left = await w.redis.pttl(`${TASK_PICTURE_PREFIX}${picture.id}`);
  assert.ok(left > 3_590_000 && left <= 3_600_000, `an hour: ${left}`);
  assert.equal(await w.redis.hexists(TASK_PICTURES_INDEX, picture.id), 1, "and it counts for the 100 MB");
  for (const [bytes, says] of [[Buffer.from("<svg onload=alert(1)>"), /no picture the console takes/], [PNG.subarray(0, 40), /damaged or cut off/], [Buffer.alloc(0), /empty/]]) assert.match((await keepTaskPicture({ url: w.url, bytes, by: "rob", redisFn: () => assert.fail("no store is asked") })).refusal, says);
  assert.match((await keepTaskPicture({ url: w.url, bytes: PNG, by: "" })).refusal, /no name/);
});

test("a form's pictures are held for as long as its task may take, and one that went is named by its place, before anything is made (issue #1697)", { skip }, async (t) => {
  const w = await world(t);
  const [a, b, c] = [(await w.add()).picture.id, (await w.add()).picture.id, (await w.add()).picture.id];
  await w.redis.pexpire(`${TASK_PICTURE_PREFIX}${a}`, 5_000);
  const got = await picturesOfForm([{ id: a, says: "the busy button" }, { id: b }], w.service);
  assert.deepEqual([got.pictures.map((p) => [p.id, p.says]), /^2 pictures go with it: /.test(got.line)], [[[a, "the busy button"], [b, undefined]], true]);
  assert.ok(await w.redis.pttl(`${TASK_PICTURE_PREFIX}${a}`) > 3_590_000, "a form that names it keeps it another hour");
  await w.redis.del([a, c].map((id) => `${TASK_PICTURE_PREFIX}${id}`));
  assert.match((await picturesOfForm([{ id: a }, { id: b }, { id: c }], w.service)).refusal, /^pictures 1 and 3 are not kept any more, .*Nothing was made$/);
  const nowhere = makeTaskPictureService({ redis: { eval: async () => { throw new Error("away"); }, hmget: async () => { throw new Error("away"); } } });
  assert.deepEqual([(await picturesOfForm([{ id: b }], nowhere)).status, (await picturesOfForm(undefined, nowhere)).pictures], [503, null], "a form without one asks Valkey nothing");
});

test("a task's page reads the pictures of its task, and a joined pull request's those of its issue (issue #1697)", { skip }, async (t) => {
  const w = await world(t);
  const item = `forgejo:acme/p${randomBytes(6).toString("hex")}#7`, pull = item.replace("#7", "!9");
  const id = (await w.add()).picture.id;
  w.keys.push(workPicturesKey(item));
  const pictures = makeTaskPictures({ redis: w.redis });
  const looked = await pictures.look([{ id, says: "the header" }]);
  assert.equal((await pictures.attach(item, looked.pictures)).error, undefined);
  const service = makeTaskPictureService({ redis: w.redis, aliasOf: async (of) => (of === pull ? item : null) });
  for (const of of [item, pull]) assert.deepEqual((await service.listOf(of)).pictures.map((p) => [p.id, p.says]), [[id, "the header"]]);
  assert.deepEqual((await service.listOf(item.replace("#7", "#8"))).pictures, []);
});
