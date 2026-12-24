import { makeSandboxPrepareQueue, enqueueSandboxPreparation, readSandboxPreparation } from "@edgehero/pi-dispatch/sandbox-prepare-requests";
/** Private operator reads and zero-spend control requests. The console never clones or invokes a runtime (#771). */
import * as nodeFs from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { asWritten, entriesAsWritten, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { flowBasisOf } from "@edgehero/pi-dispatch/host-loads";
import { planSandboxPreparation } from "@edgehero/pi-dispatch/sandbox-prepare";
import { readSandboxHosts, planSandboxHost, sandboxHostsPath, writeSandboxHost } from "@edgehero/pi-dispatch/sandbox-hosts";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
import { repoOfTarget } from "./costs.mjs";
import { unconfirmedWrite } from "./job-actions.mjs";
import { FILE_WORDS, fileCaseOfError } from "./file-case.mjs";
export const SANDBOX_READ_DEPS = Object.freeze({ makeSandboxPrepareQueueFn: makeSandboxPrepareQueue, enqueueSandboxPreparationFn: enqueueSandboxPreparation, readSandboxPreparationFn: readSandboxPreparation });
const sha = (x) => createHash("sha256").update(typeof x === "string" ? x : JSON.stringify(x)).digest("hex");
/** What a sandbox End says when nothing acknowledged it in time, and when the read of the acknowledgment failed after the request was written (issue #843): Valkey not answering, or answering that read with an error, so the sentence names neither. */
export const SANDBOX_END_TIMEOUT = "The terminal did not acknowledge End. Reload before trying again; the request may still take effect.";
export const SANDBOX_END_UNCONFIRMED = "The End request was written, but the terminal's answer could not be read from Valkey. Reload once Valkey answers before trying again; the request may still take effect.";
/**
 * What a sandbox prepare and a pin say when the request was asked of the host's queue and not confirmed (issue #987).
 * The worker's helper ends each step by a timer of its own and answers that as a request whose state is unknown, and
 * the confirm said it was done, with a note that zero touch accounting was incomplete, of a request that may never
 * have been made (a slot claim or the request itself can land when Valkey answers again; a lookup that got no answer
 * sent nothing).
 */
export const SANDBOX_REQUEST_UNCONFIRMED = unconfirmedWrite({ what: "The sandbox request", done: "made", asked: "it", next: "Reload the Sandboxes page once Valkey answers before asking again." });
/**
 * What Sandboxes and the prepare preview say of a deployment's configuration they could not use (issue #988): a
 * triggers file that does not exist is not one that could not be read, and it leaves no trigger to prepare as.
 */
export const SANDBOX_CONFIG_UNREAD = "The triggers, projects or scoped limits could not be read. Fix the deployment configuration before preparing a sandbox.";
export const SANDBOX_NO_TRIGGERS_FILE = "The triggers file does not exist, so there is no trigger to prepare a sandbox as.";
/**
 * One word per case, for the file that stopped the configuration (issue #988): it "could not be read" where nobody
 * could read it, it "does not load" where it was read and is refused, and a file the deployment configures "does not
 * exist" where it is absent. One sentence, "could not be read", said all three of three files at once.
 */
export const sandboxConfigRefusal = (file, word) => `The ${file} ${word}. Fix the deployment configuration before preparing a sandbox.`;
const configRefusal = (error) => (error?.noTriggersFile === true ? SANDBOX_NO_TRIGGERS_FILE : error?.sandboxConfig ? sandboxConfigRefusal(error.sandboxConfig.file, error.sandboxConfig.word) : SANDBOX_CONFIG_UNREAD);
/** A read of `file` that failed, as the error `configRefusal` words: by what the failure was (an errno is a read that failed; anything else is a file that was read and is refused). */
const configError = (file, error) => Object.assign(new Error("sandbox configuration unreadable", { cause: error }), { sandboxConfig: { file, word: FILE_WORDS[fileCaseOfError(error)] } });
const refusalOf = (out) => out?.refusal ?? out?.message ?? out?.refused ?? "The sandbox request was refused.";

export function makeSandboxService({ paths, env = {}, deploymentDir, fleet, fs = nodeFs, now = Date.now, random = randomBytes, planFn = planSandboxPreparation } = {}) {
  // The file's one rule, shared with the console's config (issue #806): blank is the default, and a relative path sits
  // in the deployment folder, never the current directory.
  const hostFile = sandboxHostsPath(env, deploymentDir);
  const hosts = () => readSandboxHosts(hostFile, { fs });
  /** What this console's file says of a machine's terminal goes with its name (issue #1361): `to` its new one, null where it left. */
  const targetOf = (host) => { const { config } = hosts(); return config && Object.hasOwn(config.hosts, host) ? config.hosts[host] : null; };
  function moveTarget(from, to) {
    const mapping = targetOf(from);
    if (mapping === null) return { ok: true };
    for (const [host, value] of to === null ? [[from, null]] : [[to, mapping], [from, null]]) {
      const out = writeSandboxHost(hostFile, host, value, { expect: hosts().expect, fs });
      if (!out.written) return { invalid: refusalOf(out) };
    }
    return { ok: true };
  }
  async function inventory() {
    const [kept, open] = await Promise.all([fleet.sandboxInventory(), fleet.sandboxSessions()]);
    // Marked `valkeyNotSent` (issue #987): the fleet's read of the kept workspaces got no usable answer from Valkey, and
    // this read writes nothing. A preview that needs it (End, prepare, pin) then answers Valkey unreachable with Try
    // again, where it said the preview failed and to read the console's log; so do the prepare's and the pin's
    // confirms, which preview again before they ask for anything. The page's read throws the same error and shows what
    // it showed. The reader answers `unreachable` for a read that timed out, one its client refused and one Valkey
    // answered with an error alike, and does not say which.
    if (kept?.unreachable) throw Object.assign(new Error("sandbox inventory unreadable"), { valkeyNotSent: true });
    return { hosts: kept?.hosts ?? [], sessions: open?.sessions ?? [], sessionsUnavailable: Boolean(open?.unreachable), sessionsMore: open?.more ?? 0, sessionsUnreadable: open?.unreadable ?? 0, notices: open?.notices ?? [], noticesUnavailable: Boolean(open?.noticesUnavailable), noticesUnread: Boolean(open?.noticesUnread), noticesMore: Boolean(open?.noticesMore), noticesUnreadable: Boolean(open?.noticesUnreadable), more: kept?.more ?? 0 };
  }
  function configuration() {
    let triggersText;
    try { triggersText = fs.readFileSync(paths.triggersPath, "utf8"); } catch (error) {
      if (error?.code === "ENOENT") throw Object.assign(new Error("no triggers file"), { noTriggersFile: true });
      throw configError("triggers file", error);
    }
    let parsed;
    try { parsed = parseTriggersDocument(triggersText, paths.triggersPath); } catch (error) { throw configError("triggers file", error); }
    const optional = (path, parse, required, file) => {
      if (path === null || path === undefined) return [];
      try { return parse(fs.readFileSync(path, "utf8"), path); }
      catch (error) { if (error.code === "ENOENT" && !required) return []; throw configError(file, error); }
    };
    // The configured worker path wins over the panel's editable default; absence is optional only where the worker
    // has no configured file. Permission and I/O failures can never turn a size override into a plausible default.
    const projectPath = Object.hasOwn(paths, "projectsFile") ? paths.projectsFile : paths.projectsPath;
    const projects = optional(projectPath, parseProjects, projectPath !== null && projectPath !== undefined, "projects file");
    const limits = optional(paths.scopedLimitsPath, parseScopedLimits, env.PI_SCOPED_LIMITS_FILE !== undefined, "scoped-limits file");
    return { triggersText, triggers: parsed.triggers, projects, limits };
  }
  function optionsOf(cfg) {
    // As the file has them, on or off (issue #1359): the worker prepares one that is off too, since it starts nothing.
    return entriesAsWritten(cfg.triggers).flatMap((trigger, index) => {
      const run = trigger.run ?? {};
      return isForgeKind(run.kind) ? [{ index, repository: run.repository ?? null, called: automationName(trigger, index, () => `trigger ${index + 1}`), label: `${automationName(trigger, index, () => `trigger ${index + 1}`)}, ${trigger.on.type}, ${run.kind}, flow ${run.flow ?? "not named"}` }] : [];
    });
  }
  function preparation(params, inv, cfg) {
    const host = inv.hosts.find((h) => h.name === params.host);
    if (!host || host.stale || host.unreadable || !host.settings) return { refusal: "The host's current sandbox settings were not published. Choose a fresh host or inspect it in Fleet." };
    const s = host.settings;
    const config = { ...s, host: params.host, workerName: params.host, image: s.image, jobImage: s.image, backends: s.backends, backend: s.defaultBackend, defaultBackend: s.defaultBackend, egress: s.egress, egressProxy: s.egressProxy, sandboxRetentionHours: s.sandboxRetentionHours, sandboxPinDays: s.sandboxPinDays };
    const request = { host: params.host, repo: params.repo, ref: params.ref, triggerIndex: params.index, pin: params.pin };
    const out = planFn({ request, config, env: { PI_JOB_MEMORY: s.jobMemory, PI_JOB_CPUS: s.jobCpus }, triggersText: cfg.triggersText, projects: cfg.projects, limits: cfg.limits });
    return out.plan ? { plan: out.plan, request: { ...request, triggerDigest: out.plan.triggerDigest, planDigest: out.plan.planDigest } } : { refusal: refusalOf(out) };
  }
  return {
    hosts,
    async workspace(record) {
      if (!record || typeof record.jobId !== "string" || typeof record.host !== "string") return { unknown: true };
      const [inventoryRead, sessionsRead] = await Promise.allSettled([fleet.sandboxInventory(), fleet.sandboxSessions()]);
      const kept = inventoryRead.status === "fulfilled" ? inventoryRead.value : null;
      const open = sessionsRead.status === "fulfilled" ? sessionsRead.value : null;
      const shell = open?.sessions?.find((s) => s.host === record.host && s.id === record.jobId) ?? null;
      // `sessionsUnknown`: this run's shell cannot be told absent from the list, for any of three reasons. Which one is
      // said beside it (issue #988): the read did not answer (`sessionsUnread`), the list is cut at its cap
      // (`sessionsMore`), or a registration in it does not parse (`sessionsUnreadable`). Only the first is unread.
      const observed = { shell, sessionsUnknown: !open || Boolean(open.unreachable || open.more || open.unreadable), sessionsUnread: !open || Boolean(open.unreachable), sessionsMore: open?.more ?? 0, sessionsUnreadable: open?.unreadable ?? 0 };
      const host = kept?.hosts?.find((h) => h.name === record.host);
      if (kept?.unreachable || !host || host.stale || host.unreadable || !Array.isArray(host.rows)) return { ...observed, unknown: true };
      const row = host.rows.find((r) => (r.id ?? r.jobId) === record.jobId);
      if (row) return { ...observed, retained: row.canOpen !== false, until: Number.isSafeInteger(row.until) ? row.until : null, backend: row.v ?? row.backend ?? null, pin: row.pin === true, ...(row.canOpen === false ? { why: "venue" } : {}) };
      // A bounded publication's missing row is never evidence that this workspace was swept.
      if (host.more !== 0 || kept.more > 0) return { ...observed, unknown: true };
      if (host.settings?.sandboxRetentionHours === 0) return { ...observed, retained: false, why: "retention-off" };
      return { ...observed, unknown: true, notPublished: true };
    },
    async read(query = {}) {
      const inv = await inventory();
      if (query.gatewaySelect) return { ...inv, selected: { host: query.host }, options: [], eligibleHosts: [], selectionHost: query.host };
      let cfg;
      try { cfg = configuration(); } catch (error) { return { ...inv, options: [], selected: query, refusal: configRefusal(error) }; }
      const options = optionsOf(cfg);
      let sourceRun = null;
      if (query.fromRun) {
        try {
          const got = await fleet.runById(query.fromRun), r = got?.record;
          if (r?.jobId === query.fromRun && isForgeKind(r.kind)) {
            const repo = repoOfTarget(r.target);
            sourceRun = { id: r.jobId, repo: typeof repo === "string" && /^[A-Za-z0-9._/-]{1,200}$/.test(repo) && !repo.split("/").some((part) => !part || part === "." || part === "..") ? repo : null, historicalIndex: Number.isSafeInteger(r.triggerIndex) && r.triggerIndex >= 0 ? r.triggerIndex : null, backend: r.backend ?? null, host: inv.hosts.some((h) => h.name === r.host && !h.stale && !h.unreadable) ? r.host : null };
          }
        } catch { /* The form remains a deliberate manual choice when history is unavailable. */ }
      }
      const selected = { repo: query.repo ?? sourceRun?.repo ?? null, index: query.index, ref: query.ref ?? "HEAD", host: query.host ?? (query.fromRun ? sourceRun?.host ?? null : inv.hosts.find((h) => !h.stale && !h.unreadable && h.settings)?.name ?? null), pin: query.pin === true };
      if (selected.index === null || selected.index === undefined) selected.index = query.fromRun ? null : options[0]?.index ?? null;
      // A disarmed one-shot's run is the file's entry, as the worker prepares it (`sandbox-prepare.mjs`): the parser hands
      // back no run for it, so its flow, MCP servers and packages read from the raw entry (issue #847).
      const written = asWritten(cfg.triggers[selected.index]);
      const rawTrigger = written?.on?.type === "disarmed" ? (() => { try { return JSON.parse(cfg.triggersText).triggers?.[selected.index]?.run; } catch { return undefined; } })() : written?.run;
      // Issue #869: the basis a doctor's flow row must carry to answer for this trigger, from the loader's own entry as doctor reads it, so
      // a disarmed one-shot's is its sentinel's, for which doctor publishes no row: a row from before it was spent is for the file as it was.
      const flowBasis = written === undefined ? null : flowBasisOf(written);
      const eligibleHosts = inv.hosts.filter((h) => {
        const backend = rawTrigger?.backend ?? h.settings?.defaultBackend;
        return !h.stale && !h.unreadable && h.settings && ["local", "podman"].includes(backend) && h.settings.backends.includes(backend);
      }).map((h) => h.name);
      const judged = selected.repo && selected.host && selected.index !== null ? preparation(selected, inv, cfg) : {};
      const request = query.request && query.host ? await fleet.sandboxPreparationStatus(query.host, query.request) : null;
      return { ...inv, options, eligibleHosts, selected, withholdsPackages: rawTrigger?.packages === false, flow: typeof rawTrigger?.flow === "string" ? rawTrigger.flow : null, flowBasis, mcp: Array.isArray(rawTrigger?.mcp) ? rawTrigger.mcp.filter((name) => typeof name === "string") : [], excludes: Array.isArray(rawTrigger?.excludeExtensions) ? rawTrigger.excludeExtensions : [], ...judged, request, ...(query.fromRun ? { fromRun: query.fromRun, sourceRun } : {}) };
    },
    async preview(name, params) {
      if (name === "sandbox-host-set") {
        const mapping = { target: params.target || null, deployment: params.deployment, nodePath: params.nodePath, cliPath: params.cliPath, shell: params.shell ?? "posix" };
        const out = planSandboxHost(hostFile, params.host, mapping, { fs });
        return out.refusal ? out : { target: params.host, payload: { params, expect: out.expect }, beforeDigest: sha(out.before), afterDigest: sha(out.after), summary: [`Save terminal target for ${params.host}`, "The exported file contains host and path settings, no credentials. The opener checks its own imported copy before showing a command.", "This changes no worker policy and opens no terminal."], beforeText: out.before, afterText: out.after };
      }
      const inv = await inventory();
      if (name === "sandbox-prepare") {
        let cfg;
        try { cfg = configuration(); } catch (error) { return { refusal: configRefusal(error) }; }
        const option = optionsOf(cfg).find((o) => o.index === params.index);
        if (option === undefined) return { refusal: "The repository and trigger do not match. Review the settings again." };
        const out = preparation(params, inv, cfg);
        if (!out.plan) return out;
        return { target: params.host, payload: { params, request: { ...out.request, id: `sb-${random(16).toString("hex")}` } }, beforeDigest: sha(out.plan), afterDigest: sha(out.request), summary: [`Prepare a sandbox for ${params.repo} at ${params.ref}`, `On ${params.host}, as ${option.called}: ${out.plan.image}, ${out.plan.backend}, ${out.plan.size.memMiB} MiB and ${out.plan.size.cpuCenti / 100} CPU.`, "The worker clones with a repository credential, then drops it. No container or model starts, no dollars are spent and no run slot is taken.", `${params.pin ? `Pin for ${out.plan.pinDays} days` : `Keep for ${out.plan.retentionHours} hours`}. The worker refuses if these settings change before it prepares the clone.`] };
      }
      if (name === "sandbox-pin") {
        const host = inv.hosts.find((h) => h.name === params.host), row = host?.rows?.find((r) => r.id === params.id);
        if (!row || host.stale || host.unreadable || !row.generation) return { refusal: "This workspace's current generation could not be read. Reload, or pin it from its host's CLI." };
        const request = { op: "pin", host: params.host, runId: params.id, expect: { generation: row.generation, until: row.until ?? null, pin: Boolean(row.pin) } };
        return { target: params.host, payload: { params, request }, beforeDigest: sha(row), afterDigest: sha(request), summary: [`Pin ${params.id} on ${params.host}`, `Keep it for this host's pin window (${host.settings?.sandboxPinDays ?? "not published"} days). A changed workspace is refused.`, "No container starts and no run slot is taken."] };
      }
      const shell = inv.sessions.find((s) => s.id === params.id && s.host === params.host && s.nonce === params.nonce && s.containerId === params.containerId);
      if (!shell) return { refusal: "This shell is no longer registered, or a different shell replaced it. Reload before ending a shell." };
      return { target: params.host, payload: { params }, beforeDigest: sha(shell), afterDigest: sha(params), summary: [`End the shell for ${params.id} on ${params.host}`, "The terminal that opened this exact shell is asked to close it. A replacement shell is not ended. The workspace remains kept."] };
    },
    async apply(name, entry, by) {
      const p = entry.payload;
      if (name === "sandbox-host-set") {
        const out = writeSandboxHost(hostFile, p.params.host, { target: p.params.target || null, deployment: p.params.deployment, nodePath: p.params.nodePath, cliPath: p.params.cliPath, shell: p.params.shell ?? "posix" }, { expect: p.expect, fs });
        return out.written ? { ok: true } : { invalid: refusalOf(out) };
      }
      if (name === "sandbox-end") {
        const out = await fleet.sandboxEnd(p.params);
        if (out.ended) return { ok: true };
        // Both came after the request was written, so neither may read as nothing changed (`partial`). `unconfirmed`: the
        // request was written and a read of the terminal's answer then failed, which says nothing of the terminal.
        if (out.unconfirmed) return { partial: true, invalid: SANDBOX_END_UNCONFIRMED };
        if (out.timeout) return { partial: true, invalid: SANDBOX_END_TIMEOUT };
        return { invalid: refusalOf(out) };
      }
      // Rebuild the preview over current publications/config before enqueue; the owning worker checks again.
      const current = await this.preview(name, p.params);
      if (current.refusal || current.beforeDigest !== entry.beforeDigest) return { invalid: current.refusal ?? "The sandbox settings changed since preview. Preview again." };
      const result = await fleet.sandboxPrepare({ ...p.request, by });
      if (result.refused) return { invalid: refusalOf(result) };
      // Not confirmed: Valkey unreachable while the helper had only looked the request up, and may or may not once it
      // had asked for the slot or the request (`asked`, the fleet reader's; a reader that does not say is taken as asked).
      if (result.state === "unknown") return result.asked === false ? { unreachable: true } : { invalid: SANDBOX_REQUEST_UNCONFIRMED, partial: true };
      return { ok: true, requestId: result.id, host: p.request.host };
    },
  };
}
