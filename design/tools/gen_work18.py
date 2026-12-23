"""Work first (#1352): sign in to an MCP server that takes only OAuth, 23 Dec (#1264).

Card:
- WorkMcpSignIn: a person signs in once, the machine keeps the sign-in and renews it, and a job gets one short-lived token
  for each server its automation names. A part of Connections, so the console gains no page."""
from gen_work17 import *

PMSI = ("**Built by #1264.** On today's Connections page. Adding a server with one click is #1323's, and the new Settings page "
        "#1362's; both take this card as it is.")


def srv(name, where, tone, glyph, state, say, rows, act=""):
    """One server: its name and where it is, its state, one sentence, and who gets a token for it."""
    return (f'<li class="msi"><div class="msi__h"><b class="code">{name}</b><span class="muted">{where}</span>'
            f'<span class="badge tone-{tone}">{ic(glyph, "ic ic--sm")}{state}</span></div><p class="msi__s">{say}</p>'
            f'{props(rows) if rows else ""}{acts(act) if act else ""}</li>')


def ask(label, hint, placeholder="", kind="text"):
    return f'<label class="field"><span class="field__l">{label}</span><input class="input" type="{kind}" placeholder="{placeholder}"><span class="field__hint">{hint}</span></label>'


def mcp_sign_in_page():
    auto = lambda *names: "<span>" + ", ".join(f'<a class="link" href="#">{n}</a>' for n in names) + "</span>"
    servers = wcard("MCP servers", '<ul class="msis">' + srv(
        "notion", "mcp.notion.com", "ok", "done", "Signed in", "mini1 is signed in and renews it by itself.",
        [("Kept on", "mini1"), ("Its token", "lasts 8h, renewed 2h ago"), ("Given to jobs of", auto("weekly report", "triage"))], btn("Sign in again", "", "rerun") + btn("Sign out", "ghost")) + srv(
        "hubspot", "mcp.hubspot.com", "attention", "attention", "Sign in again", "The sign-in ended: the vendor ended it, or its token ran out with nothing to renew it. Its jobs stop before they start, and cost nothing.",
        [("Kept on", "mini1"), ("Given to jobs of", auto("sales digest"))], btn("Sign in", "primary", "plug") + btn("Sign out", "ghost")) + srv(
        "linear", "mcp.linear.app", "idle", "clock", "Not signed in", "Nobody is signed in. mini2 keeps this one: sign in here, and it does the rest. Until then its jobs stop before they start, and cost nothing.",
        [("Kept on", "mini2"), ("Given to jobs of", "no automation yet")], btn("Sign in", "primary", "plug")) + srv(
        "docs", "docs.example.com", "idle", "key", "A fixed token", "Needs no sign-in: each automation brings its own secret.",
        [("Reads", code("DOCS_TOKEN"))]) + "</ul>", id_="p-msi-servers", sub="from mcp.json, the same on each machine")
    login = wcard("Signing in", confirm("safe", "Sign in to notion on mini1", [
        "You sign in at <b>https://mcp.notion.com</b>. No other site is linked, so stop if that is not the vendor you expect",
        "Jobs act in the account you sign in with",
        "mini1 keeps the sign-in in a private folder. A job gets only a token that ends by itself",
        "The sign-in in use goes on until this one is done"], "Sign out again", "Start the sign-in") +
        '<h3 class="wf-h3">After you confirm</h3><div class="msi-live">' + acts(btn("Open the sign-in page at mcp.notion.com", "answer")) +
        ask("Paste the whole address the browser ended on, the page on 127.0.0.1 that did not load", "Sealed to mini1&#39;s key", "http://127.0.0.1:47264/callback?code=") +
        acts(btn("Send", ""), btn("Cancel", "ghost")) + "</div>" + note("On mini1 itself nothing needs pasting: the page finishes by itself."), id_="p-msi-in", sub="five minutes at most")
    own = wcard("When the vendor wants an app of yours", '<p class="wf-say">HubSpot and Google register nobody by themselves. Make an app there once, with this return address:</p>' +
                f'<p>{code("http://127.0.0.1:47264/callback")}</p>' + '<div class="msi-live">' + ask("Client id", "From the app you made", "") + acts(btn("Send", "")) +
                ask("Client secret", "Asked next, and sealed to mini1&#39;s key. A single - if the app has none", "", "password") + "</div>" +
                note("Asked once. The next sign-in uses the same app."), id_="p-msi-own", sub="HubSpot, Google")
    out = wcard("Signing out", confirm("danger", "Sign out of notion on mini1", [
        "mini1 forgets the sign-in, then asks the vendor to take the access back",
        "Jobs that use notion stop before they start, and cost nothing, until someone signs in again",
        "A job that runs now keeps its token until that ends"], "This can&#39;t be undone. Signing in again is a new sign-in", "Sign out", undoable=False) +
        '<h3 class="wf-h3">Then it says which of the two happened</h3><ul class="wq-lines">' + pline("ok", "Taken back", "The vendor took the access back", "Nothing is left to do.") +
        pline("attention", "Your turn", "The vendor did not confirm it", "Remove pi-dispatch in your account there.") + "</ul>", id_="p-msi-out")
    gets = wcard("What its jobs get", '<ul class="setl">' + swrow("notion", "a short-lived token for mcp.notion.com only, from the sign-in on mini1") + swrow("hubspot", "needs a sign-in on mini1 first: its jobs stop before they start") + "</ul>" +
        note("The sign-in itself, and an app&#39;s secret, never enter a job. A long run gets the next token by itself."), id_="p-msi-gets", sub="on the automation&#39;s page, weekly report")
    stops = wcard("Before a job starts", wt([("What pi-dispatch finds", False), ("What happens", False), ("What you do", False)], [
        ["Signed in", "The job starts with a fresh token", ""],
        ["Another machine keeps it", "The job waits for that machine", "Nothing, or start that machine"],
        ["Not signed in, or the vendor ended it", "Stops, $0.00", "Sign in"],
        ["The server&#39;s address or scopes changed", "Stops, $0.00. The old token never goes to a new address", "Sign in again"],
        ["The vendor does not answer", "Tried again, while the token it has still works", "Nothing"],
        ["The job would run in OpenShell", "Stops, $0.00", "Run it on a machine with Docker or Podman"]]), id_="p-msi-stops")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Signed in", "Renewed before its token ends, by the machine that keeps it.", ""),
        state_tile("run", "Renewal not confirmed", "The vendor did not answer. mini1 uses the token it has while that lasts, and asks again.", ""),
        state_tile("fix", "Sign in again", "The vendor ended it. It leads Connections too, where an automation uses it.", btn("Sign in", "", "plug")),
        state_tile("fix", "Changed since the sign-in", "Someone edited its address. The old sign-in is not used for it.", btn("Sign in again", "", "rerun")),
        state_tile("fix", "The files differ", "mini1&#39;s own mcp.json has no sign-in for this server, or gives it to another machine.", ""),
        state_tile("fix", "Left over", "mcp.json no longer names it. mini1 still holds the sign-in.", btn("Sign out")),
        state_tile("run", "A sign-in is under way", "One at a time for each machine, five minutes at most.", ""),
        state_tile("fix", "It names a private address", "The server sent the sign-in to an address inside your network. Nothing was sent there.", ""),
        state_tile(None, "Upgrade first", "mini3 runs a version that can&#39;t sign in to a server.", btn("Open mini3", "", "fleet")),
        state_tile(None, "The machine is away", "Its worker is not running, so whether it is signed in is not known. Jobs that need it wait for it.", ""),
        state_tile(None, "A read-only console", "The states, and the command to run on the machine.", ""),
        state_tile(None, "As a viewer", "Each server and its state. No button.", ""),
        state_tile(None, "From the fleet chat", "pi can say that a sign-in is needed, and links here. It never signs in or out.", "")), id_="p-msi-states")
    inner = head("Connections", "What this deployment signs in to, and who gets it") + servers + cols2_(login, own + gets) + cols2_(out, stops) + states
    return wshell("Settings", ["System", "Settings", "Connections"], inner)


