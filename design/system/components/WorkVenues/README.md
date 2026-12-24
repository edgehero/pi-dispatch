System > Fleet > Venues: where a job's container can run. Which machines allow each venue, what each promises beside the others, one in full, what a machine asks for, and OpenShell on each machine.

**Built (#1361, part of #1352).**

**How a person uses it.**
- **Venues**: each of the four, the machines that allow it, where it is the default, and who holds a job's credentials.
- **Compared**: the 14 promises and the 4 things a venue can do, one column a venue. Each word has its own mark, so it is never colour alone.
- **One in full**: a venue by name, each promise with the question it answers, its key in the settings, who makes it true when pi-dispatch does not, and what it depends on.
- **What a machine asks of a venue**: `PI_BACKEND_FLOOR` in words, with whether each venue it names meets it.
- **OpenShell on each machine**: engine, modes and where its gateway runs, with the command that sets a gateway right folded under it.
- **Other states**: a machine that says nothing, a gateway elsewhere, machines that could not be read, and a viewer, who sees the page without the command.

**Panels.** `p-wvn-list`, `p-wvn-compare`, `p-wvn-one`, `p-wvn-serves`, `p-wvn-floors`, `p-wvn-gateway`, `p-wvn-states`.

**The server provides.** This release's own table of venues (`worker/src/backends.mjs`; `design/tools/venue_table.json` is it as the console reads it), and what each live machine's worker published when it started: the venues it allows, its default, its floor, and OpenShell's engine, modes and gateway.

**Why it works this way.** What a venue promises is this release's, so it shows even when no machine can be read. `/fleet/venue?name=` opens the same page with that venue in full. `p-wvn-states` is the card's: the page draws each state in place, where it holds.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
