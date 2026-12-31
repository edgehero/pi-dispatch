# Recording the demo (GIF / video)

The `/dispatch` panel is the hook — a short recording of it is worth more than any paragraph. This is the
recipe; it needs a real terminal and pi itself, so it's yours to run (the still panel images are drawn headless by
`launch/render-images.mjs`, below, but a recording needs pi's own TUI moving). Two options:
[`vhs`](https://github.com/charmbracelet/vhs) (scripted, reproducible, best for a clean GIF) or
[`asciinema`](https://asciinema.org) + [`agg`](https://github.com/asciinema/agg) (records a real session).

## What to show (≈ 20–30s)

1. `pi install npm:@edgehero/pi-dispatch-admin`, then `/dispatch`, for the live panel's six sections: status
   header, spend & limits, triggers, pause windows, runs, settings. (From a checkout the dev form is
   `pi -e admin/src/index.ts`; the published extension's entry point is its built `./dist/index.mjs`.)
2. `↵` on a trigger → the MATCHES / RUNS / TRUST MODEL drill-in.
3. `↵` on a run → the colored post-mortem.
4. `i` → a notice with the console's insights URL (`http://pi-dispatch.localhost:4790/insights?range=30d` by default). Open it in
   the browser, with the console started (`pi-dispatch-console serve`), for the budget lever, the plan verdicts, how
   busy each host was, the spend charts and the topology, one page. (In a pure-terminal recording, the notice is the
   beat.)
5. (optional) `w` on the dashboard → the pause-window dialogs: a three-way select (add / edit / delete a
   pause window), then seven prompts for an add. Watch a PAUSE WINDOWS row flip to
   `● paused · resumes in …`.
6. `q` to close.

The footer is the shot list, in order:
`↑↓ open · a add · w pauses · l logs · i insights · p/r pause · q quit`

If the recording is for **onboarding** rather than for the README, lead with `/dispatch setup` instead: the
guided wizard is the front door now, and a panel that opens already configured is the payoff shot.

Run against a deployment with a little state (a couple of triggers, a finished run or two) so the panel isn't
empty: start the stack (`docker compose --env-file .env -f deploy/docker-compose.yml up -d`), queue one local job, let it
finish, then record.

## Option A — vhs (recommended for a crisp GIF)

`brew install vhs` (or see its README). Save as `launch/demo.tape`:

```tape
# launch/demo.tape
Output docs/images/dispatch-demo.gif
Set FontSize 15
Set Width 1200
Set Height 760
Set Theme "Dracula"
Set Padding 16

Hide
# Assumes the extension is installed: pi install npm:@edgehero/pi-dispatch-admin
# From a checkout, swap the next line for:  Type "pi -e admin/src/index.ts"
Type "pi"  Enter
Sleep 3s
Show

Type "/dispatch"  Enter
Sleep 3s
Enter  Sleep 3s   Escape Sleep 1s                      # a trigger drill-in (selection starts on trigger 1)
Tab  Sleep 500ms  Enter  Sleep 3s  Escape Sleep 1s     # a run post-mortem (Tab jumps triggers <-> runs)
Type "i"  Sleep 4s                                        # the notice with the console's insights URL
Type "q"
Sleep 1s
```

Then: `vhs launch/demo.tape` → produces `docs/images/dispatch-demo.gif`.

**Why `Tab` and not a row of `Down`s.** Selection is one flat list, triggers first and then runs, so a blind
`Down` count only lands where you meant it against the exact fixture you recorded on. `Tab` jumps between the
first trigger and the first row below the triggers, which needs no counting. Two fixture facts still bite:
with a job **in flight** there is an ACTIVE row directly under the triggers, so `Tab` lands there instead of
on a finished run (add one `Down`, or record with the queue idle), and in a **short** terminal sections
collapse by priority (pause windows first, then settings, then triggers, then spend), which moves everything
below them. Record at the `Set Height` above, on a fixture you control.

## Option B — asciinema + agg (records a real session)

```bash
asciinema rec launch/dispatch-demo.cast --cols 120 --rows 40
#   ... do the walkthrough above, then exit the shell (Ctrl-D) ...
agg --font-size 15 --theme dracula launch/dispatch-demo.cast docs/images/dispatch-demo.gif
```

An `.cast` file can also be uploaded to asciinema.org and embedded (autoplaying) in the README.

## Where the output goes

- **Docs**: add the GIF to `docs/panel.md`, under its picture. The root README holds at most five pictures and no film.
- **Social preview** (GitHub → Settings → General → Social preview): export a single crisp PNG frame of the
  panel — reuse `docs/images/dispatch-dashboard.svg` rendered to PNG until the GIF exists.
- **pi.dev gallery card**: `admin/package.json` already carries `pi.image` (the banner's still PNG) next to
  `pi.extensions` and `pi.skills`; repoint it at a panel frame, or add a `pi.video` field with a hosted
  `.mp4`/`.gif` URL. `pi.video` would be **new** here (nothing in this repo sets it today), so check pi's own
  manifest schema before relying on it. The rest of the manifest is described in
  [launch-kit.md](launch-kit.md#packaging-the-extension), and submission context is in the same file.

Keep the file small (< ~3 MB): trim to ~25s, cap width at ~1200px, and prefer the GIF for GitHub autoplay.

## The CLI transcript images

`docs/images/cli-doctor.svg` and `cli-service-windows.svg` are real command
output drawn as a terminal window by `launch/transcript-svg.mjs`. Regenerate them when the output changes:

1. On a Linux host with Docker (a privileged `docker:dind` container of your own serves, and keeps its inner daemon's
   containers off your own), as a throwaway account `you` (uid 1000) that is in the `docker` group and has
   nothing listening on 127.0.0.1:6379, and with `pi-job:latest`, `valkey/valkey:8.1` (`VALKEY_IMAGE` in
   `worker/src/valkey-auth.mjs`) and the egress proxy image already pulled (so no pull progress lands in the
   transcript):
   - `pi-dispatch init > init.txt` in an empty folder.
   - `pi-dispatch up --yes > up.txt 2>&1` in an empty `~/pi-work`, with a pi login holding a dummy
     Anthropic key in `~/.pi/agent/auth.json`, so the folded doctor fails no check. Until a worker starts it says
     that no worker on this host reports yet, so its verdict is "configuration checked", not "ready" (issue #1184).
   - `pi-dispatch doctor > doctor.txt 2>&1` in the same folder, after removing that pi login, setting a
     dummy `ANTHROPIC_API_KEY` in `.env`, and adding a github label trigger with flow `fix` and a
     `run.skillsDir` of `~/pi-work/skills` holding one skill. No gh login, so its warning shows.
2. Replace the account's home with `~` in each file. Nothing else in them names the host but its worker name, which is
   the host name unless `PI_WORKER_NAME` is set: give the throwaway host a plain one (`pi-host`):

   ```sh
   sed -i -e 's#/home/you/#~/#g' -e 's#/home/you\b#~#g' init.txt up.txt doctor.txt
   ```

   This turns `/home/you/pi-work` into `~/pi-work` and `/home/you/.pi-dispatch` into `~/.pi-dispatch`.
   Keep `/tmp/pi-dispatch-1000` (the jobs dir of uid 1000) and `HOME=/home/pi` (the job container's home,
   not the host's) as printed.
3. Render:

   ```sh
   node launch/transcript-svg.mjs --title "~/pi-work · pi-dispatch doctor" --prompt '$ pi-dispatch doctor' doctor.txt > docs/images/cli-doctor.svg
   ```

   `docs/hosting.md`'s `cli-doctor` follows the reader's theme, so draw its light version from the dark one, with no second capture:

   ```sh
   node launch/transcript-svg.mjs --relight docs/images/cli-doctor.svg > docs/images/cli-doctor-light.svg
   ```

4. Bump the `?v=` on each changed image where a README or a doc shows it, so GitHub's image cache fetches the new one.

`cli-service-windows.svg` is `service render` with `platform: "win32"` and Windows paths passed through
`runService`'s seams, titled `PowerShell · C:\Users\you\pi-work`.

## The console images

The web console is the main image now. Every console image in `docs/images/console/` is one of the console's goldens
(`admin/test/fixtures/console/`) in headless Chrome, listed in `launch/console-picks.mjs`:

```sh
node launch/render-images.mjs --console              # the READMEs' picks, each light and `-dark`, into docs/images/console/
node launch/render-images.mjs --console --all        # every golden at 1440 and 375, light and dark, into docs/images/console/all/
node launch/render-images.mjs --console --only panels/confirm-done.operator   # any one state
```

A README shows each pick in a `<picture>`, its dark version on `(prefers-color-scheme: dark)`. A picture that moves also has a
still in each theme, and those two sources go first, with `(prefers-color-scheme:dark)` written without the space: GitHub's script
for a reader with a fixed theme replaces the whole media of a source that has the space, so such a still would stop the animation.

Look at what you commit. Chrome sometimes repeats one tile of a picture across a screenshot and reports nothing, and no test
reads a picture's content, so a fresh render can be garbage or carry a garbled frame in a loop. Render again if it is.

It needs Google Chrome and no server. `--all` is about a gigabyte and four minutes, and its folder is gitignored. After a change to the look,
re-render the picks and bump the `?v=` on each changed image, since no test catches a stale PNG.

## The panel images

Every panel and command image in `docs/images` is drawn by the shipped code over one canned deployment, by a
committed script: `dispatch-dashboard.svg`, `dispatch-hosts.svg`, `dispatch-allocation.svg`,
`dispatch-run-detail.svg`, `dispatch-commands.svg` and the `.png` copies of the first three. The first three are drawn
for a light page too (`-light`), since the READMEs follow the reader's theme.

```sh
node launch/render-images.mjs          # the five SVGs, and the three -light SVGs
node launch/render-images.mjs --png    # also the PNGs of those three in both (for the npm page)
```

What it needs:

- `valkey-server` or `redis-server` on PATH. The script starts its own on a free port of 127.0.0.1, with no
  persistence and its files in a temporary directory, and stops it at the end. `--url redis://host:port/<db>` uses
  an existing database instead; it must be empty, and is emptied again when the script ends.
- Google Chrome, for `--png` only: `/Applications/Google Chrome.app/...` on macOS, or set `CHROME` to its executable.
  It is driven headless over its DevTools pipe, with every host name mapped to nothing.

The deployment is `launch/fixture-deployment.mjs`: three hosts (`mini1`, `mini2`, `build3`), four projects (`web`,
`api`, `billing`, `ops`), repos under `acme`, a month of run records, all dated around one frozen instant and written
through the worker's own record, mirror, registry, budget, wait and allocation code. Its config and its records agree:
no run breaks a cap, a scoped limit, a host's slots or budget, or a project's share. build3 keeps its own logs for 7
days and trims the shared run mirror by them, so its history here starts at the age cutoff of its last trim that
removed a run (that write's time less 7 days). The script empties its
environment before anything loads, so no key or deployment of the machine running it is read, and nothing is fetched.
Only live state is canned: the queue's live counts, its workers, the active job and the failed job, and the parked
run's retained sandbox (a directory on a worker's disk, with this shell's egress setting). The panel images are one
`makeDashboard` at width 80, driven by its own keys: the LIST, then `u` for the hosts, `b` for the budget split, and
the cursor moved to the parked run (a triage run that asked a question and ended `awaiting-input`) with Enter for its
run detail. The commands image is what `/dispatch status`, `budget`, `runs 5`, `triggers` and `priorities` send,
assembled from the same reads and renderers the extension uses, with the deployment's folder shown as `~/pi-work`.
Each SVG is checked against the renderer's lines before it is written, and two runs write the same bytes
(`admin/test/render-images.test.mjs`). The console's own screens, the insights page among them, are drawn from its
goldens with `render-images.mjs --console`, not here.

After a render, bump the `?v=` on each changed image in both READMEs (the admin README links the PNGs by their
absolute raw.githubusercontent.com URLs, because the npm page cannot show an SVG from there).

## The one minute film

`launch/video/` is a one minute motion graphics film, made from one table (`shots.mjs`). Its graphics, its words and its real
console screens are drawn in code, and a few generated clips sit between them. The edit is cut to the measured beats of a
track, and every word is held to the README's rules by `admin/test/video.test.mjs`.

```sh
node launch/video/temp-track.mjs build/temp.wav                            # a placeholder, no key and no cost
node launch/video/beats.mjs build/temp.wav --out build/beats.json          # measure it, and refuse a beat that wanders
node launch/video/compose.mjs --beats build/beats.json --track build/temp.wav --out build/film.mp4 --draft
node launch/video/checks.mjs build/film.mp4                                # length, format, flashes
```

`beats.json` and `picks.json` beside the recipe record the chosen take and pictures, and `ledger.json` every paid call. The files
themselves live in the build folder, so a clone without them still renders, with labelled panels and the placeholder track.

A picture nobody has paid for yet draws as a labelled panel, so the whole film can be judged for nothing. To pay, run
`generate.mjs` through `op run` with a dedicated key that has a credit limit. It reserves each call against `ledger.json`
before sending it and stops at the cap, so a run cannot quietly overspend or pay twice, and `node launch/video/generate.mjs spend`
says where the total stands. Name the chosen pictures in `picks.json` in the build folder, `{ name: file }`.

The sound is the track plus `sound.mjs`, sound design drawn in code against the same beats. A render also writes captions beside the
film, as a `.srt`.

Real screens are the console's goldens in its dark theme, one card at a time with the rest of the page hidden, moved a frame at a
time by `screen-motion.js`. The overview is the exception: it is shown whole, once, in its real layout. The release's name comes
from `release.json` in the build folder, `{ "version", "name" }`, which git ignores; without it the film says the
version alone.

Nothing generated holds words, screens or logos. Every word is drawn, and every screen is the real console. The frames carry no
sample data line; so the description says it wherever the film is posted. The build folder is ignored by git: a finished master is uploaded, never committed.

No README plays the film. Where a page on GitHub does, post a copy: GitHub's player shows a video's first frame until someone presses play, and this film
opens nearly black, so the copy's first frame is swapped for a later one, which changes neither its length nor its timing:

```sh
ffmpeg -ss 20.6 -i film.mp4 -frames:v 1 -update 1 preview.png
ffmpeg -i film.mp4 -i preview.png -filter_complex "[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[p];[0:v][p]overlay=enable='eq(n,0)':format=yuv420[v]" \
  -map '[v]' -map 0:a -c:v libx264 -preset slow -crf 24 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv \
  -c:a aac -b:a 192k -ar 48000 -movflags +faststart readme.mp4
gh pr comment <number> --attach readme.mp4     # writes the uploaded address into the comment
```

That address plays where it stands alone on its line. A new render means a new upload and a new address. GitHub takes a video of up
to 100 MB on a paid plan and 10 MB on a free one.
