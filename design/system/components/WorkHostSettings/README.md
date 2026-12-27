A machine's Settings: its name, labels and room, its venues, what it keeps, its services and log, the proxy, its images, Valkey's address on Valkey's own machine, and the requests its worker carried out.

**Built by #1361**, part of #1352, with #1422's disk, #1321's labels and what a sandbox that waits keeps (#1567).

**How a person uses it.**
- **Identity**: one line of description and the labels (#1321), with a link to rename or retire the machine (WorkHostRetire). An emptied field takes the value away. The description is for people alone.
- **Room**: jobs at once and both budgets, each beside what holds now. A change is written at once and holds once the worker restarts, so several take one restart.
- **Venues**: which are allowed, what the machine asks of one, and Check for real.
- **What it keeps, and for how long**: sandboxes, an idle shell, run records, and the folders of the console's own machine.
- **Open its sandboxes from here**: the SSH target of a machine this console does not run on.
- **What it does by itself** (#1422): the three marks of its disk, with the numbers to change.
- **Requests**: each with who asked, when, and how it ended: done, refused with its reason, or no answer.
- **Services**: worker, receiver, doctor, leftover containers, the metrics file, and the end of the worker's log, forgotten after 10 minutes.
- **Network proxy**: Start, Reload the rules, Take the new rules, and whether jobs go through it at all.
- **Image and keys**: pull the job image of this release, which keys are here, the sign-ins it owns, its model relay (#1311: whether it answers, which key goes to it, and off, count or enforce), and whether its own overlay may load extensions.
- **Images it may remove** (#1422): the images a person built or pulled, to tick. The machine lists them when a person asks.
- **Valkey's address**: only on Valkey's own machine, in a console that may set the machine up.
- **This console**: on the machine it runs on.

**Panels.** `p-whs-ident`, `p-whs-room`, `p-whs-venues`, `p-whs-folders`, `p-whs-terminal`, `p-wdk-alone`, `p-whs-requests`, `p-whs-services`, `p-whs-proxy`, `p-whs-image`, `p-whs-images`, `p-whs-valkey`, `p-whs-console`, `p-whs-states`.

**The server provides.** The machine's own settings and .env, read and written by its worker on request (#1293, #1321), its registry row, doctor's result, the last requests to it, and, on the console's own machine, its folders and its service.

**Why it works this way.** Per-machine settings live with the machine, so a person changes build3 without a terminal on build3.

**Not on the page.** Another machine's folders: no machine publishes a path. Its rename and its retirement have a page of their own (WorkHostRetire), since both ask what is still bound to it.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
