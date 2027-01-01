/**
 * A hypothetical event through the receiver's real pure filters. No token, identity lookup, queue or model
 * exists in this module. The filter may construct private job data; only its rule index and entrypoint leave here.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import * as nodeFs from "node:fs";
import { FORGE_KINDS, PR_ACTIONS, REVIEW_STATES, REVIEW_AUTHOR_LOGIN_RE, entriesAsWritten, isOff, sourceForgeOf, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { localEventVerdicts } from "../../receiver/src/local-event-listeners.mjs";
import { groupTriggers } from "../../receiver/src/trigger-groups.mjs";
import { filter } from "../../receiver/src/filter.mjs";
import { filterGitLab } from "../../receiver/src/filter-gitlab.mjs";
import { filterForgejo } from "../../receiver/src/filter-forgejo.mjs";
import { filterAzure } from "../../receiver/src/filter-azure.mjs";

export const CHECK_LIMITS = Object.freeze({ fileBytes: 1024 * 1024, rules: 256, bodyBytes: 32 * 1024, comment: 4096, repository: 200, labels: 32, label: 128 });
export const CHECK_ACTORS = Object.freeze(["write", "read", "self"]);
export const CHECK_PR_AUTHORS = Object.freeze(["write", "read"]);
export const CHECK_REVIEW_BODIES = Object.freeze(["present", "empty"]);
export const CHECK_REVIEW_STATES = Object.freeze([...REVIEW_STATES]);
export const CHECK_PR_ACTIONS = Object.freeze(Object.fromEntries(Object.entries(PR_ACTIONS).map(([k, v]) => [k, Object.freeze([...v])])));
const events = ["issue-labeled", "issue-opened", "issue-comment", "pull-request", "pull-request-comment", "issue-closed"];
export const CHECK_EVENTS = Object.freeze(Object.fromEntries(FORGE_KINDS.map((f) => [f, Object.freeze(events.filter((e) => f !== "azure" || e !== "issue-closed"))])));
export const CHECK_FIELDS = Object.freeze(["forge", "event", "repository", "actor", "action", "number", "labels", "previousLabels", "comment", "prAuthor", "reviewState", "reviewBody", "reviewAuthor", "closeActor"]);
export const CHECK_NOTICE = "Hypothetical matching only: the described identity and permissions are assumptions. No delivery was authenticated, sent or queued, and nothing was spent.";
const refusal = (code, sentence) => ({ refusal: { code, sentence } });

/** Closed and bounded before the file is opened; refusals never quote a caller's bytes. */
export function parseTriggerCheckInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return refusal("input-invalid", "Describe an event as a JSON object.");
  if (Object.keys(input).some((k) => !CHECK_FIELDS.includes(k))) return refusal("input-invalid", "The event check contains a field it does not take.");
  let bytes;
  try { bytes = Buffer.byteLength(JSON.stringify(input)); } catch { return refusal("input-invalid", "The event description could not be read."); }
  if (bytes > CHECK_LIMITS.bodyBytes) return refusal("input-too-large", "The event description must fit within 32 KiB.");
  if (!Object.hasOwn(CHECK_EVENTS, input.forge)) return refusal("input-invalid", "forge must name a supported forge.");
  if (!CHECK_EVENTS[input.forge].includes(input.event)) return refusal("input-invalid", "event must name an event this forge can deliver.");
  if (!CHECK_ACTORS.includes(input.actor)) return refusal("input-invalid", "actor must explicitly say write, read or self; it is a hypothetical identity.");
  const repo = input.repository;
  const parts = typeof repo === "string" ? repo.split("/") : [];
  if (typeof repo !== "string" || repo.length > CHECK_LIMITS.repository || parts.length < 2 || (input.forge !== "gitlab" && parts.length !== 2) || parts.some((p) => !p || p.trim() !== p || p === "." || p === ".." || /[\x00-\x1f\x7f:#]/.test(p))) return refusal("input-invalid", "repository must be a forge repository path of at most 200 characters.");
  if (input.number !== undefined && (!Number.isSafeInteger(input.number) || input.number < 1 || input.number > 2_147_483_647)) return refusal("input-invalid", "number must be a positive whole item number.");
  const commentEvent = input.event.endsWith("comment");
  if (commentEvent && (typeof input.comment !== "string" || input.comment.length > CHECK_LIMITS.comment)) return refusal("input-invalid", "comment must be text of at most 4096 characters.");
  if (!commentEvent && input.comment !== undefined) return refusal("input-invalid", "comment is only used by a comment event.");
  for (const key of ["labels", "previousLabels"]) {
    const value = input[key];
    if (value !== undefined && (!Array.isArray(value) || value.length > CHECK_LIMITS.labels || value.some((v) => typeof v !== "string" || !v || v.length > CHECK_LIMITS.label || /[\x00-\x1f\x7f]/.test(v)))) return refusal("input-invalid", "labels and previousLabels take at most 32 names, each at most 128 characters.");
  }
  if (input.forge === "azure" && input.event.startsWith("pull-request") && input.labels !== undefined) return refusal("input-invalid", "Azure pull request events carry no labels or tags.");
  const hasPrevious = input.forge === "gitlab" ? ["issue-labeled", "issue-closed", "pull-request"].includes(input.event) : input.event === "issue-labeled" && ["github", "azure"].includes(input.forge) || input.forge === "github" && input.event === "pull-request" && input.action === "labeled";
  if (input.previousLabels !== undefined && !hasPrevious) return refusal("input-invalid", "previousLabels is only used by this forge's label-change events.");
  if (input.event === "pull-request") {
    if (!CHECK_PR_ACTIONS[input.forge].includes(input.action)) return refusal("input-invalid", "action must use this forge's pull-request vocabulary.");
  } else if (input.action !== undefined) return refusal("input-invalid", "action is only used by a pull-request event.");
  const authorRequired = input.forge === "github" && input.event === "pull-request" && ["opened", "synchronize", "reopened", "review_submitted"].includes(input.action);
  if (authorRequired && !CHECK_PR_AUTHORS.includes(input.prAuthor)) return refusal("input-invalid", "prAuthor must explicitly describe the pull request author's authority.");
  if (!authorRequired && input.prAuthor !== undefined) return refusal("input-invalid", "prAuthor is only used by a GitHub author-gated or review event.");
  const review = input.forge === "github" && input.event === "pull-request" && input.action === "review_submitted";
  if (review && !CHECK_REVIEW_STATES.includes(input.reviewState)) return refusal("input-invalid", "reviewState must name a submitted GitHub review verdict.");
  if (input.reviewBody !== undefined && (!review || !CHECK_REVIEW_BODIES.includes(input.reviewBody))) return refusal("input-invalid", "reviewBody must say present or empty on a submitted GitHub review.");
  if (input.reviewAuthor !== undefined && (!review || typeof input.reviewAuthor !== "string" || !REVIEW_AUTHOR_LOGIN_RE.test(input.reviewAuthor))) return refusal("input-invalid", "reviewAuthor must be an exact lowercase GitHub login on a submitted review.");
  if (!review && input.reviewState !== undefined) return refusal("input-invalid", "reviewState is only used by a submitted GitHub review.");
  const close = input.forge === "github" && (input.event === "issue-closed" || input.event === "pull-request" && input.action === "closed");
  if (input.closeActor !== undefined && (!close || typeof input.closeActor !== "string" || !REVIEW_AUTHOR_LOGIN_RE.test(input.closeActor))) return refusal("input-invalid", "closeActor must be an exact lowercase GitHub login on a closed issue or pull request.");
  return { input: { ...input, number: input.number ?? 1, labels: input.labels ?? [], ...(hasPrevious ? { previousLabels: input.previousLabels ?? [] } : {}) } };
}

/** Open/read a single bounded file, including if it grows after fstat. Errors contain no parser text or path. */
function readDocument(triggersPath, fs) {
  let fd;
  try {
    // Nonblocking open lets fstat reject a FIFO/device rather than waiting for its writer first.
    fd = fs.openSync(triggersPath, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > CHECK_LIMITS.fileBytes) return refusal("triggers-too-large", "The event checker needs a regular triggers file of at most 1 MiB.");
    const buffer = Buffer.alloc(CHECK_LIMITS.fileBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const n = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (n === 0) break;
      length += n;
    }
    if (length > CHECK_LIMITS.fileBytes) return refusal("triggers-too-large", "The event checker needs a triggers file of at most 1 MiB.");
    const source = buffer.subarray(0, length).toString("utf8");
    const raw = JSON.parse(source);
    if (!Array.isArray(raw?.triggers) || raw.triggers.length > CHECK_LIMITS.rules) return refusal("trigger-limit", "The event checker supports at most 256 rules and requires the whole triggers list.");
    const document = parseTriggersDocument(source, "triggers file");
    return { raw: raw.triggers, groups: groupTriggers(document.triggers), switchedOn: document.triggers.some(isOff) ? groupTriggers(entriesAsWritten(document.triggers)) : null };
  } catch { return refusal("triggers-unavailable", "The triggers file cannot be checked. Run pi-dispatch doctor and fix its named check."); }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch {} } }
}

