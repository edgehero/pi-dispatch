/**
 * Pin and unpin (issue #1192, the ArtifactStates and OverviewPins cards): a run's kept file or a resident's page on
 * Overview, the same on every console, 8 in all (`INT-ARTIFACT-PINS-KEY`, the worker's `artifact-pins.mjs`). A person
 * pins from the console, an agent through `dispatch_artifact_pin`, by this same action; a resident pins its own pages
 * through its worker, never here.
 *
 * THE PREVIEW finds the file where its page would: on the host the form names and on no other, since two hosts can each keep
 * a file of one run, or of one resident, under one name (issue #1271). Where none is named, in this host's store, then on the
 * host a run's record or a resident's entry names. So a pin names a file that was kept, with its kind, and the host every
 * console asks for it. It reads the pins too: one already there is no change, and a ninth is refused before a ticket. The write
 * is the worker's one Lua step, so two consoles pinning at seven never make nine, and the answer names what happened
 * since the preview.
 *
 * AN UNPIN removes the pin and touches no file. A person's unpin of a page its resident pinned holds that page for 7
 * days against its resident (`ARTIFACT_PIN_HOLD_MS`), so a resident that pins on a timer does not put back what a person
 * took away; an agent's unpin holds nothing.
 */
import { ARTIFACT_NAME_RE } from "@edgehero/pi-dispatch/artifacts-record";
import { ARTIFACT_PIN_HOLD_MS, ARTIFACT_PINS_MAX, artifactPinId } from "@edgehero/pi-dispatch/artifact-pins";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { RUN_ID_RE } from "../read-model.mjs";
import { residentNameRefusal } from "../residents-view.mjs";

const NEEDS = Object.freeze(["pins", "fleet"]);
const SHARED = `shared by people, agents and residents`;
export const PINS_UNREAD = "the pins could not be read (is Valkey reachable?); nothing was changed";
/** What a pin's preview says of where it shows, and an unpin's of a resident's hold (the ArtifactStates card's words). */
export const PIN_EVERY_CONSOLE = "Every console shows it, to every operator and viewer, until someone unpins it";
export const unpinHoldLine = (resident) => `${resident} pinned it: it may not pin it again for 7 days`;
export const PINS_FULL = `Overview holds ${ARTIFACT_PINS_MAX} pins, ${SHARED}: unpin one first; nothing was changed`;

/** Who pins: the person's name, or the agent token's, as the audit names them. */
function whoOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return /^[A-Za-z0-9._@-]{1,64}$/.test(name) ? name : "console";
}
const roleOf = (ctx) => (ctx.session?.role === "agent" ? "agent" : "operator");

/** The body's subject and name, held to their rules before any read. */
function subjectOf(body) {
  // Every field read first, so what the preview takes is exactly its fields whichever one is refused.
  const { id, resident, name, host } = body ?? {};
  body = { id, resident, name, host };
  const hasId = typeof body?.id === "string" && body.id !== "";
  const hasResident = typeof body?.resident === "string" && body.resident !== "";
  if (hasId === hasResident) return { refusal: "name one run (id) or one resident (resident); nothing was changed" };
  if (hasId && !RUN_ID_RE.test(body.id)) return { refusal: "id must be a run id; nothing was changed" };
  if (hasResident && residentNameRefusal(body.resident) !== null) return { refusal: `${residentNameRefusal(body.resident)}; nothing was changed` };
  if (typeof body?.name !== "string" || !ARTIFACT_NAME_RE.test(body.name)) return { refusal: "name must be a kept file's name; nothing was changed" };
  if (body.host !== undefined && body.host !== null && body.host !== "" && (typeof body.host !== "string" || !WORKER_NAME_RE.test(body.host))) return { refusal: "host must be a worker name; nothing was changed" };
  return { kind: hasId ? "run" : "resident", subject: hasId ? body.id : body.resident, name: body.name, host: typeof body.host === "string" && body.host !== "" ? body.host : null };
}

