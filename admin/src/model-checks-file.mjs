/**
 * The form for `model-proposals.json` (issue #1361, Models > Change): what doctor asks about the models of the roles, and what a person
 * reads before it is written. PURE but for the file it is read from; the schema is the worker's own (`parseProposalConfig`), which
 * judges the whole text before a byte of it is written.
 *
 * THE FORM SENDS THE WHOLE FILE, so it carries the digest of the file it was drawn from (`seen`): one drawn before another person's
 * change is refused, where the diff alone would show their lines as taken out.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { DEFAULT_NOTICE_DAYS, LIFECYCLE_PROVIDERS, MODEL_PROPOSALS_FILE, parseProposalConfig } from "@edgehero/pi-dispatch/model-proposal-config";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { escapeInterpreted } from "./panel.mjs";

export { DEFAULT_NOTICE_DAYS };
export const MODEL_CHECKS_FIELDS = Object.freeze(["seen", ...LIFECYCLE_PROVIDERS, "proxyUrl", "noticeDays", "replacements", "routes"]);
export const MODEL_CHECKS_LIMITS = Object.freeze({ bytes: 1024 * 1024, lines: 100, text: 60_000 });
/** The host and the key doctor needs beside this file, per provider (`doctor-model-proposals.mjs`). */
const NEEDS = Object.freeze({ anthropic: ["Anthropic", "api.anthropic.com", "ANTHROPIC_API_KEY"], openai: ["OpenAI", "api.openai.com", "OPENAI_API_KEY"] });
const OFF = Object.freeze({ version: 1, lifecycleProviders: [] });

export const modelChecksPath = (dir) => (typeof dir === "string" && dir !== "" ? join(dir, MODEL_PROPOSALS_FILE) : null);
const digestOf = (text) => createHash("sha256").update(text ?? "").digest("hex");
const said = (v) => escapeInterpreted(String(v));
const text = (v) => (typeof v === "string" ? v.trim() : "");
const REFUSED = "Nothing was changed.";

/** The file as it is: `{ state: "missing" | "ready" | "unreadable" | "invalid" | "unplaced", digest, value }`. */
export function readModelChecks({ dir, fs = nodeFs } = {}) {
  const path = modelChecksPath(dir);
  if (path === null) return { state: "unplaced", digest: null, value: null };
  let got;
  try {
    const stat = fs.lstatSync(path);
    if (!stat.isFile() || stat.size > MODEL_CHECKS_LIMITS.bytes) return { state: "unreadable", digest: null, value: null };
    got = fs.readFileSync(path, "utf8");
  } catch (error) {
    return error?.code === "ENOENT" ? { state: "missing", digest: digestOf(null), value: OFF } : { state: "unreadable", digest: null, value: null };
  }
  try { return { state: "ready", digest: digestOf(got), value: parseProposalConfig(got) }; } catch { return { state: "invalid", digest: digestOf(got), value: null }; }
}

const pairs = (rows) => rows.map(([a, b]) => `${a} = ${b}`).join("\n");
/** The file as the form's fields; null where it has more lines than the form takes, which a person then edits in the file. */
export function modelChecksFields(got) {
  if (got?.value === null || got?.value === undefined) return null;
  const { lifecycleProviders, proxyUrl, noticeDays, replacements = {}, routes = [] } = got.value;
  if (Object.keys(replacements).length > MODEL_CHECKS_LIMITS.lines || routes.length > MODEL_CHECKS_LIMITS.lines) return null;
  return {
    seen: got.digest, ...Object.fromEntries(LIFECYCLE_PROVIDERS.map((p) => [p, lifecycleProviders.includes(p)])),
    proxyUrl: proxyUrl ?? "", noticeDays: noticeDays === undefined ? "" : String(noticeDays), replacements: pairs(Object.entries(replacements)), routes: pairs(routes.map((r) => [r.model, r.alternative])),
  };
}

/**
 * What a page draws of it: how it was read, whom it asks and how much it holds; for an operator (`fields`) the form's own fields, which
 * hold the proxy's address. Null fields of a file that is read are more lines than the form takes.
 */
export function modelChecksFacts(got, { fields = false } = {}) {
  const held = got?.value ?? null;
  return {
    state: got?.state ?? "unreadable", asked: LIFECYCLE_PROVIDERS.filter((p) => held?.lifecycleProviders?.includes(p)),
    replacements: Object.keys(held?.replacements ?? {}).length, routes: (held?.routes ?? []).length, ...(fields ? { fields: modelChecksFields(got) } : {}),
  };
}

