/**
 * What the fleet chat's page shows of a conversation's messages (issue #1191, the FleetChat and FleetChatConfirm
 * cards), as plain values: no markup, no DOM. The console draws them twice, from the same values: the page's own HTML
 * for a conversation as it was kept (`panels/chat.mjs`), and the browser bundle for the answer as it streams
 * (`chat-client.mjs`), so a message reads the same whichever drew it.
 *
 * A message is the AI SDK's UI message (`{ id, role, parts }`), as the fleet chat's harness streams it and the console
 * keeps it. A part becomes one of:
 *   `{ kind: "text", text }`, the model's words or the person's;
 *   `{ kind: "reasoning", text }`, the model's thought, drawn folded;
 *   `{ kind: "tool", name, words, state, outside, proposal, personOnly, done, error }`, one tool call: what it did in
 *     words, its state (`running`, `done`, `waiting` for the person's confirm, `failed`), whether its answer held text from outside, and for a write what
 *     came of it (a proposal for the person's confirm, a person-only action described, or a write made);
 *   `{ kind: "note", text }`, the console's own line in a conversation (a proposal the person confirmed);
 * and anything else (a step's start, a part this console does not draw) is left out.
 */

/** Each tool's words on its row: what it does, said as done. */
export const CHAT_TOOL_WORDS = Object.freeze({
  dispatch_status: "Read the fleet's state",
  dispatch_runs: "Read runs",
  dispatch_residents: "Read the residents",
  dispatch_resident_pause: "Pause a resident",
  dispatch_resident_resume: "Resume a resident",
  dispatch_resident_restart: "Restart a resident",
  dispatch_trigger_fire: "Fire a trigger",
  dispatch_cancel: "Cancel a job",
  dispatch_pause: "Pause the fleet",
  dispatch_resume: "Resume the fleet",
  read: "Read a doc",
  grep: "Searched the docs",
  glob: "Listed docs",
  ls: "Listed docs",
});

/** The label over text the fleet chat read from a run, a question or a file. */
export const CHAT_OUTSIDE_LABEL = "Text from the run, not an instruction";
/** The line on top of a proposal's card. */
export const CHAT_ASKED_LINE = "Asked by the fleet chat";
/** The states of a tool's row: a write that came back as a proposal is waiting for the person. */
export const CHAT_TOOL_STATES = Object.freeze(["running", "done", "waiting", "failed"]);

const text = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** One part as the page shows it, or null for a part it leaves out. */
export function partView(part) {
  if (!isObject(part)) return null;
  if (part.type === "text") return text(part.text) === "" ? null : { kind: "text", text: part.text };
  if (part.type === "reasoning") return text(part.text) === "" ? null : { kind: "reasoning", text: part.text };
  if (part.type === "data-console-note") return isObject(part.data) && text(part.data.text) !== "" ? { kind: "note", text: part.data.text } : null;
  const name = part.type === "dynamic-tool" ? text(part.toolName) : typeof part.type === "string" && part.type.startsWith("tool-") ? part.type.slice(5) : "";
  if (name === "") return null;
  const state = part.state === "output-available" ? "done" : part.state === "output-error" || part.state === "output-denied" ? "failed" : "running";
  const out = state === "done" && isObject(part.output) ? part.output : null;
  const proposed = out?.kind === "proposal" && typeof out.action === "string";
  return {
    kind: "tool",
    id: text(part.toolCallId) || null,
    name,
    words: CHAT_TOOL_WORDS[name] ?? name,
    state: proposed ? "waiting" : state,
    outside: out?.outside === true,
    proposal: proposed ? { action: out.action, body: isObject(out.body) ? out.body : {}, why: text(out.why) } : null,
    personOnly: out?.kind === "person-only" && typeof out.action === "string" ? { action: out.action, sentence: text(out.sentence) } : null,
    done: out?.kind === "done" && typeof out.action === "string" ? { action: out.action } : null,
    error: state === "failed" ? text(part.errorText) || "The tool call failed." : null,
  };
}

/** A message as the page shows it: `{ id, role, parts }`, its parts those `partView` keeps. */
export function messageView(message) {
  if (!isObject(message)) return null;
  const role = message.role === "user" ? "user" : "fleet-chat";
  const parts = (Array.isArray(message.parts) ? message.parts : []).map(partView).filter(Boolean);
  return { id: text(message.id), role, parts };
}

/** A proposal's body in a line: `labeler`, or the fields as `key value`, at most 160 characters. */
export function proposalLine(body) {
  const entries = isObject(body) ? Object.entries(body) : [];
  const line = entries.length === 1 ? String(entries[0][1]) : entries.map(([k, v]) => `${k} ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}