/** The descriptions use fixed synthetic identities. 'write' is supplied by the person, never verified here. */
function triggerCheckFilterResult(input, groups) {
  const id = input.actor === "self" ? 1 : 2;
  const authorized = input.actor === "write";
  const labels = input.labels.map((name) => ({ name }));
  const previous = (input.previousLabels ?? []).map((name) => ({ name }));
  const target = { number: input.number, iid: input.number, labels };
  const finish = (result, event, subset, selfId = 1) => ({ ...result, localEvents: localEventVerdicts({ kind: input.forge, event, subset, triggers: groups, selfId, authorized, deliveryId: "hypothetical" }) });
  if (input.forge === "github" || input.forge === "forgejo") {
    const isPr = input.event.startsWith("pull-request");
    const isComment = input.event.endsWith("comment");
    const review = input.action === "review_submitted";
    const event = isComment ? "issue_comment" : review ? "pull_request_review" : isPr ? "pull_request" : "issues";
    const action = isComment ? "created" : review ? "submitted" : isPr ? input.action : input.event === "issue-opened" ? "opened" : input.event === "issue-closed" ? "closed" : input.forge === "forgejo" ? "label_updated" : "labeled";
    const subset = { action, sender: { id, ...(input.closeActor !== undefined ? { login: input.closeActor } : {}) }, repository: { full_name: input.repository }, issue: { ...target, ...(isPr && isComment ? { pull_request: true } : {}) }, isPull: isPr,
      comment: { body: input.comment, author_association: authorized ? "COLLABORATOR" : "NONE" },
      pull_request: isPr && !isComment ? { ...target, author_association: input.prAuthor === "write" ? "COLLABORATOR" : "NONE", head: {}, base: {} } : undefined,
      review: review ? { authorLogin: input.reviewAuthor, state: input.reviewState, body: input.reviewBody === "empty" ? "" : "described review", author_association: authorized ? "COLLABORATOR" : "NONE" } : undefined };
    // Issue #1852: GitHub sends an event per label and names it. The one this description added is named, and where it added
    // several none is, so the first rule that fits any of them answers. Where it added none, no label of a rule came.
    const added = input.labels.filter((name) => !(input.previousLabels ?? []).includes(name));
    if (input.forge === "github" && action === "labeled" && added.length < 2) subset.label = { name: added[0] ?? "" };
    return finish(input.forge === "github" ? filter(event, subset, { triggers: groups }, 1, "hypothetical", authorized) : filterForgejo(event, subset, groups.forgejo, groups.knownFlows, 1, authorized, "hypothetical"), event, subset);
  }
  if (input.forge === "gitlab") {
    const comment = input.event.endsWith("comment");
    const objectKind = comment ? "note" : input.event === "pull-request" ? "merge_request" : "issue";
    const action = comment ? "create" : input.event === "pull-request" ? input.action : input.event === "issue-opened" ? "open" : input.event === "issue-closed" ? "close" : "update";
    const subset = { objectKind, action, user: { id }, project: { id: 1, path: input.repository }, target, note: input.comment, noteableType: input.event === "pull-request-comment" ? "MergeRequest" : "Issue", ...(input.previousLabels !== undefined ? { labelChanges: { previous, current: labels } } : {}) };
    return finish(filterGitLab(subset, groups.gitlab, groups.knownFlows, 1, authorized, "hypothetical"), objectKind, subset);
  }
  const [project, repository] = input.repository.split("/");
  const pr = input.event.startsWith("pull-request");
  const eventType = input.event === "pull-request-comment" ? "ms.vss-code.git-pullrequest-comment-event" : input.event === "pull-request" ? `git.pullrequest.${input.action}` : input.event === "issue-comment" ? "workitem.commented" : input.event === "issue-opened" ? "workitem.created" : "workitem.updated";
  const subset = { eventType, actor: { id: id === 1 ? "checker-self" : "checker-person" }, project: { name: project }, ...(pr ? { repository: { name: repository } } : {}), target, comment: input.comment, tags: labels, ...(input.previousLabels !== undefined ? { tagChanges: { previous, current: labels } } : {}) };
  return finish(filterAzure(subset, groups.azure, groups.knownFlows, { id: "checker-self" }, authorized, "hypothetical"), eventType, subset, { id: "checker-self" });
}