CSS18 = """
.msis { list-style: none; padding: 0; margin: 0; }
.msi { padding: 16px 0; min-width: 0; }
.msi:first-child { padding-top: 0; }
.msi + .msi { border-top: 1px solid var(--line); }
.msi__h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; }
.msi__h .badge { margin-left: auto; }
.msi__s { margin: 6px 0 0; }
.msi .wf-props { margin-top: 8px; }
.msi .tk__acts { margin-top: 12px; }
.msi-live { display: grid; gap: 12px; margin-top: 10px; padding: 14px; background: var(--surface-2); border-radius: var(--radius-md); }
.msi-live .tk__acts { margin: 0; }
@media (max-width: 600px) { .msi__h .badge { margin-left: 0; } }
"""

README18 = {
    "WorkMcpSignIn": rd("Sign in to an MCP server that takes only OAuth: once, by a person. The machine keeps it, and a job gets one short-lived token.",
                        "- **MCP servers** lists each server of mcp.json with one state, one sentence, who gets a token for it, and Sign in or Sign out.\n"
                        "- **The preview names the site** a person signs in at, and that is the only site the page then links to.\n"
                        "- **Paste the address** when the browser is on another machine. On the machine itself the page finishes alone.\n"
                        "- **An app of your own**, for a vendor that registers nobody: its id, then its secret, each sealed to the machine's key.\n"
                        "- **Sign out** says what a job that runs now keeps, and afterwards whether the vendor took the access back or what is left to do there.\n"
                        "- **What its jobs get** names the server a token is for, on the automation's page.\n"
                        "- **Every state**: signed in, renewal not confirmed, sign in again, changed, left over, under way, a private address, an older machine, a machine that is away, read-only, a viewer, the fleet chat.",
                        ["p-msi-servers", "p-msi-in", "p-msi-own", "p-msi-gets", "p-msi-out", "p-msi-stops", "p-msi-states"],
                        "Each machine's `mcpSignIns` on its registry row (server, state, when it was signed in and renewed, when the token ends, whether the vendor can take it back), the overlay's mcp.json, the triggers' `run.mcp`, and the sign-in session's record.",
                        "Many vendors offer their MCP server with a browser sign-in and nothing else, and a job has no browser. "
                        "A person can do that once; what a job then needs is only the right to use one server for a while.\n\n"
                        "**It adds no page.** It is one card on Connections. No agent signs in or out, the fleet chat included.", PMSI),
}

CARDS18 = [("WorkMcpSignIn", 2600, 1440, "Sign in to an MCP server once: the machine keeps it, and a job gets a short-lived token", "Connections, MCP servers", mcp_sign_in_page)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS18:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18)
        readme(name, README18[name])
    print("work first, sign in to an MCP server, written")
