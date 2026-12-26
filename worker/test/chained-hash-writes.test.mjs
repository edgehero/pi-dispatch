import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The queue's own client (`queue.client`, BullMQ's wrapper over ioredis) takes the fields of an `hset` in a `multi()` or a `pipeline()` as one
// object alone: given flat, it stores the letters of the first and drops the rest, and says nothing. A raw client takes both forms, so an
// integration test over one passes either way, which is how the watch rules came to be unreadable after a receiver's first delivery (#1362).
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const sources = ["worker/src", "receiver/src", "admin/src", "gateway/src"].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true }).filter((f) => f.endsWith(".mjs")).map((f) => join(dir, f)));
/** What stands after the key in the call that opens at `from`. */
function afterKey(text, from) {
	let depth = 0;
	for (let i = from; i < text.length; i++) {
		if ("([{".includes(text[i])) depth++;
		else if (")]}".includes(text[i])) depth--;
		else if (text[i] === "," && depth === 0) return text.slice(i + 1).trimStart();
	}
	return "";
}

test("every hash written in a transaction gives its fields as an object", () => {
	assert.ok(sources.length > 300);
	const flat = [];
	let found = 0;
	for (const file of sources) {
		// A quoted text may hold a semicolon, and a chain ends where its statement does. One kept under a name goes on wherever that name stands.
		const text = readFileSync(join(ROOT, file), "utf8").replace(/"(?:\\.|[^"\\\n])*"/g, '""');
		const names = [...text.matchAll(/(\w+) = [\w.()]*\.(?:multi|pipeline)\(\)/g)].map(([, name]) => name);
		const named = names.length === 0 ? [] : text.split(new RegExp(`(?=\\b(?:${names.join("|")})\\.)`)).slice(1);
		for (const chain of [...text.split(/(?=(?:multi|pipeline)\(\))/).slice(1), ...named].map((s) => s.split(";")[0])) {
			for (const call of chain.split(".hset(").slice(1)) {
				found++;
				const fields = afterKey(call, 0);
				if (!fields.startsWith("{") && !fields.startsWith("pairsOf(")) flat.push(`${file}: ${fields.slice(0, 60)}`);
			}
		}
	}
	assert.deepEqual(flat, []);
	assert.ok(found >= 7, `the search still finds them: ${found}`);
});
