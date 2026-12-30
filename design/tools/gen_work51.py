"""Only this login (#1778), 30 Dec: which logins may pay for some work, and that no other one does.

The owner on 29 Dec: a project can choose a login, and still its work goes on with the plan of somebody else once that one is full. So
there is one tick under the choice there is already, and a name for a few logins where one is not enough. Nothing new stands on a page
until one of the two is used.

Later that day: a group can also take the login with the most room, or another one first at some hours, and every page says why it was that one."""
from gen_work46 import *
from gen_work20 import pick_

STA50 = "**Built (#1778)**, on Subscriptions, on a project's Settings and on an automation's Edit tab, but for this. The console names the hours and the login of a wait as each waiting task does already."


def group(name, logins, used, act):
    return f'<article class="lgn"><div class="lgn__h"><b>{name}</b></div><p class="lgn__p">{logins}</p><p class="lgn__u">{used}</p><div class="tk__acts">{act}</div></article>'


def only_page():
    step = lambda n, who, icon, name, why_: f'<li><span class="lgw__n">{n}</span><b>{who}</b><span class="lgw__l">{sm(icon)}{name}</span><small>{why_}</small></li>'
    tick = lambda on, say: f'<label class="wf-check"><input type="checkbox"{" checked" if on else ""}> Only this login</label><p class="lgn__n">{say}</p>'
    col = lambda *parts: f'<div class="lgn">{"".join(parts)}{acts(btn("Preview", ""))}</div>'
    choose = wcard("Choose a login, in the project docs", '<div class="lgns">' +
                   col(pick_("Claude", "Claude, own", "The default is Claude, work"), tick(True, "When its plan is full, the work waits. No other login pays for it."), note("Its automations can use no other Claude login.")) +
                   col(pick_("ChatGPT", "Group batch: ChatGPT, own, then ChatGPT, team", "The default is ChatGPT, team"), tick(False, "A group uses no login outside it already."), note("Its automations can use no ChatGPT login outside the group.")) + "</div>" +
                   note("Google has one login, so there is nothing to keep out, and no tick."), id_="p-wol-choose", sub="for all of its work")
    ask = wcard("Preview says where the work can go", '<p class="pg-say">Run docs on only Claude, own</p>' + plain([
        ("key", "Claude, own pays, and nobody else", "Full, signed out or away: the work waits for it"), ("play", "Jobs in line take it when they start", "One that started stays on the login it has"),
        ("attention", "Tidy the docs has no login left", "It chose Claude, work, so its jobs are refused before they start")]) + acts(btn("Yes, only this one", "primary"), btn("Leave it", "ghost")), id_="p-wol-ask")
    groups = wcard("Groups of logins", '<div class="lgns">' + group("batch", "ChatGPT: ChatGPT, own, then ChatGPT, team", 'Used by <a class="link" href="#">docs</a> and <a class="link" href="#">Nightly tests</a>.', btn("Change", "")) +
                   group("spare", "Claude: Claude, work", "Nothing uses it yet.", btn("Change", "") + btn("Delete", "ghost")) + "</div>" + acts(btn("Make a group", "", "plus")), id_="p-wlgc-groups", sub="2 groups")
    who = wcard("Which work uses which login", '<ol class="lgw">' + step(1, "Everything", "key", "Claude, work", "The default of Claude.") +
                step(2, '<a class="link" href="#">Project docs</a>', "key", "Only Claude, own", "No other login pays for it: when this one is full, it waits.") +
                step(3, '<a class="link" href="#">Nightly tests</a>', "key", "Group batch", "ChatGPT, own, then ChatGPT, team, and no other login.") +
                step(3, '<a class="link" href="#">Fix billing issues</a>', "attention", "Group gone", "There is no group of that name. Its jobs are refused before they start.") + "</ol>" +
                note("The last one that is set wins. A project held to some logins holds its automations to them.") + acts(btn("Choose a login", "", "edit"), btn("Groups of logins", "", "layers")), id_="p-wol-who", sub="3 choices beside the defaults")
    box = lambda label, value: f'<div class="field"><label>{label}</label><input class="input" value="{value}"></div>'
    first = wcard("Change the group spare", '<div class="lgns"><div class="lgn">' + pick_("Which goes first", "The one with the most room", "Room is what is left of a login's tightest limit, less what you keep back. Where one of them does not say, they go in this order.") + "</div>" +
                  '<div class="lgn"><div class="wf-cardform"><fieldset><legend class="lgn__n">22:00 to 07:00 on Mon, Tue, Europe/Amsterdam</legend><div class="wf-cols wf-cols--even">' + box("From", "22:00") + box("To", "07:00") + "</div>" + pick_("Goes first then", "Claude, own", "") + "</fieldset></div></div></div>" + acts(btn("Preview the change", "", "eye")) +
                  note("ChatGPT and Google do not say how much of a plan is left before a job starts, so there the logins go in their order. Hours work for all three."), id_="p-wol-first", sub="Claude")
    why = wcard("Why it is that login", plain([
        ("play", "Before it starts", "Claude Opus, on claude-own, which has the most room now: claude-work has less room"), ("clock", "While it waits", "Waits for Claude, own until Fri 09:00. Of the others, Claude, work is full until Fri 14:00, and Claude, team is not for this work"),
        ("done", "After it ran", "Claude, own, it had the most room: Claude, work has less room")]) + note("It says what was read when it was chosen, and not what the plans are now."), id_="p-wol-why", sub="one line, on every page")
    states = wcard("In every state", tile_row(
        state_tile(None, "The most room, and one does not say", "They go in their order, as without it. The page says which one did not say.", ""),
        state_tile(None, "The most room, and a job that started", "It stays where it is, and so do its next try and the run after an answer.", ""),
        state_tile(None, "It is full, and another has room", "The task waits for its own login, and says until when. The other one is not used.", ""),
        state_tile("fix", "It is signed out", "The task waits, and Needs you asks for the sign-in.", btn("Sign in", "", "plug")),
        state_tile(None, "A group, and the first is full", "The next of the group goes on, where the machine's own list of next logins has both.", ""),
        state_tile(None, "A group, and no list of next logins", "The task waits for the first. A group opens no login by itself.", btn("Set the list", "")),
        state_tile("fix", "An automation chose a login its project leaves out", "Its jobs are refused, and both pages say so before that.", btn("Choose another", "")),
        state_tile("fix", "Its group is gone", "Its jobs are refused. A group that something uses can't be deleted here.", btn("Choose another", "")),
        state_tile(None, "An always-on automation", "It has no tick of its own. It is held to what its project is.", ""),
        state_tile("fix", "A machine of an earlier release", "It takes none of these jobs, and spends nothing.", btn("Upgrade mini3", "", "rerun")),
        state_tile(None, "One login of a provider", "No tick and no group: there is nothing to keep out.", ""),
        state_tile(None, "As a viewer", "The names of groups and the ids of logins, and nothing to press.", "")), id_="p-wol-states")
    return f'<a class="skip" href="#main">Skip to content</a><main id="main" class="wf-comp">{cols2_(choose, ask) + groups + cols2_(first, why) + who + states}</main>'


