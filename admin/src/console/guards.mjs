/**
 * The console's request guards (issue #640, REQ-CONSOLE-SECURITY clauses b, c and d). Each is a pure function that
 * returns a refusal sentence or null, so the dispatcher in `server.mjs` can apply them from the route table and a test
 * can drive each one without a socket.
 *
 * THE HOST CHECK IS BY HOSTNAME, NEVER BY PORT. `ssh -L 8080:127.0.0.1:4790` makes the browser send
 * `Host: localhost:8080`, so pinning the configured `host:port` would refuse every tunnel on another local port. DNS
 * rebinding is defeated by the NAME: a rebound page is still addressed as `evil.test`, and that name is not on the
 * list whatever port it carries.
 *
 * THE CONTAINER GATEWAY NAMES ARE REFUSED ALWAYS. On Docker Desktop `host.docker.internal` reaches the host's own
 * loopback listeners, so a job container is a client of a loopback-only console unless its Host is refused. Adding
 * one of these names to PI_CONSOLE_ALLOWED_HOSTS is refused at startup (`config.mjs`) rather than honoured here, so
 * no configuration can reopen that path. This stops a browser and any client that keeps the name it dialled; a program
 * in a job can send `Host: localhost` instead, so against a job the token is the barrier and the unix socket the cure.
 *
 * WRITES NEED `Sec-Fetch-Site: same-origin` EXACTLY. Browsers ignore ports when deciding "site", so a page served by
 * any other app on `localhost:3000` is `same-site` to the console and receives its `SameSite=Strict` cookie. Only
 * `same-origin` proves the request came from the console's own pages. Where the header is absent (an old engine, a
 * non-browser client), `Origin` must equal `http://<Host>`; it is checked in BOTH cases, so a missing `Origin` on a
 * write is a refusal even beside a `same-origin` claim.
 */
import { isJsonContentType } from "@edgehero/pi-dispatch/http-body";
import { CONSOLE_HOSTNAME } from "@edgehero/pi-dispatch/console-probe";

/** The names a container uses to reach the host it runs on. Never a valid console Host, whatever is configured. */
export const GATEWAY_HOSTS = Object.freeze(["host.docker.internal", "host.containers.internal", "gateway.docker.internal"]);

/**
 * The loopback names a browser on this host uses for the console. Extras come from PI_CONSOLE_ALLOWED_HOSTS. Since issue
 * #882 the console's own name, `pi-dispatch.localhost` (`CONSOLE_HOSTNAME`), the one every command prints: exactly that
 * name, not every `.localhost` one, so a page another local tool serves under some other `.localhost` name is refused as
 * any other name is. It keeps rebinding out for the reason `localhost` does: a `.localhost` name never leaves the host in
 * a conforming resolver (RFC 6761; Chrome and Firefox answer it themselves), so no outside page can be served under it.
 * Where a resolver does send it out (a minimal Linux without systemd-resolved or nss-myhostname, using a browser that
 * asks the system), whoever answers that DNS query could serve a page under the name; doctor warns when the name does
 * not resolve to loopback here.
 */
export const LOOPBACK_HOSTS = Object.freeze(["127.0.0.1", "localhost", "[::1]", CONSOLE_HOSTNAME]);

const NAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const BRACKETED_RE = /^\[[0-9a-f:.]+\]$/;

/**
 * The hostname of a Host header value (or of an allowed-hosts entry), normalized for comparison: lowercased, one
 * trailing dot dropped (`localhost.` is `localhost` to a resolver), an IPv6 literal kept in its brackets. Any port is
 * dropped after checking it is digits. Returns null for anything that is not a plain name or literal, so a value with
 * a path, a userinfo or a stray character is refused rather than half-parsed.
 */
export function hostnameOf(value) {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  let name;
  let rest;
  if (text.startsWith("[")) {
    const close = text.indexOf("]");
    if (close < 0) return null;
    name = text.slice(0, close + 1);
    rest = text.slice(close + 1);
    if (!BRACKETED_RE.test(name)) return null;
  } else {
    const colon = text.indexOf(":");
    name = colon < 0 ? text : text.slice(0, colon);
    rest = colon < 0 ? "" : text.slice(colon);
    if (name.endsWith(".")) name = name.slice(0, -1);
    if (!NAME_RE.test(name)) return null;
  }
  if (rest !== "" && !/^:[0-9]{1,5}$/.test(rest)) return null;
  return name;
}

/**
 * Refuse a request whose Host hostname is not loopback or an allowed extra (any port). Returns a sentence or null.
 * The sentence names the hostname so the operator who added a tunnel name can see what to allow; it is scrubbed and
 * capped by whoever records it.
 */
export function hostRefusal(hostHeader, allowedHosts = []) {
  if (typeof hostHeader !== "string" || hostHeader.trim() === "") {
    return "the request has no Host header, so it cannot be told apart from a rebinding attack; send one";
  }
  const name = hostnameOf(hostHeader);
  if (name === null) return "the Host header is not a plain hostname or IP literal, so the request was refused";
  if (GATEWAY_HOSTS.includes(name)) {
    return `the Host ${name} is a container gateway name; the console never answers a container, whatever is configured`;
  }
  if (LOOPBACK_HOSTS.includes(name)) return null;
  for (const extra of allowedHosts) if (hostnameOf(extra) === name) return null;
  return `the Host ${name} is not ${CONSOLE_HOSTNAME}, localhost, 127.0.0.1 or [::1], nor listed in PI_CONSOLE_ALLOWED_HOSTS; open the console by one of those names (any port)`;
}

