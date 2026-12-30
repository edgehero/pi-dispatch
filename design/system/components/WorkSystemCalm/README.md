System, calm: is everything running, and if not, what do I press?

**Built (#1714, part of #1675).** It took the place of WorkSystem, on the same address. The line of a fault that is over (`p-wsc-again`) is one of Needs a look (#1724). The line of a machine that does not answer (`p-wsc-gone`) is one of them too (#1734). `p-wsc-now` says on top why nothing starts, and `p-wsc-head` is the button at the title.

**How a person uses it.**
- **Once it works again (#1724)** the line of a fault stays until you have seen it. It says since when, and which work was refused meanwhile, with Run it again.
- **The line under the title** says it: running, with 3 problems.
- **Needs a look** leads: each problem, what it stops, and one button. It is not there when nothing is wrong.
- **In line**: each waiting job with its reason, and Cancel or Start now.
- **Limits**: money and jobs, today and this week, a bar each. All 9 opens the others.
- **Machines** draws the slots: blue at work, yellow held, dashed free. **Next** has the quiet hours and the schedules that start next.
- **Pause everything** says before it does what stops and what waits, councils and reviews too (#1604).
- **The rest of it**: health, queues and pauses, what each queue holds, locks, kept sandboxes, the network, subscriptions.
- **A machine that does not answer (#1734)** leads Needs a look, with how much work waits for it. Its slots do not count while it is away.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wsc-look`, `p-wsc-line`, `p-wsc-limits`, `p-wsc-machines`, `p-wsc-next`, `p-wsc-rest`, `p-wsc-gone`, `p-wsc-again`, `p-wsc-pause`, `p-wsc-health`, `p-wsc-queues`, `p-wsc-all`, `p-wsc-states`.

**The server provides.** As before: the slots, the beat and the doctor result of each machine, the waiting jobs by reason, the pause windows and the next starts of the schedules, the cap windows and the kill switch. New here: the locks held and the hosts refused, as their own pages count them.

**Why it works this way.** Its folds held most of it, and the sentence about the soft hold was longer than the limits.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