export const CHECK_REASON_SENTENCES = Object.freeze({
  "self": "The described actor is the service itself; the bot-loop guard refuses it.",
  "author-not-allowed": "The described actor does not have the authority this forge requires.",
  "pr-author-not-allowed": "The described pull request author is not an owner, member or collaborator.",
  "review-author-not-allowed": "The described reviewer is not an owner, member or collaborator.",
  "closer-not-allowed": "The described closer does not have write access.",
  "no-allowlisted-label": "The receiver's label route does not select this rule for the described labels.",
  "no-label-change": "This event added no label or tag; retaining or removing one does not fire this rule.",
  "no-trigger-phrase": "This rule provides no matching comment phrase.",
  "no-flow": "The comment resolves to no flow allowed by the armed triggers file.",
  "no-matching-pr-trigger": "The receiver's pull-request route does not select this rule for the described action and labels.",
  "review-state-not-matched": "The submitted verdict is outside this rule's reviewState narrowing.",
  "no-review-body": "A commented review with no summary starts nothing.",
  "close-number-not-matched": "This close rule names a different issue or pull request number.",
  "no-matching-close-trigger": "No armed close rule matches this event.",
  "no-repository": "The work item and rule do not name a usable repository.",
  "missing-sender-id": "The described event has no usable sender identity.",
  "missing-issue-number": "The event has no usable issue number.",
  "missing-pull-request": "The event has no usable pull request.",
  "unhandled-event": "This rule does not handle the described event.",
  "action-not-actionable": "The forge action is deliberately ignored by the receiver.",
  // Issue #1126: a removed date or job label starts nothing; it only wakes a dated hold on the item.
  "deferred-start-wake": "A removed label starts nothing; the receiver only wakes any dated request held on the item.",
  "deferred-start-label-gone": "The date label this event added is no longer on the item, so nothing starts and any dated request held there is woken.",
});

