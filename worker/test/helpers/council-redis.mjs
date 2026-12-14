// Issue #1240: a Valkey for the council store, in this process: the commands and the two scripts the store uses. Held to the real
// one by council-record.integration.test.mjs, which runs the same contract on both.

/** An in-memory Valkey for the council store: strings, sorted sets, hashes and its scripts. `raced` runs once before the next script. */
export function fakeCouncilRedis() {
	const strings = new Map();
	const zsets = new Map();
	const hashes = new Map();
	/** The life a script gave the keys a test asks about. */
	const ttls = new Map();
	/** What is left of a key's life, where a test says: this one has no clock of its own, so a key it says nothing of has no end. */
	const lives = new Map();
	const z = (key) => zsets.get(key) ?? zsets.set(key, new Map()).get(key);
	const ranked = (key) => [...(zsets.get(key) ?? [])].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
	const trim = (key, keep) => { for (const [member] of ranked(key).slice(0, Math.max(0, z(key).size - keep))) z(key).delete(member); };
	const redis = {
		strings, zsets, hashes, ttls, lives, raced: null, scripts: 0,
		pttl: async (key) => (strings.has(key) ? lives.get(key) ?? -1 : -2),
		get: async (key) => strings.get(key) ?? null,
		mget: async (...keys) => keys.map((key) => strings.get(key) ?? null),
		hgetall: async (key) => Object.fromEntries(hashes.get(key) ?? []),
		zrevrange: async (key, from, to) => ranked(key).reverse().slice(from, to + 1).map(([member]) => member),
		zrangebyscore: async (key, _min, max, _limit, offset, count) => ranked(key).filter(([, score]) => score <= Number(max)).slice(offset, offset + count).map(([member]) => member),
		zrem: async (key, member) => Number(z(key).delete(member)),
		zadd: async (key, _xx, score, member) => { if (z(key).has(member)) z(key).set(member, Number(score)); return 0; },
		eval: async (script, n, ...rest) => {
			redis.scripts++;
			if (redis.raced) { const raced = redis.raced; redis.raced = null; await raced(); }
			const keys = rest.slice(0, n);
			const a = rest.slice(n).map(String);
			if (script.startsWith("if redis.call('EXISTS'")) {
				if (strings.has(keys[0])) return 0;
				strings.set(keys[0], a[0]); strings.set(keys[1], a[1]);
				if (a[8] !== "") { strings.set(keys[5], a[8]); ttls.set(keys[5], Number(a[9])); }
				z(keys[2]).set(a[2], Number(a[4])); trim(keys[2], Number(a[7]));
				if (a[5] !== "") z(keys[3]).set(a[2], Number(a[5]));
				if (a[6] !== "") z(keys[4]).set(a[2], Number(a[6]));
				return 1;
			}
			if (strings.get(keys[0]) !== a[0]) return "moved";
			const day = hashes.get(keys[3]) ?? new Map();
			const n0 = (field) => Number(day.get(field) ?? 0);
			if (a[8] !== "" && n0("held") + n0("spent") + Number(a[5]) > Number(a[8])) return "capped";
			strings.set(keys[0], a[1]);
			for (const [key, score] of [[keys[1], a[3]], [keys[2], a[4]]]) if (score === "-") z(key).delete(a[2]); else if (score !== "") z(key).set(a[2], Number(score));
			for (const [field, delta] of [["held", a[5]], ["spent", a[6]], ["councils", a[7]]]) if (delta !== "0") { day.set(field, String(n0(field) + Number(delta))); hashes.set(keys[3], day); }
			if (a[10] !== "") { z(keys[4]).set(a[10], Number(a[11])); for (const [member, score] of ranked(keys[4])) if (score <= Number(a[12])) z(keys[4]).delete(member); trim(keys[4], Number(a[13])); }
			if (a[15] !== "" && strings.has(keys[5])) strings.set(keys[5], a[15]);
			if (a[16] === "1") strings.delete(keys[6]);
			return "ok";
		},
	};
	return redis;
}