/** Where the file is kept and what kind it is: `{ host, type }`, or a refusal saying why it cannot be pinned now. */
async function locate(ctx, s) {
  const fleet = ctx.a.fleet;
  const elsewhere = (host) => ({ refusal: `${host ?? "the host that keeps it"} could not be asked for its files now (it is not running, did not answer or is busy); try again; nothing was changed`, status: 503 });
  if (s.kind === "run") {
    const self = typeof fleet.selfHost === "function" ? fleet.selfHost() : null;
    const run = typeof fleet.runById === "function" ? await fleet.runById(s.subject, { historyHost: s.host === self ? null : s.host }) : null;
    const record = run?.record ?? null;
    if (!record) return run?.missing === true ? { refusal: `no run ${s.subject} is kept on this host or in the fleet's run mirror; nothing was changed`, status: 404 } : { refusal: `${s.subject}'s record could not be read now; try again; nothing was changed`, status: 503 };
    const got = typeof fleet.artifacts === "function" ? await fleet.artifacts(s.subject, record, { ask: true, named: s.host }) : null;
    // The host that answered: named, or another the reader names, or this one, which it does not name.
    const host = [s.host, got?.host, self, record.host].find((h) => typeof h === "string" && WORKER_NAME_RE.test(h)) ?? null;
    if (host === null) return { refusal: `${s.subject}'s record names no host, so no console could fetch its files; nothing was changed` };
    if (got?.state === "elsewhere") return elsewhere(got.host ?? host);
    if (got?.state === "expired") return { refusal: `${host} removed ${s.subject}'s files after its retention; nothing was changed`, status: 404 };
    const file = got?.state === "kept" ? got.files.find((f) => f.name === s.name) : null;
    // Issue #1405: a pin shows a file to every viewer, and a file the run's request named is an operator's alone.
    const operators = !file && (got?.requestFiles ?? []).some((f) => f.name === s.name);
    if (operators && got.requestUnread === true) return { refusal: `${s.subject}'s request could not be read, so only an operator sees the files it kept, and ${s.name} is not pinned; nothing was changed`, status: 409 };
    if (operators && got.requestDoubt !== undefined) return { refusal: `${s.subject}'s request shows images, and nothing says which of the files kept on ${host} they are, so only an operator sees them, and ${s.name} is not pinned; nothing was changed`, status: 409 };
    if (operators) return { refusal: `${s.name} is part of a request, which only an operator sees, so it is not pinned; nothing was changed`, status: 409 };
    if (!file) return got?.state === "unreadable" ? { refusal: `${s.subject}'s files could not be read on ${host}; nothing was changed`, status: 503 } : { refusal: `${s.subject} kept no file named ${s.name}; nothing was changed`, status: 404 };
    return { host, type: file.type };
  }
  const block = ctx.a.residents?.block?.();
  const entry = block && !block.unreadable && !block.invalid ? block.entries?.[s.subject] : null;
  if (!entry) return { refusal: `no resident is named ${s.subject} in the triggers file read here; nothing was changed`, status: 404 };
  const host = s.host ?? (typeof entry.worker === "string" ? entry.worker : null);
  const got = typeof fleet.residentPages === "function" ? await fleet.residentPages(s.subject, host, { ask: true, named: s.host !== null }) : null;
  if (got?.state === "elsewhere") return elsewhere(got.host ?? host);
  const file = got?.state === "kept" ? got.files.find((f) => f.name === s.name) : null;
  if (!file) return got?.state === "unreadable" ? { refusal: `${s.subject}'s pages could not be read; nothing was changed`, status: 503 } : { refusal: `${s.subject} keeps no page named ${s.name}; nothing was changed`, status: 404 };
  return { host: got.host ?? host, type: file.type };
}

const whose = (pin) => (pin.kind === "run" ? `${pin.subject}'s file` : `${pin.subject}'s page`);

