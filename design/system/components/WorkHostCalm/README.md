System > Fleet > a machine, calm: can it work, and what is on it?

**Built (#1715, part of #1675).** It took the place of WorkHost, on the same address. Who takes its jobs (`p-whc-takers`) is a part of its own, and `p-whc-head` is the two buttons at the title. Its disk opens as a page of its own (WorkDiskCalm). While it does not answer, that panel stands in the place of Needs a look and of its jobs (#1734). The previews open where they were asked for.

**How a person uses it.**
- **Needs a look** leads: each thing that keeps it from work or will soon, with what it stops and one button. Its worker carries the button out (#1293). A line opens what doctor saw and the command for the machine itself.
- **Jobs on it** draws its slots: what works there and for how long, what is held by a job that ended, and what is free. A question that waits for you holds no slot, so it stands under them with what is in line. Open the list has every attempt, with Cancel and Remove.
- **Room**: memory and CPU promised to jobs, a bar each. How it is set opens the split over jobs, paused, leftover and free.
- **Disk** (#1422): how much is free, and one bar for other files, what stays, what can go and what is free. What fills it opens the table by kind, and Free space now its preview.
- **Last 7 days**: slots in use by six hours, with the most at once, time without history, and the hours its jobs ran by project. In numbers opens the rest.
- **The rest of it** is a line for each part that is fine or seldom needed: Doctor, Where jobs run here, Who takes its jobs, Kept sandboxes, Labels and versions, the upgrade, Health probes, Rename or retire (WorkHostRetireCalm). A line opens in place, and shows the part in full.
- **Run doctor** and **Pause its own queue** stand on top, as today. **Settings** is WorkHostSettingsCalm.
- **On a phone** the slots stand under each other, and the order stays.
- **When it does not answer (#1734)** the page opens on that: since when, what was on it with what becomes of each, and the one command that helps most. 2 more things to try opens the rest, for when it stays away. It is gone for good opens Retire, with what is still bound to it. System and Home say in one line that it does not answer, with the way here. A run that has a checkpoint waits for this machine and goes on by itself, since only this machine holds it. A job for any machine goes to another one. **Once it is back** the page says how long it was away and what goes on. Another machine sends a message for both, only where work waits; with one machine nobody is left to send it.
- **A command to run on the machine** stands there whole, with Copy and where to run it (#1743).
- **Its other parts and states** stand under the page on this card, never on it.

**Panels.** `p-whc-look`, `p-whc-jobs`, `p-whc-room`, `p-whc-disk`, `p-whc-week`, `p-whc-rest`, `p-whc-list`, `p-whc-proxy`, `p-whc-more`, `p-whc-restart`, `p-whc-help`, `p-whc-room-open`, `p-whc-week-open`, `p-whc-labels`, `p-whc-probes`, `p-whc-doctor`, `p-whc-kept`, `p-whc-disk-open`, `p-whc-venues`, `p-whc-pause`, `p-whc-run`, `p-whc-states`.

**The server provides.** As before: the machine's registry row with its budget, its disk, its venues and the state of each queue consumer, its running and waiting jobs, its capacity history, the disk record, the kept sandboxes and doctor's published result. New here: the hours its jobs ran, by project, from the same history.

**Why it works this way.** A person opens a machine because work stopped, or to see how full it is. The page had 10 panels and 940 words, and the slots, the room and the disk were read out of tables.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
