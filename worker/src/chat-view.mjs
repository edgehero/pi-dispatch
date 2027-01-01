/**
 * The terminal chat's screens (issue #647, REQ-TERMINAL-CHAT): the LIVE view of a running job (its transcript as it is
 * written, a status line, and an editor that steers it) and the REPLY view of a parked one (its question and an editor
 * that answers it). Drawn with pi-tui, the renderer pi itself uses, so the operator sees a run the way pi shows a chat.
 *
 * EVERY ENTRY IS HOSTILE TEXT. The transcript is agent-written, and the agent read issues, files and web pages anyone
 * could have authored. The console redacts the job's secrets and the worker escapes control characters before an entry
 * is published, but a terminal is a far richer target than an HTML page (an escape sequence can retitle the window,
 * rewrite the clipboard over OSC 52, draw a fake prompt, or turn a link's visible text into another target over OSC 8),
 * so this module trusts neither and scrubs again: `scrubForTerminal` removes every C0 control but newline and tab, DEL,
 * every C1 control (0x80 to 0x9f: a lone 0x9b is CSI on some terminals), ESC with it, the bidi controls that reorder
 * what is shown (a U+202E makes `exe.txt` read as `txt.exe`), and the characters that are invisible or that pi-tui
 * measures at a width the terminal does not draw them at (zero-width spaces and joiners, U+2060, U+FEFF, the soft
 * hyphen, the tag block U+E0000 to U+E007F, Hangul fillers and leading jamo), so a line can neither hide text nor
 * misalign the screen; it clips an entry to 64 KiB. Hyperlinks are turned off in pi-tui
 * (`setCapabilityOverrides({hyperlinks: false})`; a test records that call and draws a link with and without it), so a
 * markdown link prints its target beside its text and nothing on the screen can point somewhere it does not say.
 * pi-tui's Markdown does not decode HTML entities, so an `&#x1b;` in the text stays those six characters (a test holds
 * that).
 *
 * MARKDOWN IS A PARSER WITH LIMITS, SO ITS INPUT IS BOUNDED FIRST. pi-tui's Markdown recurses per nesting level (a
 * blockquote 55 levels deep, or a LaTeX group 1,266 deep, overflows the stack) and its emphasis pass is quadratic (64
 * KiB of `*a ` takes 20 s). LaTeX recurses on commands as well as braces: `\sqrt\sqrt...x` and `\frac a\frac a...`
 * nest with no brace at all and overflow at 1,600 to 2,000 commands (measured, pi-tui 1.2.0, `$...$`, `$$...$$` and
 * `\[...\]` alike), so a brace bound alone is not one. `markdownPlan` therefore draws an entry as plain text when a
 * line stacks more than `MARKDOWN_MAX_DEPTH` quote or list markers or the entry holds more than
 * `MARKDOWN_MAX_DELIMITERS` emphasis and link delimiters, and turns LaTeX off when braces nest past
 * `LATEX_MAX_BRACE_DEPTH` or the entry holds more than `LATEX_MAX_COMMANDS` backslashes (every command starts with
 * one, so this bounds command nesting of every kind without parsing LaTeX); a render that throws anyway falls back
 * to plain text for that entry alone. And whatever throws, the terminal is given back: while a screen runs, an
 * uncaught exception, an unhandled rejection, SIGINT, SIGTERM and SIGHUP each leave the alternate screen, show the
 * cursor and end raw mode before the process exits (`guardTerminal`).
 *
 * pi-tui IS LOADED LAZILY (`loadPiTui`), so `chat-cli.mjs`, the fork path and every test of the pure helpers here run
 * without it, and the worker's boot path never touches it.
 *
 * WHEN THE EDITOR IS HIDDEN, THE SCREEN SAYS WHY. A viewer token (the console's role rule: viewers read status only, and
 * never a transcript), a read-only console, a run whose trigger did not arm steering, and an armed run whose inbox is
 * closed each have their own sentence (`editorAvailability`), so a missing box is never mistaken for a broken one.
 */
import { ownWordsIn, parseSetInput, questionSetOf, SET_COMMANDS, setLines } from "./question-set.mjs";
import { requestCommandPlaces } from "./request-contract.mjs";
import { closedSiteTrusted } from "./closed-sites.mjs";
import { isTodo, parseTodoInput, TODO_COMMANDS, todoSaidText, todoUntilHere, todoWhereText } from "./question-todo.mjs";

/** The most bytes of one entry's text the screen keeps; the rest is cut and the cut is said. */
export const ENTRY_MAX_BYTES = 64 * 1024;

/** How many lines of a tool call or result are shown until `e` expands them. */
export const TOOL_PREVIEW_LINES = 8;

/** The most entries one screen keeps; older ones scroll away for good (the run page keeps the rest for 24 hours). */
export const ENTRIES_MAX = 2000;

/** How often the status line asks `/api/run` again. */
export const STATUS_POLL_MS = 5000;

/** How long the reply view waits for the transcript stream to deliver the question before it points at the forge. */
export const QUESTION_TIMEOUT_MS = 10_000;

/** The most quote and list markers one line may stack and still be drawn as markdown. */
export const MARKDOWN_MAX_DEPTH = 8;

/** The most emphasis and link delimiters (`*`, `_`, `~`, `[`) an entry may hold and still be drawn as markdown. */
export const MARKDOWN_MAX_DELIMITERS = 2000;

/** The deepest brace nesting an entry may hold and still have its LaTeX rendered. */
export const LATEX_MAX_BRACE_DEPTH = 16;

/**
 * The most backslashes an entry may hold and still have its LaTeX rendered: about a sixth of the 1,600 nested commands
 * that overflow, since the stack left depends on where the render runs. A longer formula shows as its source.
 */
export const LATEX_MAX_COMMANDS = 256;

/**
 * How an assistant entry may be drawn: `{markdown, latex}`. Linear in the text, and run before pi-tui's Markdown ever
 * sees it (the module comment says why). Indentation-nested lists are not counted: pi-tui draws 80 levels of them in a
 * millisecond; it is quote and list MARKERS stacked on one line that recurse.
 */
export function markdownPlan(text) {
	const s = String(text ?? "");
	let delimiters = 0;
	let braces = 0;
	let deepest = 0;
	let commands = 0;
	for (let i = 0; i < s.length; i += 1) {
		const c = s.charCodeAt(i);
		if (c === 42 || c === 95 || c === 126 || c === 91) delimiters += 1;
		else if (c === 92) commands += 1;
		else if (c === 123) deepest = Math.max(deepest, (braces += 1));
		else if (c === 125 && braces > 0) braces -= 1;
	}
	if (delimiters > MARKDOWN_MAX_DELIMITERS) return { markdown: false, latex: false };
	for (const line of s.split("\n")) {
		let depth = 0;
		let i = 0;
		for (;;) {
			while (line[i] === " " || line[i] === "\t") i += 1;
			if (line[i] === ">") {
				depth += 1;
				i += 1;
				continue;
			}
			const m = /^(?:[-*+]|[0-9]{1,9}[.)])(?=[ \t])/.exec(line.slice(i, i + 12));
			if (!m) break;
			depth += 1;
			i += m[0].length;
		}
		if (depth > MARKDOWN_MAX_DEPTH) return { markdown: false, latex: false };
	}
	return { markdown: true, latex: deepest <= LATEX_MAX_BRACE_DEPTH && commands <= LATEX_MAX_COMMANDS };
}