/** Lines of `one = other`, as pairs, or a refusal that names the line. */
function pairsOf(value, what) {
  const rows = text(value).split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  if (rows.length > MODEL_CHECKS_LIMITS.lines || text(value).length > MODEL_CHECKS_LIMITS.text) return { refusal: `${what}: at most ${MODEL_CHECKS_LIMITS.lines} lines. ${REFUSED}` };
  const out = [];
  for (const [i, line] of rows.entries()) {
    const m = /^(\S+)\s*=\s*(\S+)$/.exec(line);
    if (!m || !splitModelEntry(m[1]) || !splitModelEntry(m[2])) return { refusal: `${what}, line ${i + 1}: write two models as provider/model = provider/model. ${REFUSED}` };
    if (m[1] === m[2]) return { refusal: `${what}, line ${i + 1}: both sides are ${said(m[1])}. ${REFUSED}` };
    out.push([m[1], m[2]]);
  }
  return { rows: out };
}

/** The form's fields as the file: `{ value }`, or `{ refusal }`. An emptied field is left out of the file, which is what it says. */
export function modelChecksOf(body) {
  const asked = LIFECYCLE_PROVIDERS.filter((p) => body[p] === true);
  const proxyUrl = text(body.proxyUrl);
  if (asked.length > 0 && proxyUrl === "") return { refusal: `Doctor asks a provider only through a proxy you name, such as http://127.0.0.1:3128. ${REFUSED}` };
  if (proxyUrl !== "") {
    try { parseProposalConfig(JSON.stringify({ version: 1, lifecycleProviders: ["openai"], proxyUrl })); }
    catch { return { refusal: `The proxy is an http or https address with no name, password, path or query, such as http://127.0.0.1:3128. ${REFUSED}` }; }
  }
  const days = typeof body.noticeDays === "number" ? String(body.noticeDays) : text(body.noticeDays);
  if (days !== "" && !(/^\d{1,3}$/.test(days) && Number(days) >= 1 && Number(days) <= 365)) return { refusal: `The days before are a whole number from 1 to 365, or empty for ${DEFAULT_NOTICE_DAYS}. ${REFUSED}` };
  const replaced = pairsOf(body.replacements, "Replacements you checked");
  if (replaced.refusal) return replaced;
  const twice = replaced.rows.find(([old], i) => replaced.rows.findIndex(([other]) => other === old) !== i);
  if (twice) return { refusal: `Replacements you checked: ${said(twice[0])} is there twice. ${REFUSED}` };
  const routes = pairsOf(body.routes, "The same model, cheaper elsewhere");
  if (routes.refusal) return routes;
  return {
    value: {
      version: 1, lifecycleProviders: asked, ...(proxyUrl === "" ? {} : { proxyUrl }), ...(days === "" ? {} : { noticeDays: Number(days) }),
      ...(replaced.rows.length === 0 ? {} : { replacements: Object.fromEntries(replaced.rows) }), ...(routes.rows.length === 0 ? {} : { routes: routes.rows.map(([model, alternative]) => ({ model, alternative })) }),
    },
  };
}

/** Plan the save against the file as it is: `{ plan }` as `fileAction` takes one, or `{ refusal }`. */
export function planModelChecks(body, held) {
  if (held.state === "unplaced") return { refusal: `This console does not know its deployment folder. ${REFUSED}`, status: 409 };
  if (held.value === null) return { refusal: `${MODEL_PROPOSALS_FILE} ${held.state === "invalid" ? "does not load" : "could not be read"}, so it is not written over. ${REFUSED}`, status: 409 };
  if (body.seen !== held.digest) return { refusal: `${MODEL_PROPOSALS_FILE} changed since this page was drawn. ${REFUSED} Reload and look again.`, status: 409 };
  const got = modelChecksOf(body);
  if (got.refusal) return got;
  const { lifecycleProviders: asked, noticeDays = DEFAULT_NOTICE_DAYS, replacements = {}, routes = [] } = got.value;
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const next = `${JSON.stringify(got.value, null, 2)}\n`;
  return {
    plan: {
      title: asked.length === 0 ? "Doctor asks no provider which models retire" : `Doctor asks ${asked.map((p) => NEEDS[p][0]).join(" and ")} which models retire`,
      summary: [
        ...(asked.length === 0 ? [] : [`Each time it runs on this machine, once a day at least, through ${said(got.value.proxyUrl)}. The question is free. It warns ${count(noticeDays, "day")} before.`]),
        ...asked.map((p) => `For ${NEEDS[p][0]} it also needs ${NEEDS[p][1]} in this machine's egress-allowlist.conf and ${NEEDS[p][2]} in its environment. Without them it says it could not ask.`),
        `${count(Object.keys(replacements).length, "replacement")} you checked, ${count(routes.length, "cheaper route")}.`,
        "It changes no role and starts no run. This machine's copy is written; another machine reads its own.",
      ],
      back: modelChecksFields(held), next: digestOf(next), text: next,
    },
  };
}
