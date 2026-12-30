/**
 * The forms of issue #1293's section B (PR 7): each field a page used to send a person to the triggers file for, and the
 * budget split's Re-base, now a person's action in the console's one table (`actions.mjs`), previewed, confirmed with a
 * single-use ticket, audited under its own name and undone by the inverse write (`DES-BROWSER-MANAGED-DEPLOYMENT`).
 *
 *   trigger-run-set   one person-only key of a trigger's `run`, on its page (`file-forms.mjs`)
 *   trigger-put-back  Put it back under After a change (issue #1724), on an automation's page
 *   trigger-arm       Arm again for a spent one-shot, on its page and from Triggers; with `disarmed`, its Undo
 *   watch-rule-set    a watch rule added, changed or deleted, on Watch
 *   watch-source-set  a watch source added, changed or deleted, on Watch
 *   answer-rule-set   an answer rule added, changed or deleted, on the answer rules' page; never a tool (REQ-PARKED-ANSWERER)
 *   trigger-follow-up the follow-ups a trigger's pull requests get, on its page (issue #1309)
 *   envelope-rebase   `alloc:envelope:expected` set back to the envelope the fleet runs on, on Spend's budget split
 *   watch-set         a watch source and the rule on it, from New automation's watch form or a rule's Edit tab (issue #1359)
 *   health-set        one health target, its source and the rule that keeps its issue (issue #1316)
 *   dispatcher-set    a learning automation, a dispatcher, from New automation's learning form (issue #1359)
 *
 * Every one is a person's (`action-policy.mjs`, policy `person`): no tool, no agent token, no fleet chat card, and no
 * kept page asks for one (`PAGE_UNASKABLE`). The six file forms are planned by `ctx.a.fileForms`, which the console's
 * own `cli.mjs` alone builds, so a tool's context lacks it and `needs` refuses there too, behind the policy's refusal.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { councilsRunning } from "../council-live.mjs";
import { deploymentCapOf, eachRose, eachUnder, followUpsRunning } from "../follow-up-view.mjs";
import { FOLLOW_UP_COST_MOVED, followUpCostText, followUpShadowText, followUpsGoOnText } from "../follow-up-words.mjs";
import { FORGE_LABELS } from "../words.mjs";
import { diffHtmlOf } from "./confirm-view.mjs";
import { DISPATCHER_FORM_FIELDS, WATCH_FORM_FIELDS, WORKFLOWS_STOP_LINE } from "../watch-learn-forms.mjs";
import { HEALTH_FORM_FIELDS } from "../health-forms.mjs";
import { MAIN_ROUNDS_MAX } from "@edgehero/pi-dispatch/main-check";
import { MAIN_FORM_FIELDS } from "../main-check-form.mjs";

/** The actions, by name. */
export const FILE_FORM_ACTION_NAMES = Object.freeze(["trigger-run-set", "trigger-put-back", "trigger-arm", "watch-rule-set", "watch-source-set", "answer-rule-set", "trigger-follow-up", "envelope-rebase", "main-set", "watch-set", "dispatcher-set", "health-set"]);

/** Each action's fields, the body keys its form and its Undo send. */
const FIELDS = Object.freeze({
  "trigger-run-set": ["index", "pageDigest", "key", "value", "giveBack", "together", "keyOrder"],
  "trigger-put-back": ["index", "pageDigest", "values"],
  "trigger-arm": ["index", "pageDigest", "disarmed"],
  "watch-rule-set": ["id", "rule", "at", "expectedDigest"],
  "watch-source-set": ["id", "source", "expectedDigest"],
  "answer-rule-set": ["id", "rule", "at", "expectedDigest"],
  "trigger-follow-up": ["index", "pageDigest", "mode", "form", "checks", "conflict", "maxTries", "maxCostUsd", "maxItemUsd", "followUp", "keyOrder"],
  // Issue #1581: the setup of a test of main after a merge, or the entry its Undo puts back.
  "main-set": [...MAIN_FORM_FIELDS, "id", "entry", "at", "expectedDigest"],
  // Issue #1359: each form's boxes, or the values its Undo puts back (`source`, `rule`, `at`; `dispatcher`), never both.
  "watch-set": [...WATCH_FORM_FIELDS, "source", "rule", "at"],
  "dispatcher-set": [...DISPATCHER_FORM_FIELDS, "dispatcher"],
  "health-set": [...HEALTH_FORM_FIELDS, "source", "rule", "at"],
});

