/**
 * The words of every preview (issue #1706), one entry an action. How they are put together, and what the console adds to
 * each by itself (the money, the widening, the Undo), is said in `preview-ask.mjs`. An entry says only what is true of
 * EVERY preview of its action, or asks the preview (`has`, `pick`, `plan`, `p`): a line that is sometimes false is worse
 * than none, since the whole text stands one press away.
 */
import { choiceParts, choiceSaid } from "../login-words.mjs";
import { plural } from "./confirm-view.mjs";

const ask = (q, go, say, back = null, more = {}) => Object.freeze({ q, go, say, back, ...more });

// Lines that many acts share.
const NEW_JOBS = ["clock", "It counts for new jobs", "what runs now goes on as it is"];
const NOTHING_RUNS = ["done", "It starts nothing and pays nothing", ""];
const FILE_COPIES = ["fleet", "A machine with its own copy needs it too", ""];
const FORGE_STAYS = ["issue", "Nothing changes on the forge", ""];
const RUNNING_ON = ["running", "What runs now goes on", ""];
/** The completed goal that a change opens again, which its question does not say, in place of what the change leaves alone. */
const OPENS_AGAIN = ({ pick }, else_) => { const name = pick(/^(.+) is not (?:completed|proven) any more then$/m); return name === null ? else_ : ["attention", `${cutTo(name, 40)} is not completed any more`, "it has more to do first"]; };
/** The goals above the one it is about that are completed then, or are not any more: one by its name, more by their number. */
const GOALS_ABOVE = ({ out }) => {
  const lines = (out.summary ?? []).slice(1).map((line) => /^(.+) is (?:(completed|proven) then|not (?:completed|proven) any more then)/s.exec(String(line))).filter((m) => m !== null && m[1] !== out.name);
  const [done, open] = [lines.filter((m) => m[2] !== undefined), lines.filter((m) => m[2] === undefined)];
  const say = (list, is, are) => (list.length === 1 ? `${cutTo(list[0][1], 40)} ${is}` : `${list.length} goals above it ${are}`);
  return [open.length === 0 ? null : ["attention", say(open, "is not completed any more", "are not completed any more"), ""], done.length === 0 ? null : ["done", say(done, "is completed with it", "are completed with it"), ""]];
};
const LANES_ONLY = ["done", "It starts nothing by itself", ""];
const READS = ["No Undo needed", "it only reads"];
const MAYBE_TWICE = ({ has }) => (has(/could not be checked/) ? ["attention", "One like it may run or be in line already", "that could not be checked"] : has(/already queued or running/) ? ["attention", "One like it runs or is in line already", ""] : null);
const NO_COPY = ["No Undo", "to have it back, add it again: Every detail has its lines"];
const SECRET_STAYS = ["shield", "The value is never shown", "it is sealed to that machine alone"];
const val = (v) => (v === undefined || v === null || v === "" ? "not set" : String(v));
/** Who reads a report: an always-on automation by its name, else pi. */
const whoReads = (p) => p.plan?.resident ?? "pi";
/** What Done tells, by how many steps there were to do (issue #1872). */
const tellsDone = (plan) => `Tell ${plan?.resident ?? "pi"} that ${plan?.steps > 2 ? `all ${plan.steps} are` : plan?.steps === 2 ? "both are" : "it is"} done`;
/** The steps nobody ticked, which Done asks about once: by its words where it is one, else by their numbers. */
const openSteps = (plan) => (!plan?.open?.length || plan.report?.outcome !== "done" ? null : plan.open.length === 1 ? ["attention", `Step ${plan.open[0].n} has no tick yet`, `is it done as well? ${plan.open[0].words}`] : ["attention", `${plan.open.length} steps have no tick yet`, `are they done as well? ${plan.open.length < 6 ? `Steps ${plan.open.map((step) => step.n).join(", ")}` : ""}`.trim()]);
const fileSet = (a) => (/^(Delete|Remove)/.test(a.t) ? [["done", "It is gone from the next job on", "what it found or ran is kept"], a.has(/rows after it move up/) ? ["layers", "The rows after it move up by one", ""] : null] : [NEW_JOBS, FILE_COPIES]);
/** Whether an answer rule's change lets it draft where it did not: a new rule that drafts, or one that only sorted. */
const letsDraft = ({ body, has }) => body?.rule?.mode === "draft" && (body.expectedDigest === undefined || has(/: from now on drafts /));
const setGo = (a) => a.label.replace(/^Confirm: /, "").replace(/ \([^()]*\)/g, "").replace(/^\w/, (c) => c.toUpperCase());
/** That an answer counts for more than its task, as its planner says it, for the small words of a line. */
const keptFor = (has) => (!has(/^Kept for the whole project/m) ? "" : has(/^This replaces /m) ? "it replaces the project's earlier answer" : "it is kept for the whole project");
const REPLACES_SOURCE = /^This replaces the current resolver/m;
const answerVerb = ({ t }) => /^(Approve|Decline|Choose|Ask)\b/.exec(t)?.[0] ?? "Answer";
/** A file's entry with its source: the question names the first, and a line says that the other comes or goes with it. */
const firstOf = ({ t }) => t.replace(/, and (add|delete|change) .*$/, "");
const setAsk = ask(firstOf, firstOf, (a) => [/, and add /.test(a.t) ? ["eye", "What it watches is added with it", ""] : /, and delete /.test(a.t) ? ["eye", "What it watched goes with it", ""] : null, a.has(/ measured no more\./) ? ["eye", a.pick(/^(.+? (?:is|are) measured no more)\./m), "an issue that is open for it stays"] : null, ...fileSet(a)], ({ t, undoable }) => (undoable ? [/^Add/.test(t) ? "Undo takes it out again" : "Undo puts it back", ""] : null));
/** The lines of a council's planner that are no change of a setting: what is true of it, what it costs, what ends with it, and its mode, which has a line of its own. */
const COUNCIL_FACTS = /^(?:No council starts|It may decide nothing|It has no decision model,|One council costs|Once they start|What .+ may cost|Five questions|It stops deciding|Its shadow record|(?:A|The) council that waits|The \d+ councils|For requests|Kept in|Audited|It counts|Nothing |The council is off|From \w+ to \w+\b|(?:In|It starts, in) \w+: )/;
/** What a council does in a mode, for one that is turned on or goes to another. */
const COUNCIL_DOES = Object.freeze({ shadow: ["It only keeps what it would choose", "in shadow: you decide, as now"], advise: ["It marks the choice it would take", "you decide"], decide: ["It settles by itself what it may", "the rest comes to you"] });
/** What else a council's change is, in its planner's own lines: what lets it decide more first, then how many more there are. */
const councilSays = ({ out }) => {
  const lines = (out.summary ?? []).slice(1).map(String).filter((line) => !COUNCIL_FACTS.test(line) && !/ is no decision model this console knows/.test(line));
  const wide = lines.filter((line) => /this widens/.test(line));
  // A decision model nobody here knows decides nothing: its planner says that a line further, so the change is said with it.
  const unknown = lines.length > 0 ? /^(.+) is no decision model this console knows/m.exec((out.summary ?? []).join("\n"))?.[1] ?? null : null;
  const said = [...wide, ...lines.filter((line) => !wide.includes(line))].map((line) => (unknown !== null && line.startsWith(`${unknown} says which kind`) ? "Its decision model is unknown here: all requests come to you" : line.replace(/(?:: |\. ).*$/s, "").replace(/\.$/, "")));
  return said.length === 0 ? null : [wide.length > 0 ? "shield" : "config", said[0], said.length > 2 ? `and ${said.length - 1} more changes` : said[1] ?? ""];
};
const COUNCIL_ENDS = /^(?:(?:A|The) council|The \d+ councils) that (?:waits?|votes?)\b/m;
/** What a council's change does, the heaviest first, since a preview has room for three: none starts, it decides no more, what else changes, what ends, what it costs. */
const councilAsk = ask(null, ({ t }) => (/^Give/.test(t) ? t : "Change the council"), (a) => {
  const idle = a.pick(/^No council starts yet: (.+?)\. Until then/m);
  const [stops, off, ends, again] = [a.has(/^It stops deciding/m), a.has(/^The council is off/m), a.has(COUNCIL_ENDS), a.has(/shadow record.* starts again/i)];
  const [starts, moves] = [COUNCIL_DOES[a.pick(/^(?:In|It starts, in) (\w+): /m)], COUNCIL_DOES[a.pick(/^From \w+ to (\w+)\b/m)]];
  const halfway = a.has(/can stop halfway as failed/);
  const [most, day] = [a.pick(/^(?:One council|Once they start, one) costs at most (\$[\d.,]*\d)/m), a.pick(/^A day's cap is (\$[\d.,]*\d)/m)];
  const first = /^Give/.test(a.t);
  const ended = [ends ? "a council that votes now ends" : null, again ? "its record there starts again" : null].filter(Boolean).join(", and ");
  const mode = starts ? ["eye", ...starts] : moves && !stops ? ["eye", ...moves] : null;
  const cost = most && (starts || halfway) ? ["spend", `One council costs at most ${most}`, halfway ? "it may stop halfway, and what it used is spent" : day ? `at most ${day} a day` : ""] : null;
  const heavy = [
    idle ? ["attention", "No council starts yet", idle] : null,
    stops ? ["attention", "It stops deciding, and is in shadow again", ended === "" ? "until you let it decide again" : ended] : null,
    off ? ["cancel", "The council is off", "every request comes straight to you"] : null,
    mode,
    first ? null : councilSays(a),
    stops || ended === "" ? null : ["attention", ends ? "A council that votes now ends" : "Its record in shadow starts again", ends ? `its request comes to you${again ? ", and its record starts again" : ""}` : ""],
    cost,
  ].filter(Boolean);
  // Where they are too many, what it costs goes first and then what its mode is for: what ends or is lost with it always stands.
  const [kept, dropped] = [[...heavy], []];
  for (const line of [cost, mode]) if (kept.length > 3 && line !== null) dropped.push(...kept.splice(kept.indexOf(line), 1));
  if (dropped.length > 0) kept[kept.length - 1] = [...kept.at(-1).slice(0, 2), [kept.at(-1)[2], "more under Every detail"].filter(Boolean).join("; ")];
  return idle || off ? kept : [...kept, ["comment", "It counts for requests asked from now on", ""]];
}, ({ has }) => (has(/^It stops deciding/m) ? ["Undo sets the rest back", "it decides again only when you let it"] : null));
const POOL_VERBS = Object.freeze({ change: "Change", add: "Add", remove: "Remove", delete: "Delete" });
const boardAsk = (say, back = null) => ask(null, null, say, back);
const knows = (q, go, say) => ask(q, go, [say, ["comment", "Later runs of the project read it", ""]], ["No Undo here", "change it in the project's Knowledge"]);
const draftStop = (q, go) => ask(q, go, ({ has }) => [has(/has not begun/) ? ["done", "It has not begun, so nothing is spent", ""] : ["spend", "What it used until then is spent", ""]], ["No Undo", "ask again whenever you like"]);
const setup = (q, go, say, back = null) => ask(q, go, say, back);
/** A project's old name, or that it gets its first or loses the one it had, from the entry as it was. */
const renamed = ({ before, after }) => {
  const [was, now] = [before?.name ?? null, after?.name ?? null];
  if (before === undefined || after === undefined || before === null || after === null || was === now) return null;
  return ["edit", was === null ? "It gets a name of its own" : `Its name was ${was}`, now === null ? `it is shown as ${after.id}` : ""];
};
/** The repositories that a project gets or loses, as its planner says them: several of them on one line. */
const joins = (said) => {
  const of = (re) => [...said.matchAll(re)].flatMap((m) => m[1].split(", "));
  const [more, less] = [of(/^(\S+(?:, \S+)*) joins? the project\b/gm), of(/^(\S+(?:, \S+)*) leaves? the project\b/gm)];
  return more.length + less.length === 0 ? null : ["folder", more.length > 0 ? `It gets ${more.length === 1 ? more[0] : plural(more.length, "repository", "repositories")}` : `It loses ${less.length === 1 ? less[0] : plural(less.length, "repository", "repositories")}`, more.length > 0 && less.length > 0 ? `and loses ${less.join(", ")}` : ""];
};
/** What comes or goes with a repository of a project: which hosts it reaches, what its budget counts and who pays, the heaviest first. `gains` and `loses` name who that is. */
const movesWith = ({ has, pick }, { gains = "it", loses = "it" } = {}) => {
  const [lost, got] = [/^The jobs of .+ lose /m, /^The jobs of .+ get /m].map((re) => (has(re) ? { allow: pick(new RegExp(`${re.source}.*?\\b(\\d+) allowed`, "m")) !== null, block: pick(new RegExp(`${re.source}.*?\\b(\\d+) blocked`, "m")) !== null } : null));
  return [
    lost === null ? null : lost.block ? ["attention", lost.allow ? `The project's host lists count no more for ${loses}` : `What the project blocks may open again for ${loses}`, lost.allow ? "now too, so what it blocks may open again" : "also for the runs at work now"] : ["shield", `The project's allowed hosts close for ${loses}`, "also for the runs at work now"],
    has(/which widens what (?:it|they) may spend/) ? ["spend", `The project's budget holds ${loses} no more`, "so more may be spent there"] : null,
    has(/^The next jobs of .+ no longer run on /m) ? ["spend", `The project's logins pay for ${loses} no more`, "what the automation names pays, else the machine's default"] : null,
    got === null ? null : ["shield", got.block ? `${got.allow ? "The project's host lists count" : "What the project blocks is blocked"} for ${gains} too` : `The project's allowed hosts open for ${gains}`, "also for the runs at work now"],
    has(/^The next jobs of .+ run on .+'s logins: /m) ? ["spend", `The project's logins pay for ${gains}`, "from the next job on"] : null,
    has(/may put merging back in shadow by itself again/) ? ["attention", "An agent may put merging back in shadow", `by itself, for ${loses}: the project kept that for a person`] : null,
  ].filter(Boolean);
};
/** `lines`, or as many as `room` holds, the last of them saying how many more Every detail has. */
const within = (lines, room = 3) => (lines.length <= room ? lines : [...lines.slice(0, room - 1), [...lines[room - 1].slice(0, 2), `and ${lines.length - room} more, under Every detail`]]);
const interrupt = (a) => (a.has(/interrupt/i) ? ["attention", "A run at work may be cut off", ""] : null);
/** A task that was fixed and is back (issue #1698): how often, and what pi does with that, `[words, small]`, or null. */
const cameBack = ({ pick, has }) => { const times = pick(/^Came back (once|twice|(?:at least )?\d+ times)\b/m); return times === null ? null : [`It came back ${times}`, has(/looks for the cause first$/m) ? "pi looks for the cause first" : "pi reads first what was changed then"]; };
const waitsThere = (a) => (a.has(/sandbox(es)? waits? there/) ? ["comment", "A question waits there for an answer", ""] : null);

const answerSays = ({ out, has }) => [has(/sandbox (is gone|closes)|starts a new run/i) ? ["play", "pi goes on in a new run", ""] : ["play", "pi goes on with your answer", ""], out.payload?.plan?.resident || out.free ? null : ["comment", "It also goes on the task, with your name", keptFor(has)]];
/** What an answer about main does (issue #1581), where the worker does it itself and no run of the fix starts; null for any other answer. */
const mainSays = ({ plan, has }) => {
  const key = plan.aboutMain === undefined ? "" : plan.choice?.key ?? "", takes = /^take-(\d+)$/.exec(key)?.[1];
  const does = has(/ends the question and nothing more/) ? ["done", "It ends the question, and nothing more", "nothing tests main any more"]
    : takes !== undefined ? ["merge", `A pull request opens that takes #${takes} out`, "you merge it, and main is tested again"]
    : key === "let-go" ? ["play", "Merges of the same files go on", "main stays broken until someone fixes it"]
    : key === "test-again" ? ["play", "main is tested once more", ""] : null;
  return does === null ? null : [does, ["comment", "Your answer also goes on the task, with your name", ""]];
};

const sitesNamed = (hosts) => (hosts.length > 2 ? plural(hosts.length, "site") : hosts.join(" and "));
/** Where the sites a person lets pi read come from: the ones a stranger may have named are named themselves, before anything else is said of any. */
/** What any site lets out and what stays shut (issue #1876), in its own preview and in a To do's. */
const anySiteLines = (project, any) => [
  ["globe", "Every public site opens, within 30 seconds", `pi never asks ${project} for a site again`],
  ["key", "What its jobs hold can be sent anywhere", any?.holds ?? ""],
  any?.writers ? ["attention", ...any.writers] : null,
  ["shield", "These stay shut", "your own network, this machine, and what you block"],
  (any?.cannot ?? []).length > 0 ? ["attention", `Not yet on ${any.cannot.length === 1 ? any.cannot[0] : `${any.cannot.length} machines`}`, `${any.cannot.length === 1 ? "its proxy is" : "their proxies are"} from before this, so its jobs keep to the lists there`] : null,
];
const siteOrigins = ({ origins, who }) => {
  const strange = origins.filter((o) => o.stranger);
  if (origins.length === 1 && origins[0].tool) return ["search", `${who} could not search the web without it`, origins[0].words];
  if (strange.length === 0) return ["info", `Where ${who} has ${origins.length === 1 ? "this site" : "these sites"} from`, origins.length === 1 ? origins[0].words : "Every detail says it for each"];
  if (strange.length > 1) return ["attention", "Look first: a stranger may have named these", strange.map((o) => o.host).join(", ")];
  return ["attention", "Look at this name before you open it", origins.length === 1 ? strange[0].words : `${strange[0].host}: ${strange[0].small}`];
};

export const PREVIEW_ASKS = Object.freeze({
  // ---- jobs and runs
  "cancel-active": ask(({ on }) => (on ? `Cancel the run of ${on}` : "Cancel this run"), "Cancel the run", ({ p }) => [["cancel", "Its machine stops it within 10 seconds", ""], ["spend", "What it spent stays spent", ""], p.no ? ["comment", "It counts as your no to its council", ""] : null], ["No Undo", "run it again from its own page"]),
  "cancel-held": ask(({ on }) => (on ? `Cancel the held job of ${on}` : "Cancel this held job"), "Cancel the held job", [["cancel", "It leaves the line", "it has not run, so it spent nothing"]], ["No Undo", "the same event can start it again"]),
  "cancel-all-held": ask(({ n }) => `Cancel ${plural(n, "held job")}`, null, [["cancel", "They leave the line", "none of them has run, so nothing was spent"], ["done", "Each is looked at again first", "one that started since is left alone"]], ["No Undo", "the same events can start them again"]),
  "cancel-queued": ask(({ on }) => (on ? `Cancel the queued job of ${on}` : "Cancel this queued job"), "Cancel the queued job", ({ p }) => [["cancel", "It leaves the line before it starts", "nothing was spent"], p.no ? ["comment", "It counts as your no to its council", ""] : null], ["No Undo", "the same event can start it again"]),
  "start-now": ask(({ on }) => `Start ${on ?? "this job"} now`, "Start now", ({ has }) => [has(/^Skips/m) ? ["clock", "It waits no longer for its date or its check", ""] : ["play", "It goes in line at once", ""], ["shield", "Its other limits still hold", "a free machine, and the budget"]], ["No Undo", "Cancel stops it once it is in line"]),
  "held-change": ask(({ on }) => `Change when ${on ?? "this job"} starts`, null, [["clock", "It waits for the new time or check", "nothing starts now"], ["done", "Its automation stays as it is", ""]]),
  "cooldown-clear": ask(null, null, [["play", "Jobs that wait for it try again now", ""], ["clock", "Its next failure makes them wait again", ""]], ["No Undo", ""]),
  "retry-failed": ask(({ on }) => `Try ${on ?? "this job"} again`, "Try again", ({ has }) => [["play", "It goes back in line", "with the model it had"], has(/ran again later|completed since/) ? ["attention", "Its work ran again since", "so this may do it twice"] : null], ["No Undo", "Cancel stops it once it runs"]),
  "remove-failed": ask(({ on }) => (on ? `Remove the failed job of ${on}` : "Remove this failed job"), "Remove the job", [["queue", "It goes off the list of failed jobs", ""], ["runs", "The records of its runs stay", ""]], ["No Undo", "it can't be tried again after this"]),
  "retry-all-failed": ask(({ n }) => `Try ${plural(n, "failed job")} again`, ({ n }) => `Try ${n} again`, ({ has, pick }) => [["play", "They go back in line", "each with the model it had"], has(/not in this action/) ? ["attention", `${pick(/(\d+) more match/) ?? "Some"} more not in this`, "at most 100 at a time"] : null], ["No Undo", "Cancel stops each once it runs"]),
  "remove-all-failed": ask(({ n }) => `Remove ${plural(n, "failed job")}`, ({ n }) => `Remove ${plural(n, "job")}`, ({ has, pick }) => [["runs", "The records of their runs stay", ""], has(/not in this action/) ? ["attention", `${pick(/(\d+) more match/) ?? "Some"} more not in this`, "at most 100 at a time"] : null], ["No Undo", "none can be tried again after this"]),
  "run-fork": ask(({ on }) => (on ? `Fork the run of ${on} from that point` : "Fork this run from that point"), "Fork", (a) => [MAYBE_TWICE(a), ["flows", "A new run starts from there", "on a branch and a pull request of its own"], ["runs", "The run it comes from stays", ""]], ["No Undo", "Cancel stops the new run"]),
  "rerun": ask(({ on, plan }) => (plan.agent === undefined ? `Run ${on ?? "this"} again` : on ? `Let pi go on with ${on}` : "Let pi go on"), ({ plan }) => (plan.agent === undefined ? "Run again" : "Let pi go on"), (a) => (a.plan.agent !== undefined ? [MAYBE_TWICE(a), a.plan.neverStarted === true ? ["comment", `${a.plan.from ?? "The other agent"} never started on it`, ""] : ["comment", `It gets no talk of ${a.plan.from ?? "another agent"}`, "so it reads the code again"], a.plan.draws ? ["spend", `It draws from ${a.plan.draws}`, ""] : null, ["runs", "Its follow-ups stay with pi", ""]] : [MAYBE_TWICE(a), a.has(/^Held/m) ? ["clock", "It waits for its date first", ""] : ["play", "A new run starts from the same task", ""], ["runs", "This run stays as it is", ""]]), ["Undo cancels the new run", "until it starts"]),
  "start-elsewhere": ask(({ on }) => `Start ${on ?? "this run"} again on another machine`, "Start again", ({ plan }) => [["play", "It begins from the start", "on any machine that can run it"], ["attention", `${plan.host} may still be at work on it`, plan.kept ? "that is paid too, and what it did there is dropped" : "that is paid too, until it is back"]], ["No Undo", "Cancel stops the new run"]),
  "start-other-model": ask(({ on, plan }) => `Start ${on ?? "this task"} on ${plan.model ?? "another model"}`, "Start it", ({ plan }) => [["play", "It leaves its wait at once", "with every other limit it has"], ["spend", "A key pays, not the plan", "for this task alone"], ["bolt", "Its automation keeps its own model", plan.was ? `${plan.was}, for the next task` : ""]], ["No Undo", "Cancel stops it once it runs"]),
  "run-enqueue": ask(({ out, plan }) => `Start a run of ${plan.flow ?? out.payload?.job?.flow ?? "that skill"} in the folder`, "Start a run", (a) => [MAYBE_TWICE(a), ["folder", "It works in the folder you chose", "which has to be clean, and is looked at again"]], ["No Undo", "Cancel stops it"]),
  "steer": ask(({ on, plan }) => (plan.mode === "followUp" ? `Send a follow-up to the run${on ? ` of ${on}` : ""}` : `Send this to the run${on ? ` of ${on}` : ""}`), ({ plan }) => (plan.mode === "followUp" ? "Send a follow-up" : "Send"), ({ plan }) => [["comment", plan.mode === "followUp" ? "pi reads it when it is done" : "pi reads it before its next step", ""], ["spend", "The run's own limit pays", "nothing more is held for it"]], ["Withdraw takes it back", "until pi has read it"]),
  "steer-withdraw": ask("Take this message to the run back", "Take it back", [["comment", "pi has not read it, and never will", ""]], ["No Undo", "send it again if you still mean it"]),

  // ---- questions, approvals, To dos
  "question-answer": ask(null, answerVerb, (a) => mainSays(a) ?? answerSays(a), ["Withdraw takes it back", "until pi goes on"]),
  "egress-answer": ask(({ t }) => (/list already$/.test(t) ? "Answer that it may reach them already" : t), ({ t }) => (/list already$/.test(t) ? "Answer" : "Allow"), ({ t }) => [/list already$/.test(t) ? ["globe", "They are on its list already", ""] : ["globe", "Its jobs may reach them from now on", "no other automation's jobs do"], ["play", "pi goes on with that answer", "it goes on the task too, with your name"]], ["Withdraw takes the answer back", "the addresses stay on its list until a person takes them off"], { wide: true }),
  "steps-draft": ask("Ask pi for the steps", "Ask pi", [["comment", "This request stays, and gets its steps", ""]], ["No Undo", "what it spent is spent"]),
  "steps-draft-stop": draftStop("Stop pi writing these steps", "Stop it"),
  "question-withdraw": ask(({ t }) => t.replace(/ \(.*/, ""), null, [["comment", "It no longer waits for you", "and no answer can start a run"], ["runs", "What pi did stays", ""]], ["No Undo", "pi asks again if it still needs to know"]),
  "question-free": ask("Free the machine's place for this question now", "Free it now", [["layers", "Its place is free for the next job", ""], ["comment", "The question stays open", "an answer starts a new run on the same branch"], NOTHING_RUNS], ["No Undo", ""]),
  "question-keep": ask(({ pick, has }) => has(/a day longer/) ? "Keep pi's place a day longer" : `Keep pi's place longer, for ${pick(/for (\d+ hours)/) ?? "as long as it may"} in all`, "Keep it longer", [["hourglass", "Its machine holds pi's work until then", "nothing runs meanwhile"], ["comment", "After that an answer starts a new run", ""]], ["No Undo", "Free it now ends it"]),
  "todo-site": ask(({ p }) => (p.level === "any-site" && p.opens !== null ? `Let ${p.project} reach any site` : p.resident ? `Open ${sitesNamed(p.hosts)} for ${p.whom}` : p.origins.length === 1 && p.origins[0].tool ? `Let ${p.who} search the web` : `Let ${p.who} read ${sitesNamed(p.hosts)}`), ({ p }) => `Allow it, and let ${p.who} go on`, ({ p, input, out }) => [
    ...(p.level === "any-site" && p.opens !== null ? anySiteLines(p.project, p.opens.payload?.anySite) : [siteOrigins(p)]),
    p.level === "any-site" ? p.opens === null ? ["globe", `${p.project} reaches any site already`, "nothing opens by this"] : null : p.opens === null ? ["globe", p.hosts.length === 1 ? "It is on that list already" : "They are on that list already", ""] : ["globe", `The ${p.hosts.length === 1 ? "site opens" : "sites open"} within 30 seconds`, `${{ automation: "what its jobs hold", project: `what any job of ${p.project} holds`, everyone: "what any job of any project holds" }[p.level]} can then be sent there too; you close ${p.hosts.length === 1 ? "it" : "them"} on Network`],
    ["play", `${p.who} goes on with this task`, out.free === true ? "it reads your answer in its inbox" : "in one run"],
    ["cancel", "This To do ends", "nobody has to do it"],
    p.rule === null ? null : ["done", `${p.keep.project} keeps it as a rule`, p.rule],
  ], ({ p }) => ["Withdraw takes the answer back", p.level === "any-site" ? "until its run starts; any site stays on until you switch it off" : `until its run starts; the ${p.hosts.length === 1 ? "site stays" : "sites stay"} open until you close ${p.hosts.length === 1 ? "it" : "them"}`], { wide: true, room: ({ p }) => (p.level === "any-site" && p.opens !== null ? 11 : 7) }),
  "todo-look": ask(({ p, n }) => `Let pi look again on ${p.host}, for ${n === 1 ? "one To do" : `all ${n} To dos`}`, "Yes, look again", ({ p, n, out }) => [p.names.length === 0 ? null : ["folder", p.names.slice(0, 3).join(", "), p.names.length > 3 ? `and ${p.names.length - 3} more: every detail names them` : ""], ["globe", "It is open already", "no list changes"], ["play", `${n === 1 ? "It goes" : "Each goes"} on with this site`, out.free === true ? "they read it in their inbox" : n === 1 ? "in one run" : p.inbox > 0 ? `${n - p.inbox} in a run of its own, ${p.inbox} in an inbox` : "each in one run of its own"], p.left > 0 ? ["attention", `${plural(p.left, "To do")} ${p.left === 1 ? "is" : "are"} left out`, "answered since, or the site is not open for it"] : null], ({ p, out }) => (p.inbox > 0 && out.free !== true ? ["Withdraw takes back what starts a run", "on its own To do, until that run starts"] : ["You can take each back", "on its own To do, until its run starts"])),
  "todo-report": ask(({ t, p }) => (/^Report .* as done$/.test(t) ? tellsDone(p.plan) : null), ({ t, p }) => (/^Let /.test(t) ? "Send it" : / as done$/.test(t) ? `Yes, tell ${whoReads(p)}` : "Report"), ({ has, t, p, out }) => /^Let /.test(t) ? [["play", `${whoReads(p)} goes on with your answer`, out.free === true ? "it reads it in its inbox" : "in one run"], ["cancel", "This To do ends", "nobody has to do it"], p.keep?.rule ? ["done", `${p.keep.project} keeps it as a rule`, p.keep.rule.answer] : null] : [openSteps(p.plan), has(/Your report has none/) ? ["attention", `${whoReads(p)} asked for something you left empty`, ""] : null, ["play", `${whoReads(p)} goes on with your word`, "pi-dispatch can't check it"], p.plan?.resident !== undefined && p.plan.report?.photo !== undefined ? ["eye", "Your photo goes with it", "as a file it can open"] : null], ["You can take it back", "until its run starts"], { room: ({ t }) => (/^Let /.test(t) ? 5 : 4) }),
  "todo-tick": ask(null, null, [["done", "Everyone here sees it, with your name", "and pi reads it when you report"], NOTHING_RUNS]),
  "todo-hold": ask(({ t }) => t.replace(/^Ask again about/, "Wait with"), ({ t }) => (/^Say/.test(t) ? "Say it is ordered" : "Wait"), ({ pick }) => [["clock", `It asks nobody until ${pick(/Until that day|(?:until|on) (\w+ \d+ \w+(?:, \d\d:\d\d UTC)?)/i) ?? "that day"}`, "no run starts for it"], ["comment", "Your note is for people here", "it never stands on the task"]]),
  "todo-release": ask("Let this To do ask again now", "Ask again now", [["comment", "It is back in Needs you", ""], NOTHING_RUNS], ["No Undo", "you can let it wait again"]),
  "council-take-over": ask(({ pick }) => `Decide ${shortOf(pick(/^Decide (\S+)/)) ?? "this"} yourself now`, "Decide now", [["comment", "The council stops", "its votes so far stay on its page"], ["hourglass", "The request still waits for your answer", ""]], ["No Undo", "it is not asked about this again"]),
  "approval-end": ask(null, "End the request", ({ has }) => [["done", has(/Nothing is approved/) ? "Nothing is approved and nothing starts" : "Nothing starts", ""], FORGE_STAYS], ["No Undo", "the task asks again if it still needs it"]),
  "parked-answer": ask(null, answerVerb, ({ t, has }) => [["play", "pi goes on in a new run", /^Decline/.test(t) ? "without what it asked for" : "with your answer"], has(/^Nothing is posted on /m) ? ["comment", "Nothing is written on the task", keptFor(has) || "the audit log has your answer"] : ["comment", "Your answer also goes on the task", keptFor(has) || "with your name"]], ["Withdraw takes it back", "until its run starts"]),
  "answer-withdraw": ask(null, "Take back", ({ has, pick }) => [has(/^What you opened stays open/m) ? ["globe", "What you opened stays open", `${pick(/^What you opened stays open: (.+?)\. Close/m)}, until you close ${has(/\. Close them on the To do/m) ? "them" : "it"}`] : null, has(/may not ask again/) ? ["attention", "The request may not ask again", "no open question of it is on record"] : ["comment", "The request waits for you again", ""], ["spend", "Its run has not started", "so nothing was spent"]], ({ has }) => ["No Undo", has(/may not ask again/) ? "" : "answer it again in Needs you"]),
  "answer-draft-drop": ask(null, "Drop the draft", [["comment", "The question still waits for you", "answer it in your own words"]], ["No Undo", ""]),
  "change-approve": ask(null, "Add", [["pr", "They go in as one commit", "with your name in it"], ["play", "The checks run again, and pi goes on", ""]], ({ plan }) => ["Take it back undoes it", `with a commit, until ${Number.isSafeInteger(plan.pr) ? `#${plan.pr}` : "its pull request"} merges`], { wide: true }),
  "change-take-back": ask(null, "Take back", [["pr", "One more commit puts the files as they were", ""], ["done", "Nothing else on the branch changes", ""]], ["No Undo", ""]),
  "standing-answer-add": ask(({ t }) => (/^Adopt "/.test(t) ? t.replace(/, about .*$/, "") : "Adopt this answer"), "Adopt", [["comment", "Later runs may use these words", "and a council may, to decide"], ["comment", "pi no longer has to ask this", ""]], ["No Undo here", "take it out in the project's Knowledge"]),
  "request-pass": ask(null, ({ plan }) => (plan.to === null ? "Take it back" : plan.own ? "Take it" : "Pass this request"), ({ plan }) => [plan.before === null || plan.to === null ? null : ["hourglass", `${plan.before} has it now`, ""], plan.to === null ? ["hourglass", "It waits for whoever comes first", ""] : ["eye", `Every operator reads ${plan.own ? "your" : "that"} name beside it`, "any of them can still answer it"], ["comment", "Nobody gets a message", "and nothing changes on the forge"]]),
  "settled-drop": ask(null, null, [["comment", "Later runs no longer get your answer", "one of them may ask you again"], RUNNING_ON], ["No Undo", "answer it again when pi asks"]),
  "settled-project-drop": ask(null, ({ t }) => (/^Take the rule/.test(t) ? "Take it back" : "Let pi ask again"), ({ t }) => (/^Take the rule/.test(t) ? [["comment", "Later runs no longer read this rule", "what runs now has it still"], ["done", "Answers given with it stay as they are", ""]] : [["comment", "Later runs no longer get this answer", "one of them may ask you again"], ["issue", "The task where you gave it keeps it", ""]]), ({ t }) => (/^Take the rule/.test(t) ? ["No Undo", "write it again beside an answer to a To do"] : ["No Undo", "answer it again when pi asks"])),
  "settled-rule-change": ask(null, "Change the rule", ({ has }) => [["comment", "Every later run reads these words", "what runs now has the old ones"], has(/^This replaces /m) ? ["attention", "It takes the place of another answer too", ""] : null], ["Undo puts the old words back", ""]),
  "decision-answer": ask(({ plan }) => `Decide “${cutTo(plan.answer, 48)}” for ${plan.project}`, "Decide", ({ has }) => [["comment", "Later runs of the project work with it", ""], has(/^This replaces/m) ? ["attention", "It takes the place of an earlier answer", ""] : null, LANES_ONLY]),
  "decision-undo": ask(({ plan }) => `Take back what you decided for ${plan.project}`, "Take back", [["comment", "It waits for a person again", ""], ["runs", "Later runs no longer get this answer", ""]], ["No Undo", "decide it again whenever you like"]),
  "knowledge-adopt": knows(({ plan, out }) => `Adopt this note for ${out.payload?.project ?? "the project"}`, "Adopt this note", ["skill", "The project keeps it", ""]),
  "knowledge-dismiss": ask("Dismiss this note", "Dismiss this note", [["skill", "The project does not keep it", ""], NOTHING_RUNS], ["No Undo", "add the answer yourself"]),
  "knowledge-reconfirm": ask(({ t }) => (/^Agree/.test(t) ? "Agree to this answer again" : "Change this answer"), ({ t }) => (/^Agree/.test(t) ? "Agree again" : "Change this answer"), ({ t }) => [/^Agree/.test(t) ? ["comment", "It counts again as it is", ""] : ["comment", "The new words take the old one's place", ""], ["comment", "Later runs of the project read it", ""]], ["No Undo here", "change it in the project's Knowledge"]),
  "finish-set": ask(null, ({ t }) => (/^Take/.test(t) ? "Take off" : "Set"), ({ t }) => /^Take/.test(t) ? [["done", "Later runs work from the task alone", ""], RUNNING_ON] : [["done", "Later runs work to these lines", "a review judges the change by them alone"], RUNNING_ON]),
  "follow-up-stop": ask(null, null, [["cancel", "pi gets nothing more to do on it", "until you turn it on again"], ["running", "One that runs now goes on", ""]]),
  "follow-up-resume": ask(null, "Follow", ({ has, pick }) => [has(/^Nothing starts from this/m) ? ["done", "Nothing starts from it as it is now", (pick(/^Nothing starts from this[^:]*: (.+)$/m) ?? "").slice(0, 96)] : ["rerun", "pi goes on when it goes red or can't merge", ""]]),
  "task-end": ask(null, ({ t, label }) => (/^One last round/.test(t) ? "One last round" : /^Close/.test(t) ? "Close" : label), ({ t }) => (/^One last round/.test(t) ? [["play", "pi works on its pull request once more", "after that it is yours"]] : /^Close/.test(t) ? [["issue", "The task and its pull request are closed", "nothing is merged"], ["comment", "One line on the pull request says so", ""]] : [["cancel", "pi gets nothing more to do on it", ""], FORGE_STAYS])),

  // ---- new work
  "task-create": ask(({ has }) => (has(/start .+ on it/) ? "Create this task and start pi on it" : "Create this task"), "Create", (a) => [["issue", "It opens on the forge", "with pi-dispatch's own account"], ...((back) => (a.has(/put in line on it/) ? [["play", "pi goes in line for it at once", back === null ? "" : back.join(", ").toLowerCase()]] : [back === null ? null : ["issue", ...back]]))(cameBack(a))], ["No Undo", "it stays open on its forge"]),
  "task-add": ask(({ pick }) => `Add this to ${pick(/^Add this to ([^\s,]+)/) ?? "that task"}`, "Add it", ({ plan }) => [["comment", "Your words become a comment on it", "with pi-dispatch's own account"], plan.automation ? ["play", `${plan.automation} starts on it`, plan.models ?? ""] : ["attention", "Nothing starts from it", plan.alone ?? ""]], ["No Undo", "it stays there on its forge"]),
  "task-give": ask(({ on, plan }) => (plan.again ? `Start pi on what ${on ?? "this task"} was given` : plan.automation ? `Add this to ${on ?? "this task"}, and pi goes on` : `Keep this for ${on ?? "this task"}`), ({ plan }) => (plan.again ? "Start it" : plan.automation ? "Add it, pi goes on" : "Keep it"), ({ plan }) => [
    // Two lines are all there is room for beside what it costs and the Undo, so what matters most stands in these.
    plan.automation && plan.issue ? ["attention", "pi goes on, and the text goes on the issue too", "everybody who can read the issue reads it"] : plan.automation ? ["play", "pi goes on with it", plan.models ?? ""] : ["done", "It is kept, and starts nothing", plan.alone ?? "the next run reads it"],
    ["comment", plan.from === null ? "pi takes it as your words" : `pi reads it as the words of ${plan.from}`, [plan.files > 0 ? `with ${plan.files === 1 ? "1 file" : `${plan.files} files`}, kept on ${plan.hosts.join(" and ")}` : null, plan.left ? `left out: ${plan.left}` : null].filter(Boolean).join("; ") || (plan.from === null ? "" : "a site, a right or a payment in it still takes your yes")],
    plan.automation ? null : plan.issue ? ["attention", "The text goes on the issue too", "everybody who can read the issue reads it"] : ["shield", "Only operators and pi read it", "it is not put on the issue"]]),
  "task-given-away": ask(({ t }) => t, "Take it away", ({ plan }) => [["cancel", "It is deleted, files too", "no later run gets it"], plan.reads > 0 ? ["runs", `${plan.reads === 1 ? "1 run" : `${plan.reads} runs`} read it already`, "what they made of it stays"] : null], ["No Undo", "give it again"]),
  "task-tell": ask(({ plan }) => (plan?.on === "off" ? "Send no message" : "Tell me when it is done"), ({ plan }) => (plan?.on === "off" ? "Send no message" : "Tell me"), ({ plan }) => [["comment", plan?.on === "off" ? "Nobody hears when it is done" : "One message, once it is done", "by your own script"]]),
  "task-start": ask(({ on }) => `Start ${on ?? "this task"}`, "Start it", ({ plan }) => [
    ["play", `${plan.automation ?? "Its automation"} takes it`, plan.models ?? ""], ["issue", `The issue gets ${(plan.labels ?? []).join(" and ")}`, "once its run is in line"],
    plan.waitsOn ? ["attention", `${plan.waitsOn.join(", ")} ${plan.waitsOn.length === 1 ? "is" : "are"} not done yet`, "it was to come first"] : plan.full ? ["attention", `Now is full, ${plan.full.now} of ${plan.full.limit}`, "it starts all the same"] : null], ["No Undo", "Cancel stops its run"]),
  "task-draft": ask("Let pi draft this task", "Let pi draft", [["edit", "You read it before anything is made", ""]], ["No Undo", "what it spent is spent"]),
  "task-draft-stop": draftStop("Stop the draft", "Stop the draft"),
  "plan-draft": ask("Let pi draft the tasks", "Let pi draft", [["edit", "You read them before anything is made", ""]], ["No Undo", "what it spent is spent"]),
  "plan-draft-stop": draftStop("Stop the draft", "Stop the draft"),
  "folder-task-create": ask("Create this task and start pi on it", "Create", (a) => [["folder", "pi works on a copy of the folder", "the folder itself stays until you apply it"], cameBack(a) === null ? ["done", "It stays in pi-dispatch", "no forge is asked anything"] : ["issue", ...cameBack(a)]], ["No Undo", "Drop puts it away"]),
  "folder-task-again": ask(null, "Run again", ({ has }) => [["folder", "It starts from the folder's last commit", has(/with the work there that is not committed/) ? "with your open changes" : ""], ["layers", "What the last run made stays until then", ""]], ["No Undo", "Cancel stops it"]),
  "folder-task-apply": ask(null, "Apply", ({ pick }) => [["folder", "All of the files go in, or none", "none where one changed since"], pick(/^(\d+) of these files hold/m) === null ? null : ["attention", `It writes over work of yours in ${plural(Number(pick(/^(\d+) of these files hold/m)), "file")}`, "not committed; a copy is kept for 7 days"], ["done", "Nothing of them is run or committed", ""]]),
  "folder-task-put-back": ask(({ t }) => t.replace(/^Make the folder what it was before (\S+) was applied.*/, "Put the folder back as it was before $1"), "Put back", [["folder", "All of the files go back, or none", "none where one changed since"]], ["No Undo", "what pi made of these files is gone"]),
  "folder-task-drop": ask(null, "Drop", ({ has }) => [has(/thrown away/) ? ["attention", "What pi made is thrown away", ""] : ["done", "pi made nothing that is lost", ""], ["folder", "The folder itself stays as it is", ""]], ["No Undo", ""]),
  "plan-create": ask(null, "Create", ({ has, p: { n = 0, uses = 0 } }) => [["issue", uses === 0 ? "They open on the forge, in their order" : uses === n ? "They go to issues you have, as comments" : `${n - uses} open${n - uses === 1 ? "s" : ""} on the forge, ${uses} ${uses === 1 ? "goes to one" : "go to ones"} you have`, "with pi-dispatch's own account"], ["layers", "They get their place on the roadmap", has(/^Task \d came back/m) ? "one came back: what was tried goes along" : ""], has(/^Drive starts/m) ? ["play", "pi starts them by itself, in turn", ""] : null], ["No Undo", "they stay open on their forge"]),
  "plan-close": ask(null, null, [["done", "Its tasks stay open where they are", ""], ["layers", "None goes into Now by itself any more", ""]], ["No Undo", ""]),
  "plan-task-again": ask(({ p }) => `${p.uses ? "Add" : "Open"} task ${p.task ?? ""} of the plan`.replace("  ", " "), null, ({ p }) => [["issue", p.uses ? "It goes to the issue you have, as a comment" : "It opens on the forge", "with pi-dispatch's own account"], LANES_ONLY], ["No Undo", "it stays on its forge"]),

  // ---- goals
  "goal-make": ask(({ t }) => t.replace(/, (by|with no day).*$/, ""), "Make the goal", (a) => [["fit", a.pick(/, (by .+)$/m) === null ? "It has no day" : `It is ${a.pick(/, (by .+)$/m)}`, ""], ["layers", cutTo(a.pick(/^(It helps .+)$/m) ?? "It helps no other goal", 64), ""], a.has(/is completed as soon as it is made/) ? ["done", "It is completed as soon as it is made", "all that belongs to it works"] : OPENS_AGAIN(a, NOTHING_RUNS)]),
  "goal-change": ask(null, "Change the goal", (a) => [["fit", "Its tasks stay what they are", ""], a.has(/^Nobody could read .* is open again if it does not work$/m) ? ["attention", "A part of it could not be read yet", "it is open again if that one does not work"] : OPENS_AGAIN(a, NOTHING_RUNS)]),
  "goal-help": ask(({ out, p }) => (p.no ? `Take the link between these goals away` : "Link these goals"), ({ p }) => (p.no ? "Take the link away" : "Link the goals"), (a) => [["fit", a.p.no ? "One no longer counts for the other" : "One counts for the other from now on", ""], OPENS_AGAIN(a, NOTHING_RUNS)]),
  "goal-reached": ask(({ p, t }) => (p.on ? t.replace(/^Say that (.*) is completed$/, "Say it is completed, $1") : t), null, ({ p, has, out }) => [p.later !== undefined ? ["comment", p.later ? "Its page asks no more" : "Its page asks again", ""] : ["done", p.on ? "It counts as completed" : "Its tasks and parts say whether it is", p.on ? (has(/does not become proven/) ? "nothing tests it, so not proven by itself" : "until a part of it breaks") : ""], ...GOALS_ABOVE({ out }), ["issue", "It closes no task", ""]]),
  "goal-end": ask(null, ({ p }) => (p.again ? "Go on" : "End it"), ({ p }) => [["fit", p.again ? "It is back with your other goals" : "It is no longer one of your goals", ""], ["issue", "It closes no task", ""]]),
  "goal-task": ask(({ out, p }) => (out.name ? `Change its goal to ${out.name}` : "Change its goal"), "Change its goal", [["layers", "Its place on the roadmap stays", ""], NOTHING_RUNS]),
  "goal-place": ask(({ p }) => (p.move === null ? "Change its goal" : p.task === null ? "Move it there" : "Move it and change its goal"), ({ p }) => (p.move === null ? "Change its goal" : p.task === null ? "Move it" : "Move it and change its goal"), [["layers", "The roadmap shows it there at once", ""], LANES_ONLY]),
  "goal-unmake": ask(({ out }) => `Take the goal ${out.name ?? "out"}${out.name ? " out" : ""}`, "Take the goal out", [["fit", "Its story goes with it", ""], ["issue", "Its tasks stay", ""]], ["No Undo", "make the goal again"]),
  "goals-organise": ask("Ask pi to look at your goals", "Ask pi", [["eye", "It proposes, and you decide", "it does alone only what you switched on"]], ["No Undo", "what it spent is spent"]),
  "goals-organise-stop": draftStop("Stop pi's look at your goals", "Stop"),
  "goals-keep": ask(({ p }) => `Confirm ${plural(p.n ?? 0, "change")} to your goals`, ({ p }) => `Confirm ${plural(p.n ?? 0, "change")}`, [["fit", "They count from now on", ""], NOTHING_RUNS]),
  "goals-leave": ask("Not now for what pi proposes", "Not now", [["fit", "No goal changes", ""], ["clock", "pi does not propose it again for a while", ""]], ["No Undo", "ask pi in words for what you want"]),
  "goals-undo": ask(({ p }) => `Take ${p.n === 1 ? "this change" : `these ${p.n ?? ""} changes`} to your goals back`, ({ p }) => (p.n === 1 ? "Take this back" : "Take these back"), [["fit", "The goals are as they were before", ""]], ["No Undo", "change a goal on its own page"]),
  "goals-may": ask(({ p, t }) => `Switch ${p.on ? "on" : "off"} what pi may do alone with goals`, ({ p }) => (p.on ? "Switch on" : "Switch off"), ({ p }) => [["bolt", p.on ? "It does this without asking" : "It asks you first", p.on ? "each has an Undo on Goals" : ""]]),

  // ---- the roadmap and lists
  "roadmap-move": ask(null, ({ t }) => (/^Put/.test(t) ? "Put back" : /^Take/.test(t) ? "Take off" : null), ({ has, said }) => [goalLine(said), has(/over the project's limit/) ? ["attention", "Now then holds more than its limit", ""] : null, ["layers", "The next update starts from here", ""], LANES_ONLY]),
  "roadmap-pin": ask(null, null, [["layers", "No update moves it", "until its pin comes off"], LANES_ONLY]),
  "roadmap-unpin": ask(null, "Take the pin off", [["layers", "The next update may move it", ""]]),
  "roadmap-add": ask(null, null, ({ has }) => [has(/over the project's limit/) ? ["attention", "Now then holds more than its limit", ""] : null, ["layers", "It gets a place on the roadmap", ""], LANES_ONLY]),
  "roadmap-make": ask(({ t }) => t.replace(/^Make an issue on .*? and put it in (\w+) on/, "Make the issue and put it in $1 on"), "Make the issue", [["issue", "It opens on the forge", "with pi-dispatch's own account"], LANES_ONLY], ["No Undo", "it stays open on its forge"]),
  "roadmap-apply": ask(null, null, [["layers", "The tasks move as pi proposes", ""], ["fit", "Goals it proposes stay for you to decide", ""]], ["No Undo", "move a task back yourself"]),
  "roadmap-dismiss": ask(null, "Keep as it is", [["layers", "Nothing moves", ""], ["clock", "The next update may ask again", ""]], ["No Undo", ""]),
  "roadmap-settings": ask(null, "Change", [["layers", "The next update works by them", ""], NOTHING_RUNS]),
  "roadmap-update-now": ask(null, "Update now", [["layers", "pi looks at it once and moves what it may", ""]], ["No Undo", "move a task back yourself"]),
  "roadmap-drive-on": ask(({ out }) => `Let pi start the next task of ${out.payload?.project ?? "the project"} by itself`, "Let pi start", [["play", "It takes the first task in Now", "one that somebody put there"], ["spend", "Each start is paid", "within the project's own limits"]], null, { wide: true }),
  "roadmap-drive-off": ask(({ out }) => `Stop starting tasks of ${out.payload?.project ?? "the project"} by itself`, "Stop starting", [["cancel", "One in line that has not begun is refused", ""], RUNNING_ON], ["No Undo", "you can switch it on again"]),
  "roadmap-drive-stop": ask("Stop starting tasks by itself, in every project", "Stop starting", [["cancel", "Nothing starts until a person resumes it", ""], RUNNING_ON], ["No Undo", "Resume lets it go on"]),
  "roadmap-drive-resume": ask("Resume starting tasks by itself, in every project", "Resume", [["play", "Each project that has it on goes on", "at its next update"], ["spend", "Each start is paid", ""]], ["No Undo", "you can stop it again"], { wide: true }),
  "list-add": ask(null, null, [["layers", "It shows the open tasks of its projects", ""], LANES_ONLY]),
  "list-edit": ask(null, null, [["layers", "Its lanes and pins stay as they are", ""], LANES_ONLY]),
  "list-move": ask(null, ({ t }) => (/^Put/.test(t) ? "Put back" : /^Take/.test(t) ? "Take off" : null), ({ has }) => [has(/over the list's limit/) ? ["attention", "Now then holds more than its limit", ""] : null, ["layers", "Only this list changes", "no project's own roadmap does"], LANES_ONLY]),
  "list-pin": ask(null, null, [["layers", "Nothing moves it on this list", "until its pin comes off"]]),
  "list-unpin": ask(null, "Take the pin off", [["layers", "pi may move it on this list again", ""]]),
  "list-delete": ask(null, "Delete the list", [["layers", "Its lanes, pins and log go with it", ""], ["issue", "No task and no roadmap changes", ""]], ["Undo makes the list again", "its lanes, pins and log do not come back"]),

  // ---- automations
  "automation-add": ask(({ t, body }) => (/^Save/.test(t) ? t : `Save ${t}`), "Save", [["flows", "It starts work by itself from now on", ""], ["spend", "Each run of it is paid", "up to its own limit"]]),
  "automation-delete": ask(({ t }) => t.replace(/, row \d+$/, ""), ({ t }) => t.replace(/, row \d+$/, ""), ({ has }) => [has(/No task of it is in line/) ? RUNNING_ON : ["cancel", "Its tasks in line are cancelled", "what runs now goes on"], has(/become/) ? ["layers", "The rows after it get a new address", ""] : null, has(/questions and approvals/i) ? ["comment", "Questions of later rows end too", ""] : null], ({ undoable }) => (undoable ? null : NO_COPY)),
  "trigger-add": ask("Add this automation", "Add", [["flows", "It starts work by itself from now on", ""], ["spend", "Each run of it is paid", "up to its own limit"]]),
  "trigger-edit": ask(({ t }) => t.replace(/^Edit/, "Change"), "Change", [NEW_JOBS, FILE_COPIES], null, { changed: true }),
  "trigger-delete": ask(null, ({ t }) => t, [["cancel", "Nothing starts it any more", ""], RUNNING_ON], ["No Undo", "add it again from Every detail; its secrets are not in there"]),
  "trigger-environment-edit": ask(null, "Change", [NEW_JOBS, FILE_COPIES], ["Undo puts the old values back", ""], { changed: true }),
  "trigger-run-set": ask(null, setGo, [NEW_JOBS, FILE_COPIES], null, { changed: true }),
  "trigger-put-back": ask(null, setGo, [["rerun", "Its next runs have what it had before", ""]]),
  "trigger-arm": ask(null, setGo, ({ t }) => [["play", /^Arm/.test(t) ? "Its next event starts it, once" : "Its next event starts nothing", ""]]),
  "trigger-name": ask(null, ({ t }) => (/^Call/.test(t) ? "Call" : null), [["tag", "Every page calls it that", ""], ["done", "What it does stays the same", ""]]),
  "trigger-off": ask(null, null, ({ has }) => [has(/ the triggers of before until upgraded/) ? ["attention", "An older machine goes on starting it", "until it is upgraded and restarted"] : ["cancel", "Nothing starts it any more", has(/one of an earlier release does not read the switch/) ? "but for a machine of an earlier release" : ""], ["running", "Jobs in line and their questions go on", ""], has(/needs? it switched there too/) ? FILE_COPIES : null]),
  "trigger-on": ask(null, null, ({ has }) => [["play", "It starts work again from now on", "what happened while it was off starts nothing"], has(/needs? it switched there too/) ? FILE_COPIES : null]),
  "trigger-fire": ask(({ t }) => (/^Fire /.test(t) ? t.replace(/^Fire (.*?),? (?:now, )?once.*$/, "Run $1 now") : "Run it now"), "Run now", (a) => [MAYBE_TWICE(a), ["play", "It runs once, now", ""], ["clock", "Its own schedule stays", ""]], ["No Undo", "Cancel stops it"]),
  "trigger-fire-elsewhere": ask(({ t }) => t.replace(/^Fire (.*?),? once.*$/, "Run $1 now"), "Run now", (a) => [MAYBE_TWICE(a), ["fleet", `It runs once, on ${a.p.host ?? a.host}`, "the machine that has the folder"], ["clock", "Its own schedule stays", ""]], ["No Undo", "Cancel stops it"]),
  "trigger-follow-up": ask(null, ({ t }) => /^(Turn follow-ups \w+|Put \w+ back|Back to shadow)/.exec(t)?.[0] ?? "Change", ({ t }) => [/ on /.test(t) ? ["rerun", "pi goes on when a change goes red", "or when it can't merge any more"] : ["cancel", "pi no longer goes on by itself", ""], ["clock", "It counts for changes from now on", ""]]),
  "triggers-copy": ask(({ body, host, p }) => `Replace the automations of ${host} with those of ${p.from ?? "the other machine"}`, "Replace the automations", ({ has }) => [["fleet", "They count there once it has read them", ""], ["layers", has(/has no triggers file yet/) ? "It is the first file there" : "It keeps its own file beside the new one", ""]], ["Undo puts its own file back", ""]),
  "triggers-put-back": ask(({ host }) => `Put the automations of ${host} back`, "Put back", [["fleet", "It uses the file it had before", ""], ["done", "Only where nobody changed it since", ""]], ["No Undo", "you can copy them again"]),
  "plan-credit-use": ask(({ t }) => t.replace(/ when the plan is full$/, ""), ({ plan }) => (plan.on ? "Use the credit" : null), ({ plan }) => (plan.on === null ? [["spend", "What everyone set for the credit counts for it", ""]] : plan.on ? [["spend", "Only once its plan is full", "and never past what is left of the credit"]] : [["spend", "Its jobs never use the credit", "on a full plan they take the next login, or your bill where you allowed it, or they wait"]]), null, { wide: true }),
  "login-group": ask(null, ({ plan }) => (plan.op === "new" ? "Make the group" : plan.op === "delete" ? "Delete the group" : "Change the group"), ({ plan, has }) => (plan.op === "delete" ? [["done", "Nothing uses it", "so no job changes"]] : [
    has(/no login left then/m) ? ["attention", "Some work has no login left then", "its jobs are refused before they start"] : null,
    ["spend", plan.uses.length === 0 ? "No plan pays more or less yet" : "Its plans pay for the work that uses it", plan.uses.length === 0 ? "nothing uses it" : ""],
    ["running", "What runs now stays on the login it has", ""],
  ])),
  "login-choose": ask(({ t }) => t.replace(/^Run (.*) on ((?:only |the group )?\S+)$/, "Use $2 for the jobs of $1"), ({ plan }) => (plan.login === null ? null : `Use ${choiceSaid(plan.login)}`), ({ plan, has }) => [has(/^No machine that runs now says it has/m) ? ["attention", "No machine that runs now has that login", "its jobs wait, and may be refused after ten minutes"] : null, ["spend", plan.login === null ? "The default login's plan pays again" : choiceParts(plan.login).group !== null ? "The plans of that group pay for them" : "That login's plan pays for them", ""], choiceParts(plan.login).only ? ["shield", "No other login pays for them", "when its plan is full, they wait"] : choiceParts(plan.login).group !== null ? ["shield", "No login outside it pays for them", ""] : null, has(/chose a login that this leaves out/m) ? ["attention", "Some automations chose another login", "their jobs are refused until that is changed"] : null, ["running", "What runs now stays on the login it has", ""]]),
  "learned-later": ask("Not now for this pattern", "Not now", [["clock", "Nobody sees it for 30 days", ""], ["done", "Nothing else changes", ""]]),

  // ---- starters and residents
  "starter-apply": ask(null, null, ({ has }) => [["flows", "Its automations come with it", ""], has(/can spend from its first start/) ? ["spend", "They may spend from the start", "each run up to its own limit"] : null, has(/Left out/) ? ["minus", "Some of it is left out", "Every detail says what and why"] : null]),
  "starter-undo": ask(({ t }) => t, "Undo", ({ has }) => [["flows", "Its automations go again", ""], has(/cancels the tasks? in line/) ? ["cancel", "Its tasks in line are cancelled", "what runs now goes on"] : null, has(/folder and its pages stay/) ? ["folder", "The folders and pages of its desk stay", ""] : null]),
  "starter-upgrade": ask(null, null, ({ has }) => [has(/keeps/) ? ["edit", "What you changed yourself stays", ""] : ["layers", "Its files and automations are replaced", ""], ["done", "It uses the answers you gave before", ""]]),
  "starter-rollback": ask(null, null, ({ has }) => [["layers", "Its files and automations go back", ""], has(/you (e|c)|kept your change/) ? ["edit", "What you changed yourself stays", ""] : null], null),
  "resident-add": ask(null, null, ({ has }) => [has(/ would be refused as /) ? ["attention", "It would be refused as it is", "Every detail says why"] : ["play", "It starts at once and stays on", ""], ["spend", "It may spend up to its limit each day", ""]]),
  "resident-edit": ask(null, null, ({ has }) => [["rerun", "It starts anew with what you changed", ""], has(/^A day at most: /m) ? null : ["spend", "Its limit for the day still holds", ""]], null, { changed: true }),
  "resident-delete": ask(({ plan, t }) => (plan.name ? `Delete ${plan.name}` : t), ({ plan, label }) => (plan.name ? `Delete ${plan.name}` : label), ({ has }) => [["cancel", "It stops within moments", "its folder and its pages stay"], has(/restart in a new segment/) ? ["flows", "The others it talks to start anew", ""] : null, has(/open question/) ? ["comment", "Its open questions are withdrawn", ""] : null]),
  "resident-pause": ask(({ out }) => `Pause ${out.target}`, null, [["pause", "It stops within moments", ""], ["spend", "It spends nothing while it is paused", ""]]),
  "resident-resume": ask(({ out }) => `Resume ${out.target}`, null, ({ has }) => [has(/crash loop/) ? ["attention", "It was stopped since it kept failing", ""] : null, ["play", "It starts again as it is set now", ""], ["spend", "It may spend up to its limit each day", ""]]),
  "resident-restart": ask(({ out }) => `Restart ${out.target}`, null, [["rerun", "It stops and starts again as it is set now", ""], ["spend", "Its limit for the day still holds", ""]], ["No Undo", ""]),
  "resident-message": ask(({ p }) => `Send this to ${p.name}`, ({ p }) => `Send to ${p.name}`, ({ has }) => [["comment", "It gets one answer", "which shows up on its page"], has(/so its answer spends nothing/) ? ["spend", "Its answer pays nothing", ""] : ["spend", "Its limit for the day pays for the answer", ""]], ["Withdraw takes it back", "until it has read it"]),
  "resident-message-withdraw": ask(({ p }) => `Withdraw your message to ${p.name}`, null, [["comment", "It has not read it yet", "what it did read can't be taken back"]], ["No Undo", "send it again if you still mean it"]),
  "resident-log-read": ask(({ p }) => `Read the log of ${p.input?.name ?? "it"}`, null, [["terminal", "The last 100 lines, from its own machine", ""]], READS),
  "fleet-chat-declare": ask(null, null, [["comment", "Ask pi answers on every page", ""], ["spend", "It may spend up to its limit each day", ""]]),
  "portfolio-manager-setup": ask(null, "Set up", ({ pick }) => [["clock", "It looks at your projects on a schedule", ""], ["layers", "It writes a plan, and you decide", ""]], ["No Undo", "delete its schedule on this page"]),

  // ---- dispatchers and watching
  "dispatcher-pause": ask(null, null, [["pause", "New events are only written down", "none is picked up later"], ["running", "What it decides on now is finished", ""]], ["No Undo", "Resume lets it go on"]),
  "dispatcher-resume": ask(null, null, [["play", "It decides on new events again", "what came in while paused stays paused"]], ["No Undo", "you can pause it again"]),
  "dispatcher-set": setAsk,
  "dispatcher-start-mark": ask(({ p, t }) => `Mark this start of ${p.name} ${p.word ?? "right"}`, ({ p }) => `Mark ${p.word ?? "right"}`, [["done", "It counts for whether it may start by itself", ""], NOTHING_RUNS], null),
  "dispatcher-start-off": ask(({ p }) => `Put ${p.name} back in shadow`, null, [["eye", "It only writes down what it would start", ""], RUNNING_ON], ["No Undo", "it has to earn it again"]),
  "dispatcher-start-on": ask(null, ({ p }) => `Let it start ${p.name}`, ({ p }) => [["play", `It starts by itself, at most ${p.perDay ?? "a few"} a day`, ""], ["shield", "Each start is looked at again first", ""]], ["No Undo", "you can put it back in shadow"], { wide: true }),
  "dispatcher-starts-stop": ask("Stop every start by a learning automation", null, [["cancel", "None starts a job until a person resumes it", ""], RUNNING_ON], ["No Undo", "Resume lets them go on"]),
  "dispatcher-starts-resume": ask("Let learning automations start again", "Let them start again", [["play", "Each starts what it may", "what was asked meanwhile is not started"]], ["No Undo", "you can stop them again"], { wide: true }),
  "dispatcher-proposal-dismiss": ask(({ p }) => `Not now for what ${p.id} proposes`, "Not now", [["clock", "It does not propose this again for 30 days", ""]], ["No Undo", ""]),
  "workflow-pause": ask(({ p }) => `Pause this workflow of ${p.id}`, "Pause this workflow", [["pause", "Nothing wakes it until you resume it", ""], ["done", "What it did and spent is kept", ""]]),
  "workflow-resume": ask(({ p }) => `Resume this workflow of ${p.id}`, "Resume this workflow", [["play", "It goes on with its next step", ""]]),
  "workflow-cancel": ask(({ p }) => `Cancel this workflow of ${p.id}`, "Cancel this workflow", [["cancel", "No further step starts", ""], ["runs", "The records of its steps stay", ""]], ["No Undo", "a new event starts a new one"]),
  "health-set": setAsk, "watch-set": setAsk, "watch-source-set": setAsk, "watch-rule-set": setAsk,
  "answer-rule-set": ask((a) => (letsDraft(a) ? "Let pi draft answers" : a.t), (a) => (letsDraft(a) ? "Let it draft" : setGo(a)), (a) => (letsDraft(a) ? [["comment", "pi asks", "and the task waits"], ["edit", "It writes a draft", `$${a.pick(/up to \$([\d.]+) each/) ?? "?"} at most`], ["done", "You send it", "or write your own"]] : fileSet(a))),
  "main-set": ask(null, ({ t }) => t, (a) => (/^Delete/.test(a.t) ? [["eye", "The main branch is tested no more", ""]] : [["eye", "The main branch is tested after a merge", "one that touches the files it looks at"], ["attention", "pi merges nothing there while it fails", ""]])),
  "main-test": ask(({ plan, label }) => (/^Read/.test(label) ? `Read the checks of main in ${shortRepo(plan.repo)} again` : `Test main of ${shortRepo(plan.repo)} now`), ({ label }) => (/^Read/.test(label) ? null : "Test now"), [["eye", "Its state here is new once that is done", ""], ["pr", "No merge waits for this", ""]], ({ label }) => (/^Read/.test(label) ? READS : ["No Undo", "what it spent is spent"])),
  "main-let-go": ask(({ plan, t }) => (plan.on === false ? t : `Let merges go on in ${shortRepo(plan.repo)} though main is red`), ({ plan }) => (plan.on === false ? null : "Let merges go on"), ({ plan }) => (plan.on === false ? [["hourglass", "Merges wait until main is green", ""]] : [["pr", "Changes that wait are merged in their order", ""], ["attention", "main stays red until it is fixed", "merges wait again at its next failure"]]), null, { wide: true }),
  "board-adopt": boardAsk([["layers", "It takes the place of the board you have", ""], ["done", "The old one is kept", ""]]),
  "board-clear": boardAsk([["layers", "Everything on it goes", "the proposals too"], ["done", "Older versions stay", ""]]),
  "board-freeze": boardAsk([["pause", "pi can't change it until you unfreeze it", ""]]),
  "board-unfreeze": boardAsk([["play", "pi may propose a new one again", "you still decide on each"]]),
  "board-revert": ask(null, ({ t }) => t.replace(/ of .*$/, ""), [["layers", "It takes the place of the board you have", ""], ["done", "The one you have now is kept", ""]]),

  // ---- merging
  "merge-grant-on": ask(({ plan, t }) => `Let pi merge by itself for ${plan.of ?? "it"}`, "Let pi merge", ({ has }) => [["pr", "A small change with green checks goes in", "within the paths and sizes of its grant"], ["shield", "What you keep for a person still waits", ""]], ["No Undo", "you can stop it at any time; a merge itself can only be reverted"], { wide: true, name: "of" }),
  "merge-grant-shadow": ask(({ plan }) => `Stop merging by itself for ${plan.of ?? "it"}`, "Stop merging", [["eye", "It only writes down what it would merge", ""], ["pr", "What it merged stays merged", ""]], ["No Undo", "you can turn it on again, once its record is good enough"]),
  "merge-grant-person": ask(({ plan }) => `Leave changes in ${plan.folder} to a person`, "Leave to a person", [["pr", "pi no longer merges what touches it", "it may still change the files"], ["attention", "Its record for merging starts again", ""]], ["No Undo", "take it out of the file by hand"]),
  "merge-floor-add": ask(({ plan }) => `Leave ${plan.path} to a person, in every project`, "Leave to a person", [["pr", "Nothing merges by itself that touches it", ""], ["edit", "pi proposes such a change, you add it", ""]], ["No Undo", "take it out of the file by hand"]),
  "merge-gate-stop": ask("Stop all merging", null, [["pr", "Nothing merges by itself, in any project", ""], ["done", "People can still merge on the forge", ""]], ["No Undo", "Resume lets it go on"]),
  "merge-gate-resume": ask("Resume merging", null, [["pr", "What may merge by itself does so again", ""], ["shield", "Each still has to meet its rules", ""]], ["No Undo", "you can stop it again"], { wide: true }),

  // ---- projects
  "project-add": ask(({ plan }) => `Add the project ${plan.added?.name ?? plan.added?.id ?? ""}`.trim(), "Add the project", [["folder", "Its repositories count for it from now on", ""], NOTHING_RUNS]),
  "project-edit": ask(({ plan, t }) => (plan.after?.id ? `Change the project ${plan.after.name ?? plan.after.id}` : t), "Change the project", (a) => {
    const [come, go] = [a.said.match(/^(?:\S+(?:, \S+)*) joins? the project\b/m)?.[0].split(", ").length ?? 0, a.said.match(/^(?:\S+(?:, \S+)*) leaves? the project\b/m)?.[0].split(", ").length ?? 0];
    const weighs = [joins(a.said), ...movesWith(a, come + go === 1 ? {} : { gains: "what joins", loses: "what leaves" }), a.has(/follow-ups are on again/i) ? ["rerun", "pi goes on by itself again there", "when a change goes red"] : null, renamed(a.plan)].filter(Boolean);
    return [...within(weighs), ["folder", "New runs count by it", "old ones stay as they are"]];
  }),
  "project-delete": ask(({ plan }) => `Delete the project ${plan.deleted ?? ""}`.trim(), "Delete the project", (a) => within([["issue", "Its repositories, tasks and runs stay", ""], ...movesWith(a, { loses: "its repositories" }), a.has(/Follow-ups are on again/) ? ["rerun", "pi goes on by itself again there", "the project had switched that off"] : null].filter(Boolean)), NO_COPY),
  "project-bundle-set": ask(({ p }) => `Give the jobs of ${p.project} its secrets`, "Give its secrets", ({ has }) => [["key", "Every job of the project can use them", has(/from a fork/) ? "a change from a fork too" : ""]], null, { wide: true }),
  "project-bundle-unset": ask(({ p }) => `Take the secrets away from the jobs of ${p.project}`, "Take the secrets away", [["key", "Its next jobs start without them", ""], ["done", "The secrets themselves stay where they are", ""]]),
  "project-custom-views": ask(null, null, ({ t }) => [["eye", / on for /.test(t) ? "Pages pi made may be views here" : "Views that are a page show nothing", ""], ["shield", "Such a page gets the numbers, and no more", ""]].slice(0, / on for /.test(t) ? 2 : 1)),
  "project-fix-drafts": ask(null, null, ({ t }) => [["edit", / on for /.test(t) ? "pi may draft a fix for its questions" : "pi drafts no fix for its questions", / on for /.test(t) ? "only when a person asks for one" : ""], RUNNING_ON]),
  "project-follow-ups": ask(null, ({ t }) => /^Turn follow-ups \w+/.exec(t)?.[0] ?? "Change", ({ plan }) => [plan.on ? ["rerun", "pi goes on when a change goes red", "or when it can't merge any more"] : ["cancel", "pi no longer goes on by itself", ""], ["clock", "It counts for changes from now on", ""]]),
  "project-merge-shadow": ask(null, ({ plan, label }) => (plan.shadow ? "Keep for a person" : null), ({ plan }) => [["shield", plan.shadow ? "Only a person can stop merging that way" : "pi may stop merging by itself there", ""], NOTHING_RUNS]),
  "project-model-relay": ask(null, ({ t }) => /^(Put the model key|Use the model relay)/.exec(t)?.[0] ?? "Change", ({ t }) => (/^Put/.test(t) ? [["key", "Its new jobs hold the key themselves", ""], ["layers", "None of them waits for a place", ""]] : [["shield", "Its new jobs never see the key", ""], ["hourglass", "They may wait for a place", ""]])),
  "project-repair": ask(null, ({ t }) => /^\w+/.exec(t)?.[0] ?? "Count", [["fit", "It counts from this week on", "weeks that are closed stay"], NOTHING_RUNS]),
  "project-task-kinds": ask(null, ({ t }) => /^\w+/.exec(t)?.[0] ?? "Count", [["tag", "The first rule that fits a task counts", ""], NOTHING_RUNS]),
  "project-view-adopt": ask(({ t }) => t.replace(/, made .*$/, ""), ({ t }) => (/^Replace/.test(t) ? "Replace" : "Adopt"), [["eye", "Everybody sees it in the project", ""], NOTHING_RUNS]),
  "project-view-delete": ask(({ t }) => t.replace(/, made .*$/, ""), "Delete the view", ({ p }) => [["issue", "No task changes", ""], p.wasDefault ? ["eye", "The project opens with its own view again", ""] : null], ["Undo makes it again", "as yours"]),
  "project-view-default": ask(null, ({ t }) => t, [["eye", "It opens so for everybody", "each can still pick another view"]]),
  "roadmap-view": ask(null, null, [["eye", "It opens so for everybody", ""], LANES_ONLY]),
  "project-view-dismiss": ask(({ t }) => t.replace(/, made .*$/, ""), "Dismiss", [["eye", "The project's views stay as they are", ""]], ["No Undo", "it may be proposed again"]),
  "project-view-propose": ask(null, "Propose the view", [["eye", "A person decides whether it stays", ""]], ["No Undo", "it can be dismissed on its page"]),
  "project-view-repository": ask(({ p }) => `Take views from ${shortRepo(p.repository ?? "the repository")} too`.replace(/ from the repository too$/, " from this console alone"), ({ p }) => (p.repository ? "Take views" : "Take views"), ({ p }) => [["eye", p.repository ? "Whoever may merge there can add a view" : "A repository adds none any more", ""]]),
  "project-view-set": ask(({ t }) => t.replace(/, made .*$/, ""), ({ t }) => /^\w+(?: the view)?/.exec(t)?.[0] ?? "Save", [["eye", "Everybody sees it in the project", ""], NOTHING_RUNS]),
  "part-save": ask(null, ({ t }) => /^\w+(?: the part)?/.exec(t)?.[0] ?? "Save", ({ has }) => [["fit", "It is followed from this week on", ""], has(/test of main checks/) ? ["eye", "A test of main says whether it works", ""] : null, NOTHING_RUNS]),
  "part-remove": ask(null, null, [["fit", "Weeks that are closed keep it", ""], ["eye", "The test of main no longer asks about it", ""]], ["Undo brings it back", "with its history"]),
  "part-mark": ask(({ t, plan }) => (plan.on ? t.replace(/ of (\S+) as working$/, " as working") : t), ({ plan }) => (plan.on ? "Mark as working" : null), ({ plan }) => [["done", plan.on ? "It shows Works, and that you said so" : "It shows what the tests say", ""], NOTHING_RUNS]),
  "parts-add": ask(null, ({ plan }) => `Add ${plan.names?.length ?? ""} parts`.replace("  ", " "), [["fit", "They are followed from this week on", ""], NOTHING_RUNS]),
  "parts-remove": ask(null, "Take out", [["fit", "Weeks that are closed keep them", ""], NOTHING_RUNS], ["No Undo", "add them again"]),
  "parts-draft": ask(null, "Let pi propose", [["folder", "It reads the names of folders and labels", ""], ["done", "Nothing is added until you say so", ""]], ["No Undo", "what it spent is spent"]),
  "parts-draft-stop": draftStop("Stop pi's proposal", "Stop"),
  "council-settings": councilAsk, "council-mandate": councilAsk, "council-narrow": councilAsk, "council-notes": councilAsk, "council-undo": councilAsk,
  "council-decide-on": ask(null, "Let the council decide", [["comment", "It answers for you when all of it agrees", "within what it may decide"], ["shield", "Security and more money stay yours", ""]], null, { wide: true }),
  "council-decide-off": ask(null, "Put back in shadow", [["comment", "Every request comes to you again", ""], ["done", "What it settled stands", ""]], ["No Undo", "it has to earn it again"]),

  // ---- money and limits
  "limit-add": ask(({ plan }) => `Add a limit for ${plan.entry?.scope ?? "this"}`, "Add a limit", (a) => [limitLine(a.plan.entry), NEW_JOBS]),
  "limit-edit": ask(({ plan }) => `Change the limit of ${plan.entry?.scope ?? plan.before?.scope ?? "this"}`, "Change the limit", ({ has, plan }) => [liftLine(plan.before, plan.entry), has(/starts a new count/) ? ["attention", "It starts to count from nothing", "it is for something else than before"] : null, limitLine(plan.entry), NEW_JOBS], null, { change: ({ plan }) => limitChange(plan.before, plan.entry) }),
  "limit-delete": ask(({ pick }) => `Delete the limit of ${pick(/row \d+: (?:project:)?(\S+)/) ?? "this"}`, "Delete the limit", ({ pick }) => [["attention", `It lifts ${limitText(limitOf(pick)) ?? "what the limit held"}`, "from the next job on"], ["spend", "Every other limit that counts them still holds", ""]], NO_COPY),
  "pause-windows": ask("Replace the quiet hours", "Replace the quiet hours", [["clock", "Nothing starts in the new hours", ""], RUNNING_ON]),
  "pause-window-add": ask("Add these quiet hours", "Add these quiet hours", (a) => [quietLine(a.plan.entry), RUNNING_ON]),
  "pause-window-edit": ask("Change these quiet hours", "Change these quiet hours", (a) => [quietLine(a.plan.entry), RUNNING_ON]),
  "pause-window-delete": ask("Delete these quiet hours", "Delete these quiet hours", [["play", "Jobs may start in them again", ""]], NO_COPY),
  "priorities-set": ask("Set this split of the budget", "Set this split", [["spend", "Each project gets its share from now on", ""], RUNNING_ON]),
  "allocation-revert": ask(({ t }) => t.replace(/^Revert the allocation to row (\d+).*$/, "Go back to split $1 of the budget"), "Go back", [["spend", "Every machine uses it from its next job", ""]], ["No Undo", "you can go back to another split"]),
  "envelope-set": ask("Change the limits around the split", "Change the limits", [["spend", "Every machine splits the budget by them", ""], ["attention", "A machine with another copy stops the split", ""]]),
  "envelope-rebase": ask(({ plan }) => (plan.own ? "Set the limits of this machine as the ones to use" : "Set these limits as the ones to use"), "Set the limits", [["spend", "The budget's split stays as it is now", ""], ["fleet", "Other machines have to have the same", ""]], ["Undo puts the old ones back", ""]),
  "split-remove": ask(null, "Remove the split", [["spend", "No project is held to a share any more", "every other limit stays"], ["runs", "The history of it stays", ""]], ["No Undo", "make a new one"]),
  "dollar-counter-restore": ask(null, "Raise", [["spend", "Less of the limit is left after this", "it is what the machines say was spent"], ["done", "It is only ever raised", ""]], ["No Undo", ""]),
  "plan-save": ask(null, ({ t }) => /^\w+/.exec(t)?.[0] ?? "Save", [["spend", "Runs on it no longer count as paid", "old ones too"], ["done", "It signs in to nothing", ""]]),
  "plan-remove": ask(null, null, [["spend", "Runs on it count by their own price again", "old ones too"]]),

  // ---- models and logins
  "model-role-edit": ask(({ t }) => t.replace(/^(\w+) model role (?:\S+\/)?(\S+)$/, "$1 the models of $2"), ({ t }) => /^\w+/.exec(t)?.[0] ?? "Set", ({ has, pick, p }) => [typeof p.body?.model === "string" ? ["config", `Its first model is ${p.body.model}`, ""] : null, has(/refuses \d+ jobs? in line/) ? ["attention", `${plural(Number(pick(/refuses (\d+) jobs? in line/)), "job")} in line would be refused`, "Every detail says why"] : has(/is refused \(/) ? ["attention", "Some jobs would be refused", "Every detail says why"] : null, NEW_JOBS, ["running", "A run that stopped goes on with its model", ""]], ["Undo puts the old models back", ""]),
  "model-pool-edit": ask(({ t, plan }) => (plan.op === "restore" ? "Put the pools back as they were" : plan.name ? `${POOL_VERBS[plan.op] ?? "Change"} the pool ${plan.name}` : t), ({ plan }) => (plan.op === "restore" ? "Put the pools back" : `${POOL_VERBS[plan.op] ?? "Change"} the pool`), [NEW_JOBS, FILE_COPIES]),
  "model-agent-edit": ask(({ plan }) => (plan.op === "restore" ? `Put back what ran the models of ${plan.company}` : `Use ${plan.label} for the models of ${plan.company}`), ({ plan }) => (plan.op === "restore" ? "Put it back" : `Use ${plan.label}`), ({ plan }) => [plan.stops > 0 ? ["attention", `${plural(plan.stops, "automation")} would start nothing`, plan.nowhere ? "No machine can run it now" : "Every detail says why"] : null, NEW_JOBS, FILE_COPIES]),
  "model-pool-check": ask(({ t }) => t.replace(/, \d+ .*$/, ""), "Check", [["eye", "One small call to each model", ""], ["done", "Nothing is changed by it", ""]], ["No Undo", "what it spent is spent"]),
  "model-checks-save": ask("Save what doctor asks about models", "Save", [["eye", "It asks once a day, on this machine", ""], ["done", "It changes no model by itself", ""]]),
  "host-auth-add": ask(({ t }) => t.replace(/, signed out$/, ""), "Add", [["key", "It is signed out until you sign it in", ""], ["done", "No work uses it yet", ""]]),
  "host-auth-edit": ask(({ plan }) => `Change how people see ${plan.connection ?? "it"}`, "Change", [["tag", "Only its name and its plan's name change", ""], ["done", "No job changes login by it", ""]]),
  "host-auth-remove": ask(null, "Take off", ({ has }) => [has(/Nothing names it/) ? ["key", "Nothing uses it", "to use it again, add it and sign it in"] : ["attention", "Something still names it", "Every detail says what"]], ["No Undo", ""]),
  "host-auth-link": ask(({ t }) => t.replace(/ in the connections file of /, " as a login for "), "Name", [["key", "It stays signed in on its own machine", ""], ["done", "No work changes login by it", ""]]),
  "host-auth-unlink": ask(({ input, host }) => `Take ${input.connection ?? "the login"} out for ${host}`, "Take out", [["key", "It stays signed in on its own machine", ""], ["running", "Its jobs there go on elsewhere", ""]]),
  "host-auth-default": ask(null, "Make the default", ({ has, plan }) => [has(/not signed in/) ? ["attention", "It is signed out, so work waits until it is not", ""] : null, ["key", "Work that chose no login uses it from now on", ""], ["running", "What runs now stays on the login it has", ""]], null),
  "host-auth-next": ask(({ out, has }) => (/^New jobs/.test(String(out.summary?.[0])) ? "Use the next login when one is full" : "Take the list of next logins away"), ({ out }) => (/^New jobs/.test(String(out.summary?.[0])) ? "Use the next login" : "Take the list away"), ({ out }) => (/^New jobs/.test(String(out.summary?.[0])) ? [["key", "New jobs go to the next one in your order", ""], ["shield", "You say that the terms of the plans allow it", ""]] : [["hourglass", "New jobs wait when their login is full", ""]]), null, { wide: true }),
  "host-auth-extra": ask(({ plan, pick }) => `Allow a job on ${plan.connection ?? "it"} to pay beside its plan`, "Allow", ({ plan }) => [["spend", `At most $${dollars(plan.after)} a job`, "from the credits you bought there"], ["attention", "A job with a higher limit does not start on it", ""]], null, { wide: true }),
  "host-auth-extra-stop": ask(({ plan }) => `Stop jobs on ${plan.connection ?? "it"} from paying beside the plan`, "Stop", [["spend", "Its jobs use the plan alone", ""], ["attention", "A long run on it may end", "its login is not renewed after this"]], ["No Undo", "allow it again"]),
  "host-auth-credit": ask(({ plan }) => `Use the credit that comes with ${plan.connection ?? "it"}`, "Use the credit", ({ plan }) => [["spend", `Up to $${plan.after?.usd ?? "its amount"} a month`, "only while the plan is full"], plan.after?.usedBy === "marked" ? ["flows", "Only for the automations you allow it", ""] : ["flows", "For every automation with a dollar limit of its own", "one can turn it off for itself"]], null, { wide: true }),
  "host-auth-credit-stop": ask(({ plan }) => `Stop using the credit of ${plan.connection ?? "it"}`, "Stop using", [["hourglass", "New work waits when its plan is full", "or takes another login where you allowed that"], ["running", "A job that uses it now goes on with it", ""]], ["No Undo", "use it again whenever you like"]),
  "host-auth-credit-count": ask(({ plan, t }) => `Set what was spent of the credit of ${plan.connection ?? "it"}`, "Set", [["spend", "What is left counts from there", ""], ["attention", "Too low a number spends past the credit", "take it from the provider's own page"]], ["No Undo", "set it again"]),
  "host-auth-login": ask(null, "Sign in", [["key", "This page shows the provider's own sign-in", ""], ["shield", "What you type is opened on that machine alone", ""], ["hourglass", "It stops after 5 minutes", ""]], ["No Undo", "sign it out again"]),
  "host-auth-logout": ask(null, "Sign out", [["hourglass", "Jobs that need it wait", "until somebody signs it in"]], ["No Undo", "signing in again is a new sign-in"]),
  "host-auth-usage": ask(null, "Read usage", [["eye", "Its machine asks the provider now", ""], NOTHING_RUNS], READS),
  "host-auth-trial": ask(({ out }) => `Let one job try whether ${out.payload?.connection ?? "it"} has room again`, "Let one try", [["key", "When its limit resets is not known", ""], ["done", "It starts no job by itself", ""]], ["No Undo", ""]),
  "host-mcp-login": ask(null, "Sign in", [["key", "You sign in on the server's own page", ""], ["shield", "Jobs act as the account you use there", ""]], ["No Undo", "sign out again"]),
  "host-mcp-logout": ask(null, "Sign out", [["cancel", "Jobs that use it stop before they start", "until somebody signs in"], ["running", "One that runs keeps it until it ends", ""]], ["No Undo", "signing in again is a new sign-in"]),
  "host-agent-login": ask(null, "Sign in", [["key", "You sign in at Google, in a new tab", ""], ["spend", "Its jobs draw from that account's plan", ""]], ["No Undo", "sign out again"]),
  "host-agent-logout": ask(null, "Sign out", [["cancel", "No job starts with it there", "until somebody signs in"], ["running", "One at work goes on with it", "until it ends"]], ["No Undo", "signing in again is a new sign-in"]),

  // ---- machines
  "fleet-pause": ask("Pause everything", null, [["pause", "Nothing new starts, on any machine", ""], RUNNING_ON], ["No Undo", "Resume lets it go on"]),
  "fleet-resume": ask("Resume everything", "Resume everything", ({ has }) => [["play", "Jobs in line start again", "and may spend, each up to its limit"], has(/could not be read|did not answer/) ? ["attention", "How many wait is not known", "the machines did not all answer"] : null]),
  "fleet-resume-deployment": ask("Resume every job of this deployment", "Resume every job", [["play", "Jobs in line start again", "and may spend, each up to its limit"], ["attention", "This console looks at another store than they do", ""]]),
  "queue-pause": ask(({ p }) => `Pause the line ${p.queue}`, "Pause the line", [["pause", "Nothing new starts from it", ""], ["fleet", "Everything else goes on", ""]], ["No Undo", "Resume lets it go on"]),
  "queue-resume": ask(({ p }) => `Resume the line ${p.queue}`, "Resume the line", [["play", "Its jobs start again", "and may spend, each up to its limit"]], ["No Undo", "you can pause it again"]),
  "fault-try": ask(null, null, [["play", "The first in line runs, for real", ""], ["hourglass", "The others wait to see how it goes", ""]], ["No Undo", ""]),
  "fault-go-on": ask(({ host, t }) => t.replace(/^Start jobs on (\S+) again$/, "Let jobs go on at $1"), null, [["play", "They start in their old order", "each up to its own limit"], ["attention", "The same fault stops them again", ""]], ["No Undo", ""]),
  "notify-off": ask(null, null, [["bell", "No machine runs its script for it", "what happens meanwhile is not told later"], ["done", "Home still shows it", ""]]),
  "notify-on": ask(null, null, [["bell", "Each machine with a script for it tells you", "from now on"]]),
  "host-restart": ask(({ host }) => `Restart the worker on ${host}`, "Restart the worker", ({ pick, has }) => [has(/interrupt|does not wait|at once/) && !has(/waits up to/) ? ["attention", "A run at work may be cut off", ""] : ["hourglass", `It waits for its jobs${pick(/waits up to (\d+) minutes/) ? `, up to ${pick(/waits up to (\d+) minutes/)} minutes` : ""}`, has(/restarts anyway/) ? "what still runs then is cut off" : ""], ["fleet", "Other machines go on", ""]], ["No Undo", "it comes back by itself"]),
  "receiver-restart": ask(null, null, [["bell", "An event from a forge may be missed for a moment", ""], RUNNING_ON], ["No Undo", "it comes back by itself"]),
  "console-restart": ask(null, "Restart this console", [["eye", "Open pages lose it for a moment", ""], ["running", "No job is touched", ""]], ["No Undo", "it comes back by itself"]),
  "egress-start": ask(null, null, [["globe", "Jobs there can reach their addresses again", ""]], ["No Undo", ""]),
  "host-doctor": ask(null, null, [["doctor", "It looks at the whole machine", "its page shows what it finds"]], READS),
  "host-canary": ask(({ t, input }) => `Try ${input.model ?? "the model"} for ${input.role ?? "its work"} on old runs`, "Try", [["runs", "It does two finished runs over", "and shows how they compare"], ["pause", "Nothing else starts while it runs", "on any machine"]], ["No Undo", "what it spent is spent"]),
  "host-backup": ask(null, "Back up now", ({ has, input }) => [input.jobs !== undefined && input.jobs !== "drain" ? ["attention", "Jobs that run now are cut off", ""] : null, ["layers", "The machine's own backup runs", "its page says how it ended"], has(/stops the worker/) ? ["pause", "It stops there meanwhile, and starts again", "it waits for the jobs that run"] : null], ["No Undo", ""]),
  "host-restore": ask(null, null, ({ has }) => [["layers", "It goes back to that moment", has(/Valkey volume too/) ? "the jobs in line and what was counted too" : ""], ["pause", "The machine stops meanwhile, and starts again", ""], has(/fire again|Fires? again/i) ? ["attention", "Some automations may start once more", ""] : null], ["No Undo", ""]),
  "host-upgrade": ask(null, null, (a) => [["layers", "Its worker installs exactly that release", ""], ["hourglass", "It waits for its jobs, then starts again", a.pick(/or after (\d+) minutes/) ? `after ${a.pick(/or after (\d+) minutes/)} minutes it does so anyway` : ""]]),
  "host-import-pi": ask(null, "Import", [["layers", "Jobs there get the machine's own pi packages", ""], ["shield", "No login or key is copied", ""]], ["No Undo", "take one out in the overlay folder"]),
  "host-pi-update": ask(null, null, [["terminal", "Only the pi you use on that machine", ""], ["running", "No job changes", "each runs the pi of its own image"]], ["No Undo", ""]),
  "host-leftover-remove": ask(null, "Remove", [["box", "No running job holds them", "what still runs inside is stopped"], ["running", "A container of a running job stays", ""]], ["No Undo", ""]),
  "host-disk-clean": ask(null, "Clean up", ({ has, pick }) => [["layers", "Old images and files go", "a job pulls or builds again what it needs"], has(/kept sandboxes? go/) ? ["terminal", `${pick(/(\d+) kept sandbox/) ?? "Some"} kept sandboxes go`, "nobody can open them after this"] : null], ["No Undo", ""]),
  "host-image-list": ask(null, null, [["eye", "Images pi-dispatch did not get itself", "you may tick which it may remove"]], READS),
  "host-image-adopt": ask(({ host }) => `Save which images on ${host} may go`, "Save", [["layers", "Nothing goes now", "a later clean-up takes what nothing uses"]], null, { wide: true }),
  "host-image-pull": ask(null, ({ t }) => (/^Use/.test(t) ? "Use the image" : "Pull the image"), ({ has }) => [has(/PI_JOB_IMAGE is not changed/) ? ["attention", "Jobs there go on with the image they have", "it is one of your own"] : ["box", "New jobs there run on it", "from its worker's next start"], RUNNING_ON], ["No Undo", "pull the one you had before"]),
  "host-setting-set": ask(({ p, host }) => `Set ${p.key ?? "it"} on ${host}`, "Set", [NEW_JOBS], null, { change: (a) => valuesIn(a) }),
  "host-setting-unset": ask(({ p, host }) => `Unset ${p.key ?? "it"} on ${host}`, "Unset", [["config", "It is what pi-dispatch makes it again", ""], NEW_JOBS], null, { change: (a) => valuesIn(a) }),
  "host-env-set": ask(({ p, host }) => `Set ${p.key ?? "it"} on ${host}`, "Set", (a) => [restartLine(a)], null, { change: (a) => valuesIn(a) }),
  "host-env-unset": ask(({ p, host }) => `Unset ${p.key ?? "it"} on ${host}`, "Unset", (a) => [["config", "It is what pi-dispatch makes it again", ""], restartLine(a)], null, { change: (a) => valuesIn(a) }),
  "setting-set": ask(({ plan }) => `Set ${plan.key ?? "it"}`, "Set", ({ plan }) => [plan.warning ? ["attention", "It works only with another setting too", "Every detail says which"] : null, NEW_JOBS], null, { change: (a) => valuesIn(a) }),
  "setting-unset": ask(({ plan }) => `Unset ${plan.key ?? "it"}`, "Unset", [["config", "It is what pi-dispatch makes it again", ""], NEW_JOBS], null, { change: (a) => valuesIn(a) }),
  "setting-everywhere": ask(({ p }) => `Set ${p.key ?? "it"} on ${plural(p.asks?.length ?? 0, "machine")}`, "Set", [["fleet", "Each may have another value now", "Every detail has them"], NEW_JOBS], ["No Undo", "set it back on each machine"]),
  "host-secret-add": ask(null, "Add", (a) => [SECRET_STAYS, restartLine(a)], ["No Undo", "replace it later"]),
  "host-secret-replace": ask(null, "Replace", (a) => [["attention", "The old value is not kept", ""], SECRET_STAYS, restartLine(a)], ["No Undo", ""]),
  "host-webhook-secret": ask(({ t }) => t, "Generate", (a) => [["key", "It shows once, after you confirm", "paste it into the forge"], a.p.mode === "replace" ? ["attention", "The forge's events stop until you do", ""] : null, restartLine(a)], ["No Undo", ""]),
  "host-join-line": ask("Make a line for one new machine", "Make the line", [["clock", "It works once, within an hour", ""]], ["No Undo", "take it back while nobody used it"]),
  "host-join-drop": ask(({ p, t }) => (p.machine ? t : "Take this line back"), ({ p }) => (p.machine ? "Take it off" : "Take it back"), ({ p }) => (p.machine ? [["attention", "It is out at once", "a job there can't say how it ended"], ["fleet", "The other machines work on", ""]] : [["done", "Nobody used it", ""]]), ["No Undo", "make a new line"]),
  "host-own-password": ask(null, "Give it its own", ({ host }) => [["key", "Nobody sees it", `it is sealed to ${host}`], ["hourglass", "It waits for its jobs, then starts again", ""]], ["No Undo", ""]),
  "host-key-send": ask(null, "Send it", ({ host, p }) => [["key", `It is sealed to ${host}`, "nobody on the way can read it"], ["hourglass", "It waits for its jobs, then starts again", ""], String(p.id).startsWith("provider:") ? ["spend", "Its jobs can spend with it", ""] : null], ["No Undo", "take it away on its settings"]),
  "host-forge-connect": ask(null, "Connect", ({ has }) => [["globe", "It asks the forge once whose token this is", ""], has(/is overwritten/) ? ["attention", "The token it has now is not kept", ""] : null, ["key", "The webhook's secret shows once", "paste it into the forge"]], ["No Undo", ""]),
  "host-rename": ask(null, "Rename", ({ has }) => [["hourglass", "It waits for its jobs, then starts again", ""], has(/does not change (the|that) file/) ? ["attention", "Automations that name it need the new name", "this does not change them"] : null]),
  "host-name": ask(null, "Give a name", [["fleet", "Work can then be kept for this machine", ""], ["rerun", "It counts after its worker's restart", ""]], ["No Undo", "take it off by hand"]),
  "host-retire": ask(null, "Retire", ({ has }) => [["fleet", "It leaves for good once its jobs are done", ""], has(/failed jobs? on its queue/) ? ["attention", "Its failed jobs are removed with it", "none can be tried again"] : null, has(/in line for it go/) ? ["queue", "What waits for it goes to another machine", ""] : null], ["No Undo", "install it there again"]),
  "host-retire-gone": ask(null, "Retire", ({ has }) => [["fleet", "It is gone already; its name goes too", ""], has(/failed jobs? on its queue/) ? ["attention", "Its failed jobs are removed with it", "none can be tried again"] : null, has(/in line for it go/) ? ["queue", "What waits for it goes to another machine", ""] : null], ["No Undo", "install it there again"]),
  "host-jobs-move": ask(null, "Move them", ({ has, host }) => [["queue", "Each goes to a machine that can run it", "it may start at once, and spend then"], has(/only .+ may run/) ? ["attention", `Some stay: only ${host} may run them`, "Every detail says how many"] : null, RUNNING_ON], ["No Undo", "they stay where they went"]),
  "host-proxy-reload": ask(null, "Reload the proxy", [["globe", "It reads its rules again", "no open connection ends"]], ["No Undo needed", "no file changes"]),
  "host-proxy-rules": ask(null, "Take the rules", ({ has }) => [["attention", "Every open connection there ends", has(/No job runs there now/) ? "no job runs there now" : "a job that runs may fail"], ["globe", "What jobs there may reach follows this release", ""], ["edit", "Lines of your own stay", ""]], ["No Undo", "the old rules stay beside the new"]),
  "host-endpoint-set": ask(null, ({ t }) => /^(Take away|Add|Change)/.exec(t)?.[0] ?? "Save", ({ body, p }) => [["globe", p.input?.endpoint === null ? "Jobs there can't reach it any more" : body.list === "model" ? "Every job there may reach it" : "Only automations you allow may reach it", ""], ["running", "No open connection ends", ""]]),
  "host-metrics-timer": ask(({ p, host }) => `Turn ${p.input?.on ? "on" : "off"} the numbers of ${host}`, ({ p }) => (p.input?.on ? "Turn on" : "Turn off"), ({ p }) => [["clock", p.input?.on ? `They are written every ${p.input.everyMin} minutes` : "They are written no more", ""], RUNNING_ON]),
  "host-log-read": ask(({ host }) => `Read the log of ${host}`, null, [["terminal", "Its last lines, for ten minutes", ""]], READS),
  "host-agent-try": ask(null, "Try it", [["shield", "It reaches nothing: no network, login or token", ""], ["spend", "It costs nothing", "a stand-in answers for the model"], ["box", "It takes about 400 MB of that disk", "its image is built once"], ["done", "Every job goes on with pi", ""]], ["No Undo needed", "no job changes"]),
  "host-venue-check": ask(null, "Check", [["doctor", "It looks whether jobs can run there", ""]], READS),
  "host-settings-read": ask(({ host }) => `Read the settings of ${host}`, "Read the settings", [["config", "They show here for ten minutes", ""]], READS),
  "host-global-read": ask(({ host }) => `Read the files every job on ${host} gets`, "Read the files", [["layers", "They show here for ten minutes", ""]], READS),
  "host-global-write": ask(null, ({ t }) => `${/^\w+/.exec(t)[0]} it`, [["layers", "Every new job there gets it so", ""], RUNNING_ON], null),
  "host-bundle-try": ask(({ body, host }) => `Try the secrets ${body.bundle ?? ""} on ${host}`.replace("  ", " "), "Try", [["key", "It shows which names it gives", "never a value"]], READS),
  "host-updates-look": ask(({ host }) => `Look for newer packages on ${host} now`, "Look now", [["eye", "Updates shows what it finds", ""], ["done", "Nothing is installed", ""]], READS),
  "valkey-listen": ask(({ p }) => (p.op === "setup-env-unset" ? "Close the store to other machines" : "Open the store to other machines"), ({ p }) => (p.op === "setup-env-unset" ? "Close" : "Open"), ({ p }) => [["fleet", p.op === "setup-env-unset" ? "Only this machine can reach it" : "Machines on that network can reach it", ""], p.op === "setup-env-unset" ? null : ["shield", "Whoever has its password can read all of it", ""]]),
  "fleet-upgrade-start": ask(({ p }) => `Upgrade the fleet to ${p.record?.to ?? "the new release"}`, "Upgrade the fleet", [["pause", "Nothing new starts until it is done", ""], ["fleet", "One machine after the other", "each waits for its jobs"]], ["No Undo", "Stop it at any step, and put a machine back"]),
  "fleet-upgrade-stop": ask(null, "Stop", [["fleet", "No further machine is asked", "one at work finishes"], ["pause", "Everything stays paused", "until you go on or end it"]]),
  "fleet-upgrade-go-on": ask(null, "Go on", [["fleet", "The next machine is asked", ""], ["pause", "Nothing new starts until it is done", ""]]),
  "fleet-upgrade-end": ask(null, "End and resume", ({ has }) => [has(/holds no queue paused/) ? ["done", "It held nothing paused", ""] : ["play", "Jobs start again", ""], has(/may still run an older release/) ? ["attention", "Some machines may have an older release", ""] : null], ["No Undo", "start the upgrade anew"]),
  "fleet-upgrade-back": ask(({ host }) => `Put ${host} back to the release it had`, "Put back", [["fleet", "It installs what it had, and starts again", "it waits for its jobs"]], ["No Undo", "upgrade it again from its page"]),
  "fleet-upgrade-rerun": ask(({ n }) => `Run ${plural(n, "run")} again`, "Run again", [["play", "The upgrade had refused them", "each is looked at again first"]], ["No Undo", "Cancel stops each, until it starts"]),

  // ---- the network and secrets
  "project-any-site": ask(({ plan }) => (plan.on ? `Let ${plan.project} reach any site` : `Hold ${plan.project} to its lists again`), ({ plan }) => (plan.on ? `Let ${plan.project} reach any site` : "Hold it to its lists"), ({ plan, p }) => (plan.on ? anySiteLines(plan.project, p.anySite) : [["globe", "Its jobs reach only what a list allows", "within 30 seconds, those that run now too"]]), ({ plan }) => (plan.on ? ["Undo or switch it off at any time", `the lists of ${plan.project} are kept, and hold again`] : null), { wide: true, room: 7 }),
  "egress-allow": ask(null, "Allow", ({ t, said }) => { const stays = [...said.matchAll(/^(\S+) stays blocked:/gm)].map((m) => m[1]), asked = t.replace(/^Allow | for .*$/g, "").split(/, | and /).length; return [stays.length < asked ? ["globe", "Its jobs may reach them", "those that run now too"] : null, stays.length > 0 ? ["attention", `${stays[0]}${stays.length > 1 ? ` and ${stays.length - 1} more` : ""} stays blocked`, "a block wins over every allow"] : null, /egress-lists-unenforced/.test(said) ? ["attention", "Not every machine can hold this yet", "its jobs are refused there until its proxy is ready. Every detail says where"] : null, FILE_COPIES]; }, null, { wide: true }),
  "egress-remove": ask(({ t }) => t, "Take off", [["globe", "Its jobs can't reach them any more", "those that run now too"], ["running", "An open connection stays until it ends", ""]]),
  "egress-block": ask(null, "Block", ({ plan, has }) => [["globe", "No job there may reach them", "whatever else allows it"], has(/runs? no egress policy/) ? ["attention", "A machine without this check still can", ""] : ["running", "An open connection stays until it ends", ""]]),
  "secret-bundle-add": ask(({ plan, has }) => `${has(/This replaces the current resolver/) ? "Replace" : "Add"} the secrets ${plan.name}`, ({ has }) => `${has(/This replaces the current resolver/) ? "Replace" : "Add"} the secrets`, ({ has }) => [["key", "It says where they are read from", "never a value"], has(/This replaces the current resolver/) ? ["attention", "It takes the place of what is there now", "for every project that uses it"] : ["done", "A project gets them once its bundle names them", ""]], ["No Undo", "remove them again here"]),
  "secret-bundle-remove": ask(({ plan }) => `Remove the secrets ${plan.name}`, "Remove the secrets", ({ has }) => [has(/jobs of (?:bundle|any bundle)\S* .*refused pre-spend after this/) ? ["attention", "Jobs that use them are refused from now on", "before they spend anything"] : null, ["key", "Only the entry goes", "what reads them stays on the machine"]], ["No Undo", "add them again"]),
  "secret-profile-add": ask(({ plan, has }) => `${has(REPLACES_SOURCE) ? "Replace" : "Add"} the secret source ${plan.name}`, ({ has }) => (has(REPLACES_SOURCE) ? "Replace the source" : "Add the source"), ({ has }) => [["key", "It says where secrets are read from", "never a value"], has(REPLACES_SOURCE) ? ["attention", "What uses it reads from the new one", ""] : ["done", "No automation uses it yet", ""]], ["No Undo", "remove it again here"]),
  "secret-profile-remove": ask(({ plan }) => `Remove the secret source ${plan.name}`, "Remove the source", [["key", "Only the entry goes", "what reads them stays on the machine"]], ["No Undo", "add it again"]),
  "integration-add": ask(null, ({ t }) => t.replace(/ on .*$/, ""), ({ has }) => [["plug", "An automation can use it once you allow it", ""], has(/may then reach/) ? ["globe", "Every job there may reach its address", ""] : null, has(/A job that uses (?:that name|one of them|it) is refused/) ? ["attention", "A job that uses a name that goes is refused", "before it starts"] : null], null, { wide: true }),
  "integration-remove": ask(null, null, ({ has }) => [has(/are refused/) ? ["attention", "Automations that use it stop working", "until you take it out there too"] : ["plug", "No job gets it from its next start on", ""], has(/goes? off everyone's allow list/) ? ["globe", "Its address is closed again", ""] : ["globe", "Its address stays open to jobs", "close it on Fleet, under Network"]]),
  "mcp-server-add": ask(null, ({ t }) => t.replace(/ on .*$/, ""), ({ has }) => [["plug", "An automation can use it once you allow it", ""], has(/may then reach/) ? ["globe", "Every job there may reach its address", ""] : null, has(/A job that uses (?:that name|one of them|it) is refused/) ? ["attention", "A job that uses a name that goes is refused", "before it starts"] : null], null, { wide: true }),
  "github-app-create": ask(null, null, [["globe", "GitHub's own form opens in a new tab", "you press Create there"], ["done", "Nothing is written here yet", ""]], ["No Undo here", "delete the App on GitHub"]),
  "github-app-callback": ask(({ host }) => `Hand GitHub's answer to ${host}`, "Hand", [["key", "It fetches the App's key with it", "the address is not kept here"]], ["No Undo", ""]),
  "github-app-write": ask(null, "Write the key", [["key", "Its jobs work as the App from then on", ""], ["rerun", "It counts after its worker's restart", ""]], ["No Undo", ""]),
  "github-app-installation": ask(({ host }) => `Write the App's installation on ${host}`, "Write", [["key", "It says where the App may work", ""], ["rerun", "It counts after its worker's restart", ""]], ["No Undo", ""]),
  "github-app-share": ask(({ body, p }) => `${p.mode === "replace" ? "Replace" : "Copy"} the App's key on ${p.host ?? body.host}`, ({ p }) => `${p.mode === "replace" ? "Replace" : "Copy"} the App's key`, ({ p }) => [["key", "It is sealed to that machine alone", ""], p.mode === "replace" ? ["attention", "The key it has now is not kept", ""] : null, ["rerun", "It counts after its worker's restart", ""]], ["No Undo", ""]),
  "github-app-end": ask(null, null, [["key", "The key it holds is thrown away", "what it wrote already stays"]], ["No Undo", "begin again"]),

  // ---- packages
  "package-adopt": ask(({ p }) => `Adopt ${p.name} ${p.version}`, ({ p }) => `Adopt ${p.name} ${p.version}`, [["fleet", "Every machine takes it", "one that is off does when it is back"], NEW_JOBS]),
  "package-canary": ask(({ p }) => `Try ${p.canary?.name ?? "it"} ${p.canary?.version ?? ""} in one real job`.replace("  ", " "), "Try", (a) => [MAYBE_TWICE(a), ["shield", "It is someone else's code, with the job's keys", "that job alone uses it"]], ["No Undo", "Cancel stops the job"]),
  "package-undo": ask(({ p }) => `Undo ${p.name}, back to ${p.version ?? "what it was"}`, "Undo", [["fleet", "Every machine goes back to what it had", ""], NEW_JOBS], ["No Undo of this", "adopt it again"]),

  // ---- people, pins and sandboxes
  "device-remove": ask(null, null, [["key", "It signs out at its next click", "they can sign in again"]], ["No Undo", ""]),
  "agent-grant-set": ask(({ plan }) => `Let ${plan.name} handle your requests`, "Let it", ({ plan }) => [["eye", "It reads every open request of the projects you ticked", "words from an issue or a page among them"], plan.grant.actions.length > 0 ? ["comment", "It must quote what you said", "nobody can check that you said it"] : ["shield", "It can change nothing", ""]], ["Undo stops it", "it ends by itself too"]),
  "agent-grant-stop": ask(({ plan }) => `Stop ${plan.name} from handling your requests`, "Stop it", [["cancel", "Its next call is refused", ""], ["done", "What it did stays", ""]], ["No Undo", "give it again"]),
  "sessions-end-all": ask(null, null, [["key", "You are signed out too", "every token still works"]], ["No Undo", ""]),
  "artifact-pin": ask(({ t }) => t.replace(/, \S+ (?:file|page) on \S+, to Home$/, " to Home"), "Pin", [["home", "Everybody sees it on Home", ""], ["clock", "It is gone once its machine cleans it up", ""]]),
  "artifact-unpin": ask(null, "Unpin", ({ has }) => [["home", "It leaves Home, for everybody", "the page itself stays"], has(/may not pin it again/) ? ["clock", "pi can't pin it again for 7 days", ""] : null]),
  "sandbox-end": ask(({ t }) => t.replace(/ for \S+ on /, " on "), "End the shell", [["terminal", "The shell that is open there closes", "the files stay"]], ["No Undo", "open a new shell"]),
  "sandbox-host-set": ask(null, null, [["terminal", "It says how your terminal gets there", "no password or key"], ["done", "Nothing opens now", ""]], ["No Undo", "change it again"]),
  "sandbox-pin": ask(({ t }) => t.replace(/^Pin \S+ on /, "Pin this sandbox on "), "Pin", [["clock", "Its files are kept longer", "a changed one is refused"], NOTHING_RUNS], ["No Undo", "it goes by itself when its time is over"]),
  "sandbox-prepare": ask(null, "Prepare a sandbox", [["terminal", "A copy of the repository, for you to open", "nothing runs in it yet"], ["clock", "It goes by itself after its time", ""]], ["No Undo", ""]),

  // ---- how much pi asks
  "zero-touch-draft": ask("Let pi draft a fix for these questions", "Let pi draft", [["edit", "You read it before anything changes", ""]], ["No Undo", "what it spent is spent"]),
  "zero-touch-draft-stop": draftStop("Stop the draft", "Stop the draft"),
  "zero-touch-group": ask("Let pi group this question", "Let pi group", [["comment", "It says which others it is like", "it can't answer it"]], ["No Undo", ""]),
  "zero-touch-name": ask("Save this name for the group", "Save this name", [["tag", "Only what you see changes", ""]], ["No Undo", "give it another name"]),
  "zero-touch-settings": ask("Save how pi groups and drafts", "Save", [["done", "It starts nothing by itself", ""]], ["No Undo", "save it again as it was"]),
  "zero-touch-instruction": ask("Add this sentence for pi", "Add this sentence", [["edit", "Every new run of it reads it", ""], NEW_JOBS], ["Undo takes it out again", "until the text around it changes"]),
  "zero-touch-undo": ask("Remove this sentence for pi", "Remove this sentence", [["edit", "What pi reads is as it was before", ""], NEW_JOBS], ["No Undo", "add a new sentence"]),
  "zero-touch-settle": ask("Settle what was not counted yet", "Settle", [["fit", "Each is counted once", ""], NOTHING_RUNS], ["No Undo", ""]),

  // ---- setting this machine up
  "setup-doctor": setup("Run doctor on this machine", "Run doctor", [["doctor", "It looks at the whole machine", ""]], READS),
  "setup-egress-start": setup("Start the network check", "Start", [["globe", "Jobs can reach their addresses again", ""]], ["No Undo", ""]),
  "setup-provider-key": setup(({ t }) => (/^Add/.test(t) ? t.replace(/; .*/, "") : "Add the provider key"), "Add", [["key", "The value is never shown", ""], ["rerun", "It counts after the worker's restart", ""]], ["No Undo", "replace it later"]),
  "setup-provider-key-replace": setup(({ t }) => (/^Replace/.test(t) ? t.replace(/; .*/, "") : "Replace the provider key"), "Replace", [["attention", "The old key is not kept", ""], ["key", "The value is never shown", ""], ["rerun", "It counts after the worker's restart", ""]], ["No Undo", ""]),
  "setup-ready-again": setup(null, "Try again", [["rerun", "It starts what is missing", "what runs stays"]], ["No Undo", ""]),
  "setup-talk-say": ask("Send this answer", "Send", [["done", "It is kept for this deployment", "nothing is made yet"]], ["No Undo", "answer it again"]),
  "setup-talk-github": ask("Create pi's own App on GitHub", "Create on GitHub", [["globe", "GitHub's form opens in a new tab", ""], ["key", "This machine keeps the App's key", ""]], ["No Undo", "delete the App on GitHub"]),
  "setup-talk-apply": ask("Set it up", "Set it up", [["done", "What stands on the page is what is written", ""]], ["Undo", "takes all of it away again"]),
  "setup-talk-undo": ask("Undo what Set it up made", "Undo it", ({ plan }) => [["folder", plan.whole ? "The projects, limits and automations go" : "The automations go", plan.whole ? "your files are as they were before" : "the projects and limits stay, since a file changed"], ["done", "What you said stays", ""], plan.waiting > 0 ? ["clock", `${plan.waiting === 1 ? "The start" : "The starts"} no machine took yet ${plan.waiting === 1 ? "is" : "are"} called off`, ""] : null], ["No Undo", "set it up again"]),
  "setup-receiver-install": setup("Set up the receiver", "Set up", [["bell", "It takes in the forge's events", "it starts with this machine"]], ["No Undo", "you can uninstall it again"]),
  "setup-receiver-start": setup("Start the receiver", "Start", [["bell", "It takes in the forge's events again", ""]], ["No Undo", "you can stop it again"]),
  "setup-receiver-stop": setup("Stop the receiver", "Stop", [["bell", "Events from the forge are missed", "until you start it"], RUNNING_ON], ["No Undo", "start it again"]),
  "setup-receiver-restart": setup("Restart the receiver", "Restart", [["bell", "An event may be missed for a moment", ""]], ["No Undo", "it comes back by itself"]),
  "setup-receiver-uninstall": setup("Uninstall the receiver", "Uninstall", [["bell", "Events from the forge are missed", "until you set it up again"], ["done", "Your files stay", ""]], ["No Undo", "you can set it up again"]),
  "setup-worker-install": setup("Set up the worker", "Set up", [["play", "This machine can take jobs", "it starts with the machine"]], ["No Undo", "you can uninstall it again"]),
  "setup-worker-start": setup("Start the worker", "Start", [["play", "It takes the jobs in line", "each may spend up to its limit"]], ["No Undo", "you can stop it again"]),
  "setup-worker-stop": setup("Stop the worker", "Stop", (a) => [interrupt(a), ["pause", "No job starts here until you start it", ""], waitsThere(a)], ["No Undo", "start it again"]),
  "setup-worker-restart": setup("Restart the worker", "Restart", (a) => [interrupt(a), ["play", "It takes the jobs in line after it", "each may spend up to its limit"], waitsThere(a)], ["No Undo", "it comes back by itself"]),
  "setup-worker-uninstall": setup("Uninstall the worker", "Uninstall", (a) => [["pause", "No job starts here any more", ""], ["done", "What waits, and your files, stay", ""], waitsThere(a)], ["No Undo", "you can set it up again"]),
  "setup-viewer-add": setup(({ t }) => (/^Invite /.test(t) ? `Make the link that lets ${t.replace(/^Invite (.*?)( again)?$/, "$1")} look along` : "Make the link that lets this person look along"), "Make the link", [["eye", "They see where work is, what it delivered and what it cost", "no title, no text"], ["key", "The link works once, and for a day", "it shows here once, and you send it yourself"]], ["There is an Undo", "take it back while nobody opened it"]),
  "setup-viewer-withdraw": setup(({ t }) => (/^Take back/.test(t) ? t : "Take this invitation back"), "Take it back", [["cancel", "The link stops working", "nobody came in by it"]], ["No Undo", "invite them again"]),
  "setup-viewer-revoke": setup(({ t }) => (/^Let /.test(t) ? t : "Let this person no longer in"), "Let them no longer in", [["logout", "They are signed out at once", "in every browser"], ["done", "Nothing else changes", "they never changed anything"]], ["No Undo", "a new invitation lets them in again"]),
});

function shortOf(ref) { return ref === null ? null : String(ref); }
function cutTo(text, max) { const t = String(text ?? ""); return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`; }
function shortRepo(repo) { return String(repo ?? "the repository").replace(/^.*[/:]/, ""); }
function dollars(micros) { return Number.isSafeInteger(micros) ? (micros / 1e6).toFixed(2) : "its amount"; }
/** The old and the new value, as a setting's own lines say them ("Now: 6. After this: 9." or "maxTurns: 30 to 40"). */
function valuesIn({ pick, has }) {
  const was = pick(/Now: (.+?)\. After this: /), to = pick(/After this: (.+?)(?:\.(?:\s|$)|$)/m);
  if (was !== null && to !== null) return [val(was), val(to)];
  const m = pick(/^[\w.]+: (.+)$/m);
  const parts = m === null ? [] : m.replace(/<\/?b>/g, "").split(" to ");
  return parts.length === 2 && parts.every((x) => x.length <= 32) ? parts.map((x) => (x === "(unset)" ? "not set" : x)) : null;
}
/** When a machine's own setting counts: at the worker's restart, by itself or by hand. */
function restartLine({ p, has }) {
  return p.restart === "now" && has(/ restarts now and interrupts /) ? ["attention", "Its worker restarts now", "and cuts off what it runs"] : p.restart === "now" ? ["rerun", `The ${/receiver/.test(String(p.applies)) || has(/^The receiver on /m) ? "receiver" : "service"} there restarts at once`, ""] : p.restart === "drained" ? ["hourglass", "Its worker restarts once its jobs are done", "or at its time limit, with what runs then cut off"] : ["rerun", "It counts after its worker's restart", ""];
}
/** The first goal a roadmap's change moves the end of, and how it stands then: the planner's own line, with how many more after it. */
function goalLine(said) {
  const goals = [...said.matchAll(/^(.+): [^:\n]*\bslack\b[^:\n]* now, (.+) then$/gm)];
  return goals.length === 0 ? null : ["fit", cutTo(goals[0][1], 60), `${goals[0][2]} then${goals.length === 1 ? "" : `, and ${goals.length - 1} more`}`];
}
/** What a limit does to the jobs it is for: one on runs or dollars refuses them, one at once lets them wait, one of size sets what each gets. */
const LIMIT_WORDS = Object.freeze([["concurrent", (n) => `${n} at once`], ["day", (n) => `${plural(n, "run")} a day`], ["week", (n) => `${plural(n, "run")} a week`], ["month", (n) => `${plural(n, "run")} a month`], ["dayUsd", (n) => `$${n} a day`], ["weekUsd", (n) => `$${n} a week`], ["monthUsd", (n) => `$${n} a month`]]);
/** What a limit holds, in words, or null for one that only sizes a job. */
function limitText(entry) {
  const said = LIMIT_WORDS.filter(([k]) => entry?.[k] !== undefined).map(([k, words]) => words(entry[k]));
  return said.length === 0 ? null : said.length === 1 ? said[0] : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
}
/** A limit as the planner writes it out: `acme/web day 10 dayUsd 5`. */
const limitOf = (pick) => Object.fromEntries([...(pick(/^Remove scoped limit row \d+: \S+ (.*)$/m) ?? "").matchAll(/\b(concurrent|dayUsd|weekUsd|monthUsd|day|week|month) \$?([\d.]+)/g)].map((m) => [m[1], Number(m[2])]));
/** The one number that changes, large; null where more than one does or the limit is for something else now. */
function limitChange(before, after) {
  if (!before || !after || before.scope !== after.scope) return null;
  const moved = LIMIT_WORDS.filter(([k]) => before[k] !== after[k]);
  return moved.length !== 1 ? null : [before, after].map((e) => (e[moved[0][0]] === undefined ? "no limit" : moved[0][1](e[moved[0][0]])));
}
/** That it lets more run or cost than now, and by what, or null. */
function liftLine(before, after) {
  if (!before || !after || before.scope !== after.scope) return null;
  const up = LIMIT_WORDS.filter(([k]) => before[k] !== undefined && (after[k] === undefined || after[k] > before[k]));
  return up.length === 0 ? null : ["attention", "It lets more through than now", up.map(([k, words]) => (after[k] === undefined ? `${words(before[k])} goes` : `${words(before[k])} becomes ${words(after[k])}`)).join(", ")];
}
function limitLine(entry) {
  if (["day", "week", "month", "dayUsd", "weekUsd", "monthUsd"].some((k) => entry?.[k] !== undefined)) return ["cancel", `Its jobs are refused past ${limitText(entry)}`, "until its day, week or month is over"];
  return entry?.concurrent !== undefined ? ["hourglass", `Its jobs wait while ${entry.concurrent === 1 ? "one of them runs" : `${entry.concurrent} of them run`}`, ""] : ["layers", "It says how much of a machine its jobs get", ""];
}
/** Quiet hours in words: when, in whose clock, on which days and for whom. */
function quietLine(entry) {
  if (!entry?.from || !entry?.to) return ["pause", "Nothing starts in them", ""];
  const days = Array.isArray(entry.days) && entry.days.length > 0 ? `on ${entry.days.join(", ")}, ` : "";
  return ["pause", `Nothing starts from ${entry.from} to ${entry.to} ${entry.tz ?? "UTC"}`, `${days}${entry.scope === "*" ? "in every project" : `for ${entry.scope ?? "its scope"}`}`];
}
