System > Runs > Kept pages: every page and file a run or an always-on automation kept, on whichever machine kept it, newest first.

**Built by #1360** (#1271), at `/runs/kept-pages`.

**How a person uses it.**
- **Pinned on Home** (#1706): what Home has pinned, with who pinned it, how long it stays and Unpin. Home has the picture and the name alone. Where nothing is pinned the panel is not there.
- **The list**: the file and its kind, whose it is (a run or an always-on automation), the machine that keeps it, its size, when it was kept, until when, and Open (WorkKeptPage). Newest and Older go by time.
- **Where they are**: each machine that was asked, and one line for each that could not be read whole, with why. A list with a machine missing never says that nothing is kept.
- **A viewer** reads the list without the files a request named (#1405), and that they are left out, never how many. An agent token gets no list, as it opens no file.

**Panels.** `p-wkl-pins`, `p-wkl-list`, `p-wkl-hosts`.

**The server provides.** This host's store, and each other live host's own list over the artifacts channel (`INT-ARTIFACTS-CHANNEL`, op `list`), merged newest first. Nothing is kept in Valkey.

**Why it works this way.** A page a run kept was found only on that run's own page. The files stay on the machine that kept them, so the list is asked for and says who did not answer.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
