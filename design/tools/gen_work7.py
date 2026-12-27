"""Work first (#1352): the machines, end to end. Found by the second gap audit on 9 Dec: no card showed how a machine
joins, what a person sets per machine, how one is retired or renamed, or how the fleet upgrades in order.

Cards:
- WorkHostSettings moved to gen_work21.py on 24 Dec, beside WorkHost; WorkHostAdd, WorkHostRetire and WorkUpgrade to gen_work22.py.
- WorkConnectionsEdit: Settings > Connections as forms: a forge, keys, endpoints, an MCP server, subscriptions, the
  import from the host's pi (docs/gitlab.md, egress.md, mcp.md, subscription-auth.md, provider-keys.md)."""
from gen_work6 import *

P7 = "**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet."


# ---------------------------------------------------------------- subscriptions, one card (#1630), which WorkLogins draws too
def login(name, plan, cid, host, meters, used, act="", default=False, state=("ok", "done", "Signed in"), credit="", facts=(), terms="", more=""):
    tone, glyph, word = state
    return (f'<article class="lgn"><div class="lgn__h"><b>{name}</b>{"<span class=" + chr(34) + "chip" + chr(34) + ">Default</span>" if default else ""}'
            f'<span class="badge tone-{tone}">{ic(glyph, "ic ic--sm")}{word}</span></div><p class="lgn__p">{plan} · {code(cid)} · kept on {host}</p>'
            f'<div class="lgn__m">{meters}</div>{f"<p class={chr(34)}lgn__u{chr(34)}><b>Included credit</b> {credit}</p>" if credit else ""}<p class="lgn__u">{used}</p>{props(facts) if facts else ""}{terms}{acts(act) if act else ""}{more}</article>')


def subs_card(id_="p-wce-subs"):
    """The subscriptions card: a tile for each login, a provider's together, with its health, limits, credit, sign-in and acts."""
    hint = lambda v, h: f'<span>{v}</span><small class="wf-hint">{h}</small>'
    renews = lambda host: ("Sign-in ends", hint("No end known", f"{host} renews it when a job needs it"))
    reserve = ("Keep in reserve", hint("From 90% used", 'only work you marked for it starts <a class="link" href="#">Change</a>'))
    off = ("Paid extra usage", hint("Off", "nothing goes on the provider&#39;s bill"))
    more = fold("Sign-in and its details", props([("Adapter", code("pi-anthropic-oauth@0.3.6") + " (community)"), ("Compatibility", "Pinned artifact verified"), ("Access token", "ends 16:00"), ("Last refresh", "12m ago")]))
    leave = btn("Read usage", "ghost") + btn("Sign out", "ghost") + btn("Remove", "ghost")
    too = btn("Use it on another machine too")
    quiet = '<p class="lgn__n">Reports no use. A limit shows when it is met.</p>'
    grid = "".join([
        login("Claude, work", "Claude Max", "claude-team", "mini1", meterrow("5 hours", "resets 17:10", 1, "100%", "100%") + meterrow("Week", "resets Mon 00:00", .61, "61%", "100%"),
              "<b>Used by</b> everything without a login of its own", btn("Edit") + btn("Set paid extra usage") + too + leave, default=True, state=("attention", "hourglass", "Full until 17:10"), credit="$61.90 left of $100.00", facts=[renews("mini1"), reserve, off], more=more),
        login("Claude, own", "Claude Ultra", "claude-own", "mini2", meterrow("5 hours", "resets 16:20", .22, "22%", "100%") + meterrow("Week", "resets Thu 00:00", .18, "18%", "100%"),
              "<b>Used by</b> project docs, and Nightly tests in web", btn("Make it the default") + btn("Edit") + btn("Paid extra usage") + too + leave, credit="$139.00 left of $200.00",
              facts=[renews("mini2"), reserve, ("Paid extra usage", hint("Up to $2.00 a job", "on the provider&#39;s bill, once the plan is full"))], more=more),
        login("ChatGPT", "ChatGPT Pro", "chatgpt-main", "mini1", quiet, "<b>Used by</b> everything on ChatGPT", btn("Edit") + btn("Set paid extra usage") + too + btn("Sign out", "ghost") + btn("Remove", "ghost"), default=True, credit="$500.00 left of $500.00",
              facts=[renews("mini1"), off], more=more),
        login("Google", "Google AI Ultra", "ultra-main", "mini1", quiet, "<b>Used by</b> everything on Google AI Ultra", btn("Edit") + too + btn("Sign out", "ghost") + btn("Remove", "ghost"), default=True,
              facts=[("Sign-in ends", hint("Expected 2026-12-29 12:00 UTC", "7 days after you signed in. Sign in again then")), ("Google client", hint("pi&#39;s client", "pi says Google approved it for pi only"))],
              terms='<p class="lgn__n">A person accepted Google&#39;s terms. Requests on this plan follow its terms for unpaid services: Google may log and review prompts and responses. <a class="link" href="#">Google&#39;s terms</a></p>', more=more)])
    guides = fold("How each provider signs in", "".join(fold(t, note(n)) for t, n in [
        ("ChatGPT", "Its machine runs the sign-in. Where your browser is on another computer, paste the address it ended on."),
        ("Claude", "Through a community adapter that is pinned. It is no endorsement by Anthropic, and a claude setup-token is no key to paste here."),
        ("Google AI Ultra", "Choose your own client or pi&#39;s, and accept Google&#39;s terms. Sign in again every week.")]))
    return wcard("Subscriptions", f'<div class="lgns">{grid}</div>{guides}', id_=id_, sub="4 logins of 3 providers, each with its own limits", end=btn("Add a login", "", "plus"))


