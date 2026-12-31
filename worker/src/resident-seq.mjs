/**
 * The numbers of the files in a resident's `/inbox`, kept in Valkey (issue #1761, `INT-STEER-INBOX-CONTRACT`).
 *
 * A resident keeps the highest number it acted on, so a number that comes back is an answer it never reads, and nothing says
 * so. The counter files beside the folder (`inbox.seq`, `messages.seq`) cannot promise that alone: the residents' folder is
 * by default in the operating system's temporary folder, which is emptied by itself, and it stays behind when another worker
 * takes the resident over. The answers and the messages are in Valkey anyway, so their numbers are too.
 *
 *   resident:inbox-seq:<name>   HASH { answers, messages }: the highest number taken of each kind. No TTL: it outlives any time a
 *                               resident stands still.
 *
 * A number is taken HERE before the counter file and the answer's file are written, so a crash between them costs a gap and
 * never a number twice. `floor` is the highest one the host knows (its counter file and the files there): a deployment from
 * before this key goes on from it, and so does one whose Valkey was restored from an older backup. Not behind the
 * resident's lease: a holder that lost it can only leave a gap. `again` is a number this holder took and wrote no file with: on a full
 * disk it would else take one at every try. It is that one once more, and only while nobody took a later one.
 * REJECTED: a default folder outside the temporary folder. It repairs one host, asks for a move of what is there, and a
 * worker that takes over still starts at 1.
 */
export const RESIDENT_INBOX_SEQ_PREFIX = "resident:inbox-seq:";
export const residentInboxSeqKey = (name) => `${RESIDENT_INBOX_SEQ_PREFIX}${name}`;
/** What has numbers of its own: each kind has its own folder, and its own counter file. */
export const RESIDENT_INBOX_KINDS = Object.freeze(["answers", "messages"]);

// The value is judged before it is used: one that is no number stops the delivery, where 0 would hand out old numbers again.
const TAKE = `-- resident-inbox-seq
local raw = redis.call('HGET', KEYS[1], ARGV[1])
if raw and not string.match(raw, '^%d+$') then return -1 end
if raw and raw == ARGV[4] then return tonumber(raw) end
local n = math.max(tonumber(raw or '0'), tonumber(ARGV[2])) + 1
if n > tonumber(ARGV[3]) then return -2 end
redis.call('HSET', KEYS[1], ARGV[1], tostring(n))
return n`;

const refused = (code, message) => Object.assign(new Error(message), { code });

/** `take({ name, kind, floor, max, again? })`: the next number, taken. Throws with a closed code where there is none, and what Valkey throws. */
export function makeResidentInboxSeq({ redis } = {}) {
	if (!redis || typeof redis.eval !== "function") throw new TypeError("makeResidentInboxSeq needs a Valkey client");
	return {
		async take({ name, kind, floor, max, again = null }) {
			if (!RESIDENT_INBOX_KINDS.includes(kind) || !Number.isSafeInteger(floor) || floor < 0) throw new TypeError("a resident's inbox number needs its kind and the highest one known");
			const n = Number(await redis.eval(TAKE, 1, residentInboxSeqKey(name), kind, String(floor), String(max), again === null ? "" : String(again)));
			if (n === -1) throw refused("counter-invalid", "the inbox counter in Valkey is not a number");
			if (n === -2) throw refused("counter-full", "the inbox counter is full");
			if (!Number.isSafeInteger(n) || (n <= floor && n !== again)) throw refused("counter-invalid", "the inbox counter in Valkey answered no number");
			return n;
		},
	};
}
