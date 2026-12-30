/** Person-only browser setup. Private plans and keys never enter generic tickets, flash, or live snapshots (#774). */
import * as nodeFs from "node:fs";
import { randomBytes } from "node:crypto";
import { SETUP_ENV_OPERATIONS, SETUP_OPERATIONS, SETUP_REASONS, SETUP_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { addToken, revokeToken, readTokensSnapshot, TOKEN_NAME_RE, tokenNames } from "@edgehero/pi-dispatch/console-tokens";
import { INVITE_TTL_MS, loginCodesDir, mintLoginCode, pendingInvitations, withdrawInvitations } from "./console/login-codes.mjs";
import { apiKeyVariable, nonApiKeyKind, needsHostAuthentication } from "@edgehero/pi-dispatch/provider-key";
import { acquireSetupLock, setupDeploymentIdentity } from "@edgehero/pi-dispatch/setup-lock";
import { SETUP_REASON_WORDS } from "./setup-reason-words.mjs";
import { PROVIDER_KEY_NAMES } from "./provider-key-names.mjs";
import { providerKeyOrder } from "./provider-inventory.mjs";
import { PRIVATE_INPUT_MAX, PRIVATE_INPUT_TTL_MS, PRIVATE_KEY_PENDING, makePrivateInputs } from "./private-inputs.mjs";

// Issue #1293 (PR 4): the child's two `.env` operations are no Set up action of their own: the console reaches them only
// through a host's settings actions (`host-env-set`, `host-env-unset`), for a key the registry classes `local`.
export const SETUP_ACTION_NAMES = Object.freeze([...SETUP_OPERATIONS.filter((name) => !SETUP_ENV_OPERATIONS.includes(name)), "setup-viewer-add", "setup-viewer-withdraw", "setup-viewer-revoke"]);
/** Every operation this module asks the child for: the Set up actions and the `.env` operations behind host settings. */
export const SETUP_CHILD_NAMES = Object.freeze([...SETUP_ACTION_NAMES, ...SETUP_ENV_OPERATIONS]);
const isSetupEnvAction = (action) => SETUP_ENV_OPERATIONS.includes(action);
const ENV_KEY_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;
export const SETUP_PRIVATE_TTL_MS = PRIVATE_INPUT_TTL_MS;
export const SETUP_PRIVATE_MAX = PRIVATE_INPUT_MAX;
const STARTS_WORKER = new Set(["setup-worker-install", "setup-worker-start", "setup-worker-restart"]);
/** Issue #1365: how long a service's state is shown before the setup child is asked again. Each look is two short-lived children. */
export const SETUP_SERVICES_KEEP_MS = 30_000;
/** One service as the child's `status` answers it: a start's plan read, with nothing changed. */
const serviceStateOf = got => got?.state === "applied" ? { state: "running" } : got?.state === "unchanged" ? { state: "stopped" }
  : got?.reason === "missing-service" ? { state: "not-installed" } : { state: "refused", reason: SETUP_REASONS.includes(got?.reason) ? got.reason : "unavailable" };
export const isSetupKeyAction = action => action === "setup-provider-key" || action === "setup-provider-key-replace";
const KEY_SLOT = name => typeof name === "string" && /^[A-Z][A-Z0-9_]*$/.test(name) && nonApiKeyKind(name) === null;
const canonicalKey = provider => needsHostAuthentication(provider) ? null : apiKeyVariable(typeof provider === "string" && Object.hasOwn(PROVIDER_KEY_NAMES, provider) ? PROVIDER_KEY_NAMES[provider] : []);
const aliasesFor = key => Object.keys(PROVIDER_KEY_NAMES).filter(provider => canonicalKey(provider) === key).sort();
// Issue #1125: an Add on a slot pi reads before a variable that is set (a Qwen Token Plan provider on the region variable
// both plans shared) moves this provider's future jobs to the new key, and the write leaves that variable for the other
// providers whose candidates name it ("can": the sibling plan reads it only while its own variable is unset).
const fallbackLine = plan => {
  const others = Object.keys(PROVIDER_KEY_NAMES).filter(provider => !plan.aliases.includes(provider) && PROVIDER_KEY_NAMES[provider].includes(plan.fallbackKey)).sort();
  return `Future ${plan.provider} jobs use ${plan.key} instead of ${plan.fallbackKey}, which pi reads only while ${plan.key} is unset. The write leaves ${plan.fallbackKey} in place${others.length ? `, since pi can still read it for ${others.join(", ")}` : ""}.`;
};
const EFFECT_WORDS = Object.freeze({ "write-worker-unit": "Write the worker user service", "write-receiver-unit": "Write the receiver user service", "start-worker": "Start the worker", "start-receiver": "Start the receiver", "stop-worker": "Stop the worker", "stop-receiver": "Stop the receiver", "restart-worker": "Restart the worker", "restart-receiver": "Restart the receiver", "write-stack-files": "Write the deployment's runtime stack files", "start-valkey": "Start the deployment's Valkey", "start-proxy": "Start the deployment's egress proxy", "start-keeper": "Start the rootless network keeper", "write-provider-key": "Write the provider API key once", "publish-doctor": "Run non-live doctor and publish its sanitized checks", "write-env": "Write the key in the deployment's .env", "restart-valkey": "Start Valkey again", "remove-worker-unit": "Remove the worker user service. The queue, the proxy, your files and what waits in line stay", "remove-receiver-unit": "Remove the receiver user service. Your files stay" });
const problem = (refusal, status = 409) => ({ refusal, status });
const invalid = (text, partial = false) => ({ invalid: text, ...(partial ? { partial: true } : {}) });
const configurationDrift = exposure => exposure?.reason === "configuration-drift" ? "The deployment configuration changed or conflicts with this console environment. Review the shell/deployment overrides and restart the console before previewing again. Nothing was started." : null;
const stepOf = action => isSetupEnvAction(action) ? "env" : action.startsWith("setup-worker-") ? "worker" : action.startsWith("setup-receiver-") ? "forge" : action === "setup-egress-start" ? "egress" : isSetupKeyAction(action) ? "provider" : action === "setup-doctor" ? "doctor" : "token";

/**
 * All dependencies are explicit; production supplies the fixed worker child and the real session/token readers.
 * `privateInputs` is the console's one private input store (`private-inputs.mjs`, issue #1293 PR 5), shared with a host's
 * sealed secrets so one key per session and 32 per process hold across both; without one this module keeps its own.
 */
export function makeSetupActions({ broker, enabled = false, reason = null, entryLoose = null, operations = SETUP_ACTION_NAMES, deployment, tokensPath, provider = null, readExposure = async () => ({ complete: false }), readPausedClose = async () => [], sessions, readTokens, isAuthorized, now = Date.now, fs = nodeFs, random = randomBytes, mintCode = mintLoginCode, interval = setInterval, clearIntervalFn = clearInterval, ttlMs = SETUP_PRIVATE_TTL_MS, maxPrivate = SETUP_PRIVATE_MAX, privateInputs = null } = {}) {
  const store = privateInputs ?? makePrivateInputs({ now, random, interval, clearIntervalFn, ttlMs, max: maxPrivate });
  const ownStore = privateInputs === null;
  const held = store.held;
  /** This module's own entries in the shared store: a secret's preview is never this module's to discard or redeem. */
  const mine = () => [...held.entries()].filter(([, entry]) => entry.owner === "setup");
  const progress = new Map();
  const active = new Map();
  let closed = false;
  const initialDeployment = setupDeploymentIdentity(deployment, { fs });
  const sameDeployment = () => {
    const current = setupDeploymentIdentity(deployment, { fs });
    return initialDeployment !== null && current !== null && JSON.stringify(current) === JSON.stringify(initialDeployment);
  };
  function currentProvider() {
    let selected;
    try { selected = typeof provider === "function" ? provider() : provider; } catch { return null; }
    return typeof selected === "string" && Object.hasOwn(PROVIDER_KEY_NAMES, selected) ? selected : null;
  }
  function currentProviderKey() {
    const key = canonicalKey(currentProvider());
    return KEY_SLOT(key) ? key : null;
  }
  const granted = () => enabled === true && !closed && sameDeployment();
  function authorized(session) {
    if (!sameDeployment()) {
      for (const [ref] of mine()) discard(ref);
      for (const entry of active.values()) entry.controller.abort();
      return false;
    }
    if (!granted() || session?.role !== "operator" || typeof session.id !== "string") return false;
    try {
      if (typeof isAuthorized === "function") return isAuthorized(session) === true;
      const file = readTokens?.()?.file;
      const current = file && sessions?.peek?.(session.id, file);
      return current?.role === "operator" && current.name === session.name;
    } catch { return false; }
  }
  function discard(ref) {
    if (held.get(ref)?.owner === "setup") store.discard(ref);
  }
  function endSession(id) {
    // Sign-out ends every private input of the session, a sealed secret's included: the store is one.
    store.endSession(id);
    for (const entry of active.values()) if (entry.session.id === id) entry.controller.abort();
  }
  function sweep() {
    // The store's own sweep asks each entry's `authorized` (this module's for its own) and its expiry.
    store.sweep();
    for (const entry of active.values()) if (!authorized(entry.session)) entry.controller.abort();
  }
  const timer = interval(sweep, 250);
  timer?.unref?.();
  function hold(action, session, data, value) {
    sweep();
    const got = store.hold({ ...data, owner: "setup", action, session, value: value ? value : null, key: isSetupKeyAction(action), authorized });
    if (got.refusal) return problem(got.refusal === PRIVATE_KEY_PENDING ? got.refusal : "Setup has reached its private preview limit. Confirm or cancel an existing preview before retrying.", got.status);
    const ref = got.ref, expiresAt = got.expiresAt;
    return { target: action.startsWith("setup-viewer-") ? data.name : stepOf(action), payload: { setupRef: ref }, ttlMs: expiresAt - now(), expiresAt, onDiscard: () => discard(ref) };
  }
  function tokenSnapshot() {
    const got = readTokensSnapshot({ path: tokensPath, fs });
    return got.file ? got : null;
  }
  async function preview(action, body, { session, signal } = {}) {
    if (!authorized(session)) return problem(reason ?? "Local host setup is unavailable for this sign-in. Use the terminal commands.", 403);
    if (!SETUP_CHILD_NAMES.includes(action)) return problem("Unknown setup action.", 400);
    if (!operations.includes(action)) return problem("This operation is unavailable for the local deployment. Use its applicable terminal instructions.", 403);
    if (signal?.aborted) return problem("The setup preview was disconnected. Enter its inputs again.");
    if (action.startsWith("setup-viewer-")) {
      const name = body.name;
      if (typeof name !== "string" || !TOKEN_NAME_RE.test(name)) return problem("A viewer name uses 1 to 32 lowercase letters, digits, dots, underscores or hyphens.", 400);
      const before = tokenSnapshot();
      if (!before) return problem("The protected tokens file could not be read. Run pi-dispatch doctor on the host.");
      // Every name the file holds, one kept for a role this console does not know included (issue #761).
      const viewer = before.file.tokens.find(t => t.name === name && t.role === "viewer") ?? null;
      if (action === "setup-viewer-add" && viewer === null && tokenNames(before.file).includes(name)) return problem("That name has a token here that is no viewer's. Choose another name.");
      if (action !== "setup-viewer-add" && viewer === null) return problem(`${name} is no viewer of this console. Reload the page; an operator's or an agent's token is ended on the host.`);
      // The entry as it is now is what the confirm acts on: one that was made again under the name since is never taken for it.
      const identity = viewer === null ? null : { sha256: viewer.sha256, createdAt: viewer.createdAt, role: "viewer" };
      const waiting = pendingInvitations({ dir: loginCodesDir(tokensPath), fs, now, file: before.file }).filter(i => i.name === name);
      if (action === "setup-viewer-withdraw" && waiting.length === 0) return problem(`No invitation of ${name} waits: it was opened, or it ended. Revoke lets ${name} no longer in.`);
      const summary = action === "setup-viewer-add"
        ? [viewer === null ? `Invite ${name}` : `Invite ${name} again`, `${name} may look, and change nothing: where work is, what it delivered and what it cost, with no title and no text.`, "The link works once and for a day. Send it yourself; whoever holds it can come in as this person. They need a way to reach this console.", ...(waiting.length > 0 ? ["The link they have not opened yet stops working."] : [])]
        : action === "setup-viewer-withdraw" ? [`Take back the invitation of ${name}`, `The link stops working. ${name} was not in yet.`]
        : [`Let ${name} no longer in`, `${name} is signed out at once, in every browser. Nothing else changes, for ${name} never changed anything. There is no Undo: a new invitation lets ${name} in again.`, ...(waiting.length > 0 ? ["The link they have not opened yet stops working."] : [])];
      return { ...hold(action, session, { name, before, identity }), summary };
    }
    // Issue #1293: a `local` key's change, its name and value checked again by the child, which plans it.
    let envInput = null;
    if (isSetupEnvAction(action)) {
      if (typeof body.key !== "string" || !ENV_KEY_NAME.test(body.key) || (action === "setup-env-set") !== (typeof body.value === "string")) return problem("The key or its value does not hold to the host settings contract; nothing was changed.", 400);
      envInput = { key: body.key, ...(action === "setup-env-set" ? { value: body.value } : {}) };
    }
    let value, selectedProvider, keyHold = null, keepKey = false;
    if (isSetupKeyAction(action)) {
      selectedProvider = body.provider;
      if (!KEY_SLOT(canonicalKey(selectedProvider))) return problem("Select a provider with a supported canonical API key slot.", 400);
      value = body.value;
      body.value = undefined;
      if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value, "utf8") > SETUP_LIMITS.keyBytes || /[\u0000-\u0020\u007f]|\$|`/.test(value)) return problem("Enter an API key of at most 4 KiB without whitespace, controls or command references. Nothing was saved.", 400);
      // Count, expire and cancel private input while its metadata-only host planner is still in flight.
      keyHold = hold(action, session, { plan: null, exposure: null, controller: new AbortController() }, value);
      value = undefined;
      if (keyHold.refusal) return keyHold;
      const ref = keyHold.payload.setupRef, abort = () => discard(ref);
      signal?.addEventListener("abort", abort, { once: true });
      held.get(ref).stopListening = () => signal?.removeEventListener("abort", abort);
      if (signal?.aborted) abort();
    }
    try {
      if (keyHold && !held.has(keyHold.payload.setupRef)) return problem("The private setup preview was disconnected. Enter its inputs again.");
      let exposure = null;
      if (STARTS_WORKER.has(action)) {
        try { exposure = await readExposure(); } catch { exposure = null; }
        if (exposure?.complete !== true || !Number.isSafeInteger(exposure.at) || !Array.isArray(exposure.lines)) return problem(configurationDrift(exposure) ?? "Current queue and cron exposure could not be read completely. Nothing was started; check Valkey and preview again.");
      }
      let got;
      try { got = await broker?.preview(action, isSetupKeyAction(action) ? { provider: selectedProvider } : envInput ?? {}, keyHold ? { signal: held.get(keyHold.payload.setupRef).controller.signal, isAuthorized: () => authorized(session) } : {}); }
      catch {
        if (keyHold && !held.has(keyHold.payload.setupRef)) return problem("The private key input expired or its sign-in ended while planning. Enter it again.");
        return problem("The local setup planner could not be reached. Use its terminal command.", 503);
      }
      if (!authorized(session)) return problem("The setup sign-in ended while planning. Nothing was changed.", 403);
      if (keyHold && (!held.has(keyHold.payload.setupRef) || keyHold.expiresAt <= now())) return problem("The private key input expired or was cancelled while planning. Enter it again.");
      if (!got || got.state === "refused" || !got.plan && got.state !== "unchanged") return problem(SETUP_REASON_WORDS[got?.reason] ?? "The local setup planner could not return a valid plan.");
      if (got.state === "unchanged") return { unchanged: SETUP_REASON_WORDS[got.reason] ?? "No host change is needed.", ...(envInput ? { envPlan: got.plan } : {}) };
      if (envInput && (got.plan.component !== "env" || got.plan.key !== envInput.key || (got.plan.after.value ?? undefined) !== envInput.value)) return problem("The key or value the host planned is not the one asked for. Nothing was changed.");
      if (isSetupKeyAction(action)) {
        const canonical = canonicalKey(got.plan.provider);
        const aliases = aliasesFor(canonical);
        if (got.plan.provider !== selectedProvider || !KEY_SLOT(got.plan.key) || got.plan.key !== canonical || got.plan.mode !== (action === "setup-provider-key-replace" ? "replace" : "add") || (got.plan.mode === "replace") !== (got.plan.source === "deployment-env") || !Array.isArray(got.plan.aliases) || JSON.stringify([...got.plan.aliases].sort()) !== JSON.stringify(aliases) || !["deployment-env", "pi-api-key", "fallback-key", "none"].includes(got.plan.source) || (got.plan.source === "fallback-key") !== (got.plan.fallbackKey !== undefined) || got.plan.fallbackKey !== undefined && !providerKeyOrder(got.plan.provider).behind.includes(got.plan.fallbackKey)) return problem("The selected provider, key slot or operation could not be verified. Nothing was saved.");
      }
      const stored = keyHold ?? hold(action, session, { plan: got.plan, exposure }, value);
      if (stored.refusal) return stored;
      if (keyHold) Object.assign(held.get(keyHold.payload.setupRef), { plan: got.plan, exposure });
      const effects = got.plan.effects.map(effect => EFFECT_WORDS[effect]).filter(Boolean);
      const keySummary = isSetupKeyAction(action) ? [
        `${got.plan.mode === "replace" ? "Replace" : "Add"} ${got.plan.key} for ${got.plan.provider}; the value is never shown.`,
        ...(got.plan.aliases.length > 1 ? [`Shared slot: ${got.plan.aliases.join(", ")}. Every listed provider uses this same deployment key.`] : []),
        ...(got.plan.mode === "replace" ? ["The previous deployment key is overwritten and is not retained for Undo. Provider-side revocation remains a separate action."] : []),
        ...(got.plan.source === "pi-api-key" ? ["Use the deployment key for future jobs instead of the current pi API-key fallback. The pi credential file is not changed."] : []),
        ...(got.plan.source === "fallback-key" ? [fallbackLine(got.plan)] : []),
        "Default provider, models, roles, routing, allowlists and budgets stay unchanged. Saving makes no paid validation call.",
        "A running worker needs a separately confirmed restart to load it. Keep the previous provider-side key valid until reload is verified, then revoke it at the provider if appropriate.",
      ] : [];
      // Issue #1567: what waits on this machine for an answer closes with its worker.
      const closes = ["setup-worker-stop", "setup-worker-restart", "setup-worker-uninstall"].includes(action) ? await readPausedClose() : [];
      if (action === "setup-worker-stop" && closes.length > 0) closes.push("No run starts here while the worker is stopped.");
      if (action === "setup-worker-uninstall") closes.push("No run starts here until a worker is installed again.");
      const summary = [isSetupKeyAction(action) ? keySummary[0] : effects[0] ?? "Confirm host setup", `On ${got.plan.host}, as account ${got.plan.account}, through ${got.plan.manager}.`, ...effects.slice(1), ...(exposure?.lines ?? []), ...(action.endsWith("-stop") || action.endsWith("-restart") ? ["SIGTERM can interrupt in-flight work, including a job admitted after this preview. Stopping cannot undo money already spent."] : []), ...closes, ...keySummary.slice(1)];
      const ttlMs = stored.expiresAt - now();
      if (ttlMs <= 0) return problem("The private setup preview expired while planning. Enter its inputs again.");
      keepKey = true;
      return { ...stored, ttlMs, summary, ...(envInput ? { envPlan: got.plan } : {}), ...(got.plan.unit ? { unit: { ...got.plan.unit, gone: action.endsWith("-uninstall") } } : {}) };
    } finally {
      if (keyHold && !keepKey) keyHold.onDiscard();
    }
  }
  async function apply(action, entry, { session } = {}) {
    const ref = entry.payload?.setupRef;
    // Redemption burns private input even when the caller/action is wrong; another writer's entry is never this one's.
    const privateEntry = held.get(ref)?.owner === "setup" ? store.take(ref) : null;
    if (!privateEntry) return invalid("The private setup preview expired or was cancelled. Enter its inputs and preview again.");
    const controller = new AbortController();
    let viewerLock;
    try {
      if (active.size > 0) return invalid("Another setup operation is still running. Wait for its result before previewing again.");
      if (privateEntry.session.id !== session?.id || privateEntry.action !== action || privateEntry.expiresAt <= now() || !authorized(session)) return invalid("The setup sign-in, action or private preview changed. Preview again.");
      active.set(ref, { session: privateEntry.session, controller });
      if (action.startsWith("setup-viewer-")) {
        viewerLock = acquireSetupLock(deployment, { fs, random, by: "console" });
        if (viewerLock.refusal) return invalid("Another host setup operation holds this deployment lock, or the deployment cannot be verified. Inspect the host and preview again after it finishes.");
        if (!authorized(session)) return invalid("The setup sign-in ended before the viewer write. Nothing was changed.");
        const { name, identity, before } = privateEntry, dir = loginCodesDir(tokensPath);
        const same = file => file?.tokens.some(t => t.name === name && t.sha256 === identity.sha256 && t.createdAt === identity.createdAt && t.role === "viewer") === true;
        if (action === "setup-viewer-revoke") {
          const result = revokeToken({ path: tokensPath, name, identity, fs, random });
          if (result.invalid) return invalid("The viewer entry or tokens file changed; nothing was revoked.");
          // Its link would be refused all the same, since its entry is gone: this only takes the file away.
          withdrawInvitations({ dir, name, fs, now });
          return { ok: true, state: "applied" };
        }
        // Taken back first, by the one unlink that wins: from here nobody comes in by it.
        const taken = identity === null ? { removed: 0, left: 0, made: null } : withdrawInvitations({ dir, name, fs, now });
        if (taken.left > 0) return invalid(`The invitation of ${name} could not be taken back, so its link may still work. Revoke ${name} instead.`);
        if (action === "setup-viewer-withdraw") {
          if (taken.removed === 0) return invalid(`Nothing was taken back: ${name} came in a moment ago, or the link ended. Revoke lets ${name} no longer in.`);
          // The entry goes with the link it was made for: nobody ever came in by it. One that was changed on the host since is somebody's, and stays.
          const gone = taken.made === null || !same(tokenSnapshot()?.file) ? { ok: true } : revokeToken({ path: tokensPath, name, identity: { sha256: taken.made.sha256, createdAt: taken.made.createdAt, role: "viewer" }, fs, random });
          return gone.invalid ? invalid(`The link no longer works, but ${name} is still in the list: the tokens file could not be written. Revoke takes the name out.`, true) : { ok: true, state: "applied" };
        }
        let entry = identity, made = taken.made !== null;
        if (identity === null) {
          const result = addToken({ path: tokensPath, name, role: "viewer", expect: before.text, invitedBy: session.name, fs, random, now });
          if (!result.entry) return invalid("The tokens file changed or the viewer could not be saved. Review it on the host before retrying.");
          delete result.token;
          entry = result.entry;
          made = true;
        }
        // As the file is now: everyone may have been signed out since the preview, and a link bound to before that would be refused.
        const file = tokenSnapshot()?.file ?? null;
        if (identity !== null && !same(file)) return invalid(`The token of ${name} changed after the preview, so no link was made. Preview again.`);
        const binding = { sha256: entry.sha256, createdAt: entry.createdAt, role: "viewer", generation: (file ?? before.file).generation };
        const mintAt = now();
        const minted = mintCode({ dir, name, binding, by: session.name, made, fs, random, now: () => mintAt });
        if (!minted.code) return invalid(`Viewer ${name} was saved, but no invitation could be made. Invite ${name} again; on the host, pi-dispatch-console token revoke --name ${name} removes it.`, true);
        // `invite` tells the link's own page to ask before it signs anybody in. Who invites, and whom, it reads from this console.
        return { ok: true, state: "applied", invitation: { href: `/login/code#${minted.code}&invite=1`, expiresAt: mintAt + INVITE_TTL_MS, name } };
      }
      if (STARTS_WORKER.has(action)) {
        let exposure;
        try { exposure = await readExposure(); } catch { exposure = null; }
        if (exposure?.complete !== true) return invalid(configurationDrift(exposure) ?? "Current queue and cron exposure could not be rechecked. Nothing was started.");
        if (privateEntry.exposure?.identity && exposure.identity !== privateEntry.exposure.identity) return invalid("Queue or cron exposure changed after preview. Nothing was started; preview it again.");
      }
      if (!authorized(session)) return invalid("The setup sign-in ended before dispatch. Nothing was started.");
      const input = isSetupKeyAction(action) ? { provider: privateEntry.plan.provider, key: privateEntry.plan.key, value: privateEntry.value.toString("utf8") } : isSetupEnvAction(action) ? { key: privateEntry.plan.key, ...(action === "setup-env-set" ? { value: privateEntry.plan.after.value } : {}) } : {};
      const step = stepOf(action);
      const update = (state, stage, reason = null) => progress.set(step, { id: ref, step, state, stage, atMs: now(), ...(reason ? { reason } : {}), host: privateEntry.plan.workerName ?? privateEntry.plan.host });
      update("starting", "dispatched");
      let result;
      try {
        let dispatched;
        try { dispatched = broker.apply(action, { expected: privateEntry.plan.digest, input }, { signal: controller.signal, isAuthorized: () => authorized(session) }); }
        finally {
          // The fixed broker serializes stdin before yielding. Parent private input ends at dispatch,
          // even when the child needs its whole bounded lifetime to finish the operation.
          input.value = undefined;
          privateEntry.value?.fill(0);
          privateEntry.value = null;
        }
        result = await dispatched;
      }
      catch { result = { state: "unknown", reason: "readback-unavailable" }; }
      const state = result?.state;
      const why = SETUP_REASON_WORDS[result?.reason] ?? "The host operation has an unknown outcome. Inspect the host before retrying.";
      if (state === "applied" || state === "unchanged") {
        update(STARTS_WORKER.has(action) ? "starting" : "applied", STARTS_WORKER.has(action) ? "waiting-heartbeat" : "complete");
        return { ok: true, state, setup: { step, stage: STARTS_WORKER.has(action) ? "waiting-heartbeat" : "complete", reason: result.reason } };
      }
      update(state === "partial" || state === "unknown" ? state : "refused", "complete", result?.reason);
      return invalid(why, state === "partial" || state === "unknown");
    } finally {
      viewerLock?.release?.();
      privateEntry.value?.fill(0);
      privateEntry.value = null;
      active.delete(ref);
      forgetServices();
    }
  }
  /**
   * Issue #1365: how the worker's and the receiver's service stand on this machine, for Setup's table. A page never waits for it:
   * it is given what was read last, null before the first answer, and the next look runs beside it.
   */
  const services = { at: null, value: null, pending: null, turn: 0 };
  function readServices() {
    if (!granted() || typeof broker?.status !== "function") return null;
    // A change that is being made is not looked at half way.
    if (services.pending === null && active.size === 0 && (services.at === null || now() - services.at >= SETUP_SERVICES_KEEP_MS)) {
      const turn = services.turn;
      const one = name => Promise.resolve().then(() => broker.status(name)).then(serviceStateOf, () => serviceStateOf(null));
      services.pending = Promise.all([one("setup-worker-start"), one("setup-receiver-start")]).then(([worker, receiver]) => {
        if (turn === services.turn && !closed) Object.assign(services, { at: now(), value: { worker, receiver } });
      }).finally(() => { services.pending = null; });
    }
    return services.value;
  }
  /** After an operation the last look says nothing any more. */
  const forgetServices = () => { services.turn += 1; services.at = null; services.value = null; };
  function state(role, snapshot) {
    for (const [step, entry] of progress) {
      if (entry.stage !== "waiting-heartbeat" && !(entry.step === "worker" && entry.state === "timeout")) continue;
      const hosts = snapshot?.hostBudgets;
      const readAt = snapshot?.hostsReadAt;
      // Age belongs to the registry observation, not the time this cached snapshot is rendered.
      // Valkey's expiry age avoids promoting a worker timestamp from a skewed host clock.
      const observed = Number.isSafeInteger(readAt) && readAt > entry.atMs && readAt <= now() && !snapshot?.queue?.fleetDegraded;
      const hit = observed && Array.isArray(hosts) && hosts.some(h => h.name === entry.host && Number.isSafeInteger(h.ttlAgeMs) && h.ttlAgeMs >= 0 && h.ttlAgeMs <= 60_000 && readAt - h.ttlAgeMs > entry.atMs);
      if (hit) { const { reason: _reason, ...ready } = entry; progress.set(step, { ...ready, state: "applied", stage: "complete" }); }
      else if (now() - entry.atMs >= SETUP_LIMITS.readinessMs) progress.set(step, { ...entry, state: "timeout", stage: "complete", reason: "readback-unavailable" });
    }
    const providerKey = currentProviderKey();
    // Issue #1371: an `unsafe-entry` refusal's loose path and mode, and the folder it is judged against, for an operator alone.
    const loose = !granted() && reason === "unsafe-entry" && role === "operator" && entryLoose ? { entryLoose, deployment } : {};
    return { enabled: granted(), reason: granted() ? null : reason ?? "Host setup is not enabled on this console; use the terminal commands.", ...loose, actions: granted() && role === "operator" ? SETUP_ACTION_NAMES.filter(name => operations.includes(name)) : [], providerKey: role === "operator" ? providerKey : null, progress: [...progress.values()].map(({ host, ...safe }) => safe), allowlistCount: null, services: readServices() };
  }
  // `granted` alone, for a page that only needs to know whether to send a person to /setup (issue #849): the deployment check, without the provider read `state` makes.
  return { preview, apply, state, discard, endSession, granted,
    cancel({ sessionId, ref }) { const entry = held.get(ref); if (entry?.session.id === sessionId) discard(ref); },
    close() { closed = true; clearIntervalFn(timer); for (const [ref] of mine()) discard(ref); if (ownStore) store.close(); for (const entry of active.values()) entry.controller.abort(); },
    privateSize: () => mine().length,
  };
}
