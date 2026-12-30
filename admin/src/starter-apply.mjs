/**
 * Starters (issue #1193): one Confirm applies one to four starters, and one Undo takes a starter back out.
 *
 * A starter (`@edgehero/pi-dispatch/starter-format`) becomes, for the person's answers (a forge and a repository, a
 * folder, the parts left out or chosen), these writes, in this order at the Confirm:
 *
 *   1. its folder `<deployment>/starters/<name>/`, made exclusively (the lock: a second apply of the same starter finds it
 *      and stops), with a ledger `applied.json` (0600) saying `applying`, then its flows, desks, README and starter.json;
 *   2. a project of its repository and folder in projects.json, when the deployment reads one and neither is in a project
 *      yet (then it shares that project and its cap);
 *   3. that project's day cap in scoped-limits.json, the starter's `cap.dayUsd` or the lower one the person chose;
 *   4. its triggers and desks in triggers.json, each tagged `starter: <name>`, and what it measures (issue #1626: a health
 *      source, which takes no tag, so the ledger names it), through the file's own writer and lock;
 *   5. the ledger says `applied`, with the digest of every entry it added, and each desk's folder is made (0700).
 *
 * The ledger is version 2 since issue #1324 (`ledgerFilesOf`): what was written, each file and entry and where it came
 * from, beside version 1's digests, which Undo reads as it did. A version 1 ledger, from 5.6.0 to this release, undoes as
 * it always did.
 *
 * Each write re-checks the file it read at the preview, so an edit made between the preview and the Confirm refuses
 * it. A write refused after an earlier one is taken back in reverse by the same writers; a take-back that is refused
 * leaves the ledger `partial`, and Undo finishes from it.
 *
 * Undo removes only what the ledger says this starter added and is still as it added it: an entry a person changed
 * since is kept and named, and so is its flows folder while a kept trigger names it (a missing skillsDir stops a worker
 * at boot). Its own Undo is the same apply again, for a built-in starter.
 *
 * Authority: a person in the operator console, for both. The fleet chat may propose a built-in starter for the person
 * to confirm; a folder or a pinned repository is a person's alone (`starterProposalRefusal`).
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { roleEntriesFor } from "@edgehero/pi-dispatch/model-roles";
import { RESERVED_PROJECT_IDS, parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
import { BUILTIN_STARTERS_RELEASE, STARTER_LEDGER_FILE, STARTER_LEDGER_VERSION, STARTER_LEFT_OUT, STARTER_NAME_RE, builtinStarters, readAppliedStarterFiles, readStarterFolder, resolveStarter, starterFilesDigestOf, starterFilesOf, starterFromFiles, startersDirOf } from "@edgehero/pi-dispatch/starter-format";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { planProjectsWrite, writeInputs, writeProjects, writeScopedLimits } from "./read-model.mjs";
import { defaultFolderOf, defaultImageOf, defaultEgressOf } from "./resident-plans.mjs";
import { fetchGithubStarter, parseStarterSource } from "./starter-sources.mjs";
import { PREVIOUS_DIR, PREVIOUS_NEXT_DIR, STARTER_ROLLBACK_FIELDS, STARTER_UPGRADE_FIELDS, appliedStateOf, createStarterChanges, healthSays, limitRowAsWritten, namesSource } from "./starter-upgrade.mjs";

/** Why an Undo keeps a project that opted out of agents putting merging back in shadow (issue #1315). */
const KEEPS_SHADOW = "it keeps Back to shadow for a person, and without it an agent may press that by itself";

export { STARTER_ROLLBACK_FIELDS, STARTER_UPGRADE_FIELDS };
/** Issue #1324: an applied starter's upgrade and its roll back, one step, beside the apply and the undo. */
export const STARTER_ACTIONS = Object.freeze(["starter-apply", "starter-undo", "starter-upgrade", "starter-rollback"]);
/** What a form, the setup questions or a fleet chat card sends for an apply. */
export const STARTER_APPLY_FIELDS = Object.freeze(["starters", "source", "forge", "repo", "folder"]);
export const STARTER_UNDO_FIELDS = Object.freeze(["names"]);
export const STARTERS_PER_APPLY = 4;
const FORGES = Object.freeze(["github", "gitlab", "forgejo", "azure"]);
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const PART_RE = /^[a-z][a-z0-9-]{0,31}$/;
const USD_RE = /^(0|[1-9][0-9]{0,4})(\.[0-9]{1,2})?$/;
const LEDGER = STARTER_LEDGER_FILE;

