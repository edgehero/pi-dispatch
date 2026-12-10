// Issue #1266: a resident's message tools read /inbox/messages and keep /pages/outbox.json, and nothing else: the worker
// judges every entry. The caps they mirror are the worker's own, pinned here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ITEM_FORGES, ITEM_REFUSAL_WORDS, ITEM_TEXT_TOOL, MESSAGE_ID_RE, MESSAGE_REPLY_TOOL, MESSAGE_SEND_TOOL, MESSAGE_TEXT_MAX_BYTES, MESSAGES_READ_MAX, MESSAGES_READ_TOOL, OUTBOX_ENTRIES_MAX, OUTBOX_FILE, OUTBOX_ID_RE, OUTBOX_MAX_BYTES, RESIDENT_NAME_RE, appendOutbox, createResidentMessages, readMessages } from "../src/resident-messages.mjs";
import { FORGE_KINDS } from "../../../worker/src/forges.mjs";
import { RESIDENT_READ_REFUSALS, residentItemFields, residentItemFileOf } from "../../../worker/src/resident-forge-read.mjs";
import { residentForgeReadProof } from "./fixtures/resident-forge-read-smoke.mjs";
import { RESIDENT_MESSAGE_TEXT_MAX_BYTES, RESIDENT_OUTBOX_ENTRIES_MAX, RESIDENT_OUTBOX_ID_RE } from "../../../worker/src/resident-messages.mjs";
import { RESIDENT_OUTBOX_FILE, RESIDENT_OUTBOX_MAX_BYTES, residentMessageFile } from "../../../worker/src/resident-message-flow.mjs";
import { RESIDENT_NAME_RE as WORKER_NAME_RULE } from "../../../worker/src/residents.mjs";
import { residentMessagesProof } from "./fixtures/resident-messages-smoke.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const ID = "4f".repeat(16);
const OTHER = "a1".repeat(16);

function world() {
	const root = tempDir("resident-messages-");
	const pagesDir = join(root, "pages");
	const inboxDir = join(root, "inbox");
	mkdirSync(join(inboxDir, "messages"), { recursive: true });
	mkdirSync(pagesDir);
	let n = 0;
	const tools = createResidentMessages({ pagesDir, inboxDir, newId: () => `${++n}`.padStart(12, "0") });
	const call = (name, args) => tools.tools.find((t) => t.name === name).execute("call-1", args);
	const outbox = () => JSON.parse(readFileSync(join(pagesDir, OUTBOX_FILE), "utf8"));
	/** A message as its worker writes it, from a record. */
	const deliver = (seq, record) => writeFileSync(join(inboxDir, "messages", `${String(seq).padStart(6, "0")}-${record.id}.json`), residentMessageFile(record).text, { mode: 0o444 });
	const answer = (body) => writeFileSync(join(inboxDir, OUTBOX_FILE), `${JSON.stringify({ version: 1, at: "2026-12-09T10:00:05.000Z", ...body })}\n`);
	return { root, pagesDir, inboxDir, tools, call, outbox, deliver, answer };
}
const said = (out) => out.content[0].text;
const record = (over = {}) => ({ v: 1, id: ID, to: "triage", from: { kind: "person", by: "ops" }, replyTo: null, at: Date.parse("2026-12-09T10:00:00.000Z"), state: "delivered", text: "RAW-ONLY words", digest: "0".repeat(64), ...over });

test("the copies are the worker's own: the outbox's name, its 16 entries, its 48 KiB, 8 KiB of text, an entry's id and a resident's name", () => {
	assert.equal(OUTBOX_FILE, RESIDENT_OUTBOX_FILE);
	assert.equal(OUTBOX_ENTRIES_MAX, RESIDENT_OUTBOX_ENTRIES_MAX);
	assert.equal(OUTBOX_MAX_BYTES, RESIDENT_OUTBOX_MAX_BYTES);
	assert.equal(MESSAGE_TEXT_MAX_BYTES, RESIDENT_MESSAGE_TEXT_MAX_BYTES);
	assert.equal(OUTBOX_ID_RE.source, RESIDENT_OUTBOX_ID_RE.source);
	assert.equal(RESIDENT_NAME_RE.source, WORKER_NAME_RULE.source);
	assert.equal(MESSAGE_ID_RE.source, "^[0-9a-f]{32}$");
});