# ---------------------------------------------------------------- WorkConnectionsEdit
def connectionsedit_page():
    box = lambda v: f'<span class="wf-box wf-box--sm">{v}</span>'
    forge = wcard("Connect GitLab", props([("Address", box("https://gitlab.acme.dev")), ("Token", box("glpat-…") + " <small class='muted'>write-only</small>"),
                                          ("Scopes it needs", "api, read_repository, write_repository"), ("Webhook secret", btn("Generate", "ghost", "key")),
                                          ("Paste into GitLab", code("https://pi.acme.dev/hooks/gitlab")), ("Account pi acts as", box("pi-bot"))]) +
                  acts(btn("Check and save", "primary", "done")) + note("Forgejo and Azure DevOps use the same form in their own words. One call checks the token; the value never shows again."), id_="p-wce-forge")
    keys = wcard("Provider keys", wt([("Provider", False), ("On", False), ("", False)], [
        ["anthropic", "mini1, build3", btn("Replace", "ghost", "key")], ["openai", "build3", btn("Replace", "ghost", "key")]]) +
        acts(btn("Add a key", "", "plus")) +
        say("After Replace, a running worker keeps the old key until it restarts, and other machines do not get the new one. Revoke the old key at the provider when every machine has the new one.", "", None) +
        acts(btn("Restart the worker on mini1", "ghost", "rerun")), id_="p-wce-keys")
    ends = wcard("Model endpoints and reach", wt([("Name", False), ("Where", False), ("Detail", False), ("", False)], [
        ["ollama on mini2", code("10.0.0.7:11434"), "a local model server, 2 slots, no key", btn("Change", "ghost", "edit")],
        ["dev-board", code("10.0.0.20:8443"), "a private endpoint; only Bench tests may reach it", btn("Change", "ghost", "edit")],
        ["Allowlist", "12 hosts", "everyone&#39;s list; project and automation lists and the blocklist are on Fleet &gt; Network (#1416)", btn("Open Network", "ghost", "chev-r")]]) +
        acts(btn("Add an endpoint", "", "plus"), btn("Reload the proxy rules on every machine", "", "rerun")), id_="p-wce-endpoints")
    mcp = wcard("An MCP server of your own", props([("Name", box("acme-docs")), ("Server", box("https://mcp.acme.dev/docs") + " or a command the job image carries"),
                                                   ("Headers", box("Authorization: Bearer ${ACME_DOCS_TOKEN}")), ("Read tools", box("search, read")), ("Write tools", "none")]) +
                  acts(btn("Preview", "primary", "eye")) + note("Written to the console&#39;s own overlay file, beside the catalog&#39;s integrations; an import from the host keeps it."), id_="p-wce-mcp")
    subs = subs_card()
    imp = wcard("Import from the host&#39;s pi", nexts([("layers", "Models", "2 custom providers in models.json"), ("skill", "Skills", "4 global skills"), ("info", "Persona", "the global AGENTS.md")]) +
                acts(btn("Preview the import", "", "eye")) + note("The preview names each model, skill and persona line it brings in, and what it replaces."), id_="p-wce-import")
    inner = (head("Settings", "Connections as forms: a forge, keys, endpoints, an MCP server of your own, subscriptions, and what comes from the host&#39;s pi.") +
             f'<div class="st">{setnav("Connections")}<div class="wf-stack"><div class="wf-cols"><div class="wf-stack">{forge}{ends}{mcp}</div><div class="wf-stack">{keys}{imp}</div></div>{subs}</div></div>')
    return wshell("Settings", ["System", "Settings", "Connections"], inner)