const sha = (text) => createHash("sha256").update(text).digest("hex");
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const refuse = (refusal, status = 400) => ({ refusal, status });
const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : plain(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
/** An entry's digest over its keys sorted: how Undo knows an entry is still as the starter added it. */
export const starterEntryDigestOf = (entry) => sha(JSON.stringify(canonical(entry ?? null)));
const pretty = (value) => `${JSON.stringify(value, null, 2)}\n`;
const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** A role entry's model: `"provider/model"`, `{ model }`, or the first of `{ candidates }`. */
export function roleModelOf(entry) {
  if (typeof entry === "string") return entry;
  if (plain(entry) && typeof entry.model === "string") return entry.model;
  if (plain(entry) && Array.isArray(entry.candidates) && typeof entry.candidates[0] === "string") return entry.candidates[0];
  return null;
}

/**
 * What a version 2 ledger records of what was written (issue #1324, `INT-STARTER-LEDGER`): the release for a built-in starter
 * or the commit for one from a repository (a folder has neither), each file with its sha256, one digest over them, and each
 * trigger and desk as written with the part or desk it came from. `s` is a planned starter: `{ name, source, release,
 * commit, files, triggers, parts, residents }`. A ticket an older console planned has no `parts`: its entries say `null`.
 */
export function ledgerFilesOf(s) {
  return {
    ...(s.source === "builtin" && typeof s.release === "string" ? { release: s.release } : {}),
    ...(typeof s.commit === "string" ? { commit: s.commit } : {}),
    files: starterFilesOf(s.files),
    filesDigest: starterFilesDigestOf(s.files),
    entries: {
      triggers: s.triggers.map((entry, i) => ({ part: s.parts?.[i] ?? null, entry })),
      residents: Object.fromEntries(Object.entries(s.residents ?? {}).map(([name, entry]) => [name, { desk: name.startsWith(`${s.name}-`) ? name.slice(s.name.length + 1) : null, entry }])),
      ...(Object.keys(s.sources ?? {}).length > 0 ? { sources: Object.fromEntries(Object.entries(s.sources).map(([name, entry]) => [name, { entry }])) } : {}),
    },
  };
}

/** Why a fleet chat card may not carry this apply, or null: a source other than the built-in starters is a person's. */
export function starterProposalRefusal(body) {
  if (body?.source !== undefined && body.source !== "builtin") return "A starter from a folder or a repository is yours to add, on the starter's own page: the Assistant proposes built-in starters only.";
  return null;
}

/** The read of a file the writers judge: its text, null when missing, or a refusal when it cannot be read. */
function snapshot(fs, path) {
  if (!path) return { text: null };
  try {
    return { text: fs.readFileSync(path, "utf8") };
  } catch (error) {
    return error?.code === "ENOENT" ? { text: null } : { unreadable: error?.code ?? "error" };
  }
}

/** `fs` with some files read as given: a dry run of a later writer against an earlier one's planned text. */
export function overlayFs(fs, files) {
  return { ...fs, readFileSync: (path, ...rest) => (Object.hasOwn(files, path) ? files[path] : fs.readFileSync(path, ...rest)) };
}

function checkApplyBody(body) {
  if (!plain(body)) return "The starter form is not an object.";
  const unknown = Object.keys(body).filter((k) => !STARTER_APPLY_FIELDS.includes(k));
  if (unknown.length > 0) return `The starter form has a field it does not take: ${unknown[0]}.`;
  const list = body.starters;
  if (!Array.isArray(list) || list.length === 0 || list.length > STARTERS_PER_APPLY) return `Choose one to ${STARTERS_PER_APPLY} starters.`;
  const names = new Set();
  for (const item of list) {
    if (!plain(item) || Object.keys(item).some((k) => !["name", "leaveOut", "include", "capUsd"].includes(k))) return "Each starter is { name, leaveOut, include, capUsd }.";
    if (typeof item.name !== "string" || !STARTER_NAME_RE.test(item.name) || names.has(item.name)) return "Each starter is named once, by its name.";
    names.add(item.name);
    for (const key of ["leaveOut", "include"]) {
      const v = item[key];
      if (v !== undefined && (!Array.isArray(v) || v.length > 16 || v.some((p) => typeof p !== "string" || !PART_RE.test(key === "leaveOut" ? p.replace(/^desk:/, "") : p)))) return `${key} lists a starter's part keys.`;
    }
    if (item.capUsd !== undefined && (typeof item.capUsd !== "string" || !USD_RE.test(item.capUsd) || Number(item.capUsd) <= 0)) return "A day cap is dollars as a string, above 0.";
  }
  if (body.forge !== undefined && body.forge !== null && !FORGES.includes(body.forge)) return `The forge is ${FORGES.join(", ")}.`;
  if (body.forge && (typeof body.repo !== "string" || !REPO_RE.test(body.repo))) return "Name the repository as owner/name.";
  if (!body.forge && body.repo !== undefined && body.repo !== null) return "A repository needs its forge.";
  if (body.folder !== undefined && body.folder !== null && (typeof body.folder !== "string" || !body.folder.startsWith("/") || body.folder.includes("\0") || body.folder.length > 1024)) return "The folder is an absolute path.";
  if (!body.forge && !body.folder) return "Say where the work lives: a repository, a folder on this computer, or both.";
  if (body.source !== undefined && body.source !== "builtin" && list.length !== 1) return "A starter from a folder or a repository is applied on its own.";
  return null;
}

/** A folder the cron parts can run on: a real folder, a git repository with a commit. */
export function starterFolderRefusal(fs, folder) {
  try {
    if (!fs.statSync(folder).isDirectory()) return `${folder} is not a folder.`;
  } catch {
    return `${folder} is not there on this computer.`;
  }
  try {
    fs.statSync(join(folder, ".git"));
  } catch {
    return `${folder} is not a git repository: a schedule runs on a folder with a commit (git init, then commit once).`;
  }
  return null;
}

/**
 * `createStarterActions({ paths, fs, now, readHosts, workerName, fetchFn, builtins })` -> `{ preview(op, body, ctx),
 * apply(entry, ctx), listApplied() }`. `ctx`: `{ surface, role, asked }`.
 */
export function createStarterActions({ paths, env = {}, fs = nodeFs, now = Date.now, readHosts = async () => ({ hosts: [] }), workerName = null, fetchFn = globalThis.fetch, builtins = () => builtinStarters(), release = BUILTIN_STARTERS_RELEASE, versions = {} } = {}) {
  const startersDir = () => startersDirOf(paths.triggersPath);
  const ledgerPath = (name) => join(startersDir(), name, LEDGER);
  const readLedger = (name) => {
    try {
      const doc = JSON.parse(fs.readFileSync(ledgerPath(name), "utf8"));
      return plain(doc) && doc.name === name ? doc : null;
    } catch {
      return null;
    }
  };

  /** The applied starters on this host: `[{ name, state, at, source, ledger }]`, by name. */
  function listApplied() {
    let names = [];
    try {
      names = fs.readdirSync(startersDir()).filter((n) => STARTER_NAME_RE.test(n)).sort();
    } catch {
      return [];
    }
    return names.map((name) => {
      const ledger = readLedger(name);
      return { name, state: ledger?.state ?? "unknown", at: ledger?.at ?? null, source: ledger?.source ?? null, ledger };
    });
  }

  async function loadStarter(item, source) {
    if (source === undefined || source === "builtin") {
      const found = builtins().find((s) => s.name === item.name);
      if (!found) return refuse(`No built-in starter is named ${item.name}.`, 404);
      if (found.refused) return refuse(`The built-in starter ${item.name} does not read (${found.refused}).`, 409);
      return { doc: found.doc, files: found.files, source: "builtin", release };
    }
    const parsed = parseStarterSource(source);
    if (parsed.refused) return refuse(parsed.refused);
    const read = parsed.kind === "folder" ? readStarterFolder(parsed.path, { fs }) : await fetchGithubStarter(parsed, { fetchFn });
    if (read.refused) return refuse(`The starter from ${source} was refused: ${read.refused}.`, 409);
    // Issue #1324: what was read, by one digest a second reader can hold it to, and a source that pins one refused on any other.
    const filesDigest = starterFilesDigestOf(read.files);
    if (parsed.digest !== null && parsed.digest !== filesDigest) return refuse(`The starter from ${source.replace(/#sha256:[0-9a-f]{64}$/, "")} was refused: the files read are ${filesDigest.slice(0, 19)}…, and the source names ${parsed.digest.slice(0, 19)}…. Nothing was written.`, 409);
    const got = starterFromFiles(read.files);
    if (got.refused) return refuse(`The starter from ${source} was refused: ${got.refused}.`, 409);
    if (got.doc.name !== item.name) return refuse(`The starter from ${source} is named ${got.doc.name}, not ${item.name}.`, 409);
    return { doc: got.doc, files: got.files, source, filesDigest, ...(parsed.kind === "github" ? { commit: parsed.sha } : {}) };
  }

  async function previewApply(body, ctx) {
    const why = checkApplyBody(body);
    if (why) return refuse(why);
    if (typeof ctx.asked?.chat === "string" || ctx.asked?.page) {
      const proposal = starterProposalRefusal(body);
      if (proposal) return refuse(proposal, 403);
    }
    if (body.folder) {
      const bad = starterFolderRefusal(fs, body.folder);
      if (bad) return refuse(bad, 409);
    }
    const triggersSnap = snapshot(fs, paths.triggersPath);
    if (triggersSnap.unreadable || triggersSnap.text === null) return refuse("The triggers file could not be read; correct it before adding a starter.", 409);
    let raw;
    try {
      parseTriggersDocument(triggersSnap.text, paths.triggersPath, versions);
      raw = JSON.parse(triggersSnap.text);
    } catch {
      return refuse("The triggers file is invalid; correct it before adding a starter.", 409);
    }
    const projectsSnap = snapshot(fs, paths.projectsFile);
    const limitsSnap = snapshot(fs, paths.scopedLimitsPath);
    if (projectsSnap.unreadable || limitsSnap.unreadable) return refuse("The projects or scoped-limits file could not be read; nothing was planned.", 409);
    let projects = [];
    let limits = [];
    try {
      projects = projectsSnap.text === null ? [] : parseProjects(projectsSnap.text, paths.projectsFile);
      limits = limitsSnap.text === null ? [] : parseScopedLimits(limitsSnap.text, paths.scopedLimitsPath);
    } catch {
      return refuse("The projects or scoped-limits file is invalid; correct it before adding a starter.", 409);
    }
    let hosts = [];
    try {
      // `{ hosts, ... }` as read-model.mjs answers it, never a list (issue #1219, found on a real console).
      const read = await readHosts();
      hosts = Array.isArray(read?.hosts) ? read.hosts : [];
    } catch {
      hosts = [];
    }
    const forge = body.forge || null;
    const repo = forge ? body.repo : null;
    const folder = body.folder || null;
    const members = [...(forge ? [`${forge}:${repo}`] : []), ...(folder ? [folder] : [])];
    const existingTriggers = Array.isArray(raw.triggers) ? raw.triggers : [];
    const existingResidents = plain(raw.residents) ? raw.residents : {};
    const cronIds = new Set(existingTriggers.filter((t) => t?.on?.type === "cron").map((t) => t.on.id));
    // An automation the file holds, or one this preview adds, as a person knows it (issue #1359).
    const triggerCalled = (i) => automationName(existingTriggers[i], i, () => `trigger ${i + 1}`);
    const commentOn = new Map(existingTriggers.map((t, i) => [t, i]).filter(([t]) => t?.on?.type === "comment").map(([t, i]) => [t.run?.kind === "local" ? t.on?.forge : t.run?.kind, i]));
    const labelsOn = new Map();
    existingTriggers.forEach((t, i) => {
      if (t?.on?.type !== "label") return;
      for (const label of [...(t.on.any ?? []), ...(t.on.all ?? [])]) labelsOn.set(`${t.run?.kind}:${label}`, i);
    });
    const sharedProject = projects.find((p) => p.members.some((m) => members.includes(m))) ?? null;
    const planned = [];
    const addedTriggers = [];
    const addedResidents = {};
    const existingSources = plain(raw.watchSources) ? raw.watchSources : {};
    const addedSources = {};
    const watchIds = new Set(existingTriggers.filter((t) => t?.on?.type === "watch").map((t) => t.on.id));
    const newProjects = [];
    const newLimits = [];
    const notes = [];
    for (const item of body.starters) {
      const loaded = await loadStarter(item, body.source);
      if (loaded.refusal) return loaded;
      const { doc } = loaded;
      try {
        fs.lstatSync(join(startersDir(), doc.name));
        return refuse(`${doc.label} is applied already on this computer (its folder starters/${doc.name} is there): undo it first.`, 409);
      } catch {
        // not applied: the expected case
      }
      const projectId = paths.projectsFile ? (sharedProject?.id ?? doc.name) : null;
      // Issue #1285: a starter's project takes its name, so a starter named as one of the console's own pages is refused here.
      if (projectId && !sharedProject && Object.hasOwn(RESERVED_PROJECT_IDS, projectId)) return refuse(`${doc.label} would make a project named ${projectId}, which is ${RESERVED_PROJECT_IDS[projectId]}: apply it to a repository or folder of a project that is there already, or rename the starter.`, 409);
      if (projectId && !sharedProject && projects.some((p) => p.id === projectId)) return refuse(`A project is named ${projectId} already, with other members: rename it, or apply ${doc.label} to its repository or folder.`, 409);
      const entries = roleEntriesFor(raw.modelRoles, projectId);
      const roleModels = Object.fromEntries(["strong", "cheap", "explorer"].map((r) => [r, roleModelOf(entries[r])]).filter(([, m]) => typeof m === "string"));
      const skillsDir = join(startersDir(), doc.name, "skills");
      const r = resolveStarter(doc, { forge, repo, folder, skillsDir, project: projectId, repoInProject: !sharedProject || !forge || sharedProject.members.includes(`${forge}:${repo}`), leaveOut: item.leaveOut ?? [], include: item.include ?? [], roleModels });
      if (r.triggers.length === 0 && Object.keys(r.residents).length === 0) {
        // What stands in the way first: the parts the person left out themselves are named only where nothing else is.
        const why = r.leftOut.filter((l) => l.why !== STARTER_LEFT_OUT);
        return refuse(`${doc.label} would add nothing for these answers: ${(why.length > 0 ? why : r.leftOut).map((l) => `${l.key}, ${l.why}`).join("; ")}.`, 409);
      }
      const missing = new Set();
      for (const t of r.triggers) {
        // The rule that keeps an issue for what the starter measures runs no model (issue #1626).
        if (t.run.model === undefined) continue;
        const role = t.run.model.slice(5);
        if (roleModels[role]) continue;
        if (role === "explorer" && roleModels.cheap) {
          t.run.model = "role:cheap";
          continue;
        }
        missing.add(role);
      }
      for (const left of r.leftOut.filter((l) => /not mapped/.test(l.why))) missing.add("cheap");
      if (missing.size > 0) return refuse(`Map the roles ${[...missing].join(" and ")} to models you hold first, on Models. ${doc.label} runs on them.`, 409);
      for (const t of r.triggers) {
        if (t.on.type === "cron" && cronIds.has(t.on.id)) return refuse(`A schedule named ${t.on.id} is in the triggers file already.`, 409);
        if (t.on.type === "watch" && watchIds.has(t.on.id)) return refuse(`A watch rule named ${t.on.id} is in the triggers file already.`, 409);
        if (t.on.type === "comment") {
          if (commentOn.has(t.run.kind)) return refuse(`This deployment answers ${t.run.kind} comments already (${triggerCalled(commentOn.get(t.run.kind))}): leave ${doc.label}'s comment part out.`, 409);
          commentOn.set(t.run.kind, existingTriggers.length + addedTriggers.length);
        }
        if (t.on.type === "label") {
          for (const label of t.on.any ?? []) {
            const key = `${t.run.kind}:${label}`;
            if (labelsOn.has(key)) return refuse(`The label ${label} starts ${triggerCalled(labelsOn.get(key))} already: leave ${doc.label}'s part that uses it out.`, 409);
            labelsOn.set(key, existingTriggers.length + addedTriggers.length);
          }
        }
        addedTriggers.push(t);
      }
      for (const [name, entry] of Object.entries(r.sources)) {
        if (Object.hasOwn(existingSources, name)) return refuse(`A watch source is named ${name} already: rename it, or leave out what ${doc.label} measures.`, 409);
        addedSources[name] = entry;
        notes.push(`${healthSays(entry)}. It keeps an issue in ${repo} for each that is off.`);
      }
      if (r.everyDay.length > 0) notes.push(`${listed(r.everyDay)} run${r.everyDay.length === 1 ? "s" : ""} at every hour of ${r.everyDay.length === 1 ? "its" : "their"} schedule, since what ${doc.label} measures is left out.`);
      for (const [name, entry] of Object.entries(r.residents)) {
        if (Object.hasOwn(existingResidents, name) || Object.hasOwn(addedResidents, name)) return refuse(`A resident is named ${name} already.`, 409);
        const image = defaultImageOf(hosts, workerName);
        if (typeof image !== "string") return refuse(`The job image on ${workerName ?? "this host"} has no registry digest yet: run pi-dispatch up (it pulls the release), or leave ${doc.label}'s desk out.`, 409);
        if (typeof workerName !== "string") return refuse("This console knows no worker of its own host to run the desk; leave the desk out.", 409);
        addedResidents[name] = { ...entry, image, folder: defaultFolderOf(paths.triggersPath, name), worker: workerName, venue: "local", ...defaultEgressOf(entry.models) };
      }
      const cap = item.capUsd !== undefined && Number(item.capUsd) < Number(doc.cap.dayUsd) ? item.capUsd : doc.cap.dayUsd;
      if (projectId && !sharedProject && !newProjects.some((p) => p.id === projectId)) {
        newProjects.push({ id: projectId, name: doc.label, members });
        if (paths.scopedLimitsPath && !limits.some((l) => l.scope === `project:${projectId}`)) newLimits.push({ scope: `project:${projectId}`, dayUsd: cap });
      }
      if (sharedProject) notes.push(`${doc.label} shares project ${sharedProject.id} and its cap: its repository or folder is in it already.`);
      if (!paths.projectsFile) notes.push(`No project day cap for ${doc.label}: this deployment reads no projects file. Each run keeps its own cap.`);
      planned.push({ name: doc.name, label: doc.label, source: loaded.source, release: loaded.release ?? null, commit: loaded.commit ?? null, files: loaded.files, item, triggers: r.triggers, parts: r.partKeys, residents: Object.keys(r.residents), sources: Object.keys(r.sources), leftOut: r.leftOut, projectId, created: Boolean(projectId && !sharedProject), cap, egressNeeds: doc.egressNeeds ?? [] });
    }
    if (planned.length > 1 && newProjects.length > 1 && members.length > 0) {
      // Two starters on one repository share one project: the first's, with the larger cap.
      const first = newProjects[0];
      const cap = String(Math.max(...planned.map((p) => Number(p.cap))));
      newProjects.splice(1);
      newLimits.splice(0, newLimits.length, ...(paths.scopedLimitsPath && newLimits.length > 0 ? [{ scope: `project:${first.id}`, dayUsd: cap }] : []));
      for (const p of planned) {
        p.projectId = first.id;
        p.created = p === planned[0];
      }
      for (const name of Object.keys(addedResidents)) addedResidents[name].project = first.id;
      for (const name of Object.keys(addedSources)) addedSources[name].project = first.id;
      notes.push(`These starters share one project, ${first.id}, with a day cap of $${cap}.`);
    }
    const next = { ...structuredClone(raw), triggers: [...existingTriggers, ...addedTriggers.map((t) => structuredClone(t))], residents: { ...existingResidents, ...structuredClone(addedResidents) } };
    if (Object.keys(next.residents).length === 0) delete next.residents;
    if (Object.keys(addedSources).length > 0) next.watchSources = { ...existingSources, ...structuredClone(addedSources) };
    let nextText;
    try {
      nextText = triggersFileText(next.triggers, next, versions);
      parseTriggersDocument(nextText, paths.triggersPath, versions);
    } catch (error) {
      const said = String(error?.message ?? "").split(": /")[0].slice(0, 300);
      return refuse(`The triggers file would not load with these starters (${said || "an entry is invalid"}); nothing was written.`, 409);
    }
    let projectsText = null;
    if (newProjects.length > 0) {
      const judged = planProjectsWrite({ projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, triggersPath: paths.triggersPath, mutate: (list) => [...list, ...newProjects], fs });
      if (judged.invalid) return refuse(`projects.json would refuse it: ${judged.invalid}`, 409);
      projectsText = judged.text;
    }
    if (newLimits.length > 0) {
      const judged = writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => [...list, ...newLimits], dryRun: true, fs: projectsText === null ? fs : overlayFs(fs, { [paths.projectsFile]: projectsText }) });
      if (judged.invalid) return refuse(`scoped-limits.json would refuse it: ${judged.invalid}`, 409);
    }
    const expect = writeInputs({ paths: [paths.triggersPath, paths.projectsFile, paths.scopedLimitsPath], fs });
    // Issue #1359: the WorkAutomations card's words for it: what each adds, when it can first spend, where its files go.
    const one = planned.length === 1;
    const money = (usd) => `$${Number(usd).toFixed(2)}`;
    const adds = (p) => listed([`${p.triggers.length} rule${p.triggers.length === 1 ? "" : "s"}`, ...(p.residents.length > 0 ? [`the always-on automation${p.residents.length === 1 ? "" : "s"} ${listed(p.residents)}`] : []), ...p.sources.map((name) => `the health targets of ${name}`), ...(p.created ? [`the project ${p.projectId}`] : [])]);
    const starts = planned.flatMap((p) => [...p.triggers.map((t, i) => (t.on.type === "cron" ? `${p.parts?.[i] ?? t.on.id}, on its schedule` : null)).filter(Boolean), ...p.residents.map((r) => `${r}, all day`)]);
    const summary = [
      one ? `Apply ${planned[0].label}` : `Apply ${planned.length} starters: ${listed(planned.map((p) => p.label))}`,
      ...planned.map((p) => `${one ? "" : `${p.label}: `}Adds ${adds(p)}${p.created ? `, with a day cap of ${money(p.cap)}` : p.projectId ? `, in project ${p.projectId}` : ""}`),
      starts.length > 0 ? `It can spend from its first start: ${listed(starts)}. Each run holds its own cap first` : "It spends only when a label, a comment or a pull request starts it. Each run holds its own cap first",
      ...planned.flatMap((p) => p.leftOut.map((l) => `Left out of ${p.label}: ${l.key}, as ${l.why}.`)),
      ...notes,
      ...planned.filter((p) => p.source !== "builtin").flatMap((p) => [
        `Not part of this release: ${p.source}. Read every file below before you confirm: what you read here is what is written, and nothing is fetched again.`,
        `Its digest: ${starterFilesDigestOf(p.files)}, over ${p.files.length} file${p.files.length === 1 ? "" : "s"}. Give it to a second reader: the same digest means the same files${/#sha256:/.test(p.source) ? ", and this one is the digest the source names" : `, and ${p.source}#${starterFilesDigestOf(p.files)} holds a later read to it`}.`,
      ]),
      ...(planned.some((p) => p.egressNeeds.length > 0) ? [`Some parts reach ${[...new Set(planned.flatMap((p) => p.egressNeeds))].join(", ")}: add the hosts to egress, or those runs say they could not.`] : []),
      `Its skills go to ${listed(planned.map((p) => `starters/${p.name}`))} on this computer. A worker on another machine that runs them needs the same folder`,
      "Nothing of the same name exists, so nothing is overwritten",
      ...(typeof ctx.asked?.chat === "string" ? ["Asked by the Assistant, in your conversation: read it before you confirm."] : []),
    ];
    return {
      target: paths.triggersPath,
      expect,
      beforeText: `${JSON.stringify({ triggers: existingTriggers.length, residents: Object.keys(existingResidents) })}\n`,
      afterText: nextText,
      beforeDigest: sha(triggersSnap.text),
      afterDigest: sha(nextText + (projectsText ?? "") + JSON.stringify(newLimits)),
      diffs: [
        { file: `triggers.json: ${addedTriggers.length} rule${addedTriggers.length === 1 ? "" : "s"}${Object.keys(addedResidents).length > 0 ? ` and ${Object.keys(addedResidents).length === 1 ? "an always-on automation" : `${Object.keys(addedResidents).length} always-on automations`}` : ""} added`, before: pretty({ triggers: [], residents: {} }), after: pretty({ triggers: addedTriggers, residents: addedResidents, ...(Object.keys(addedSources).length > 0 ? { watchSources: addedSources } : {}) }) },
        ...(projectsText !== null ? [{ file: `projects.json: ${newProjects.length} project${newProjects.length === 1 ? "" : "s"} added`, before: projectsSnap.text ?? "", after: projectsText }] : []),
        ...(newLimits.length > 0 ? [{ file: "scoped-limits.json: its day cap", before: pretty({ limits }), after: pretty({ limits: [...limits, ...newLimits] }) }] : []),
      ],
      // Every file the Confirm writes, each in full (the card's folds): a starter from outside this release is read before it runs.
      files: planned.flatMap((p) => p.files.map((f) => ({ path: `starters/${p.name}/${f.path}`, text: f.text, bytes: Buffer.byteLength(f.text) }))),
      summary,
      plan: { op: "starter-apply", names: planned.map((p) => p.name), labels: planned.map((p) => p.label), inverseBody: { names: planned.map((p) => p.name) } },
      payload: {
        op: "starter-apply",
        body: structuredClone(body),
        starters: planned.map((p) => ({ name: p.name, label: p.label, source: p.source, release: p.release, commit: p.commit, files: p.files, triggers: p.triggers, parts: p.parts, residents: Object.fromEntries(p.residents.map((n) => [n, addedResidents[n]])), sources: Object.fromEntries(p.sources.map((n) => [n, addedSources[n]])), projectId: p.projectId, created: p.created })),
        projects: newProjects,
        limits: newLimits,
        projectsText,
      },
    };
  }

  function previewUndo(body, ctx) {
    if (!plain(body) || Object.keys(body).some((k) => k !== "names") || !Array.isArray(body.names) || body.names.length === 0 || body.names.length > STARTERS_PER_APPLY || body.names.some((n) => typeof n !== "string" || !STARTER_NAME_RE.test(n))) return refuse(`Name one to ${STARTERS_PER_APPLY} applied starters.`);
    const triggersSnap = snapshot(fs, paths.triggersPath);
    if (triggersSnap.text === null || triggersSnap.unreadable) return refuse("The triggers file could not be read; correct it before undoing a starter.", 409);
    let raw;
    try {
      parseTriggersDocument(triggersSnap.text, paths.triggersPath, versions);
      raw = JSON.parse(triggersSnap.text);
    } catch {
      return refuse("The triggers file is invalid; correct it before undoing a starter.", 409);
    }
    const projectsSnap = snapshot(fs, paths.projectsFile);
    const limitsSnap = snapshot(fs, paths.scopedLimitsPath);
    let projects = [];
    let limits = [];
    let rawLimits = [];
    try {
      projects = projectsSnap.text ? parseProjects(projectsSnap.text, paths.projectsFile) : [];
      limits = limitsSnap.text ? parseScopedLimits(limitsSnap.text, paths.scopedLimitsPath) : [];
      rawLimits = limitsSnap.text ? (JSON.parse(limitsSnap.text).limits ?? []) : [];
    } catch {
      return refuse("The projects or scoped-limits file is invalid; correct it before undoing a starter.", 409);
    }
    const triggers = Array.isArray(raw.triggers) ? raw.triggers : [];
    const residents = plain(raw.residents) ? raw.residents : {};
    const removeTriggers = new Set();
    const sources = plain(raw.watchSources) ? raw.watchSources : {};
    const removeResidents = [];
    const removeSources = [];
    const kept = [];
    const dropProjects = [];
    const dropLimits = [];
    const dropFolders = [];
    const ledgers = [];
    const digestsBy = new Map(body.names.map((name) => [name, new Set(readLedger(name)?.triggers ?? [])]));
    const removesTrigger = (t, i) => removeTriggers.has(i) || digestsBy.get(t?.starter)?.has(starterEntryDigestOf(t)) === true;
    for (const name of body.names) {
      const ledger = readLedger(name);
      if (!ledger) return refuse(`${name} is not applied on this computer (no starters/${name}/${LEDGER}).`, 404);
      ledgers.push(ledger);
      const digests = new Set(ledger.triggers ?? []);
      triggers.forEach((t, i) => {
        if (t?.starter !== name) return;
        if (digests.has(starterEntryDigestOf(t))) removeTriggers.add(i);
        else kept.push(`${automationName(t, i, () => `trigger ${i + 1}`)} (changed since ${name} added it)`);
      });
      for (const [rname, entry] of Object.entries(residents)) {
        if (entry?.starter !== name) continue;
        if (ledger.residents?.[rname] === starterEntryDigestOf(entry)) removeResidents.push(rname);
        else kept.push(`the desk ${rname} (changed since ${name} added it)`);
      }
      // Issue #1626: what it measures goes with it, as written, unless a rule that stays still asks for it: a person's own
      // schedule may run only while one of its targets is off. Which triggers stay is known once every starter was read.
      for (const [sname, digest] of Object.entries(plain(ledger.sources) ? ledger.sources : {})) {
        if (!Object.hasOwn(sources, sname)) continue;
        if (starterEntryDigestOf(sources[sname]) !== digest) kept.push(`what ${sname} measures (changed since ${name} added it)`);
        else if (triggers.some((t, i) => !removesTrigger(t, i) && namesSource(t, sname))) kept.push(`what ${sname} measures, which an automation that stays still asks for`);
        else removeSources.push(sname);
      }
      const skillsDir = join(startersDir(), name, "skills");
      const stillNamed = triggers.some((t, i) => !removeTriggers.has(i) && t?.run?.skillsDir === skillsDir) || Object.entries(residents).some(([rname, e]) => e?.starter === name && !removeResidents.includes(rname));
      if (stillNamed) kept.push(`starters/${name}/, which a kept entry still uses`);
      else dropFolders.push(name);
      // #1226's read: the project, and its cap, stay while another applied starter (a sibling of the same Confirm, or a
      // later one on the same repository or folder) or a resident still uses it; the cap was dropped first before.
      const projectId = ledger.project?.id ?? null;
      const siblings = projectId === null ? [] : listApplied().filter((a) => !body.names.includes(a.name) && a.ledger?.projectId === projectId).map((a) => a.name);
      const sourcesUse = projectId !== null && Object.entries(sources).some(([sname, e]) => e?.project === projectId && !removeSources.includes(sname));
      const residentsUse = sourcesUse || (projectId !== null && Object.entries(residents).some(([rname, e]) => e?.project === projectId && !removeResidents.includes(rname)));
      // Issue #1309: nor a project a person opted out of follow-ups since, which its removal would turn on again, paid.
      const optedOut = projects.find((x) => x.id === projectId)?.followUps === false;
      // Issue #1363: nor one a person gave a goal since, whose name and date are nowhere else.
      const hasGoal = Boolean(projects.find((x) => x.id === projectId)?.goal);
      // Issue #1315: nor one that keeps Back to shadow for a person since, which its removal would hand to an agent again.
      const keepsShadow = projects.find((x) => x.id === projectId)?.optOut?.includes("merge-shadow") === true;
      const inUse = siblings.length > 0 || residentsUse || optedOut || hasGoal || keepsShadow;
      // The row as the file holds it, never as parsed: the parser fills in what the row leaves out.
      if (ledger.limit && inUse) kept.push(siblings.length === 0 && !residentsUse ? `the project ${projectId} and its day cap, since ${optedOut ? "it opted out of follow-ups and without it they would be on again" : hasGoal ? "a person gave it a goal" : KEEPS_SHADOW}` : `the project ${projectId} and its day cap, which ${siblings.length > 0 ? siblings.join(", ") : sourcesUse ? "what it measures" : "a desk"} still run${siblings.length === 1 ? "s" : ""} under`);
      // Issue #1324: by its amount, not its spelling: the writer spells every row's amount again when another starter adds one.
      else if (ledger.limit && rawLimits.some((l) => l?.scope === ledger.limit.scope && limitRowAsWritten(l, ledger.limit.digest))) dropLimits.push(ledger.limit.scope);
      // A cap no longer in the file is not kept: a person took it out, or an Undo that stopped half way did.
      else if (ledger.limit && rawLimits.some((l) => l?.scope === ledger.limit.scope)) kept.push(`the scoped limit ${ledger.limit.scope} (changed since ${name} added it)`);
      if (ledger.project) {
        const p = projects.find((x) => x.id === ledger.project.id);
        const limitStays = limits.some((l) => l.scope === `project:${ledger.project.id}` && !dropLimits.includes(l.scope));
        if (p && starterEntryDigestOf({ id: p.id, name: p.name ?? null, members: p.members }) === ledger.project.digest && !inUse && !limitStays) dropProjects.push(p.id);
        else if (p && !(ledger.limit && inUse)) kept.push(optedOut ? `the project ${p.id}, since it opted out of follow-ups and without it they would be on again` : hasGoal ? `the project ${p.id}, since a person gave it a goal` : keepsShadow ? `the project ${p.id}, since ${KEEPS_SHADOW}` : `the project ${p.id} (changed since, or still in use)`);
      }
    }
    if (removeTriggers.size === 0 && removeResidents.length === 0 && dropProjects.length === 0 && dropLimits.length === 0 && dropFolders.length === 0 && removeSources.length === 0) return { unchanged: `Nothing of ${body.names.join(", ")} is left to undo.` };
    const next = { ...structuredClone(raw), triggers: triggers.filter((_, i) => !removeTriggers.has(i)) };
    if (removeResidents.length > 0) {
      next.residents = Object.fromEntries(Object.entries(residents).filter(([n]) => !removeResidents.includes(n)));
      if (Object.keys(next.residents).length === 0) delete next.residents;
    }
    if (removeSources.length > 0) {
      next.watchSources = Object.fromEntries(Object.entries(sources).filter(([n]) => !removeSources.includes(n)));
      if (Object.keys(next.watchSources).length === 0) delete next.watchSources;
    }
    let nextText;
    try {
      nextText = triggersFileText(next.triggers, next, versions);
      parseTriggersDocument(nextText, paths.triggersPath, versions);
    } catch (error) {
      return refuse(`The triggers file would not load without these entries (${String(error?.message ?? "").split(": /")[0].slice(0, 300)}); nothing was written.`, 409);
    }
    const allBuiltin = ledgers.every((l) => l.source === "builtin" && plain(l.body));
    const summary = [
      `Undo ${body.names.join(", ")}`,
      `Removes ${removeTriggers.size} trigger${removeTriggers.size === 1 ? "" : "s"}${removeResidents.length > 0 ? `, the desk ${removeResidents.join(", ")}` : ""}${removeSources.length > 0 ? `, what ${removeSources.join(", ")} measures` : ""}${dropProjects.length > 0 ? `, the project ${dropProjects.join(", ")}` : ""}${dropLimits.length > 0 ? " and its day cap" : ""}${dropFolders.length > 0 ? `, and starters/${dropFolders.join(", starters/")}` : ""}.`,
      ...(kept.length > 0 ? [`Kept: ${kept.join("; ")}.`] : []),
      "A desk's own folder and its pages stay, as a deleted resident's do.",
    ];
    return {
      target: paths.triggersPath,
      expect: writeInputs({ paths: [paths.triggersPath, paths.projectsFile, paths.scopedLimitsPath], fs }),
      beforeText: triggersSnap.text,
      afterText: nextText,
      beforeDigest: sha(triggersSnap.text),
      afterDigest: sha(nextText),
      diffs: [{ file: "triggers.json", before: triggersSnap.text, after: nextText }],
      summary,
      plan: { op: "starter-undo", names: body.names, inverseBody: allBuiltin && ledgers.length === 1 ? ledgers[0].body : null },
      payload: { op: "starter-undo", names: body.names, removeTriggers: [...removeTriggers], removeResidents, removeSources, dropProjects, dropLimits, dropFolders, triggerDigests: [...removeTriggers].map((i) => starterEntryDigestOf(triggers[i])) },
    };
  }

  async function preview(op, body, ctx) {
    if (ctx?.surface !== "console" || ctx?.role !== "operator") return refuse("Only a person in the operator console can add, upgrade, roll back or undo a starter.", 403);
    if (!paths?.triggersPath) return refuse("This console does not name its triggers file.", 409);
    if (op === "starter-apply") return previewApply(body, ctx);
    if (op === "starter-undo") return previewUndo(body, ctx);
    if (op === "starter-upgrade" || op === "starter-rollback") return changes.previewChange(op, body, ctx);
    return refuse("Not a starter action.");
  }

  const writeLedger = (name, doc) => {
    const path = ledgerPath(name);
    const tmp = `${path}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, pretty(doc), { mode: 0o600 });
    fs.renameSync(tmp, path);
  };
  const removeFolder = (name) => {
    if (!STARTER_NAME_RE.test(name)) return;
    const folder = join(startersDir(), name);
    // The ledger goes last: a removal that stops half way leaves the record its next Undo reads.
    if (fs.existsSync(folder)) for (const file of fs.readdirSync(folder)) if (file !== LEDGER) fs.rmSync(join(folder, file), { recursive: true, force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  };

  async function applyStarters(entry) {
    const p = entry.payload;
    const expect = Array.isArray(entry.expect) ? entry.expect : [];
    const expectOf = (path) => expect.filter((e) => e.path === path);
    const made = [];
    // #1226's read: each starter's ledger is written whole while it is applied, its digests, project and cap included,
    // so a failure or a crash before the last write never leaves an entry its Undo cannot match. Its body is its own
    // slice of the Confirm, so the Undo of its undo applies it alone, never a sibling the person undid since; and every
    // sibling names the project they share, so undoing one keeps the project and its cap while another still uses them.
    const ledgerOf = (s, state) => {
      const project = p.projects.find((x) => x.id === s.projectId && s.created);
      const limit = p.limits.find((l) => l.scope === `project:${s.projectId}` && s.created);
      const own = plain(p.body) && Array.isArray(p.body.starters) ? { ...p.body, starters: p.body.starters.filter((x) => x?.name === s.name) } : p.body;
      // Version 2 (issue #1324): version 1's fields as they were, which Undo reads, then what was written: each file and one
      // digest over them, the release or the commit it came from, and each entry as written with its part, so an upgrade can
      // say what changed and find what a person changed since.
      return {
        version: STARTER_LEDGER_VERSION, name: s.name, state, at: new Date(now()).toISOString(), source: s.source, body: own,
        ...(s.projectId ? { projectId: s.projectId } : {}),
        triggers: s.triggers.map(starterEntryDigestOf),
        residents: Object.fromEntries(Object.entries(s.residents).map(([n, e]) => [n, starterEntryDigestOf(e)])),
        ...(Object.keys(s.sources).length > 0 ? { sources: Object.fromEntries(Object.entries(s.sources).map(([n, e]) => [n, starterEntryDigestOf(e)])) } : {}),
        ...(project ? { project: { id: project.id, digest: starterEntryDigestOf({ id: project.id, name: project.name ?? null, members: project.members }) } } : {}),
        ...(limit ? { limit: { scope: limit.scope, digest: starterEntryDigestOf(limit) } } : {}),
        ...ledgerFilesOf(s),
      };
    };
    const takeBack = (stage) => {
      const failed = [];
      if (stage.limits) {
        const res = writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => list.filter((l) => !p.limits.some((n) => n.scope === l.scope)), fs });
        if (res.invalid) failed.push("scoped-limits.json");
      }
      if (stage.projects) {
        const res = writeProjects({ projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, triggersPath: paths.triggersPath, mutate: (list) => list.filter((x) => !p.projects.some((n) => n.id === x.id)), fs });
        if (res.invalid) failed.push("projects.json");
      }
      for (const name of made) {
        if (failed.length > 0) writeLedger(name, { ...readLedger(name), state: "partial" });
        else removeFolder(name);
      }
      return failed;
    };
    try {
      fs.mkdirSync(startersDir(), { recursive: true, mode: 0o755 });
      for (const s of p.starters) {
        try {
          fs.mkdirSync(join(startersDir(), s.name), { mode: 0o755 });
        } catch (error) {
          takeBack({});
          return { invalid: error?.code === "EEXIST" ? `starters/${s.name} appeared after the preview: another apply of it is under way, or it is applied. Nothing was written.` : `starters/${s.name} could not be made (${error?.code ?? "error"}); nothing was written.` };
        }
        made.push(s.name);
        writeLedger(s.name, ledgerOf(s, "applying"));
        for (const f of s.files) {
          const path = join(startersDir(), s.name, f.path);
          fs.mkdirSync(join(path, ".."), { recursive: true, mode: 0o755 });
          fs.writeFileSync(path, f.text, { mode: 0o644, flag: "wx" });
        }
      }
    } catch (error) {
      takeBack({});
      return { invalid: `The starters' files could not be written (${error?.code ?? "error"}); nothing else was changed.` };
    }
    if (p.projects.length > 0) {
      const res = writeProjects({ projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, triggersPath: paths.triggersPath, mutate: (list) => [...list, ...p.projects], expect, fs });
      if (res.invalid) {
        takeBack({});
        return { invalid: `projects.json: ${res.invalid}` };
      }
    }
    if (p.limits.length > 0) {
      const limitsExpect = [...expectOf(paths.scopedLimitsPath), ...(p.projectsText !== null ? [{ path: paths.projectsFile, text: p.projectsText }] : expectOf(paths.projectsFile))];
      const res = writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => [...list, ...p.limits], expect: limitsExpect, fs });
      if (res.invalid) {
        const failed = takeBack({ projects: p.projects.length > 0 });
        return { invalid: `scoped-limits.json: ${res.invalid}`, ...(failed.length > 0 ? { partial: true } : {}) };
      }
    }
    const addedTriggers = p.starters.flatMap((s) => s.triggers);
    const addedResidents = Object.assign({}, ...p.starters.map((s) => s.residents));
    const addedSources = Object.assign({}, ...p.starters.map((s) => s.sources));
    let res;
    try {
      res = writeTriggers({
        triggersPath: paths.triggersPath,
        // The writer takes the triggers from `mutate` and every other block from `mutateDocument`.
        mutate: (entries) => [...entries, ...structuredClone(addedTriggers)],
        mutateDocument: (doc) => {
          const next = structuredClone(doc);
          if (Object.keys(addedResidents).length > 0) next.residents = { ...(plain(doc.residents) ? doc.residents : {}), ...structuredClone(addedResidents) };
          if (Object.keys(addedSources).length > 0) next.watchSources = { ...(plain(doc.watchSources) ? doc.watchSources : {}), ...structuredClone(addedSources) };
          return next;
        },
        expect: expectOf(paths.triggersPath),
        fs,
        now,
        ...versions,
      });
    } catch (error) {
      // The writer throws on a filesystem failure (its contract): what this apply wrote before is taken back.
      res = { invalid: `it could not be written (${error?.code ?? "error"})` };
    }
    if (res?.invalid || res?.ok === false) {
      const failed = takeBack({ projects: p.projects.length > 0, limits: p.limits.length > 0 });
      return { invalid: `triggers.json: ${res?.invalid ?? "it was not written"}`, ...(failed.length > 0 ? { partial: true } : {}) };
    }
    for (const s of p.starters) {
      // The triggers are written: a ledger that cannot be marked applied keeps its whole applying record, which its Undo reads.
      try { writeLedger(s.name, ledgerOf(s, "applied")); } catch {}
      for (const e of Object.values(s.residents)) {
        try {
          fs.mkdirSync(e.folder, { recursive: true, mode: 0o700 });
        } catch {
          // the worker refuses the desk as folder-unreadable and says so; the apply itself stands
        }
      }
    }
    return { ok: true, applied: p.starters.map((s) => s.name) };
  }

  async function undoStarters(entry) {
    const p = entry.payload;
    const expect = Array.isArray(entry.expect) ? entry.expect : [];
    const res = writeTriggers({
      triggersPath: paths.triggersPath,
      mutate: (entries) => {
        const digests = new Set(p.triggerDigests);
        return entries.filter((t, i) => !(p.removeTriggers.includes(i) && digests.has(starterEntryDigestOf(t))));
      },
      mutateDocument: (doc) => {
        const next = structuredClone(doc);
        if (plain(doc.residents) && p.removeResidents.length > 0) {
          next.residents = Object.fromEntries(Object.entries(doc.residents).filter(([n]) => !p.removeResidents.includes(n)));
          if (Object.keys(next.residents).length === 0) delete next.residents;
        }
        if (plain(doc.watchSources) && p.removeSources.length > 0) {
          next.watchSources = Object.fromEntries(Object.entries(doc.watchSources).filter(([n]) => !p.removeSources.includes(n)));
          if (Object.keys(next.watchSources).length === 0) delete next.watchSources;
        }
        return next;
      },
      expect: expect.filter((e) => e.path === paths.triggersPath),
      fs,
      now,
      ...versions,
    });
    if (res?.invalid || res?.ok === false) return { invalid: `triggers.json: ${res?.invalid ?? "it was not written"}` };
    // The triggers are gone from here on, so nothing below may throw: "nothing was changed" would be untrue, and the tasks in
    // line of what was removed would not be cancelled (issue #1543). A filesystem that refuses is a rest the next Undo finishes.
    const left = [];
    const attempt = (run) => { try { return run() ?? {}; } catch (error) { return { invalid: error?.code ?? "error" }; } };
    if (p.dropLimits.length > 0) {
      const r = attempt(() => writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => list.filter((l) => !p.dropLimits.includes(l.scope)), fs }));
      if (r.invalid) left.push(`scoped-limits.json (${r.invalid})`);
    }
    if (p.dropProjects.length > 0 && left.length === 0) {
      const r = attempt(() => writeProjects({ projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, triggersPath: paths.triggersPath, mutate: (list) => list.filter((x) => !p.dropProjects.includes(x.id)), fs }));
      if (r.invalid) left.push(`projects.json (${r.invalid})`);
    }
    const keepFolders = left.length > 0;
    for (const name of p.names) {
      if (!keepFolders && !p.dropFolders.includes(name)) continue;
      const ledger = readLedger(name);
      const r = keepFolders ? null : attempt(() => removeFolder(name));
      if (r !== null && !r.invalid) continue;
      if (r !== null) left.push(`starters/${name}/ (${r.invalid})`);
      // Written from the copy read before: from Node 23 a removal that fails on the folder itself has emptied it first, ledger
      // included. One that cannot be marked keeps its applied record, which the next Undo reads as well.
      attempt(() => { if (ledger) writeLedger(name, { ...ledger, state: "partial" }); });
    }
    return left.length > 0 ? { invalid: `The triggers were removed, but ${left.join(" and ")} could not be changed; Undo again finishes it.`, partial: true } : { ok: true, undone: p.names };
  }

  async function apply(entry, ctx) {
    if (ctx?.surface !== "console" || ctx?.role !== "operator") return { invalid: "Only a person in the operator console can add, upgrade, roll back or undo a starter." };
    const op = entry?.payload?.op;
    if (op === "starter-apply") return applyStarters(entry);
    if (op === "starter-undo") return undoStarters(entry);
    if (op === "starter-upgrade" || op === "starter-rollback") return changes.applyChange(entry);
    return { invalid: "The starter change is not one this console planned; preview it again." };
  }

  // Issue #1324: the upgrade and the roll back share this console's reads and writers, and the outside reader with its pin.
  const changes = createStarterChanges({ paths, fs, now, startersDir, readLedger, writeLedger, builtins, release, loadSource: loadStarter, listApplied, readHosts, workerName, versions });

  /**
   * The Starters pages' data: the release's starters and what is applied here (`starterGalleryView`), each applied one with its
   * state (issue #1324): its copy here against its ledger and this release's, and `hosts`, the machines' published loads.
   */
  const galleryView = ({ hosts = [] } = {}) => {
    const list = builtins();
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(paths.triggersPath, "utf8"));
    } catch {
      raw = null;
    }
    const applied = listApplied().map((a) => {
      if (!a.ledger) return a;
      // Roll back is offered after an upgrade, and after a change that stopped half way (its copy in `.previous.next/`).
      const isDir = (at) => {
        try {
          return fs.lstatSync(at).isDirectory();
        } catch {
          return false;
        }
      };
      const previous = isDir(join(startersDir(), a.name, PREVIOUS_DIR)) || isDir(join(startersDir(), a.name, PREVIOUS_NEXT_DIR));
      const builtin = a.ledger.source === "builtin" ? list.find((b) => b.name === a.name && !b.refused) ?? null : null;
      return { ...a, previous, holds: plain(raw) ? heldBy(raw, a) : null, copy: appliedStateOf({ name: a.name, ledger: a.ledger, copy: readAppliedStarterFiles(join(startersDir(), a.name), { fs }), builtin, raw, hosts, release }) };
    });
    return starterGalleryView({ builtins: list, applied, here: hereOf(raw) });
  };

  /** What of an applied starter stands in the triggers file now: its rules by their row, its always-on automations by name, and its project (issue #1792). Asked of a file that was read alone. */
  const heldBy = (raw, a) => ({
    rules: (Array.isArray(raw?.triggers) ? raw.triggers : []).flatMap((t, i) => (t?.starter === a.name ? [i] : [])),
    residents: Object.entries(plain(raw?.residents) ? raw.residents : {}).filter(([, e]) => e?.starter === a.name).map(([n]) => n),
    project: typeof a.ledger?.projectId === "string" ? a.ledger.projectId : typeof a.ledger?.project?.id === "string" ? a.ledger.project.id : null,
  });
  /**
   * What an apply asks of this deployment, as it is now (issue #1792), so that a page says it before a preview refuses: which roles have a model, and
   * on which forges comments are answered and which labels start something already, each on its forge, as the planner refuses them. Null where the triggers file could not be read, which is not "none".
   */
  function hereOf(raw) {
    if (!plain(raw)) return null;
    const entries = roleEntriesFor(raw.modelRoles, null);
    const triggers = Array.isArray(raw.triggers) ? raw.triggers : [];
    return {
      host: workerName,
      roles: Object.fromEntries(["strong", "cheap", "explorer"].map((r) => [r, typeof roleModelOf(entries[r]) === "string"])),
      comments: [...new Set(triggers.flatMap((t) => (t?.on?.type === "comment" ? [t.run?.kind === "local" ? t.on?.forge : t.run?.kind] : [])).filter((f) => typeof f === "string"))],
      labels: [...new Set(triggers.flatMap((t) => (t?.on?.type === "label" ? [...(t.on.any ?? []), ...(t.on.all ?? [])].map((label) => `${t.run?.kind}:${label}`) : [])))],
    };
  }

  /**
   * One applied starter's own page (issue #1324): its state, the plan of its upgrade and of its roll back, and its copy here as
   * the page draws a starter (`card`), which is how an outside starter's page has a README and parts at all.
   */
  const appliedView = async (name, opts = {}) => {
    const view = await changes.appliedView(name, opts);
    if (view === null) return null;
    const copy = readAppliedStarterFiles(join(startersDir(), name), { fs });
    const got = Array.isArray(copy.files) ? starterFromFiles(copy.files) : null;
    return { ...view, card: got?.doc ? starterCardOf({ name, doc: got.doc, files: got.files }) : null };
  };

  return { preview, apply, listApplied, galleryView, appliedView };
}