/** Issue #1359: the keys of a form's Undo, which hold the values themselves; a body with none of them is the form's boxes. */
const RAW_KEYS = Object.freeze({ "watch-set": ["source", "rule", "at"], "dispatcher-set": ["dispatcher"], "health-set": ["source", "rule", "at"] });
/**
 * The loader's refusals a box answers for, which the form cannot judge itself: whether pi's catalog admits a decision model is the
 * loader's to say, at the dry run, and the person reads it under Asks.
 */
const LOADER_FIELDS = Object.freeze([[/decide-refused/, "model"], [/workflow\.step\.model/, "stepModel"], [/source is not declared/, "sourceId"]]);

const who = (ctx) => ({ surface: "console", role: ctx.session?.role });
const pick = (name, body) => Object.fromEntries(FIELDS[name].map((key) => [key, body?.[key]]).filter(([, value]) => value !== undefined));

/** What each follow-up may cost under this deployment's limit as it is now: asked at the preview, and again at its Confirm. */
export const eachNow = (each, ctx) => eachUnder(each, deploymentCapOf({ rm: ctx.a.rm, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }));
/**
 * Whether the cost a preview named still holds (`eachRose`): its payload keeps the trigger's own limit (`own`) and the amount it
 * said (`each`). The file is held to the preview's bytes by the funnel; this deployment's limit is in another place.
 */
export const followUpCostHolds = (kept, ctx) => kept === undefined || !eachRose(kept.each, eachNow(kept.own, ctx));

/**
 * A preview whose change starts follow-ups nobody asks for one by one (`plan.follows`, the trigger's settings after it): paid, with
 * what each may cost, which its payload keeps for the Confirm. Any other is the free one it was.
 */
export function withFollowUpCost(out, ctx) {
  const { follows } = out.plan;
  if (follows === undefined) return { ...out, free: true };
  const each = eachNow(follows.each, ctx);
  return { ...out, free: false, costNote: followUpCostText({ each, maxTries: follows.maxTries, itemMicros: follows.itemMicros }), plan: { ...out.plan, each }, payload: { ...out.payload, cost: { own: follows.each, each } } };
}

/** The banner's sentence for the follow-ups that run now and that `match` is true of, off the fleet's own read (`followUpsRunning`). */
export async function goesOn(ctx, match) {
  const snapshot = await Promise.resolve().then(() => ctx.a.fleet?.snapshot?.()).catch(() => null);
  return followUpsGoOnText(followUpsRunning(snapshot ?? null, match));
}

/**
 * A key of a trigger's run, a person's. One that makes the trigger a kind that can have follow-ups (a session kept, one run an
 * event) starts paid runs nobody asks for one by one, since they are on: then it is paid, and says what each may cost.
 */
const runSetAction = {
  name: "trigger-run-set", kind: "trigger-run-set", paid: true, mayBeFree: true, bulk: false, needs: ["fileForms"],
  async preview(body, ctx) {
    const out = await ctx.a.fileForms.preview(this.name, pick(this.name, body), who(ctx));
    if (out.afterText === undefined) return out;
    const diff = diffHtmlOf(out.beforeText, out.afterText, { file: out.target });
    if (out.plan.follows === undefined && body.key === "council" && body.value === false) return councilOff(out, diff, ctx);
    return withFollowUpCost({ ...out, diff }, ctx);
  },
  apply(entry, ctx) {
    return followUpCostHolds(entry?.payload?.cost, ctx) ? ctx.a.fileForms.apply(this.name, entry, who(ctx)) : { invalid: FOLLOW_UP_COST_MOVED };
  },
};

