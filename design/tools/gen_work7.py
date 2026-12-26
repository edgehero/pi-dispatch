"""Work first (#1352): the machines, end to end. Found by the second gap audit on 9 Dec: no card showed how a machine
joins, what a person sets per machine, how one is retired or renamed, or how the fleet upgrades in order.

Cards:
- WorkHostSettings moved to gen_work21.py on 24 Dec, beside WorkHost; WorkHostAdd, WorkHostRetire and WorkUpgrade to gen_work22.py.
- WorkConnectionsEdit: Settings > Connections as forms: a forge, keys, endpoints, an MCP server, subscriptions, the
  import from the host's pi (docs/gitlab.md, egress.md, mcp.md, subscription-auth.md, provider-keys.md)."""
from gen_work6 import *

P7 = "**Planned (#1352).** Not built. Found by the second gap audit of 9 Dec: the machines, end to end. Every step is a button with its preview, carried out by the machine's own worker (#1293); a command is folded below it, except where pi-dispatch is not on the machine yet."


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
    subs = wcard("Subscription connections", props([("Claude, signed in", "owned by mini1; jobs on it run there"), ("Quota windows", "5 hours and 7 days, from the provider"),
                                                    ("Keep in reserve", box("10%")), ("Paid extra usage", '<span class="wf-sw" role="switch" aria-checked="false" aria-label="Paid extra usage"></span> off')]) +
                   acts(btn("Add a connection", "", "plus"), btn("Move to build3", "ghost", "fleet")), id_="p-wce-subs")
    imp = wcard("Import from the host&#39;s pi", nexts([("layers", "Models", "2 custom providers in models.json"), ("skill", "Skills", "4 global skills"), ("info", "Persona", "the global AGENTS.md")]) +
                acts(btn("Preview the import", "", "eye")) + note("The preview names each model, skill and persona line it brings in, and what it replaces."), id_="p-wce-import")
    inner = (head("Settings", "Connections as forms: a forge, keys, endpoints, an MCP server of your own, subscriptions, and what comes from the host&#39;s pi.") +
             f'<div class="st">{setnav("Connections")}<div class="wf-cols"><div class="wf-stack">{forge}{ends}{mcp}</div><div class="wf-stack">{keys}{subs}{imp}</div></div></div>')
    return wshell("Settings", ["System", "Settings", "Connections"], inner)


README7 = {
    "WorkConnectionsEdit": rd("Settings > Connections as forms: connect a forge, provider keys, model endpoints and reach, an MCP server of your own, subscription connections, and the import from the host's pi.",
                              "- **Connect a forge**: address, a write-only token and its scopes, a generated webhook secret, the address to paste into the forge, the account pi acts as; Check and save.\n- **Provider keys**: where each is, Add, Replace, and what Replace does to running workers and other machines.\n- **Endpoints and reach**: local model servers, private endpoints, the allowlist; Reload the proxy rules.\n- **An MCP server of your own**: server, headers with token references, read and write tools.\n- **Subscriptions**: owner machine, quota windows, reserve, paid extra usage.\n- **Import from the host's pi**: models, skills, persona, previewed.",
                              ["p-wce-forge", "p-wce-endpoints", "p-wce-mcp", "p-wce-keys", "p-wce-subs", "p-wce-import"],
                              "Forge credentials and webhooks, provider keys per machine, egress and endpoints, the overlay files, subscription connections (#1293, #1323).",
                              "Everything a person sets about connections is a form, as the owner decided on 9 Dec.",
                              "**Built by #1362**, part of #1352: `/settings/connections`. As built, the webhook address is the receiver's own, which the console does not know, so it names the path; the allowlist and its reach are Fleet > Network's (#1416), with a link."),
}

CARDS7 = [
    ("WorkConnectionsEdit", 1200, 1440, "Connections as forms", "Settings, Connections", connectionsedit_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS7:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6)
        readme(name, README7[name])
    print("work first, the machines, written")
