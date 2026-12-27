/** Byte-comparing fake for state-machine tests; the real Lua is separately exercised against Valkey. */
export function modelSelectionRedis() {
	const store = new Map();
	const ttls = new Map();
	const hash = (key) => { if (!(store.get(key) instanceof Map)) store.set(key, new Map()); return store.get(key); };
	return {
		store, ttls,
		get: async (key) => store.get(key) ?? null,
		hget: async (key, field) => store.get(key)?.get(field) ?? null,
		hgetall: async (key) => Object.fromEntries(store.get(key) ?? []),
		set: async (key, value) => { store.set(key, value); ttls.delete(key); return "OK"; },
		del: async (...keys) => { for (const key of keys) { store.delete(key); ttls.delete(key); } return keys.length; },
		incr: async (key) => { const next = Number(store.get(key) ?? 0) + 1; store.set(key, String(next)); return next; },
		decr: async (key) => { const next = Number(store.get(key) ?? 0) - 1; store.set(key, String(next)); return next; },
		expire: async () => 1,
		eval: async (_script, _count, key, expected, next, ttl = 0, login, at) => {
			// Issue #1605: a login's cooldown is a field of its model's hash.
			if (key.startsWith("dispatch:model-cooldown:logins:")) {
				const rows = hash(key);
				if (JSON.parse(rows.get(login) ?? "null")?.until > Number(expected)) return 0;
				for (const [id, raw] of rows) if (JSON.parse(raw).until <= Number(at)) rows.delete(id);
				rows.set(login, next);
				ttls.set(key, Math.max(ttls.get(key) ?? 0, Number(ttl)));
				return 1;
			}
			if (key.startsWith("dispatch:model-cooldown:")) {
				if (JSON.parse(store.get(key) ?? "null")?.until > Number(expected)) return 0;
			} else if ((store.get(key) ?? "") !== expected) return 0;
			store.set(key, next);
			if (Number(ttl) > 0) ttls.set(key, Number(ttl)); else ttls.delete(key);
			return 1;
		},
	};
}