const fileActions = Object.keys(FIELDS).filter((name) => !["trigger-follow-up", "trigger-run-set", "main-set", "watch-set", "dispatcher-set", "health-set"].includes(name)).map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["fileForms"],
  async preview(body, ctx) {
    const out = await ctx.a.fileForms.preview(name, pick(name, body), who(ctx));
    if (out.afterText === undefined) return out;
    // Issue #1359: a watch rule's or a source's Delete takes it away, so its preview is red, as the WorkWatchCalm card draws it;
    // the same action adding or changing one is not.
    return { ...out, diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }), ...(watchDelete(name, body) ? { danger: true } : {}), ...(out.plan.atOnce === true && { extra: { ...out.extra, atOnce: true } }) };
  },
  apply(entry, ctx) {
    return ctx.a.fileForms.apply(name, entry, who(ctx));
  },
}));

/** What one test may cost, on its preview and its Confirm, under this deployment's limit as it is now. */
export const testCostText = (each) => (each.unread ? "What one test may cost is not known: the deployment's limit could not be read" : each.micros === null ? "No dollar limit on a test: neither this automation nor the deployment has one" : `Up to $${formatMicros(each.micros)} a test`);
/** And what each round of the fix may cost, by the automation its label starts. */
const fixCostText = (each) => `${each.unread ? "What a round to fix main may cost is not known: the deployment's limit could not be read" : each.micros === null ? "No dollar limit on a round to fix main: neither its automation nor the deployment has one" : `Up to $${formatMicros(each.micros)} a round to fix main`}, ${MAIN_ROUNDS_MAX} rounds at most`;
/** The loader's refusals a box of the test of main answers for. */
const MAIN_LOADER_FIELDS = Object.freeze([[/on\.paths/, "paths"], [/run\.repository/, "repository"], [/run\.flow/, "flow"], [/run\.task/, "task"], [/run\.locks/, "locks"], [/run\.(?:model|provider)/, "model"], [/maxSubscriptionUsd/, "maxSubscriptionUsd"], [/maxCostUsd/, "maxCostUsd"], [/maxTurns/, "maxTurns"], [/run\.main\.fix/, "fix"], [/\bname\b/, "name"]]);
/**
 * Issue #1581: the setup of a test of main after a merge. Paid where it starts runs nobody asks for one by one that did not start before: a test for each
 * group of merges, or the task that fixes main. Its preview says what one test may cost, which the Confirm holds it to.
 */
const mainSetAction = {
  name: "main-set", kind: "main-set", paid: true, mayBeFree: true, bulk: false, needs: ["fileForms"],
  async preview(body, ctx) {
    const sent = pick(this.name, body);
    const out = await ctx.a.fileForms.preview(this.name, sent, who(ctx));
    if (out.refusal && out.field === undefined && sent.entry === undefined) {
      const field = MAIN_LOADER_FIELDS.find(([re]) => re.test(out.refusal))?.[1];
      if (field !== undefined) return { ...out, field };
    }
    if (out.afterText === undefined) return out;
    const got = { ...out, diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }), ...(sent.entry === null ? { danger: true } : {}) };
    const { tests } = out.plan;
    if (tests === undefined) return { ...got, free: true };
    const each = tests.cap === undefined ? null : eachNow(tests.cap, ctx);
    const round = tests.fixes ? eachNow(tests.fixCap, ctx) : null;
    return { ...got, free: false, costNote: [each === null ? null : testCostText(each), round === null ? null : fixCostText(round)].filter(Boolean).join(". "), plan: { ...out.plan, each }, payload: { ...out.payload, ...(each === null ? {} : { cost: { own: tests.cap, each } }), ...(round === null ? {} : { fixCost: { own: tests.fixCap, each: round } }) } };
  },
  apply(entry, ctx) {
    return followUpCostHolds(entry?.payload?.cost, ctx) && followUpCostHolds(entry?.payload?.fixCost, ctx) ? ctx.a.fileForms.apply(this.name, entry, who(ctx)) : { invalid: "what a test or a round to fix main may cost is higher now than the preview said; preview it again. Nothing was changed" };
  },
};

