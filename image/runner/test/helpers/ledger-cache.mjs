import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { childLedger, foldChildLedgers, writeChildLedger } from "../../src/usage-meter.mjs";
import { tempDir } from "./temp-dir.mjs";

// Shared by the pure unit entry and child-watch.integration.test.mjs, which the image contract already runs with
// /tmp on its writable layer, not a tmpfs. child-ledger.test.mjs forces metadata collisions on every filesystem.
export function checkLedgerCache(t) {
	const dir = tempDir("pi-dispatch-ledger-");
	const name = "101.0123456789abcdef.json";
	const put = (spentMicros) => {
		const ledger = childLedger({ state: "running" });
		ledger.spentMicros = spentMicros;
		writeChildLedger({ dir, name, text: JSON.stringify(ledger) });
	};
	put(100000);
	const path = join(dir, name);
	const size = statSync(path).size;
	const metadata = () => {
		const stat = statSync(path, { bigint: true });
		assert.equal(Number(stat.size), size, "every rewrite has the same length");
		return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
	};
	let last = metadata();
	let collisions = 0;
	let prev = foldChildLedgers({ dir });
	for (let i = 0; i < 2000; i += 1) {
		// The unread intermediate replacement frees the cached inode for the next rename to reuse.
		const spend = 100002 + i * 2;
		put(spend - 1);
		put(spend);
		const next = metadata();
		if (next === last) collisions += 1;
		last = next;
		prev = foldChildLedgers({ dir, prev });
		assert.equal(prev.spentMicros, spend, `pair ${i}: newest spend`);
		assert.equal(prev.unmetered, 0);
	}
	t.diagnostic(`${collisions} metadata collisions in 2,000 pairs; all newest spends read`);
	assert.match(readFileSync(path, "utf8"), /^\{"revision":"[0-9a-f]{16}",/);
}