/** A forge as a person names it. */
export const CHECK_FORGE_WORDS = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });

/** What an event is, as "this is ..." finishes a rule's why. */
const EVENT_WORDS = Object.freeze({ "issue-labeled": "a label", "issue-opened": "a new issue", "issue-comment": "a comment", "pull-request": "a pull request", "pull-request-comment": "a comment", "issue-closed": "a close" });

const quotedList = (words, last = "and") => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`);

/** The kinds of rule an event can reach at all: a rule of another kind says what starts it and what this is instead. */
const EVENT_REACHES = Object.freeze({ "issue-labeled": ["label", "pull_request"], "issue-opened": ["label"], "issue-comment": ["comment"], "pull-request": ["pull_request", "label"], "pull-request-comment": ["comment"], "issue-closed": ["issue", "pull_request"] });

/** What starts a forge rule, in a few words: `starts on a comment with @pi`. */
function startsOn(on) {
  if (on.type === "comment") return `starts on a comment with ${on.phrase}`;
  if (on.type === "label") return (on.any ?? on.all ?? []).length > 0 ? `starts on the label ${quotedList([...(on.any ?? on.all)], on.any ? "or" : "and")}` : "starts on a label";
  if (on.type === "pull_request") return `starts on a pull request that is ${quotedList([...(on.action ?? [])], "or")}`;
  if (on.type === "issue") return on.number !== undefined ? `starts when #${on.number} closes` : "starts when an issue closes";
  return "starts on another event";
}