/**
 * Issue #1359: the watch and learning forms of WorkAutomationEdit (`p-wae-watch`, `p-wae-learn`). A form sends its boxes, which the
 * planner lays over what the page drew (`watch-learn-forms.mjs`); an Undo sends the values themselves. A refusal of the loader that a
 * box answers for is said under that box.
 */
const formActions = ["watch-set", "dispatcher-set", "health-set"].map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["fileForms"],
  async preview(body, ctx) {
    const sent = pick(name, body);
    const raw = RAW_KEYS[name].some((key) => sent[key] !== undefined);
    const out = await ctx.a.fileForms.preview(name, sent, who(ctx));
    if (out.refusal && out.field === undefined && !raw) {
      const field = LOADER_FIELDS.find(([re]) => re.test(out.refusal))?.[1];
      if (field !== undefined) return { ...out, field };
    }
    if (out.afterText === undefined) return out;
    const deletes = sent.remove === "yes" || raw && (sent.source === null || sent.rule === null || sent.dispatcher === null);
    const summary = out.plan?.stopsWorkflows ? await workflowsStopping(out.summary, typeof sent.id === "string" ? sent.id.trim() : "", ctx) : out.summary;
    return { ...out, summary, diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }), ...(deletes ? { danger: true } : {}) };
  },
  apply(entry, ctx) {
    return ctx.a.fileForms.apply(name, entry, who(ctx));
  },
}));

/**
 * Issue #1359 row 6: the line that says a change stops a dispatcher's open workflows, with how many are open now, from the
 * dispatchers' own read; where it does not answer, the line as the planner said it, which names no number.
 */
async function workflowsStopping(summary, id, ctx) {
  let open = null;
  try {
    const one = typeof ctx.a.dispatchers?.one === "function" ? await ctx.a.dispatchers.one(id, "operator") : null;
    open = Number.isSafeInteger(one?.row?.open) && !one.workflowsUnavailable ? one.row.open : null;
  } catch {
    open = null;
  }
  if (open === null) return summary;
  const said = open === 0 ? "None of its workflows is open now; one that opens before this is confirmed stops for a person at its next step" : WORKFLOWS_STOP_LINE.replace("Its open workflows stop", `Its ${open === 1 ? "1 open workflow stops" : `${open} open workflows stop`}`);
  return summary.map((line) => (line === WORKFLOWS_STOP_LINE ? said : line));
}

/** Whether a watch form's body deletes its rule or its source: the one value it sends for that is null. */
const watchDelete = (name, body) => (name === "watch-rule-set" && body?.rule === null) || (name === "watch-source-set" && body?.source === null);

/**
 * The preview of an automation that leaves its project's council out (issue #1242). It only sends a person more, so its switch applies at
 * once. A council that waits or votes then ends where its request is this automation's, which no record says before its votes are in: so
 * the banner says it of any that did.
 */
async function councilOff(out, diff, ctx) {
  const running = await councilsRunningOf(ctx);
  const ends = running === 0 ? [] : [`${running === null ? "A council that waits or votes now ends" : running === 1 ? "One council waits or votes now. It ends" : `${running} councils wait or vote now. Each ends`} where its request is this automation's, and that request comes to you`];
  return { ...out, free: true, diff, summary: [...out.summary, ...ends], plan: { ...out.plan, councilEnds: ends }, extra: { ...out.extra, atOnce: true } };
}

/** How many councils wait or vote now over every project the file names; null where the file or a project's councils could not be read. */
async function councilsRunningOf(ctx) {
  try {
    const got = ctx.a.rm.readProjects({ projectsPath: ctx.a.paths.projectsFile, fs: ctx.fs });
    if (got.unset || got.missing) return 0;
    return Array.isArray(got.projects) ? await councilsRunning(ctx.a.fleet, got.projects) : null;
  } catch {
    return null;
  }
}

