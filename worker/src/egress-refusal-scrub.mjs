/**
 * Take a job's own secrets out of a host name the proxy refused (issue #1416, REQ-EGRESS-ALLOWLIST), before the name is stored
 * or logged anywhere. An agent can put anything it holds into a name it asks for (`<token>.example.com`), and a refused name is
 * kept for seven days and read on a page.
 *
 * `redact-secrets.mjs` cannot do it: the proxy lowercases a name, writes other bytes as `%xx`, and a dot may stand anywhere in a
 * value. So a name is read as its letters and digits alone, and every LABEL that holds part of a run of `RUN` (8) of them that is
 * also in a secret is replaced whole. A secret is looked for as it is, in hexadecimal, in base64 (at each of its three
 * positions, ordinary and URL-safe alike once the signs are gone) and in base32 (at each of its five), which are how a value is
 * written when it has to fit a name; and each of those backwards. A label that could be such a value of a secret nobody here knows, a known token's shape or
 * `LONG` (40) characters or more, is replaced as well.
 *
 * NOT DEFENDED, and said in docs/egress.md: a value the job changes in a way this does not know, or sends in pieces under eight
 * characters. Only operators see a refused name; everyone else gets counts.
 */
import { REDACTED, TOKEN_SHAPES } from "./redact-secrets.mjs";

const RUN = 8;
const LONG = 40;
/** The most of one secret that is read: past it are file bodies, whose first 8 KiB is what a name could carry a part of. */
const SECRET_MAX = 8 * 1024;
const SHAPES = TOKEN_SHAPES.map((shape) => new RegExp(shape.source, "i"));
const plain = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

function base32(bytes) {
	const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
	let bits = 0;
	let held = 0;
	let out = "";
	for (const byte of bytes) {
		held = (held << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			out += alphabet[(held >> bits) & 31];
		}
		held &= (1 << bits) - 1;
	}
	return out;
}

/** A secret's parts that are secret: a URL's without its host name, which is a place and not a credential. */
function partsOf(value) {
	let url;
	try {
		url = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? new URL(value) : null;
	} catch {
		url = null;
	}
	if (url === null || url.hostname === "") return [value];
	const decoded = (text) => {
		try {
			return decodeURIComponent(text);
		} catch {
			return text;
		}
	};
	return [url.username, url.password, decoded(url.username), decoded(url.password), url.pathname, decoded(url.pathname), url.search, decoded(url.search), url.hash];
}

/** Every run of `RUN` letters and digits in every spelling of `values`, as a set. */
function runsOf(values) {
	const runs = new Set();
	const add = (text) => {
		for (let i = 0; i + RUN <= text.length; i += 1) runs.add(text.slice(i, i + RUN));
	};
	for (const value of values) {
		if (typeof value !== "string") continue;
		for (const part of partsOf(value)) {
			const text = part.slice(0, SECRET_MAX);
			if (plain(text).length < RUN) continue;
			add(plain(text));
			const bytes = Buffer.from(text, "utf8");
			add(bytes.toString("hex"));
			for (let lead = 0; lead < 3; lead += 1) add(plain(Buffer.concat([Buffer.alloc(lead), bytes]).toString("base64").slice(lead === 0 ? 0 : lead + 1)));
			for (let lead = 0; lead < 5; lead += 1) add(base32(Buffer.concat([Buffer.alloc(lead), bytes])).slice(Math.ceil((lead * 8) / 5)));
		}
	}
	return runs;
}

/**
 * `makeHostScrub(values)` is `(host) => { host, hidden }`: the name with each such label written `[redacted]`, and whether any
 * was. `values` are the job's secrets (`secretValuesOf`). Never throws: a name it cannot read is hidden whole.
 */
export function makeHostScrub(values = []) {
	let runs = null; // built at the first name: most jobs are refused nothing
	return (raw) => {
		try {
			runs ??= runsOf(values);
			let name = String(raw);
			try {
				name = decodeURIComponent(name);
			} catch {
				// not percent-encoding: read as it is
			}
			const labels = name.toLowerCase().split(".");
			const letters = [];
			labels.forEach((label, at) => {
				for (const ch of plain(label)) letters.push([ch, at]);
			});
			const text = letters.map(([ch]) => ch).join("");
			const bad = new Set();
			// Backwards too, by turning the name and not the secrets: the set, the costly part, stays as it is.
			const turned = letters.map(([ch]) => ch).reverse().join("");
			for (let i = 0; i + RUN <= text.length; i += 1) {
				if (runs.has(text.slice(i, i + RUN)) || runs.has(turned.slice(text.length - i - RUN, text.length - i))) for (let j = i; j < i + RUN; j += 1) bad.add(letters[j][1]);
			}
			labels.forEach((label, at) => {
				// What is not a name's own character is not repeated either: it is a page's text from here on.
				if (label.length >= LONG || SHAPES.some((shape) => shape.test(label)) || /[^a-z0-9_:[\]-]/.test(label)) bad.add(at);
			});
			return { host: labels.map((label, at) => (bad.has(at) ? REDACTED : label)).join("."), hidden: bad.size > 0 };
		} catch {
			return { host: REDACTED, hidden: true };
		}
	};
}