/**
 * Issue #1359: why a rule takes no part, in the few words a row of The others has room for (the WorkEventCheckCalm card's "Why
 * not"): the rule's own label or phrase where that is the reason. The receiver's sentence beside it stays the long answer.
 * A label, a phrase and an action are the file's own words, which every page already shows a viewer.
 */
function whyNotOf(raw, rule, event, { firstSchedule, winner, wouldTake }) {
  const on = raw.on;
  if (rule.status === "spent") return "spent: it matches nothing until a person arms it again";
  if (rule.status === "off") return sourceForgeOf(raw) !== null && sourceForgeOf(raw) !== event.forge ? `listens to ${CHECK_FORGE_WORDS[sourceForgeOf(raw)] ?? sourceForgeOf(raw)}, and is off` : winner === rule.row || wouldTake === rule.row ? "it would take this event, and is off" : "it is switched off";
  if (rule.reason === "different-source") return on.type === "watch" ? "a watch source starts it" : firstSchedule ? "a schedule starts it, not an event on a forge" : "a schedule starts it";
  if (rule.reason === "different-forge") return `listens to ${CHECK_FORGE_WORDS[sourceForgeOf(raw)] ?? sourceForgeOf(raw)}`;
  if (rule.status === "matched") return raw.run?.kind === "local" ? "a command on a machine listens to it too" : "it would start";
  if (rule.reason === "earlier-match") return `rule ${winner} takes it first`;
  const labels = [...(on.any ?? []), ...(on.all ?? [])];
  if (!(EVENT_REACHES[event.event] ?? []).includes(on.type)) return `${startsOn(on)}, and this is ${EVENT_WORDS[event.event] ?? "another event"}`;
  switch (rule.reason) {
    case "no-allowlisted-label":
    case "no-matching-pr-trigger":
      if (on.type === "label" && labels.length > 0) return (on.all ?? []).length > 0 ? `it needs the labels ${quotedList(on.all)}` : `its label is ${quotedList(on.any, "or")}`;
      return startsOn(on);
    case "unhandled-event": return `${startsOn(on)}, and this is ${EVENT_WORDS[event.event] ?? "another event"}`;
    case "no-trigger-phrase": return startsOn(on);
    case "no-flow": return "the comment names no skill it may run";
    case "review-state-not-matched": return `starts on a review that is ${quotedList([...(on.reviewState ?? [])], "or")}`;
    case "no-review-body": return "a review with no summary starts nothing";
    case "close-number-not-matched": return startsOn(on);
    case "no-label-change": return "no label was added";
    case "self": return "pi-dispatch's own events start nothing";
    case "author-not-allowed": return "who does it needs write access";
    case "pr-author-not-allowed": return "its author needs write access";
    case "review-author-not-allowed": return "the reviewer needs write access";
    case "closer-not-allowed": return "who closes it needs write access";
    case "action-not-actionable": return "pi-dispatch leaves this action alone";
    case "deferred-start-wake": return "a removed label starts nothing";
    case "context-dependent": return "it matches alone, and not beside the others";
    default: return rule.sentence.replace(/^This rule /, "it ").replace(/\.$/, "");
  }
}

function matchedOf(result) {
  const job = result.enqueue ? result.job : result.heldCandidate;
  const index = job?.trigger?.matched?.index;
  if (!Number.isSafeInteger(index)) return null;
  const route = result.heldCandidate ? "pending-parked" : job.parkedReply ? "parked-answer" : job.steerMode === "followUp" ? "follow-up-or-start" : job.steerMode === "steer" ? "steer-or-start" : "start";
  return { index, row: index + 1, route, ...(typeof job.flow === "string" ? { flow: job.flow } : {}), ...(typeof job.command === "string" ? { command: job.command.trim().split(/\s+/, 1)[0] } : {}) };
}

function onlyRule(groups, index) {
  return Object.fromEntries(Object.entries(groups).map(([key, group]) => {
    if (!FORGE_KINDS.includes(key)) return [key, group];
    return [key, Object.fromEntries(Object.entries(group).map(([kind, rows]) => [kind, Array.isArray(rows) ? rows.filter((r) => r.index === index) : rows?.index === index ? rows : null]))];
  }));
}

/**
 * What the matched rule's job is found by (issue #1325, applies-view.mjs): its index, its repository as the filter built it (an
 * Azure work item's is the rule's), the item the person named, for the ten-minute window, and the date its label or comment
 * asks for (`deferredStart`), which holds the job until then. Never sent to a page.
 */