/** The projects whose Settings turned follow-ups off, or null where the projects file could not be read or does not load. */
function optedOutOf(ctx) {
  try {
    const got = ctx.a.rm.readProjects({ projectsPath: ctx.a.paths.projectsFile, fs: ctx.fs });
    if (got?.invalid !== undefined || got?.unreadable !== undefined) return null;
    return (Array.isArray(got?.projects) ? got.projects : []).filter((p) => p.followUps === false).map((p) => p.id);
  } catch {
    return null;
  }
}

/** What the trigger's follow-ups would have been, from the fleet's own read of its runs; unread where any part did not answer. */
async function shadowTotalsOf(ctx, index) {
  try {
    const snapshot = await ctx.a.fleet.snapshot();
    const detail = ctx.a.rm.triggerDetailOf(snapshot, index);
    return detail === null ? { unread: true } : await ctx.a.fleet.followUpTotals(detail, { whole: snapshot.recordsWhole === true });
  } catch {
    return { unread: true };
  }
}

/**
 * The follow-ups of a trigger (issue #1309). Audited as `trigger-edit`, as What its jobs get is: the same entry, by a person's
 * hand. Turning them on or raising a limit is the one paid act of these forms: its preview says what each may cost, what a
 * pull request and a task can come to, and what shadow would have sent. A change that only stops paid runs is free, and the
 * page's two buttons for it confirm it themselves (`atOnce`); the form's own preview is shown whatever it changes.
 */
const followUpAction = {
  name: "trigger-follow-up", kind: "trigger-edit", paid: true, mayBeFree: true, bulk: false, needs: ["fileForms"],
  async preview(body, ctx) {
    const out = await ctx.a.fileForms.preview(this.name, pick(this.name, body), who(ctx));
    const change = out.plan?.followUp;
    if (change === undefined) return out;
    const { after, before, raises } = change;
    const more = [];
    if (raises) {
      if (before.said.mode === "shadow") more.push(followUpShadowText(await shadowTotalsOf(ctx, out.payload.body.index)));
      more.push("For pull requests looked at from now on, one look every 5 to 30 minutes");
    } else if (after?.why === "forge-not-measured" && after.said.mode === "on") more.push(`On ${FORGE_LABELS[change.forge] ?? change.forge} they are recorded and not sent until its checks are measured, so this starts nothing`);
    const optedOut = after?.said?.mode === "on" ? optedOutOf(ctx) : [];
    if (optedOut === null) more.push("Which projects opted out is not known: the projects file could not be read, or does not load");
    else if (optedOut.length > 0) more.push(`Not for ${optedOut.slice(0, 6).join(", ")}${optedOut.length > 6 ? ` and ${optedOut.length - 6} more` : ""}: ${optedOut.length === 1 ? "it" : "they"} opted out in ${optedOut.length === 1 ? "its" : "their"} Settings`);
    const each = after?.each ? eachNow(after.each, ctx) : null;
    const [title, ...lines] = out.summary;
    const at = lines.findIndex((line) => line.startsWith("It applies from"));
    return {
      ...out,
      free: !raises,
      extra: { atOnce: change.atOnce },
      costNote: raises ? followUpCostText({ each, maxTries: after.maxTries, itemMicros: after.itemMicros }) : null,
      plan: { ...out.plan, each },
      payload: { ...out.payload, ...(raises && { cost: { own: after.each, each } }), ...(change.stops && { stops: true }) },
      summary: [title, ...lines.slice(0, at), ...more, ...lines.slice(at)],
      diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }),
    };
  },
  async apply(entry, ctx) {
    if (!followUpCostHolds(entry?.payload?.cost, ctx)) return { invalid: FOLLOW_UP_COST_MOVED };
    const res = await ctx.a.fileForms.apply(this.name, entry, who(ctx));
    // A press that applied at once showed no preview, so what it leaves running is said once it is made.
    if (res?.invalid !== undefined || entry.payload.stops !== true) return res;
    return { ...res, says: await goesOn(ctx, (row) => row.followUp.triggerIndex === entry.payload.body?.index) };
  },
};

