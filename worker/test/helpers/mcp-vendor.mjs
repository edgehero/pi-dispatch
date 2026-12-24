/**
 * A vendor whose MCP server takes only OAuth (issue #1264), in memory: `fetch(url, init)` answers its discovery,
 * registration, token and revocation addresses, `approve(link)` is the person at its sign-in page. Everything a test
 * bends is an option or a field; `seen` holds each request made. No network.
 */
import { createHash } from "node:crypto";

export const VENDOR = "https://login.vendor.example";
export const MCP_URL = "https://mcp.vendor.example/mcp";

export function makeVendor({ registration = true, revocation = true, lifetimeS = 3600, rotate = true, iss = true, authMethods = ["none", "client_secret_post"], issuer = VENDOR, mcpUrl = MCP_URL, ownClient = null } = {}) {
	const v = { seen: [], clients: new Map(ownClient ? [[ownClient.id, ownClient.secret]] : []), refresh: new Map(), access: new Set(), revoked: [], codes: new Map(), n: 0, metadata: {}, fail: null, registration, revocation, lifetimeS, rotate, issuer };
	const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
	const token = (client) => {
		v.n += 1;
		const access = `access-token-${v.n}`;
		const refresh = `refresh-token-${v.n}`;
		v.access.add(access);
		v.refresh.set(refresh, client);
		return { access_token: access, refresh_token: refresh, token_type: "Bearer", ...(v.lifetimeS === null ? {} : { expires_in: v.lifetimeS }) };
	};
	const metadata = () => ({
		issuer: v.issuer, authorization_endpoint: `${v.issuer}/authorize`, token_endpoint: `${v.issuer}/token`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: authMethods,
		...(v.registration ? { registration_endpoint: `${v.issuer}/register` } : {}), ...(v.revocation ? { revocation_endpoint: `${v.issuer}/revoke` } : {}), ...(iss ? { authorization_response_iss_parameter_supported: true } : {}), ...v.metadata,
	});
	const clientOf = (form) => {
		const id = form.get("client_id");
		return v.clients.has(id) && (v.clients.get(id) ?? null) === form.get("client_secret") ? id : null;
	};
	v.fetch = async (input, init = {}) => {
		const url = new URL(String(input));
		const form = init.body ? new URLSearchParams(String(init.body)) : new URLSearchParams();
		const at = `${url.origin}${url.pathname}`;
		v.seen.push({ at, form, headers: new Headers(init.headers) });
		const bent = v.fail?.(at, form);
		if (bent) { if (bent instanceof Error) throw bent; return bent; }
		if (at === `${new URL(mcpUrl).origin}/.well-known/oauth-protected-resource${new URL(mcpUrl).pathname}`) return json({ resource: mcpUrl, authorization_servers: [v.issuer] });
		if (at === `${v.issuer}/.well-known/oauth-authorization-server`) return json(metadata());
		if (v.registration && at === `${v.issuer}/register`) { v.clients.set("client-1", null); return json({ ...JSON.parse(String(init.body)), client_id: "client-1" }, 201); }
		if (at === `${v.issuer}/token`) {
			const client = clientOf(form);
			if (client === null) return json({ error: "invalid_client" }, 401);
			if (form.get("grant_type") === "authorization_code") {
				const code = v.codes.get(form.get("code"));
				v.codes.delete(form.get("code"));
				if (!code || code.client !== client || code.challenge !== createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url")) return json({ error: "invalid_grant" }, 400);
				return json(token(client));
			}
			if (v.refresh.get(form.get("refresh_token")) !== client) return json({ error: "invalid_grant" }, 400);
			if (v.rotate) v.refresh.delete(form.get("refresh_token"));
			const next = token(client);
			if (!v.rotate) { v.refresh.delete(next.refresh_token); delete next.refresh_token; }
			return json(next);
		}
		if (v.revocation && at === `${v.issuer}/revoke`) { v.revoked.push(form.get("token")); v.refresh.delete(form.get("token")); v.access.delete(form.get("token")); return new Response(null, { status: 200 }); }
		return json({ error: "not_found" }, 404);
	};
	/** The person approves at `link`: the address their browser ends on. */
	v.approve = (link, bend = {}) => {
		const url = new URL(link);
		const code = `code-${v.codes.size + v.n + 1}`;
		v.codes.set(code, { client: url.searchParams.get("client_id"), challenge: url.searchParams.get("code_challenge") });
		const back = new URL(url.searchParams.get("redirect_uri"));
		for (const [key, value] of Object.entries({ code, state: url.searchParams.get("state"), ...(iss ? { iss: v.issuer } : {}), ...bend })) if (value !== null) back.searchParams.set(key, value);
		return back.href;
	};
	return v;
}

/** A person at a sign-in: approves each link, answers the client questions, and records what was shown and asked. */
export function makePerson(vendor, { client = null, bend = {}, paste = null } = {}) {
	const p = { shown: [], asked: [] };
	let link = null;
	p.interaction = {
		async notify(event) { p.shown.push(event); if (event.type === "auth_url") link = event.url; },
		async prompt(question) {
			p.asked.push(question.id);
			if (question.id === "client-id") return client.id;
			if (question.id === "client-secret") return client.secret ?? "-";
			return paste ? paste(link) : vendor.approve(link, bend);
		},
	};
	return p;
}