README7 = {
    "WorkConnectionsEdit": rd("Settings > Connections as forms: connect a forge, provider keys, model endpoints and reach, an MCP server of your own, subscriptions, and the import from the host's pi.",
                              "- **Connect a forge**: address, a write-only token and its scopes, a generated webhook secret, the address to paste into the forge, the account pi acts as; Check and save.\n- **Provider keys**: where each is, Add, Replace, and what Replace does to running workers and other machines.\n- **Endpoints and reach**: local model servers, private endpoints, the allowlist; Reload the proxy rules.\n- **An MCP server of your own**: server, headers with token references, read and write tools.\n- **Subscriptions** (#1630) is the same card as WorkLogins: a tile for each login, a provider's together and its default marked, with its machine, its health and limits, the credit its plan includes, what uses it, when its sign-in ends, its reserve and paid extra usage. Google AI Ultra adds its client, the terms a person accepted and the end of its week.\n- **What you do with a login**: Sign in, Sign out, Read usage where its provider reports use, one trial where a full plan has no known reset, Edit, Remove, and Make it the default. Each has a preview, and its machine carries it out. The commands stand in the fold.\n- **The reserve** is a setting of the machine, so Change goes to Settings. **Paid extra usage** (#1640) asks for the dollars a job may cost and a person's word that it can be on their bill; its preview names the automations it stops. **Use it on another machine too** (#1642) adds the login there, signed out: no credential is copied, so a person signs in there. **There is no Move**: that is this, and then Remove here.\n- **How each provider signs in** folds the three guides.\n- **Import from the host's pi**: models, skills, persona, previewed.",
                              ["p-wce-forge", "p-wce-endpoints", "p-wce-mcp", "p-wce-keys", "p-wce-subs", "p-wce-import"],
                              "Forge credentials and webhooks, provider keys per machine, egress and endpoints, the overlay files, subscription connections (#1293, #1323).",
                              "Everything a person sets about connections is a form, as the owner decided on 9 Dec.",
                              "**Built by #1362**, part of #1352: `/settings/connections`, its subscriptions by #1605, #1606 and #1630. As built, the webhook address is the receiver's own, which the console does not know, so it names the path; the allowlist and its reach are Fleet > Network's (#1416), with a link."),
}

CARDS7 = [
    ("WorkConnectionsEdit", 1200, 1440, "Connections as forms", "Settings, Connections", connectionsedit_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS7:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6)
        readme(name, README7[name])
    print("work first, the machines, written")
