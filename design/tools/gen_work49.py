"""How an agent other than pi fits with a task and with the rest of pi-dispatch (#1778, #1320), as a part, 29 Dec.

The owner: also take a look at how this will fit with tasks and other things from pi-dispatch. A task is many runs: the first try, your
answer, a check that failed, a review. One agent can't read what another said and thought, so a task keeps the agent it began with, and
a review is a run of its own. Most of pi-dispatch stands around the agent and does not change. Its own tools go along to each agent over
MCP. Some of it is pi, and stays pi."""
from gen_work48 import *

AGT = "**Built in part (#1778, on the table and the trial of #1320).** Who worked on a run and a task, Let pi go on, a refused tool, and a line of its own on Outcomes and Models. The wait for its limit, two agents at once and what each used of its plan come with real jobs. No job runs with another agent than pi yet, and no setting changes that."


def three(*cols):
    return '<div class="at-3">' + "".join(f'<div><h3>{ic(i, "ic ic--sm")}{t}</h3><p>{w}</p><ul>{"".join(f"<li>{x}</li>" for x in rows)}</ul></div>' for i, t, w, rows in cols) + "</div>"


def task_page():
    tale = wcard("One task, and who did what", '<div class="at-2">' + story_([
        ("09:02", "bolt", "Keep the docs true picked it up", "Its pool drew gemini-4-neon with Antigravity."), ("09:03", "running", "Antigravity began", "On mini1, from the week of Google AI Ultra."),
        ("09:19", "you", "It asked you", "It stopped there. Waiting draws nothing."), ("09:50", "comment", "You answered", "Antigravity went on, in the same talk."),
        ("10:14", "pr", "It opened docs#98", ""), ("10:21", "attention", "A check failed", "Antigravity went back for it."),
        ("10:38", "shield", "pi reviewed it", "With claude-opus-5-5, from the pool for reviews. It found nothing."), ("10:52", "done", "You merged it", "")]) +
        '<div class="at-s"><h3>So far</h3>' + props([("Antigravity worked", "48 minutes"), ("pi reviewed", "6 minutes"), ("It waited for you", "31 minutes"), ("Google AI Ultra, its week", "3% of it"), ("Claude Max, its week", "1% of it"), ("Paid", "$0.00")]) + "</div></div>", id_="p-wat-story", sub="on the page of a task")
    keeps = wcard("A task keeps its agent", '<p class="pg-say">One agent can&#39;t read what another said and thought</p>' + plain([
        ("comment", "Your answer, a failed check and your comment", "They go on with the same agent, in the same talk"), ("shield", "A review is a run of its own", "It draws from its own pool. So another agent can look at the work"),
        ("clock", "When its limit is full, the task waits", "Until Thu 09:00, or until you let pi go on with it")]), id_="p-wat-keeps")
    over = wcard("Let pi go on opens this", '<p class="pg-say">Let pi go on with this task?</p><p class="ask1__t">pi gets the task with its comments, and its branch as it is now. It gets no talk of Antigravity, so it reads the code again.</p>' + limit_("Month", "resets 1 Jan", GOOGLE_MONTH) +
                 acts(btn("Let pi go on", "primary", "play"), btn("Cancel", "ghost")) + note("It draws from the month Google gives apps such as pi. Its follow-ups stay with pi."), id_="p-wat-over", sub="gemini-4-neon")
    live = wcard("While it runs", plain_wt([("On the page of a run", 0), ("pi", 0), ("Antigravity", 0)], [[t, says(a, ""), says(b, "", s)] for t, a, b, s in [
        ("Follow what it does", 1, 1, ""), ("Its steps, and Done means", 1, 1, ""), ("Cancel", 1, 1, "its files are kept"), ("Message it", 1, 0, "write a comment: it reads that once it is done"),
        ("What it uses", 1, 1, "in tokens and in % of the plan, without a list price"), ("Pictures, files and its sandbox after", 1, 1, "")]]), id_="p-wat-live")
    rest = wcard("The rest of pi-dispatch", three(
        ("done", "The same for each agent", "It stands around the job, and does not see the agent.", ["Schedules, lines, locks and quiet hours", "How many run at once, and the limits of a project", "The box, the network list, and the token of one repository", "Pull requests, checks and merging", "Changes to a protected file", "Goals, the roadmap and the timeline", "Messages on your phone"]),
        ("plug", "Handed along by pi-dispatch", "Its own tools go to each agent in the same way, over MCP.", ["The steps of a task", "A question, a To do, an approval", "A task that follows on this one", "A verdict of a review", "Notes and pages for the project", "The MCP servers you allow"]),
        ("tag", "Stays with pi", "It is made of pi, or runs for days.", ["Ask pi, and the talk of Set up", "Always-on automations", "The council, and watching for faults", "Drafts of tasks, goals and plans", "pi extensions and their commands", "Messages while it works"])) +
        '<p class="ask1__t">What stays with pi and uses gemini goes on drawing from pi&#39;s month, also when you choose Antigravity. When Google ends that on 9 January, it needs another model.</p>', id_="p-wat-rest")
    cell = lambda a, b="": f'{a}{f"""<small class="wt-n">{b}</small>""" if b else ""}'
    where = wcard("Where you see it", plain([
        ("clock", "In line", "Waits for the week of Antigravity, until Thu 09:00"), ("runs", "Runs, and the story of a task", "Its name stands where pi stands today"), ("plug", "Subscriptions", "Google AI Ultra has two sign-ins, one for each agent, each with its day"),
        ("fleet", "Fleet", "mini1 has Antigravity 1.6.7. The other machines have pi alone"), ("home", "Home, Goals and Roadmap", "Nothing, unless a task waits for it")]), id_="p-wat-where")
    deliv = wcard("What each delivered", plain_wt([("On Keep the docs true", 0), ("Merged", 0), ("Rounds", 0), ("Took", 0)], [
        [cell("gemini-4-neon", "with Antigravity"), "12 of 15", "1.3", "41 min"], [cell("gemini-4-neon", "with pi"), "14 of 18", "1.6", "52 min"], [cell("claude-sonnet-5-5", "with pi"), "31 of 34", "1.2", "38 min"]]) +
        note("The same model with another agent is a line of its own. That shows whether changing it helped."), id_="p-wat-deliv", sub="on Outcomes and Models")
    box = wcard("Where its sign-in is", '<p class="pg-say">With Antigravity, beside the job, and closed to it</p><p class="ask1__t">Antigravity is a user of its own there. Commands and files go through pi-dispatch, as the user of the job. With pi the sign-in stays on mini1, and the job gets a key that ends soon.</p>' +
                plain([("shield", "The trial shows that a job can&#39;t read it", "It tries, with a sign-in made up for that"), ("fleet", "It runs on mini1 alone", "The machine that is signed in to it")]), id_="p-wat-box")
    states = wcard("In every state", tile_row(
        state_tile(None, "Two agents on one task", "An urgent task can start twice, once with each. You get two pull requests, and take one.", ""),
        state_tile(None, "A job that holds a secret", "No talk is kept, with any agent. Your answer starts a new run, with the question and the answer.", ""),
        state_tile("fix", "The talk is gone", "It begins again from the branch and your answers, and says so in the story.", ""),
        state_tile("fix", "It says done, but a tool was refused", "That is not done. The run ends as failed, and names the tool.", btn("Open the run", "")),
        state_tile("fix", "mini1 is off", "The task waits for it, since only mini1 is signed in to Antigravity.", btn("Let pi go on", "", "play")),
        state_tile("fix", "You stop using Antigravity", "Open questions stay. For each task that waits it asks once: let pi go on, or end it.", btn("See the 2 tasks", "")),
        state_tile(None, "A task that follows on", "It keeps the model and the agent of the one that made it.", ""),
        state_tile(None, "New task, by hand", "You choose an automation or a model, as today. Its line says with which agent.", ""),
        state_tile(None, "A limit in dollars", "A run on the plan costs nothing. Where an automation asks for a limit, it can&#39;t use Antigravity.", ""),
        state_tile(None, "Spend", "Its plan in %, and $0.00 paid. It has no list price, so it is left out of that sum, and the page says so.", ""),
        state_tile(None, "A pool without it now", "What is in the middle of a task goes on with it. New tasks draw from the pool as it is.", ""),
        state_tile(None, "As a viewer", "Who did what, and why a task waits. No Let pi go on.", "")), id_="p-wat-states")
    body = tale + cols2_(keeps, over) + rest + cols2_(live, where) + cols2_(deliv, box) + states
    return f'<a class="skip" href="#main">Skip to content</a><main id="main" class="wf-comp">{body}</main>'


