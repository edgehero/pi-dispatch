/** Credential-free terminal handoff, shared by the run, host and Sandboxes screens (#771). */
import { buildSandboxOpenUrl } from "@edgehero/pi-dispatch/opener-protocol";
import { sandboxCommand } from "@edgehero/pi-dispatch/sandbox-hosts";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { shellsShort } from "./panels/common.mjs";

/** Only already-registered shells on hand-enrolled hosts get a browser route; unopened workspaces never do. */
export function sandboxBrowserLink(view, shell, { kind = null } = {}) {
  if (view.role !== "operator" || view.readOnly || !view.data?.browserGateways?.enabledHosts?.includes(shell?.host)) return null;
  if (!view.data.browserGateways.sessions?.some((s) => s.host === shell.host && s.id === shell.id && s.containerId === shell.containerId && s.nonce === shell.nonce)) return null;
  if (view.query?.gatewaySelect && view.query.host !== shell.host) return null;
  const driver = view.data.browserGateways.drivers?.find((s) => s.host === shell.host && s.id === shell.id && s.containerId === shell.containerId && s.nonce === shell.nonce);
  const mode = kind ?? (driver?.watching && driver.by !== view.name ? "watch" : "drive");
  if (!["drive", "watch"].includes(mode) || mode === "watch" && !driver?.watching || mode === "drive" && driver && driver.by !== view.name) return null;
  const href = `/sandbox/gateway/launch?${new URLSearchParams({ host: shell.host, id: shell.id, ...(mode === "watch" ? { kind: "watch" } : {}) })}`;
  const link = html`<a class="btn btn--sm sandbox-browser sandbox-opener${mode === "watch" ? " sandbox-watch" : ""}" data-sandbox-kind="${mode}" href="${href}" target="${view.query?.gatewaySelect ? "_self" : "_blank"}" rel="noopener noreferrer">${ui.icon(mode === "watch" ? "eye" : "globe", { size: "sm" })}${mode === "watch" ? "Watch" : "Open in browser"}</a>`;
  // A token name can own several sign-ins. It cannot tell this cached view whether the driver is this session.
  // Offer both checked paths in that ambiguous case; the broker alone decides self-watch by original session.
  return kind === null && driver?.watching && driver.by === view.name ? html`${link}${sandboxBrowserLink(view, shell, { kind: "watch" })}` : link;
}

/**
 * The opener's one-time install on the person's OWN computer (issue #1293 PR 6): folded below Open in Terminal, since it
 * installs the handler that button opens, which no host can do for a person, and the page's own button stays the way in.
 */
export const OPENER_INSTALL_ARGV = Object.freeze(["pi-dispatch", "opener", "install", "--config", "sandbox-hosts.json"]);
export const openerInstallFold = () => ui.fallback([[...OPENER_INSTALL_ARGV]], { host: "On this computer, not a host: it installs the handler Open in Terminal uses, from the opener hosts file, which no host can do for you." });

/** This host's own spelling of the command, for a terminal already on it: what the fold shows where no target is set. */
const localArgv = (id, verb, publish) => ["pi-dispatch", "sandbox", id, ...(verb === "attach" ? ["--attach"] : []), ...(publish === null ? [] : ["--publish", publish])];

/**
 * A workspace's or a shell's command, folded below its Open in Terminal (issue #1293: buttons, not commands), without an
 * extra opener or install guide. The remote script sits in a fold of its own above it; in a list (`list`) only a PowerShell
 * host's, whose command alone cannot be read, and where no target is set the way to set one is named. `publish` is the port
 * of the link it stands under (issue #1360), so the command and the link open the same thing. `unread` says the targets
 * could not be read, which is not that none is set.
 */
export function sandboxCopy({ id, host, verb = "open", config = null, unread = false, publish = null, list = false, lead = null } = {}) {
  let command = null;
  if (config) { try { command = sandboxCommand(config, { verb, id, host, ...(publish === null ? {} : { publish }) }); } catch { /* The mapping needs repair; the host-local command remains selectable. */ } }
  return html`<aside data-sandbox-command>${lead}${command?.remoteScript && (!list || config?.hosts?.[host]?.shell === "powershell") ? html`<details><summary>Remote command</summary><pre class="code">${command.remoteScript}</pre></details>` : null}${ui.fallback([command?.argv ?? localArgv(id, verb, publish)], { host: command?.argv ? `For ${host}, using its saved deployment settings.` : `Run on ${host} as the worker account, with its sandbox settings loaded.${!list ? "" : unread ? " The terminal targets could not be read, so the remote command is not known." : " Set its terminal target in its machine's Settings for the remote command."}` })}</aside>`;
}

/** The opener's link as a button, or null for an id, a host or a port no link can hold. */
export function sandboxNativeLink({ id, host, verb = "open", publish = null, label = "Open in Terminal", kind = "sm", icon = null } = {}) {
  try { return html`<span class="sandbox-opener">${ui.outLink({ href: buildSandboxOpenUrl({ verb, id, host, ...(publish === null ? {} : { publish }) }), label, btn: kind, icon })}</span>`; }
  catch { return null; }
}

const driverOf = (view, shell) => view.data?.browserGateways?.drivers?.find((s) => s.host === shell?.host && s.id === shell?.id && s.containerId === shell?.containerId && s.nonce === shell?.nonce) ?? null;

/** Who drives a shell in the browser and who watches; null where nobody does. Native registration.by names the opener; only the separately authenticated room identifies a browser driver. */
export function sandboxDriverText(view, shell) {
  // Issue #1360: a list that is cut or holds a registration that does not parse was read, as the run page says of it.
  const short = shellsShort({ browserGateways: view.data?.browserGateways }), driver = driverOf(view, shell);
  if (driver === null) return short === null ? null : short === "unread" ? html`Browser driver and watcher status could not be read.` : html`Who drives it in the browser is not known: not every shell is in the gateway’s list.`;
  return html`${driver.by} is driving in the browser${driver.watching ? ", and lets operators watch." : ". Watching is off."}${driver.watchers?.length ? html` Watching now: ${driver.watchers.map((w) => w.name).join(", ")}.` : null}${short === "unread" ? " Other browser status could not be read." : ""}`;
}

/** The same as a line of the run page's Workspace row. */
export function sandboxDriverLine(view, shell) {
  const text = sandboxDriverText(view, shell);
  return text === null ? null : html`<p class="sx-open__s"${driverOf(view, shell) === null ? html` role="status"` : null}>${text}</p>`;
}

/** Open in Terminal with its command folded below it, for a row of a list (the host page's kept workspaces). */
export function sandboxLinks({ id, host, config = null, unread = false } = {}) {
  const link = sandboxNativeLink({ id, host });
  if (link === null) return html`<p class="card__sub">The sandbox id or host is not usable. Inspect this workspace on its host.</p>`;
  return sandboxCopy({ id, host, config, unread, list: true, lead: link });
}