CARDS50 = [("WorkOnlyLogin", 3100, 1200, "Which logins may pay for some work, and that no other does: one tick, a group of a few, and what is said where they leave nothing", "Only this login", only_page)]
README50 = {
    "WorkOnlyLogin": rd("This work is for one plan. How do I make sure nobody else's pays for it?",
                        "- **Only this login is one tick** under the login that is chosen already. When its plan is full the work waits, and no other login and no API key takes its place.\n"
                        "- **A group is a name for a few logins** of one provider, in the order they are used. It stands in the same list as the logins, so there is one choice and no second setting.\n"
                        "- **Both only take away.** A group opens no login: work moves between two of them only where the machine's own list of next logins has both, with its terms read by a person.\n"
                        "- **A project holds its automations.** An automation can use fewer logins than its project and no other. One that chose a login its project leaves out says so on its own page, on the project's and in the preview, before a job is refused.\n"
                        "- **A group can choose another way.** The one with the most room goes first, or another one at some hours. It says so on the group, and it only counts for new work.\n"
                        "- **Each page says why it is that login**, in one line: before a job starts, while it waits and after it ran, with every other one and why not.\n"
                        "- **The preview says where the work can go** after the change, and who would have no login left.\n"
                        "- **Where there is one login of a provider nothing is new**: no tick, no group, not a word more.",
                        ["p-wol-choose", "p-wol-ask", "p-wlgc-groups", "p-wol-first", "p-wol-why", "p-wol-who", "p-wol-states"],
                        "`onlyLogins` on a project and on an automation, and `loginGroups` in the triggers file, with `prefer` and `hours` in a group (#1778). Why a login was taken is `how` on a run and `passed` on a wait. Who uses a login and what each has left are the logins' own (#1605).",
                        "The choice stands where it stood: WorkProjectSettingsCalm and WorkAutomationEditCalm. The groups are a part of WorkLoginsCalm. The owner, 29 Dec, about #1778: a login that is full may not move this work to another person's plan.\n\n" + BOUND, STA50),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS50:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + PHM_CSS + PLU_CSS + SIGN_CSS + SIGNIN_CSS + CSS46)
    for name, text in README50.items():
        readme(name, text)
    print("work first, only this login, written")