export const PIN_ACTIONS = [
  {
    name: "artifact-pin",
    kind: "artifact-pin",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const s = subjectOf(body);
      if (s.refusal) return s;
      const found = await locate(ctx, s);
      if (found.refusal) return found;
      const pin = { kind: s.kind, host: found.host, subject: s.subject, name: s.name, type: found.type };
      const id = artifactPinId(pin);
      const read = await ctx.a.pins.read();
      if (read.unread) return { refusal: PINS_UNREAD, status: 503, state: "valkey" };
      if (read.pins.some((p) => p.id === id)) return { unchanged: `${s.name} is already pinned to Overview; nothing was changed` };
      if (read.pins.length >= ARTIFACT_PINS_MAX) return { refusal: PINS_FULL, status: 409 };
      return {
        target: id,
        payload: { pin },
        summary: [
          `Pin ${s.name}, ${whose(pin)} on ${pin.host}, to Overview`,
          PIN_EVERY_CONSOLE,
          pin.kind === "resident" ? `It follows ${pin.subject}'s latest copy of ${s.name}` : `It is that one file; once ${pin.host}'s retention removes it, the pin says it is no longer kept`,
          pin.type === "text/plain" ? "A page or text is drawn in the sealed frame, 150 pixels high" : pin.type.startsWith("image/") ? "An image is drawn small" : "Anything else is a download",
          `${read.pins.length + 1} of ${ARTIFACT_PINS_MAX} pins, ${SHARED}`,
          "Audited as artifact-pin",
        ],
      };
    },
    async apply(entry, ctx) {
      const pin = { ...entry.payload.pin, by: { role: roleOf(ctx), who: whoOf(ctx) }, at: (typeof ctx.now === "function" ? ctx.now() : Date.now()) };
      const answer = await ctx.a.pins.add(pin);
      if (answer === "added") return { ok: true };
      if (answer === "exists") return { invalid: `${pin.name} was pinned since the preview; nothing was changed` };
      if (answer === "full") return { invalid: `Overview filled up since the preview (${ARTIFACT_PINS_MAX} pins, ${SHARED}): unpin one first; nothing was changed` };
      return { invalid: `the pin was not written (${answer}); nothing was changed` };
    },
  },
  {
    name: "artifact-unpin",
    kind: "artifact-unpin",
    paid: false,
    bulk: false,
    needs: Object.freeze(["pins"]),
    async preview(body, ctx) {
      const id = typeof body?.pin === "string" ? body.pin : "";
      const [kind, host, subject, name] = id.split("|");
      if (artifactPinId({ kind, host, subject, name }) !== id) return { refusal: "pin must be a pin's id; nothing was changed" };
      const read = await ctx.a.pins.read();
      if (read.unread) return { refusal: PINS_UNREAD, status: 503, state: "valkey" };
      const pin = read.pins.find((p) => p.id === id);
      if (!pin) return { unchanged: `${name} is not pinned to Overview; nothing was changed` };
      const holds = pin.by.role === "resident" && roleOf(ctx) === "operator";
      return {
        target: id,
        payload: { pin: { kind: pin.kind, host: pin.host, subject: pin.subject, name: pin.name, type: pin.type }, hold: holds },
        summary: [
          `Unpin ${pin.name}, ${whose(pin)} on ${pin.host}`,
          "It leaves Overview on every console; the file itself is not touched",
          ...(holds ? [unpinHoldLine(pin.subject)] : []),
          "Audited as artifact-unpin",
        ],
      };
    },
    async apply(entry, ctx) {
      const now = (typeof ctx.now === "function" ? ctx.now() : Date.now());
      const answer = await ctx.a.pins.remove(entry.target, { holdUntilMs: entry.payload.hold ? now + ARTIFACT_PIN_HOLD_MS : null });
      if (answer === "removed") return { ok: true };
      return { invalid: `${entry.payload.pin.name} was unpinned since the preview; nothing was changed` };
    },
  },
];

export const PIN_WRITE_RULES = {
  "artifact-pin": {
    fields: ["id", "resident", "name", "host"],
    danger: false,
    undo: (out) => `Unpin ${out.payload.pin.name}`,
    inverse: (out) => ({ action: "artifact-unpin", body: { pin: out.target } }),
    confirmLabel: () => "Pin it",
    done: (out) => `Pinned ${out.payload.pin.name} to Overview`,
  },
  "artifact-unpin": {
    fields: ["pin"],
    danger: false,
    undo: (out) => `Pin ${out.payload.pin.name} again`,
    inverse: (out) => ({ action: "artifact-pin", body: { [out.payload.pin.kind === "run" ? "id" : "resident"]: out.payload.pin.subject, name: out.payload.pin.name, host: out.payload.pin.host } }),
    confirmLabel: () => "Unpin it",
    done: (out) => `Unpinned ${out.payload.pin.name}`,
  },
};