/** When a part runs, in a few words, from its trigger's `on`. */
export function starterPartWhen(on) {
  switch (on?.type) {
    case "label": return `an item gets ${[...(on.any ?? []), ...(on.all ?? [])].map((l) => `\`${l}\``).join(" or ")}`;
    case "comment": return `a comment says \`${on.phrase}\``;
    case "pull_request": return `a pull request is ${(on.action ?? []).join(" or ").replace(/_/g, " ")}${on.reviewState ? ` (${on.reviewState.join(", ").replace(/_/g, " ")})` : ""}`;
    case "cron": return `on the schedule \`${on.pattern}\``;
    default: return on?.type ?? "unknown";
  }
}

/**
 * The Starters pages' data (`/automation/starters`, `/automation/starters/<name>`): each built-in starter as the panels draw it, and what is
 * applied on this computer. No ledger's answers (folders, repositories) leave this host's console: the applied list says
 * name, state, when and from where only.
 */
/** One starter as the pages draw it: its own words, cap, roles, README, files by size, parts and desks. */
export function starterCardOf({ name, doc, files }) {
  return {
    name,
    label: doc.label,
    summary: doc.summary,
    does: [...(doc.does ?? [])],
    typicalDayUsd: doc.typicalDayUsd,
    cap: { dayUsd: doc.cap.dayUsd },
    roles: [...doc.roles],
    where: [...doc.where],
    needs: [...(doc.needs ?? [])],
    readme: files.find((f) => f.path === "README.md")?.text ?? "",
    files: files.map((f) => ({ path: f.path, bytes: Buffer.byteLength(f.text) })),
    parts: doc.parts.map((p) => ({ key: p.key, where: p.where, optional: p.optional === true, forges: p.forges ?? null, on: structuredClone(p.trigger.on), when: starterPartWhen(p.trigger.on), flow: p.trigger.run.flow, role: p.trigger.run.model.slice(5), maxCostUsd: p.trigger.run.maxCostUsd })),
    residents: Object.entries(doc.residents ?? {}).map(([key, d]) => ({ key, where: d.where, skill: d.entry.command.split(" ")[1], role: d.entry.models[0].slice(5), dayHoldUsd: d.entry.dayHoldUsd })),
    ...(doc.health ? { health: { intervalMinutes: doc.health.intervalMinutes, forges: [...doc.health.forges], targets: doc.health.targets.map((t) => t.id) } } : {}),
  };
}

export function starterGalleryView({ builtins = [], applied = [], here = null } = {}) {
  return {
    here,
    builtins: builtins.filter((s) => s.doc).map(starterCardOf),
    // Issue #1324: what its copy is (`appliedStateOf`), the release or the commit it came from, its digest, and whether one step
    // back is kept. A commit and a digest name nothing of this host; the source's place stays the ledger's.
    applied: applied.map((a) => ({
      name: a.name, state: a.state, at: a.at ?? null, source: a.source === "builtin" ? "builtin" : typeof a.source === "string" ? a.source.split(":")[0] : null,
      ...(a.ledger ? { version: Number.isSafeInteger(a.ledger.version) ? a.ledger.version : null, release: typeof a.ledger.release === "string" ? a.ledger.release : null, commit: typeof a.ledger.commit === "string" ? a.ledger.commit : null, filesDigest: typeof a.ledger.filesDigest === "string" ? a.ledger.filesDigest : null } : {}),
      ...(a.holds ? { holds: a.holds } : {}),
      ...(a.copy ? { copy: { states: a.copy.states, differsOn: a.copy.differsOn, newer: a.copy.newer, edited: a.copy.edited }, previous: a.previous === true } : {}),
    })),
  };
}