CSS49 = """
.at-2 { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 32px; align-items: start; } .at-s { padding: 18px 20px; border-radius: 18px; background: var(--surface-2); } .at-s h3 { margin: 0 0 8px; font-size: 14.5px; line-height: 20px; font-weight: 650; }
.at-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-bottom: 16px; } .at-3 > div { padding: 18px 20px; border-radius: 18px; background: var(--surface-2); } .at-3 h3 { display: flex; align-items: center; gap: 9px; margin: 0; font-size: 15.5px; line-height: 21px; font-weight: 700; } .at-3 p { margin: 6px 0 12px; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .at-3 ul { margin: 0; padding: 0; list-style: none; } .at-3 li { padding: 8px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; }
@media (max-width: 760px) { .at-2, .at-3 { grid-template-columns: minmax(0, 1fr); } #p-wat-live th, #p-wat-live td, #p-wat-deliv th, #p-wat-deliv td { padding-left: 0; padding-right: 8px; font-size: 13px; vertical-align: top; white-space: normal; } #p-wat-live th, #p-wat-deliv th { font-size: 10px; letter-spacing: 0; } }
"""
CARDS49 = [("WorkAgentTask", 3600, 1200, "An agent other than pi on a task: who did what, why a task keeps its agent, and what of pi-dispatch changes", "An agent on a task", task_page)]
README49 = {
    "WorkAgentTask": rd("An agent other than pi, on a task: who did what, and what of pi-dispatch changes with it?",
                        "- **A task keeps the agent it began with.** Your answer, a check that failed and your comment go on in the same talk, and one agent can't read the talk of another. So when its limit is full the task waits.\n"
                        "- **Let pi go on** is a person's choice, on one task. pi gets the task and what stands on its branch now, not the talk, and what follows stays with pi.\n"
                        "- **A review is a run of its own**, from its own pool. So another agent can look at the work, and that is a reason to have two.\n"
                        "- **The story says who did it by name**: Antigravity began, pi reviewed it. Where nothing depends on the agent, on Home, Goals and Roadmap, its name does not stand.\n"
                        "- **What stands around a job is the same for each agent**: lines, locks, hours, limits of a project, the box, the network, pull requests, merging, goals and messages.\n"
                        "- **pi-dispatch hands its own tools along** to each agent in the same way, over MCP: steps, questions, To dos, approvals, a task that follows, the verdict of a review.\n"
                        "- **Some of it is pi, and stays pi**: Ask pi, always-on automations, the council, watching, drafts, pi extensions, and a message while it works. What of it uses gemini goes on drawing from pi's month.\n"
                        "- **A run with it has no list price.** It says tokens and % of the plan, and is left out of the sum of list prices, which the page says.\n"
                        "- **Its sign-in is closed to the job.** pi's sign-in never comes into the box of a job. Antigravity's does, and there it belongs to Antigravity's own user, which what a job runs can't read. The trial shows it for each version.",
                        ["p-wat-story", "p-wat-keeps", "p-wat-over", "p-wat-rest", "p-wat-live", "p-wat-where", "p-wat-deliv", "p-wat-box", "p-wat-states"],
                        "The work record of a task and its runs, the kept conversations (docs/sessions.md), questions that start a new run (docs/questions.md), and `run.review` with a pool of its own. New are the agent on each run, pi-dispatch's own tools as an MCP server, and Let pi go on, a re-run with one more field.",
                        "The owner, 29 Dec: also take a look at how this will fit with tasks and other things from pi-dispatch. WorkModelAgent has the choice itself. What stands under Antigravity is what its documents say, and sample data: no trial has measured it.\n\n" + BOUND, AGT),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS49:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + PLU_CSS + SIGN_CSS + CSS47 + CSS48 + CSS49)
    for name, text in README49.items():
        readme(name, text)
    print("work first, an agent on a task, written")