const EXIT_CODE_OF_SIGNAL = Object.freeze({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 });

/**
 * While a screen runs, give the terminal back however the process ends: an uncaught exception or unhandled rejection
 * calls `restore()`, prints one scrubbed line naming the failure, and exits 1; SIGINT, SIGTERM and SIGHUP call
 * `restore()` and exit 130, 143 and 129. (Ctrl+C in raw mode is a key, not a signal, and is the screen's own detach; a
 * SIGINT here came from `kill`.) Without this a throw inside a render, which pi-tui runs from a timer, would leave the
 * shell in the alternate screen with no cursor and no echo. Returns the function that removes the handlers. `proc` is
 * the seam (`on`, `removeListener`, `exit`).
 */
export function guardTerminal({ restore, proc = process, err = (line) => process.stderr.write(`${line}\n`) }) {
	const handlers = {};
	const fail = (e) => {
		restore();
		err(`error: the chat screen failed (${scrubForTerminal(e?.message ?? String(e), { maxBytes: 512 }).replace(/\n/g, " ")}); the terminal was restored`);
		proc.exit(1);
	};
	handlers.uncaughtException = fail;
	handlers.unhandledRejection = fail;
	for (const [signal, code] of Object.entries(EXIT_CODE_OF_SIGNAL)) {
		handlers[signal] = () => {
			restore();
			proc.exit(code);
		};
	}
	for (const [event, handler] of Object.entries(handlers)) proc.on(event, handler);
	return () => {
		for (const [event, handler] of Object.entries(handlers)) proc.removeListener(event, handler);
	};
}

/** The pinned renderer, imported only when a screen is drawn. */
export function loadPiTui() {
	return import("@earendil-works/pi-tui");
}

// C0 but tab and newline, DEL, C1 (ESC is in C0), the bidi embedding, override, isolate and mark controls, the soft
// hyphen, zero-width space, non-joiner and joiner, word joiner, BOM, Hangul leading jamo and fillers, and the tag block.
const UNSAFE_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u1100-\u115f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]/gu;

/**
 * Text that is safe to hand a terminal: `\r\n` and a lone `\r` become a newline (a bare CR would let a line overwrite
 * itself), a tab becomes four spaces, every other control and bidi character is removed, and the result is cut to
 * `maxBytes` of UTF-8 on a character boundary with "[cut: N more bytes]" said after it.
 */
export function scrubForTerminal(text, { maxBytes = ENTRY_MAX_BYTES } = {}) {
	let s = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").replace(UNSAFE_RE, "");
	const bytes = Buffer.byteLength(s, "utf8");
	if (bytes <= maxBytes) return s;
	let cut = Buffer.from(s, "utf8").subarray(0, maxBytes).toString("utf8");
	// A multi-byte character split by the byte cut decodes as U+FFFD; drop it rather than show a stray box.
	if (cut.endsWith("�")) cut = cut.slice(0, -1);
	s = `${cut}\n[cut: ${bytes - Buffer.byteLength(cut, "utf8")} more bytes]`;
	return s;
}

/**
 * What the operator typed into the live view's editor:
 *   - `/later <text>`: a follow-up, read once the agent would otherwise stop (`{kind: "followUp", text}`);
 *   - `/withdraw <id>`: take a queued or written message back (`{kind: "withdraw", id}`);
 *   - `/plans`: how full each plan is, for this person alone and nothing the run reads (`{kind: "plans"}`, issue #1746);
 *   - any other text: a steer, read after the current tool calls (`{kind: "steer", text}`);
 *   - blank: `{kind: "empty"}`; a slash word the view does not know: `{refusal}` (so `/latr fix it` is never sent to the
 *     agent as a message by a typo).
 * A message that should begin with a slash is sent with two (`//etc/hosts is wrong` sends `/etc/hosts is wrong`).
 */
export function parseChatInput(text) {
	const s = String(text ?? "");
	const trimmed = s.trim();
	if (trimmed === "") return { kind: "empty" };
	if (trimmed.startsWith("//")) return { kind: "steer", text: trimmed.slice(1) };
	if (!trimmed.startsWith("/")) return { kind: "steer", text: s };
	const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
	const word = m?.[1] ?? "";
	const rest = (m?.[2] ?? "").trim();
	if (word === "later") return rest === "" ? { refusal: "/later needs the message after it: /later <text>" } : { kind: "followUp", text: rest };
	if (word === "withdraw") {
		if (!/^[0-9a-f]{32}$/.test(rest)) return { refusal: "/withdraw needs a message id (32 lowercase hex characters, as the send printed it)" };
		return { kind: "withdraw", id: rest };
	}
	if (word === "plans") return rest === "" ? { kind: "plans" } : { refusal: "/plans takes nothing after it" };
	return { refusal: `/${word.slice(0, 20)} is not a chat command (use /later <text>, /withdraw <id> or /plans; start a message with // to send a leading slash)` };
}

/** The most plans and lines of one the screen writes; a console that sends more is cut, never trusted. */
const PLANS_MAX = 32, PLAN_LINES_MAX = 24;
/** `/api/plans`' answer as text (issue #1746): each plan with the time of its number, then a line for each limit. The words are the console's. */
export function plansText(json) {
	const said = (v) => typeof v === "string" && v !== "";
	const plans = (Array.isArray(json?.plans) ? json.plans : []).filter((plan) => said(plan?.name)).slice(0, PLANS_MAX);
	// Issue #1778: an agent of a machine is no plan a job runs on, so it never takes the place of this sentence.
	const none = !plans.every((plan) => plan.agent === true) ? null : json?.partial === true ? "No plan was read, and not every machine's could be." : "No machine says that it has a plan signed in.";
	if (plans.length === 0) return none;
	return scrubForTerminal([...(none === null ? [] : [none]), ...plans.flatMap((plan) => [`${plan.name}${said(plan.read) ? `, ${plan.read}` : ""}`, ...(Array.isArray(plan.lines) ? plan.lines : []).filter(said).slice(0, PLAN_LINES_MAX).map((line) => `  ${line}`)]), ...(json.partial === true && none === null ? ["Not every machine's plans could be read."] : [])].join("\n"), { maxBytes: 8192 });
}

/**
 * Whether the editor is shown, and if not, the sentence the screen shows in its place. `mode` is `"live"` or
 * `"reply"`; `who` is `/api/whoami`'s `{role, readOnly}`; `info` is `/api/run`'s answer (`steer: {armed, open}`).
 */