/**
 * Refuse a write that did not come from the console's own origin. `headers` is node's lowercased header object.
 * `Sec-Fetch-Site`, when the browser sent it, must be exactly `same-origin`; `Origin` must then equal `http://<Host>`
 * in the default loopback case. Protected gateway enrollment may instead declare the browser-facing HTTPS
 * origin; its Host must still match exactly. Forwarding headers never choose the scheme.
 */
export function originRefusal(headers, { expectedOrigin = null } = {}) {
  const site = headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin") {
    return `a write must come from the console's own page (Sec-Fetch-Site was ${String(site).slice(0, 20)}, and only same-origin is accepted)`;
  }
  const origin = headers.origin;
  if (typeof origin !== "string" || origin === "") {
    return "a write must carry an Origin header naming the console, and this one carried none";
  }
  const host = headers.host;
  // A protected gateway enrollment may name the browser-facing HTTPS console origin. Never infer TLS from
  // Forwarded/X-Forwarded-* supplied by a peer; its canonical authority must still equal the actual Host.
  if (expectedOrigin !== null) {
    let declared;
    try { declared = new URL(expectedOrigin); } catch { return "the configured console origin could not be read; inspect gateway enrollment on the console host"; }
    if (declared.origin !== expectedOrigin || !["http:", "https:"].includes(declared.protocol) || typeof host !== "string" || declared.host !== host.trim().toLowerCase() || origin !== expectedOrigin) return "a write must come from the exact console origin recorded in protected gateway enrollment";
    return null;
  }
  if (typeof host !== "string" || origin.toLowerCase() !== `http://${host.trim().toLowerCase()}`) {
    return "a write must come from the console's own origin, and its Origin header named another";
  }
  return null;
}

/**
 * Refuse a write whose body is not JSON. A cross-origin form can send `application/x-www-form-urlencoded`,
 * `multipart/form-data` or `text/plain` without a CORS preflight; it cannot send `application/json` without one, and
 * this server never answers a preflight with an allow.
 * `raw`: a piece of a file (issue #1895), whose `application/octet-stream` such a form cannot send either.
 */
export function contentTypeRefusal(headers, { raw = false } = {}) {
  if (raw) return String(headers["content-type"] ?? "").trim().toLowerCase() === "application/octet-stream" ? null : "a piece of a file must be sent as Content-Type: application/octet-stream";
  if (isJsonContentType(headers["content-type"])) return null;
  return "a write must send Content-Type: application/json";
}

/** PI_CONSOLE_READ_ONLY=1 refuses every write route except signing in and out. */
export function readOnlyRefusal(config) {
  return config?.readOnly ? "the console is read-only (PI_CONSOLE_READ_ONLY=1), so no change can be made from it" : null;
}

/** A route that needs the operator role refuses a viewer. Ranks are fixed: none < viewer < operator. */
export function roleRefusal(session, need) {
  // Issue #1191: the fleet chat's routes take its own session and no other; its session takes those routes and no other
  // (it ranks below a viewer everywhere else, as a role with no rank does).
  if (need === "fleet-chat") return session?.role === "fleet-chat" ? null : "this is the Assistant's own route";
  if (session?.role === "agent" && need === "viewer") return null;
  const rank = { none: 0, viewer: 1, operator: 2 };
  const have = session ? rank[session.role] ?? 0 : 0;
  if (have >= (rank[need] ?? 2)) return null;
  return `this needs the ${need} role, and the signed-in token ${session ? `has the ${session.role} role` : "is absent"}; ask an operator to make the change`;
}

/**
 * The login rate limit: ONE global token bucket, because every peer of a loopback console is the same address and a
 * per-address bucket would be one bucket anyway. `perMinute` refills, `burst` is the ceiling. It delays guessing, it
 * does not lock anyone out: a local attacker can still slow the operator's own sign-in, a residual named in
 * DES-OPERATOR-CONSOLE that unix-socket mode removes. Against 256-bit tokens the bucket bounds log noise more than it
 * bounds a guess. `giveBack` returns the place of a sign-in whose token was right (issue #1736): that was no guess, and a terminal session
 * signs in once a command, so it would have used up the person's own sign-ins. At most `rightPerMinute` come back, since each holds a session.
 */
export function makeLoginLimiter({ now, perMinute = 5, burst = 10, rightPerMinute = 60 }) {
  let right = rightPerMinute;
  let tokens = burst;
  let last = now();
  const refill = () => {
    const at = now();
    if (at > last) tokens = Math.min(burst, tokens + ((at - last) * perMinute) / 60000);
    if (at > last) right = Math.min(rightPerMinute, right + ((at - last) * rightPerMinute) / 60000);
    last = Math.max(last, at);
  };
  return {
    take() {
      refill();
      if (tokens >= 1) {
        tokens -= 1;
        return true;
      }
      return false;
    },
    giveBack() {
      refill();
      if (right < 1) return;
      right -= 1;
      tokens = Math.min(burst, tokens + 1);
    },
    retryAfterSec() {
      refill();
      return Math.max(1, Math.ceil(((1 - tokens) * 60) / perMinute));
    },
  };
}
