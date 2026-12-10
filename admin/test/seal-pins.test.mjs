import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { SEAL_PINS_FILE, SEAL_PINS_MAX, confirmPin, firstPin, makeSealPins, parseSealPins, readSealPins, sealPinLine, sealPinsPath } from "../src/seal-pins.mjs";

// Issue #1293 (PR 6b, the security review; INT-HOST-SEAL-KEY's pin, OQ-063): the seal key ids this console has seen, kept
// on disk beside the tokens file, so trust on first sight covers only the first contact ever, never the first after a
// restart.

const posix = process.platform !== "win32";
const T0 = Date.UTC(2026, 11, 10, 12);
const A = "0123456789abcdef";
const B = "fedcba9876543210";
const dirOf = () => fs.realpathSync(tempDir("seal-pins-"));

test("a pin survives a restart: written whole at 0600 beside the tokens file, read back by the next console, merged with another's", { skip: !posix }, () => {
  const dir = dirOf();
  const path = sealPinsPath(join(dir, "console-tokens.json"));
  assert.equal(path, join(dir, SEAL_PINS_FILE));
  const first = makeSealPins({ path });
  assert.deepEqual([first.size(), first.problem()], [0, null], "no file yet: no pin and no problem, the first contact ever");
  firstPin(first, "mini2", A, { now: () => T0 });
  const st = fs.statSync(path);
  assert.equal(st.mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(path, "utf8")), { version: 1, pins: { mini2: { keyId: A, at: T0 } } });
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith(".tmp")), [], "no temporary left");
  // The restart: a new console reads the same pin, and a key it reads now that is not that one is said.
  const again = makeSealPins({ path });
  assert.deepEqual(again.get("mini2"), { keyId: A, at: T0 });
  firstPin(again, "mini2", B);
  assert.equal(again.get("mini2").keyId, A, "a first pin never moves a pin");
  assert.match(sealPinLine(again, "mini2", B, { now: () => T0 + 60_000 }), /^mini2's seal key is not the one this console saw 60s ago \(0123456789abcdef, now fedcba9876543210\)/);
  assert.equal(sealPinLine(again, "mini2", A), null);
  // Two consoles of one deployment: a write reads the file again first, so neither drops the other's pin.
  firstPin(first, "mini3", B, { now: () => T0 });
  firstPin(again, "mini4", A, { now: () => T0 });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path, "utf8")).pins).sort(), ["mini2", "mini3", "mini4"]);
  // A person's confirm moves a pin, and says so for the audit row; the same key again says nothing.
  assert.equal(confirmPin(again, "mini2", B, { now: () => T0 + 1 }), `the seal key pinned for mini2 changed from ${A} to ${B}, confirmed by this write`);
  assert.equal(makeSealPins({ path }).get("mini2").keyId, B);
  assert.equal(confirmPin(again, "mini2", B), null);
  assert.equal(confirmPin(again, "mini9", A), null, "a first pin by a confirm is no change");
});