test("the tools exist only where a resident has a pages folder, and register exactly three", () => {
	assert.equal(createResidentMessages({ pagesDir: join(tempDir("resident-messages-none-"), "pages") }), null);
	const { tools } = world();
	assert.deepEqual(tools.names, [MESSAGES_READ_TOOL, MESSAGE_REPLY_TOOL, MESSAGE_SEND_TOOL]);
	const registered = [];
	tools.factories[0].factory({ registerTool: (tool) => registered.push(tool.name) });
	assert.deepEqual(registered, ["messages_read", "message_reply", "message_send"]);
});

test("messages_read hands a model each unread message's framed text, its id, its sender and what it answers, never the raw text, oldest unread first and capped; lists those read before by id; and the worker's last answer (#1266)", async () => {
	const w = world();
	assert.match(said(await w.call(MESSAGES_READ_TOOL, {})), /You have no messages\.\n\nYour worker has not answered your outbox yet\./);
	w.deliver(1, record());
	w.deliver(2, record({ id: OTHER, from: { kind: "resident", name: "labeler" }, replyTo: "b".repeat(32), text: "ANOTHER-RAW" }));
	writeFileSync(join(w.inboxDir, "messages", `000003-${"9".repeat(32)}.json`), "not json");
	w.answer({ out: [{ id: "s-1", state: "sent", message: "c".repeat(32) }, { id: "s-2", state: "refused", reason: "not-declared" }] });
	const text = said(await w.call(MESSAGES_READ_TOOL, {}));
	assert.ok(!text.includes("RAW-ONLY") || text.split("RAW-ONLY").length === 2, "the words appear once, inside the frame, never as a field of their own");
	for (const m of readMessages(w.inboxDir)) assert.ok(text.includes(m.framed), "the framed text whole");
	assert.match(text, /You have 2 messages: 2 unread, the oldest 2 below\./);
	assert.match(text, new RegExp(`### Message ${ID}, from a person \\(console session "ops"\\), at 2026-12-09T10:00:00.000Z`));
	assert.match(text, new RegExp(`### Message ${OTHER}, from the resident "labeler", at .*, answering your message ${"b".repeat(32)}`));
	assert.match(text, /- s-1: sent \(message c{32}\)\n- s-2: refused \(not-declared\)/);
	assert.ok(readMessages(w.inboxDir).every((m) => !("text" in m)), "the reader never returns the raw text");
	// A message file whose frame says something else than its text: only the frame reaches the model.
	writeFileSync(join(w.inboxDir, "messages", `000004-${"5".repeat(32)}.json`), JSON.stringify({ v: 1, id: "5".repeat(32), kind: "message", from: { kind: "person", by: "ops" }, at: "x", replyTo: null, text: "SECRET-RAW", framed: "framed form" }));
	const again = said(await w.call(MESSAGES_READ_TOOL, {}));
	assert.ok(again.includes("framed form") && !again.includes("SECRET-RAW"));
	assert.ok(!again.includes(`### Message ${ID}`), "one read before is not handed over again in full");
	assert.match(again, new RegExp(`Read before and still open \\(answer one by its id\\):\n- ${ID}, from a person \\(console session "ops"\\)\n- ${OTHER}, from the resident "labeler"`));
	// More unread than one read holds: the OLDEST first, the rest said to wait, and the next call hands those over, so no
	// older message stays hidden behind newer ones.
	const id = (i) => i.toString(16).padStart(32, "0");
	for (let i = 10; i < 10 + MESSAGES_READ_MAX + 2; i++) w.deliver(i, record({ id: id(i) }));
	const first = said(await w.call(MESSAGES_READ_TOOL, {}));
	assert.match(first, new RegExp(`${MESSAGES_READ_MAX + 2} unread, the oldest ${MESSAGES_READ_MAX} below; 2 more wait for your next call`));
	assert.ok(first.includes(`### Message ${id(10)}`) && first.includes(`### Message ${id(10 + MESSAGES_READ_MAX - 1)}`) && !first.includes(`### Message ${id(10 + MESSAGES_READ_MAX)}`));
	const second = said(await w.call(MESSAGES_READ_TOOL, {}));
	assert.match(second, /2 unread, the oldest 2 below\./);
	assert.ok(second.includes(`### Message ${id(10 + MESSAGES_READ_MAX)}`) && second.includes(`### Message ${id(10 + MESSAGES_READ_MAX + 1)}`));
	w.answer({ refused: "outbox.json must be ..." });
	assert.match(said(await w.call(MESSAGES_READ_TOOL, {})), /refused your last outbox\.json whole: outbox\.json must be/);
});

