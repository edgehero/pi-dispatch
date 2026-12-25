Retire or rename a machine: what is still bound to it with what settles each, how it is now, its retirement, its rename, and a machine that is gone.

**Built by #1361**, part of #1352. Every step is a button with its preview, carried out by the machine's own worker (#1293). A command stands only where pi-dispatch is not on the machine yet, or where no button could work.

**How a person uses it.**
- **Still bound**: the jobs, always-on automations, automations that name it, finished runs' workspaces with when each goes, checkpoints, sign-ins and questions, each named and with the page that settles it. What was not read is said as not known.
- **How it is now**: live, late, changing, gone with what it left, retired and when, or renamed and to what.
- **Retire**: its four steps, the jobs in line, the deadline, and the button. It is called off past the deadline; no job is ended for it.
- **Rename**: what moves and what keeps the old name.

**Panels.** `p-whr-bound`, `p-whr-gone`, `p-whr-steps`, `p-whr-rename`, `p-whr-states`.

**The server provides.** Valkey and this console's own triggers file, the machine's registry row, residents, sign-ins, the record of the retirement, run records; the machine's own files through its worker, in the preview.

**Why it works this way.** A machine leaves cleanly only when everything bound to it has somewhere to go, and its own worker judges that again when a person confirms.

**Changed when it was built.** Each thing is settled on its own page, where its own preview is, so the table links there instead of holding a switch a row. A finished run's workspace has no button at all: it goes at its time, and the page says how to have it go sooner. Two machines with one name are not on it: they share one row, so the console cannot tell.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