const DIGEST_RE = /^[0-9a-f]{64}$/;
const d8 = (digest) => (typeof digest === "string" && digest.length >= 8 ? digest.slice(0, 8) : "?");
/** How long the Re-base preview's read of the key may take, the envelope form's own bound. */
const EXPECTED_READ_MS = 2_500;
/** The key's name as every page says it. */
const KEY = "alloc:envelope:expected";

/**
 * Re-base: `alloc:envelope:expected` back to this host's envelope, where the applied split was made for it and the key
 * names another (`expectedOther`, issue #987: a write that did not finish, or one made on another host). Without `to`,
 * that is the whole of it. With `to`, the key is set to that digest, the Undo of a Re-base, and the preview says what a
 * file with it would do. The confirm is a compare-and-set from the digest the preview read (`rebaseExpected`).
 */
const rebaseAction = {
  name: "envelope-rebase", kind: "envelope-rebase", paid: false, bulk: false, needs: ["rm"],
  async preview(body, ctx) {
    if (ctx.session?.role !== "operator") return { refusal: "only a person signed in as an operator re-bases the split's key, at the console; nothing was changed", status: 403 };
    const to = body?.to;
    if (to !== undefined && (typeof to !== "string" || !DIGEST_RE.test(to))) return { refusal: "to must be an envelope's digest, 64 hex digits" };
    const { rm, paths, env } = ctx.a;
    const maxCostMicros = rm.envelopeJobCap({ settingsFile: paths.settingsFile, env, fs: ctx.fs });
    const read = rm.readEnvelope({ envelopeFile: paths.envelopeFile, projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, maxCostMicros, fs: ctx.fs });
    if (!read?.envelope) return { refusal: "this host has no allocation envelope that loads, so there is no envelope to re-base onto; nothing was changed", status: 409 };
    let alloc;
    try {
      alloc = await rm.readAllocations({ url: paths.valkeyUrl, limit: 1, timeoutMs: EXPECTED_READ_MS, failFast: true });
    } catch {
      alloc = { unreachable: true };
    }
    if (!alloc || alloc.unreachable !== undefined) return { refusal: "the deployment's Valkey did not answer the read of the split's key, so this could not be previewed; nothing was changed; try again", status: 503, state: "valkey" };
    const expected = typeof alloc.expected === "string" && alloc.expected !== "" ? alloc.expected : null;
    const target = to ?? read.digest;
    if (expected === null) return { unchanged: `${KEY} is empty: the next host to look sets it to the applied split's envelope; nothing was changed` };
    if (expected === target) return { unchanged: `${KEY} already names envelope ${d8(target)}; nothing was changed` };
    const split = alloc.state?.envelopeDigest ?? null;
    if (to === undefined && split !== read.digest) return { refusal: `the applied split was made for envelope ${d8(split)}, not this host's (${d8(read.digest)}), so this host's file is the odd one out and the key is not what to change: change the envelope with its form, or give this host the fleet's envelope; nothing was changed`, status: 409 };
    const own = target === read.digest;
    return {
      target: KEY,
      payload: { from: expected, to: target },
      plan: { from: expected, to: target, own },
      summary: [
        own ? `Re-base: set ${KEY} back to ${d8(target)}, this host's envelope` : `Set ${KEY} to ${d8(target)}`,
        `It names ${d8(expected)} now${own ? ", an envelope no host runs: a write that did not finish, or one made on another host" : ""}.`,
        ...(own
          ? [`The fleet keeps running on the applied split, which was made for ${d8(read.digest)}; from now on a file with ${d8(expected)} on any host is refused as a change made outside the console, where it would re-base the fleet with no confirm.`]
          : [`This widens what a file may do: a file with ${d8(target)}, on any host, re-bases the fleet's split with no confirm.`]),
        "If an envelope write is under way on another host, it is refused as a change made outside the console: finish it with the envelope form there.",
        "Only a person makes this change: no tool and no agent can",
        "Audited as envelope-rebase",
      ],
    };
  },
  async apply(entry, ctx) {
    const { from, to } = entry.payload ?? {};
    if (typeof from !== "string" || typeof to !== "string") return { invalid: "this confirmation holds no change of the split's key; preview it again" };
    return ctx.a.rm.rebaseExpected({ url: ctx.a.paths.valkeyUrl, from, to });
  },
};