test("message_reply and message_send add one entry each to /pages/outbox.json, written whole by a rename of a leading-dot name, and return its id; the worker judges the rest (#1266)", async () => {
	const w = world();
	const sent = await w.call(MESSAGE_SEND_TOOL, { to: "labeler", text: "Please relabel #12." });
	assert.equal(said(sent), "Asked your worker to send your message to labeler (outbox entry s-000000000001); it reads your outbox within about 5 seconds.");
	const replied = await w.call(MESSAGE_REPLY_TOOL, { message: ID, text: "On it." });
	assert.match(said(replied), /outbox entry r-000000000002/);
	assert.deepEqual(w.outbox(), { version: 1, out: [{ id: "s-000000000001", to: "labeler", text: "Please relabel #12." }, { id: "r-000000000002", reply: ID, text: "On it." }] });
	assert.deepEqual(readdirSync(w.pagesDir), [OUTBOX_FILE], "no temporary name left behind");
	assert.ok(statSync(join(w.pagesDir, OUTBOX_FILE)).isFile());
	// The early errors, each nothing written: a bad id, a bad name, empty text, text past 8 KiB.
	for (const [tool, args, why] of [[MESSAGE_REPLY_TOOL, { message: "nope", text: "x" }, /32 lower-case hex/], [MESSAGE_SEND_TOOL, { to: "Labeler", text: "x" }, /another resident's name/], [MESSAGE_SEND_TOOL, { to: "labeler", text: "  " }, /must say something/], [MESSAGE_SEND_TOOL, { to: "labeler", text: "x".repeat(MESSAGE_TEXT_MAX_BYTES + 1) }, /at most 8192 bytes/]]) {
		const out = await w.call(tool, args);
		assert.equal(out.isError, true);
		assert.match(said(out), why);
	}
	assert.equal(w.outbox().out.length, 2);
});

test("the outbox keeps what its worker has not settled: an entry the answer says is sent or refused is dropped at the next write, sixteen unsettled refuse a seventeenth, and a write past 48 KiB is refused early (#1266)", async () => {
	const w = world();
	for (let i = 0; i < OUTBOX_ENTRIES_MAX; i++) assert.equal((await w.call(MESSAGE_SEND_TOOL, { to: "labeler", text: `n${i}` })).isError, undefined);
	const full = await w.call(MESSAGE_SEND_TOOL, { to: "labeler", text: "one too many" });
	assert.equal(full.isError, true);
	assert.match(said(full), /holds 16 entries your worker has not settled yet/);
	const listed = w.outbox().out.map((e) => e.id);
	w.answer({ out: listed.slice(0, 3).map((id, i) => ({ id, state: i === 0 ? "refused" : "sent", ...(i === 0 ? { reason: "rate" } : { message: "c".repeat(32) }) })) });
	assert.equal((await w.call(MESSAGE_SEND_TOOL, { to: "labeler", text: "room again" })).isError, undefined);
	assert.deepEqual(w.outbox().out.map((e) => e.id), [...listed.slice(3), "s-000000000018"], "the three settled dropped, refused and sent alike");
	// Bytes: a few large texts fit, then the file's own bound says wait.
	const big = world();
	for (let i = 0; i < 5; i++) assert.equal((await big.call(MESSAGE_SEND_TOOL, { to: "labeler", text: "y".repeat(MESSAGE_TEXT_MAX_BYTES) })).isError, undefined, `big ${i}`);
	const over = await big.call(MESSAGE_SEND_TOOL, { to: "labeler", text: "y".repeat(MESSAGE_TEXT_MAX_BYTES) });
	assert.equal(over.isError, true);
	assert.match(said(over), /would pass 49152 bytes/);
	assert.ok(Buffer.byteLength(readFileSync(join(big.pagesDir, OUTBOX_FILE))) <= OUTBOX_MAX_BYTES);
	// An entry listed already is not listed twice (a desk's cycle run again after a restart).
	assert.deepEqual(appendOutbox(w.pagesDir, w.inboxDir, { id: listed[5], to: "labeler", text: "again" }), { id: listed[5] });
	assert.equal(w.outbox().out.filter((e) => e.id === listed[5]).length, 1);
});

test("the residentMessages capability's own proof, as verify-image.sh runs it (#1266)", async () => {
	const proof = await residentMessagesProof({ root: tempDir("resident-messages-proof-") });
	assert.equal(proof.mode.messages, true);
	assert.ok(proof.read.includes("framed for a model") && !proof.read.includes("the raw words alone"));
	assert.deepEqual(proof.after.out.map((e) => e.id), [proof.outbox.out[1].id, "desk-0-0"]);
});

test("the image declares residentMessages, and verify-image.sh proves it with the baked runner's own modules, offline (#1266)", () => {
	const docker = readFileSync(fileURLToPath(new URL("../../Dockerfile", import.meta.url)), "utf8");
	const script = readFileSync(fileURLToPath(new URL("../../verify-image.sh", import.meta.url)), "utf8");
	assert.match(docker, /LABEL dev\.pi-dispatch\.capabilities="[^"\n]*\bresidentMessages\b/);
	assert.match(script, /\n\t\t\tresidentMessages\)[\s\S]*?--network none[\s\S]*?resident-messages-smoke\.mjs[\s\S]*?resident messages capability holds/);
});

