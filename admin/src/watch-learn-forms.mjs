/**
 * The forms of a watch and of a learning automation (issue #1359, the WorkAutomationEdit card's `p-wae-watch` and `p-wae-learn`):
 * each field of the triggers file a person sets there, in the form's words, both ways. A page draws a form from the file's values
 * (`watchFormValues`, `dispatcherFormValues`); the planner (`file-forms.mjs`) lays what a person sent over the values the page drew
 * (`watchFromForm`, `dispatcherFromForm`), each judged under its own field.
 *
 * WHAT A SAVE KEEPS. A field sent as the page drew it keeps the file's value as it is, never the value read back from its words: a
 * value the form cannot say (a match label that holds a comma, a key no box draws, `decide` on a watch rule, a source's `project`)
 * is never rewritten by a save that did not touch it. REJECTED: rebuilding each entry from the boxes, which dropped every key the
 * form does not draw and wrote an equal value in other words, so a rule whose findings wait was refused at pickup as changed.
 *
 * A SECRET BY ITS NAME. A source is signed with the secret an environment variable holds on the receiver, and Loki is read with
 * one; the form takes the variable's name alone. A box holding anything else is refused in words that never repeat it, since a
 * person who pasted the secret itself must not find it on the page, in a log or in an audit row.
 *
 * Nothing here reads or writes a file: a panel imports this module and never reaches the planner.
 */
import { DISPATCHER_ID_RE, DISPATCHER_LIMITS, START_LIMITS, WORKFLOW_LIMITS } from "@edgehero/pi-dispatch/dispatcher-contract";
import { WATCH_BODY_MAX, WATCH_FORMATS, WATCH_ID_RE, WATCH_SEVERITIES, watchDurationMs, watchFormatOf } from "@edgehero/pi-dispatch/watch-contract";

/** The fields of a source, as its form names them. */
const SOURCE_FIELDS = Object.freeze(["format", "secretEnv", "maxBodyBytes", "sourcePerDay", "pull", "path", "contains", "unit", "url", "query", "readKey", "every", "says"]);
/** The fields of a rule and of what it starts. */
const RULE_FIELDS = Object.freeze(["match", "fingerprint", "minCount", "window", "cooldown", "perDay", "mode", "forge", "repo", "closeAfter", "flow", "folder", "task", "maxCostUsd"]);
/** Every field the watch form sends: its source, its rule, and the digests of the values the page drew. */
export const WATCH_FORM_FIELDS = Object.freeze(["sourceId", ...SOURCE_FIELDS, "ruleId", ...RULE_FIELDS, "sourceDigest", "ruleDigest"]);

/** How many answers the learning form draws: a decision's options. */
export const ANSWER_ROWS = 4;
const answerKeys = (n) => [`opt${n}`, `at${n}`, `means${n}`, `would${n}`];
const ANSWER_FIELDS = Object.freeze(Array.from({ length: ANSWER_ROWS }, (_, i) => answerKeys(i + 1)).flat());
const SHADOW_FIELDS = Object.freeze(["reads", "model", "decisionCap", ...ANSWER_FIELDS, "decisionsPerDay", "paidPerDay"]);
const WORKFLOW_FIELDS = Object.freeze(["stepModel", "wfReads", "wakes", "task", "stepCap", "stepTurns", "stepMinutes", "waitMin", "waitMax", "handsOn", "maxSteps", "maxHours", "maxWakes", "maxUsd", "maxActive", "mayLook", "mayStart", "proposes", "sameFields"]);
/** Every field the learning form sends: its name, what it is for, its mode, each mode's fields, and the digest the page drew. */
export const DISPATCHER_FORM_FIELDS = Object.freeze(["id", "purpose", "dmode", ...SHADOW_FIELDS, ...WORKFLOW_FIELDS, "expectedDigest"]);

/**
 * What every open workflow of a dispatcher whose binding moved meets at its next step (issue #1359 row 6): the planner says it,
 * and the console's action puts in how many are open where the dispatchers' read answers.
 */
export const WORKFLOWS_STOP_LINE = "Its open workflows stop for a person at their next step: each was started under the step, waits, checkpoint and watch rules it had, which this changes, so none goes on under the new ones (dispatcher-config-changed); cancel them, and the next event starts one";