export const FILE_FORM_ACTIONS = [runSetAction, ...fileActions, followUpAction, rebaseAction, mainSetAction, ...formActions];

/** What each may cost, on a Confirm: `for up to $2.00 each`. */
export const eachCostLabel = (each) => (each === null || each.unread ? "at a cost not known" : each.micros === null ? "with no dollar limit" : `for up to $${formatMicros(each.micros)} each`);

/** The bar's and the banner's words for each, and its Undo: the inverse write the planner built, or none with its reason. */
const fileRule = (name) => ({
  fields: FIELDS[name], danger: false,
  undo: (out) => out.plan.undo,
  inverse: (out) => out.plan.inverse,
  confirmLabel: (out) => `Confirm: ${out.plan.title.charAt(0).toLowerCase()}${out.plan.title.slice(1)}`,
  done: (out) => out.plan.done,
});

export const FILE_FORM_WRITE_RULES = {
  ...Object.fromEntries(Object.keys(FIELDS).map((name) => [name, fileRule(name)])),
  "trigger-run-set": {
    ...fileRule("trigger-run-set"),
    confirmLabel: (out) => (out.plan.follows === undefined ? fileRule("trigger-run-set").confirmLabel(out) : `Change it, follow-ups on ${eachCostLabel(out.plan.each)}`),
    // The council's switch applies without its preview, so what it ended is the banner's to say (issue #1242).
    bannerLines: (out) => out.plan.councilEnds ?? [],
  },
  "main-set": {
    ...fileRule("main-set"),
    confirmLabel: (out) => `${out.plan.title}${out.plan.each === null || out.plan.each === undefined ? "" : `, ${out.plan.each.unread ? "at a cost not known" : out.plan.each.micros === null ? "with no dollar limit" : `up to $${formatMicros(out.plan.each.micros)} a test`}`}`,
  },
  // Issue #1359: Delete's button names what it deletes, "Delete shop-5xx", as the WorkWatchCalm card's preview does.
  ...Object.fromEntries(["watch-rule-set", "watch-source-set"].map((name) => [name, { ...fileRule(name), confirmLabel: (out) => (/^Delete watch (?:rule|source) /.test(out.plan.title) ? out.plan.title.replace(/^Delete watch (?:rule|source) /, "Delete ") : fileRule(name).confirmLabel(out)) }])),
  "trigger-follow-up": {
    ...fileRule("trigger-follow-up"),
    // The card's words: what it may cost is on the button where it turns them on or raises a limit.
    confirmLabel: (out) => {
      const { raises, before, after } = out.plan.followUp;
      const moved = before.said.mode !== after?.said?.mode;
      return raises ? `${moved ? "Turn on" : "Change"} ${eachCostLabel(out.plan.each)}` : moved ? out.plan.title.split(" for ")[0] : "Change them";
    },
  },
  "envelope-rebase": {
    fields: ["to"], danger: false,
    undo: (out) => `Set ${KEY} back to ${d8(out.plan.from)}`,
    inverse: (out) => ({ action: "envelope-rebase", body: { to: out.plan.from } }),
    confirmLabel: (out) => (out.plan.own ? "Re-base" : `Set the key to ${d8(out.plan.to)}`),
    done: (out) => `${KEY} names ${d8(out.plan.to)}`,
  },
};