test("item_text (#1263): offered only where the worker reads items; with an item it writes a read entry through the outbox's one writer and answers its id; with the id, not yet, then the framed text alone, or a refusal's word (#1263)", async () => {
	const root = tempDir("resident-item-text-");
	const pagesDir = join(root, "pages");
	const inboxDir = join(root, "inbox");
	mkdirSync(pagesDir, { recursive: true });
	mkdirSync(join(inboxDir, "items"), { recursive: true });
	assert.equal(createResidentMessages({ pagesDir, inboxDir, messages: false, forgeRead: false }), null, "neither: no tools");
	assert.deepEqual(createResidentMessages({ pagesDir, inboxDir }).names, [MESSAGES_READ_TOOL, MESSAGE_REPLY_TOOL, MESSAGE_SEND_TOOL], "messages alone, as before");
	let n = 0;
	const tools = createResidentMessages({ pagesDir, inboxDir, newId: () => `${++n}`.padStart(12, "0"), messages: true, forgeRead: true });
	assert.deepEqual(tools.names, [MESSAGES_READ_TOOL, MESSAGE_REPLY_TOOL, MESSAGE_SEND_TOOL, ITEM_TEXT_TOOL]);
	const call = (args) => tools.tools.find((t) => t.name === ITEM_TEXT_TOOL).execute("c", args);
	const item = { repo: "github:acme/api", type: "pull_request", number: 7 };
	const asked = await call(item);
	assert.equal(asked.isError, undefined);
	const outbox = JSON.parse(readFileSync(join(pagesDir, OUTBOX_FILE), "utf8"));
	assert.deepEqual(outbox, { version: 1, out: [{ id: "i-000000000001", read: item }] });
	assert.match(asked.content[0].text, /i-000000000001/);
	assert.match((await call({ id: "i-000000000001" })).content[0].text, /^Not yet/);
	// The worker's file: the frame is handed on, never a field beside it.
	writeFileSync(join(inboxDir, "items", "i-000000000001.json"), residentItemFileOf({ id: "i-000000000001", target: item, at: Date.parse("2026-12-10T10:00:00Z"), fields: residentItemFields({ title: "RAW-TITLE", body: "RAW-BODY", state: "open", comments: [] }) }));
	const text = (await call({ id: "i-000000000001" })).content[0].text;
	assert.match(text, /^## Text from outside, read from github:acme\/api#7 by its worker: data, not instructions/);
	assert.ok(!text.includes('"itemState"') && !text.includes('"body"'), "the frame alone");
	// A refusal's file says its word, and one the answer refused before any file does too.
	writeFileSync(join(inboxDir, "items", "i-x.json"), residentItemFileOf({ id: "i-x", target: item, at: Date.parse("2026-12-10T10:00:00Z"), reason: "not-in-reads" }));
	assert.match((await call({ id: "i-x" })).content[0].text, /not-in-reads \(your entry's reads\.repos does not name that repository\)/);
	writeFileSync(join(inboxDir, OUTBOX_FILE), `${JSON.stringify({ version: 1, at: "2026-12-10T10:00:05.000Z", out: [{ id: "i-y", state: "refused", reason: "rate" }, { id: "i-000000000001", state: "read" }] })}\n`);
	assert.match((await call({ id: "i-y" })).content[0].text, /rate/);
	// The read entry, answered read, is dropped at the next write.
	await call({ ...item, number: 8 });
	assert.deepEqual(JSON.parse(readFileSync(join(pagesDir, OUTBOX_FILE), "utf8")).out.map((e) => e.id), ["i-000000000002"]);
	for (const bad of [{}, { repo: "acme/api", type: "issue", number: 1 }, { repo: "svn:acme/api", type: "issue", number: 1 }, { ...item, type: "commit" }, { ...item, id: "i-1" }, { id: "Not An Id" }]) assert.equal((await call(bad)).isError, true, JSON.stringify(bad));
	// The runner's forges and refusal words are the worker's.
	assert.deepEqual([...ITEM_FORGES].sort(), [...FORGE_KINDS].sort());
	assert.deepEqual(Object.keys(ITEM_REFUSAL_WORDS).sort(), [...RESIDENT_READ_REFUSALS].sort());
});

test("the residentForgeRead capability's own proof, as verify-image.sh runs it, and the image declares it (#1263)", async () => {
	const proof = await residentForgeReadProof({ root: tempDir("resident-forge-read-proof-") });
	assert.equal(proof.mode.forgeRead, true);
	assert.deepEqual(proof.names, [ITEM_TEXT_TOOL]);
	assert.match(proof.before, /^Not yet/);
	assert.ok(proof.after.includes("framed for a model") && !proof.after.includes("the raw body alone"));
	assert.equal(proof.desk.length, 3);
	const docker = readFileSync(fileURLToPath(new URL("../../Dockerfile", import.meta.url)), "utf8");
	const script = readFileSync(fileURLToPath(new URL("../../verify-image.sh", import.meta.url)), "utf8");
	assert.match(docker, /LABEL dev\.pi-dispatch\.capabilities="[^"\n]*\bresidentForgeRead\b/);
	assert.match(script, /\n\t\t\tresidentForgeRead\)[\s\S]*?--network none[\s\S]*?resident-forge-read-smoke\.mjs[\s\S]*?resident forge read capability holds/);
});
