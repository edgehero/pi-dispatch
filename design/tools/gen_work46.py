"""When a sign-in ends, and signing in again before it does (#1756), 29 Dec.

The owner: is it clear enough to see when a subscription needs another login, and can I sign in before that, without a terminal and with
just a button? It was clear once it was too late. The button came only then, and a new sign-in threw the old one away before it began. So
each login says until when it is signed in, the days before that are used to say so, and the old sign-in stays until the new one works."""
from gen_work45 import *
from signin import SIGNIN_CSS, in_steps, until_

SIAN = ("**Built (#1756), by the rules of #1675**, at `/settings/connections/subscriptions/sign-in`, but for this. A machine that is off says no day, since only that machine knows it. "
        "With the steps of one login open, Before it ends and the message are not drawn, and the last card is about its own provider.")


def ends_row(name, plan, left, soft, say, tone, act):
    """One login on a line of 30 days: how long its sign-in still holds. `soft` is the last part, where the provider can end it sooner."""
    d = lambda v: f"{v / 30 * 100:.1f}%"
    bar = (f'<svg class="pbar tone-{tone}" height="10" role="img" aria-label="{name}: {say}"><rect class="pbar__bed" width="100%" height="10" rx="5"/>' +
           (f'<rect class="pbar__fill sia-soft" width="{d(left)}" height="10" rx="5"/>' if soft else "") + f'<rect class="pbar__fill" width="{d(left - soft)}" height="10" rx="5"/></svg>')
    return f'<li><span class="sia-n"><b>{name}</b><small>{plan}</small></span>{bar}<span class="sia-d">{say}</span>{act}</li>'


def sign_page():
    when = wcard("When each sign-in ends", '<ul class="sia">' + ends_row("Claude, own", "docs, and Nightly tests in web", 4, 3, "<b>Thu to Sun</b><small>in 1 to 4 days</small>", "attention", btn("Sign in now", "primary", "plug")) +
                 ends_row("Google", "everything on Google AI Ultra", 5, 0, "<b>Mon 14 Dec</b><small>in 5 days</small>", "ok", btn("Sign in again", "ghost", "plug")) +
                 ends_row("Claude, work", "everything without a login of its own", 24, 3, "<b>2 Jan</b><small>in 24 days</small>", "ok", btn("Sign in again", "ghost", "plug")) +
                 ends_row("ChatGPT", "everything on ChatGPT", 30, 0, "<b>Renews itself</b><small>mini1 does it</small>", "ok", btn("Sign in again", "ghost", "plug")) + "</ul>" +
                 '<p class="sia-k"><i></i>Anthropic can end it 3 days sooner</p>', id_="p-wsia-when", sub="the next 30 days, the first to end on top")
    before = wcard("Before it ends", lines_act([(sm("clock"), "Claude, own ends between Thu and Sun<small>docs and Nightly tests use it. Sign in now, and nothing waits.</small>", btn("Sign in now", "", "plug"))]) +
                   note("On Home, System and Models, from 3 days before. For Google from 1 day before, since it lasts a week at most."), id_="p-wsia-before")
    msg = wcard("The message on your phone", phm([("Claude, own: sign in before Thursday", "2 automations use it.", "Mon 09:00"), ("Google: sign in before Monday", "2 pools use it.", "Sun 09:00"), ("Claude, work is signed out", "3 tasks wait for it.", "15:31")]) +
                note("One message for each end, in the morning. It opens the steps below. The last one comes at once."), id_="p-wsia-msg")
    steps = wcard("Sign in now opens this", '<p class="pg-say">Claude, own goes on working while you do this</p>' + in_steps("mini2", "claude.ai", "If it is the same account, the new sign-in takes the place of the old one") +
                  note("Cancel, a wrong code or 5 minutes without an answer change nothing. The old sign-in stays until it ends.") + acts(btn("Cancel", "ghost")), id_="p-wsia-steps")
    paste = wcard("ChatGPT and Google, from another computer or a phone", '<div class="sia-b" aria-hidden="true"><span>http://127.0.0.1:1455/auth/callback?code=ac_9f…</span><b>This site can&#39;t be reached</b></div>' +
                  '<p class="pg-say">The last page does not open. That is right</p><p class="ask1__t">Copy its whole address, and paste it here. It holds the answer for mini1.</p>' +
                  '<span class="sayit"><input type="text" placeholder="Paste the address" aria-label="The address of the last page">' + btn("Hand it over", "") + "</span>", id_="p-wsia-paste")
    done_ = wcard("Once it is done", '<p class="pg-say">Claude, own is signed in until 8 Jan</p>' + plain([("done", "Nothing waited", "docs and Nightly tests went on the whole time"), ("play", "Runs at work go on", "They take the new sign-in over by themselves")]), id_="p-wsia-done")
    how = wcard("What each provider asks of you", plain_wt([("Provider", 0), ("A sign-in ends", 0), ("What you do", 0)], [
        ["Claude", "About 30 days after you signed in. Using it does not move that day", "One approval, and one code to paste"],
        ["ChatGPT", "30 days after its last renewal. The machine renews it in time, also when nothing uses it", "Nothing, unless OpenAI ends it"],
        ["Google AI Ultra", "7 days after you signed in", "One approval, and one address to paste from another computer"]]), id_="p-wsia-how")
    states = wcard("In every state", tile_row(
        state_tile("fix", "Signed out, and nothing waits", "It is in Needs a look all the same, and does not wait for a job to miss it.", btn("Sign in", "", "plug")),
        state_tile("fix", "Signed out, and tasks wait", "It leads Home, with how many wait. They wait 7 days at most, and cost nothing.", btn("Sign in", "", "plug")),
        state_tile("fix", "It was another account", "The old sign-in stays. The page says so, and offers to keep the new one beside it.", btn("Add it as a login", "")),
        state_tile(None, "Someone else is signing in", "One at a time on a machine. It says who, and for how long still.", ""),
        state_tile("fix", "Its machine is off", "mini2 keeps the sign-in, so it has to be on. The day stands there still.", btn("Open mini2", "")),
        state_tile("fix", "Its machine takes no sign-in from here", "Its release is too old, or that is switched off there. Then the command stands here, with Copy.", btn("Upgrade mini3", "", "rerun")),
        state_tile(None, "A login nobody used", "ChatGPT would end it after 30 days. mini1 renews it before, and no run is needed for that.", ""),
        state_tile(None, "The end is not known", "It says so, and shows no day. The button is there.", btn("Sign in again", "", "plug")),
        state_tile("fix", "It ended sooner", "You changed your password, or signed out at the provider. It says since when.", btn("Sign in", "", "plug")),
        state_tile(None, "Two end on one day", "One line and one message, with a button for each.", ""),
        state_tile("ready", "You signed in yourself, on the machine", "The page takes the new day over, and the warning goes.", ""),
        state_tile("fix", "Nobody signed in to Antigravity for jobs", "The same steps, for one machine: sign in at Google, and bring back the code. It asks for the plan where there are more. Your own agy there stays as it is.", btn("Sign in", "", "plug")),
        state_tile(None, "As a viewer", "Each day, and no button. No message is sent to a viewer.", "")), id_="p-wsia-states")
    body = when + cols2_(before + steps, msg + paste) + cols2_(done_, how) + states
    return f'<a class="skip" href="#main">Skip to content</a><main id="main" class="wf-comp">{body}</main>'


