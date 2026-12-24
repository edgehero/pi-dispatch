/**
 * Whether a kept workspace may be opened with a port published (issue #1360), from what its host published: the console's
 * half of a rule the opener and the host's own CLI each hold again by themselves. PURE: no I/O and no clock.
 *
 * NOT KNOWN IS A NO. Only a host that says its egress policy is off gets a link with a port: a shell on the policy's own
 * network publishes nothing on docker, and on podman would publish a way in that the policy does not name (issue #362). A
 * host whose publication is old, unreadable or missing has not said so, and the page says that in place of a link that the
 * host would then refuse.
 *
 * WHAT IS NOT DECIDED HERE, since no console can see it: whether something on that host already listens on the port, which
 * the host's CLI asks before it starts anything, and the policy a prepared workspace was prepared under.
 */
import { canonicalPublish, publishPorts } from "@edgehero/pi-dispatch/sandbox-publish";

/** The most of a typed port a page takes at all; the longest one there is has 11 characters. */
export const PORT_TEXT_MAX = 64;

export const PORT_WORDS = Object.freeze({
  notPort: "is not a port. Enter one number from 1 to 65535, or two as host:shell, such as 8080:3000. It takes no address: a port is always bound to 127.0.0.1.",
  open: "A shell is open on this workspace already, and a port is published only when a shell starts. End that shell first; the workspace stays.",
});

const settingsUnknown = (host) => `Whether ${host}’s egress policy is off is not known: it has published no current settings that this console can read. A port is published only where the policy is off.`;
const egressOn = (host) => `Refused: ${host}’s egress policy is on, and a shell then joins a network of the policy’s own, where no port is published. That policy is set on ${host} itself, and turning it off opens the whole internet to every job there too.`;

/**
 * `{ port, ports }` for a link that may be drawn, or `{ refusal }`. `host` is the inventory's row of the host named, `sessions`
 * the shells that are registered, `raw` what was typed.
 */
export function sandboxPort({ raw, host, id, sessions = [] }) {
  const port = canonicalPublish(raw);
  if (port === null) return { refusal: `“${raw}” ${PORT_WORDS.notPort}` };
  if (!host || host.stale || host.unreadable || typeof host.settings?.egress !== "boolean") return { refusal: settingsUnknown(host?.name ?? "this host") };
  if (host.settings.egress) return { refusal: egressOn(host.name) };
  if (sessions.some((s) => s.host === host.name && s.id === id)) return { refusal: PORT_WORDS.open };
  return { port, ports: publishPorts(port) };
}