test("a file the console cannot trust is never used or written over, and every preview says so instead of a pin", { skip: !posix }, () => {
  const problemOf = (prepare, opts = {}) => {
    const dir = dirOf();
    const path = join(dir, SEAL_PINS_FILE);
    prepare(path, dir);
    const before = fs.existsSync(path) ? fs.lstatSync(path).mtimeMs : null;
    const pins = makeSealPins({ path, ...opts });
    firstPin(pins, "mini2", A);
    assert.equal(pins.has("mini2"), false, "nothing is pinned over it");
    if (before !== null) assert.equal(fs.lstatSync(path).mtimeMs, before, "and it is not written");
    return pins.problem();
  };
  const good = JSON.stringify({ version: 1, pins: { mini1: { keyId: A, at: T0 } } });
  assert.match(problemOf((p) => fs.writeFileSync(p, good, { mode: 0o644 })), /other accounts can reach it$/);
  assert.match(problemOf((p, d) => { fs.writeFileSync(join(d, "elsewhere.json"), good, { mode: 0o600 }); fs.symlinkSync(join(d, "elsewhere.json"), p); }), /it is a symbolic link$/);
  assert.match(problemOf((p, d) => { fs.writeFileSync(p, good, { mode: 0o600 }); fs.linkSync(p, join(d, "second-name.json")); }), /it has more than one name$/);
  assert.match(problemOf((p) => fs.writeFileSync(p, good, { mode: 0o600 }), { uid: process.getuid() + 1 }), /it belongs to another account$/);
  assert.match(problemOf((p) => fs.writeFileSync(p, "{not json", { mode: 0o600 })), /it is not one this console wrote$/);
  assert.match(problemOf((p) => fs.writeFileSync(p, " ".repeat(64 * 1024 + 1), { mode: 0o600 })), /it is too large to be this console's$/);
  assert.match(problemOf((p) => fs.mkdirSync(p)), /it is not a regular file$/);
  const said = sealPinLine({ problem: () => "this console's record of the seal keys it has seen (x) cannot be trusted: it is a symbolic link", get: () => undefined }, "mini2", A);
  assert.equal(said, `This console's record of the seal keys it has seen (x) cannot be trusted: it is a symbolic link, so whether mini2's seal key ${A} is the one it saw before is not known. Confirm only if you know it is mini2's.`);
});

test("a file untrusted when the console started is not written over even once it looks right: a person looks at it first", { skip: !posix }, () => {
  const dir = dirOf();
  const path = join(dir, SEAL_PINS_FILE);
  fs.writeFileSync(path, JSON.stringify({ version: 1, pins: { mini1: { keyId: A, at: T0 } } }), { mode: 0o644 });
  const pins = makeSealPins({ path });
  assert.match(pins.problem(), /other accounts can reach it$/);
  fs.chmodSync(path, 0o600);
  firstPin(pins, "mini2", A);
  assert.equal(pins.has("mini2"), false);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path, "utf8")).pins), ["mini1"], "the file is as it was");
  assert.match(sealPinLine(pins, "mini2", A), /cannot be trusted: other accounts can reach it, so whether mini2's seal key/);
});

test("the file's shape is closed: its version, worker names, 16-hex key ids and times, at most 1,024 hosts", () => {
  const ok = { version: 1, pins: { mini1: { keyId: A, at: T0 } } };
  assert.deepEqual([...parseSealPins(JSON.stringify(ok))], [["mini1", { keyId: A, at: T0 }]]);
  for (const bad of [{ ...ok, version: 2 }, { ...ok, extra: 1 }, { version: 1, pins: [] }, { version: 1, pins: { "a:b": { keyId: A, at: 1 } } }, { version: 1, pins: { mini1: { keyId: "A".repeat(16), at: 1 } } }, { version: 1, pins: { mini1: { keyId: A, at: -1 } } }, { version: 1, pins: { mini1: { keyId: A, at: 1, by: "x" } } }]) assert.equal(parseSealPins(JSON.stringify(bad)), null, JSON.stringify(bad));
  const many = { version: 1, pins: Object.fromEntries(Array.from({ length: SEAL_PINS_MAX + 1 }, (_, i) => [`h${i}`, { keyId: A, at: i }])) };
  assert.equal(parseSealPins(JSON.stringify(many)), null);
  assert.deepEqual(readSealPins({ path: join(dirOf(), "absent.json") }).pins.size, 0);
});

test("on Windows, where no owner and mode can be checked, the pins stay in this console alone and nothing is written", () => {
  const dir = dirOf();
  const path = join(dir, SEAL_PINS_FILE);
  const pins = makeSealPins({ path, platform: "win32" });
  firstPin(pins, "mini2", A);
  assert.equal(pins.get("mini2").keyId, A);
  assert.equal(fs.existsSync(path), false);
});
