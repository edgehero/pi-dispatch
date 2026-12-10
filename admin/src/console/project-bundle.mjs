/**
 * A project's secret bundle, bound and unbound on the project's own page (issue #1293 PR 5, `INT-TRIGGERS-FILE-CONTRACT`
 * `secretBundles`, docs/secrets.md Recipe D): two person-only actions of the one action table, written through the triggers
 * file's locked writer (`writeTriggers`) against the bytes the preview read, audited through `auditedWrite`.
 *
 *   project-bundle-set     bind the project to a declared bundle resolver with its reference (Add or Change), and say
 *                          whether a pull request from a fork gets it (`forkReviews`)
 *   project-bundle-unset   take the binding out
 *
 * A binding hands every job of the project the variables its resolver prints, so the preview says so on its own line
 * behind a danger confirm. The reference (`ref`) is the address of the project's environment in the operator's manager:
 * never shown (`normalizeSecretBundlesForDisplay`'s rule), so the preview's diff of `secretBundles` shows it as
 * `(not shown)`, and no Undo carries it: binding a project that had none is undone by unbinding it; a change or an unbind
 * is undone by binding again on this page. What else the binding holds (`endpoints`, `files`) a change keeps as it is.
 */
import { createHash } from "node:crypto";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { fileSnapshot } from "@edgehero/pi-dispatch/file-expect";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { diffHtmlOf } from "./confirm-view.mjs";

export const PROJECT_BUNDLE_ACTION_NAMES = Object.freeze(["project-bundle-set", "project-bundle-unset"]);
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
// The diff renderer's own words for a reference (`confirm-view.mjs`), which also hides one: two layers, one sentence.
const NOT_SHOWN = "(a secret reference, not shown)";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const refuse = (refusal, status = 400) => ({ refusal, status });
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The `secretBundles` block as the preview shows it: every reference replaced, so none reaches a page or a diff. */
function bundlesText(doc) {
  const block = plain(doc?.secretBundles) ? doc.secretBundles : {};
  const masked = Object.fromEntries(Object.entries(block).map(([id, b]) => [id, plain(b) ? { ...b, ...(Object.hasOwn(b, "ref") ? { ref: NOT_SHOWN } : {}) } : b]));
  return `${JSON.stringify({ secretBundles: masked }, null, 2)}\n`;
}

/** The document with the project's binding set (`entry`) or taken out (`null`), every other bundle as it is. */
function proposed(doc, { project, id, entry }) {
  const block = plain(doc.secretBundles) ? { ...doc.secretBundles } : {};
  for (const [other, b] of Object.entries(block)) if (plain(b) && b.project === project) delete block[other];
  if (entry !== null) Object.defineProperty(block, id, { value: entry, enumerable: true, writable: true, configurable: true });
  const next = { ...doc, secretBundles: block };
  if (Object.keys(block).length === 0) delete next.secretBundles;
  return next;
}

/** The bundle resolvers this console's host declares, by name: its `.env`'s `PI_SECRET_BUNDLES` and its settings overlay. */
function declaredResolvers(ctx) {
  const rm = ctx.a.rm;
  const fromEnv = rm.envBundleProfiles?.(ctx.a.env?.PI_SECRET_BUNDLES) ?? { profiles: {} };
  let overlay = {};
  try { overlay = rm.overlayBundleProfiles?.(rm.readSettingsView({ settingsFile: ctx.a.paths.settingsFile, fs: ctx.fs })) ?? {}; } catch { overlay = {}; }
  return new Set([...Object.keys(fromEnv.profiles ?? {}), ...Object.keys(overlay)]);
}