export function editorAvailability({ mode, who, info }) {
	if (who?.role !== "operator") {
		return { shown: false, reason: mode === "reply" ? "You are signed in with a viewer token: only an operator can answer a parked run." : "You are signed in with a viewer token: you see the run's status only (transcripts and messages are an operator's)." };
	}
	if (who?.readOnly) return { shown: false, reason: "The console is read-only (PI_CONSOLE_READ_ONLY=1), so nothing can be sent from here." };
	if (mode === "reply") return { shown: true };
	// null is the console saying the inbox could not be read, which is not the same answer as "not armed".
	if (info?.steer?.armed === null) return { shown: false, reason: "Whether this run takes messages could not be read right now; the status line checks again every few seconds." };
	if (info?.steer?.armed !== true) return { shown: false, reason: "This run's trigger does not take messages (no \"steer\": true), so you can watch it but not steer it." };
	if (info?.steer?.open === null) return { shown: false, reason: "Whether the run's inbox is open could not be read right now; the status line checks again every few seconds." };
	if (info?.steer?.open !== true) return { shown: false, reason: "The run's inbox is closed (it has not started taking messages yet, or it is ending), so nothing can be sent right now." };
	return { shown: true };
}

const intOf = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** The status line from `/api/run`'s answer: the run, its state, its progress counts and whether it takes messages. */
export function statusText(info) {
	const run = info?.run ?? {};
	const id = liveJobIdOf(info) ?? "?";
	const parts = [`run ${id}`];
	if (typeof run.target === "string" && run.target !== "") parts.push(run.target);
	if (typeof info?.state === "string") parts.push(info.state);
	const p = info?.progress ?? {};
	const counts = [["turns", intOf(p.turns)], ["steps", intOf(p.steps)], ["failed", intOf(p.failed)]].filter(([, n]) => n !== null).map(([k, n]) => `${k} ${n}`);
	if (counts.length > 0) parts.push(counts.join(", "));
	if (info?.steer?.armed === true) parts.push(info.steer.open === true ? "inbox open" : "inbox closed");
	if (info?.transcript?.ended === true) parts.push(`ended (${typeof info.transcript.outcome === "string" ? info.transcript.outcome : "unknown"})`);
	return scrubForTerminal(parts.join("  |  "), { maxBytes: 1024 }).replace(/\n/g, " ");
}

const KINDS = Object.freeze({ user: "user", assistant: "assistant", "tool-call": "tool call", "tool-result": "tool result", compaction: "compaction", note: "note", reset: "restart", skipped: "skipped", end: "end", skill: "skill" });

/** Issue #1201: the most calls whose short line a screen remembers, so a failed result can name what it asked. */
export const CALL_LINES_MAX = 256;
const CALL_TOKEN_RE = /^[0-9a-f]{16}$/;

/**
 * One JSON transcript entry (`{id, kind, ts, text, tool, error, truncated, outcome, call, line, ms}`, the console's
 * `/api/transcript?format=json` data) as what the screen draws: a header, the scrubbed body, and whether it is drawn as
 * markdown (assistant text) or plain. Null for an event that is not an entry. Every field is re-checked here; nothing
 * the stream sent is used by shape alone.
 *
 * Issue #1201: a tool call's header carries its short line (`line`), and `calls` (a Map of call token to that line, which
 * the screen keeps) lets a failed result's header say which call it answers: "for npm test". Both scrubbed.
 */
export function entryView(raw, calls = null) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
	const kind = Object.hasOwn(KINDS, raw.kind) ? raw.kind : "note";
	const tool = typeof raw.tool === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(raw.tool) ? raw.tool : null;
	const ts = Number.isSafeInteger(raw.ts) && raw.ts >= 0 && raw.ts < 8.64e15 ? new Date(raw.ts).toISOString().slice(11, 19) : null;
	const call = (kind === "tool-call" || kind === "tool-result") && typeof raw.call === "string" && CALL_TOKEN_RE.test(raw.call) ? raw.call : null;
	const line = kind === "tool-call" && typeof raw.line === "string" && raw.line !== "" ? scrubForTerminal(raw.line, { maxBytes: 800 }).replace(/\n/g, " ") : null;
	if (line !== null && call !== null && calls instanceof Map) {
		calls.set(call, line);
		while (calls.size > CALL_LINES_MAX) calls.delete(calls.keys().next().value);
	}
	const answers = kind === "tool-result" && raw.error === true && call !== null && calls instanceof Map && calls.has(call) ? `for ${calls.get(call)}` : null;
	const header = [KINDS[kind], tool, line, raw.error === true ? "error" : null, answers, ts ? `${ts} UTC` : null, raw.truncated === true ? "truncated" : null].filter(Boolean).join("  ");
	let body;
	if (kind === "reset") body = "The session file was rewritten; what follows starts over.";
	else if (kind === "skipped") body = "A line was left out (too large or unreadable).";
	else if (kind === "end") body = `The run is over (${typeof raw.outcome === "string" ? scrubForTerminal(raw.outcome, { maxBytes: 64 }) : "unknown"}).`;
	else body = typeof raw.text === "string" ? scrubForTerminal(raw.text) : "";
	return { id: typeof raw.id === "string" ? raw.id : null, kind, header, body, markdown: kind === "assistant", tool: kind === "tool-call" || kind === "tool-result" };
}

/** A tool entry's body as shown: its first `TOOL_PREVIEW_LINES` lines and how many more, or all of it when expanded. */
export function toolBody(body, expanded) {
	const lines = String(body).split("\n");
	if (expanded || lines.length <= TOOL_PREVIEW_LINES) return lines.join("\n");
	return `${lines.slice(0, TOOL_PREVIEW_LINES).join("\n")}\n[${lines.length - TOOL_PREVIEW_LINES} more lines: press e to expand]`;
}

/** The last assistant entry's scrubbed text in a list of raw entries, or null: the parked run's question. */
export function lastAssistantText(entries) {
	for (let i = entries.length - 1; i >= 0; i -= 1) {
		const v = entryView(entries[i]);
		if (v?.kind === "assistant" && v.body.trim() !== "") return v.body;
	}
	return null;
}

// Plain SGR, so the theme needs no colour library; tests strip exactly these and then require no ESC at all.
const sgr = (open, close) => (s) => `\u001b[${open}m${s}\u001b[${close}m`;
const ident = (s) => s;

/** The screen's colours. `plain` (identity everywhere) is what tests draw with. */
export function chatTheme({ plain = false } = {}) {
	const f = plain ? () => ident : sgr;
	const bold = f(1, 22);
	const dim = f(2, 22);
	return {
		bold,
		dim,
		accent: f(36, 39),
		warn: f(33, 39),
		bad: f(31, 39),
		markdown: { heading: bold, link: f(4, 24), linkUrl: dim, code: f(36, 39), codeBlock: ident, codeBlockBorder: dim, quote: f(3, 23), quoteBorder: dim, hr: dim, listBullet: f(36, 39), bold, italic: f(3, 23), strikethrough: f(9, 29), underline: f(4, 24) },
		editor: { borderColor: dim, selectList: { selectedPrefix: ident, selectedText: ident, description: dim, scrollInfo: dim, noMatch: dim } },
	};
}

