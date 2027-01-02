# Artifacts

A forge job proves more than it can say in a comment. When it starts the application it changed and takes a screenshot,
runs an end to end suite, or reads a test device's log, those files are its evidence. Committing them would put them in
the repository; leaving them in the job's own folder loses them when the job ends. pi-dispatch keeps them for you.

## What a job does

A forge job (an issue, a comment, a pull request or a merge request trigger, flow or command) gets a writable folder,
`/artifacts`. The job is told about it in one line of its instructions, and a flow can say more, such as "save a
screenshot of the page you changed to /artifacts/after.png". Nothing else is needed: whatever the folder holds when the
container ends is kept.

A local job, a scheduled job, an answer draft and a watch investigation get no such folder. A local job already writes
to its own folder.

## What is kept

The worker reads the folder once, after the container has exited, so nothing the job runs can change a file while it is
read. It keeps, in name order:

- **Only plain files at the top of the folder.** A link, a folder or a device is dropped.
- **Only plain names**: a letter or digit first, then letters, digits, dot, dash or underscore, at most 64 characters.
  The name is shown on the run page and in the job's comment as it is, so it may carry no markup, mention or link.
- **Within the limits below.** A file over the size limit, or past the count or total limit, is dropped.

Each file's type is judged by its content, never by its name: PNG, JPEG, GIF and WebP images by their signatures, text
when it is valid UTF-8 with no NUL byte, anything else a download.

**Text files are cleaned of the job's secrets** the same way its transcript is: every credential the job held is
replaced, in every spelling the transcript cleaner knows, and so is each line of a secret file the trigger granted
([secrets](secrets.md)). **Images and other files are kept as written**, because a
binary file cannot be cleaned without breaking it. One holding a job secret word for word is dropped instead. A
screenshot shows whatever the screen showed, so a flow that photographs a page with personal data on it keeps that data
here.

Nothing about a file can fail the job. What was dropped is counted by reason (`name`, `type`, `size`, `count`, `total`,
`secret`, `unreadable`), and the run's record says how many files were kept, how many bytes, and what was dropped:

```json
"artifacts": { "kept": 2, "bytes": 184213, "dropped": { "size": 1 } }
```

A run that left nothing records nothing. A retry of the same job replaces its earlier attempt's files.

## On the console

