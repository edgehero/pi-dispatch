/**
 * A process that dies after its n-th call (issue #1361): every method of the things handed out by `watch` counts, and the call
 * after `n` throws, as do all later ones, since a dead process does nothing more. `calls()` says how many there were.
 */
export function killedAfter(n = Number.POSITIVE_INFINITY) {
	let count = 0;
	const step = () => {
		count += 1;
		if (count > n) throw Object.assign(new Error("killed"), { code: "KILLED" });
	};
	const watch = (target, { only = null, wrap = {}, later = false } = {}) => new Proxy(target, {
		get(object, key) {
			const value = object[key];
			if (typeof value !== "function") return value;
			return (...args) => {
				if (only === null || only.includes(key)) {
					// A thing that answers with a promise fails with one.
					if (later) try { step(); } catch (error) { return Promise.reject(error); }
					else step();
				}
				const got = value.apply(object, args);
				return wrap[key] ? Promise.resolve(got).then(wrap[key]) : got;
			};
		},
	});
	return { watch, step, calls: () => count, dead: () => count > n };
}
