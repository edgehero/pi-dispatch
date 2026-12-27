// Issue #1606: one process of a machine that takes some of a login's credit, for the race in plan-credit-counter.integration.test.mjs.
// `node plan-credit-take.mjs <url> <store dir> <id> <credit JSON> <hold> <micros> <go file>`: it waits for the file, then reserves once.
import { existsSync } from "node:fs";
import { Redis } from "ioredis";
import { createAuthStore } from "../../src/auth-store.mjs";
import { lock } from "./lock-on-file-time.mjs";
import { checkCreditRow, makeCreditCounter } from "../../src/plan-credit-counter.mjs";

const [url, dir, id, credit, hold, micros, go] = process.argv.slice(2);
const redis = new Redis(url);
const counter = makeCreditCounter({ redis, host: "h", store: createAuthStore({ dir, lock, checkRow: checkCreditRow }) });
await counter.read(id, JSON.parse(credit));
process.stdout.write("ready\n");
while (!existsSync(go)) await new Promise((resolve) => { setTimeout(resolve, 2); });
const got = await counter.reserve(id, JSON.parse(credit), { hold, micros: Number(micros) });
process.stdout.write(`${JSON.stringify(got)}\n`);
redis.disconnect();