CSS46 = """
.sia { display: grid; margin: 0; padding: 0; list-style: none; } .sia li { display: grid; grid-template-columns: minmax(0, 250px) minmax(60px, 1fr) 130px 150px; align-items: center; gap: 0 22px; min-height: 62px; border-top: 1px solid var(--line); } .sia li:first-child { border-top: 0; }
.sia b { font-size: 15px; line-height: 21px; font-weight: 600; } .sia small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .sia .btn { justify-self: end; } .sia-soft { opacity: .35; } .sia-k { display: flex; align-items: center; gap: 9px; margin: 12px 0 0; color: var(--ink-muted); font-size: 13px; } .sia-k i { width: 22px; height: 10px; border-radius: 5px; background: var(--ok); opacity: .35; }
.sia-b { display: grid; gap: 14px; margin: 0 0 16px; padding: 12px 14px 20px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface-2); text-align: center; } .sia-b span { overflow: hidden; padding: 7px 12px; border-radius: 999px; background: var(--surface); box-shadow: 0 0 0 2px var(--running); font: 13px/18px var(--font-mono, monospace); text-align: left; text-overflow: ellipsis; white-space: nowrap; } .sia-b b { color: var(--ink-muted); font-size: 14px; font-weight: 500; }
@media (max-width: 760px) { .sia li { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 14px; padding: 14px 0; } .sia .pbar { grid-column: 1 / -1; order: 3; } .sia .btn { grid-column: 1 / -1; order: 4; justify-self: start; } .sia-d { text-align: right; } }
"""
CARDS46 = [("WorkSignInAgain", 2900, 1200, "When each sign-in ends, and signing in again before it does: the days, the warning, and the steps without a terminal", "Signing in again", sign_page)]
README46 = {
    "WorkSignInAgain": rd("Signing in to a subscription again: when does each end, and can I do it before it does?",
                          "- **When each sign-in ends** is one line of 30 days for each login, the first to end on top, with who uses it. The light part of a bar is where the provider can end it sooner.\n"
                          "- **Sign in again is always there**, also weeks before. It is the first button of a login that ends within 3 days, 1 for Google.\n"
                          "- **Before it ends** Home, System and Models say so, and a message goes out in the morning, once for each end. A login that is out says so at once, also when no task waits for it.\n"
                          "- **The old sign-in stays until the new one works.** The machine checks that it is the same account, and swaps them then. Cancel, a wrong code, another account or too long a wait change nothing.\n"
                          "- **No terminal.** Each step is a button or a box on this page. The command stands there only for a machine that takes no sign-in from the console, with Copy.\n"
                          "- **An agent for jobs** is signed in to on this page too (#1870), for one machine at a time. It may take 15 minutes, since the first time the machine makes an image.\n"
                          "- **The last page that does not open**: ChatGPT and Google come back to an address of the machine itself. With the browser on another computer or a phone the page says that this is right, and what to copy. In a browser on the machine itself this step is not there: it goes on by itself.\n"
                          "- **ChatGPT renews itself.** The machine renews it in time, also a login that nothing used, so nobody has to.\n"
                          "- **A day is never made up.** Where a provider does not say it, the page says that it expects one, or that it does not know.",
                          ["p-wsia-when", "p-wsia-before", "p-wsia-msg", "p-wsia-steps", "p-wsia-paste", "p-wsia-done", "p-wsia-how", "p-wsia-states"],
                          "The sign-in from the console (#1293), Google's expected end (#1397, #1630) and the need of a login that jobs wait for (#1298). New are the end of a Claude and a ChatGPT sign-in, the renewal of a login that nothing used, the button before the end, and the old sign-in that stays.",
                          "WorkLoginsCalm has the day at the foot of each login, and WorkSystemCalm the line in Needs a look. The owner, 29 Dec: is it clear enough to see when a subscription needs another login, and also to sign in before, without the terminal and just with a button.\n\n" + BOUND, SIAN),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS46:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + PHM_CSS + PLU_CSS + SIGN_CSS + SIGNIN_CSS + CSS46)
    for name, text in README46.items():
        readme(name, text)
    print("work first, signing in again, written")