function eventOf(input, result) {
  const job = result.enqueue ? result.job : result.heldCandidate;
  if (!job || typeof job.repo !== "string") return null;
  return { kind: input.forge, repo: job.repo, type: job.target?.type, ...(input.number !== undefined ? { number: input.number } : {}), matched: job.trigger.matched, ...(typeof job.flow === "string" ? { flow: job.flow } : {}), ...(typeof job.command === "string" ? { command: job.command } : {}), ...(job.deferredStart !== undefined ? { deferredStart: job.deferredStart } : {}) };
}

/** Public result is an allowlist: no constructed job, instructions, task, input text or secret references. */
export function checkTriggerEvent(asked = {}) {
  return matchTriggerEvent(asked).result;
}

/** The same check with what its caller reads next: `{ result, event }`, `event` null where no forge rule would start a job. */
export function matchTriggerEvent({ input, triggersPath, fs = nodeFs } = {}) {
  const parsed = parseTriggerCheckInput(input);
  if (parsed.refusal) return { result: parsed, event: null };
  const document = readDocument(triggersPath, fs);
  if (document.refusal) return { result: document, event: null };
  const event = parsed.input;
  const decision = triggerCheckFilterResult(event, document.groups);
  // Issue #1359: what a person calls it, beside its row: a name is no instruction, input or secret, so the result may hold it.
  const named = (index) => { const name = automationName(document.raw[index], index, () => null); return name === null ? {} : { name }; };
  const ordinaryMatched = matchedOf(decision);
  const localMatched = decision.localEvents.filter((v) => v.enqueue).map(({ trigger }) => {
    const index = document.raw.findIndex((raw) => raw.run?.kind === "local" && raw.on?.id === trigger.on.id && sourceForgeOf(raw) === trigger.on.forge);
    return { index, row: index + 1, route: "local-event", command: trigger.run.command.split(" ", 1)[0] };
  });
  const won = ordinaryMatched ?? localMatched[0] ?? null;
  // Issue #1359: a comment that names another rule's skill runs that skill with everything else its own rule's (the receiver's
  // `<phrase> <flow>`): said with the first rule that names the skill, where one does.
  const ownFlow = won === null ? undefined : document.raw[won.index]?.run?.flow;
  const lender = won === null || typeof won.flow !== "string" || won.flow === ownFlow ? -1 : document.raw.findIndex((raw, index) => index !== won.index && raw.run?.flow === won.flow);
  const borrowed = won === null || typeof won.flow !== "string" || won.flow === ownFlow || document.raw[won.index]?.on?.type !== "comment" ? null : lender === -1 ? {} : { row: lender + 1, ...named(lender) };
  const matched = won === null ? null : { ...won, ...named(won.index), ...(borrowed === null ? {} : { borrowed }) };
  // Issue #1325: the one that would take this event were it on, judged by the same filters over the rules as written. Said first,
  // since a person who described the event meant it for that one.
  const asOn = document.switchedOn === null ? null : matchedOf(triggerCheckFilterResult(event, document.switchedOn));
  const off = asOn !== null && document.raw[asOn.index].off === true && asOn.index !== ordinaryMatched?.index ? { index: asOn.index, row: asOn.row, ...named(asOn.index) } : null;
  // Issue #1359: a rule's skill (or the first word of its command), for a row that has no name, and its few words of why not.
  const skillOf = (raw) => (typeof raw.run?.flow === "string" ? { flow: raw.run.flow } : typeof raw.run?.command === "string" ? { command: raw.run.command.trim().split(/\s+/, 1)[0] } : {});
  const firstSchedule = document.raw.findIndex((raw) => raw.on?.type === "cron" && raw.on.disarmed === undefined && raw.off !== true);
  const judged = document.raw.map((raw, index) => {
    const base = { index, row: index + 1, ...named(index), ...skillOf(raw) };
    if (raw.on.disarmed !== undefined) return { ...base, status: "spent", reason: "spent", sentence: "This one-shot is spent and matches nothing until an operator re-arms it." };
    // Issue #1359: one that is off is said so, with the one thing its comment rule still takes where the receiver took it for this.
    if (raw.off === true) return { ...base, status: "off", reason: "switched-off", sentence: ordinaryMatched?.index === index
      ? "This automation is switched off, so this comment starts nothing. The receiver still brings it to a run that takes comments, and to what pi asked on the item."
      : "This automation is switched off, so no event starts it until a person switches it on." };
    if (raw.on.type === "after_merge") return { ...base, status: "not-applicable", reason: "different-source", sentence: "The worker starts this rule itself, once a merge changes a file it names, not a forge event." };
    if (raw.on.type === "cron" || raw.on.type === "watch") return { ...base, status: "not-applicable", reason: "different-source", sentence: "This rule is started by its own schedule or watch source, not a forge event." };
    if (sourceForgeOf(raw) !== event.forge) return { ...base, status: "not-applicable", reason: "different-forge", sentence: "This rule listens to a different forge." };
    if (raw.run.kind === "local") {
      const verdict = decision.localEvents.find((v) => v.trigger.on.id === raw.on.id && v.trigger.on.forge === sourceForgeOf(raw));
      if (verdict?.enqueue) return { ...base, status: "matched", reason: "matched", sentence: "This local command listener matches independently; the receiver coalesces its wake-up without passing event text." };
      const reason = Object.hasOwn(CHECK_REASON_SENTENCES, verdict?.reason) ? verdict.reason : "receiver-refused";
      const absentCloseActor = reason === "closer-not-allowed" && raw.on.closeActors?.length && event.closeActor === undefined;
      const sentence = CHECK_REASON_SENTENCES[reason] ?? "The receiver does not select this local command listener for the described event.";
      return { ...base, status: "not-matched", reason, sentence: absentCloseActor ? `${sentence} No exact closer login was supplied, so this check cannot test the local close-actor grant.` : sentence };
    }
    if (ordinaryMatched?.index === index) return { ...base, status: "matched", reason: "matched", sentence: matched.route === "start" ? "This is the first matching rule for the described event, subject to the delivery's real gates." : "This rule selects a continuation route; the receiver must check the live or parked run before deciding what happens." };
    const isolated = triggerCheckFilterResult(event, onlyRule(document.groups, index));
    if (matchedOf(isolated)) return ordinaryMatched
      ? { ...base, status: "shadowed", reason: "earlier-match", sentence: `An earlier receiver route selected row ${ordinaryMatched.row}; this rule would match if that earlier rule were absent.` }
      : { ...base, status: "not-matched", reason: "context-dependent", sentence: "This rule matches in isolation, but the full receiver context selects no route; no earlier winner could be proved." };
    const reason = Object.hasOwn(CHECK_REASON_SENTENCES, isolated.reason) ? isolated.reason : "receiver-refused";
    return { ...base, status: "not-matched", reason, sentence: CHECK_REASON_SENTENCES[reason] ?? "The receiver does not select this rule for the described event." };
  });
  const rules = judged.map((rule) => ({ ...rule, why: whyNotOf(document.raw[rule.index], rule, event, { firstSchedule: rule.index === firstSchedule, winner: ordinaryMatched?.row ?? null, wouldTake: off?.row ?? null }) }));
  const result = { matched, ...(off === null ? {} : { off }), ...(decision.localEvents.length ? { localMatched } : {}), rules, gates: [
    { id: "signature", state: "not-checked", sentence: "A genuine forge delivery still needs its signature or configured endpoint authentication verified." },
    { id: "authority", state: "not-checked", sentence: "The sender, service identity, reviewer, author and closer permissions here are described assumptions, not remote permission checks." },
    { id: "repository", state: "not-checked", sentence: "Repository admission and ownership still need the receiver's configured allowlist and forge checks; Azure work items select their repository from the matched rule." },
    { id: "duplicates", state: "not-checked", sentence: "Delivery and target/flow duplicate checks have not been queried or reserved." },
    { id: "runtime", state: "not-checked", sentence: "Whether a run is at work on the item, or waits there for an answer, is asked when a genuine delivery arrives. Quiet hours, the queue pause, the job image, branch protection and every limit are asked later, when its run starts." },
  ], notice: CHECK_NOTICE };
  // `input.number` as the person gave it: the form's default names no item.
  return { result, event: ordinaryMatched === null ? null : eventOf({ forge: event.forge, number: input.number }, decision) };
}