/** The ways a source is read, as the form's choice names them: `sends` is a source that posts, and is read by nothing. */
export const PULL_KINDS = Object.freeze(["sends", "file", "journald", "loki"]);
/** What a rule does with a finding. */
export const RULE_MODES = Object.freeze(["issue", "investigate"]);
/** The forges a watch rule keeps an issue on: Azure DevOps refuses at load (docs/watch.md). */
export const WATCH_ISSUE_FORGES = Object.freeze(["github", "gitlab", "forgejo"]);
/** A learning automation's two modes. */
export const LEARN_MODES = Object.freeze(["shadow", "workflow"]);

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const str = (v) => (v === undefined || v === null ? "" : String(v));
const NOTHING = "Nothing was changed.";
const refuse = (field, words) => ({ refusal: `${words}. ${NOTHING}`, field });
const ENV_RE = /^[A-Z][A-Z0-9_]{0,127}$/;
const FIELD_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);
const fieldName = (v) => FIELD_RE.test(v) && !v.split(".").some((p) => FORBIDDEN.has(p));
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const AMOUNT_RE = /^[0-9]{1,9}(?:\.[0-9]{1,6})?$/;
const MODEL_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./:@~-]+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/** An amount as a box shows it: the file's own words, with its dollar sign. */
const amountShown = (v) => (v === undefined || v === null ? "" : `$${v}`);
/** An amount as a person typed it, `$0.40` or `0.40`, as the file writes it; null where it is not one above 0. */
const amountOf = (text) => {
  const v = text.trim().replace(/^\$\s*/, "");
  return AMOUNT_RE.test(v) && Number(v) > 0 ? v : null;
};
/** A whole number in `min..max` as a person typed it (`4,096` too), or null. */
const intOf = (text, min, max) => {
  const v = text.trim().replace(/,/g, "");
  if (!/^\d{1,9}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
};
/** A duration of the watch contract (`10m`, `6h`), as milliseconds, or null. */
const durationMs = (text) => {
  try {
    return watchDurationMs(text);
  } catch {
    return null;
  }
};
/** The boxes sent as lists: the watch rules a learning automation reads and wakes on, and what its steps may start (issue #1268). */
const LIST_BOXES = Object.freeze(["reads", "wfReads", "wakes", "mayLook", "mayStart"]);
/**
 * A box of a crafted body that is not what the form sends (a number, a list where text goes): refused under it, before any box is
 * read, rather than failing on it.
 */
function boxTypeRefusal(form) {
  for (const [key, value] of Object.entries(form)) {
    if (value === undefined) continue;
    if (LIST_BOXES.includes(key) ? !(Array.isArray(value) && value.every((x) => typeof x === "string")) : typeof value !== "string") return refuse(key, LIST_BOXES.includes(key) ? "This takes the names of watch rules or automations, ticked" : "This box takes text");
  }
  return null;
}

/** Words split on commas and spaces. */
const wordsOf = (text) => text.split(/[\s,]+/).filter(Boolean);

// ---- a watch: its source, its rule, and what it starts ------------------------------------------------------------------------

/** A rule's match as its box says it: `severity error, service checkout`, each value with its field. */
export function matchText(match) {
  if (!plain(match)) return "";
  const severities = Array.isArray(match.severity) ? match.severity.map((s) => `severity ${s}`) : [];
  const labels = plain(match.labels) ? Object.entries(match.labels).flatMap(([k, vs]) => (Array.isArray(vs) ? vs.map((v) => `${k} ${v}`) : [])) : [];
  return [...severities, ...labels].join(", ");
}

/** A pull source's fields as its box says them: `service=checkout, env=prod`. */
const saysText = (fields) => (plain(fields) ? Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(", ") : "");

/**
 * The watch form's fields as a page draws them from the file's values: `source` the source `sourceId` names, `rule` the watch rule
 * (a triggers entry). A part the file does not hold draws empty, and a new rule starts as an investigation.
 */
export function watchFormValues({ sourceId = null, source = null, rule = null } = {}) {
  const pull = plain(source?.pull) ? source.pull : null;
  const on = plain(rule?.on) ? rule.on : {};
  const run = plain(rule?.run) ? rule.run : {};
  const issue = plain(run.issue) ? run.issue : {};
  return {
    sourceId: str(sourceId ?? on.source),
    format: typeof watchFormatOf(source) === "string" ? watchFormatOf(source) : "finding",
    secretEnv: str(source?.secretEnv),
    maxBodyBytes: str(source?.maxBodyBytes),
    sourcePerDay: str(source?.maxPerDay),
    pull: pull === null ? "sends" : str(pull.kind),
    path: pull?.kind === "file" ? str(pull.path) : "",
    contains: pull?.kind === "file" ? str(pull.contains) : "",
    unit: pull?.kind === "journald" ? str(pull.unit) : "",
    url: pull?.kind === "loki" ? str(pull.url) : "",
    query: pull?.kind === "loki" ? str(pull.query) : "",
    readKey: pull?.kind === "loki" ? str(pull.secretEnv) : "",
    every: pull === null ? "" : str(pull.intervalSeconds),
    says: pull === null ? "" : saysText(pull.fields),
    ruleId: str(on.id),
    match: matchText(on.match),
    fingerprint: Array.isArray(on.fingerprint) ? on.fingerprint.join(", ") : "",
    minCount: str(on.minCount),
    window: str(on.window),
    cooldown: str(on.cooldown),
    perDay: str(on.maxPerDay),
    mode: rule === null ? "investigate" : str(run.mode ?? "investigate"),
    forge: str(issue.kind),
    repo: str(issue.repo),
    closeAfter: str(issue.closeAfter),
    flow: str(run.flow),
    folder: str(run.folder),
    task: str(run.task),
    maxCostUsd: amountShown(run.maxCostUsd),
  };
}

/** What a source that sends is, for a choice and a line of its own: its words, and how the receiver checks it. */
export const FORMAT_WORDS = Object.freeze({
  finding: Object.freeze({ pick: "A collector of yours", checked: "signed with hmac-sha256", why: "Your collector signs each finding and its time with the secret this variable holds." }),
  alertmanager: Object.freeze({ pick: "Alertmanager or Grafana", checked: "checked by a shared token", why: "It sends this secret as Authorization: Bearer. That proves the sender knows it and covers no byte of the alert, so use a long secret, https and this source alone." }),
  sentry: Object.freeze({ pick: "Sentry", checked: "signed by Sentry", why: "The client secret of your Sentry integration, which signs every byte of each alert." }),
});
/** How the receiver checks a source's deliveries, in a few words. */
export const checkedWords = (source) => (FORMAT_WORDS[watchFormatOf(source)] ?? FORMAT_WORDS.finding).checked;

/** The words of the secret boxes' refusal: never the value that was typed. */
export const SECRET_NAME_WORDS = "Write the name of an environment variable on the receiver, such as WATCH_PROD_SECRET: capital letters, digits and _, starting with a letter. The secret itself is never written here";

/** A match as its box says it, parsed: `{ match }` or `{ refusal, field }`. */
function matchOf(text) {
  const match = {};
  for (const item of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = item.search(/\s/);
    const key = at < 0 ? item : item.slice(0, at);
    const value = at < 0 ? "" : item.slice(at).trim();
    if (!fieldName(key) || value === "" || Buffer.byteLength(value) > 256 || CONTROL_RE.test(value)) return refuse("match", "Write each as a field and its value, separated by commas, such as severity error, service checkout");
    if (key === "severity") {
      if (!WATCH_SEVERITIES.includes(value)) return refuse("match", `A severity is one of ${WATCH_SEVERITIES.join(", ")}`);
      match.severity = [...new Set([...(match.severity ?? []), value])];
    } else {
      match.labels = match.labels ?? {};
      match.labels[key] = [...new Set([...(match.labels[key] ?? []), value])];
    }
  }
  if (Object.keys(match.labels ?? {}).length > 16 || Object.values(match.labels ?? {}).some((vs) => vs.length > 16)) return refuse("match", "A rule matches at most 16 fields, each with at most 16 values");
  return { match };
}

/** A pull source's `fields` as its box says them, parsed. */
function saysOf(text) {
  const fields = {};
  for (const item of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = item.indexOf("=");
    const key = at < 0 ? "" : item.slice(0, at).trim();
    const value = at < 0 ? "" : item.slice(at + 1).trim();
    if (!fieldName(key) || value === "" || Buffer.byteLength(value) > 256 || CONTROL_RE.test(value)) return refuse("says", "Write what each finding it reads says as field=value, separated by commas, such as service=checkout");
    fields[key] = value;
  }
  const n = Object.keys(fields).length;
  if (n === 0 || n > 32) return refuse("says", "A source that is read says 1 to 32 fields of each finding, such as service=checkout");
  return { fields };
}

/**
 * The source's next value from the form over `current` (the value the page drew, or undefined for a new one): `{ source }`, where
 * undefined leaves the file's as it is, or `{ refusal, field }`. A source the page did not draw but the file holds (New automation,
 * a name typed that is taken) is used as it is when its boxes are left empty.
 */
function sourceFrom(form, current, drawnByPage) {
  const drawn = watchFormValues({ source: drawnByPage ? current : null });
  const sent = SOURCE_FIELDS.filter((k) => form[k] !== undefined);
  const changed = (k) => form[k] !== undefined && form[k] !== drawn[k];
  if (current !== undefined && !drawnByPage) {
    const typed = sent.filter((k) => (k === "pull" ? form[k] !== "sends" : k === "format" ? form[k] !== "finding" : form[k].trim() !== ""));
    if (typed.length === 0) return { source: undefined };
    return refuse("sourceId", `A source named ${form.sourceId.trim()} exists already: leave its boxes empty to put this rule on it as it is, or change it from its own Change on Watch`);
  }
  if (current !== undefined && !sent.some(changed)) return { source: undefined };
  // Issue #1316: a health source is measured here, so no box of this form is one of its own.
  if (current?.health !== undefined) return refuse("sourceId", `${form.sourceId.trim()} is measured here and takes no secret, no size and no read: its targets have their own form`);
  const next = plain(current) ? structuredClone(current) : {};
  const format = form.format ?? watchFormatOf(current);
  if (!Object.hasOwn(WATCH_FORMATS, format)) return refuse("format", `What it sends is one of ${Object.keys(WATCH_FORMATS).join(", ")}`);
  if (format !== watchFormatOf(current)) {
    // A body cap kept from the format before could be one the new format refuses, or a cap nobody chose for it.
    if (!changed("maxBodyBytes")) delete next.maxBodyBytes;
    if (format !== "alertmanager") delete next.severityLabel;
  }
  if (format === "finding") delete next.format;
  else next.format = format;
  // The one check that goes with what it sends (`WATCH_FORMATS`): the form never offers a choice of it.
  next.verify = WATCH_FORMATS[format];
  if (current === undefined || changed("secretEnv")) {
    const v = (form.secretEnv ?? "").trim();
    if (v === "") return refuse("secretEnv", "A source is checked with a secret: write the name of the environment variable that holds it on the receiver");
    if (!ENV_RE.test(v)) return refuse("secretEnv", SECRET_NAME_WORDS);
    next.secretEnv = v;
  }
  if (changed("maxBodyBytes")) {
    const v = form.maxBodyBytes.trim();
    if (v === "") delete next.maxBodyBytes;
    else if (intOf(v, 1, WATCH_BODY_MAX[format]) === null) return refuse("maxBodyBytes", `A delivery is at most 1 to ${WATCH_BODY_MAX[format].toLocaleString("en-US")} bytes; empty is ${WATCH_BODY_MAX[format].toLocaleString("en-US")}`);
    else next.maxBodyBytes = intOf(v, 1, WATCH_BODY_MAX[format]);
  }
  if (changed("sourcePerDay")) {
    const v = form.sourcePerDay.trim();
    if (v === "") delete next.maxPerDay;
    else if (intOf(v, 1, 100000) === null) return refuse("sourcePerDay", "A source takes 1 to 100,000 deliveries a day; empty is 1,000");
    else next.maxPerDay = intOf(v, 1, 100000);
  }
  const kind = form.pull ?? drawn.pull;
  if (!PULL_KINDS.includes(kind)) return refuse("pull", `How it comes in is one of ${PULL_KINDS.join(", ")}`);
  if (format !== "finding" && kind !== "sends") return refuse("pull", "Alertmanager, Grafana and Sentry send their alerts here: a source that is read from a file, journald or Loki is a collector's own");
  const pullKeys = ["pull", "path", "contains", "unit", "url", "query", "readKey", "every", "says"];
  if (current === undefined || pullKeys.some(changed)) {
    if (kind === "sends") delete next.pull;
    else {
      const was = plain(current?.pull) && current.pull.kind === kind ? current.pull : null;
      const pull = was === null ? { kind } : structuredClone(was);
      const want = (k, ok, words, set) => {
        if (was !== null && !changed(k)) return null;
        const v = (form[k] ?? "").trim();
        const out = ok(v);
        if (out === null) return refuse(k, words);
        set(out);
        return null;
      };
      const steps = kind === "file"
        ? [
            want("path", (v) => (v.startsWith("/") && v.length <= 4096 && !CONTROL_RE.test(v) ? v : null), "A file is read by its whole path, starting with /", (v) => { pull.path = v; }),
            want("contains", (v) => (v.length <= 256 && !CONTROL_RE.test(v) ? v : null), "The words a line holds are at most 256 characters", (v) => { if (v === "") delete pull.contains; else pull.contains = v; }),
          ]
        : kind === "journald"
          ? [want("unit", (v) => (/^[A-Za-z0-9_.@-]{1,128}$/.test(v) ? v : null), "journald is read by its unit, such as shop.service", (v) => { pull.unit = v; })]
          : [
              want("url", (v) => lokiUrl(v), "Loki is read over https, at an address with no name, password, query or fragment", (v) => { pull.url = v; }),
              want("query", (v) => (v !== "" && v.length <= 4096 ? v : null), "Loki needs its query, at most 4,096 characters", (v) => { pull.query = v; }),
              want("readKey", (v) => (v === "" || ENV_RE.test(v) ? v : null), SECRET_NAME_WORDS, (v) => { if (v === "") delete pull.secretEnv; else pull.secretEnv = v; }),
            ];
      steps.push(want("every", (v) => (v === "" ? "" : intOf(v, 5, 3600)), "It is read every 5 to 3,600 seconds; empty is 30", (v) => { if (v === "") delete pull.intervalSeconds; else pull.intervalSeconds = v; }));
      const says = was === null || changed("says") ? saysOf(form.says ?? "") : null;
      if (says?.refusal) return says;
      if (says) pull.fields = says.fields;
      const refused = steps.find((s) => s !== null);
      if (refused) return refused;
      next.pull = pull;
    }
  }
  return { source: current !== undefined && same(next, current) ? undefined : next };
}

/** A Loki address the contract takes, or null. */
function lokiUrl(text) {
  try {
    const url = new URL(text);
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash ? text : null;
  } catch {
    return null;
  }
}

/**
 * The rule's next entry from the form over `current` (the entry the page drew, or undefined for a new one): `{ rule }`, undefined
 * leaving the file's as it is, or `{ refusal, field }`.
 */
function ruleFrom(form, current, sourceId) {
  const drawn = watchFormValues({ rule: current ?? null });
  const changed = (k) => form[k] !== undefined && form[k] !== drawn[k];
  const fresh = current === undefined;
  const on = fresh ? { type: "watch", id: form.ruleId.trim(), source: sourceId } : structuredClone(current.on);
  if (fresh || changed("match")) {
    const got = matchOf(form.match ?? "");
    if (got.refusal) return got;
    if (Object.keys(got.match).length === 0) delete on.match;
    else on.match = got.match;
  }
  if (fresh || changed("fingerprint")) {
    const fp = wordsOf(form.fingerprint ?? "");
    if (fp.length === 0 || fp.length > 8 || new Set(fp).size !== fp.length || !fp.every(fieldName)) return refuse("fingerprint", "One finding is 1 to 8 of its fields, each once, separated by commas, such as service, error.type");
    on.fingerprint = fp;
  }
  if (fresh || changed("minCount")) {
    const v = (form.minCount ?? "").trim();
    if (v === "") delete on.minCount;
    else if (intOf(v, 1, 1000000) === null) return refuse("minCount", "After 1 to 1,000,000 events; empty is 1");
    else on.minCount = intOf(v, 1, 1000000);
  }
  for (const [key, words] of [["window", "Within a time such as 10m: a number, then s, m, h or d, at most a day"], ["cooldown", "Quiet for a time such as 6h: a number, then s, m, h or d"]]) {
    if (!fresh && !changed(key)) continue;
    const v = (form[key] ?? "").trim();
    if (durationMs(v) === null) return refuse(key, words);
    on[key] = v;
  }
  if (durationMs(on.window) > 86_400_000) return refuse("window", "Within a day at most: a finding's window is at most a day");
  if (durationMs(on.window) + durationMs(on.cooldown) > 7 * 86_400_000) return refuse("cooldown", "Its window and its quiet time together are at most 7 days, the days a finding is kept");
  if (fresh || changed("perDay")) {
    const n = intOf(form.perDay ?? "", 1, 10000);
    if (n === null) return refuse("perDay", "At most 1 to 10,000 findings a day");
    on.maxPerDay = n;
  }
  const mode = form.mode ?? drawn.mode;
  if (!RULE_MODES.includes(mode)) return refuse("mode", "It opens an issue or investigates");
  const wasMode = fresh ? null : current.run?.mode ?? "investigate";
  const run = !fresh && wasMode === mode ? structuredClone(current.run) : { kind: "local", mode };
  run.kind = "local";
  run.mode = mode;
  const issueKeys = ["forge", "repo", "closeAfter"];
  if (fresh || wasMode !== mode || issueKeys.some(changed)) {
    const repo = (form.repo ?? "").trim();
    if (repo === "") {
      if (mode === "issue") return refuse("repo", "An issue is opened in a repository: write it as owner/name, such as acme/shop");
      delete run.issue;
    } else {
      if (!REPO_RE.test(repo) || repo.split("/").some((p) => p === "." || p === "..")) return refuse("repo", "Write the repository as owner/name, such as acme/shop");
      const forge = (form.forge ?? "").trim();
      if (!WATCH_ISSUE_FORGES.includes(forge)) return refuse("forge", `An issue is kept on ${WATCH_ISSUE_FORGES.join(", ")}`);
      const close = (form.closeAfter ?? "").trim();
      if (close !== "" && durationMs(close) === null) return refuse("closeAfter", "Closes it after a quiet time such as 6h: a number, then s, m, h or d; empty keeps it open");
      run.issue = { kind: forge, repo, ...(close === "" ? {} : { closeAfter: close }) };
    }
  }
  if (mode === "investigate") {
    if (fresh || wasMode !== mode || changed("flow")) {
      // The loader asks an investigation's skill: refused here, under its box, rather than above the form in the loader's words.
      const v = (form.flow ?? "").trim();
      if (v === "") return refuse("flow", "An investigation runs a skill: name it, such as triage-incident");
      if (v.length > 128 || CONTROL_RE.test(v)) return refuse("flow", "A skill's name is at most 128 characters");
      run.flow = v;
    }
    if (fresh || wasMode !== mode || changed("task")) {
      // A finding has no issue to read, so this is the job's whole prompt, as a schedule's task is; the finding is handed to it as data.
      const v = form.task ?? "";
      if (v.trim() === "" || v.length > 16384) return refuse("task", "Say what the investigation does with a finding, in at most 16,384 characters: it is the job's whole prompt");
      run.task = v;
    }
    if (fresh || wasMode !== mode || changed("folder")) {
      const v = (form.folder ?? "").trim();
      if (!v.startsWith("/") || v.length > 4096 || CONTROL_RE.test(v)) return refuse("folder", "An investigation reads a folder on the machine: its whole path, starting with /");
      run.folder = v;
    }
    if (fresh || wasMode !== mode || changed("maxCostUsd")) {
      const v = amountOf(form.maxCostUsd ?? "");
      if (v === null) return refuse("maxCostUsd", "An investigation needs a dollar limit, an amount above $0 such as $0.40: an event starts it with nobody asking, so it never has No limit");
      run.maxCostUsd = v;
    }
  }
  const next = fresh ? { on, run } : { ...structuredClone(current), on, run };
  // An issue rule carries no agent and no decision: the loader refuses either beside mode issue.
  if (mode === "issue") delete next.decide;
  return { rule: !fresh && same(next, current) ? undefined : next };
}

/**
 * What the watch form changes, from the fields a person sent over the file the page drew: `{ sourceId, source, ruleId, rule }`,
 * where a part left undefined is left as the file has it, or `{ refusal, field }`. `doc` is the triggers file as the planner read
 * it; `sourceDrawn` and `ruleDrawn` say which parts the page drew (it carried their digests), which the planner has held to the file.
 */
export function watchFromForm(form, doc, { sourceDrawn = false, ruleDrawn = false } = {}) {
  const typed = boxTypeRefusal(form);
  if (typed) return typed;
  const sources = plain(doc?.watchSources) ? doc.watchSources : {};
  const triggers = Array.isArray(doc?.triggers) ? doc.triggers : [];
  const sourceId = (form.sourceId ?? "").trim();
  if (!WATCH_ID_RE.test(sourceId)) return refuse("sourceId", "A source's name is a letter or digit, then up to 63 of letters, digits, _ and -");
  const ruleId = (form.ruleId ?? "").trim();
  const currentRule = ruleId === "" ? undefined : triggers.find((t) => t?.on?.type === "watch" && t.on.id === ruleId);
  if (ruleDrawn && currentRule !== undefined && currentRule.on?.source !== sourceId) return refuse("sourceId", `The rule ${ruleId} stays on its source here: a rule on another source is a new rule`);
  const currentSource = Object.hasOwn(sources, sourceId) ? sources[sourceId] : undefined;
  const source = sourceFrom(form, currentSource, sourceDrawn);
  if (source.refusal) return source;
  // A rule is the form's to add only where its name is given; a page that changes a source alone sends none.
  const ruleTyped = RULE_FIELDS.filter((k) => !["mode", "forge"].includes(k)).some((k) => (form[k] ?? "").trim() !== "");
  if (ruleId === "") {
    if (ruleTyped) return refuse("ruleId", "A rule needs a name: a letter or digit, then up to 63 of letters, digits, _ and -");
    return { sourceId, source: source.source, ruleId: null, rule: undefined };
  }
  if (!WATCH_ID_RE.test(ruleId)) return refuse("ruleId", "A rule's name is a letter or digit, then up to 63 of letters, digits, _ and -");
  if (currentRule !== undefined && !ruleDrawn) return refuse("ruleId", `A rule named ${ruleId} exists already: change it on its own Edit tab, or give this one another name`);
  const rule = ruleFrom(form, currentRule, sourceId);
  if (rule.refusal) return rule;
  return { sourceId, source: source.source, ruleId, rule: rule.rule };
}

// ---- a learning automation: a dispatcher -----------------------------------------------------------------------------------

/** A dispatcher's answers in a line, as the card's: `investigate at 0.7, ignore at 0.9`. */
export function answersText(dispatcher) {
  const act = plain(dispatcher?.decide?.act) ? dispatcher.decide.act : {};
  const options = Object.keys(plain(dispatcher?.decide?.questions?.act?.criteria) ? dispatcher.decide.questions.act.criteria : {});
  return options.map((o) => (Number.isFinite(act[o]) ? `${o} at ${act[o]}` : `${o}, never acted on`)).join(", ");
}

/** The learning form's fields as a page draws them from a dispatcher's entry, or empty for a new one in shadow. */
export function dispatcherFormValues(id = null, d = null) {
  const decide = plain(d?.decide) ? d.decide : {};
  const criteria = plain(decide.questions?.act?.criteria) ? decide.questions.act.criteria : {};
  const options = Object.keys(criteria);
  const w = plain(d?.workflow) ? d.workflow : {};
  const step = plain(w.step) ? w.step : {};
  const L = plain(w.limits) ? w.limits : {};
  const answers = Object.fromEntries(Array.from({ length: ANSWER_ROWS }, (_, i) => {
    const o = options[i];
    return [[`opt${i + 1}`, str(o)], [`at${i + 1}`, o === undefined ? "" : str(decide.act?.[o])], [`means${i + 1}`, o === undefined ? "" : str(criteria[o])], [`would${i + 1}`, o === undefined ? "" : str(d?.would?.[o])]];
  }).flat());
  const reads = Array.isArray(d?.inputs) ? d.inputs.map((i) => i?.watchRule).filter((r) => typeof r === "string") : [];
  return {
    id: str(id),
    purpose: str(d?.purpose),
    dmode: d?.mode === "workflow" ? "workflow" : "shadow",
    reads,
    model: str(decide.model),
    decisionCap: amountShown(decide.maxCostUsd),
    ...answers,
    decisionsPerDay: str(d?.limits?.decisionsPerDay),
    paidPerDay: amountShown(d?.limits?.maxUsdPerDay),
    stepModel: str(step.model),
    wfReads: reads,
    wakes: Array.isArray(w.wake?.events) ? [...w.wake.events] : [],
    task: str(step.task),
    stepCap: amountShown(step.maxCostUsd),
    stepTurns: str(step.maxTurns),
    stepMinutes: str(step.maxMinutes),
    waitMin: str(w.wake?.minMinutes),
    waitMax: str(w.wake?.maxMinutes),
    handsOn: str(w.checkpoint?.maxBytes),
    maxSteps: str(L.maxSteps),
    maxHours: str(L.maxAgeHours),
    maxWakes: str(L.maxWakesPerHour),
    maxUsd: amountShown(L.maxUsdPerWorkflow),
    maxActive: str(L.maxActive),
    // Issue #1268: what a step may start, by its names, whether it may propose, and the fields its wakes are matched by.
    mayLook: startNames(w, "watchRule"),
    mayStart: startNames(w, "automation"),
    proposes: w.proposes === true ? "yes" : "no",
    sameFields: Array.isArray(w.wake?.sameFields) ? w.wake.sameFields.join(", ") : "",
  };
}

/** The names of one kind in a workflow's list of starts (issue #1268), in the file's order. */
const startNames = (w, key) => (Array.isArray(w?.starts) ? w.starts.map((s) => s?.[key]).filter((x) => typeof x === "string") : []);

/** One line of plain text within `max` bytes, as the dispatcher contract takes a purpose and a would. */
const lineOk = (v, max) => v.trim() !== "" && Buffer.byteLength(v) <= max && !/[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/u.test(v);
/** A list the form sent (checkboxes), or the page's own where it sent none. */
const listOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : null);

/**
 * A dispatcher's next entry from the form over `current` (the entry the page drew, or undefined for a new one): `{ id, dispatcher }`,
 * the dispatcher undefined where nothing changed, or `{ refusal, field }`. `doc` is the triggers file as the planner read it, for the
 * watch rules it may read.
 */
export function dispatcherFromForm(form, doc, { drawn: pageDrew = false } = {}) {
  const typed = boxTypeRefusal(form);
  if (typed) return typed;
  const block = plain(doc?.dispatchers) ? doc.dispatchers : {};
  const id = (form.id ?? "").trim();
  if (!DISPATCHER_ID_RE.test(id)) return refuse("id", "Its name is 1 to 48 lowercase letters, digits and dashes, starting with a letter, such as infra-dispatch");
  const current = Object.hasOwn(block, id) ? block[id] : undefined;
  if (current !== undefined && !pageDrew) return refuse("id", `A learning automation named ${id} exists already: change it from its own page, or give this one another name`);
  const drawn = dispatcherFormValues(id, pageDrew ? current : null);
  // A list is a set here: ticked in the page's order, it is the same list as the file's in its own.
  const sorted = (v) => (Array.isArray(v) ? [...v].sort() : v);
  const changed = (k) => form[k] !== undefined && !same(sorted(form[k]), sorted(drawn[k]));
  const fresh = current === undefined;
  const rules = new Set((Array.isArray(doc?.triggers) ? doc.triggers : []).filter((t) => t?.on?.type === "watch" && typeof t.on.id === "string").map((t) => t.on.id));
  const mode = form.dmode ?? drawn.dmode;
  if (!LEARN_MODES.includes(mode)) return refuse("dmode", "It decides in shadow, or follows something step by step");
  const moved = !fresh && (current.mode ?? "shadow") !== mode;
  const next = fresh ? {} : structuredClone(current);
  if (fresh || changed("purpose")) {
    const v = (form.purpose ?? "").trim();
    if (!lineOk(v, DISPATCHER_LIMITS.purposeBytes)) return refuse("purpose", `Say what it is for in one line of at most ${DISPATCHER_LIMITS.purposeBytes} bytes`);
    next.purpose = v;
  }
  next.mode = mode;
  const inputsFrom = (key) => {
    const list = listOf(form[key]) ?? drawn[key];
    if (list.length === 0 || list.length > DISPATCHER_LIMITS.inputs) return refuse(key, `It reads 1 to ${DISPATCHER_LIMITS.inputs} watch rules: tick each one`);
    const missing = list.find((r) => !rules.has(r));
    if (missing !== undefined) return refuse(key, `It reads watch rules of this file, and ${missing} is none: add that rule first`);
    return { inputs: list.map((r) => ({ watchRule: r })) };
  };
  if (mode === "shadow") {
    delete next.workflow;
    if (fresh || moved || changed("reads")) {
      const got = inputsFrom("reads");
      if (got.refusal) return got;
      next.inputs = got.inputs;
    }
    const decide = !fresh && !moved && plain(current.decide) ? structuredClone(current.decide) : {};
    if (fresh || moved || changed("model")) {
      const v = (form.model ?? "").trim();
      if (!MODEL_RE.test(v) || v.length > 256) return refuse("model", "It asks a decision model, written provider/model, such as openrouter/typesafe/jev-1.13");
      decide.model = v;
    }
    if (fresh || moved || changed("decisionCap")) {
      const v = amountOf(form.decisionCap ?? "");
      if (v === null) return refuse("decisionCap", "Each decision needs a dollar limit, an amount above $0 such as $0.001");
      decide.maxCostUsd = v;
    }
    const answerFields = ANSWER_FIELDS.filter((k) => form[k] !== undefined);
    let would = !fresh && !moved && plain(current.would) ? structuredClone(current.would) : {};
    if (fresh || moved || answerFields.some(changed)) {
      const criteria = {};
      const act = {};
      would = {};
      for (let n = 1; n <= ANSWER_ROWS; n += 1) {
        const [o, at, means, w] = answerKeys(n).map((k) => (form[k] ?? "").trim());
        if (o === "" && at === "" && means === "" && w === "") continue;
        if (!FIELD_RE.test(o) || ["samples", "message", "text", "otherwise", "constructor", "prototype", "__proto__"].includes(o)) return refuse(`opt${n}`, "An answer is a word: a letter, then letters, digits, _, . and -, such as investigate");
        if (Object.hasOwn(criteria, o)) return refuse(`opt${n}`, `${o} is an answer already`);
        if (means === "" || means.length > 2048) return refuse(`means${n}`, "Say when this is the answer, in at most 2,048 characters: the model reads it");
        criteria[o] = means;
        if (at !== "") {
          const t = Number(at);
          if (!/^(?:0|1)(?:\.\d{1,3})?$/.test(at) || !(t > 0.5 && t <= 1)) return refuse(`at${n}`, "An answer is acted on from a certainty above 0.5 and at most 1, such as 0.7; empty is never");
          act[o] = t;
        }
        if (w !== "") {
          if (!lineOk(w, DISPATCHER_LIMITS.wouldBytes)) return refuse(`would${n}`, `What it would do is one line of at most ${DISPATCHER_LIMITS.wouldBytes} bytes`);
          would[o] = w;
        }
      }
      if (Object.keys(criteria).length === 0) return refuse("opt1", "It needs its answers: each a word, when it is the answer, and from what certainty it is acted on");
      if (Object.keys(act).length === 0) return refuse("at1", "At least one answer is acted on: give it a certainty above 0.5, such as 0.7");
      const questions = plain(decide.questions) ? decide.questions : {};
      decide.questions = { ...questions, act: { ...(plain(questions.act) ? questions.act : {}), type: "choice", criteria } };
      decide.act = act;
    }
    next.decide = decide;
    if (Object.keys(would).length === 0) delete next.would;
    else next.would = would;
    const limits = !fresh && !moved && plain(current.limits) ? structuredClone(current.limits) : {};
    if (fresh || moved || changed("decisionsPerDay")) {
      const n = intOf(form.decisionsPerDay ?? "", 1, DISPATCHER_LIMITS.decisionsPerDay);
      if (n === null) return refuse("decisionsPerDay", `It decides 1 to ${DISPATCHER_LIMITS.decisionsPerDay.toLocaleString("en-US")} times a day`);
      limits.decisionsPerDay = n;
    }
    if (fresh || moved || changed("paidPerDay")) {
      const v = amountOf(form.paidPerDay ?? "");
      if (v === null || Number(v) * 1e6 > DISPATCHER_LIMITS.maxUsdPerDayMicros) return refuse("paidPerDay", `It is paid at most an amount a day above $0 and at most $${DISPATCHER_LIMITS.maxUsdPerDayMicros / 1e6}, such as $0.50`);
      limits.maxUsdPerDay = v;
    }
    if (Number(limits.maxUsdPerDay) < Number(decide.maxCostUsd)) return refuse("paidPerDay", `Paid a day is at least one decision's limit, $${decide.maxCostUsd}, or no decision could ever be held`);
    next.limits = limits;
  } else {
    for (const key of ["decide", "would", "limits"]) delete next[key];
    if (fresh || moved || changed("wfReads")) {
      const got = inputsFrom("wfReads");
      if (got.refusal) return got;
      next.inputs = got.inputs;
    }
    const W = WORKFLOW_LIMITS;
    const w = !fresh && !moved && plain(current.workflow) ? structuredClone(current.workflow) : {};
    const step = plain(w.step) ? w.step : {};
    const wake = plain(w.wake) ? w.wake : {};
    const checkpoint = plain(w.checkpoint) ? w.checkpoint : {};
    const limits = plain(w.limits) ? w.limits : {};
    const all = fresh || moved;
    const setInt = (key, target, field, min, max, words, optional = false) => {
      if (!all && !changed(key)) return null;
      const v = (form[key] ?? "").trim();
      if (v === "" && optional) { delete target[field]; return null; }
      const n = intOf(v, min, max);
      if (n === null) return refuse(key, words);
      target[field] = n;
      return null;
    };
    const setAmount = (key, target, field, words, max = Infinity) => {
      if (!all && !changed(key)) return null;
      const v = amountOf(form[key] ?? "");
      if (v === null || Number(v) > max) return refuse(key, words);
      target[field] = v;
      return null;
    };
    if (all || changed("stepModel")) {
      const v = (form.stepModel ?? "").trim();
      if (!MODEL_RE.test(v) || v.length > 256) return refuse("stepModel", "Each step runs one model, written provider/model, such as openrouter/deepseek/deepseek-v3.2");
      step.model = v;
    }
    if (all || changed("task")) {
      const v = form.task ?? "";
      if (v.trim() === "" || Buffer.byteLength(v) > W.taskBytes || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(v)) return refuse("task", `Say what each step does, in at most ${W.taskBytes.toLocaleString("en-US")} bytes`);
      step.task = v;
    }
    const refused = [
      setAmount("stepCap", step, "maxCostUsd", "A step needs a dollar limit, an amount above $0 such as $0.10"),
      setInt("stepTurns", step, "maxTurns", 1, W.stepTurnsMax, `A step takes 1 to ${W.stepTurnsMax} turns; empty is 20`, true),
      setInt("stepMinutes", step, "maxMinutes", 1, W.stepMinutesMax, `A step runs 1 to ${W.stepMinutesMax} minutes, a job's most; empty is 30`, true),
      setInt("waitMin", wake, "minMinutes", W.wakeMinMinutes, W.wakeMaxMinutes, `It waits ${W.wakeMinMinutes} to ${W.wakeMaxMinutes.toLocaleString("en-US")} minutes; empty is ${W.wakeMinMinutes}`, true),
      setInt("waitMax", wake, "maxMinutes", W.wakeMinMinutes, W.wakeMaxMinutes, `It waits ${W.wakeMinMinutes} to ${W.wakeMaxMinutes.toLocaleString("en-US")} minutes; empty is ${W.wakeMaxMinutes.toLocaleString("en-US")}`, true),
      setInt("handsOn", checkpoint, "maxBytes", 256, W.checkpointBytesMax, `A step hands on 256 to ${W.checkpointBytesMax.toLocaleString("en-US")} bytes; empty is 4,096`, true),
      setInt("maxSteps", limits, "maxSteps", 1, W.maxSteps, `One run takes 1 to ${W.maxSteps} steps; empty is 12`, true),
      setInt("maxHours", limits, "maxAgeHours", 1, W.maxAgeHours, `One run lasts 1 to ${W.maxAgeHours} hours; empty is 72`, true),
      setInt("maxWakes", limits, "maxWakesPerHour", 1, W.maxWakesPerHour, `It wakes 1 to ${W.maxWakesPerHour} times an hour; empty is 6`, true),
      setAmount("maxUsd", limits, "maxUsdPerWorkflow", `One run is paid at most an amount above $0 and at most $${W.maxUsdPerWorkflowMicros / 1e6}`, W.maxUsdPerWorkflowMicros / 1e6),
      setInt("maxActive", limits, "maxActive", 1, W.maxActive, `1 to ${W.maxActive} at once; empty is 4`, true),
    ].find((r) => r !== null);
    if (refused) return refused;
    if ((wake.minMinutes ?? W.wakeMinMinutes) > (wake.maxMinutes ?? W.wakeMaxMinutes)) return refuse("waitMax", "It waits at most as long as it waits at least, or longer");
    if (Number(limits.maxUsdPerWorkflow) < Number(step.maxCostUsd)) return refuse("maxUsd", `One run is paid at least one step's limit, $${step.maxCostUsd}, or no step could be held`);
    if (all || changed("wakes")) {
      const events = listOf(form.wakes) ?? drawn.wakes;
      const reads = next.inputs.map((i) => i.watchRule);
      const stray = events.find((e) => !reads.includes(e));
      if (stray !== undefined) return refuse("wakes", `It wakes only on a watch rule it reads, and it does not read ${stray}`);
      wake.events = events;
    }
    // Issue #1268: its list, each entry kept as the file has it (its daily limit too) while its name stays ticked.
    if (changed("mayLook") || changed("mayStart")) {
      const kept = Array.isArray(w.starts) ? w.starts : [];
      const list = [["watchRule", "mayLook"], ["automation", "mayStart"]].flatMap(([key, box]) => {
        const names = listOf(form[box]) ?? drawn[box];
        return [...kept.filter((s) => names.includes(s?.[key])), ...names.filter((x) => !kept.some((s) => s?.[key] === x)).map((x) => ({ [key]: x }))];
      });
      if (list.length > START_LIMITS.starts) return refuse("mayStart", `It may start at most ${START_LIMITS.starts} of them`);
      const read = list.find((s) => next.inputs.some((i) => i.watchRule === s.watchRule));
      if (read !== undefined) return refuse("mayLook", `It reads ${read.watchRule} already, so that investigation ran on the event before it: leave it out`);
      if (list.length === 0) delete w.starts;
      else w.starts = [...kept.filter((s) => list.includes(s)), ...list.filter((s) => !kept.includes(s))];
    }
    if (changed("proposes")) {
      if (!["yes", "no"].includes(form.proposes)) return refuse("proposes", "It may propose an automation, or it may not");
      if (form.proposes === "yes") w.proposes = true;
      else delete w.proposes;
    }
    if (changed("sameFields")) {
      const fields = (form.sameFields ?? "").split(",").map((x) => x.trim()).filter((x) => x !== "");
      if (fields.length === 0) delete wake.sameFields;
      else if (fields.length > START_LIMITS.sameFields || new Set(fields).size !== fields.length || !fields.every(fieldName)) return refuse("sameFields", `Name 1 to ${START_LIMITS.sameFields} fields of the event, each once, such as service; empty wakes it on any event it listens to`);
      else wake.sameFields = fields;
    }
    if (wake.sameFields !== undefined && (wake.events ?? []).length === 0) return refuse("sameFields", "It matches the events it wakes on: tick at least one watch rule it wakes on, or leave this empty");
    next.workflow = { ...w, step, wake, ...(Object.keys(checkpoint).length === 0 ? {} : { checkpoint }), limits };
    if (Object.keys(checkpoint).length === 0) delete next.workflow.checkpoint;
  }
  return { id, dispatcher: !fresh && same(next, current) ? undefined : next };
}

// ---- the Assistant's draft ---------------------------------------------------------------------------------------------------

/**
 * What the Assistant's proposal of a watch or a learning automation may fill (issue #1359, the owner's decision 2): the boxes of its
 * form, never the digests, which only a page that drew the file's values carries. Its card fills the form and writes nothing.
 */
export const FORM_DRAFT_KEYS = Object.freeze({
  watch: Object.freeze(WATCH_FORM_FIELDS.filter((k) => !["sourceDigest", "ruleDigest"].includes(k))),
  learning: Object.freeze(DISPATCHER_FORM_FIELDS.filter((k) => k !== "expectedDigest")),
});
/** The boxes that name a secret: a draft holds a variable's name there, never anything else. */
const SECRET_BOXES = Object.freeze(["secretEnv", "readKey"]);

/**
 * Why a draft of `kind` cannot fill its form, or null: a box the form does not have, a value no box takes, or a secret's box that
 * holds anything but a variable's name. The refusal names the box, never what was in it.
 */
export function formDraftRefusal(kind, form) {
  if (!Object.hasOwn(FORM_DRAFT_KEYS, kind)) return `a draft is of a watch or a learning automation, not ${JSON.stringify(String(kind)).slice(0, 40)}`;
  if (!plain(form)) return "form must hold the form's boxes by name";
  const takes = FORM_DRAFT_KEYS[kind];
  for (const [key, value] of Object.entries(form)) {
    if (!takes.includes(key)) return `the ${kind === "watch" ? "watch" : "learning"} form has no box ${JSON.stringify(key).slice(0, 70)}; it has ${takes.join(", ")}`;
    const text = (v, max) => typeof v === "string" && v.length <= max;
    if (!(text(value, 2000) || (Array.isArray(value) && value.length <= 32 && value.every((w) => text(w, 200))))) return `${key} must be the box's text, or a list of watch rules' names`;
    if (SECRET_BOXES.includes(key) && value !== "" && !ENV_RE.test(value)) return `${key} names an environment variable, such as WATCH_PROD_SECRET, never a secret itself; the value given was not shown or kept`;
  }
  return null;
}