/**
 * One chat screen on pi-tui: the transcript in a follow-the-end scroll view, a status line, a notice area (results,
 * refusals, a pending y/n), and an editor or the sentence that replaces it. Returns its handles; nothing here talks to
 * the console. `pi` is the pi-tui module, `terminal` a pi-tui Terminal (a `ProcessTerminal`, or a test's fake).
 *
 * KEYS: Ctrl+C detaches (`onDetach`); Esc moves focus between the editor and the transcript; with the transcript
 * focused (or no editor) `e` expands and folds every tool entry, and the arrows and PgUp/PgDn scroll (pi-tui's own
 * viewport keys); Enter in the editor calls `onSubmit(text)`, Shift+Enter starts a new line. While `confirm` waits, only
 * y, n, Esc and Ctrl+C are read (Ctrl+C answers no AND detaches).
 *
 * `proc` is the process seam `guardTerminal` hooks from `start` to `stop`.
 */
export function makeChatScreen({ pi, terminal, theme = chatTheme(), onSubmit = () => {}, onDetach = () => {}, proc = process, err }) {
	// No OSC 8: a link's target is printed beside its text, so nothing on the screen points somewhere it does not say.
	pi.setCapabilityOverrides({ hyperlinks: false, images: null });
	const tui = new pi.TuiAltScreen(terminal, true);
	const entries = [];
	// Issue #1201: each call's short line by its token, so a failed result can say which call it answers.
	const callLines = new Map();
	let expanded = false;
	let pending = null;
	let running = false;
	let unguard = null;

	/** Leave the alternate screen, show the cursor, end raw mode: once, and never throwing. */
	const restore = () => {
		if (!running) return;
		running = false;
		try {
			tui.stop({ preserveScreen: true });
		} catch {
			try {
				terminal.write("\u001b[?2004l\u001b[?1049l\u001b[?25h");
			} catch {
				// nothing more can be written
			}
		}
		try {
			if (proc?.stdin?.isTTY) proc.stdin.setRawMode?.(false);
		} catch {
			// not a TTY after all
		}
	};

	// Issue #1743: a body that is a function is written for the width it is drawn at, since a command that breaks is not the command.
	const fitted = (body) => ({ render: (width) => new pi.Text(body(Math.max(1, width - 2)), 1, 0).render(width), invalidate() {}, setText() {} });
	const plainBody = (v) => typeof v.body === "function" ? fitted(v.body) : new pi.Text(v.tool ? toolBody(v.body, expanded) : v.body, 1, 0);
	const blockOf = (v) => {
		const plan = v.markdown ? markdownPlan(v.body) : null;
		const plainNote = plan && !plan.markdown ? "  plain text (nested too deeply for markdown)" : "";
		const header = new pi.Text(theme.dim(`${v.header}${plainNote}`), 0, 0);
		const body = plan?.markdown ? new pi.Markdown(v.body, 1, 0, theme.markdown, undefined, { renderLatex: plan.latex }) : plainBody(v);
		return { v, header, body };
	};
	const transcriptDoc = {
		render(width) {
			const out = [];
			for (const b of entries) {
				let lines = [];
				if (b.v.body !== "") {
					try {
						lines = b.body.render(width);
					} catch {
						// A parser limit the plan did not foresee: this entry alone is drawn as plain text from now on.
						b.body = plainBody({ ...b.v, tool: false });
						b.header.setText(theme.dim(`${b.v.header}  plain text (markdown could not draw it)`));
						lines = b.body.render(width);
					}
				}
				out.push(...b.header.render(width), ...lines, "");
			}
			return out;
		},
		invalidate() {
			for (const b of entries) {
				b.header.invalidate();
				b.body.invalidate();
			}
		},
	};
	const transcript = new pi.ScrollView(transcriptDoc, { follow: "end", primary: true, overscroll: "chain", scrollbar: "auto" });
	const status = new pi.Text("", 0, 0);
	const notice = new pi.Text("", 0, 0);
	const hiddenReason = new pi.Text("", 0, 0);
	const editor = new pi.Editor(tui, theme.editor, { paddingX: 1 });
	let editorShown = false;
	const slot = {
		render: (width) => (editorShown ? editor.render(width) : hiddenReason.render(width)),
		invalidate() {
			editor.invalidate();
			hiddenReason.invalidate();
		},
		handleInput: (data) => (editorShown ? editor.handleInput(data) : undefined),
	};
	// Focus holder for the transcript: `e` toggles tool expansion; everything else is the viewport's.
	const transcriptKeys = { render: () => [], invalidate() {}, handleInput() {} };
	editor.onSubmit = (text) => {
		editor.addToHistory?.(text);
		onSubmit(text);
	};
	const dock = new pi.VStack([
		{ component: status, shrink: 1, minSize: 0 },
		{ component: notice, shrink: 1, minSize: 0 },
		{ component: slot, shrink: 1, minSize: 1 },
	]);
	const root = new pi.VStack([
		{ component: transcript, basis: 0, grow: 1, shrink: 1, minSize: 1 },
		{ component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
	]);
	tui.setLayoutRoot(root);

	tui.addInputListener((data) => {
		if (pi.isKeyRelease(data)) return undefined;
		if (pi.matchesKey(data, "ctrl+c")) {
			if (pending) settle(false);
			onDetach();
			return { consume: true };
		}
		if (pending) {
			if (data === "y" || data === "Y") settle(true);
			else if (data === "n" || data === "N" || pi.matchesKey(data, "escape")) settle(false);
			return { consume: true };
		}
		if (pi.matchesKey(data, "escape") && editorShown) {
			tui.setFocus(tui.getFocusedComponent() === editor ? transcriptKeys : editor);
			tui.requestRender();
			return { consume: true };
		}
		if (data === "e" && (!editorShown || tui.getFocusedComponent() !== editor)) {
			expanded = !expanded;
			for (const b of entries) if (b.v.tool) b.body.setText(toolBody(b.v.body, expanded));
			tui.requestRender();
			return { consume: true };
		}
		return undefined;
	});

	function settle(answer) {
		const p = pending;
		pending = null;
		setNotice(answer ? "sending..." : "not sent");
		p?.(answer);
	}

	function setNotice(text, tone = null) {
		const scrubbed = scrubForTerminal(text, { maxBytes: 4096 });
		notice.setText(scrubbed === "" ? "" : tone ? theme[tone](scrubbed) : scrubbed);
		tui.requestRender();
	}

	return {
		tui,
		root,
		editor,
		/** Add one raw transcript entry (the stream's JSON); returns false for a value that is not one. */
		addEntry(raw) {
			const v = entryView(raw, callLines);
			if (!v) return false;
			entries.push(blockOf(v));
			if (entries.length > ENTRIES_MAX) entries.splice(0, entries.length - ENTRIES_MAX);
			tui.requestRender();
			return true;
		},
		/** A plain block that is not a transcript entry (the reply view's question, a pointer to the forge). */
		addBlock(header, body, { markdown = false } = {}) {
			entries.push(blockOf({ id: null, kind: "note", header: scrubForTerminal(header, { maxBytes: 1024 }), body: typeof body === "function" ? (width) => scrubForTerminal(body(width)) : scrubForTerminal(body), markdown, tool: false }));
			tui.requestRender();
		},
		setStatus(text) {
			status.setText(theme.bold(scrubForTerminal(text, { maxBytes: 1024 }).replace(/\n/g, " ")));
			tui.requestRender();
		},
		setNotice,
		/** Show the editor (focused) or, in its place, `reason`. */
		setEditor(availability) {
			editorShown = availability?.shown === true;
			hiddenReason.setText(editorShown ? "" : theme.warn(scrubForTerminal(availability?.reason ?? "", { maxBytes: 1024 })));
			tui.setFocus(editorShown ? editor : transcriptKeys);
			tui.requestRender();
		},
		get editorShown() {
			return editorShown;
		},
		get expanded() {
			return expanded;
		},
		/** Show `lines` and ask y/n in the notice area; resolves true for y. */
		confirm(lines) {
			if (pending) settle(false);
			setNotice([...lines, "Send it? y/n"].join("\n"), "accent");
			return new Promise((resolve) => {
				pending = resolve;
			});
		},
		start() {
			running = true;
			unguard = guardTerminal({ restore, proc, ...(err ? { err } : {}) });
			tui.start();
		},
		stop() {
			if (pending) settle(false);
			unguard?.();
			unguard = null;
			restore();
		},
	};
}

/** The id a run's messages and stream go to: its active (recovery) job when it has one, else its own. */
export function liveJobIdOf(info) {
	if (typeof info?.activeJobId === "string" && info.activeJobId !== "") return info.activeJobId;
	if (typeof info?.run?.jobId === "string" && info.run.jobId !== "") return info.run.jobId;
	// A running job has no record yet, so `run.jobId` is null and the id asked about is the job's own.
	return typeof info?.run?.id === "string" && info.run.id !== "" ? info.run.id : null;
}

/**
 * The live view. Streams the run's JSON transcript into the screen (operators only: a viewer gets the status line and
 * the sentence that says why), polls `/api/run` every `pollMs` for the status line and whether the inbox is open, and
 * sends what the editor submits as the console's `steer` or `steer-withdraw` action, each previewed and confirmed on
 * screen (y/n). Resolves `{detached: true}` on Ctrl+C (the run goes on), or `{ended: true, info}` once the run is no
 * longer live (its stream sent `done`, or the poll says another mode), with `/api/run`'s fresh answer so the caller can
 * switch to the reply or fork mode.
 *
 * `lookup` is the `/api/run` query (`{id}` or `{url}`); `timers` is the seam for the poll (`setInterval`/`clearInterval`);
 * `onScreen(screen)` hands a test the screen to draw and type into.
 */
export async function runLiveView({ client, lookup, info: first, who, pi, terminal, theme = chatTheme(), pollMs = STATUS_POLL_MS, timers = { setInterval, clearInterval }, onScreen = () => {}, proc = process }) {
	let info = first;
	let finished = false;
	let poller = null;
	let streaming = false;
	const abort = new AbortController();
	let resolveView;
	const result = new Promise((resolve) => {
		resolveView = resolve;
	});
	const finish = (value) => {
		if (finished) return;
		finished = true;
		abort.abort();
		if (poller !== null) timers.clearInterval(poller);
		screen.stop();
		resolveView(value);
	};
	const requery = async () => {
		const got = await client.run(lookup).catch(() => null);
		return got?.status === 200 && got.json ? got.json : null;
	};
	const screen = makeChatScreen({
		pi,
		terminal,
		theme,
		proc,
		onDetach: () => finish({ detached: true }),
		onSubmit: (text) => void submit(text),
	});
	onScreen(screen);
	const jobId = liveJobIdOf(info);

	async function submit(text) {
		// pi-tui's Editor empties itself on Enter; a message that is refused or not confirmed is put back to be fixed.
		const keep = () => screen.editor.getText() === "" && screen.editor.setText(text);
		const parsed = parseChatInput(text);
		if (parsed.kind === "empty") return;
		if (parsed.refusal) {
			keep();
			return screen.setNotice(parsed.refusal, "warn");
		}
		if (parsed.kind === "plans") {
			const got = await client.getJson("/api/plans").catch(() => null);
			return got?.status === 200 ? screen.setNotice(plansText(got.json)) : screen.setNotice(typeof got?.json?.error === "string" ? got.json.error : "how full the plans are could not be read", "warn");
		}
		const target = liveJobIdOf(info) ?? jobId;
		const [name, body] = parsed.kind === "withdraw" ? ["steer-withdraw", { jobId: target, id: parsed.id }] : ["steer", { jobId: target, text: parsed.text, mode: parsed.kind }];
		const lines = [];
		let got;
		try {
			got = await client.act(name, body, { print: (l) => lines.push(l), confirm: () => screen.confirm(lines) });
		} catch (e) {
			keep();
			return screen.setNotice(e?.message ?? "the console could not be asked", "bad");
		}
		if (got.refusal) {
			keep();
			return screen.setNotice(got.refusal, "bad");
		}
		if (got.declined) {
			keep();
			return screen.setNotice("not sent");
		}
		if (got.unchanged) return screen.setNotice(lines.join("\n"));
		const r = got.result ?? {};
		if (name === "steer-withdraw") return screen.setNotice(`withdrew message ${r.id ?? parsed.id}${r.guaranteed === true ? " (it was still queued: the run never sees it)" : " (best effort: the agent may already have read it)"}`, "accent");
		screen.setNotice(`sent message ${r.id ?? "?"} as a ${parsed.kind === "followUp" ? "follow-up" : "steer"}${typeof r.state === "string" ? ` (${r.state})` : ""}; /withdraw ${r.id ?? "<id>"} takes it back`, "accent");
	}

	screen.setStatus(statusText(info));
	screen.setEditor(editorAvailability({ mode: "live", who, info }));
	if (who?.role !== "operator") screen.setNotice("Waiting for the run to end; Ctrl+C detaches.");
	screen.start();

	poller = timers.setInterval(async () => {
		const fresh = await requery();
		if (finished || !fresh) return;
		info = fresh;
		screen.setStatus(statusText(info));
		const keep = screen.editor.getText();
		const was = screen.editorShown;
		screen.setEditor(editorAvailability({ mode: "live", who, info }));
		if (was && screen.editorShown) screen.editor.setText(keep);
		// A viewer has no stream to say `done` (nor an operator whose stream failed or never existed): for them the poll
		// is the way to learn the run is no longer live. A running stream is left to reach `done`, so nothing is cut short.
		if (info.mode !== "live" && !streaming) finish({ ended: true, info });
	}, pollMs);

	if (who?.role === "operator" && jobId !== null && info?.transcript?.exists !== false) {
		streaming = true;
		const path = `/api/transcript?${new URLSearchParams({ id: jobId, format: "json" })}`;
		client
			.stream(path, {
				signal: abort.signal,
				onState: (s) => {
					if (s.relogin) screen.setNotice("the console ended this sign-in; signing in again");
					else if (s.waiting) screen.setNotice(`the stream dropped; reconnecting in ${Math.ceil(s.waiting / 1000)} s`);
				},
				onEvent: (ev) => {
					if (ev.event === "oversize") return screen.addBlock("skipped", "An entry larger than 256 KiB was left out.");
					if (ev.event !== "entry") return;
					let parsed = null;
					try {
						parsed = JSON.parse(ev.data);
					} catch {
						return;
					}
					screen.addEntry(parsed);
				},
			})
			.then(async (end) => {
				if (end?.detached || finished) return;
				const fresh = await requery();
				finish({ ended: true, info: fresh ?? info, outcome: end?.done ?? null });
			})
			.catch((e) => {
				// The poll is now the only way to learn the run ended.
				streaming = false;
				if (finished) return;
				screen.setNotice(`${e?.message ?? "the transcript stream failed"}. The status line still updates; Ctrl+C detaches.`, "bad");
			});
	} else if (who?.role === "operator") {
		screen.setNotice("No live transcript: not published (PI_LIVE_TRANSCRIPTS=0), expired, or not started yet. The status line still updates.");
	}
	return result;
}

/**
 * The parked run's question: the last assistant entry of its JSON transcript (kept 24 hours after the run), read to the
 * stream's `done` within `timeoutMs`. Returns `{question}` or `{pointer}` (a sentence naming the forge link) when the
 * transcript cannot be read (a viewer, no stream, an expired one, nothing said).
 */
export async function questionOf({ client, info, who, timeoutMs = QUESTION_TIMEOUT_MS, timers = { setTimeout, clearTimeout } }) {
	const link = typeof info?.forgeLink === "string" && /^https?:\/\//.test(info.forgeLink) ? scrubForTerminal(info.forgeLink, { maxBytes: 2048 }) : null;
	const pointer = { pointer: link ? `The question is on ${link}` : "The question is in the run's last comment on its issue (no transcript to read it from)." };
	const jobId = typeof info?.run?.jobId === "string" ? info.run.jobId : null;
	if (who?.role !== "operator" || jobId === null || info?.transcript?.exists !== true) return pointer;
	const entries = [];
	const abort = new AbortController();
	const timer = timers.setTimeout(() => abort.abort(), timeoutMs);
	try {
		await client.stream(`/api/transcript?${new URLSearchParams({ id: jobId, format: "json" })}`, {
			signal: abort.signal,
			onEvent: (ev) => {
				if (ev.event !== "entry" || entries.length >= ENTRIES_MAX) return;
				try {
					entries.push(JSON.parse(ev.data));
				} catch {
					// not an entry
				}
			},
		});
	} catch {
		return pointer;
	} finally {
		timers.clearTimeout(timer);
	}
	const text = lastAssistantText(entries);
	return text === null ? pointer : { question: text };
}

/**
 * Issue #1743: one step as the terminal draws it. Its command stands on lines of its own with nothing before them, so that what a
 * person selects is what they run, and so does the text of a message. Nothing is filled in here: where a command needs what an
 * earlier step showed, it says which step and what to put in its place. A line wider than `width` is broken here and not by the terminal, each
 * part after the first set further in, and what stands above it says so: selected here, it would be two commands.
 */
const BROKEN_IN = "    ";
/** One character as a person sees it, with the marks on it. */
const SEEN = new Intl.Segmenter("en", { granularity: "grapheme" });
/** `line` in parts that fit: the first `first` columns wide, each after it `rest`, and at least one character in each. */
function partsOf(line, first, rest, measure) {
	const out = [];
	let part = "", used = 0, room = first;
	for (const { segment } of SEEN.segment(line)) {
		const wide = measure(segment);
		if (part !== "" && used + wide > room) {
			out.push(part);
			[part, used, room] = ["", 0, rest];
		}
		part += segment;
		used += wide;
	}
	return [...out, part];
}
function commandLines(command, width, measure) {
	const lines = command.split("\n");
	const widest = Math.max(...lines.map(measure));
	if (widest <= width) return ["", command, ""];
	const room = Math.max(1, width - BROKEN_IN.length);
	const broken = lines.flatMap((line) => partsOf(line, width, room, measure).map((part, i) => (i === 0 ? part : `${BROKEN_IN}${part}`)));
	return [`   Do not copy it here: this window is too narrow, so a line goes on below itself, set in. Make it ${widest + 2} columns wide, or copy it on the task's page.`, "", ...broken, ""];
}

/** Said in the terminal once its last step is ticked and nobody told pi (issue #1872), as the console's pages say it. */
const TODO_ALL_TICKED = "All of it is ticked, and pi doesn't know it yet.";
const allTicked = (todo) => Array.isArray(todo?.steps) && todo.steps.length > 1 && todo.steps.every((step) => step.done === true || step.skip !== undefined);

/** What pi tried before it asked (issue #1745): what was closed to it, as pi-dispatch counted it, and then what pi says it did. */
function triedLines(todo) {
	const sites = (Array.isArray(todo.closedSites) ? todo.closedSites : []).filter((site) => site.count > 0);
	const tried = Array.isArray(todo.tried) ? todo.tried : [];
	if (sites.length === 0 && tried.length === 0) return [];
	const why = { unlisted: "it is on no list", "blocked-everyone": "everyone's block list has it", "blocked-project": "its project's block list has it" };
	// As on the page: a name a stranger may have chosen is never offered as it stands (`closedSiteTrusted`).
	const opening = (site) => (site.tool !== undefined || closedSiteTrusted(site) ? `. /open ${site.host} lets pi ${site.tool === undefined ? "read it" : "search"}` : `. Its name may come from somebody who may not start a job, so look at it yourself before you type /open ${site.host}`);
	return ["", "What pi tried first:", ...sites.map((site) => site.open !== undefined ? `- ${site.host} is open now, and pi has not looked since. /open ${site.host} lets it look again` : `- It could not ${site.tool === undefined ? `open ${site.host}` : `${site.tool.does}, which needs ${site.host}`}: ${why[site.reason] ?? "it is closed"}. ${site.count === 1 ? "Once" : `${site.count} times`}${site.runs > 1 ? `, in ${site.runs} runs` : ""}${site.reason === "unlisted" ? opening(site) : ""}`), ...tried.map((one) => `- ${one.did}: ${one.ended}`)];
}

function stepLines(step, i, steps, width, measure) {
	const n = i + 1;
	const over = typeof step.over === "string" ? step.over : "it is over already";
	const mark = step.skip !== undefined ? "-" : step.done === true ? "x" : " ";
	const said = step.skip === n ? ` (${step.by}: ${over})` : step.skip !== undefined ? ` (not needed since step ${step.skip})` : step.done === true ? ` (${step.by})` : "";
	// Issue #1872: one step has no box, since /done says it all.
	const out = [steps.length === 1 ? `${step.text}${said}` : `${n}. [${mark}] ${step.text}${said}`];
	if (step.where !== undefined) out.push(`   ${todoWhereText(step.where)}`);
	for (const [k, part] of (step.parts ?? []).entries()) out.push(`   ${n}.${k + 1} ${part}`);
	if (typeof step.deletes === "string") out.push(`   Careful: ${step.deletes}`);
	if (typeof step.command === "string") {
		const shown = new Map(steps.slice(0, i).flatMap((s, k) => (s.value !== undefined ? [[s.value.name, { n: k + 1, label: s.value.label }]] : [])));
		for (const name of new Set(requestCommandPlaces(step.command, [...shown.keys()]).map((place) => place.name))) out.push(`   Put what step ${shown.get(name).n} showed (${shown.get(name).label}) in place of {${name}}, inside single quotes.`);
		out.push(...commandLines(step.command, width, measure));
		if (step.lost === "command") out.push("   It looked like it held a key, so pi-dispatch never kept that part. It would not work like this.");
		else if (step.source === "pi") out.push("   pi wrote this. No file of the project has it, so read it before you run it.");
		else if (step.source !== undefined) out.push(`   The same as ${step.source.path}, ${step.source.from === step.source.to ? `line ${step.source.from}` : `lines ${step.source.from} to ${step.source.to}`}`);
	}
	if (step.open !== undefined) out.push(`   ${step.open.label}: ${step.open.url}`);
	else if (step.lost === "open") out.push("   Its address held a key, so pi-dispatch never kept it.");
	if (step.message !== undefined) {
		const { to, subject, text, files = [] } = step.message;
		out.push(`   To: ${to}`, ...(subject !== undefined ? [`   Subject: ${subject}`] : []), "", text, "", ...(files.length > 0 ? [`   With ${files.map((file) => (typeof file === "string" ? file : file.file)).join(", ")}, from the task's page in the console`] : []));
		if (step.lost === "message") out.push("   A part of it looked like a key, so pi-dispatch never kept that. Read it before you send it.");
	}
	if (typeof step.changes === "string") out.push(`   Changes: ${step.changes}`);
	if (typeof step.then === "string") out.push(`   Then: ${step.then}`);
	if (typeof step.over === "string" && step.done !== true && steps.length > 1) out.push(`   If "${step.over}", type /over ${n}`);
	return out;
}

/**
 * Issue #1470: a To do's words as the reply view draws them, from an operator's run document (`info.todo`): what is asked, each
 * step with its number and its tick, the day, the cost and that it is an estimate, whom it is for, what pi wants back
 * and does next, the hold it is under, and a report whose run did not start. Empty for a role that is handed none. `width` is the columns there are, and `measure` how many of them a text takes.
 */
export function todoLines(todo, { width = Number.POSITIVE_INFINITY, measure = (text) => [...text].length } = {}) {
	if (todo === null || typeof todo !== "object") return "";
	const steps = Array.isArray(todo.steps) ? todo.steps : [];
	const hold = todo.hold ?? null;
	const back = todo.returned ?? null;
	// What pi calls each thing it wants back, or the plain word where it gave it no name.
	const wanted = todo.report !== null && typeof todo.report === "object" ? Object.entries(todo.report).map(([part, name]) => (typeof name === "string" ? name : `a ${part}`)) : [];
	return [
		...(typeof todo.text === "string" && todo.text !== "" ? [todo.text] : []),
		...(steps.length > 0 ? ["", ...steps.flatMap((step, i) => stepLines(step, i, steps, width, measure))] : []),
		...triedLines(todo),
		...(todo.neededBy ? ["", `Needed by ${todo.neededBy.date}: ${todo.neededBy.why}`] : []),
		...(todo.outsideCost ? [`Costs outside: about ${todo.outsideCost.amount} ${todo.outsideCost.currency}${todo.outsideCost.note ? ` ${todo.outsideCost.note}` : ""}, pi's estimate. pi never buys or books; pi-dispatch pays none of it and counts none of it.`] : []),
		...(typeof todo.for === "string" ? [`For ${todo.for}`] : []),
		...(wanted.length > 0 ? [`pi wants back: ${wanted.join(", ")}`] : []),
		...(todo.report?.photo ? ["A photo is added in the console, on the task's page. Here it is reported without one."] : []),
		...(typeof todo.effects?.done === "string" ? [`Once it is done: ${todo.effects.done}`] : []),
		...(typeof todo.effects?.cannot === "string" ? [`If it cannot be done: ${todo.effects.cannot}`] : []),
		...(hold ? [`${hold.kind === "ordered" ? "Ordered" : "Put off"} by ${hold.by} until ${todoUntilHere(hold.until)}${hold.moved ? `, a day ${hold.moved.by} moved it to` : ""}${!hold.note ? "" : hold.noteBy ? `. Note by ${hold.noteBy}: ${hold.note}` : `: ${hold.note}`}`] : []),
		...(back ? ["", `${back.by} ${todoSaidText(back.outcome)}${back.reference ? `, reference ${back.reference}` : ""}${back.date ? `, date ${back.date}` : ""}${back.photo ? ", with a photo" : ""}${back.note ? `: ${back.note}` : ""}`, `Its run did not start (${back.reason}), so it asks again. Once that is settled, /again sends that report once more.`] : []),
	].join("\n");
}

/**
 * The reply view: the question (as markdown) and a multi-line editor whose Enter sends the console's `parked-answer`
 * action for the run's job, previewed and confirmed on screen. A refusal is printed as the console sent it, and the
 * editor stays for another try. Resolves `{answered: true, result}` or `{detached: true}`. Issue #1470: an open To do takes its
 * own commands (`parseTodoInput`), each the console action it names; a tick, a hold or a release leaves it open and keeps the
 * view, with the To do as it then is, and a report resolves as an answer does. Issue #1566: an open set takes commands too
 * (`parseSetInput`), which gather an answer for each question here; only /send asks the console, for all of them as one answer.
 */
export async function runReplyView({ client, info, who, question, pi, terminal, theme = chatTheme(), onScreen = () => {}, proc = process }) {
	let finished = false;
	let resolveView;
	const result = new Promise((resolve) => {
		resolveView = resolve;
	});
	const finish = (value) => {
		if (finished) return;
		finished = true;
		screen.stop();
		resolveView(value);
	};
	const jobId = typeof info?.run?.jobId === "string" ? info.run.jobId : null;
	const fresh = info?.question?.mode === "fresh" && info.question.state === "open" ? info.question : null;
	// Issue #1165: an open choice question, in either mode, is answered with `/choose` and one of its keys, or in the person's own words (issue #1566).
	const choosing = info?.question?.state === "open" && info.question.options === "choice" ? info.question : null;
	// Issue #1470: an open To do, in either mode, is reported and never answered.
	const todo = isTodo(info?.question) && info.question.state === "open" ? info.question : null;
	// Its last report, where that report's run did not start: what `/again` sends.
	let last = info?.todo?.returned ?? null;
	// Issue #1566: an open set, answered one question at a time and sent as one; `given` is what was answered so far.
	const set = info?.question?.state === "open" ? questionSetOf({ questions: info?.set }) : null;
	let given = {};
	const choiceKeys = Array.isArray(choosing?.choiceKeys) ? choosing.choiceKeys.filter((key) => typeof key === "string") : [];
	const screen = makeChatScreen({ pi, terminal, theme, proc, onDetach: () => finish({ detached: true }), onSubmit: (text) => void submit(text) });
	onScreen(screen);

	async function submit(text) {
		if (String(text).trim() === "") return;
		// pi-tui's Editor empties itself on Enter; an answer that is refused or not confirmed is put back for another try.
		const keep = () => screen.editor.getText() === "" && screen.editor.setText(text);
		const lines = [];
		let got;
		try {
			if (todo) {
				const typed = parseTodoInput(text, { ...todo, last });
				if (typed.refusal) {
					keep();
					return screen.setNotice(typed.refusal, "bad");
				}
				got = await client.act(typed.action, typed.body, { print: (l) => lines.push(l), confirm: () => screen.confirm(lines) });
				if (!got.refusal && !got.declined && !["todo-report", "todo-site"].includes(typed.action)) {
					const now = await client.run({ id: jobId ?? info?.run?.id }).catch(() => null);
					const fresh = now?.status === 200 ? now.json : null;
					if (fresh?.todo) last = fresh.todo.returned ?? null;
					if (fresh?.todo) screen.addBlock("the To do now", (width) => todoLines({ ...fresh.todo, text: null }, { width, measure: pi.visibleWidth }).trim());
					// Issue #1872: a tick tells pi nothing. After the last one it is asked at once, by the report's own preview, whose no leaves the To do as it is. Where pi
					// asked for something back, the person types that with /done.
					if (typed.action === "todo-tick" && typed.body.done === true && allTicked(fresh?.todo)) {
						if (Object.keys(fresh.todo.report ?? {}).length > 0) return screen.setNotice(`${TODO_ALL_TICKED} Type /done with what pi asked for.`, "accent");
						lines.length = 0;
						got = await client.act("todo-report", { questionId: todo.id, generation: todo.generation, outcome: "done" }, { print: (l) => lines.push(l), confirm: () => screen.confirm(lines) });
						if (got.refusal) return screen.setNotice(got.refusal, "bad");
						if (got.declined) return screen.setNotice(`${TODO_ALL_TICKED} /done tells it.`, "accent");
						return finish({ answered: true, result: got.result ?? {} });
					}
					return screen.setNotice(`${got.unchanged ? lines[0] ?? "Nothing was changed" : got.result?.change?.summary ?? "done"}. It is still open: report it once it is done.`, "accent");
				}
			}
			else if (set) {
				const typed = parseSetInput(text, set, given);
				if (typed.refusal) {
					keep();
					return screen.setNotice(typed.refusal, "bad");
				}
				if (typed.given) {
					given = typed.given;
					screen.addBlock("your answers so far", setLines(set, given));
					const left = set.filter((q) => given[q.key] === undefined).length;
					return screen.setNotice(left === 0 ? "Every question has an answer: /send previews them all." : `${left} of ${set.length} still open.`, "accent");
				}
				// Judged by the console's planner, which refuses one that is still open by its name; nothing is sent before its preview.
				got = await client.act(fresh ? "question-answer" : "parked-answer", { ...(fresh ? { questionId: fresh.id, generation: fresh.generation } : { jobId }), answers: typed.send }, { print: (l) => lines.push(l), confirm: () => screen.confirm(lines) });
			}
			// Issue #1165: a choice question takes `/choose <key>`, or the person's own words (issue #1566): on its record in fresh mode, as the parked run's
			// answer in resume mode, where the console sends the choice and its label, or the words, as the reply.
			else if (choosing) {
				const chose = /^\/choose[ \t]+([a-z][a-z0-9-]{0,23})$/.exec(String(text).trim());
				if (chose ? choiceKeys.length > 0 && !choiceKeys.includes(chose[1]) : !ownWordsIn(text)) {
					keep();
					return screen.setNotice(`This question takes /choose and one of its keys${choiceKeys.length > 0 ? ` (${choiceKeys.join(", ")})` : ""}, or your own words.`, "bad");
				}
				const said = chose ? { ...(fresh ? { decision: "choice" } : {}), choice: chose[1] } : { text };
				const ask = fresh ? ["question-answer", { questionId: fresh.id, generation: fresh.generation, ...said }] : ["parked-answer", { jobId, ...said }];
				got = await client.act(ask[0], ask[1], { print: (l) => lines.push(l), confirm: () => screen.confirm(lines) });
			} else if (fresh) {
				// Issue #917: an open fresh-mode question is answered on its record (the console's `question-answer`), with
				// `/approve` and `/decline [reason]` read as its decision where it takes one.
				const said = String(text).trim();
				const decision = fresh.options === "approve-decline" ? (/^\/approve$/.test(said) ? "approve" : /^\/decline(?:\s|$)/.test(said) ? "decline" : null) : null;
				if (fresh.options === "approve-decline" && decision === null) {
					keep();
					return screen.setNotice("This question takes /approve, or /decline followed by an optional reason.", "bad");
				}
				got = await client.act("question-answer", { questionId: fresh.id, generation: fresh.generation, ...(decision ? { decision, text: decision === "decline" ? said.replace(/^\/decline\s*/, "") : "" } : { text }) }, { print: (l) => lines.push(l), confirm: () => screen.confirm(lines) });
			} else got = await client.act("parked-answer", { jobId, text }, { print: (l) => lines.push(l), confirm: () => screen.confirm(lines) });
		} catch (e) {
			keep();
			return screen.setNotice(e?.message ?? "the console could not be asked", "bad");
		}
		if (got.refusal) {
			keep();
			return screen.setNotice(got.refusal, "bad");
		}
		if (got.declined) {
			keep();
			return screen.setNotice("not sent; edit the answer and press Enter again");
		}
		finish({ answered: true, result: got.result ?? {} });
	}

	screen.setStatus(statusText(info));
	const approval = info?.run?.reason === "awaiting-approval" ? info.run.approval : null;
	if (approval) screen.addBlock("approval gate", `${approval.action}\n${approval.action === "budget-raise" ? "Worker-enforced: the declared cap remains subject to deployment and scoped budgets." : "Advisory: the worker does not enforce this external action."}`);
	if (todo) screen.addBlock("a To do for a person", todoLines(info.todo) ? (width) => todoLines(info.todo, { width, measure: pi.visibleWidth }) : "Its words could not be read: they are on its issue or pull request, and for an operator alone.");
	else if (set) screen.addBlock(set.length === 1 ? "the run asked" : `the run asked ${set.length} questions`, setLines(set, given));
	else if (question?.question) screen.addBlock("the run asked", question.question, { markdown: true });
	else screen.addBlock("the run asked", question?.pointer ?? "The question could not be read.");
	screen.setEditor(editorAvailability({ mode: "reply", who, info }));
	screen.setNotice(screen.editorShown ? approval ? "Type /approve, /decline [reason], or a question (no approval). Enter previews it; Ctrl+C leaves without deciding." : todo ? `${TODO_COMMANDS.join(". ")}. Enter previews each; Ctrl+C leaves it as it is.` : set ? `${SET_COMMANDS.join(". ")}. Ctrl+C leaves without answering.` : choosing ? `Type /choose and one of the question's keys${choiceKeys.length > 0 ? ` (${choiceKeys.join(", ")})` : ""}, or your own words: Enter previews it. Ctrl+C leaves without answering.` : fresh?.options === "approve-decline" ? "Type /approve or /decline [reason]: Enter previews it, and the answer starts a new run of the flow that asked. Ctrl+C leaves without deciding." : "Type the answer: Enter previews it, Shift+Enter starts a new line, Ctrl+C leaves without answering." : "Ctrl+C leaves.");
	screen.start();
	return result;
}
