import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The worker's half of the fleet chat's channel (issue #1191, `INT-FLEET-CHAT-CHANNEL`): the frames it writes on the
 * container's stdin after the key frame, and the records it reads off the container's stderr. The runner's half is
 * image/runner/src/fleet-chat.mjs; the image cannot import the worker nor the worker the image, so each side states the
 * format, and worker/test/fleet-chat-channel.test.mjs holds the two byte for byte.
 *
 *   frame   a 4-byte big-endian length, then UTF-8 JSON `{"seq":N,"body":"<JSON text>","mac":"<64 hex>"}`,
 *           `mac = hex(HMAC-SHA256(key, "pi-dispatch-fleet-chat-in\0" + seq + "\0" + body))`, `seq` from 1;
 *   record  one stderr line, `\x1epifc <seq> <type> <mac> <base64 JSON>\n`,
 *           `mac = hex(HMAC-SHA256(key, "pi-dispatch-fleet-chat-out\0" + seq + "\0" + type + "\0" + base64))`.
 *
 * A record proves the CHANNEL, not the content: it was written by the runner's recorder under the segment's key, in
 * order. What a part of the model's answer says is the model's, which the console labels as such.
 */

export const CHAT_RECORD_MARKER = "\x1epifc ";
export const CHAT_IN_DOMAIN = "pi-dispatch-fleet-chat-in";
export const CHAT_OUT_DOMAIN = "pi-dispatch-fleet-chat-out";
export const CHAT_OUT_TYPES = Object.freeze(["ready", "chunk", "call", "done", "fail"]);
/** The longest stderr line read as a record: a 256 KiB record's base64 with its fields and room. */
export const CHAT_LINE_MAX_BYTES = 512 * 1024;
/** Every byte the worker writes on one container's stdin, the key frame among them: the runner's own budget. */
export const CHAT_STDIN_BUDGET_BYTES = 512 * 1024 * 1024;
const MAC_RE = /^[0-9a-f]{64}$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export function chatFrameMac(key, seq, body) {
	return createHmac("sha256", key).update(`${CHAT_IN_DOMAIN}\0${seq}\0${body}`, "utf8").digest("hex");
}

export function chatRecordMac(key, seq, type, payload64) {
	return createHmac("sha256", key).update(`${CHAT_OUT_DOMAIN}\0${seq}\0${type}\0${payload64}`, "utf8").digest("hex");
}

/** One frame, exactly as the runner's decoder reads it. */
export function encodeChatFrame(key, seq, payload) {
	const body = JSON.stringify(payload);
	const json = Buffer.from(JSON.stringify({ seq, body, mac: chatFrameMac(key, seq, body) }), "utf8");
	const prefix = Buffer.alloc(4);
	prefix.writeUInt32BE(json.length, 0);
	return Buffer.concat([prefix, json]);
}

/**
 * The frame writer for one container: `send(payload)` encodes the next frame and hands it to `write`; past the budget
 * it writes nothing and answers false (the runner would break the channel on it), as it does once `close()`d.
 */
export function createChatFrameWriter({ key, write, consumed = 0, budget = CHAT_STDIN_BUDGET_BYTES }) {
	let seq = 0;
	let used = consumed;
	let closed = false;
	return {
		send(payload) {
			if (closed) return false;
			const frame = encodeChatFrame(key, seq + 1, payload);
			if (used + frame.length > budget) return false;
			seq += 1;
			used += frame.length;
			write(frame);
			return true;
		},
		close() {
			closed = true;
		},
		seq: () => seq,
	};
}

/**
 * The stderr reader for one container: `push(chunk)` with bytes as they come, cut anywhere. A complete line that starts
 * with the marker is a record: verified, its `seq` exactly one above the last, its type known, its payload JSON; it goes
 * to `onRecord({ seq, type, payload })`. A record line that fails any of those is dropped (`onDrop(why)`: `mac`,
 * `order`, `type`, `json`, `long`). Every other byte goes to `onOther(buffer)`, the segment's log, unchanged, so the log
 * holds what the resident printed and never a record (a conversation's words stay out of the host's log files).
 * `end()` flushes a last line without its newline.
 */
export function createChatRecordReader({ key, onRecord = () => {}, onDrop = () => {}, onOther = () => {}, lineMax = CHAT_LINE_MAX_BYTES }) {
	let pending = Buffer.alloc(0);
	let lastSeq = 0;
	let skipping = false;
	const marker = Buffer.from(CHAT_RECORD_MARKER, "utf8");
	const judge = (line) => {
		const text = line.toString("utf8");
		const fields = text.slice(CHAT_RECORD_MARKER.length).split(" ");
		if (fields.length !== 4) return onDrop("json");
		const [seqText, type, mac, b64] = fields;
		const seq = /^[1-9][0-9]{0,15}$/.test(seqText) ? Number(seqText) : NaN;
		if (!Number.isSafeInteger(seq) || !MAC_RE.test(mac) || !B64_RE.test(b64)) return onDrop("json");
		const expected = Buffer.from(chatRecordMac(key, seq, type, b64), "hex");
		if (!timingSafeEqual(expected, Buffer.from(mac, "hex"))) return onDrop("mac");
		// A seq at or below the last is a replay, dropped. One past a gap is taken, the gap said: a record lost to a line
		// another writer cut must not silence every record after it for the rest of the segment.
		if (seq <= lastSeq) return onDrop("order");
		if (!CHAT_OUT_TYPES.includes(type)) return onDrop("type");
		let payload;
		try {
			payload = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
		} catch {
			return onDrop("json");
		}
		if (seq > lastSeq + 1) onDrop("gap");
		lastSeq = seq;
		onRecord({ seq, type, payload });
	};
	const line = (bytes) => {
		if (bytes.length >= marker.length && bytes.subarray(0, marker.length).equals(marker)) judge(bytes.subarray(0, bytes.length - (bytes.at(-1) === 0x0a ? 1 : 0)));
		else onOther(bytes);
	};
	return {
		push(chunk) {
			let data = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);
			pending = Buffer.alloc(0);
			for (;;) {
				const nl = data.indexOf(0x0a);
				if (nl < 0) break;
				const one = data.subarray(0, nl + 1);
				data = data.subarray(nl + 1);
				if (skipping) {
					// The rest of a line too long to be a record: dropped with the part already counted.
					skipping = false;
					continue;
				}
				line(one);
			}
			if (data.length > lineMax) {
				// A line past the bound: a record's would be dropped whole; anything else is the resident's own output.
				// A record's line is dropped whole, every chunk of it; anything else is the resident's own output.
				const record = skipping || data.subarray(0, marker.length).equals(marker);
				if (record && !skipping) onDrop("long");
				else if (!record) onOther(data);
				skipping = record;
				data = Buffer.alloc(0);
			}
			pending = data;
		},
		end() {
			if (pending.length > 0 && !skipping) line(pending);
			pending = Buffer.alloc(0);
		},
		lastSeq: () => lastSeq,
	};
}