function plan(name, body, ctx) {
  if (ctx.session?.role !== "operator") return refuse("Only a person in the operator console binds a project's secret bundle.", 403);
  // Every field the action takes is read first, so what a preview reads is exactly its fields, whatever it refuses.
  const project = body.project;
  const set = name === "project-bundle-set";
  const profile = set ? body.profile : undefined;
  const ref = set ? body.ref : undefined;
  const fork = set ? body.forkReviews : undefined;
  const asked = set ? body.bundle : undefined;
  if (set) body.ref = undefined;
  if (typeof project !== "string" || !PROJECT_ID_RE.test(project)) return refuse("Name the project by its id; nothing was changed.");
  const projects = ctx.a.rm.readProjects({ projectsPath: ctx.a.paths.projectsFile, fs: ctx.fs });
  if (!Array.isArray(projects?.projects)) return refuse("The projects file could not be read, so no bundle is bound. Reload to try again; nothing was changed.", 409);
  if (!projects.projects.some((p) => p.id === project)) return refuse(`${project} is not a project in the projects file; nothing was changed.`, 404);
  const path = ctx.a.paths.triggersPath;
  const text = fileSnapshot(ctx.fs, path);
  if (typeof text === "string" && text.startsWith("\u0000")) return refuse("The triggers file could not be read, so no bundle is bound. Nothing was changed.", 409);
  let raw;
  try {
    raw = text === null || text.trim() === "" ? { triggers: [] } : JSON.parse(text);
    if (text !== null && text.trim() !== "") parseTriggersDocument(text, path);
  } catch {
    return refuse("The triggers file does not load as it stands, so it is not written over. Its doctor check says what to fix; nothing was changed.", 409);
  }
  const block = plain(raw.secretBundles) ? raw.secretBundles : {};
  const current = Object.entries(block).find(([, b]) => plain(b) && b.project === project) ?? null;
  let entry = null;
  let id = current?.[0] ?? null;
  if (set) {
    id = asked === undefined || asked === "" ? current?.[0] ?? project : asked;
    if (typeof id !== "string" || !ID_RE.test(id) || id === "__proto__") return refuse("A bundle id is 1 to 128 letters, digits, dots, dashes and underscores; nothing was changed.");
    if (Object.hasOwn(block, id) && block[id]?.project !== project) return refuse(`Bundle ${id} already binds another project; choose another id. Nothing was changed.`, 409);
    if (typeof profile !== "string" || !ID_RE.test(profile)) return refuse("Choose the bundle resolver that prints this project's environment; nothing was changed.");
    if (!declaredResolvers(ctx).has(profile)) return refuse(`${profile} is not a bundle resolver this host declares (Secrets declares one); nothing was changed.`, 409);
    if (typeof ref !== "string" || ref === "" || ref.trim() !== ref || ref.startsWith("-") || ref.length > 1024 || /[\u0000-\u001f\u007f]/.test(ref)) return refuse("The reference is what the resolver is asked for: one line of at most 1024 characters, no space at either end, not starting with a dash. It is not shown back; nothing was changed.");
    const forkReviews = fork === true || fork === "on" || fork === "1" || fork === "true";
    // A change keeps what the form does not show (`endpoints`, `files`), as the file holds them.
    const kept = current && plain(current[1]) ? Object.fromEntries(Object.entries(current[1]).filter(([k]) => ["endpoints", "files"].includes(k))) : {};
    entry = { profile, ref, project, ...(forkReviews ? { forkReviews: true } : {}), ...kept };
  } else if (!current) {
    return { unchanged: `No secret bundle binds ${project}, so there is nothing to unbind.` };
  }
  const next = proposed(raw, { project, id, entry });
  let nextText;
  try {
    nextText = triggersFileText(next.triggers ?? [], next);
    parseTriggersDocument(nextText, path);
  } catch {
    return refuse("The triggers file would not load with this binding, so nothing was written.", 409);
  }
  if (text !== null && nextText === text) return { unchanged: `${project}'s bundle already reads that way, so nothing would change.` };
  const was = current ? plain(current[1]) ? current[1] : {} : null;
  const summary = set
    ? [
      `${current ? "Change" : "Bind"} ${project}'s secret bundle`,
      `Every job of ${project}, whichever trigger made it, gets the variables the ${profile} resolver prints for its reference, once per job start; the reference is not shown here.`,
      `A pull request from a fork ${entry.forkReviews ? "gets them too" : "goes without them"}.`,
      ...(current && was.profile !== profile ? [`It was bound to ${was.profile}.`] : []),
    ]
    : [`Unbind ${project}'s secret bundle`, `Jobs of ${project} start without the variables the ${was?.profile ?? "bundle's"} resolver prints, from their next start; a trigger's own run.secrets are not changed.`];
  return {
    target: path,
    expect: [{ path, text }],
    beforeDigest: sha(text ?? ""),
    afterDigest: sha(nextText),
    summary: [...summary, ...(set ? [`This widens what jobs may do: it hands ${project}'s jobs the secrets of a bundle.`] : [])],
    diff: diffHtmlOf(bundlesText(raw), bundlesText(next), { file: "triggers.json (secretBundles)" }),
    danger: set,
    payload: { op: name, project, id, entry, undo: set && !current ? { action: "project-bundle-unset", body: { project } } : null },
  };
}

export const PROJECT_BUNDLE_ACTIONS = PROJECT_BUNDLE_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["rm", "paths"],
  preview(body, ctx) { return plan(name, body, ctx); },
  apply(entry, ctx) {
    if (ctx.session?.role !== "operator") return { invalid: "Only a person in the operator console binds a project's secret bundle." };
    const p = entry.payload ?? {};
    if (!PROJECT_BUNDLE_ACTION_NAMES.includes(p.op) || typeof p.project !== "string") return { invalid: "The binding is not one this console planned; preview it again." };
    return writeTriggers({ triggersPath: ctx.a.paths.triggersPath, mutate: (entries) => entries, mutateDocument: (doc) => proposed(doc, { project: p.project, id: p.id, entry: p.entry }), expect: Array.isArray(entry.expect) ? entry.expect : [], fs: ctx.fs, now: ctx.now });
  },
}));

export const PROJECT_BUNDLE_WRITE_RULES = Object.freeze({
  "project-bundle-set": { fields: ["project", "bundle", "profile", "ref", "forkReviews"], danger: false, undo: (out) => (out.payload.undo ? `Unbind ${out.payload.project}'s bundle` : "Bind it again on this page: the reference it had is not kept here."), inverse: (out) => out.payload.undo ?? null, confirmLabel: () => "Bind the bundle", done: (out) => `Bound ${out.payload.project}'s secret bundle; its next jobs get it` },
  "project-bundle-unset": { fields: ["project"], danger: true, undo: () => "Bind it again on this page: the reference it had is not kept here.", inverse: () => null, confirmLabel: () => "Unbind the bundle", done: (out) => `Unbound ${out.payload.project}'s secret bundle` },
});