The run page's **Kept files** card lists what a run kept: each name opens the file, an image is drawn small under its
name, text opens inside the console (below), anything else downloads, and a file that was not kept is one line with its reason. **Viewers
see the card and can open the files too**, because the evidence is for the person reviewing the pull request; an agent
token cannot. Each file is served under a policy that lets it run, load and send nothing, and only images and plain text
are shown in the browser. A link that names a host (`&host=`) is about that host's file: a run tried again on another host can keep files on both. A
link without one finds the file on the console's own host first, then on the host the run's record names. The console asks another
host over the deployment's Valkey, a piece at a time, and a file is only ever sent whole when its size and digest
match what the host recorded. When that host is not running, does not answer or is busy, the card names it and says
which. See [the console](console.md#a-runs-artifacts).

**HTML pages.** An HTML report is kept as text, like any other text file. Set `PI_ARTIFACTS_RENDER_HTML=1` on the
console's host and a kept file whose first bytes are `<!doctype html` (in any case, after an optional byte order mark and
spaces or line breaks) opens as a page instead of its text: the name plays no part. It is sent under its own policy,
`sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none';
frame-ancestors 'none'`, so the page can draw itself with its own inline styles and inline images, and runs no script,
loads nothing by address, submits no form and opens nothing. A page built with external stylesheets, scripts or images
shows without them. With the setting unset or `0`, nothing changes: the page shows as text. It applies to a run's files
and to a [resident's pages](residents.md#its-pages) alike, wherever they were kept, because the console decides when it
serves the file and the store records it as text either way.

**Inside the console, with its scripts.** A text file, and an HTML page, opens at `/runs/kept`, inside the console: its
header and title around the file, Back to the run or the resident, and Download for the bare file
([the console](console.md#a-kept-file-inside-the-console)). The file is drawn in a frame the console never draws into.
Set `PI_ARTIFACTS_SCRIPTS=1` beside `PI_ARTIFACTS_RENDER_HTML=1` and an HTML page's own inline scripts run there, so a
chart can be hovered, a table sorted and a tab switched. They are sealed twice: the frame has no origin of its own
(`sandbox="allow-scripts"`, never `allow-same-origin`), and the page's own answer carries
`sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;
connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`, so even its address opened by itself
runs that way. Such a page reads no cookie or storage of the console's, calls nothing of the console's in your name, and
loads, fetches, posts, opens or navigates to nothing by address. Browsers leave a few channels outside every policy
(WebRTC, DNS prefetch), so a page could tell a server it was opened; it holds nothing of the console's to send. A page that a person adopted
as [a project's custom view](project-views.md#a-page-of-your-own) does hold that project's numbers, the ones an agent may read, so those could go the same way.
Scripts and styles must be inline, and images `data:` URLs: a page that loads anything by address shows without it.
`PI_ARTIFACTS_SCRIPTS=1` alone stops the console at start, since a page shown as text has no scripts to run.

**Buttons into the console.** A page whose scripts run can post a message to the console, and nothing else reaches it.
The console takes a message only from the page's own frame, only as a plain object of at most 4 KiB, and only of one of
these shapes:

| The page posts | The console |
|---|---|
| `{"open": "run", "id": "gh-03a9"}` | Goes to the run's page. |
| `{"open": "resident", "id": "labeler"}` | Goes to the resident's page. |
| `{"open": "trigger", "id": 2}` | Goes to the trigger's page, by its index in the triggers file. |
| `{"open": "host", "id": "mini2"}` | Goes to the host's page. |
| `{"open": "page", "id": "spend"}` | Goes to one of `overview`, `runs`, `parked`, `fleet`, `spend`, `triggers`, `models`. |
| `{"action": "<name>", "body": {...}}` | Opens that action's own preview above the page, as its own form would, any action's but a setup one's. |

Anything else is dropped, never acted on, and The rest of it counts it for as long as the page is open. A preview a page
asked for names the page as its first line, in the attention colour; it is the action's own preview, with its own
checks, its five-minute ticket and its role rules, and a person confirms it; one ask is open at a time.

**A page and a Confirm are never on the screen together.** A browser lets a page scroll the console around it and tells
the console nothing of the pointer above it, so a page could try to bring Confirm under a press it asked for. While any
preview is open, every page an agent drew is put away; it comes back, as it was, when the preview closes. Confirm is ready
a second after the preview arrives, and each press or key before that begins the second again. A press counts once the
pointer moved; a finger, a pen or a tool that presses for you presses Confirm twice, and Tab and Enter always work. This holds for every preview on a screen where such a page stood. What a
page says while it is put away is dropped, and a custom view's `open` and `action` count only after a press in that page. The preview of Adopt has to show you the page: there the
first Confirm puts the page away, and the next one adopts it.

 A page cannot load another kept file into its own frame: the console refuses a frame load
the page started itself. The audit row of a confirmed change says which page asked (`asked`). A viewer, or an
operator on a read-only console, sees what the page asked for and that nothing was sent. The page never hears back.

A button needs a line of script, inline, since a page can load none by address:

```html
<button onclick="parent.postMessage({ open: 'run', id: 'gh-03a9' }, '*')">Open run gh-03a9</button>
<button onclick="parent.postMessage({ action: 'resident-pause', body: { name: 'labeler' } }, '*')">Pause labeler</button>
```

`'*'` is the target origin because the page's own origin is opaque and the console is its parent whatever its address;
the console, not the page, decides what a message may do.

**Pinned to Home.** A kept file or a resident's page can be pinned to the console's Home, where every console shows it until
someone unpins it, at most 8 in all, by an operator, an agent or the resident itself
([the console](console.md#pinned)). A pin names the file and the host that keeps it; nothing is copied.

**Listed for every host.** Runs > Kept pages (`/runs/kept-pages`, issue #1271) lists what every running host keeps, newest
first, with each host that could not be read named beside it
([the console](console.md#every-kept-page-and-file)). The files stay where they are: a host answers with their names, sizes
and times, and never their contents or digests.

## A file a request shows

A run that stops to ask a person may show files of `/artifacts` in its request, as images
([questions](questions.md#images-in-a-request)). Such a file is an **operator's**, whatever its type, because nothing has
looked at what is in a picture: an operator sees it in the request and among the run's kept files, marked "part of its
request: operators only". A viewer sees how many there are, and is refused the file at its address, on this host and from
another; an agent is refused as for every file. It is not offered for a pin, and the comment below leaves it out. A file
whose name differs from the one the request gives only in its capitals counts as named, and is not drawn.

An [always-on automation](residents.md#a-picture-or-a-table-with-a-question) shows files of its `/pages` the same way. Its worker copies them when it asks, under `.asks/`, and the copy goes with the question. They are in no
list of kept files, and are an operator's by the same rule.

Now and then the worker cannot read the request a run handed over. It then cannot tell which files the request named, so
**every file of that run is an operator's**, and a reviewer sees none of them. The run page says "this run's request could
not be read", and the worker's log has one line, `request_files_operator_only`, with the reason and how many files. A
request that the run itself could not write down parks without its details, and that run's files stay as they are.

The same goes for a run whose files lie on two hosts. Its record says that its request shows images and how many, not which
files, so on a host whose own files are not marked every file of that run is an operator's. So it is while a run's record
could not be read. Once no host has the record any more, the marks kept with the files decide.

## On the issue or pull request

Once a run's outcome is final, and it kept or dropped a file, pi-dispatch posts one comment of its own on the job's issue
or pull request, after the agent's closing comment:

```
pi-dispatch kept 2 files from job `gh-…` for its reviewer:
- `after.png` (179.9 KB)
- `e2e-report.txt` (6.1 KB)
1 file was not kept: it was larger than one file may be (PI_ARTIFACTS_MAX_FILE_MB).
Open them on the run page: https://console.example.org/run?id=gh-…&historyHost=worker-1#p-artifacts
```

The worker writes it, never the agent, from what the store holds. An attempt the queue retries posts nothing; the last
attempt's comment is the one. The link needs `PI_CONSOLE_PUBLIC_URL`, the console's address as your reviewers reach it;
without it the comment names the job and says to open it on the console. The link also names the worker that kept the
files (`historyHost`), so one console address opens the run and its files whichever host ran it. File names are the only thing in it a job
chose: they are held to the plain characters above and set in backticks, and if the comment could contain the phrase
that starts a comment trigger, the names are left out and only the counts are said.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `PI_ARTIFACTS_DIR` | `~/.pi-dispatch/artifacts` | Where runs' files are kept, one folder per run |
| `PI_ARTIFACTS_MAX_FILES` | 20 | How many files one run may keep, at most 200. **0 turns the feature off**: no folder is made or mounted and the job is not told of one |
| `PI_ARTIFACTS_MAX_FILE_MB` | 10 | The largest one file may be, 1 to 1024 MiB |
| `PI_ARTIFACTS_MAX_RUN_MB` | 25 | The most one run may keep in all, 1 to 4096 MiB |
| `PI_ARTIFACTS_RETENTION_DAYS` | 14 | Days a run's files are kept. 0 keeps them. A resident's page that left its folder is kept this long after it left |
| `PI_ARTIFACTS_RENDER_HTML` | unset | On a console's host: 1 opens a kept HTML page as a page, in the sandbox above, where unset or 0 shows its text |
| `PI_ARTIFACTS_SCRIPTS` | unset | On a console's host, beside `PI_ARTIFACTS_RENDER_HTML=1`: 1 runs such a page's own inline scripts inside the console, sealed as above |
| `PI_CONSOLE_PUBLIC_URL` | unset | The console's address for the comment's link: an `https://` origin, or `http://` on a loopback host. Unset, the comment links nowhere |

A value outside its range stops the worker at start, naming the setting. The console reads its two settings from the
deployment's `.env`, as it reads its own, and a value other than 1 or unset stops it at start, naming the setting. Lowering the retention also applies to files
already kept: a run's files go at the earlier of the time recorded when they were kept and its start plus today's
setting. The sweep runs at start and with the other retention sweeps (`PI_SWEEP_INTERVAL_HOURS`).

These are host settings, set where the worker runs. A trigger cannot change them.

## Where it works

On the `local` (Docker) and `podman` venues, and on OpenShell's bind mode, the folder is a mount like `/workspace`.
OpenShell's copy mode leaves it out and logs `artifacts_skipped` with `venue-copies`: that venue confines the job's
writes to a fixed list of folders that must exist for every job.

## The store

Each run has a folder named after its job id, holding `files/` and a `manifest.json` that lists each file's name, size,
SHA-256, type and whether it was cleaned, and the counts of what was dropped. A file the run's request named is marked
there, and such a manifest is version 2. Folders and files are this account's
alone (0700 and 0600). The [backup page](backup.md) lists the store.

A [resident's pages](residents.md#its-pages) are kept in the same store, under `.residents/<name>/`, laid out the same
way, with a manifest of their own that also says when each file last changed and when a file that left the resident's
folder goes. [A week's picture](progress.md#the-picture-of-a-week) is kept there too, under `.weeks/<project>.<Monday>/`, for a year: one image of at most 1 MB, marked as an operator's alone. The pictures of an always-on automation's questions are under `.asks/<question>/`, until the question ends or leaves its page. The leading dot keeps the folder apart from the runs': no job id can name it, and the sweep of runs' files
(this release's and every earlier one's) never touches it. It has its own sweep, on the same timer.

## Upgrading

Since issue #1405 the manifest of a run whose request named a file is version 2. A console or worker of an earlier release
reads version 1 alone: it refuses that run's files whole ("could not be read") and serves none of them. Every other run's
manifest is what it was.

Since issue #1704 the store also has `.asks/`, which an earlier release leaves alone.

Since issue #1895 it has `.given/`, [what a person gave a task](work.md#give-a-task-something), a folder for each file, and `.store`, which holds the id of this store and how many files it kept. An earlier release leaves it alone, and no retention of runs
removes it: it goes with its task.

The store is new, and the run record gains an optional `artifacts` field that an older reader ignores. The job image
gains the instruction file `/opt/pi-dispatch/ARTIFACTS_PROTOCOL.md`; a job on an older image still gets the folder, but
its agent is only told about it if the flow says so. See [upgrading](upgrading.md).
