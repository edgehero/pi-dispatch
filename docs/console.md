# The operator console

A web page for managing the deployment, served by a process of its own, `pi-dispatch-console`. It sits beside the
`/dispatch` panel in pi, not in place of it: both read the same files and the same Valkey, and both write through the
same validated functions, so neither can do anything the other would refuse.

It shows the whole deployment, live: what is running and queued on every host, every run with filters, the runs
waiting for an answer, spend and insights for a range of days, the schedules, the configuration and the console's own
audit log. Open pages update themselves about once a second while you watch, and `/api/state` gives a script the same
snapshot as JSON. It can also change all of it: cancel, retry, remove and re-run jobs, answer a parked run, pause
the fleet or one queue, and edit the configuration, each with a preview and a confirm ([Actions](#actions)). An
operator can watch a running job's transcript live on its run page, whichever host runs it
([The live transcript](#the-live-transcript)).

The first half of this page is about access, because the console is the most powerful surface after a shell on the
host. [The screens](#the-screens) starts below that.

## Install

The console ships in the admin package, the same one that gives pi the `/dispatch` panel:

```bash
npm i -g @edgehero/pi-dispatch-admin
```

Run every `pi-dispatch-console` command as the account that runs the deployment, on the deployment's host. It finds
the deployment the way the panel does: `--deployment <dir>` if you pass it, else the folder the deployment pointer
names (written by `/dispatch setup`), else the current folder. It reads its settings from that deployment's `.env`;
a value exported in your shell wins, as it does for the panel.

## Create the first token

Nobody can sign in until there is a token, and `serve` refuses to start without at least one operator:

```bash
pi-dispatch-console token add --name rob --role operator
```

It prints the token **once**, on one line, starting with `pdc_`. Put it in your password manager now: the file keeps
only its sha256 hash, so it cannot be shown again. If you lose it, rotate it.

Give each person their own token, named after them. The audit log names the token behind every action, so a shared
token turns "who changed this" into "someone did". A second role, `viewer`, can sign in and read but every write
answers 403:

```bash
pi-dispatch-console token add --name sam --role viewer
```

The tokens live in `console-tokens.json` in the deployment folder (`PI_CONSOLE_TOKENS_FILE` moves it). It must be a
regular file at mode 0600, owned by the account that runs the console: `serve` refuses a symlink, a file anyone else
can read, or one another account owns, and says which. `token add` creates it that way. Change it with the token
commands ([Managing tokens](#managing-tokens)), which write a new file beside it and rename that over the old one. If
you edit it some other way, do the same: write the new file in the same folder at mode 0600, then rename it over
`console-tokens.json`. An editor that saves in place, or a script that rewrites the file without a rename, lets the
running console read it half written ([Sessions](#sessions) says what that costs).

## Start it

```bash
pi-dispatch-console serve
```

`serve` runs in the foreground and listens on `127.0.0.1:4790`. Open `http://pi-dispatch.localhost:4790/` and sign
in. Every command that prints the console's address names it `pi-dispatch.localhost`; the listen address itself stays
a number (`PI_CONSOLE_LISTEN`, below), and `http://localhost:4790/` and `http://127.0.0.1:4790/` still work.

**Why `pi-dispatch.localhost`.** A name ending in `.localhost` always means this machine (RFC 6761): Chrome and Firefox
answer it themselves, macOS does for every program, and on Linux systemd-resolved and nss-myhostname (the
`myhostname` entry in `/etc/nsswitch.conf`) do. A browser keeps its cookies by the
name in the address bar and ignores the port, so at `localhost` every other web server on this machine that your
browser visits (a dev server, a container's published port) would be sent the console's cookies, the remembered
browser's 400-day one included. `pi-dispatch.localhost` is a name no other server uses, so its cookies go to the
console alone. On a Linux host without systemd-resolved or nss-myhostname, a browser other than Chrome or Firefox
may not find the name: use `http://localhost:4790/` there, and doctor warns when this machine does not resolve the
name to itself. Safari has not been checked for treating the name as a secure context; where it does not, the Copy
buttons beside commands are hidden, and you select a command to copy it. Everything else works there.

**With gateway enrollment**, the console's address is the `consoleOrigin` in `sandbox-gateways.json`
([sandbox-gateway.md](sandbox-gateway.md)): the console takes a sign-in only from that exact origin, so `serve`, `link`,
`open`, `pi-dispatch console` and `/dispatch console` print that origin instead.
Only one `serve` runs per deployment: a second one refuses, naming the first one's lock, because two of them would
fork the audit log's chain.

As it starts, it prints where it listens, the tunnel for another machine, and how to sign in. It never prints a
token, only the commands that make one or a one-time link and code:

```text
pi-dispatch console on http://pi-dispatch.localhost:4790/
from another machine: ssh -L 4790:127.0.0.1:4790 <this host>, then open http://pi-dispatch.localhost:4790/
sign in: pi-dispatch-console link --name <you> prints a one-time link and a code to type; or paste a token (pi-dispatch-console token add --name <you> --role operator makes one)
```

On a unix socket the `link` command in the last line takes `--port <your tunnel's local port>`: a link through a tunnel needs the port
you forward, which only you know ([From another machine](#from-another-machine)). The sign-in page gives the commands for a link, with each in a box to copy.

To listen somewhere else, set `PI_CONSOLE_LISTEN`:

| Value | What it does |
|---|---|
| `127.0.0.1:4790` | The default. Loopback only, printed as `http://pi-dispatch.localhost:4790/`. |
| `[::1]:4790` | IPv6 loopback, printed as `pi-dispatch.localhost` too. Another loopback address (`127.0.0.2`) is printed as itself, since no `localhost` name reaches it. |
| `unix:/home/pi/.pi-dispatch/console/console.sock` | A unix socket at mode 0600. The folder must exist, belong to you and be closed to everyone else (`chmod 700`). The path must fit the platform's limit: at most 103 bytes on macOS, 107 on Linux. |
| any other IP literal | Refused, unless `PI_CONSOLE_BIND_PUBLIC=1`. Doctor then warns. |

Hostnames are refused: a name can resolve somewhere you did not mean. The console never terminates TLS. That is the
tunnel's job, below.

**Prefer the unix socket on a shared machine.** A loopback port is open to every account on the host, and, on Docker
Desktop, a job container can reach it through `host.docker.internal`. The console refuses a request whose Host is
that name, which stops a browser or a client that keeps the name it dialled, but a program in the job can send any
Host it likes, so against a job the token is what holds. A socket only you can open removes the path entirely; on
Docker Desktop, use it. It also stops another
account from spending the login rate limit and slowing your own sign-in.

## Keep it running as a service

`serve` stops with its terminal. To keep the console running, install it as a service from the deployment folder:

```bash
pi-dispatch service install --console
```

That is a LaunchAgent on macOS, a `systemctl --user` unit on Linux (`--system` prints the sudo commands instead) and
an nssm service on Windows, like the worker's ([`service.md`](service.md)). The unit runs
`pi-dispatch-console serve --deployment <this folder>`, so it reads this folder's `.env` and tokens file.
`service status --console`, `start`, `stop`, `restart` and `uninstall` take the same flag.

`install` refuses in two cases, before it writes anything:

- the console is not installed where it can find it. Install the admin package where the worker is installed:
  `npm install -g @edgehero/pi-dispatch-admin` beside a global worker, or `npm install @edgehero/pi-dispatch-admin` in
  the folder whose `node_modules` holds the worker. A `pi-dispatch-console` on your PATH is used only when it is that
  package's own file (a pnpm or Volta shim is not), and on Windows the PATH is not searched;
- the tokens file holds no operator token: `serve` would refuse to start, so the service would never run. Add one
  with `pi-dispatch-console token add --name <you> --role operator` first.

When `serve` refuses (exit 2: no operator token, another console holding the lock, an unusable address), the service
stays stopped instead of restarting. Fix the cause, then `pi-dispatch service start --console`.

After a crash the lock (`console-audit/.console.lock` in your logs folder) still names the dead console's pid, and the
next start takes it over. If another process has taken that pid since, every start refuses and names it: when that
pid is not a console, remove the lock file and start the service again.

The service does not load your `.env` into its environment: `serve --deployment` reads the file itself and takes only
the console's own settings from it, so the worker's secrets never reach the console process.

`pi-dispatch doctor` says whether a console service is installed for the deployment and whether the console answers
on its address (one `GET /healthz` to the loopback address or the socket, never anywhere else). An installed service
that does not answer is a failure; no service and nothing running is a warning. `pi-dispatch up` names the install
command once an operator token exists.

## From another machine

Forward a local port over SSH and open it in your browser. To a console on the default TCP port:

```bash
ssh -L 4790:127.0.0.1:4790 host
```

To a console on a unix socket:

```bash
ssh -L 4790:/home/pi/.pi-dispatch/console/console.sock host
```

Then open `http://pi-dispatch.localhost:4790/` on your own machine (or `http://localhost:4790/`). The local port can
be anything: the console checks the hostname your browser sends (`pi-dispatch.localhost`, `localhost`, `127.0.0.1` or
`[::1]`), not the port, so `ssh -L 8080:...` works too. No other `.localhost` name is accepted, so a page another tool
serves under one of its own is not the console's.
Any other hostname is refused with 421, which is what defeats DNS rebinding. Three files answer on any name: the
console's script, its stylesheet and its empty favicon, which hold nothing a session or a rebound name could use, and
which the 421 page itself loads to draw. If you reach the console through a name of your own, list it in
`PI_CONSOLE_ALLOWED_HOSTS`. The container gateway names (`host.docker.internal`,
`host.containers.internal`, `gateway.docker.internal`) can never be listed: the console refuses to start if you try.

Whoever can use the forwarded port on your machine can reach the console's sign-in page. They still need a token.

To sign in through the tunnel without pasting the token, make the link for your tunnel's local port:

```bash
pi-dispatch-console link --name rob --port 4790
```

It prints `http://pi-dispatch.localhost:4790/login/code#<code>`, ready to open on your own machine, and a sign-in code
to type at `http://pi-dispatch.localhost:4790/login` there instead ([below](#sign-in-without-pasting-the-token)). The console cannot know that
port (a unix socket has none, and a tunnel can forward any free one), so you name it: `--port` takes a number from 1
to 65535, a bad one is refused before any link is made, and it is refused on every command but `link` and `open`. Without
`--port`, `link` on a unix socket prints `<the local port of your ssh -L tunnel>` where the port goes, and `open` uses 4790.

A page opened by a name the console does not answer to (a hostname of your own that is not in
`PI_CONSOLE_ALLOWED_HOSTS`, say) says so and gives the `ssh -L` command for the address and port you came in on
([Error pages](#error-pages)).

### From a phone on the same network

To open the console from a phone or another computer on your home or office network without a tunnel, set
`PI_CONSOLE_LAN=1` in the deployment's `.env` and restart the console. It keeps its loopback address as it is, adds a
second listener on this host's network address, and announces the name `pi-dispatch.local` there. The banner prints
the address to open:

```text
on your local network: http://pi-dispatch.local/ (plain HTTP: every device on the network reaches the sign-in page, and no browser is remembered there)
```

On a Mac the name needs no port: macOS lets the console listen on port 80 of every address, so it does when 80 is
free, and falls back to the console's own port (`http://pi-dispatch.local:4790/`) when it is not. On Linux it is
always the console's own port, since port 80 there needs privileges the console never takes.
`PI_CONSOLE_LAN_PORT=<port>` picks another. The name is announced by `dns-sd` on macOS and by `avahi-publish` (the
`avahi-utils` package) on Linux. Without either, or when another device on the network already uses
`pi-dispatch.local`, the console says so in its log and still answers at the host's address, which the banner names.

What it costs, and why it is off by default:

- **Plain HTTP.** Everything crosses your network unencrypted, including a sign-in. Use it only on a network you trust.
- **Not remembered.** A browser that signs in over the network gets an ordinary session (60 minutes idle, 12 hours at
  most) and is never remembered, whatever it sends: the console decides by the connection it arrived on, which no
  header can change. The page says so in its footer, and draws no Remember box. Remembered sign-in stays for this host
  and for an SSH tunnel ([From another machine](#from-another-machine)).
- **Every device on the network reaches the sign-in page.** On a Mac listening on port 80, that is every address the
  Mac has, so a VPN it is connected to as well; with `PI_CONSOLE_LAN_PORT` set, or on Linux, only the network address
  the banner names. Signing in still takes a code from
  `pi-dispatch-console link` on the host, a console token, or someone at the host pressing **Allow**. The page's
  button reads **Ask the host to let me in** there, and the window on the host names the device's address, not "this
  computer".
- **No copy buttons.** A browser allows copying only on a secure page, and plain HTTP over a network is not one.

Doctor warns every time `PI_CONSOLE_LAN=1` is set. To turn it off, remove the line and restart the console.

## Sign in without pasting the token

On the host, as the deployment's account:

```bash
pi-dispatch-console link --name rob
```

It prints two ways in, each good for one sign-in:

```text
http://pi-dispatch.localhost:4790/login/code#<code>
open it within 60 seconds; it works once
or type this sign-in code at http://pi-dispatch.localhost:4790/login within 5 minutes; it works once too: K7QX-9M2D
```

Open the link within 60 seconds, or type the code on the sign-in page within 5 minutes: on this machine, on another
computer through its tunnel, or on a phone that can reach the console. The link alone goes to standard output, so a
script that reads it reads what it always did; the code and the words around it go to standard error, for you. (Through
a tunnel, add `--port <your tunnel's local port>` and both are printed for it, [above](#from-another-machine).) The two
are separate: using one leaves the other working until its own time runs out, so you can open the link here and type
the code on a phone.

The **code** is 8 characters in two groups of four. Type it as you like: capitals or not, with the dash or without,
and an O for a zero or an I or L for a one all work, since the code uses no letter you could mistake for another
(Crockford's base32: no I, L, O or U). Every wrong attempt counts against the console's sign-in limit (5 a minute,
after a burst of 10, kept by the running console), so in a code's 5 minutes at most 35 guesses can be made per console
process against about a million million codes; a restart starts the count again, and restarting the console is
something only the deployment's own account can do. Like the link, a code is a file in `console-login-codes/`, gone
once used, but named by a slow hash (scrypt, under a random salt kept in the same folder), so a listing of the folder
does not give the code away.

The **link**'s code is not your token: it signs in `rob` once and is then gone, and it sits after the `#`, which your
browser never sends to a server, so it does not land in a request log or a `Referer`. A small script on the page
posts it. The codes are files in `console-login-codes/` beside the tokens file, a folder only the deployment's account
can open, which is why the console refuses the folder the moment it is open to other accounts. Remove it then (what it holds cannot be trusted) and make a new link,
which creates it again.

A link or a code **remembers the browser** it signs in ([Remembered browsers](#remembered-browsers)): someone at the host
made it, so the browser stays signed in without asking.

The link's page says "Signing in with a one-time link" while it works. A link that was used, has expired or is
unknown says so and gives the command for a new one (`./pi-dispatch console` in the deployment folder, and
`/dispatch console --link` in pi), and an old enough link may read as unknown rather than expired. A browser that is already signed in is told so and
offered the way on. A link that lost the part after `#` says it carries no code. Each state offers the
token form instead. If the console does not answer, the page stays, says "Console not reachable, retrying" and posts
the same code again every 2 seconds, for at most 30 tries or 60 seconds, whichever comes first. Then it stops, says the
link has expired (a link lasts 60 seconds), and asks you for a new one once the console is back. Too many sign-in
attempts at once (the console's sign-in limit) do not use the link up: the console turns the post away before it
reads the code, so the page keeps saying it is signing in, tells you to wait a minute, and the same link still works
within its 60 seconds; open it again. A new link pasted into a tab that shows this page loads the page again for it.

The sign-in page has two fields: **Sign-in code** first, for the code `link` prints, and below it **Console token**,
for a token pasted whole. It says why a sign-in was refused, one notice at a time above the fields: a code that did not
work (mistyped, used already or more than 5 minutes old), a token that is not valid for this console, too many
attempts (wait a minute), a tokens file the console cannot use right now (an operator should run `pi-dispatch doctor`
on the host), or an audit log it could not write, which refuses the sign-in. (A used or expired link is said on the
link's own page, above.) A sign-in that reaches nothing keeps the page and is sent again every 2 seconds until the
console answers, for at most 30 tries or 60 seconds: then nothing more is sent, the page no longer holds the code or
the token, and it asks you to type or paste it again once the console is back.
A field is cleared as soon as you press its Sign in. Under them, "No code yet?" gives the command that signs you in (`./pi-dispatch console` in the deployment folder), its longer spelling, and
the pi command for a link (`/dispatch console --link`), then, behind "In another browser, or on another device",
`./node_modules/.bin/pi-dispatch-console link`, which prints a link to paste and a code to type rather than opening the
default browser (which would use the link at once), and the host command for a token behind "Make a token instead", each in a box to copy, and a line says where
the console answers: at `pi-dispatch.localhost` on this host only, on another loopback address only, on its unix socket only, or
nothing about it on a public bind. Signing in needs JavaScript. A page without it says so first, and shows only what
still holds: both forms, their lead-in and the link page's "Signing in" state are drawn hidden, and the page's script
shows them as it loads.

### Sign in on this computer

Where the console can show a window on the host's desktop, the sign-in page leads with **Sign in on this computer**,
and no code or token is needed. Press it and the host shows a window: a browser wants to sign in, as which operator,
from where, and a 4-character code. The page shows the same code while it waits. Check that the two codes match, then
press **Allow**: the page signs in and the browser is remembered, as with a code. **Deny**, or no answer within a
minute, is said on the page, and so is a second press while a window is still open. Every outcome is in the audit log
as `login-approval`.

It works on macOS, and on Linux where the console's environment has a display (`DISPLAY` or `WAYLAND_DISPLAY`) and
`zenity` or `kdialog` is installed. A console started as the user service from `pi-dispatch service install --console`
on a Mac shows the window in your session. A console on a host with no desktop, a Linux server for example, does not
draw the button; use a code from `pi-dispatch-console link` there. Only operator tokens can sign in this way.

The window is what lets the browser in, and that is deliberate. A job runs in a container, and its traffic reaches the
host through helpers that run under your account (Docker Desktop, OrbStack, rootless Podman), so the console cannot
tell an agent's request from your browser's by where it comes from. A container can send a request, but it cannot
click a window on your screen. So only press Allow for a request you just made, with the code your page shows; a window
you did not expect is one to deny.

### From pi: `/dispatch console`

In pi, `/dispatch console` does the same in one step, without a second terminal:

```text
/dispatch console [setup|runs|fleet|insights|config|parked|audit|<run id>] [--link [token name]] [--no-link] [--no-open]
```

- **The address.** It prints the page's URL by the same rules as `/dispatch insights`: the loopback URL, the `ssh -L`
  line for a unix socket, `<this host>` for a bind on every address, and a sentence for port 0 or a value that does
  not parse. A run id opens `/run?id=<id>`; no page opens Home.
- **Running or not.** It asks the console once, `GET /healthz` with a one second limit, at this host's loopback
  address or the socket and nowhere else (the same check doctor makes), and says `running`, `not running` (with why,
  and how to start it or keep it running as a service), or that it cannot tell and why (port 0, a non loopback
  address).
- **Signing in.** With one operator token, the console running, its address the one your deployment folder's `.env`
  names, and a browser on this machine to hand it to, `/dispatch console` makes a one-time sign-in link by itself, so the browser opens signed in; a browser already
  signed in as that person keeps its session, if it has an hour or more of its longest life left (a quarter of it on a
  console set shorter); in that last stretch the link signs in afresh, which ends what the old session was doing. Otherwise (several operator tokens, `--no-open`, an SSH session, a
  tunnel, or a `PI_CONSOLE_LISTEN` that points at another deployment's console) it opens or prints the address as it always did, and one line says why no link was made. `--no-link`
  turns the link off. "Local" is judged from the environment pi started in, so a pi started at your desk inside tmux
  and reattached over SSH still hands the link to the desk's browser; use `--no-link` there.
- **`--link`** makes a one-time sign-in link and a code to type, like `pi-dispatch-console link`, for an operator
  token: the one there is, the one you name (`--link rob`; the page goes before `--link`), or the one you pick when
  there are several. The code's line names the sign-in page to type it on, with the same page to land on
  (`/login?next=/runs`). Without `--link`, the link it makes by default comes alone: your browser here uses it at once,
  so a code beside it would only sit in the notice. Both are
  shown only to you, in pi's notice: never in the conversation, never a tool. Its row is written to the audit log
  (actor role `panel`) before the code is made, so no code exists that the log does not hold. None is made unless the
  console answers as running, and none in pi's RPC mode (where the notice goes to another program) or where the panel
  cannot see the deployment's tokens file (start pi in the deployment folder, or run `/dispatch setup`). The link
  names the page too, after the code: `.../login/code#<code>&next=/runs`, and after signing in you land there. The
  console only ever lands you on one of its own pages; anything else lands on Home.
- **The browser** opens by itself on a local session: not over SSH (`SSH_CONNECTION`, `SSH_CLIENT` or `SSH_TTY`),
  and on Linux only with a display (`DISPLAY` or `WAYLAND_DISPLAY`), for a TCP address (a socket needs your tunnel
  first). `--no-open` keeps it closed. The URL is printed every time. A sign-in link is handed to the browser through
  a small private page in a temporary folder, so the code never sits on the opener's command line, where other
  accounts on the host could read it. It still shows in pi's notice and, until it is used, in the browser's history.
  The page is opened by your desktop's handler for `.html` files, usually the browser. A snap or Flatpak browser on
  Linux has a private `/tmp` and shows the page as not found; the notice says so, so open the printed link instead.

One-time links do not work on a Windows host, and nor do sign-in codes: Windows reports every folder as open to other
accounts, so the console refuses the `console-login-codes/` folder there. Paste the token instead.

It never starts the console: run `pi-dispatch-console serve` for that, or keep it running with `pi-dispatch service
install --console` ([above](#keep-it-running-as-a-service)).

## Sessions

Signing in sets one host-only cookie, `pdc_session` (`HttpOnly`, `SameSite=Strict`, `Path=/`), or for a remembered
browser the device cookie in its place ([Remembered browsers](#remembered-browsers)). A protected HTTPS console
origin in [gateway enrollment](sandbox-gateway.md) adds `Secure`; HTTP-loopback keeps its existing browser
compatibility. Proxy headers alone cannot change this setting. Sign-out expires the same cookie in either case.
The theme button sets a second one,
`pd_theme`, which holds only your theme choice and is no part of a session ([Look and theme](#look-and-theme)). A
session ends:

- after `PI_CONSOLE_IDLE_MINUTES` without a request (default 60);
- `PI_CONSOLE_MAX_HOURS` after sign-in, however busy (default 12);
- when you sign out;
- when its token is revoked or rotated, or its role changes, on the next request;
- for everyone, when you run `pi-dispatch-console sessions end-all`;
- for everyone, when `serve` restarts, because sessions live in the process.

A remembered browser's session is the exception to the first two and the last ([Remembered browsers](#remembered-browsers)).

Signing in again in the same browser ends the session it held before, except that a one-time link or code for the person
this browser is already signed in as keeps that session while it has an hour or more of its longest life left (so
`/dispatch console`, which makes one by default, does not interrupt what the browser is doing; in a session's last
stretch the link signs in afresh). The session it keeps is remembered from then on, as a fresh one would be. Its other open live tabs wait a moment, ask
the console who this browser is now, and reload on the new session only if it is the same person (the same name and
role); otherwise they go to the sign-in page, which says this browser is now signed in as someone else, so a
one-time link someone else sent you, opened in another tab, never puts their console into a tab you were using.

### Remembered browsers

A browser can be remembered, so that it stays signed in across idle periods, its own restarts and the console's,
without a token or a link each time. It stays signed in until you sign out in it, an operator removes it, or its
token is revoked or rotated, changes role or `sessions end-all` runs; each of those ends it at its next request, with
the reason on the sign-in page, also after a restart. Every other rule on this page holds for it.

- **How.** A one-time link or a sign-in code from the host remembers the browser it signs in, at once and without
  asking: whoever ran `./pi-dispatch console`, `pi-dispatch-console link` or `/dispatch console` on the host has
  already vouched for it. With a token, **Remember this trusted device** under the token field does it; the box starts
  ticked, so untick it on a browser that is not yours alone. The box is drawn only where the console would remember the
  browser (below), and a link or a code remembers nothing anywhere else either: there it is an ordinary sign-in, as
  before. A token sign-in with the box unticked is offered it once, on its first page: **Remember this browser** or
  **Not now**. Ignoring it leaves an ordinary sign-in, and once 10 minutes have passed it is not offered again:
  sign out and sign in with the box ticked. (For a script: `remember: true` with the token on `POST /login`, or
  `POST /api/device/remember` within 10 minutes of signing in.)
- **Each name is its own browser.** A browser keeps its cookies by the name in the address bar, so one remembered at
  `http://127.0.0.1:4790/` or `http://localhost:4790/` is not remembered at `http://pi-dispatch.localhost:4790/`, the
  address every command prints now. Sign in once there (`./pi-dispatch console` opens it signed in), and remove the
  old one on Remembered browsers when you like.
- **Thirty-two browsers.** One token may have 32 remembered browsers. A link or a code that signs in a 33rd forgets the
  one used least recently, which is signed out at its next request and told it is no longer remembered, with a row in
  the audit log; a token's box at the limit is not remembered, and the next page says to remove one.
- **Seeing and undoing it.** The menu under your name says **remembered** beside your role, and puts a ring round your avatar,
  which is what a phone shows. **Remembered browsers**
  (`/settings/access`, the Access tab of Settings: **Browsers that stay signed in**) shows this browser, every remembered browser (a viewer sees their own)
  and, for an operator, **Remove** on each and **Sign everyone out**, each with a preview. Sign everyone out ends every
  session, forgets every remembered browser and stops every sign-in link not opened yet, viewer invitations included;
  every token still works, so you sign in again with yours or with `./pi-dispatch console` on the host. A remembered
  browser whose record the console cannot read at that moment is named in its answer instead of forgotten: run
  `pi-dispatch-console sessions end-all` on the host, which ends it for good. An `agent`
  token can do none of this, and is refused the page.
- **Who and where.** Operator and viewer tokens only, never an `agent` token or a viewer invitation's sign-in (an
  `agent` token signs in with the box ticked all the same, for that session only, and its first page says so). Only on
  a loopback console reached as `pi-dispatch.localhost`, `localhost` or `127.0.0.1`, a unix socket reached through its
  `ssh -L` tunnel as one of those names, or a console behind an enrolled HTTPS origin ([gateway enrollment](sandbox-gateway.md)): plain HTTP
  across a network would carry the cookie in the clear, so it is refused there. Not on a Windows host.
- **The cookie.** `pdc_device_` and 10 hex characters named after this deployment's tokens file (cookies ignore ports,
  so two deployments on one machine need two names), `HttpOnly`, `SameSite=Strict`, `Path=/`, 400 days, `Secure`
  under an enrolled HTTPS origin. It replaces `pdc_session`, so a remembered browser holds one credential, and the
  console renews it at most once a day. Like every cookie it is sent to every port on the console's host name, which
  is why the console's address is `pi-dispatch.localhost`, a name no other local server uses: open it by that name,
  and use the name for nothing else.
- **Where it is kept.** The console keeps a hash of it in `console-devices/` beside the tokens file, one file per
  browser, owner-only ([Backup](backup.md)). A browser unused for 400 days is ended at its next use, since no browser
  keeps the cookie that long.
- **Restarts.** The first request after a restart signs the browser in again, with a `login-device` row in the audit
  log. If the console cannot read the browser's record, it signs nobody out: the page says the console could not
  check this browser's remembered sign-in, a program gets a 503, and `pi-dispatch doctor` names what is wrong.
  Signing in with a link or a token works meanwhile, but the browser is then no longer remembered, and the record is
  left for an operator to remove with `device revoke` once doctor passes (the audit log names its id).
- **Signing out** erases the browser's record. If the console cannot write that down (a full disk, say, or a record it
  cannot read), you are still signed out and the sign-in page says the record could not be erased. The console refuses
  the record until it stops when it can (a record it could read before, while it holds fewer than about a thousand such
  refusals; the log says when it cannot), and an operator should fix what doctor names and remove it with
  `pi-dispatch-console device revoke`.
- **Someone else signing in** on a remembered browser ends that browser's record, so a later sign-out cannot leave
  the first person remembered.

**A page acts only as the person it was drawn for.** Every page says who it was drawn for when it opens its live
updates and when it previews or confirms a change, and the console refuses the request when this browser is now
signed in as someone else. An open page then cannot change anything as the other person, even a page that is not
live: its preview or confirm is refused with "this browser is now signed in as someone else, so nothing was
changed; sign in again", with Look again, which goes to the sign-in page saying this browser is now signed in as
someone else (it never reloads the page into the other person's console), and its live updates stop and send it to
the same sign-in page. The terminal chat and scripts do not
say a person and are not checked.

**Sign out** goes to the sign-in page only once the console confirms it. If the console does not answer within 10
seconds, or answers anything else, the page stays and says "Sign-out not confirmed" (once, however often you press
it): this browser may still be signed in, so press Sign out again. An answer that comes later still takes you to
the sign-in page. A sign-out ends every session the browser presents, so a second cookie another program on this
machine planted beside yours cannot turn it into a sign-out that ends nothing. Signing out needs no tokens file, so
it works while the console cannot read one (below).

**The sign-in page says why.** The next page you open after your session ended goes to the sign-in page, which says
in one line what happened:

| `ended` | What ended it | The sign-in page says |
|---|---|---|
| `idle` | no request for `PI_CONSOLE_IDLE_MINUTES` | You were signed out after 60 minutes without a request (your console's own limit; an open live tab does not count) |
| `max` | `PI_CONSOLE_MAX_HOURS` since sign-in | You were signed out after 12 hours (the longest a session lasts) |
| `revoked` | the token was revoked or rotated | Your token was revoked or rotated |
| `role` | the token's role changed | Your role changed, so you were signed out |
| `all` | `sessions end-all`, or Sign everyone out on Remembered browsers | An operator ended every session (your token still works) |
| `elsewhere` | you signed out in another tab | This browser signed out in another tab |
| `restart` | the console restarted, perhaps | This console no longer knows this sign-in; it may have restarted |
| `switched` | nothing ended: another tab signed this browser in as someone else, and this page stopped rather than act for them | This browser is now signed in as someone else |
| `device` | this browser was removed from the remembered devices | This browser is no longer remembered |
| `device-store` | nothing ended: the console could not read its remembered devices | The console could not check this browser's remembered sign-in |
| `device-kept` | you signed out, but the console could not write that down | You are signed out, but this browser's remembered sign-in could not be erased |

The console remembers why each session ended for that session alone, under its own random id, so the line says nothing
about any other token or session. It remembers the last 1024. The `restart` line is a guess, and says so: sessions live
in memory, so after a restart the console cannot tell your old cookie from one it never issued. It says it only while
the console has been running for less than `PI_CONSOLE_MAX_HOURS` (after that, a session from before would have ended
anyway) and has not yet forgotten an ended session; otherwise the sign-in page says nothing. The page takes the reason
only from its own list: a link to `/login?ended=` with anything else shows no notice, and nothing else from the address is
repeated on the page but a `next` the console accepts as one of its own pages. A script gets the same reason as `ended` in a 401's JSON
([The state API](#the-state-api)).

**A tokens file the console cannot read signs nobody out.** If the file stops being readable while the console runs
(a wrong mode or owner after an edit, say), every page or API request from a signed-in browser is answered "The
console's tokens file cannot be used right now" (503, with `pi-dispatch doctor` to run on the host), your browser
keeps its session, and open live pages stay connected and show their data as last seen, under a note that says the
console could not read its tokens file. Signing out still works. Once the file reads again everything carries on,
and a session that ended in the meantime (its idle limit, say) ends then, with its reason. A browser terminal ([Open
in browser](#opening-a-sandbox)) is not revoked either while the tokens file or the gateway enrollment file cannot be
read: the console stops renewing its five-second authority instead. A file unreadable for a moment costs it nothing;
one that stays unreadable ends it within those five seconds as "Authorization could not be checked", not as "Operator
session ended", which says the console revoked it. That takes a sandbox gateway from the same release as this console
or later: an older one can still say "Operator session ended" when one of its renewals crosses the lease's end.
Signing out still ends a browser terminal at once.

## Managing tokens

| Command | What it does |
|---|---|
| `token add --name <n> --role operator\|viewer\|agent` | Creates a token and prints it once. Refuses a name that exists. |
| `token list` | Names, roles and creation dates. Never a token or a hash. |
| `token rotate --name <n>` | A new secret for that name, printed once. Its sessions end. |
| `token revoke --name <n>` | Removes the name. Its sessions end. |
| `sessions end-all` | Ends every session, remembered browsers included; every token stays valid. The console's own **Sign everyone out** ([Remembered browsers](#remembered-browsers)) does the same from the browser, and also stops sign-in links not opened yet. |
| `device list` | Every remembered browser: a 12-character id, name, role, browser, when it was remembered and last used, and why it ended. Never a secret or a whole hash. "Last used" is its last page load, to the day: a tab left open whose live updates carry on does not move it. |
| `device revoke --id <id>` or `--name <n>` | Stops remembering one browser, or every browser of that token name. It signs out at its next request. |

Each of these except `token list` and `device list` appends a row to the audit log, with the actor `shell`.

From this release on, a token with a role a later pi-dispatch added (one a newer console wrote into a file this
console shares) is kept in the file and signs in nowhere here: its token, and a one-time link for it, are refused at
sign-in, and it never counts as an operator. `token list` shows it with
`(not known to this pi-dispatch-console: signs in nowhere here)` after its role, `token revoke` removes it, and
`token rotate` and `link` refuse it (rotate it with the release that added its role, or revoke it). `token add`
refuses its name too. Whatever else a later release wrote in the file (a field of an entry, a key of the file) is
kept by every command that writes it. Doctor warns while such a token is there; upgrading pi-dispatch and the console
lets it sign in. A release before this one refuses the whole file when it holds a role it does not know.

Your pi session's `write` and `edit` tools cannot touch the tokens file or anything in `console-login-codes/`: the
`/dispatch` extension guards both (a code file planted there would be a sign-in), so a prompt injection in the
operator's session cannot mint itself a login that way. Its `bash` tool can, which is the
same residual every guarded file has ([`SECURITY.md`](../SECURITY.md)).

## Writes

A write is two steps. The preview shows the change as a diff; the confirm applies it. The confirm carries only a
ticket the preview handed out, which works once, for your session, for 5 minutes, and only for that change: if the
file changed after the preview (the panel, another browser, a hand edit), or a job is no longer as the preview showed
it, the confirm is refused and nothing is written. Preview again. [Actions](#actions) lists every write.

The bar's last line says what the audit log will call the write, and that its row carries your name: "Audited as
failed-retry, with your name.", or for an action over many jobs "Audited as failed-retry-all, one row a job, with your
name." That word is the one the audit page's filter and each row show. An action that is also logged somewhere else (a
roadmap or a list keeps its own log) says so in its own line instead.

**Buttons, not commands** (issue #1293). The rule: a page does not send you to a file, an environment variable or a
host command for something the console can do. A setting is a control with its preview, Confirm, audit row and Undo, and
an operation is a button. Where a page also shows the command for that operation, it is folded below the button under
**Or on the host**, closed, for a host the console cannot reach. The pages that still point at a file or a command are
listed in `admin/test/fixtures/console-host-pointers.json`, each with the pull request of that issue's round that removes
it, and a test fails when a page says a new one. What stays on the host for good: signing in before a session exists,
the read-only switch, a console that cannot read Valkey, host setup that needs root, the 421 page's tunnel, and raising a spend counter that Valkey lost where the console cannot know
the whole sum: a deployment with an always-on automation that has a day hold
([when a counter resets](costs.md#when-a-counter-resets)).

**The preview bar.** A preview opens in one bar right after the card whose button you pressed, never inside a table.
On [Tasks](#tasks) it opens above the lanes, with a ring round the card whose button you pressed, and above the list where the request that is open asked. On a task's page it opens right under the request. What is open holds still until you confirm or close it. On every page its Confirm and Cancel are in view when it opens, clear of a phone's tab bar, however
much the bar says and however low the window is: a bar that fits shows whole, and a taller one opens at its foot, with the
rest of its lines a scroll up.
On the System page a button in its row of
Machines, In line and Limits opens it under the whole row, never between two of its cards; elsewhere it opens right after
its card. Wherever it opens, the page scrolls just enough to bring the bar into view and puts the keyboard focus on its title, so a screen
reader and the Tab key go on from the bar; an answer that redraws the bar while the focus is in it puts the focus on
its new title, and never takes a focus you moved elsewhere meanwhile. Each time the bar's contents change while it is
open (the answer arrives, a refusal, a line of the page's own), the page scrolls just enough again, so an answer taller
than the "Previewing" bar never leaves its Confirm below the screen's edge. When the page changes around the bar while you
can see it (a card above it redrawn, the "Updates paused while you edit" note, a live note, the sign-out banner), the bar
stays where it is on your screen, also when you scrolled up to read its lines. Closing the bar
(Cancel, Close, or after an answer) puts the focus back on the button you pressed, or, when that card was redrawn
meanwhile, on the same button in the redrawn card (the System page's Machines card is redrawn almost every second, as its beat
ages change), or on the card itself when it has no such button any more, so Tab goes on from where you were; it does so
only when the focus was in the bar or nowhere, and never takes a focus you moved elsewhere either. A name too long for
the bar (a host's queue in its lines, its Undo or its Confirm button) breaks inside it rather than widening the page.
While the console answers it says "Previewing" with its button greyed. Then its title is a question ("Run Refunds fail
twice again?"), with at most four short lines under it: what happens, that it lets jobs do more where it does, the most it
may pay, and last, always, whether there is an Undo. A value that changes stands old and new, side by side. A black line
round the bar means it may pay or lets a job do more, a red one that it stops work or takes something away. A page or the
Assistant that asked for it is named right under the question.

**Every detail**, shut until you open it, has the whole of it: the action's own title and lines (a setting's change
reads "maxTurns: **30** to **40**"), the diff for a file, what a paid action will reserve and whether that
fits now, the name the audit log gives the write, who may do it, and the full sentence on how the change can be undone.
Where a write puts it back it reads **Undo:** and that write (deleting the trigger you add,
setting a setting back to the value it had, resuming the queue you pause, withdrawing the message you send, and for
Resume everything pausing again exactly what was paused before it: the whole fleet, or the one queue that was, of every queue
the resume reaches, which is every queue a fleet pause reaches, the queue of a host that has stopped and left the
registry included, so its preview names and counts that queue's jobs too). A re-run's way back is cancelling the run it
queues before it starts, and only the confirm knows that run's id, so its bar says "Cancel the new run before it starts:
the banner after it is queued offers it." and the banner after it does (below). Where there is none it reads "No undo:"
and what you can do instead: for a deleted line, copy it from this preview, since the console keeps no copy (for a
deleted trigger that names secrets, its secret references come from your own copy of the file, since the preview does
not show them); for a retry, the job keeps the attempts it made, so the console does not take it out of its queue, but
Cancel stops it once it runs; for Resume everything on a fleet where more than one queue but not all of them were paused,
pause those again, each with its own Pause, since no single write pauses only them (the line names them, and never offers
Pause everything, which would stop the hosts you had left running; when none was paused it says "No queue of the fleet was
paused, so there is nothing to pause again.", and when the fleet did not answer the preview or could not be read, it
says which queues were paused is not known; when the preview could not read every queue (the look for the queues did not
finish, or the fleet has more than the 200 a preview reads), it says which ones were paused is not fully known; and past
20 paused queues it asks you to pause them again by hand, naming the first 20); for a setting whose old value the form
cannot send back (an empty one, say), set it back by hand. The button says what the question says, with the most it may pay ("Pause everything", "Try again, up to $2.00"), black
for a change and red for one the console counts as destructive: a pause of the fleet or a queue (which Resume
undoes, but which stops work), a cancel, a removal and a delete. "open for 4:59" counts down the preview's 5 minutes, and
at 0:00 the button stops working: preview again.

The bar's other states:

- **No change**, with Close, when the change would write what is already there ("The file already says this:
  maxTurns is 40.").
- **Refused at the preview**, with Close: the console's reason, and that nothing was changed. Fix the form and try
  again. A preview that could not read what it needed offers Try again instead: titled for Valkey when the read failed,
  or "The fleet did not answer in time" when the fleet did not answer within 10 seconds, which says only that, since a
  slow first read is as likely as a Valkey that stopped answering. A preview that fails for any other reason says
  "The preview failed", with Close, and the console's log has the reason.
- **Refused at the confirm**: Preview again (the confirmation expired, was used, or belongs to another sign-in), Look
  again (the file or the job changed since the preview; it reloads the page), Try again (Valkey could not be
  reached), or Close (the audit log could not be written, so nothing was; or the write failed, and the console's log
  has the reason). Each of these came before anything was written, and says that nothing was changed.
- **Refused for another person**, at the preview or the confirm, with Look again: this browser is now signed in as
  someone else (in another tab), so the page you are on may not act for them ([Sessions](#sessions)). Nothing was
  changed. Look again goes to the sign-in page, which says so.
- **The tokens file cannot be used**, titled "This console cannot take this action", with Close: the console cannot
  read its tokens file right now, so it changed nothing; an operator should run `pi-dispatch doctor` on the host
  ([Sessions](#sessions)). Nothing on the page can fix the file, and reloading would only meet the same answer.
- A preview or a confirm whose session has ended (it was idle too long, say) shows no refusal bar: the slot says
  "This session ended before the change was sent, so nothing was changed. The console is asked where it went.", and
  the page goes to the sign-in page, which says why, as a live page does when its updates stop.
- **Did not finish**, with Look again: the change stopped after doing part of its work. The kill switch can reach some
  queues and not others (a Valkey that did not answer, a queue whose pause was sent and not answered) or fail before
  it says which, a bulk action can fail part-way through its jobs, and the cancel of a held or a queued job can be
  asked for and not finish (below). These changes are the same when Valkey was asked for one and did not answer
  (2026-11-23, #987): dropping an answer draft ("The draft may or may not have been dropped"), a sandbox prepare or
  pin ("The sandbox request may or may not have been made"), and the accounting of a configuration fix or a zero touch
  instruction ("The fix's accounting row may or may not have been staged", with the file itself not changed); and,
  since #1608, the answer to an always-on automation's question, a tick, a day or its release on a To do, the
  withdrawal of a question and the end of an approval request; and, since #1614, Done means (also as one more round with
  your own lines), an answer taken off a task's or a project's list, Keep a day longer and Free it now, the stop of a
  draft, and a decision of a goal given or taken back. Each could land when Valkey answers again, where the
  console said before that nothing was changed, or that it was done. The bar never says nothing was changed here: it
  says some of it may have been done, and Look again reloads the page so you see what did. The audit log has no
  outcome for a change that partly landed, so such a write's line reads `failed` (for the kill switch, its reason says
  what it reached). An Undo of a zero touch instruction whose file was written and whose fix could not then be marked
  undone is one of these too: "The instruction was put back as it was before this fix, but the fix could not be marked
  undone: Zero touch may still show it as applied until its row expires. Do not undo it again." ("May": a mark that
  was sent and not answered lands when Valkey wakes, and the page then reads Reverted.) A second Undo of it is
  refused, since the trigger's instructions already are what it would write. A fix's accounting that Valkey answered
  with an error says its row may have been staged in part.
- **No answer at all**: the bar says the change may or may not have been made. Reload to see; the audit log says
  which. The same confirmation is never sent twice.

**After a write** the page reloads and a banner at its top says what happened ("Paused everything", "Changed
maxTurns from 30 to 40"), who did it and its audit row, linked to that row on the audit page ("3 audit rows, from row
41" for a bulk action, linked to the first), with the Undo line again. Where the change has a way back, the banner's
**Undo** button opens that write's own preview with the old values filled in, so nothing is undone without you
seeing it first; where it has none, the line says what to do by hand (after a delete, that the console kept no copy
of the removed lines). After a re-run the banner says "Undo: Cancel <job id> before it starts.", naming the job the
re-run queued, and its Undo opens that job's [cancel](#cancelling-a-queued-job); if the console could not name the
job, the banner says so and offers no Undo. The banner shows once. A bulk action with a job that did not go through
shows each job's result in the bar instead ("not done" and why, or "did not finish" and why for a job part of whose
change may have been made, such as a held job whose cancel was asked for and not answered), with its audit rows and
Reload; its banner on the next page is amber and says how many were done ("2 of 3 done"), and a bulk action where no
job went through leaves no banner at all.

**A field an action does not take is refused.** Every action takes only the fields its form sends; any other is
refused by name with the fields it does take, and nothing is changed. A field whose name is not a plain word is
called "a field it was sent", and a value you sent is never repeated. The AI tool that adds a trigger refuses a field
its trigger type does not take the same way, before you are asked to confirm ([`triggers.md`](triggers.md)); the
console's own trigger form says "this form does not take ..." in the same words.

**Row numbers.** Configuration and Triggers show rows counted from 1, including their edit, delete and
preview sentences. Buttons carry the existing zero-based machine index invisibly. Runs filters and tool
parameters retain their documented machine identities; the audit page's row number is its chain position.

Writes are refused (403) when:

- the console is read-only (`PI_CONSOLE_READ_ONLY=1`), which turns every write off and leaves reads and sign-in on;
- the session is a viewer's;
- the request did not come from the console's own page (another site, or another app on another `localhost` port);
- the content type is not JSON.

Each such refusal is a line in the audit log, and so is a preview or confirm refused for another person. A refused
request that carried no session, and a sign-out that found no session to end, is written one line each up to 60 a
minute; past that, such lines are counted and the count is written as one line ("3 more rows without a session
(refusals and sign-outs) went unwritten one by one"), so whoever can reach the port cannot grow the log without
bound. A signed-in write whose body is too large (413) or not valid JSON (400) is a line
too, with a fixed reason and nothing of the body; a change the preview refuses as invalid is answered and not
audited, since nothing reached a write.

## The audit log

**One list for every machine (#1382).** The audit page shows two kinds of rows in one list, newest first: what people and
agents did through the console and pi, and what the always-on automations of every machine did (what they sent, what they
read, their starts and stops). **Everything**, **People** and **Always-on** choose between them, and a machine can be picked. Each
line is a sentence: when, who and what. A refusal, a failure and a crash are red. An issue is named by its repository, since the log holds no title.

**Which line is which** opens the same rows as a table, with the outcome of each, its reason, its write and who kept it:

- **The chain**, with the row's number. These are the rows the rest of this section is about.
- **A machine**, by its name. Its worker keeps these rows in a file of its own, `PI_LOGS_DIR/residents/audit/YYYY-MM.jsonl`, and
  copies the newest 5,000 of the last 35 days to Valkey (fewer days where `PI_LOG_RETENTION_DAYS` is shorter). The chain does not
  vouch for them: it vouches for its own rows alone.

**Nothing was changed after the fact** says how many lines are unbroken. Where a line can't be trusted the page says so on top, with
**Show the damaged line**, and marks that line and those after it. **More filters** narrows by person, role, action and outcome, and a line of
**The rest of it** opens a message from start to end.

A machine that said nothing for five minutes, could not be read, or runs a worker from before this is named above the list, so a list
without its rows never reads as "it did nothing". One that was retired is said to have left, with when it last sent
rows. After a rename the page says that the machine sends the rows of its earlier name too. Both keep their rows under the name they had. On its own machine an automation's page still reads the file, which goes
further back. A message between automations opens as one story, from sent to answered, also across machines.

**Export** writes the list as you filtered it to a file, one JSON object a line, at most 20,000 rows. Each says who kept it (`keptBy`), and the
last line says what is not in the file, where something is not: rows past the 20,000, a machine whose rows could not be read or that runs
a worker from before this, and since when a machine that is silent or was retired copied nothing. No row holds the text of a message or an answer.

**The console's own rows.** Every write, every write refused by a guard (as above), every sign-in, failed sign-in, used link and sign-out, every
token change and every `serve` start is a line in `PI_LOGS_DIR/console-audit/YYYY-MM.jsonl`. A line names the token's person and role, a
short digest of the session, the action, which write it was (`kind`, such as `failed-retry` or `trigger-edit`), its
target and its outcome, and for a write the digests of the file before and after. A paid action's line also holds
the reserve it showed (`reserve`, in micro-dollars), and a bulk action writes one line per job, each with the size of
the batch (`count`). It never holds a token, a code, a cookie or what was sent: an answer to a parked run is recorded
by its sha256, never its text.

A sign-in with a one-time code (`login-code`) says which kind it was in `kind`: `link` for a link opened, `short-code`
for a code typed on the sign-in page, on the sign-in row and on a refused one alike. The line `pi-dispatch-console link`
or `/dispatch console --link` writes when it makes a link and a code together has `kind` `link-and-short-code`; one
for a link alone (`pi-dispatch console`, a bare `/dispatch console`) has none, as before.

**Writes from pi are in the same log.** What you change from the `/dispatch` panel, its commands and dialogs, or what
the pi extension's tools change after your confirm, is written to this log too, with the role `panel` and your
account's login name, so one log says what changed whichever surface changed it. The line is written before the
change, and if it cannot be written (a full disk, a logs folder you cannot write) the change is refused with a
sentence saying so. Fix the folder and try again. The one exception is `/dispatch setup`, which builds the deployment
before there is a log to write to.

**Writes from the Assistant are in the same log (#1191).** A change the [Assistant](fleet-chat.md) makes on its own
is written with the actor `fleet-chat` (role `agent`), the conversation that asked in `asked` (`fleet-chat:<conv>`) and
the person whose message asked in `for`. A change it proposed and you confirmed is yours, as any confirm is, with the
conversation in `asked`, and the audit page says "through the Assistant" under your name; an answer you confirmed on
its card (#1292) is one of these ([Assistant](fleet-chat.md#answering-for-you)).

**Every write has its outcome on its ticket (2026-11-25, #1072).** The `ok` line a write starts with is written
before the change, so it says the change was asked for. A change that was refused or failed is followed by a `failed`
line on the same ticket, and since this release a change that landed is followed by a `write-applied` line, whoever
made it (only an agent's had one before). A write with neither line after it is one whose console, panel or tool
stopped during it, from a crash, a kill or a stop past its deadline: the audit page shows its outcome as **outcome
unknown**, with "No outcome follows this write on its ticket: whatever made it stopped before it said, so the change
may or may not have been made. Look at what it changes." It judges a write that way only on a chain it verified, and
only from the first `write-applied` line of the write's own role on: rows written before this release had none for a
person or the panel, so they read as they did. A pi session that still runs an older release writes the panel's lines
without one, so reload pi after upgrading. The check that finds such writes is the chain check the page already runs
and keeps for 30 seconds, so a write that landed in the last 30 seconds can read **outcome unknown** on a page that
does not show its `write-applied` line, until the next check.

Each line carries the sha256 of the line before it, so an edit shows:

```bash
pi-dispatch-console audit verify
```

It names the first file and line where the chain breaks. A row is vouched for only by the next line's link to it (its
`prev`, the row's sha256), so when that line does not carry a link that matches (it is not a row at all, its link is
missing or malformed, or it is another row's), whatever else is wrong with it, it says the row before it is not
vouched for either ("Row 7 before it (2026-10.jsonl line 7) is not vouched for either: the link between the two does
not hold, so the chain cannot tell whether row 7 was changed.") and that the rows through the one before that are
intact. When the line's link matched and it fails another check,
the row before it is intact. The worker's retention sweep removes month files older than
`PI_CONSOLE_AUDIT_RETENTION_DAYS` days (unset, the run history's `PI_LOG_RETENTION_DAYS`; `0` keeps them forever),
never the newest one; when it has removed older months, it says where the chain now starts rather than calling that a
break. The worker reads that setting, not the console, because the worker runs the sweep: set it in the worker's
`.env`, the same on every host that shares `PI_LOGS_DIR`, since each host's sweep prunes the one folder and the
shortest setting wins. Every earlier release leaves `console-audit/` alone: a 4.x worker's sweep reads only the top of
the logs folder, so a host rolled back, or one not yet upgraded that shares `PI_LOGS_DIR`, prunes nothing in it, and
the folder keeps growing until a worker of this release or later sweeps it again
([upgrading.md](upgrading.md#mixed-versions-what-is-safe)). The chain shows an edit;
it does not prevent one, since whoever can write the file can rewrite every line after the one they changed. The rows
`serve` writes are also copied to the Valkey list `console:audit` (the newest 500), best effort; the file is the
record.

**The audit page** (`/settings/audit`, operators only, a tab of Settings) shows the log newest first, 50 rows a page, with Newest and
Older to move through it. Above the rows a banner says how far the chain is verified: "Chain verified through row
1204", or, when an older month was reaped by the retention sweep, from which row (a reaped start and a removed one
look alike, and the banner says so). When a row is damaged it says "Chain verified through row 6. Line 8 of
2026-10.jsonl is damaged.", the check's reason, and what to do: keep the file as it is and compare it with your last
backup; `pi-dispatch-console audit verify` names the same line. The damaged place is always named by its line in its
file, as `audit verify` names it, never by the row number it carries: that number is part of what may have been
changed. Its "Show the damaged line" button opens the page at that line. When line 8 does not carry a link that
matches row 7 (it is not a row, its link is missing or malformed, or it is another row's, whatever else is wrong
with it), the banner also says that row 7 cannot be trusted either: an edit to row 7 leaves its own line well formed
and shows only in row 8's link, so nothing says whether row 7 was changed, and the verified range ends at row 6.
Only a line whose link matched and that is damaged in another way (a seq out of order, an action or outcome that is
not a word of the console's shape, lowercase letters, digits and dashes, or a field the console never writes) leaves
the row before it verified. The newest row has no line after it, so nothing vouches for
it, and the next row the console writes links to it as it then is on disk: an edit made to the newest row before
another row is written is never seen ([`SECURITY.md`](../SECURITY.md)).

Each row shows who (name and role), the action and which write, the target, the outcome as a badge with a mark and a
word, and the reason, with a bulk action's line saying it is one of how many in a bulk write and a resume's how many
jobs were waiting to start. A row's outcome is shown only where the chain vouches for it. The damaged row is tinted,
with the check's sentence beside it; every row after it reads **not verified** (it may say anything about itself; the
outcome it was written with is in a note), and so does the row before it when the damaged line carries no link that
matches it, with a note saying the link to the row after it does not hold; a row written after the last check reads **unchecked** until
the next one;
and a line that is not a row at all is shown as damaged in its place, never skipped. The check re-reads the whole log,
so the page reuses it for 30 seconds, and **About this log** says when it last ran, the verified range, the damaged
line and what is not verified.

**Rows with a word this console does not know.** A console of a later release may write an action or an outcome
this one does not know. A row whose word has the console's shape is part of the chain like any other: `audit verify`
calls the chain intact and adds how many rows name an action or outcome it does not know ("..., and 3 of them name an
action or outcome this pi-dispatch-console does not know (a newer release writes such rows)"), doctor's line stays a
pass and counts them ("3 not known to this pi-dispatch: a newer console writes such rows"), and the page keeps the
row's state and shows an outcome it does not know as its word on the attention badge. Only a verified row gets a note
under its reason ("Not known to this console: the action ... (a newer release writes such rows)."), and About counts
such rows under **Not known to this console** only when the chain is intact: a row the chain does not vouch for may
say anything about itself, so its words are never labelled, and a broken chain counts none. The check knows only that
the word has the console's shape and that the row links, not who wrote it: whoever can write the log can add such a
row, as they always could one with a word this console knows ([`SECURITY.md`](../SECURITY.md)). An action or outcome
that is not a word of that shape is still damage. A console from before this release calls such a row damaged; upgrade
it.

The filters are a search over who did it, the words of its line, targets, reasons and a watch's driver name (at most 64 characters) and four lists: who,
the role, the action and the outcome; the search matches in any case. The role list holds the roles a row is written
with, `agent`, `operator`, `viewer`, `panel`, `shell` and `none`: a token's role is one of the first three (the
extension's tools write `agent` too), `panel` is the `/dispatch` panel's, `shell` is `pi-dispatch-console`'s on the
host, and `none`, shown as "Role: none (no session)", is the role of a row written without a session, which shows
`none` under the name `anonymous`: a failed sign-in, a refused link or request, a rate-limit row, or a sign-out with
no session to end. So `?role=none` is where the failed sign-ins are found. A filtered view is a plain link. It
searches 500 rows at a time and stops after 2,000, saying once how many rows matched among how many it searched ("20
rows match among the 2,000 rows searched", "from here" on an Older page); its Older link searches on from there, so a
search never claims "no match" for rows it did not read. A damaged line or row is shown under every filter, in its
place, and is not counted as a match: the chain does not vouch for what it says, and a filtered view that hid it would
look clean. A filter value outside its list or its characters is refused by the parameter's name, never repeated back.
The action and outcome lists are this console's own, so a row with an action or outcome they do not hold is found
unfiltered, and under who, role and the search.

Watch opening and ending rows name the watcher as actor and the browser driver separately. The **Who** filter
matches either person on these rows. Ordinary audit rows retain their existing fields and meaning. Terminal input,
output, tokens, proofs and cookies never enter an audit row.

`/settings/audit?seq=<n>` opens the page that holds row n, at the row (`/settings/audit?seq=41#seq-41`), however many rows were written
since: the banner after a write links its row this way. The page finds the row by its number, from where the last check
counted each month file to start, and reads it there in one go. A page whose rows run past what the last check counted
(rows written since, or after a damaged one) starts at the last row the check counted, and the newer rows are on the
pages above it. Where the check did not count the row itself (a row newer than the check, a row past a damaged one, or
no check at all) or the files have changed since, the page searches for it from the newest row instead, up to 2,000
rows, and says how it found the row, or why it did not ("The page that holds row 125, found by reading from the newest
row: the last chain check counted rows up to row 120."). A row older than the log's first says it was reaped by
retention or removed, and a row past the newest says it does not exist yet. A page whose row was not found shows no
rows, only that sentence, so the rows the search happened to pass on its way are never mistaken for that row's page;
its Older link goes on from where the search stopped. The row a link opened is marked, and on a narrow screen, where
each row is a stacked block, the whole block is marked, with a time or a target that wraps keeping its label at its
first line. `seq` takes no filter: `?seq=` with `who`, `action`, `outcome` or `q` is refused, since the page it opens
is the row's own, unfiltered.

## What doctor checks

`pi-dispatch doctor` checks the console only once you have set it up (a tokens file exists, or any `PI_CONSOLE_*`
setting the console reads is set: `PI_CONSOLE_AUDIT_RETENTION_DAYS` is the worker's, and doctor checks it with the
worker's settings). It then checks:

- the tokens file is a regular file, mode 0600, yours, and holds at least one operator;
- the tokens file is not inside any path a job container can see (a local trigger's `run.folder` or
  `run.skillsDir`, a `PI_DISPATCH_RUN_ROOTS` root, `PI_GLOBAL_PI_DIR`);
- no token carries a role this release does not know (a warning: it signs in nowhere until you upgrade);
- `PI_CONSOLE_LISTEN` is a value `serve` would accept;
- `PI_CONSOLE_BIND_PUBLIC=1` (a warning, every time);
- `PI_CONSOLE_LAN=1` (a warning, every time: the console also answers on the local network, in plain HTTP);
- the audit chain verifies (a warning when it does not; rows with an action or outcome of the console's shape that
  this release does not know are counted on an intact chain, not warned about).
- whether a console service is installed for this folder (`pi-dispatch service install --console`) and whether the
  console answers on its address: a failure when the service is installed and nothing answers, a warning when there
  is no service and nothing runs.
- while it answers at `pi-dispatch.localhost`, whether this machine resolves that name to its own loopback (one
  lookup through the system's resolver, a second at most): a warning when it does not, with `http://localhost:<port>/`
  as the address to use meanwhile.

## The screens

A viewer sees the read pages, but not the audit log, the trigger-add editor, New task, the sandboxes page or the answer rules, never the reason text of a failed job (below), the queue's address or a held job's check name, and never a full local
folder path on Spend's pages (an operator can ask for those with `?paths=full`). The buttons and
forms that change something ([Actions](#actions)) are shown to operators only, and not at all on a read only
console.

Every page is drawn in the same shell (the WorkShell design card, issue #1356). On the left a sidebar holds
pi-dispatch, for an operator **New task** ([below](#new-task)), then the work: **Home** (what needs me), **Tasks** (every task pi works on, by where it stands, and the
questions that wait for a person), **Projects** (what each project works toward) and **Automations** (what starts work on
its own); then **System**: **Runs**, **Fleet** (where work runs), **Spend** and **Settings**. At its foot are **Ask
pi**, for an operator where an Assistant is declared, and who is signed in. Every page is in exactly one section, and a
section's other pages are views under the page's head (Tasks' Board and Needs you; Spend's four views
and Models; Settings' Secrets, Connections,
Access, the audit log and Updates; Automations' All, Map, Check an event, Watch, Dispatchers, Always on and Starters;
Projects' All projects, Timeline and Lists). There is
no More menu: Models is a view of Spend, and the audit log a view of Settings for operators.

**Tasks shows how many things need a person.** It is the one number, the same on Home, beside Tasks, under the board's Needs
you lane and at the head of [Needs you](#needs-you), for every role and on every page: every item of that list, and what waits
past the ones the console reads. A request that is being answered is not in it. Where a part could not be read it is a floor:
"4+" beside Tasks, "at least 4" elsewhere, and so it is while a machine runs an older release ([Fleet](#fleet-host-and-venue-detail) says
which). Without the questions there is no number at all, and never a 0. The pages that update themselves keep it current.

**The projects under Projects** are every project of your projects file, in the file's order, each with its open tasks: its
tasks in every lane but Done, the number its own page counts. Each opens the project. A project with nothing open says 0;
"5+" means that some lanes could not be read, so there may be more, and "?" that none could. Where the projects file itself
could not be read, or does not load, one line says "Projects not known" and leads to Projects, which says why; no page breaks on it.
A name too long for its row ends in an ellipsis, whole on hover.

**The dot beside System** says how many problems the machines have ("3 problems"), the number Home's line says, and
opens System. It is there on every page while there is one, and gone when there is none. Where something could not be read
it is "3+ problems", or "Not known" where none was found. While a page is not live it hides the dot and the
projects' numbers, as it does the number beside Tasks: a number last seen is not the number now.

Above each page's head is a top line: where you are (the section, and the page when it is one of the section's
others, or a run, a host or a resident named), a [search](#the-search) for tasks, projects and
runs, the live pill on the pages that update themselves ([Live updates](#live-updates)), a
"Read-only console" chip when `PI_CONSOLE_READ_ONLY=1` is set, and Ask pi. Under it is the page's head: its title, a
line saying what needs you where the page has one, and on a page drawn once when it was drawn, with Reload. A
read-only console also says so in a banner under every head ("This console is read-only"): every change is refused.
The event checker remains available because it only reads.

Who is signed in opens a menu: your name and role, **remembered** beside it and a ring round the avatar on a
remembered browser, when this session signed in ("Signed in 2h ago", the time itself on hover), the theme button
([Look and theme](#look-and-theme)) and Sign out, which ends this browser's session (and, on a remembered browser,
stops remembering it). Escape or a click elsewhere closes it. The first thing the keyboard reaches is a "Skip to
content" link, which jumps past the sidebar and the top line.

The shell's layout depends only on the window's width, never on what it shows, so nothing moves when the live pill's
state changes, when the theme button appears or when the Tasks count changes.

- Above 1180 pixels the sidebar is 248 pixels wide, and from 761 to 1180 pixels 220. The top line is one row; where
  it is short of room the last of where you are is cut with an ellipsis (the page's title under it holds it whole), and
  a signed-in name or role too long for the sidebar is cut the same way, the tooltip over it holding both ("ops,
  Operator").
- On a phone (760 pixels or less) the sidebar is a row at the top with pi-dispatch, **New task** and your avatar, which opens the
  same menu. A tab bar at the bottom of the screen holds Home, Goals, Tasks, Ask pi where there is one, and **Menu**, which opens the other
  sections: Projects, Automations, System, Runs, Fleet, Spend and Settings. The projects, the dot and the search in the top line are not
  drawn there: Projects and System hold the first two, and Tasks has a search of its own. The top line keeps only the live pill.
- Beside the sidebar a page has less room than the window: at 800 pixels about 520. Each page's layout follows the room
  it has, not the window: up to 988 pixels a page is laid out as it is on a phone (its cards and columns one to a row,
  its tables as stacked rows), and each wider layout begins where the page has as much room as that layout was
  measured with.

On a phone the live pill is one small mark whose shape says the state, its word kept for screen readers ([Live
updates](#live-updates)).

Each page lives at the address of the section it belongs to: what starts work on its own under `/automation`, a
project's settings under `/projects/<id>`, what it costs under `/spend` and how the console is set up under
`/settings`. A trigger's address ends in its row number (`/automation/triggers/3` is row 3), and a resident's or a
starter's in its name. The addresses a page had before (`/config`, `/insights`, `/models`, `/audit`, `/triggers`,
`/watch`, `/dispatchers`, `/starters`, `/fleet/residents`, `/spend/flows`, `/artifact` and the pages under them) answer with a
permanent redirect to the page's address now, its query kept, so a bookmark or a link in an issue comment still
opens the page it pointed at.

| Page | What it shows |
|---|---|
| `/` | Home ([Home](#home)): a greeting and a line that says what needs you; where the work is, the six lanes of the work in flight with one line of health under them; what ran and what is next, the run timeline as one row per project over the last 3 hours (`?window=1h` or `24h` for another); what needs you, the most urgent first; what pi is working on; what pi did today with the automations that run all the time; the pins; the last 7 days' spend; and what comes next. A deployment that has never run a job sees what stands before its first job first, Home's panels under it ([First run](#first-run)). With the timeline's query (`?rows=`, `?zoom=`, `?project=`, `?anchor=`) it answers 308 to `/timeline`, the query kept. |
| `/tasks` | Tasks ([Tasks](#tasks)), live: every task pi works on, by where it stands, in six lanes (In line, Working, Needs you, In review, Ready to merge, Done) or as a list, with one task open beside it. `?view=list` is the list, `?project=<id>` and `?who=pi` or `?who=people` leave tasks out, `?q=<words>` [searches them](#the-search), `?all=<lane>` draws a lane past its first ten, and `?open=<item>` (`github:acme/web#131`) opens a task, `?do=` with it a [To do's](#a-to-do-on-its-task) form with one choice picked. Operators read the titles and act; a viewer reads references, facts and numbers. |
| `/tasks/<item>` | One task's own page ([A task's page](#a-tasks-page)), live: `github:acme/web#131`, encoded as one part of the address. What it needs, whole, with every way to answer; its story, facts, work and steps; how a request is written and how an answer travels. `?draft=open` fills the answer with the [answer rule's](answer-rules.md) draft, `?draft=own` leaves it aside. `?do=` opens a [To do's](#a-to-do-on-its-task) form with a choice picked (`ordered`, `done`, `cannot`), or asks for a day (`remind`, `day`); with more than one To do on the task, `&question=<id>` says which. A viewer reads its references, counts, steps and times. |
| `/tasks/new` | New task ([New task](#new-task)), live, operators only: a task in your words, its goal, its automation and its options, with a preview and a Confirm; then what became of it. `?project=`, `?repository=` and `?automation=` choose what the form starts with, `?folder=` a folder by its place in the project, `?options=` names the automation your options were set for, `?ask=<id>` follows one, `?draft=<id>` a draft by pi, of a task or of a goal's tasks, and `?goal=1` is the tab of [a goal, as several tasks](#a-goal-as-several-tasks). |
| `/timeline` | Home > Timeline ([The run timeline](#the-run-timeline)), live: what ran, what runs and what is next, a bar for each run with its task's title on it, by project or machine; the bar you picked; why the next ones wait; and behind one line the browser of every run that is kept. `?rows=`, `?zoom=` (`1h`, `3h`, `24h`, `7d`), `?project=`, `?anchor=`, `?every=1` and `?run=` choose what it draws. |
| `/system` | System ([System](#system)), live: how the factory runs, for when something is wrong. The state in a sentence, every problem with its fix, the machines, what is in line and why, what is scheduled next, every limit, and the kill switch. The sidebar's System heading opens it, and on a phone the System tab. |
| `/setup` | Set up pi-dispatch: which subscription may pi use. Once it is set up, and behind Do it by hand, the list of every step with its button; the services, a first automation, the GitHub App, a viewer's link and the terminal's commands are each behind one line ([First run](#first-run)). |
| `/setup/talk` | The talk that sets pi-dispatch up: your name, what pi may do, where the work lives, one look before anything is made, and a first task ([First run](#first-run)). |
| `/runs` | Every run this host and the fleet's run mirror know of, newest first. The last 24 hours stand first as one bar, each part a link to those runs, with what they paid. Then a line a run: [its mark](#marks-and-the-help-button), its project and task, how it ended and why ([Outcomes and reasons](#outcomes-and-reasons)), how long it took, what it cost and when; the runs at work stand on top. All, Ask you, Failed, Refused and the projects narrow it. **More filters** opens the search and every other filter ([Finding runs](#finding-runs)), and the last line opens **Every attempt**, a table grouped by the day the runs ended (UTC), with paging. A completed run that lacked its flow or an extension says so ([What a run loaded](#what-a-run-loaded)). The rest of it leads to what the runs of the last 7 days delivered ([Outcomes](#outcomes)) and what runs keep asking, for operators ([Zero touch](#zero-touch)). On a phone each run is a block of its own. |
| `/runs/outcomes` | What became of the work of the last 7, 30 or 90 days: its pull requests as one drawing, whether it held, what to change, three numbers by week, and where it goes well, split six ways, with the runs behind each number ([Outcomes](#outcomes)). `?days=30`, `?by=forge`, `?show=reverted` and `?part=2` choose what is drawn, `?week=` a week by its Monday (or `now`) and `?of=` whose; `?project=`, `?repository=`, `?trigger=`, `?flow=`, `?model=` and `?forge=` narrow it. |
| `/runs/sandboxes` | Operators only: kept workspaces, registered shells and the sandboxes that wait for an answer across hosts, terminal handoff and copy commands, confirmed preparation/pin/End requests. See [Opening a sandbox](#opening-a-sandbox). |
| `/runs/zero-touch` | How often workload runs needed a person over 7, 30 or 90 days, against the 5% goal: the question they keep asking, the rate by week, whether the last fixes helped, each project and why ([Zero touch](#zero-touch)). |
| `/run?id=<job id>` | One run, at one address from start to end: [while it goes on](#the-page-of-a-run-that-still-goes-on), waits for a person or was refused before it started, and [once it ended](#the-page-of-an-ended-run). It updates by itself on one connection, transcript included. Its short link stands with its id in About this attempt ([A run's short link](#a-runs-short-link)). Operators get Cancel, the answer, re-run and terminal actions through previews; viewers see states, steps, times and the files a run kept, with a line saying what is hidden. |
| `/runs/kept?id=<job id>&name=<file>` | One kept file inside the console ([A kept file inside the console](#a-kept-file-inside-the-console)): a run's (`?id=`) or a resident's page (`?resident=<name>`), with `&host=<host>` for the file of that host and no other; without it, this console's host is looked at first. Text and HTML pages are drawn in a sealed frame, over a line that says what the frame allows; an image is drawn whole; anything else is a Download. A person's page: an agent token is refused it. |
| `/runs/kept-pages` | Every page and file a run or an always-on automation kept, newest first, each with a small picture of itself, whichever host keeps it ([Every kept page and file](#every-kept-page-and-file)). A person's page: an agent token is refused it. `?before=<ms>&name=<file>` with `&id=<job id>` or `&resident=<name>` is the page behind that file, as Older writes it. |
| `/parked` | Tasks' Needs you: everything that waits for a person, what holds up the most [goals](goals.md) first, then the most urgent, in one list: questions, approvals, an always-on automation's questions, roadmaps, failed jobs, machines, subscriptions and the board's own Needs you tasks, 20 to a page (`?part=2` is the next). A row's reference opens its task, where every way to answer is ([Needs you](#needs-you)). |
| `/projects/<id>/main` | The default branch of a project, tested after a merge ([main of a project](#main-of-a-project)), live: whether it works, what was merged, what pi tries, and the question once pi has tried enough. `?of=<id>` names the automation, where a project tests more than one repository. |
| `/parked/fault?id=<id>` | One fault behind several stopped runs, live: what the last run got, what changed just before, what waits, and one answer ([One fault, one request](#one-fault-one-request)). Without an id, the fault that is open longest. |
| `/parked/rules` | Answer rules, operators only: how much an [answer rule](answer-rules.md) may do (only sort, or draft for you to send), what became of its questions in 30 days, the kinds it may draft with a switch each, and your standing answers. The rest is a line each: what was sent from a draft today, how sure it has to be and what it may cost, its models, the rule as `triggers.json` has it, and another rule for other projects. A change that lets it do less applies at the press with an Undo; any other opens a preview. |
| `/spend?range=30d` | Spend's four linked views: Spend, Budget split (`/spend/budget-split`), Capacity (`/spend/capacity`) and Breakdown (`/spend/breakdown`); its Flows map is Automations > Map (`/automation/map`), where `/spend/flows` answers. All are viewer-readable, drawn once per load, with the range (24 hours, 7, 30 or 90 days, or the month to date), the project and the path choices kept where a view has them. Its buttons are an operator's: the budget split, [the portfolio manager](portfolio-manager.md), plans, a dollar counter Valkey lost, and the [metrics file](metrics.md). Plan reasons are operator-only. See [Spend views](insights.md). |
| `/fleet` | Fleet's Machines ([Machines](#machines)): a card for each machine with what it may run, its slots, memory and labels, its release and doctor's counts, how many jobs wait for it, and the one thing that keeps it from work with its action; four filters (label, venue, state, version); and what is in line with what would start each. Above them, whether anything is paused, with Pause everything and Resume everything in the page's head. |
| `/fleet/jobs` | Fleet's Jobs ([Jobs](#jobs)): the running jobs with leftover slots and those that wait paused for an answer, every queue with its counts and its own Pause, the held and delayed jobs, the failed ones, what a pause of everything does, and the schedules. It says the fleet is paused only when every queue was read and is paused: a queue Valkey answered with an error is counted as not read and named with what Valkey answered ("Part paused: 2 of 3 queues are paused, 1 not read", "No queue that was read is paused: 1 of 3 not read"), never taken as paused or as running. Over a host registry that was not read whole the heading claims nothing of the whole fleet either, since a host's own queue may exist that nobody read: "No queue that was read is paused: the machines were not read whole", or "Every queue that was read is paused: ...". Pause everything is offered unless the whole fleet is known paused, Resume everything once any of it is, and both whenever some queue's state is not known: a queue answered with an error, no queue read, or a host registry not read whole. With nothing read at all the page still offers an operator both. Two Valkeys, this console's and the deployment's, are named on page load. |
| `/automation/residents` | Always on ([residents](residents.md#adding-one-in-the-console)): every always-on automation but the [Assistant](fleet-chat.md) (issue #1292: its state is in the chat's header and under Settings). **Needs a look** leads where one needs a person, with the one button that helps: Answer, Resume or Open. **All of them** has a line each: a switch, its name with what it does now, its machine, and today's money of its day; over it today's sum, and All, Running and Not running. The switch pauses at once; on again opens Resume's preview. **What they hold** says per machine what they keep beside the jobs, and counts the Assistant. The rest of it has the starters with one, and which work together. A state its worker has not confirmed is last said, and a read Valkey did not answer is not known; neither counts as running or stopped. Viewers see no purpose, reason or switch. The facts update live. |
| `/automation/residents/new` | New always-on automation, operators only. **Take one that is ready** leads: each belongs to a [starter](starters.md) and opens its page. **Or make your own**: what it should do all day, its name (never `new`, this page's own), its day's money, its model with its provider first, its command, and whether it keeps a page. **Filled in for you** says the machine, the image (this release's, by its digest), the folder (a new one beside the deployment), what it may reach (the hosts of its models) and its size (1 GiB and 0.5 cores); **Change what is filled in** opens those (`?fill=1`). See what it starts opens the preview: what it reaches and reads, and that its folder is made at the Confirm. |
| `/automation/residents/<name>` | An always-on automation's Overview (issue #1712, the WorkResidentCalm card; [residents](residents.md#in-the-console)), under its views Overview, Messages, Edit (an operator's) and History. Under its name: what it is for (an operator's), and while it runs on which machine and for how long. **How it stands** is on top only where something is wrong or holds it, with the button that helps (a crash loop, a pause and whose, the Assistant's for whom, a refusal and what to fix, a spent day, a grant that does not hold). **Needs you** while one of its questions waits: the very item Home and Tasks draw ([residents](residents.md#its-questions)), a [To do](residents.md#a-to-do) among them, ticked, held until a day and reported here, its report free and in its inbox; each word whole within the panel's share and past it cut with a link to `?question=<id>`, which draws that one whole. **What it does today** (an operator's): what it hears and what it sets in motion as a drawing, each with its count of today; a count that could not be read is a question mark with its reason. **Its page** ([residents](residents.md#its-living-page)): its sentence, its numbers and its newest rows, and All of it for the whole in each state; an item is linked only for a repository it reads and a run only where it exists, a viewer reads its tone and time, an agent token its counts. **Messages** with the box where people may message it. **What it gets**, a line each, each opening all of it. **Its week**: a line for each of the last seven days, when it ran, ran without its models or stood still, what it asked, a crash, and what the day cost, with what happened beside it. **The rest of it**: the pages it keeps ([residents](residents.md#its-pages)), what was answered today, by whom and whether it is in its inbox, and what page.json may hold with how its page works. Pause in its head needs no Confirm; Resume and Restart do; Message it leads to the box on Messages. A name that is no resident's name is refused; one the triggers file does not hold is the 404 below. A `?message=` drawn before the move answers 308 to Messages. |
| `/automation/residents/<name>/messages` | Its Messages (the WorkResidentMessagesCalm card; [residents](residents.md#messages-in-the-console)): **With people**, a talk of the newest with each answer under it, Withdraw, and the box where people may message it and its worker delivers them, or why there is none; **With other automations**, what did not arrive first with the button that helps; **Not delivered**, each with why; **What it read**, this hour's count against its 30 and the newest items. All opens the thread, newest first (`?message=<id>` draws one whole), and The texts opens **What its worker read for it** ([residents](residents.md#an-items-text): for an operator each item read or refused from its machine's audit, with the text of each as it got it folded, marked as from outside, on its own machine alone and never for the Assistant). **Who is told** stands behind a line. A viewer reads its states and times, never a word; an agent token the panel with its counts and states, never a word, a name or a box. |
| `/automation/residents/<name>/history` | Its History (the WorkResidentHistoryCalm card), where a segment is called a start: **Its week** in three numbers and the drawing of its Overview; **Each start**, from when until when, why it ended (an operator's), what it cost and how long it ran, a line opening its log, As a table opening all of them with the settle rule in its `?`; **Its log**, an operator's: the end of the current segment's log, newest first, as it comes (Follow) or held still (`?log=hold`), never read for the Assistant, one on another machine read there after a preview, and each segment's log with its size and Open (`?segment=<n>`, its last lines from at most its last 256 KiB). A line each opens every line about it (its audit rows, in any console, elsewhere from the copy in Valkey), the runs it hears of (its lifecycle feed copy), its entry as the file holds it (a path by its last folder, a secret by a marker), each naming the machine that holds it, and **Delete** ([residents](residents.md#deleting-one)): one that stands alone previews in red with its Undo; one other entries name in their exchange or messages says which and how, and offers the one change that also takes it out of each of them, one preview and one Confirm, its Undo putting every entry back as it was. |
| `/automation/residents/<name>/edit` | Its settings (issue #1712, the WorkResidentEditCalm card; [residents](residents.md#changing-one-in-the-console)), operators only: every field of its entry a line with its value, bold where the file sets it, in five groups (what it does, models and money, where it runs, what it may reach, what it hears), those only a person sets said to be so. A line opens its fields where it stands. One bar at the foot says each change by its line's name with what it was and what it is, and that it restarts, with Preview the change and Discard; the preview opens under it, each change in words and each widening on its own line, its lines in the file folded and its Undo; a refusal under the field it names; a model its host's sign-in does not offer said, Confirm still working. A secret's reference is never drawn: its names are, written again to change it. The Assistant's own entry, and a page read for the Assistant, hold no form. |
| `/fleet/host?name=build3` | One machine ([A machine](#machine-and-venue)): what needs a look, each with its button; a tile for each slot with the job in it; what waits there; its last seven days; its room; its disk; and the rest of it behind lines. Live, but for the disk, the seven days and the pinned sandboxes, which are read when the page opens. |
| `/fleet/host/disk?name=build3` | A machine's disk ([below](#a-machines-disk)): how much can go and **Free space now**, what fills it by kind and what stays with why, and what the machine cleans by itself, with its marks to change. Live, but its numbers are the worker's own, measured now and then. |
| `/fleet/host/settings?name=build3` | A machine's Settings ([A machine's Settings](#a-machines-settings)): what runs on it, what it is, how much it takes, what it keeps, what it holds and what was asked of it, a line each, with the form behind the line. Operator only, not live. |
| `/fleet/host/retire?name=build3` | Rename or retire a machine ([below](#retire-or-rename-a-machine)): what to settle first, each with its way, then its retirement and its new name. Operator only, live. |
| `/fleet/add` | Add a machine ([below](#add-a-machine)): one line to paste on it, and what it may use once it came. `?for=` asks that of one machine on a later day. `?by=hand` has the four steps by hand, and `?name=` is the new machine's name in them. Operator only, live. |
| `/fleet/upgrade` | Upgrade the fleet ([below](#upgrade-the-fleet)): how it stands and the one thing to press, each machine in its order with how long it took, the way back, and what stays yours. Operator only, live. |
| `/fleet/network` | Fleet's Network ([Network](#network)): what the egress proxies refused in the last 7 days, by host, automation, project and machine; what is worth allowing; every list of hosts, with one open to change (`?list=everyone`, `?list=project-web`, `?list=automation-3`); what a job reaches; and which machines record. `?by=project` and `?by=automation` group it. A viewer reads the numbers and no host. |
| `/fleet/locks` | The named locks ([Locks](#locks)): each lock the triggers file names with the triggers naming it, its state and holder, who waits oldest first and when each gives up, how a lock is set, and every state a lock can be in. Read once, no change made here. |
| `/fleet/venues` | Fleet's Venues: where a job's container may run, the machines that allow each and use it by default, the four compared in all fourteen promises and what each can do, and one venue in full (`?name=podman`; `/fleet/venue?name=podman` opens it too): who makes each promise true, what each machine asks of a venue and whether it meets that, and OpenShell on each machine. Read once, never by asking a machine now. |
| `/automation` | Automations ([below](#the-automations-list)): what needs a look, everything that makes pi start on its own in one list with what each draws from and its last 7 runs, the pools they draw from, the next 7 days with the quiet hours, a sentence for the Assistant, and the ways on. `/automation/triggers`, the Triggers list it replaced, opens it. |
| `/automation/check` | [Check an event](#check-an-event): what would start, each thing the worker asks up to the first that says no, why not the others, what never runs, and a whole triggers file checked before it replaces the one in use. Read only, for every role and on a read-only console. |
| `/automation/map` | [The map](#the-map): what is missing, then a line a rule from what starts it to its skill and what that chains to, with its runs and what they paid in the last 30 days; the same in words (`view=list`), the whole map with every skill (`view=drawn`), and one rule opened by `select=<index>`; `/spend/flows` and `/insights/flows` answer with it. Read only, for every role; whole folder paths an operator's (`paths=full`). |
| `/automation/triggers/<row>` | One automation's Overview ([An automation's page](#an-automations-page)): what of it needs you, what it did in 30 days, its models, its week and limits, its steps, its latest tasks, and the rest behind a line each: follow-ups, [what applies](#what-applies), what its jobs hold, merging. Its On switch stands beside its name, and a reason it cannot start stands on top. |
| `/automation/triggers/<row>/tasks` | Its Tasks tab: the tasks its runs worked on, in lanes three by two with Needs you first or as a list (`?as=list`), open ones, all (`?show=all`) or those its follow-ups handed to a person (`?show=came`). |
| `/automation/triggers/<row>/edit` | Its Edit tab ([its lines](#an-automations-edit-tab)): every setting it can have with its value, bold where it is set here, in seven panels, with one preview for what one planner takes together and a preview of its own for every other; a viewer reads it, with no form. |
| `/automation/triggers/<row>/merging` | Its Merging tab ([Its Merging tab](#its-merging-tab)): a line for each class of change with its last ten decisions, whether it chose as you did, the floor, the reviewer, and Stop all merging and Resume. |
| `/automation/triggers/<row>/history` | Its History tab ([Its History tab](#its-history-tab)): its last 24 hours, its runs, what waits in line, what its jobs get on each machine, and behind a line each a schedule's hours with Fire now (with an optional **Run after** date), what a change does to a job in line, and Delete. |
| `/automation/triggers/new` | Operators only: [New automation](#new-automation), a page for each kind (`?starts=`), from a sentence through the Assistant or by hand, or pasted lines. |
| `/automation/watch?rule=<rule>` | [Watch](#watch): what came in today, what was found, the rules and their sources, what pi suggests, who decides, and the rest of it, each behind a line; `rule` opens that rule and lists its findings. Read fresh with Reload. |
| `/automation/watch/board?rule=<rule>&finding=<finding>` | A rule's board, the issue a finding keeps and its decision models, and with `finding` one finding's story, how sure its decision was and, for an operator, its evidence ([Watch decisions](watch-decisions.md)). |
| `/automation/dispatchers` | Who decides on [Watch](#watch): with no dispatcher named it leads there. |
| `/automation/dispatchers?id=<id>` | One dispatcher in shadow mode: its journal of decisions with their proof, how it decides, its day against its own limits, and what it is and may do; one in steps with what it may start, what it started and what it suggests (#1268); for an operator its events' fields, a shortened response id, and Pause or a paid Resume ([Dispatchers](dispatchers.md)). |
| `/automation/dispatchers?id=<id>&wf=<workflow>` | A workflow dispatcher: its last workflows, how its steps run and what a workflow can be; with `wf`, one workflow's steps as the jobs they were, its waits, totals against its limits and its checkpoint's size (never its words); for an operator the events waiting for its next step, and Pause, a paid Resume and Cancel ([workflow mode](dispatchers.md#workflow-mode)). |
| `/settings` | [Settings](#settings): what is connected and whether it works, what keeps the deployment safe (the last backup, who may sign in, secrets, the audit log for an operator), the switches for when it tells you, three switches of how it works for you, the tools pi can use, and a line for every other page. `?q=<words>` finds a setting by its name or its key, wherever it is set. Never a secret's value. |
| `/settings/defaults` | [Defaults for every job](#defaults-for-every-job): what a job gets, what all jobs share, when nothing starts and who has a limit of its own, on one machine at a time (`?host=`). `?find=` finds a setting by its name, `?change=<key>`, `?window=<n>` and `?limit=<n>` open one form, and every setting, the whole `.env` file, the pause windows and the scoped limits stand below. |
| `/settings/notifications` | Does a message reach you? Each machine with its script, how the last one ended, and one button to choose or change it; how it travels; scripts to start from; and the last ones of 7 days ([Notifications](notifications.md)). A viewer reads which machines have one. |
| `/settings/integrations` | The outside tools pi can use: those that are on, with what each reads and for which automation, and the ones to add. `?add=<tool>` opens one in two steps: make a key, then put it where its jobs find it. Manage opens one that is there ([MCP servers](mcp.md)). |
| `/settings/credentials` | [What jobs hold](#what-jobs-hold): the model relay on each machine, the newest forge tokens and how each ended, what each automation's jobs would hold, and what ended in the last day. |
| `/settings/secrets` | What can't be read and what that stops, each secret by name with who uses it and when it was last read, never a value, and a try of each bundle on a machine ([Secrets](#secrets)). |
| `/settings/connections` | What pi-dispatch works with: a line for each login with its room, each place the code is, each model key, and what is your own (MCP servers, model servers, private devices), each with whether it works. Every form and table is behind its line: connecting a forge (`?forge=`), an endpoint (`?endpoint=`), the folders, and a machine's global files (`?file=`, `?host=`) ([Connections](#connections)). |
| `/settings/connections/subscriptions` | [Subscriptions](#subscriptions): each login with its limits and its reserve, which work runs on which login, what waits for one, and behind its lines each login in full, how work chooses one, the next login a job may go on with, and the credit a plan includes. A login's name is read by an operator alone. |
| `/settings/connections/subscriptions/sign-in` | [Signing in again](subscription-auth.md#signing-in-again-before-it-ends): until when each login is signed in, the first to end on top, what to do when one ends soon, and the steps of the login a button opened (`?host=` and `?connection=`, both or neither), or of a machine's sign-in to [Antigravity](agents.md#run-jobs-with-antigravity) for its jobs (`?host=` and `?agent=`), for an operator. A viewer reads the days, an agent token without a name, a machine or what uses a login. |
| `/settings/connections/mcp` | [MCP servers](mcp.md): the servers that need a sign-in, each server with the automations that name it, who holds a sign-in and what happens when it ends, and behind its lines each server in full and a form that adds one. |
| `/goals` | Every [goal](goals.md) of every project, as the WorkGoals card draws it (#1674): a row for each with what it was from day to day, its own day and its days of slack, its subgoals under it; what happened to them, and what holds them up. `?view=map` draws which goal helps which. `?show=`, `?project=`, `?news=` and `?all=1` narrow or widen it, `?open=` opens the goals it names, `?form=new` is the form for a new goal, which `name`, `why`, `day`, `label`, `helps` and `project` [fill in](goals.md#a-link-that-fills-in-new-goal), `?form=pi` asks pi for a look and says what it may do alone, and `?form=proposed` opens what it proposes. |
| `/goals/<id>` | One [goal](goals.md), as the WorkGoalPage card draws it (#1674): what waits for a person, the goals it helps, what it still needs by lane, what happened to it with its days of slack, its parts, and what can be done with it (`?form=`). A viewer reads its days, its state and its counts, never its name. |
| `/projects` | Every project on one line, as the WorkProjectsCalm card draws it (#1708): what it works toward, what of it works, how much of it needs a person, and under its name the one thing that is off; then what comes up, what was merged in 30 days, and what is of no project ([The Projects list](#the-projects-list)). |
| `/projects/new` | New project: its id, its name and its repositories and folders, with a preview and a Confirm (#1708). It opens from Projects, for an operator on a console that takes changes. |
| `/projects/timeline` | When is what done, and what does it wait for, over every project (#1254, #1363, the WorkTimelineCalm card since #1720). **Every project** has its tasks over the weeks, at most four of a project and 16 in all: those that need a person or lead to a goal first, each by its title, solid until now and dashed after it, with what it waits for in words behind it (`after Export limit`). A project's "2 more" draws that project alone (`?project=`), with up to 12. On top stand at most three goals: an open one at its day, one that is completed or proven as a check on the day it was completed. With the mouse or the keyboard on a task its goal and that goal's day stand behind its bar, in the place of what it waits for, and the rest steps back; on a goal, what it helps and what helps it stay. The range is two weeks (`?range=2w`) or to the end. **Your answer moves these**: each thing a person is waited on for, by what it asks, with what it holds up down every arrow, across projects, and for how long, the one that holds up most first; under it what is with its council. **Will the goals make it?**: each open goal with its slack, or what keeps it unknown; one that is completed with the day it can be proven, and one that was proven in the last 14 days. **The rest of it**: every link between tasks as a drawing (at most 16 weeks, 12 tasks a band and 96 in all) with Only what is blocked or parked (`?only=stuck`), the path to each goal and the same as tables; the [central lists](roadmaps.md#central-lists) in time; what was done in 14 days; and one project alone. A viewer reads references, days, bars and "a person"; titles, a goal's name and what a request asks are an operator's. |
| `/projects/lists` | The [central lists](roadmaps.md#central-lists), one plan over several projects (#1363, the WorkListsCalm card since #1720): the list the address names (`?id=`, else the first), with the other lists beside its name. Its four lanes stand side by side, each task by its title with its project, a mark where a run of it waits on a person, and its other marks (after which task, pinned, a pull request, not open any more). A lane shows its first four and opens the rest. Under them **What changed**, each line with its Undo while the task still stands where it was put, and **Who may move its tasks** with how many may stand in Now, its projects and Change. **The rest of it**: Not on the list with Add to Now, Next and Later, every list as a table, and About this list with Delete. Add a list stands in the head. An operator moves and pins a task behind its round button or by dragging, on a console that takes changes. A viewer sees the same lanes and marks by reference, with no title and no control. |
| `/projects/<id>` | One project's Overview, as the WorkProjectCalm card draws it (#1708): what needs you, its goal, what works, what is next, what was delivered, and The rest of it, a line each with its value now ([A project's Overview](#a-projects-overview)). A view that a person chose to open with stands among them. `?view=` and `?proposal=` here open its Views page. It also answers at `/projects/<id>/overview`, the link for a project whose id is one the console keeps for its own pages (`timeline`, `lists` and `new`): the console makes no new project of such an id, the worker still loads one a file names, and doctor warns about it (#1285). |
| `/projects/<id>/progress` | What works in one project, week by week, as the WorkProgressCalm card draws it (#1708): this week in one sentence, each part's state over 10 weeks or a year (`?range=year`), what broke, was fixed and was decided, where the work went, how it looked and how often it asked you. `?week=<Monday>` opens one week in place of what is over all of them, and `?open=` a form ([Progress](progress.md)). A viewer and an agent get the counts alone. |
| `/projects/<id>/runs` | Runs of one project: what became of the last 24 hours, the newest runs by title with All, Ask you, Failed and Refused, what started them, and [what they load](#what-a-projects-runs-load). The rest of it has what waits in line, the outcomes, what its runs keep asking and what it spends. Every run as a table is last on the page. |
| `/projects/<id>/roadmap` | One project's roadmap, as the WorkRoadmapCalm card draws it (#1254, #1674): a row for each [goal](goals.md) with its day and slack, the one that ends first on top, its items in Now (of its limit), Next and Later, and a last row for what has no goal; the move pi suggests with what it does to each goal; what changed today and which goal needs it; and a line for each other part: how the roadmap is kept, its last update, what stands beside the lanes (Not planned, the Add box, what no lane holds, a new item), what waits for you, a goal's decisions, a plan, every change with its Undo, and the timeline. An operator drags or moves an item to another lane, or to another goal's row, or uses its menu; a move that changes a goal says so before the Confirm, any other applies at once with an Undo. `?view=timeline` is its Timeline tab (the WorkProjectTimelineCalm card since #1792): what is done when, which answer of yours moves it, and behind a line each what waits on what (Now, Next, Later and Done for 14 days, where an operator drags a row within its lane) and the same as a table. `?range=2w` draws two weeks, else the whole roadmap, at most 16 weeks with the rest in its table. `?rows=all` draws every goal and item. Update now (a paid run, a person's) stands at the head where a trigger keeps it. The project's default (`roadmap-view`) says which of the two tabs opens; `?view=` names one. Viewers see references, lanes, statuses, days and slack; titles, a goal's name and the flow's reasons are an operator's. See [roadmaps.md](roadmaps.md). |
| `/projects/<id>/roadmap/<item>` | One item of a project's roadmap: when does its turn come, and why is it there (#1363, the WorkRoadmapItemCalm card since #1720)? Its reference is one segment of the address (`/projects/web/roadmap/github%3Aacme%2Fweb%2312`). **Where it stands** draws Now, Next and Later with a block for each item and this one dark, the flow's reason (an operator's), a request on it that waits, and Move and Pin here, each previewed and confirmed with its Undo. Then **what it waits for, and what waits for it**; **what it may take**, from the items the project closed as done in 90 days (#1318), and what was spent on this one so far; the task it is **a part of**; and **what happened**. **The rest of it** has the project's work that is on no lane (Add to a lane, Add by reference, Make a new item), the update that moved it, where it stands in words, every link and who says so, where its parts are read, and every change to it. Titles and the flow's reasons are an operator's. See [roadmaps.md](roadmaps.md#one-items-page). |
| `/projects/<id>/roadmap/update` | The newest update of one project's roadmap: what did it change, and what does it ask (#1363, the WorkRoadmapRunCalm card since #1720)? The Roadmap tab's Last update opens it. **Needs you** leads with what waits for a person, at most two of them, each with its answers there (Apply or Keep as is, or an advise update's Apply the proposal). **What it changed**: a line a change with the lane it left and the lane it came to, the flow's reason (an operator's), and what was not done with why. **Checked before it moved anything**: what worker code checked, and of a refused update the check that stopped it. **What it read**. **The rest of it**: Update now, a paid run with its preview, what the flow may change alone, its run, the pinned issue, every change, every check, and what an update reads and writes. pi-dispatch keeps no update's snapshot or plan after its job, so an older update is its run's page. See [roadmaps.md](roadmaps.md#an-updates-own-page). |
| `/projects/<id>/skills` | Every skill pi can run in one project, as the WorkSkillsCalm card draws it (#1708): what is broken with the way to its line, what each skill does in words with a dot for each step and what starts it, and one skill step by step ([A project's Skills](#a-projects-skills)). |
| `/projects/<id>/knowledge` | What pi knows in one project, as the WorkKnowledgeCalm card draws it (#1708): the notes pi proposes, with Adopt, Edit then adopt and Dismiss; what to look at again, with Agree again; how often each answer helped; what is settled for the whole project; and every answer with its files under The rest of it. `?open=` is one form open ([A project's Knowledge](#a-projects-knowledge)). |
| `/projects/<id>/views` | One project's views, one drawn a page (#1328, the WorkViewsCalm card since #1720): the view the project opens with, the one `?view=` names or the proposal `?proposal=` names, its first rows and with `rows=all` every row; the views beside it, each with a small drawing of its shape; the proposals that wait; and a line each for its shape, all its views, what its repository gives it, and Delete. New view and Change have the page to themselves (`?form=<source>.<shape>`) ([A project's Views](#a-projects-views)). |
| `/projects/<id>/council` | A project's latest councils, each with what it came to and what a person then chose; with `?run=` one council, as the WorkCouncilCalm card draws it (#1709): what came of it, what each member said, why it came to you, what they knew, and Decide now while it waits or votes ([A project's council](#a-projects-council)). |
| `/projects/<id>/settings` | One project's Settings, as the WorkProjectSettingsCalm card draws it (#1709): what needs a look, what pi may do here, what it may spend, what pi does not ask again, and a line for each other part of it with how it stands ([One project](#one-project)). |
| `/projects/<id>/settings/council` | How far the project's [council](council.md) may go, how often it chose as you did, its members, what it may decide, your notes for them and its limits, with one preview for every change. `?give=1` opens the form of a first council ([Change it in the console](council.md#change-it-in-the-console)). |
| `/projects/<id>/settings/answers` | Every answer a person kept for the whole project, each with Let pi ask again ([What is settled](#what-is-settled-for-a-project)). A viewer reads how many. |
| `/projects/<id>/settings/health` | The project's [health targets](watch.md#health-targets), each with its limit and what it is now, and Change targets. |
| `/projects/<id>/settings/money` | What its jobs may cost and what one job gets: its limits, its share of a budget split, the chart of its [job size](#a-projects-job-size), and Choose a login. |
| `/projects/<id>/settings/kinds` | The rules that say what its tasks were for: product, upkeep or the pipeline itself ([The week](outcomes.md#what-a-week-came-to)). |
| `/projects/<id>/settings/secrets` | The names of what a job gets from its secret bundle, the hosts it may reach, and what it was refused in 7 days. |
| `/projects/<id>/settings/repositories` | Its repositories and folders, the name people read, and Delete ([below](#a-projects-members-its-share-and-delete)). |
| `/settings/updates` | What is newer, a line each with its next step: a canary, Adopt, or Update pi on a machine. Every version, each machine's pi and Look now stand below ([Updates](#updates)). |
| `/settings/backup` | What you can go back to: 14 days drawn for each machine, with a button each; the copies, each with Restore; and what a copy holds. Its folder, all copies in a table, how the last one went and the commands stand under The rest of it ([Backup and restore](backup.md)). |
| `/settings/access` | Who can get in, what each may do, the limits for agents, an invitation for a viewer, this browser, every remembered browser with Remove, and Sign everyone out ([Remembered browsers](#remembered-browsers)). |
| `/spend/models` | [Models](#models): what needs a look, what pi suggests, every shared pool with who draws now and which automations use it, who does what, and what is used of each plan and key. Not live; Reload reads again. |
| `/spend/models/pool` | [One shared pool](#one-shared-pool): its mix, what each of its models merged for each automation, and every change of it, each through a preview and a Confirm. `?name=` says which, with `scope=` for a project's own version; `?new=1` makes one. Anyone reads it, an operator changes it. |
| `/spend/models/all` | [Every model and its numbers](#every-model-and-its-numbers): every pool with each candidate's share and state, what each model delivered on the same work, what cools down and what waits for it, the plans and the key, and every model in use. `?days=90` compares over 90 days instead of 30. |
| `/spend/models/edit` | [Change models](#change-models): a model that retires first, by its day, then the last canary, the pools, the roles and whom doctor asks, with the form of each behind its line, each through a preview and a Confirm. An operator's to change; anyone else reads it. |
| `/settings/audit` | The audit log: what people did, and what the always-on automations of every machine did (#1382), a sentence each, newest first, with Export. Operator only, a tab of Settings. Whether a line was changed after the fact, which rows the hash chain does not vouch for, filters and a search ([The audit log](#the-audit-log)). A line that is not a valid row is shown as damaged in its place, never skipped. |
| `/chat` | The [Assistant](fleet-chat.md) as its own page (issue #1364, the WorkAssistantCalm card); **Ask pi** in the sidebar opens it beside any page, and ⌘K (Ctrl K) over it. For an operator: your conversations, the one open (its messages, its answers in a small safe markdown subset; under each answer what it read, what it cost and how long it took, open to its tool calls; a card for each change that waits for you, whose Review and confirm opens the console's own preview), what this conversation spent and whether its changes wait for you, the Assistant's state, model and limit, and, where none is declared, the form that switches it on. Its rules are one press away: what it does at once and what waits, what it never does, who may use it, every change it can bring with its mark, and how it is built. A viewer reads the rules alone; an agent's token is refused. |
| `/automation/starters` | The [starters](starters.md). **Yours**: those added here, first the ones with something to do ([their states](#a-starters-state)), the others in one line. **Add one**: each that comes with pi-dispatch, with what it does, a typical day and the most a day, by kind. **Not sure which?** hands a sentence to the Assistant, which proposes one. **From a folder or GitHub** takes one from outside, a person's alone: you see every file and the digest of what was read before anything is written. |
| `/automation/starters/<name>` | One starter. Before you add it: what it sets up, each part with what starts it, what pi then does and the most a run may cost, ticked where it can work here; where, and the most a day; and what it needs. **See what it adds** opens a preview with every write and every file in full. Once it is yours: what its automations did in 7 days with Undo, the newer version with **See the upgrade**, a machine whose copy differs, and **Back to** the version before, one step. Its README, its files and the page it keeps stand under The rest of it. |

### Fleet, host and venue detail

Fleet has five views, each at its own address: Machines, Jobs, Locks, Network and Venues. A link to a panel of the one page Fleet was
opens the view that has it now.

Each view asks one question and answers it in lines and drawings. What a line stands for in full opens on the same page, at an
address of its own: **In full**, **As a table**, **In numbers** and the lines of **The rest of it** open it.

#### Machines

Each machine is one card, with its slots drawn: what runs in each, for which project and how long, **Room for one job** where one is
free, and a job that ended and still holds one. Memory and CPU are bars where a budget is set. With four to six machines the first two
are cards, what is wrong first, and the others a line each with its slots as squares; from seven on all are lines, eight at once and the
others one press away. Three machines are cards too, or two of them while
something stands above them or one has more than four slots. A machine whose jobs were not all listed says so, and draws no free slot in place of one. One that starts nothing
now (its worker stopped taking jobs, its disk is nearly full, or its lines are paused) says **Takes no job now** in place of room.
What is off for the whole fleet, and what is being changed, stands above the cards. The first line of a card says **Healthy**, or the most pressing thing that keeps it from work, with the one
button for it; what else is wrong is named under it. In this order: its worker stopped taking jobs, its beat is late, it takes
no new job because its disk is nearly full, doctor finds something failing, it runs an older release than this console, it runs
with older settings than its `.env` says, its own queue is paused, a job that ended still holds a slot, doctor's result is old,
unreadable or missing.

- **A nearly full disk is no pause.** The card says how much room is left and at how much jobs start again. Running jobs
  finish, and jobs start again once a look at its disk finds room. Where Docker has no image left to measure it with, that
  look needs one first: the card then offers to pull the job image.
- **Takes shared jobs only** is a machine whose worker was started without a name of its own (`PI_WORKER_NAME`): no job is
  sent to it by name or by label. On the console's own machine, with the console's setup grant, **Set its name** gives it one.
- **A machine whose row was not read** is drawn as it was last seen, its free slots are not known, and it is not taken for
  healthy or for late.

**Needs a fix**, **Older release** and **Has room** narrow the cards, each with how many there are. **More filters** opens **Label**,
**Venue**, **State** and **Version**. The address keeps them, and the choices are what the machines that were read have.

**In line, and what would start it** has the first waiting jobs, each with the reason its worker recorded and what a person can do.
**Everything in line** opens the first twelve; the rest are on Jobs. An automation that asks for labels no machine has is listed there too: each of its jobs
ends before it starts ([`host-requirement-unmet`](triggers.md#which-machine-runs-it)), for nothing. Where a machine publishes no
labels (an older worker), nothing is said, since it may have them.

#### Jobs

**Running** has a line for each running job: what it does now, its machine, its time and **Cancel**. A slot that a job that ended still
holds, because its container was not seen to stop, comes first, with **Free the slot**. **Held** has the jobs that wait on a time or a
check, the longest first, and one line for all others that wait. **Failed** says why in a sentence, with **Retry**, or **Remove** where the
work was done since. **Queues** has the shared queue and each machine's own, with the pause of that one queue. **Schedules** says when each
runs next. Each opens in full below, which the rest of this section is about.

A job whose [sandbox waits for an answer](questions.md#a-sandbox-that-waits) is not a running one and is not stuck: its queue
still counts it as active, but it takes no slot. It stands apart under Running, as **Paused, waiting for your answer**, with what
it holds: its memory, and the lock it keeps with until when, or nothing once it sleeps on disk. **Open the question** goes to
its task. Running, the queues' counts, the pause card and a machine's slots all leave it out and say how many there are. Where what the
sandboxes say could not be read, the page says that some of the running jobs may be paused.

**Everything held** lists all waiting jobs within the reader's bounds (200 per queue list and 64 queues), grouped by the worker's
recorded reason. A truncated read says that rows may be missing, and a read that left out a queue's list, or could not
find every queue, says that instead. The System page's In line links to this list for the rest. A missing reason is named
rather than guessed. A queue Valkey answered with an error has a row of its own in Queues ("Not read: Valkey answered WRONGTYPE."),
and a schedule list read in part is counted as "at least".

A held job opens on its date, its checks' answers and its limits, with Start now, Cancel and **Change when it starts**
([Changing a held job](#changing-a-held-job)). Failed jobs show their record's target, reason and next step;
a record without a reason is distinct from no record. Queue error text remains scrubbed and operator-only. A failed job
whose work has been done since (see Needs you, below) names the run that did it and offers Remove but no Retry, since
a retry would do the work again and pay for it. **Retry all** and **Remove all** stand in one row and act on the queue and the
repository that row names, or on every failed job. Retry all counts only the others, and a bulk Retry leaves such jobs out
and says how many; when the run records cannot be read it leaves none out and says it could not tell.
Jobs also says when Needs you has set a retry aside because the work is in line or running, another failure is
newer, or the automation or its follow-ups are switched off. You can still retry or remove those jobs there.
**Retry all includes them**, so check its preview before you confirm.

Under **Schedules**, those that do not fire here: while the machines' triggers files or clocks differ, every schedule is held,
said with **Copy the triggers file to** the machine whose file differs from this console's machine (as on a schedule's page, an
operator's); a schedule of this console's file that no live machine serves, installed nowhere over a whole read; and one another
machine serves, whose Fire now its History asks of that machine's worker.

#### Machine and venue

Open a machine from Fleet or the System page. It has two tabs: **Overview**, for every role, and **Settings**, an operator's. **Run
doctor** and **Pause its own queue** stand beside its name. The page says one line a thing. What a line stands for in full opens on the same
page, and has an address of its own, so you can send it to someone.

- **Needs a look**: what keeps it from work, the most pressing first, each with the one button for it. It is not there while nothing is wrong. A
  machine without a row says which it is: it was not read, it is gone (with its last run here), it retired, or no worker of that name was ever read.
- **Jobs on it**: a tile for each slot with the job in it and what that job does now, a leftover that holds one, or room for one job. Under them stand the
  jobs that wait for an answer, which hold no slot, and those in line for this machine. **Open the list** has every one, with Cancel where a job may be
  cancelled. A leftover container has **Remove**, and the list **Remove all leftovers**, asked of the machine's own worker ([Host
  operations](#host-operations)). A published digest or a missing venue names no
  container, so only Remove all reaches it, never a guessed container name.
- **Last 7 days**: how many of its slots were in use, how long a job waited for one, and the projects it worked for. A time without history
  is drawn as that, never as idle. **In numbers** has the same with how often it was full, and **Every machine** is [Capacity](#spend).
- **Room**: the memory and CPU promised to jobs. **How it is set** adds what paused sandboxes and leftovers hold, how each budget was set, who
  waits for room, one project's share, and the CPU reserve. A nearly full disk closes the sandboxes that wait, and their questions stay open.
- **Disk**: what is free of what, with **Free space now**. **What fills it** opens [its page](#a-machines-disk).
- **The rest of it**, each on a line that says how it stands:
  - **Doctor**: what fails and what warns, each with its fix and its command, and the 33 parts it looks at.
  - **Where jobs run here**: each venue, whether the machine allows it, what the machine asks of a venue and whether it meets
    that, and when it was checked for real.
  - **Who takes its jobs**: its queues, each with its worker's last look and last job: a heartbeat alone does not prove a queue is served. Once
    the machine has missed three heartbeats (45 seconds), or is gone, a sentence there says who takes the jobs that any machine may run and how many wait
    for this machine alone.
  - **Kept sandboxes**: the worker's own list, read at most once a minute, the newest 32 with the rest counted. Whether a shell is
    open is not in it: run `pi-dispatch sandbox --list` there for that. Keeping none is said, and a list that was not published
    is never shown as an empty one. A local or Podman run has **Open**, with the shell command folded below, and **Pin** where its
    time is over; OpenShell has no shell to open. Each keeps the run's clone, `prompt.md` and `event.json`, and with them the text
    of the issue.
  - **Labels and versions**, with **Upgrade** where it runs an older release than this console, and everything its worker
    published, each fact beside what the other machines say.
  - **Health probes**: the names a [health target](watch.md#a-probe) can use there.
  - **Rename or retire**, for an operator.

A viewer reads the same page without a button, an address, a reason or the name of a held check. A machine whose row was not read
this time is drawn as it was last seen, and says so. An old link to a part of this page opens what took its place.

#### A machine's disk

From a machine's page, under Disk. For every role; the buttons are an operator's.

- **What can go** leads the page. **Free space now** cleans up at once; its preview names the job images that go and those that stay, how many
  kept sandboxes go, and how much build cache may go. It gives no size for an image. Each kind has a line: how much of it can go, and
  why the rest stays. A disk or a kind that could not be measured is "not measured", never 0.
- A machine that takes no new job says why and at how much free space jobs start again; there the preview says that the jobs that wait start by
  themselves once there is room, paid ones too. When Docker has no image left there is
  nothing to measure with, so a clean-up cannot end the hold and **Pull the job image** stands there instead (a link to the
  machine's Settings where it does not publish its release).
- **What it does by itself** draws the free space against the two marks: under the first it cleans at once, under the second no new job starts.
  **Change when** opens the two, each a share of the disk and an amount, with a preview each. The one that is less counts ([sizing](sizing.md)).

#### A machine's Settings

Six short lists say how it is set, a line each. A line opens its form on the same page, with every field beside its value of now and a Preview of
its own. The machine's worker plans the change, Confirm does it, and
Undo writes the old value back. Change what you want, then restart once, under **What runs on it**: most settings hold only from the
worker's next start, and the page names the ones it does not run yet. Each worker says itself what it runs with. One of an earlier
release does not say when an idle shell closes, how long it keeps run records, whether its jobs go through the proxy or whether its
extensions load: the page says "not known" until that machine is upgraded.

- **What runs on it**: worker, receiver, network proxy, leftovers and doctor, each with its button, and **Read the worker's log**, its last 100
  lines with every value that looks like a secret taken out, which this console forgets after 10 minutes. **Services** holds a restart with a
  deadline or at once, and an upgrade to a release you type. **Network proxy** holds **Start**, **Reload the rules**, and **Take the new rules**, which
  restarts it and cuts the tunnels of the jobs that run.
- **What it is**: its name, with a link to [rename or retire it](#retire-or-rename-a-machine), one line of
  description that only people read, and its [labels](multi-host.md). Emptying the description or the labels takes them away.
- **How much it takes**: jobs at once, its memory and CPU budget, the venues it runs jobs in and what it asks of one, with **Check for real**.
- **What it keeps**: kept sandboxes, an idle shell, run records, the marks of [its disk](#a-machines-disk), and the images it may remove. **Show its
  images** has the worker list them. Tick the ones pi-dispatch may remove when nothing uses
  them, and untick one to keep it. The images pi-dispatch pulled itself are ticked already. Its folders are known on the console's own machine alone: no
  machine publishes a path.
- **What it holds**: its job image with **Pull**, its model keys, its [model relay](model-relay.md) (whether it answers, which provider's
  key goes to it and why another's stays in the job, and off, count or enforce), whether its jobs go through the proxy and whether its own extensions
  load, its [terminal target](#opening-a-sandbox), and its metrics file.
- **Asked of it**: the newest requests to its worker, each with who asked and how it ended. "No answer" is one its worker never took.
- **Valkey's address**: only in a console that runs on Valkey's own machine and was started with `--host-setup`; elsewhere the page
  says where to go ([let another machine reach Valkey](multi-host.md#let-another-machine-reach-valkey)).
- **This console**: only on its own machine: its release, how long it runs, its folder, whether it may set the machine up, and
  **Restart the console**. A console on a computer with no worker has this part alone.

A machine whose worker is from an earlier release says which of these it does not publish or cannot do; those are "not known",
never empty. A link to a part of the page before this one lands on what took its place.

#### Retire or rename a machine

For an operator, from a machine's page or its Settings, and from the page of a machine that is gone. What a rename and a retirement do is in
[multi-host.md](multi-host.md#rename-or-retire-a-machine).

- **Settle this first** counts what holds it here, a line a kind with the way to settle it. **All of it** has the ids. What this page cannot read is said: a
  machine's own triggers file is on that machine, so only the preview knows it. What was not read is never "nothing".
- **Move them** gives the jobs in line for this machine to the others, while the machine itself goes on as it is. The preview names each job, up to
  40 for each place, and where it goes. A job that no other machine can take stays, and is named: one that asks for this machine, for what no other has, or for an
  MCP server whose sign-in is kept here. A moved job may start there at once, and spend then. The next event for the same issue still joins it. There is no Undo: a job is not
  sent back. While the machine is renamed or retired, or the fleet is upgraded, it is refused, because those settle the line themselves.
- **Retire it** and **Or give it another name** each have a preview, which the machine's own worker answers. The buttons stay while something is bound, because the page
  is some seconds old and the worker looks again; the preview then refuses and names what holds it. They are gone on the machine that holds
  Valkey, while an upgrade of the fleet is open, and while a rename or a retirement runs there. **With other choices** says what happens to its jobs in line and how long
  it waits for the ones that run.
- **Its kept workspaces** names each finished run whose workspace is still kept there with its time, and when the last one goes. No button removes one; how to have them go
  sooner is [here](multi-host.md#rename-or-retire-a-machine).
- **Its logins** names each subscription login that lives there, what uses it, and what is left and set aside of its included credit. Neither a
  rename nor a retirement takes a login along ([what happens to it](multi-host.md#a-machine-that-keeps-a-login)).
- **How it is now** says whether it is live, late, gone, retired or goes by another name now. It leads the page while the machine changes or is gone. While it is renamed or
  retired it has no beat for a moment, and the page says so. A
  machine without a beat for 90 seconds is retired by the console itself, without its worker.

#### Add a machine

For an operator, from Fleet's head. **Make the line** makes one line to paste on the new machine, with the address of this one and a code that works once, within an hour
([what it does](multi-host.md#add-a-machine)). Opening the page makes none. The code is kept in the console's memory alone: open the page again and it is there, for
every operator of this console, and after a restart of the console the line is named without it.

- **The first time** the page asks whether other machines on your network may reach this one, since that opens an address. **Let them in** shows what changes before you confirm.
- **While it waits** the page looks by itself. After 5 minutes it has the three things that may be wrong, and **Make a new line**. With several lines the oldest is on top, each with its own **Copy** and
  **Take it back**, and of more than two only the newest stands open. A line that a machine used in the meantime is not taken back: the page then shows that machine.
- **A machine has joined** once it reports with the password of its line. Until then the page says that it starts, and after 5 minutes that it does not report. One that did not get to the end and took
  everything away again is said too, for a day or until you make a new line.
- **Once it came** it shows its size, whether its release, clock, triggers file, projects and limits are those of the others, and **What may it use?**: **Sign in** for a plan, on that machine, and
  **Send it** for a key or a git account of this one. **Take it off** shuts it out at once. What could not be read is said, and never drawn as none.
- **On a later day** the same question is behind **What may it use?** in each machine's [Settings](#a-machines-settings). After a restart of the console it may offer to send a git account that the machine
  has; the press then says so and sends nothing.

**Do it by hand** has the [four steps](multi-host.md#add-a-machine-by-hand). There, Valkey's address is a button only in a console on
Valkey's own machine that was started with `--host-setup`; elsewhere the page says where to go. The step to type has Valkey's address as this console reads it, with its user name where it has one, and shows no password. A machine that is here
gets its labels on its Settings.

#### Upgrade the fleet

For an operator, from Fleet's head. The page leads with how it stands and the one thing to press. **Start an upgrade** takes one exact release, this console's by default, and the
machines that go. What the upgrade does is
[the order](upgrading.md#the-order); the preview names what stops, what restarts and how many sandboxes that wait for an answer it closes.

- **One after the other** has a line for each machine, with how long it took once it is done. **Each step** has the four steps and every machine's own. Any operator's console
  shows the same, and one that restarts in the middle comes back to it.
  Go on from any of them: a console restarts only itself, and each other one reads "yours to restart". A machine that does not report says since when, and
  when the upgrade stops by itself. One that was put back is named when it is over.
- **Stop it** ends no job. It stands still at its next step, and by itself where a step fails or doctor finds something new. **Go on** tries that step again.
  **End it and resume** leaves the machines as they are and starts the queues, and the jobs in them spend.
  While the deployment cannot be read, only **Stop it** is offered.
- **Back to how it was** puts one machine back to what it had, once the upgrade stands still or is over. The machine refuses it where a file was written that the old
  release cannot read.
- **Yours to do** lists the jobs that were refused for want of a field, to run again at once (each spends), and what is left to do by hand. **What stays yours** is always there:
  Podman's units, a console on another machine, a receiver that is not this deployment's service, Windows, and a
  proxy that needs more than its rules.

**Changes to the fleet**, on Fleet itself, says when one of these is going on, and for a day how a retirement ended.

#### Venues

**Where a job can run** has a row for each venue: the machines that allow it, and five things you would notice, as marks. Yes is green, no is
grey, and yellow needs a newer image. **What a machine asks for** says which venue cannot run there and why, and **OpenShell** whether its
gateway answered when the worker started.

**All 14 promises** opens the comparison, and a venue its own page part with the full declaration table. A declaration is the build's table;
host observations were read when that worker started. A conditional enforced word becomes asserted where its observation does not hold,
which can fail a floor even on a host that does not bless the venue. Capability words describe what the venue can serve and
are not guarantees compared by floors. Commands and queue error details are operators' alone; viewers see sentence
fixes, and read-only consoles offer no mutations.

Under the comparison, **What each agent can do** opens the table of [agents](agents.md), which searching for `agents` opens too. An automation's Edit tab
says under **Runs in** what its own jobs need of one, and a run that was refused for it says under its machine what its agent can't.

### Network

Fleet's Network tab (`/fleet/network`) shows what jobs may reach and what they were refused ([allow and block a
host](egress.md#allow-and-block-a-host)).

**Refused in the last 7 days** has a line for each site that is still closed, whoever asked for it. What a request waits for stands first
and says which task waits. Then comes the site that most runs missed: the number and the bar are runs, since one page can ask for the same site every
minute. How many are open by now, and how many you block, is a count under the list. It opens the table of every refused host, with one row for each host,
reason, project and automation, on which machines, and when first and last. By project and By automation count how many sites each one misses.

**Find a site** looks through every site of the 7 days by any part of its name, and not only the lines you see (of more than 1500, the first 1500, and the page
says so). What you type is in no address.

**Allow** opens right under its line and asks for whom. The project is picked, since its next automation would meet the same site. The others are
the automation that asked, which is the one that queued the run, also when a review started it, and everyone. One button does it. **Block it instead**,
**Open the run** and **Every detail**, with which machines cannot take it, stand beside it. In the table it opens the same way, under its row. There is no Allow for a host on a blocklist, for another port than 443
or 80, or for a name part of which was taken out as a secret.

**A number says what it leaves out.** A request that was not certainly one run's is counted without its host, and the page says how many
and why. A machine whose proxy is from before this release records nothing: it is named with the command that replaces it, and the page says
**Not recorded yet**, never that nothing was refused. A machine that does not answer, one with no egress policy and one whose jobs run on
OpenShell, whose refusals this release does not read, each have their own sentence.

A refusal stays with its automation when others in the triggers file are moved or deleted. Where **which automation is not known**, because two fit
the run or the row is from before this was kept, there is no Allow for the automation, only for its project or everyone.

**Any site** is the last choice under Allow, and the last one in the preview of a To do that waits for a site: every public site opens to that project, with a
preview of its own first ([any site](egress.md#any-site-for-one-project)). The lists then say "any site, since" with the day, and that project's line opens who turned it on, what its runs
reached in the last 7 days, new ones first, each with a **Block**, and which machines can't do it yet. While one can't, a To do is not answered with it, since its job may land there. Those sites are an operator's to read. No site is proposed for such a project.

**Worth a look** proposes a host no list has that three runs of one automation were refused at. It opens nothing by itself.

**What a job may reach** draws the sum: everyone's hosts, with its project's and its automation's, without what is blocked. A job's project is its
repository's or folder's. For an automation that starts for whatever repository an event comes from, it says the most that a project adds
(**at most**).
**The lists** are everyone's, each project's and each automation's, with how many each allows and blocks. **Change** opens one: take a host off, or add one or more. A project's list is on
its Settings too (**Network**), and an automation's on its Edit tab (**May reach**). Everyone's is drawn as this console's folder has it.

A run that was refused a host lists them on its page under **Hosts it was refused**, and a question that asks for hosts has
**Allow and answer** ([hosts it asks to reach](questions.md#hosts-it-asks-to-reach)). The Confirm looks again at the question and every block list
first. A host it opens stays on the automation's list until you take it off here.

Host names are an operator's to read. A viewer, `/api/state` and an agent's token get counts. The page is read when it opens; Reload reads
it again. Nothing connects to a job from outside, so there is nothing inbound to allow or block.

### Locks

Fleet's Locks tab (`/fleet/locks`) shows the named locks ([named locks](locks.md)). **Who holds what** draws each as a line: the job that
holds it, and behind it who waits, the oldest first. A lock whose job waits for your answer comes first of all, with its question.
**As a table** opens the rest: every lock a trigger names in
`run.locks`, the triggers naming it (each a link to its page), its state, the run holding it with its machine and the claim's
time left, and how many wait. The state is free, held, its holder's machine stopped, kept by a container not confirmed gone, or a
claim no worker wrote. What was not read is said as that: a claim or a line Valkey answers with an error is "not read", never
free and never nobody, and a holder whose machine's row was not read is not said to be on a stopped one.

A lock that a run keeps while its [sandbox waits for an answer](locks.md#while-a-question-waits) says so: what the question asks
(an operator reads that), with a link to it, since when, and until when at most. **Free it now** closes that sandbox, after a
preview; the question stays open. A lock that was given back while its job waits is free, and is drawn as free.

Who waits lists each lock's line oldest first, by when
each job was made, with how long it has waited and when it gives up; cancel a waiting job on its run page. A waiting
run's own page, Home and the System page's In line say the same: the lock to an operator, "a named lock" to anyone else, the
run holding it, its place in line, when it gives up, and that it holds no project slot, with a link to this tab.

A person sets a trigger's locks on its page, in One at a time with (`trigger-run-set`, names comma or space separated,
up to four); its hint names the locks other triggers already name. Taking a lock away is said on its own line in the
preview, since its jobs may then run beside another trigger's. The wait limit, `PI_LOCK_WAIT_MAX_MS`, is a host's
setting in Settings, Connections, the host's environment.

### Which machine runs an automation's jobs

A person sets the labels a machine must hold (`run.requires`, [which machine runs it](triggers.md#which-machine-runs-it)) on an
automation's Edit tab, under **Machine** (`trigger-run-set`, up to four, comma or space separated). Its hint lists
the labels live machines hold now. Taking one away is said on its own line in the preview, since its jobs may then run on a
machine without it. New automation's line **Runs in** lists the same labels.

- **History**, above what its jobs get on each machine: which live machines can run its jobs and what each other one lacks, or
  **No live host can run this**. It says so only when every live machine was read and lacks something for certain. Where a
  machine's row was not read it says **Not known**, and a worker of an earlier release, which does not say which venues it runs,
  is named as not known. An automation that names no venue and no label has no such line.
- **What applies**, on its Overview: a **Labels** row beside Venue, with the machines that hold them, that no live host can, or
  that it is not known while a machine was not read.
- **A run's page**: **Its host needs**, what the job asked of its machine, on a run that asked for something, and which label
  its machine did not hold on one refused for it.
- **A machine's page**: its labels and its description, one line a person wrote about it. A viewer reads both. An agent token
  does not read its description.

### Look and theme

The console follows your system's light or dark setting. The theme button in the menu under your name cycles three
choices: follow the system (the default), light, and dark; it says which one is on. A choice of light or dark is kept
in your browser as the cookie `pd_theme`, which holds `light` or `dark` for a year, for every page of this console
(`Path=/`, `SameSite=Lax`); going back to the system's setting deletes it. The console reads it to draw each page,
the sign-in page included, in your theme from its first byte, so a page never shows the other theme first. It is `Lax`
so that this holds also when you arrive from another site, where the pages you can land on are the sign-in page and a
one-time sign-in link (`pi-dispatch-console link`) opened from a chat or a mail: `Strict` would withhold the cookie on
exactly that first request. Any other console page you reach from another site is first a redirect to the sign-in
page, because the session cookie is `Strict`. The page then checks with a request of its own, which does carry the cookie, and if you are signed in it
goes on to the page you asked for. If you are not, signing in with a token on that page returns you there. The console itself never sets it.

The cookie is a preference, not a credential: it signs nobody in and opens nothing. The console takes only an exact
`light` or `dark` from it, and anything else, or two copies of it (set for two paths), draws the system's theme. What
it holds is never copied into a page, a log line or the audit log.

It is not `HttpOnly`, because the console's own script writes it when you click the button, and a browser keeps
cookies per host name, not per port. So any page served from the console's host name (another service on `localhost`,
say) can read it, and your browser sends it to those services too: they learn your theme choice and nothing else.
Such a page can also overwrite it, or plant a second copy for a path of its own. A copy for a path is sent only
with the pages under that path, so those pages, and only those, carry two copies and are drawn in the system's theme,
and there the theme button changes only the page you are on, until the stray copy expires or you clear the site's
cookies. A copy planted with a `Domain` attribute depends on how you reach the console (measured in Chrome): on
`localhost` or an IP address it replaces yours, but on a console served under a domain name it is a second copy beside
yours on EVERY page, as is a copy that a site on a sibling host name set for the parent domain. Then every page is drawn
in the system's theme, and the theme button changes only the page you are on, until that copy expires or you clear
the site's cookies. All of this is cosmetic: none of it reaches a session, what a page shows or a write.

Without JavaScript the theme button is not shown (its place in the menu stays empty), and a page follows the system
(or a choice the cookie already holds).

A test holds every colour pair the design declares (56 in each theme: each text colour on the grounds it is used on,
each status's ink on its tint and its text on its solid colour, the focus ring on the canvas and every surface) to WCAG
AA contrast in both themes. A status mark's own colour is exempt (the amber attention mark is 2:1 against a card in the
light theme), because a mark is not what tells a state: every status badge is an icon and a word; the kit's coloured dot
is, by its rule, drawn only beside what it marks (given a label, it also carries a name for a screen reader): the
System page's Machines card draws one per host, beside the host's name (amber once the beat is
late), named "beating" or "beat late", or in the neutral tone and named "beat not read" while the host registry could
not be read; and every state of the live pill is a word beside its mark, except on a phone, where the pill is one mark
whose shape says the state (a dot for Live, a retry arrow for Reconnecting, a stop square for Not live, the sign-out
arrow for Signed out), each at 3:1 or more against the page's ground in both themes, its word kept for screen readers. Until a
page is redrawn in the new design its panels are the old ones, and their colour combinations are not measured.

Every page is checked in CI at a phone's width, 375 pixels, where it must not scroll sideways: wide tables, the
navigation and the charts scroll inside their own box. So are the sign-in pages, the 404, 400, 403, 421 and 503
error pages, and each of these states as the server draws it: the preview bar previewing, a plain, a paid and a
destructive preview, a preview with a line that has no space to break at, no change, a bulk preview and its results,
one refusal at the preview and one at the confirm, the refusal for another person, a change that did not finish,
and the banner after a write with an Undo and without one; each live note, a page shown as last seen and a panel
kept still; the read-only banner; the audit page's damaged and not verified rows; every notice of the sign-in page
and every state and notice of the one-time link's page; Home all clear, its first run for each role, each
kind of wait alone, a host whose clock is out of step or whose registry row has no expiry, and the longest names it
draws in running text (a host with the longest name a worker can have, its queue paused and holding a job waiting for
its slot, another such host gone from the registry with a job left in its queue, a 176-character cron trigger next in
Scheduled, and a long doctor result), and the preview bar under the Machines card with the longest names in it (Resume
everything with two such hosts' queues paused, which its lines and its Undo name, and one such queue's Pause, which its
lines, its Undo and its Confirm button name). The one shell (the sidebar and the top line) is checked too, at 320
and 375 pixels as mobile-emulated windows and at 759, 760, 761, 800, 940, 1024, 1059, 1060, 1179, 1180, 1181, 1280,
1440, 1600 and 1760, for an operator, a viewer, a read-only console and the longest name a token can have, with the
shell read in every combination of the live pill's states, the theme button shown and hidden, and the Tasks badge as
drawn, emptied and five digits long. In each of those reads no two of its parts overlap and the page does not scroll
sideways; above a phone's width every sidebar item is wholly in view, focus ring included; at every width, a phone's
too, the top line keeps its height through all of those reads; above a phone the top line is one row, as the design
draws it; a name or role that is cut ends in an ellipsis and its tooltip holds it whole, and the longest name is
always cut where the sidebar shows it; and the person menu opens whole under its summary when clicked. One more run
loads Home with the page's script switched off and holds it to the same width rule and the person menu's
(and fails unless the script really was off, and the run was made at all). Each run first checks two shells built to
fail, one built to break nine of its rules and a phone's shell built to break four (a jump with the last live word and
one with its badge emptied, a page that scrolls sideways only while the badge is emptied, and a person menu that shuts
itself when opened with its summary cut), and fails unless each fails with exactly those, so a check that stopped
seeing one of those thirteen could not pass in silence. The other rules are held by the check's own tests.

The console works in Chrome or Edge 88, Safari 14 and Firefox 78, or newer. In an older browser parts of the look are
lost. A few details need a newer browser. Without one, some spacing and the focus ring fall back to
the browser's own. Where `:has()` is missing (before Chrome and Edge 105, Safari 15.4 and Firefox 121), on a phone a wide
table on a page not yet redrawn is squeezed into the screen instead of scrolling in its box. Where
`overflow-wrap: anywhere` is missing (Safari 14 to 15.3) a long id does not break inside itself: in a panel it wraps
less neatly, and a page titled with a very long unbroken run id can scroll sideways.

### Home

Home, at `/`, says whether something needs you, whether your goals are on time, and how today goes (issue #1706, the
WorkHomeCalm card). Its heading greets you by the console's clock, which is UTC on every page, and the name you signed in
with. What is fine says nothing. Then:

- **What should pi do next?**: one line to type in. **Write the task** opens [New task](#new-task) with your sentence filled in;
  nothing is made here. The buttons under it start the sentence for you. An operator's alone.
- **Needs you**: the first request, to answer here: what it holds up, what it is about, what pi suggests and why, up to three choices, **Something
  else** for your own words, and **Details**, which opens it whole on [Tasks](#needs-you). Two more are a line each, and the rest a number. One that shows pictures says how many.
  A goal that waits for a [decision](roadmaps.md#what-a-goal-waits-for) is one of these lines. It is the list Tasks has, in the same order, so the two never say different things.
- **Goals**: the first two with subgoals, each with its day, the projects that work toward it, how much slack it has, and a mark for each
  subgoal; under them the goals whose day comes first. **All** opens [Goals](goals.md).
- **Where the work is**: the six lanes of the work in flight (In line, Working, Needs you, In review, Ready to merge, Done), each its number, from each
  task's work record ([work.md](work.md)). Each opens the board at that lane ([Tasks](#tasks)). Needs you is the number in the sidebar: everything that waits for a
  person, on a task or not. Lanes that could not be read say so, never 0. Under them stands only what needs a look and has no other place: a
  [sign-in](subscription-auth.md) that ends soon or is out (issue #1756), a [default branch](outcomes.md) that is red, a [health target](watch.md#health-targets) that is off and for how long (issue #1316), and a
  fault that was mended since you last looked at Home or System.
- **Today** (issue #1476): what ran and what is next, one row for each project, the last 3 hours left of now and the next 90 minutes right of
  it. Each run is a bar, and the ? says what each colour is. Reviews are teal and the last line of their project, and the requests that
  wait for you share a line. What has no room is a number beside the project, such as **3 more**, which opens that project's runs on the
  Timeline over the same hours. **1h**, **3h** and **24h** change the window (`/?window=1h`; an address
  with a timeline's `zoom` opens the Timeline page instead), **What pi did** opens the same as a list, and **Timeline** the full chart. An
  operator's bar says what it was on hover and opens the run; a viewer's draws the same bars without words. What could not be read is said, and only
  a window read whole says it is quiet.

  When you come back after 3 hours or more, Today opens on the time you were away, 24 hours at most: how much was merged, how many tasks
  failed and which goals were completed or proven, and up to three of them by name. A task that failed and was done after is no failure.
  **All that pi did** opens the runs, and 1h or 3h brings the ordinary Today back, as an hour does by itself. What could not be read is said.
  The console keeps for each token's name when it last opened a page and when it last saw Home or System, for 60 days, and nothing else of
  what you do. An agent's token has no such time.
- **Pinned**: the first five [pins](#pinned), each a small picture with its name, three on a phone. Who pinned it and how long it stays are on hover. **Unpin** is on
  [every kept page and file](#every-kept-page-and-file). One whose machine no longer has the file says **No longer kept**.
- **pi suggests**: first the question your runs asked most this week, where pi [drafted a fix](zero-touch.md#let-pi-draft-the-fix) or can. Then the schedules that your
  [learning automations](dispatchers.md#what-its-steps-may-start) suggest: the first with its reason, **Look at it** and **Not now**, two more as lines. With
  nothing to suggest it is not there. An operator's alone.
- **Last 7 days**: the pull requests merged on each of the last 7 UTC days as bars, and what each day paid, as Spend draws both: "at least" where a
  day is not known whole, and "merges not known", never 0, on a day whose runs nobody followed. **The week** opens Spend, which has it by hour, window, project and machine.

What stood on Home before has its own place: the plans and the parts of a project on its [Overview](#a-projects-overview), the always-on automations on
[Automations](#the-automations-list), what runs now in the lane Working, the agents' writes on [the audit log](#the-audit-log), and the machines, the limits and the kill switch
on [System](#system). A problem with one of those marks System in the sidebar.

A viewer sees references, counts and states: no line to type in, no suggestions and no writes, and a request's kind without its words. On a read-only console
an operator sees no button.

The line under its heading stays current while the page is open. Where a goal has a day, it says how the goal that is late or ends first stands, and
what it needs from you: "Billing launch: on time, 5 days of slack. One answer from you keeps it that way." A machine that does not answer is said before
it. Without such a goal, or where something could not be read, it is one of four lines:

- "All clear. 4 jobs running, nothing needs you.", only when nothing is in Needs you and all of it was read; when jobs
  still wait to start it says so after it, with the reason where they all share one, so a long line is never hidden:
  "All clear. Nothing is running, nothing needs you; 8 wait on a time or a check, the longest 8h 24m.";
- "Needs you: 1 question, 1 roadmap to decide and 3 to fix. 4 jobs running.", for what it counted;
- when something Needs you reads could not be read, which one and what that leaves: "The failed jobs could not be
  read, so what needs you is not known. 4 jobs running.", or, beside what it did count, "Needs you: 1 question. The
  failed jobs could not be read, so more may need you. 4 jobs running.". Needs you reads the parked runs, the failed
  jobs, the doctor results, the host registry, whose hosts' failing doctors it counts to fix, the automations that are
  always on, the waiting jobs with their subscriptions, and the roadmaps that wait for a person. A
  registry that could not be read this time is never taken as read, even when the queue still sees a worker
  connected (the queue's own list says only whether a worker is online, not which hosts there are), so the line says
  "The host registry could not be read, so what needs you is not known." (or "so more may need you" beside what it
  counted);
  A goal's decisions are said first and apart: "billing's goal waits for 6 decisions. Also needs you: 1 question." While
  one is open, or that could not be read, the line is never All clear;
- "Nothing needs you. 4 jobs running.", when nothing is to answer or fix but the last 24 hours had a failed or refused
  run, or could not be read back a whole day (the card's last line says which).

A machine that does not answer is said before all of it, and then the line is never All clear: "build3 is away since 14:20, and 2 tasks
wait for it." One with nothing on it is said for a day.

With no worker online the line is never All clear, and starts with "No worker online: jobs queue but nothing runs
them." (which then stands in for "Nothing needs you."). On a deployment that has never run a job the line says how
many steps stand before the first one ([First run](#first-run)), and when Valkey cannot be read, that it could not be
and the next refresh tries again. The console keeps running while Valkey is down, restarts, stops answering or is refused,
started that way or not, and within about 10 seconds of Valkey answering its pages read it again, with no restart of the
console. A read that could not be made is kept about 5 seconds and then made again, where one that answered is kept for
its own while (up to 30 seconds): a page stops saying a read failed soon after Valkey is back, and during an outage each
of the heavier reads is still made at most once in those 5 seconds. A page is drawn within about 8 seconds whatever
Valkey does, Spend's pages too: their load asks Valkey for 6 seconds in all, and what did not answer by then is said
as in any outage, beside what the deployment's files hold. A page's reads go out together, so a Valkey that is slow and
still answers is read as before: a page takes its longest chain of reads, and only a chain that is itself longer than
those 6 seconds is cut. While Valkey stays down, a page says "not known" for what it could not read and still shows what the
deployment's files hold: a host page says the hosts could not be read rather than that the host has gone, Set up counts
the steps it could not judge as not known, Automations lists the file's rules without their next starts, Configuration shows
its files read-only, its two secret cards counted from the files too, Connections shows the triggers, the MCP servers
and the staged packages the files hold and says the hosts' doctor results and the subscription status are not known,
Needs you says which read failed and counts only what was read, as "at least", and Sandboxes shows no count of what it did not read. Runs lists what the fleet's run mirror holds where
this host's own run files could not be listed, and says that this host's runs the mirror does not hold are missing.
A page that could not read the deployment says why, in the words of the cause: "Valkey could not be read" where
nothing answered; "Valkey answered this page's read with WRONGTYPE" where Valkey answered with an error, with what
that code means and, for a key of another type or a permission, what an operator has to put right first (with no
"try again", which waiting would not make true); "This page could not read the deployment in time" where the page's
deadline cut a read of a Valkey that may be answering; and "This console failed while it read the deployment" where
the console's own code failed, which is not Valkey's doing, and whose cause the console's log names. A page that could not read the
deployment offers no change, with one exception, the kill switch: Fleet, its Jobs and the System page's Pause everything still show an
operator **Pause everything** and **Resume everything** under their sentence, with "The kill switch works without a read:
a pause reaches every queue it finds, and its answer names them." A Valkey that stopped answering is when the fleet has
to be stopped, and the switch needs no read of the page's: a console started during the outage had no Pause on any page.
A viewer and an agent's session see no form there, and a read-only console draws none. The same holds for one read
that failed beside others that worked: a Configuration tab shows no count for a file it could not read, Set up says
Not known for the trigger and forge steps when the triggers file cannot be read, and Sandboxes offers no New sandbox
button when its report was not read. And "could not be read" is said only of a read that failed: a pause-windows file
that does not exist means no quiet windows, a triggers file that does not exist means no rules (Triggers counts 0,
Watch shows its empty state and the answer rules' page says none is configured, and Sandboxes says there is no trigger to prepare a sandbox as), a projects
file that does not exist means no project (a project's page is then not found, and Secrets says there is no projects
file), and a host's page says
there is no capacity history for it only when the host registry and the run mirror both answered. A file that is
there has one of two words wherever a page words it: it could not be read where nobody could read it, and it does
not load where it was read and is refused. That holds on Automations, a project's page, Secrets, Configuration, the answer rules,
Watch, Sandboxes, Models, Zero touch, Connections, the System page's Limits and the map. Sandboxes names the
file that stopped a preparation, and says a projects file the deployment names does not exist when it is absent. A
file that does not load is not a read that failed, so a live page's pill stays Live over it. Automations says a rule had 0 runs where
the run history was read, and "unknown" only where a side of it was not. A count of a trigger's runs, on Automations, on
the trigger's own page and on a project's page, is said as it is only where the history was read whole (the fleet's
newest 1,000 runs, when it holds fewer); otherwise it is "at least", and Automations says why in one line ("Counts and
spend are lower bounds: ..."). The three pages count the same runs for a trigger, each over its own window. A refused run's page says its host has no
live registry row, published no doctor result or has no queue listed where the hosts were read and that is so, and
"could not be read" only of what was not read. Where the registry answered before and does not now, it says "not
read this time: the host registry could not be read", and shows no beat's age for a row that is as last seen. In the
same case Fleet's pages say the machines are as they were last seen, and a venue no machine allowed then is
"none when the machines were last read", never plain "none". Fleet says the hosts could not
be read rather than that none is registered, and with Home it says the running jobs are not known rather than
that nothing is running; a schedule's stalls it did not read are "not known". When only some hosts' rows answered in
time, the pages say the host registry was read in part rather than that it could not be read: a host whose row did not
answer is as last seen, with no beat's age, and not counted as beating (a count of beating hosts is then "at least", or
"no host's beat was read" when none is), a host whose row answered empty is gone, a project's Job size is judged on the
hosts whose rows answered and says so, and what a missing row could change is not known: held money on a project and on
Spend, the budget split's agreement (never "All hosts agree"), which hosts serve a secret profile (another may), and
whether a queue a one-queue pause does not know belongs to such a host. Models says the waiting jobs and doctor's
proposals are not known rather than that there are none. Meanwhile a live page's pill says Not live (its tooltip says
the console could not read all it needs for the page), also when only a part was not read, on the pages that draw
that part: the host registry on Home, the System page, Fleet, its Jobs, a host's page, Set up and an operator's page of
a refused run; the running jobs on Home, the System page, Jobs and a host's page; the parked runs on
Home and in Needs you, whose list also stands on the host registry, the board's lanes and the other reads of Home's; and on each live page whatever a card there says could not be read: on Home the waiting
jobs, the failed jobs, the doctor results, the day's runs, the lanes of work, the week's spend, the roadmaps and a list of waiting jobs that was not read, or a look for
queues that did not finish; on the System page the waiting jobs, the doctor results, the always-on automations' status, the dollar counters, what the
soft hold refused, and a settings overlay, pause windows or scoped limits nobody could read; on Fleet the waiting jobs and the doctor results; on Jobs the waiting, the failed and the held jobs; on the System page, Fleet and Jobs, a
list of waiting jobs or a queue's paused flag that was not read, a look for queues that did not finish, a queue Valkey
answered with an error and schedules read in part; on Set up the doctor
results and a triggers file nobody could read; on a host's page the waiting jobs and the doctor results, the same of
its own queue and the shared one, and the run records of a host with no row; the run history or its last 24 hours on Runs; a run's record, transcript, inbox or chat, and
for a refused run its host's doctor results and the day's runs; the open shells or cleanup notices on Sandboxes, and
its configuration where a file of it could not be read; the answer rules in Needs you where the triggers file could not
be read, and a question's check that could not be made; on Tasks what its Needs you lane says was not read, on the board
with no filter, which is where that line is. A file that was read and does not load is said as that and
is not a read that failed. A page whose reads were cut short says Not live too. A viewer's page is judged by what a
viewer is drawn: a read that only an operator's cards say (the search for a run's child runs, a refused run's host and
queue) does not turn its pill. A list that is full is
not one that could not be read: with more open shells or cleanup notices than the 256 a list holds, or with an entry
that does not parse, the page says that and stays Live. The pill does not follow what a host published about itself as unreadable, or a host's capacity history,
which is read when the page loads. A page kept as last seen shows no number beside Tasks until it is read again.
Since 2026-11-21 (#962) the configuration pages follow it too: Secrets still lists the profiles and bundles the
settings overlay, the triggers file and the `.env` declare, read-only, and says what runs received and which hosts serve
a profile are not known; a trigger's page names its bundle from the files; Updates says a host Valkey did not answer for
is not known rather than pending or late, that the audit log (or a part of it) could not be read rather than that it
holds nothing, and that a canary's trigger is not known when the triggers file could not be read; and a count is "not
known", never 0, for a settings overlay, a triggers file or a staged-packages manifest that is there and could not be
read or does not load. New automation says "No forge is configured here." when the `.env` configures none.

A read that answered can still have left something out, and the pages say what (since 2026-11-24, #1037, #1036, #1064
and #986). Where the waiting jobs are a floor, every page that draws them says why, in one sentence: "Not every queue
could be found, so jobs waiting in a queue that was not asked may be missing here." when the look for queues did not
finish or the host registry was not read (a look that failed in an outage is made again 5 seconds later, so this ends
within a few seconds of Valkey answering again);
"A list of waiting jobs could not be read: pi-jobs (Valkey answered WRONGTYPE). Jobs waiting there may be missing
here." when a queue's list was not read; and "Not every waiting job was read, so jobs in line may be missing here."
when the read stopped at a bound of its own, which is no failed read and leaves the pill Live. The System page's In line,
the Timeline page, a host's jobs, Fleet's Jobs, a project's "in line (at least)", a trigger's
jobs in line and the Models page all follow it, and none says that nothing waits. A job whose queue's paused flag
could not be read is listed under "A free slot or a pause: the queue's paused flag could not be read", with the queue
and what Valkey answered: it waits, and which of the two it waits for is not known. A schedule list that was read in
part says "at least N schedules" (or "no schedule was read") and "Not every queue's schedules could be read, so more
may be registered."; a cron rule whose schedule is not in it has a next fire that is "not known", on Automations and on
its own page. A queue Valkey answered with an error is a row of Jobs' Queues that says so, and is named on the
System page (What each queue holds and Needs a look), and its host's page. A host whose row was not read is named with its row's key
and what Valkey answered, and with what that asks: a key that holds another kind of value, or a permission, stays
until someone puts it right, and a passing state may be gone at the next read. Such a host is drawn as it was last
seen if this console read it before; one it never read has no row, its own page says "Its row was not read", and Fleet
and Home say its own queue was not asked, so a job running there is not listed. A host that the read names
as none of the rows it missed has gone, and its page says so. A host's page says a running job "may be missing here"
only where its own row cannot say what runs on it; where the row names jobs that are not listed it counts them, and
where every one is listed it says nothing.

The pages that read the run history follow the same rule. Runs marks its project counts and settled spend "at least"
when part of the history could not be read, and says "No run matches." only when this host's run files were read and
the other hosts' runs were read too, or the fleet has no run mirror. A run's page says its live transcript could not
be read, not that it is no longer kept, and says the search for child runs was incomplete when it was, counting the
runs it queued as "at least". A project's page marks its run counts and spend "at least", does not say the project
has no retained run, and says its split is not known when the allocation could not be read. Budget split still shows
what the envelope file says and says the published split is not known. Money held with the hosts unread names no
number of jobs. Capacity counts the hosts the run records name and says so, shows a peak those records hold as theirs,
and says not known where they hold none. A Spend view that could not be put together shows one card saying so and no
figures; that takes a run record the console cannot fold, not an outage.
Spend's four views add up every machine's runs, and say when they hold this machine's alone or some are missing.

A change that timed out before it left the console is not made when Valkey returns. One that reached a Valkey which then
stopped answering may or may not have been made, and the confirm and its audit row say so. Adopting or undoing a package and
ending a sandbox shell say it too, and an End request that may still stand is taken back. With Valkey unreachable, Adopt and
Undo say that, not that someone changed the package. On a Valkey that stopped answering, the kill switch answers within about 6 seconds for a pause and 12 for a
resume (9 measured). Its preview does not wait on a Valkey the console already knows is silent (2026-11-25, #1072): when
the console's last read of the fleet got no answer, the preview reads nothing and says "Valkey did not answer the last read
of the fleet, so this preview did not wait for another", so a pause pressed on a page that could not read the fleet takes
only the confirm's time (5 seconds measured, 7 before), and a resume's preview there answers at once (9 seconds before). The first press after Valkey
stopped waits about 2 seconds for the preview's own read of the host registry, and says the same. On a Valkey that
answers, the preview waits up to 5 seconds for a pause's counts and 10 for a resume's, so one that answers each reply 100
to 200 ms late still lists every queue (it gave the list up at 2 seconds before). The `dispatch_pause` tool reads with a
reader of its own on each call, so it never knows beforehand: about 8 seconds on a stopped Valkey (16 while it previewed
twice). It names the
queues it knows are paused (or resumed), those not confirmed, whose pause or resume was sent and may or may not have been made, and those it
did not try, since a resume stops at the first queue that does not answer. It stops at no other: a resume goes on past a queue Valkey
refused or answered with an error, so one queue whose key holds the wrong type of value leaves no other queue paused. A queue whose pause or resume Valkey answered with an
error is read back and named with what it reads now ("answered with an error for pi-jobs (reads paused now)"): the error can come
after the queue already switched, so only a refusal made before the switch ran (an ACL that denies it, a read-only replica, a Valkey
still loading or busy) is called not paused. When Valkey answers that read with an error too (the queue's own record holding the
wrong type of value, say), the queue is named as answered with an error whose state could not be read, so it may have partly
applied; not confirmed is for a read that got no answer. The answer starts with those lists, the queues not known switched first and
the ones confirmed after them, then the Valkey they are on ("answered with an error for pi-jobs@hostb (its state could not be read,
so it may have partly applied); confirmed resumed: pi-jobs, pi-jobs@hosta, pi-jobs@hostc on redis://..."), so the audit row, which
keeps 200 characters of it, holds which queues were switched and which were not, whatever the Valkey's address. Then it says that
the kill switch did not reach every queue, and last what to do. For a queue Valkey answered with an error that is by the reply's
code, never "try again" for a cause that stays: "Valkey answers the resume of pi-jobs@hostb with WRONGTYPE: a key of that queue
holds another kind of value. Trying again does not change that: remove or repair that key, then resume that queue". The
`dispatch_pause` and `dispatch_resume` tools name the same queues in their refusal ("By queue: ..."), without the Valkey's address.
When the host registry or the look for queues could not be read whole, the list of queues it
switched may be short. The answer then starts by saying so, before the lists, so the audit row keeps it, and ends with what to do: other queues may exist and were not
paused. What to do depends on why the list is short. A read that got no answer, or host rows not read in time, wait on Valkey: pause the fleet again once Valkey answers. A read Valkey answered with an error does not: the answer names the key that was read (`host:live`, a host's row such as `host:h:hostw`, or the look for queues) and the code of the reply, and says what that code supports ([what an error reply's code means](service.md#what-an-error-replys-code-means)). For a key that holds another kind of value, or a permission this Valkey user lacks: "Valkey answers host:live with WRONGTYPE. Waiting does not change that: remove or repair that key, then pause again" (or "fix this Valkey user's ACL"; for `NOAUTH` and `WRONGPASS`, "fix the Valkey user and password"). For a Valkey that was busy or loading: "A later read may succeed: pause the fleet again". For any other code, to pause again once the list can be read whole, with no claim about waiting. When one read was answered with an error and another got no answer, it says both. The preview says the host registry could not be read whole on a line of its own, with what Valkey answered. It says so even when every queue it found was paused, then in the banner after "Paused everything", and the
audit log keeps it in a second row on the same ticket (for an agent's session one closed word: `queues-may-be-short`, or `queues-may-be-short-key` and `queues-may-be-short-permission` where the cause is one waiting does not end); the `/dispatch` panel and command, the agent tools (whose answer then carries `queuesShortLasting`, "key" or "permission", beside `queuesMayBeShort`) and `pi-dispatch pause` say it
too. A console started while Valkey does not answer knows only `pi-jobs`, so a pause also goes to this host's own queue,
`pi-jobs@<name>`, when the deployment's `.env` sets `PI_WORKER_NAME`, the name the worker service runs. None is added when the `.env`
names none or when the console's (or pi's) own environment sets another name, and the preview says why when the `.env` could not
be read or the names differ. It goes only to the deployment's Valkey: the `.env`'s `VALKEY_URL` when it and the environment's
differ, else the one the kill switch reaches (the environment's when the `.env` names none). A resume reaches it only once it
exists, and the pause's preview lists it by name and reads it only once it exists, so neither writes anything for it; a single
queue's preview of it before then says it does not exist yet and to pause the fleet to reach it. The restart banner says that
Pause everything and Resume everything take the name the `.env` holds now. A host without a name has no queue of its own, and the
projects and triggers files name no host. The previews of a failed job's and a
steer's actions say within 10 and 5 seconds that they could not read, and a stop of the console waits for the confirms it is still carrying out, takes no new one (it says it is stopping and nothing
was changed), and ends within about a second of the last of them, never later than 10, with its lock released. While Valkey stays down,
its log says each queue's error once a minute, and an outage after Valkey came back says it again at once.

A re-run, an answer to a parked run, a started run, Fire now and a zero touch grouping job do not wait on such a Valkey
either (2026-11-21, #961). Each connects its queue first, within 6 seconds, and says nothing was queued when it could not.
Once the job was sent, an answer that did not come back says the run "may or may not have been queued" (Fire now and a
canary: "A run may have been queued and one start of this hour was used", a canary's naming the canary; a started run:
"the run may or may not have been queued and one start of this hour was used", since 2026-11-23, #987) and to preview
it again first. An answer to a
parked run, a re-run of a forge run and a fork say that only once they started to send the job (2026-11-23, #987).
Before that nothing was queued, and the bar says why: Valkey could not be reached, with Try again, when the queue of
the host that owns an approval did not connect (it gets 6 seconds of its own, counted after the first queue connected
and the approval was read); "the approval request is no longer pending for this run" when that request ended, or
another took its place, since the preview; "the durable approval request could not be read" when its state could not
be read; and what the queue refused about the job when it could not be built. Every paid start (these, a re-run of any
kind, a started run, Fire now, a canary and a grouping job) says nothing was queued when its connection was closed
before it was ready: that Valkey could not be reached, or, where a start of the hour was already counted, that the
start was used. Each could say there that a run may have been queued. The same holds for a connection that closed right
after it was ready, before the job was sent (2026-11-25, #1072): its client refuses the job before anything leaves, so
the start says nothing was queued, and Fire now adds that the start was used and that this minute's fire is taken. A re-run that lands on the queue of the host
that owns an approval names that queue, so its Undo cancels the job where it is. No page lists
every waiting job: Runs lists a run only once it has ended, the System page names the first five waiting jobs of each reason
and Fleet counts them. So the next preview looks for a run like it and says when one is already queued or running, with
the job's id and when it was queued. Confirming then asks for another: the queue refuses it while it takes it as a
duplicate (a refused start or Fire now still uses a start of the hour), and queues a second run after that. A cron
trigger's next scheduled run is not counted as one. A grouping job's preview says when a grouping of the question is
marked pending: one is queued or running, an earlier request or its status write was not confirmed, or an earlier
grouping ended without recording a result. The mark stays until a grouping records a result or the question's record
expires, and confirming can pay for another classification. A start or a
Fire now whose count against the hour was sent and not answered says one start of the hour may have been used, and a
Fire now whose latch was lost says the minute may be taken. On a Valkey that refuses the connection a started run no
longer waits out a bound (2026-11-23, #987): its preview says "The dispatch_run hourly allowance could not be read.
Nothing was queued.", and its confirm says "the deployment's Valkey could not be reached, so nothing was changed; try
again", each at once, where the confirm took 5 seconds. Fire now and a canary stop at their first read, within half a
second: their preview says the deployment's queue could not be read, so it could not be previewed, and their confirm
that Valkey could not be reached. A re-run's preview says one of two things, by where its run is recorded: for a run
this host has no record of, after its read's 2.5 seconds, that the fleet's run mirror could not be read; for a run
recorded on this host, after about 3 seconds, "could not read the run or its job (nothing answers VALKEY_URL ...);
nothing was queued". An agent's re-run whose run was read and whose allowance then was not says the allowance sentence
too. A preview that could not read Valkey says
"the deployment's Valkey could not be reached, so nothing was changed; try again", with Try again: a zero touch
grouping or its Undo, dropping an answer draft, a sandbox End, prepare or pin, and a started run's allowance ("The
dispatch_run hourly allowance could not be read. Nothing was queued."). It said that the preview failed and that the
console's log had the reason, which is still what a preview says of anything else that goes wrong. Dropping an answer
draft whose drop was asked for and not answered says "The draft may or may not have been dropped" and to reload its
run page once Valkey answers; it said the change could not be made and that nothing was changed, though the drop
could land when Valkey answered again. The trigger page
checks Fire now when it loads, within 2.5 seconds, and says so when it could not. Adopt refuses when a host's applied state or a canary's facts could not be read,
and says a canary's result is not known when the recent runs could not be, instead of asking for a canary that may have
run. An envelope, a priorities plan or an allocation revert whose write was sent and not answered says it may or may not
have been made. One that Valkey stopped answering before it wrote anything says that Valkey could not be reached and
nothing was changed (2026-11-23, #987), and a revert stopped at its write answers after one 5 second wait, where it took
two. A plan or a revert whose connection was lost after it had written something else on the way (a first split, the
end of an expired plan, its lock) says may or may not too. An envelope's answer says first what to do: set `alloc:envelope:expected` back by hand if it holds the new digest
([Allocation](allocation.md#a-write-whose-answer-was-lost)). What such a write leaves is on the Budget split page,
under Other states: the expected key naming an envelope that is not this host's, for as long as the key holds that
digest, or an applied split with no row in the history, until a later change of the split writes its own row. That
second notice also goes once twenty newer rows that change no split have filled the history the page reads (with
nineteen it is still said), and the page may show a view up to about 30 seconds old. The next preview of an envelope
change says in one line what the key holds, at once even when Valkey refuses the connection.

A Valkey password changed in the deployment's `.env` needs no restart: the console's clients read it again each time they
connect, so after a rotation they read Valkey again at their next try, and so does a password a bad line kept from being
read at start, once the line is fixed. A password written into `VALKEY_URL` itself is part of that address. While the
`.env` is missing or cannot be read, the clients keep the password they have. After start they take a changed password
from the `.env` only while it names the Valkey they dial (the default one when it names none), also when your shell
exports `VALKEY_URL`, so a password that comes with another `VALKEY_URL` never reaches the Valkey they stay on. One Valkey
written two ways counts as one where only the scheme (`valkey://`), a database path or a trailing `/` differs; `localhost`
and `127.0.0.1` count as two. When a changed password is held back that way, the banner names `VALKEY_PASSWORD`, and a
restart picks it up, and the banner clears once the file gives the held password again or names the Valkey the clients
dial. At start, as before, a client takes the `.env`'s password for any loopback address, also one your shell names and
the file does not.

A restart of the console is still what picks up a changed `VALKEY_URL`, a database number Valkey refused, and every other
value it read from the `.env` at start, those a bad line kept from being read included. The console says so. Every page,
and every error page that shows the navigation bar, carries a banner, "This console needs a restart", for operators and
viewers alike. It names the settings that changed but never their values, and a refused database by its number. A path
written another way that names the same file is not a change. The console's log says the same once, and says again when it
is over (a change put back). One exception: Pause everything and Resume everything read `VALKEY_URL` and `PI_WORKER_NAME` from the `.env` each
time you use them, so they already act on the Valkey and this host's queue it names now while everything else still reads
the old values, and the banner says so.

When the `.env` is gone since the console started, or cannot be read now in a way it could at start (a line for
`VALKEY_PASSWORD` included), the banner asks you to fix it before restarting, since a console started then would run
without what it cannot read. A console started with no `.env` shows no such banner. A bad line the console started with
that has only moved, say below a new comment, is not news. A blank path line counts as no line where the console reads
it that way (`PI_LOGS_DIR=` means the default folder, as no line does), and as a change of its own where it does not
(`PI_TRIGGERS_FILE=` names no triggers file, where no line names `triggers.json`). A page looks again when what it last
saw is more than 5 seconds old, and the console looks once a minute with no page open.

One rule holds on every card: a whole count, an empty sentence ("The settings overlay sets no cap.", "nothing is
waiting", "No run has settled any spend today.") or All clear is shown only over what the console read in full. When a
read failed, or stopped short, the card says that in a sentence of its own instead, rather than showing nothing as if
nothing were there.

Home's Needs you and its day's spend:

- **Needs you**: the questions (parked runs nobody has answered) and the things to fix (failed jobs the
  queue still keeps, and hosts in the registry whose last doctor run has a failing check; a host gone from the
  registry is not counted, since its doctor result outlives it by days; and the waits only you can clear: a
  subscription used up with no known reset and no trial granted for six hours or more, so its automatic retest, where it
  has one, did not clear it (counted from when it was first found used up, which the worker publishes from this release
  on, or from a retest or trial claimed since, which may still be running; over an older worker it is not shown), a
  subscription whose sign-in must be renewed (or whose renewal is uncertain), and a wait check that answered
  unreadably three times in a row, each with how many jobs wait on it and a link to where it is changed; a wait that
  clears by itself stays under the System page's In line), then up to five of them, the most urgent first (Blocking, then High, then the
  oldest), each drawn as the Needs you item ([The Needs you item](#the-needs-you-item)), with its
  project (where a run record the console read names one; a line says so once when a row has none), its reference and
  its way on: on a console that takes changes a question is answered from the item, or its **Answer** opens its task
  beside the board, which takes every answer ([Needs you](#needs-you)), and a failed job's **Retry** puts it back
  in the queue and can cost money ([Actions](#actions)); a viewer's question has no control, and on a read-only console
  it says where its choices are made; a failed job's **Open the run** goes to its run's page, and a failing host's
  **Open the machine** to Fleet. A resident that needs a person is to fix too, one row per need: stopped in a
  crash loop, refused or stopped after an exit 2; running with its egress grant lost, with what it reaches meanwhile (no
  host, or more than its own hosts where the proxy stayed on its network), or unconfirmed, since no check has read its
  egress proxy for more than a minute, two of its worker's checks (its page says so from the first check that could
  not); or held under a worker name two workers carry, with "give each host its own `PI_WORKER_NAME`". For an operator
  on a console that takes changes its row offers **Resume** over a crash loop's or an exit 2's stored pause (the
  residents page's own action, through its preview, which refuses while the kill switch holds it) beside **Open its
  page**, and **Open its page** otherwise ([Residents](residents.md#in-the-console)); an egress fact is not
  counted from a status that is only what its worker last said, and a spent hold, which Needs a look on the Always on
  tab names, is not counted. Past five it says how many of how many ("5 of 8"), with **All on Tasks** ([Tasks'
  Needs you](#needs-you)) and Fleet where something to fix is not shown; the line under Home's heading counts both. A question that a queued or running job is already answering is not counted: a line says
  how many more are being answered now. Under them, the last 24 hours: "Last 24 hours: 2 failed and 9 refused, not
  counting runs an operator cancelled.", each count linked to those runs on the runs list, and "at least" when the run
  history the console read does not reach back a day; when that history holds neither, the line says so ("Last 24
  hours: no failed or refused run among the runs read, but the run history read does not reach back a day."), since
  it is why the card is not All clear.

  A failed job whose work has been done since is not to fix. That is one where a later run of the same work completed
  after it failed: the next run of the same cron trigger (scheduled or run by hand), or a run of the same issue or pull
  request with the same flow. The card leaves it out of the count, the rows and the line under the title, and says how
  many it left out ("2 failed jobs are not counted: the same work ran again later and completed. Fleet still lists
  them."). The console decides this from the run records, and looks back as far as the failure, however many runs
  came after. When they cannot settle it (the failed job's own record or the later run is gone or could not be read, or it
  was a `run --task` job), the job is still to fix. Nothing is removed
  from the queue: the job stays until it expires or you remove it, and the last-24-hours line still counts it, since
  that line is what happened that day. A durable run that was lost and could not be continued (`recovery-cap`,
  `recovery-checkpoint-absent`, `recovery-unsafe-extensions`) counts as failed, as the console calls it, though its
  record says `policy` ([durable-runs.md](durable-runs.md)).

  **Needs you asks once about the latest failure of the same work.** It waits while another job is running or
  in line for that work. A future scheduled run does not count as a replacement. A schedule is identified by its
  ID, including jobs fired by hand or by a roadmap. For forge jobs the repository, forge, issue or pull request
  number and flow must match. A review of an issue cannot stand in for the work of fixing it.
  Needs you also leaves out retries of a switched-off automation and automatic follow-ups that the project or
  automation has turned off or left in shadow mode. It gives the count and reason with a link to Fleet's Jobs. When
  that work stops or you turn the automation back on, the retry can appear again. If the console cannot tell
  whether a retry belongs to the same work, it keeps the request. A failure missing from the run records opens
  the failed list of Fleet's Jobs. These rules change no job, question or approval.

  A number is a whole count, and 0 means none, only when everything behind it was read: the questions need the parked
  runs, and "to fix" the failed jobs, the doctor results and the host registry. When one could not be read, the card
  says which in a line of its own, and the number says what was read as a floor ("1 or more to fix") or, with nothing
  read, a dash beside "questions: not known", never a 0. When the host registry could not be read, no host's failing
  doctor is counted (the console then shows the hosts as last seen, and one may have left since), and the card says "The
  host registry could not be read, so failing doctors are not counted.", adding that whether a worker is online is not
  known when the queue sees no worker connected either. The card shows its single "0 nothing needs you" only when all
  four were read, a worker is online and nothing is to answer or fix, and says All clear ("No questions, failures or
  refusals in the last 24 hours.") only when, beyond that, the last 24 hours were read back a whole day with no failed
  and no refused run: the same rule as the line under the title, so the two never disagree. With no worker online it
  says so, and is never All clear: nothing in line runs until a worker starts.
- **The day's spend** (Home's Last 7 days on Today, and its health line): the deployment's day window, spent and held, against its cap and as a percentage of it; with no day
  cap, or when that window's counter could not be read, the spend settled today (the bars' sum); with neither read, a
  dash beside "not known". Under it a bar for each UTC hour so far, that hour's settled spend from the run records
  (the hours under the bars are UTC, each hour's amount on hover), and a line that says what the bars are and where the number comes from
  ("The number is the day window's spent and held.", or "The number is their sum."), with how many of today's runs
  carry no settled amount; when no hour has settled anything, "No run has settled any spend today.", but only when
  every run record of today was read. When the run records were not all read the card says "Not every run record of
  today was read, so these hours may be missing spend.", and when the dollar counters could not be read, it says that
  too.

**Always on** (issue #1168) sits under the two cards wherever the triggers file declares a resident: one chip per
resident, a link to its page, with its state as a dot and a word, how many questions it asks on its living page where it
waits on a person, one line and its host. For an operator the line is its living page's summary where it runs and its
card on the Always on tab shows that; otherwise, and for a viewer and an agent always, it is the sentence of its state
that card says, never the page's words. Those waiting on a person come first, then those with a problem in the order
Needs you names them (a crash loop, a refusal, an exit 2, egress lost or unconfirmed, a shared worker name), then the
rest by name; six at most, then "+1 in Always on" (or however many more), a link to the Always on tab. With no resident
in the triggers file the card is not drawn; the [Assistant](fleet-chat.md) is never one of its chips and never counted
(issue #1292: it is the console's own helper, and its state is in the chat's header and under Settings), so a triggers
file whose only resident is the Assistant draws no card either; on a first run (no run yet, and no worker running or no trigger) it is drawn
under the checklist, since a resident needs no trigger and no job. A chip Valkey did not read says Not known, said once
under the chips; a triggers file that could not be read, or does not load, says which residents there are is not known;
and when the parked questions could not be read no chip shows a count, and the card says so. On a phone the chips stand
one per row.

Home's Coming up holds each project's Now, Pinned its pins and What pi did the agent's writes today; the [run timeline](#the-run-timeline) is a page of its own, opened from Coming up's Timeline link and the day's spend. The
System page has [the limits, the machines and what waits](#system).

Fleet's Jobs judges the queue as the System page does: with no worker online its Pause everything card is never green, even when
nothing is paused ("not paused, but no worker is online").

Below 1,200 pixels (about 1,450 with the sidebar beside the page) the two columns stand one under the other; on a
phone everything is one column, Needs you first.

**What a viewer sees.** The same cards, numbers and ids, with no button that changes something and no command to copy; a
row of Needs you opens its run's page or Fleet. Nobody reads a failed job's own text on Home: its row is its id. An operator
on a read-only console reads all of that, and gets no button either.

### System

System, at `/system`, is how the factory runs, for when something is wrong or you want the machinery (issues #1360 and #1714, the
WorkSystemCalm card). The line under its title says it: "Running, with 1 problem." It says Paused, or that nothing runs because no worker
is online, and never Running while a pause for everything is on or the pause windows were not read. Then, in order:

- **Paused**, only while it is true: why nothing new starts, or which part is off ("Part paused: 2 host queues"), what still runs and what
  waits, with **Resume everything** where a person paused it. A [pause window](pause-windows.md) for everything (`"*"`) says until when: it
  holds new jobs on a repository or a folder, also one a person starts or starts again, and a dispatcher's decisions and steps. It also
  holds councils, a merge grant's reviews, the grouping of questions and paid model checks. It stops no running job and no always-on
  automation. What was not read is said here too, as not known, never as 0.
- **Needs a look**: every problem, what it stops, and its way out: a host whose doctor fails, a sign-in to renew, a wait check
  that answers unreadably, an always-on automation that needs a person. They are the problems Home's health line counts, from
  one list, so the two never differ. Under them, what was not read, by name. It also says when the beats look stale while the queue
  still sees its workers connected (a clock that is out). A fault that is mended keeps its line until you have seen it, with a green mark:
  since when it works again, how much work it had refused, and **Run it again** where that work can run once more. It counts as no
  problem. With nothing wrong, nothing unread and nothing mended since, it is not there.
- **In line**: the first jobs that wait to start, each with why, and its one button. The line under them opens every reason
  ([In line](#in-line)) and what each queue holds.
- **Limits**: a bar for each cap ([below](#limits-on-the-system-page)).
- **Machines**: each with its slots as squares (running, held, free), how many are free, and a mark where something is wrong with it. One
  that [does not answer](multi-host.md#a-machine-that-does-not-answer) is not drawn and not counted, and one line says so. A
  host's slots are not known, with none drawn free, while the registry could not be read ("as last seen"), when it has not checked in
  within the last minute ("not beating"), when its list of running jobs could not be read, or when not every job on it is listed.
- **Next**: the pauses that are on, the next pause window, the next schedules, and how many are overdue.
- **The rest of it**: Health, queues and pauses; what each queue holds; Locks; Kept sandboxes; Network; Subscriptions.

**Health, queues and pauses** has each host's venues, its last beat, its slots, its last doctor result in one line (the first failing
check and how old the result is, how many warn, or how many pass), its own queue, and **Pause** or **Resume** of that queue. A host whose
clock is more than 30 seconds out gets a line that says by how much, against how long ago Valkey last refreshed its row, which needs neither
host's clock ([multi-host.md](multi-host.md)); so does one whose registry row has no expiry, which doctor or a restart of its worker clears.

**Pause everything**, at the title, is the kill switch, as on Fleet: nothing new starts, on any machine or from any automation, and running
jobs keep running. With part of it paused, or a queue's state not read, **Resume everything** stands there too. Each shows its preview
first. When the page could not read the deployment at all, both still stand there: the one change a page that read nothing offers.

A name wraps inside its card however long it is, so a 64-character host name, the longest a worker can have, fits a phone.
A fold you opened stays open while the page updates itself. **A viewer** reads the same counts, reasons and limits, with no
button; why a job waits is said in the worker's own words for both roles, while a wait check's profiles and last answers are an
operator's. **On a read-only console** an operator sees no button and the page says so.

A link to an old card by its anchor lands on what took its part: `#p-active` on Machines, `#p-hosts` on Health, queues and pauses, `#p-waiting` and
`#p-waitlists` on everything in line, `#p-caps` on every limit.

#### Limits on the System page

A limit's bar says what is used and its cap, and stops short of full until the cap is reached. The deployment's dollars and
jobs for today and this week stand first, with every limit that is full or past the soft hold. The link
beside the title, **All** with their number, has every one: the month, the tokens, each project's and model's dollars, and the job counts a repository, a folder or a project has of
its own ([scoped limits](scoped-limits.md)). A folder is named by its last part. On the deployment's job counts a line marks
the soft hold, the settings overlay's `softHoldPct`: from there the worker refuses new starts and nothing is spent, and the
panel says how many it refused today, linked to those runs. None of them waits in line. Dollar and token caps, and a scope's
own counts, refuse at the cap. Days, weeks (Monday to Sunday) and months are UTC, as the budget counts them.

Each source is read on its own, and one that could not be read is said in a sentence, with its limits not drawn: the settings
overlay (which holds the job and token caps and the soft hold), the counters, the dollar windows, and the scoped limits file.
"The settings overlay sets no cap." stands only where nothing went unread; it names the overlay because a cap the worker takes
from its own environment (`PI_DAILY_CAP` and the rest) is in nothing the console reads. Under the limits, the plans you are
signed in to and how much of each is used.

### The search

The top line of every page has one field, **Search tasks, projects, runs** (issue #1449). It works without JavaScript, and it opens a page
rather than a list of its own:

| You type | It opens |
|---|---|
| A run's id, whole (`gh-2f6a...`) | That run |
| A project's id or its name | That project |
| A task: `acme/web#12`, `web#12`, or `12` or `#12` where one task has that number | That task |
| Anything else | Tasks as a list, left to what your words find |

A task's number is its issue's or its pull request's. A number that is a task's opens the task, also where a project or a run is named the
same; one that several tasks have, or while some lanes could not be read, opens the list.

**On Tasks** the same search stands before the filters, so it works on a phone too, and stays while you change them (`?q=`). It finds
every task on the board, those that ended in the last 24 hours included, by number or by the words of its title, in any order and in any
case. Under the filters a line leads to the projects whose id or name has your words and to [Runs](#finding-runs) with the same words, where Runs
takes them. Words are at most 200 characters.

A title is text a stranger may have written, so only an operator's search reads titles. A viewer finds a task by its number, a project by
its id or name and a run by its id, and the page says that it searches numbers alone, whatever was typed. If the titles could not be read
the page says that too, and searches the numbers.

### Tasks

Tasks, at `/tasks`, is what needs you, with the first request open, and under it every task pi works on across the projects, by
where it stands (issue #1706, the WorkTasksCalm card). One row of tabs has **Board**, **[Needs you](#needs-you)**, **List** and
**Timeline** ([every project's timeline](roadmaps.md)).

**What narrows it** stands under the tabs, and narrows the board and Needs you alike: one project or all, one [goal](goals.md) with everything
that helps it, all goals or no goal, and on the board and the list **Everyone / pi / People** (a pull request a person opened). The
[search](#the-search) of this page narrows both while you type, by number or title; Enter keeps the words in the address. Every choice is in the address.

**The board** has a lane for each place a task can be, but for Needs you, which stands over it: In line, Working, In review and Ready to merge, and
Done flat under them ([which lane](work.md#lanes)). A card is one press: its project, a few words on what is so now, its title for an operator
([where titles come from](work.md#what-the-record-holds)) and else its number, its goal, and how far it is. Its number is on hover.

- **In line**: what it waits for, in the words [In line](#in-line) uses. A dated task and one held on a check have **Start now**
  ([what it skips](#starting-a-held-job-now)). A red pull request that goes back to pi is here too, with what for and what it waits for: "Goes
  back to pi for 2 failed checks on PR #167, once its other checks end", or "once mini2 runs again" where the machine it was placed
  on is gone ([which machine runs it](triggers.md#which-machine-runs-it)).
- **Working**: how long, what pi says it does, and how far it is as a thin bar, by the steps of a skill that
  [declares them](workflows.md#say-what-a-skills-steps-are) or by its phases. A [follow-up](follow-ups.md) says what it went back for and which
  round it is: "Fixing 2 failed checks on PR #167", or "the last round".
- **In review**: what its pull request waits for or what is wrong with it: "checks running", "checks failed", "its review is next", "review pending",
  "changes requested". Its task has the numbers and an operator's findings.
- **Ready to merge**: why it is, and **Merge on GitHub** (or its forge), which opens the pull request there. pi-dispatch merges nothing from
  this page. A task its merge gate is about to merge says so.
- **Done**: what merged or closed in the last 24 hours, the newest first.

A lane draws its first cards, the longest waiting first (Done the newest first), and says how many more there are; **more** draws up to forty, and a project or a goal
shows past that. On a phone each lane folds to its name and its number, and Working is open. The board keeps your place: an update leaves the page where you scrolled it.

**A card at work** says [about when it is done](work.md#about-when-a-task-is-done), "done in 2h" or "later than usual", or how long it runs where that is not known.

**On the board, by goal** has one bar for each goal in the colours of the lanes, five goals at most, and one for the tasks with no goal. Press a
goal to see its tasks alone. A viewer has no goals here, since a goal's name is a person's words.

**A change in several repositories** (issue #1319) is one card: how many parts, how many are ready, and which of its parts needs you. It stands in the lane of its slowest part that needs nobody,
and in Done once nothing is left. Each part that asks something is a request of its own in Needs you. What makes tasks one change is in
[merge grants](merge-grant.md#merging-a-change-in-several-repositories-together). The parts, in the order they merge, are on the page of each of its tasks,
and the [Projects list](#the-projects-list) lists the open ones. Where pi-dispatch could not read which tasks belong together, the page says so.

**List** is every task as a row, those that need you among them, each with what it asks and its buttons.

**A task beside the board.** A card opens its task on the right (`?open=<item>`), with no script needed: what happens now, the steps of its skill, done, now and next,
the last lines of what happened, and its buttons: **Message pi** (to [its run's chat](#steering-a-running-job)), **Cancel** or **Start now** or its merge, and **Open the task**, which opens
[its own page](#a-tasks-page) with all the rest. A task that needs you opens in Needs you instead. On a phone it stands under the board. Cancel and Start now move the task within a second or two.

A viewer sees the same lanes, counts, references, pi-dispatch's own facts, times and amounts: no title, nothing pi
wrote, no question's words and no buttons. On a read-only console nobody has a button. A part that could not be read
is said above the board, and a lane then may hold more; a board that could not be read at all says so, never an empty
one.

A task pi works on whose issue closed meanwhile says so on its card and on its page: the attempt runs on unless a person
cancels it, with **Cancel** beside the words. A job asked for after the close, such as the deploy test labelled on a
merged pull request, was asked for the closed item and is not called that, and nor is a close trigger's own job (#1514).
What counts is when the job was asked for, its queue time, at least five seconds past the close, and never when its
current attempt began. A retry keeps its first queue time, and a recovery after a host stopped is judged by its first
run's (a recovery queued before issue #811 gave it that time has none, and is always called that). The continuation of a run a person
answered here in the console is always called that; one answered by a comment on the forge (an `/approve`, or a reply
to a parked run) is judged by the comment's queue time. Where either time is not known, it is called that.
Two limits. A job the poller made has the time the poller saw its event as its queue time, up to one poll (60 seconds
by default) after the event, so a label added just before a close can read as asked after it and the words not show.
On GitLab and Azure DevOps a pull request's close time is the time a look saw it, and an issue's state is not read: a
job asked for between the real merge and the next look is called that although it was asked after the merge, the words
may come a look late, and never for an issue.

### Needs you

Needs you is everything that waits for a person: over the board on Tasks, and on a tab of its own at `/parked`, which has all of it (issue #1706, the
WorkTasksCalm card). At the left is the list, and beside it the request that is open, [in full](#a-request-in-full). The most urgent is open first, and a press on another
opens that one; which one is open is in the address (`?pick=`), so a link opens it. Home draws the first three of the same list.

The list has two parts, so what takes a moment doesn't hide what takes thought:

- **Your attention**: a question, an approval, a [To do](questions.md#a-to-do), a change to a protected file, a roadmap's request, or a task that can't go on by itself. Each has its question, its
  project, how long it waits, what it holds up, and how many pictures it shows.
- **One press**: what one button settles, with that button on its line: a failed job, a machine, a sign-in, an automation that stopped, or [one fault that several runs stopped for](#one-fault-one-request).

What holds up the most [goals](goals.md) is first, then what is Blocking, then High, then what has waited longest. A question has waited since it opened under its key (its
first ask, or the ask that opened it again after an answer), and keeps its place when it is asked again: an automation that is always on asks again when it rewords a question, and a
run asks again when its issue or pull request already has the same question open.

**A goal waits** has a line for each project whose roadmap asks for a [decision](roadmaps.md#what-a-goal-waits-for). Open it to read why it is asked, what each choice does, what pi suggests
and what it unblocks, and to decide there. The same decisions are on the [goal's own page](goals.md). They are not in the count.

**Not yours yet** is what a [council](council.md) still votes on, which is in no count either.

#### The three kinds

Each request is one of three (issue #1573):

- **Decide**: pi waits for your word. A question, an approval, a raise of a limit, a roadmap's request, a merge left to you, or [how a task should end](#how-a-task-ends).
- **Do**: something only a person can do or fix. A To do, a failed job, a machine, a sign-in, a setup problem, or checks that nothing goes back for.
- **Approve a change**: a job proposes [a change to a protected file](merge-grant.md#changes-to-protected-files).

The three add up to the one count that the sidebar, search, Home, Tasks, the Assistant and `/api/state` show. The request that is open and a row of Tasks as a list say the kind.

**A task that only waits for a test is not here** ([a test nobody ran](follow-ups.md#a-test-nobody-ran)). One line under the list says how many there are.

**What is on it.** A question a run asked; an approval; a question of an automation that is always on, in its own words;
a [roadmap](roadmaps.md) that waits for a person, with the move it asks for or the proposal to apply; a failed job; a
machine whose doctor fails; an automation that stopped; a subscription to sign in to again, or used up past its retest; a
wait check nobody can read; [one fault that several runs stopped for](#one-fault-one-request); and what the board's Needs you lane holds that nobody asked: a run
[the setup](work.md#lanes) refused, a task that asks [how it should end](#how-a-task-ends) or that its last round left to you, [follow-ups that stopped](#a-task-whose-follow-ups-stopped), failed checks, a pull request
that no longer merges, and a merge left to a person. A failed job whose task the setup refused is one row, with its Retry and
why, and a task pi asks about is one row too: the question's, which says what went wrong on its pull request meanwhile.

#### One fault, one request

When several runs in a row stop for the same thing, such as a machine's network or a refused key, the worker holds the jobs that would stop
too and tries by itself ([how](reasons.md#what-happens-when-several-runs-stop-for-one-fault), #1580). The console then shows **one** request, however many
tasks wait. It is of the kind Do, it is blocking, and Home counts it as one problem.

Its page is that one request. It has a picture, one line for each machine or provider: green is a run that completed, red one that stopped for this fault, and a ring
is a try. Under it stand **what changed just before**, which is the changes in this console's [audit log](#the-audit-log) between the last run that got
through and the first that stopped, the words the last run got, and what happened since, with each try. A change made by hand in a file is in no log, and the
page says so. The picture is drawn from the runs the worker remembers for its faults, so a long fault can miss its oldest.

Pick one answer and press **Preview it**:

| Answer | What it does |
|---|---|
| Try one job now | The first job in line runs now, for real and under its own limits. The others wait for how it ends |
| Run the doctor | Runs `pi-dispatch doctor` on that machine. What it finds leads the request, with the button that mends it where there is one |
| Let all of them go on | Everything that waits for the fault goes on, the oldest first. If the fault is still there, the next stopped runs in a row hold them again |

**If you do nothing** says when pi-dispatch tries again by itself and what the stopped runs and the tries cost. Under the request are the tasks that wait, in
their order, what happens when a job gets through, and the three numbers of [when it steps in](reasons.md#what-happens-when-several-runs-stop-for-one-fault). **The rest of it** says
which fault stops what, where else it shows, and has the form that changes those numbers.

You need none of them once it is mended: the next try gets through, every task goes on, and the request closes. Home then says that it
works again, until you have seen it there or on System, and the request's page lists the tasks it had stopped, each the way to its own page.

A viewer reads that tasks wait and for what kind of fault, not which machine or key it is, what was said, or what changed. An agent token
and the Assistant read the kind, the times and the counts, and have none of the buttons.

**A request stays on it for as long as it waits**, also once the run that asked has left the run history. Its row then has what is
still known: the item, its project, the run's id, when it asked and what it asked. No answer can be sent from the console, since
pi goes on from that run's record. A reply on its issue or pull request still decides it, for as long as pi's saved conversation is kept
([`PI_SESSIONS_TTL_DAYS`](sessions.md), 14 days unless you set it); after that nothing can answer it, and the row says so. Until it ends
no other run on the task starts, so an approval has **End this request** and a question, on its task, **Withdraw the question**. The
console says this only where it read the run's own record, on this machine and in the fleet's mirror, and neither holds it: a run past
the newest the list shows is answered as any other, one asked in the last ten minutes or whose record could not be read is never
called gone.

**A [To do](questions.md#a-to-do)** is something a person does outside pi-dispatch. Open, it has its steps to tick, the day it is needed by, what it costs outside, and the
[report](#a-to-do-on-its-task). One somebody holds until a day is not on the list before that day: its task is In line with the day, and a
line under the list counts it.

**A question that waits its turn** stays on the list and in the count. Where an approval or a change to a protected file on the same task comes first, it
says so and takes no answer yet; [why](merge-grant.md#changes-to-protected-files).

The tab draws 20 rows at a time, with **More urgent** and **Less urgent** under them; over the board stand the first seven, four of One press, and how many more
there are. A question a run is already answering is not on the list: **Answered, and in line** names it, with who answered and **Undo** while no worker took it. A line says how many more open
questions the console did not read, and one for each read that failed; the count is then "at least", and an empty list never says that
nothing needs you unless every part of it was read, the projects file among them: which projects keep a roadmap is in it.

On a phone the list comes first and the request under it, up to why pi suggests what it does. What pi found, what it holds up and what happened are one line that opens.

A viewer, and an agent's page, see each row's mark, reference, kind, priority, how many tasks it holds up, how many pictures it shows and its wait: no
title, no words and no button. On a request's own page they also see each goal it holds up, by its day and never by its name. A read-only console keeps each ask, an always-on automation's among them, and offers no choice.

**With the council**, on the tab, lists the requests a project's [council](council.md) has now: each with its votes so far ("Round 1: 2 of 3 voted, 40s of
5m"), the way to [the council's own page](#a-projects-council) and **Decide now**, which gives the request to you and stops the council's job;
the votes so far stay as advice. The press waits up to 10 seconds for a worker to stop it and says so; the banner after it names who
has the request now and opens it. These are in no count, since they are not a person's yet. A council that has not started keeps a request there for 10 minutes at most, and one that votes until 15 minutes
past its own end: after that the request is yours again, whatever the council does.

**Settled by the council** has a line for each project: how many its council settled in 7 days, how many of those in shadow, where the choice stayed a person's, and how many a person
said no to. It opens the council's page, where each has its votes, its run and what a person then chose. While the projects file does not load, what was
settled is not known.

A council you [let decide](council.md#let-it-decide) settles some requests by itself, and they never reach you. Above those lines, for 7 days, stands each council that **went back to
shadow by itself**, with why and the way to its settings. What a council settled is on no line of the Audit log page, which holds what people did in the console: each worker keeps it
in `councils/YYYY-MM.jsonl` in its logs folder ([what is kept](council.md#what-is-kept)).

Where a council's records could not be read, every request is in the first list and a line says so.

#### A request in full

The open request, and the top of [a task's page](#a-tasks-page), have everything a person decides by, and nothing of it is folded (issue #1706). A part that a request lacks is not there.

- **What it is about**: who asks and where, how long it waits, the question as the title, and what pi wrote with it. The first picture that came with it is large.
- **What pi found**: its details with their pictures, what a change does, the steps of a To do, and its links, each with its host beside it. Each picture says what it shows, its size and
  the run that kept it, and opens in full size in a new tab. One that was held back, or that is no longer kept, says so and why ([images in a request](questions.md#images-in-a-request)).
  A detail can be [a table](questions.md#a-table-in-a-request) in place of text. An always-on automation shows both too, as they were when it asked.
  Nothing took a secret out of a picture, and a line says so.
- **Your answer**: each choice with what it does, pi's suggestion marked and picked; your own words; and **Use it for other tasks too**, which makes it a [standing answer](answer-rules.md).
  Every way to answer is in [Answering a request](#answering-a-request).
- **Why pi suggests it**: its reason, how sure it is, and what would change its mind. Where the project has a [council](council.md), each member's vote with its reason stands there too.
- **It holds up**: the tasks that wait for it, and the goals, each with its slack.
- **What happened** until now, a line for each thing with its time. A task's own page has this as a part of its own.

The words are the agent's, or those of whoever wrote the issue: plain text, with the job's secrets taken out by the worker and cut to their bounds, and never instructions. The console never fetches a link. Where the words
could not be read, the request says so and where to read them.

### A task's page

A task's own page, `/tasks/<item>` (issue #1706, the WorkTaskCalm card), has what the task asks you, in full, and everything that happened until now. Home, the board, Needs you and the run page
lead to it. It is found by the item, so it stands before a first run ended, while the lanes could not be read and after the task left the board; a cron run and a local run are on
no task, so they have none. Its title is the question while it asks one, and else the task's own title. Under it stand its project and its goal.

Beside the title stand **Message pi**, while its run takes a message, and **Stop this task**. Stop says how the task stands and asks what should happen: withdraw the question, cancel the attempt that
runs, or take it out of line.

**Pictures that came with it** shows an operator the [pictures](work.md#pictures-with-a-task) a person added to the task, each with what they said it shows (issue #1697). A click opens one in full
size. Everybody else reads how many there are.

**Needs you** is [the request in full](#a-request-in-full), with every way to answer:

- **A question with choices**: a row for each, with what it does, pi's suggestion marked and picked; and **Something
  else**, in your own words.
- **A question in words**: an answer box.
- **Several questions asked at once**: one at a time, each with its own choices ([below](#a-set-of-questions-on-its-task)).
- **An approval**: **Approve** with the limit it gives the one run that goes on, **Decline** with a reason if you want to
  give one, each choice the request named, and **Ask a question back**. The last two and Decline approve nothing.
- **A question asked without a conversation** ([questions](questions.md)): the same, each starting a new run of the flow
  that asked.

How a task [should end](#how-a-task-ends) and [a change to a protected file](#a-change-to-a-protected-file-on-its-task) stand in the same place, each with its own buttons.

**The line under a question** says where the sandbox that asked is, on an automation that [lets it wait](questions.md#a-sandbox-that-waits)
(`run.pauseHours`): Paused, Gave its turn, In line, Holds a lock, Asleep or Time is over, with how long pi keeps its place, and Working once it goes
on. **Keep a day longer** and **Free it now** are beside it for as long as it waits; one that holds a lock can only be freed. A viewer reads the line and has no button. The preview of an answer says which of
the two happens: the same run goes on where it stopped, or a new run starts. A question that never waited says why, where its automation asks for it.

**Its council.** A council in advise mode marks the choice it advises, and pi's own suggestion stays with its reason. One in shadow marks nothing. A request a member flagged says **Flagged by the council**, and nothing of
it is picked. Nothing is picked before you are where neither suggests anything. **Send answer**, or **Decide** on an approval, opens the [preview](#answering-a-parked-run), and only its button sends.

**What an answer rule drafted** stands above the form with its sources, why it might draft it and which run wrote it:
**Open the draft** fills the answer, **Answer myself** leaves it aside, **Drop the draft** removes it, **Don't draft
these** opens the [rule](answer-rules.md), and *Keep it as a standing answer* opens that answer's own preview after the
send. A draft that was not made says why. A question that cannot be answered here says why and where
to answer it. An approval whose automation changed or moved since pi asked takes no decision, here or on the forge: the page says so, and
**End this request** stands in place of every answer ([below](#answering-a-request)). So it does on an approval whose run has
left the run history, which a reply on its item can still decide while pi's saved conversation is kept.

**Once it is answered** the question stays to be read, and in place of the form the page says your answer (the choice, the
raise, or your first words), who sent it, its audit row and where its run is: in line, with **Withdraw**
([below](#answering-a-parked-run)); started, where pi has the answer and there is no undo; or taken and waiting again, with
what it waits for. An answer that decides nothing, since the deadline passed first or another was taken first, says that. An answer given
through the [Assistant](fleet-chat.md#answering-for-you) says who confirmed it, to operators only. An answer given on the
forge says which run takes it.

**When is it done?** has [where the task is](#where-a-task-is) in five steps, [Done means](#when-a-task-is-done) under them, and beside them [about when it is done](work.md#about-when-a-task-is-done), the rounds it used, its cost against its limit, and its place on the roadmap. Once it is done this part leads with [when that was, who merged it and what proved each line](work.md#a-task-that-is-done).

**What happened** is the story, oldest first. It begins with who opened the task and who replied, each with a first sentence, which [only an operator reads](work.md#what-the-record-holds), and with what picked it up. A long one keeps its first line and says how many are left out. Then a line for each thing that happened, with its time and what came of it, who answered, and for a To do who ordered it, gave it another day and reported it. While pi works, its own steps are the last
lines. **Transcript** opens the run. Beside it **So far** says how long pi worked and how long it waited for a person, from its runs and its answers, and for an operator **What pi read**: the files, each with what pi says it
found there, for a question a run asked. pi tells of up to eight files with its question ([questions](questions.md)); the others are the paths its transcript has, while that is kept. A run of an earlier
job image tells of none.

**The rest of it** is a line each, and each opens:

- **Its automation**, and **Runs of this task** ([This work](#this-work)).
- **Everything that happened**: each event with its source.
- **What was checked**, by pi-dispatch: when and by which run it was asked, what waits behind it, what an answer holds, and until when it is open. An approval ends at the deadline it was asked with, whatever its trigger says now.
- **What is settled** ([below](#what-is-settled-on-a-task)).
- **Cost, model and machine**: its status, what it spent, the run, its machine, its model and its session.
- **Open on GitHub**, or its forge.
- **Answers pi may draft**: the page of the [answer rules](answer-rules.md), at `/parked/rules`.
- **How it travels**, for a change to a protected file: who moves each step on.
- **Or answer from your own pi**: the [terminal route](chat.md).
- **Pass it to someone**: name the person who should answer. The name stands beside the request in Needs you, for operators alone. It gives no rights, sends no message and changes nothing on the forge, and every operator can still answer. It is
  there where someone else can sign in as an operator, and its Undo puts the name of before back.

Its other states are lines at the top, each only while it holds: its issue closed while pi
works (with Cancel the attempt) or before it started, that a council settled what pi asked without asking you (while the run that goes on by it works), where its follow-ups stand
([below](#a-task-whose-follow-ups-stopped)), checks that failed or a pull request that no longer merges while it waits, and what
could not be read, which is never drawn as nothing. A change in several repositories has its parts there, in the order they merge.

A viewer sees the same page without the title, pi's words, the choices and any button: the request's kind, priority and
wait, how many blocks, choices, details, images and links it carries, that a draft stands, who answered from one and when,
the story's times, the facts, and the steps a skill declares by name. On a read-only console an operator reads the ask and what
was drafted, and the page says the choices are made on a console that takes changes.

### A change to a protected file on its task

Where pi proposes a change to a file it may not push ([changes to protected files](merge-grant.md#changes-to-protected-files)), its task's page asks
you to approve it. The lines stand open in the request, as they will be on the branch, since they are what you approve. Beside your answer stands **What it can
reach**, which the worker works out from the lines, never pi, and how you take it back. A change of more than 12 lines opens with **Show all lines**, and
**Approve and apply** comes after them, so nobody approves a line that was not drawn. pi suggests nothing here.

- **Approve and apply** previews one commit, its files and the commit it goes on, and takes your Confirm.
- **Ask for something else** sends your words back to pi, and it shows you new lines. Nothing is applied.
- **Decline** takes a reason if you want to give one.

Where the merge App lacks the permission **Workflows**, or is not on the repository, the page says so above the lines and holds the patch to copy
([what it needs](merge-grant.md#what-the-merge-identity-needs)). Put it right and then approve: nothing is lost meanwhile.

A file that can be run as a program says so beside its name.

If the branch moved in the meantime, nothing was applied and the page says so above the new lines. If the merge identity could not push
it, the page gives you the patch. If the forge stopped answering, the page says whether the change is on the branch or that nobody can say yet
([what happens then](merge-grant.md#changes-to-protected-files)). Afterwards the page says **Applied to #N** with the commit, who approved it, and **Take it back** until the pull request is merged. Four steps
under it say where it stands: one commit, its checks (2 hours at most), pi goes on, and the merge, a person's or its automation's.
What asks you next stands below. After **Decline** the page says that nothing was applied and that pi goes on without the change;
**Withdraw** brings the request back while pi has not started on your answer.

Needs you has it with its lines, and Home sends you there. Under **The rest of it**, **What it can reach** says how each kind of line is read, and **How it travels** who moves each step on. A viewer and an agent see that a change waits
and for how long, and neither its files nor its lines. A read-only console shows an operator the lines and no buttons.

### Where a task is

**When is it done?** on a task's page says where the task is in five steps (issue #1568, the WorkChain card), and in a sixth where main is tested after a merge. One of them is where it stands now.

| Step | What happens there | When it is dashed |
|---|---|---|
| Build | pi changes the code. Each time it goes back here is one [round](follow-ups.md#what-counts-as-a-round) | never |
| Test | the checks of the repository, on the newest commit | the repository has none |
| Review | a second agent reads the change and judges it by [Done means](#when-a-task-is-done) | its automation has no review |
| You | only what a person must decide: a protected file, an approval, how the task should end | nothing is yours to decide |
| Merge | you merge on the forge, or its [merge grant](merge-grant.md) does | it was closed, or it has no pull request |
| On main | what the [test of main](triggers.md#after-a-merge) said after this merge: it works, it fails, or it is not tested yet | not there at all where no automation tests main |

- A failed check, a rejected review and a pull request that does not merge send the task back to Build, never to you, while it has rounds left.
- A question stands at the step it came from, and uses no round. A [test only a person can do](follow-ups.md#a-test-nobody-ran) stands at Review, also while you hold it until a day.
- What pi-dispatch could not read says **not known**. A step that was not looked at is never drawn as done.

One sentence under the steps says what the task waits for or why it came back, with what it cost so far and the task's limit where it has one: "It came back
once. The reviewer found 3 things, and pi went back for them in round 1 of 3." **Why it came back** lists the rounds, each with what it cost. An operator reads
there what each review found, where that is still kept. A viewer reads the same steps, counts and amounts, and no finding.

What it needs from you stands right under this card. The board keeps its lanes. A task [on a folder](#on-a-folder) has no steps, since it has no pull request.

### A set of questions on its task

A run that asked several questions in one call ([a set](questions.md#a-set-of-questions), issue #1566, the WorkQuestionsCalm card)
is one item that needs you, called "3 questions" wherever it stands. Home and Needs you quote the first and name the others. Its
**Answer**, and **Answer 3 questions** beside the board, open its task's page. There, in place of the one form:

- **The questions are steps across the top**, each with its name and your answer, or what pi suggests, or **yours to decide**. The last step is **Check and
  send**, with how many have an answer. Press one to go to it, in any order.
- **One question shows at a time**: what it asks, what you need to know, its picture where pi sent one, and what pi checked.
- **Its choices** each have one line that tells it from the others, and pi's own is marked "pi suggests". Under them stands why pi suggests it, what pi does
  next, and what to do if it turns out wrong; each other choice opens the same.
- **Something else** answers in your own words. Tick **This is a question for pi** to ask something first: pi answers it and asks
  again what is still open, and what you answered already stands. That starts one more run, which the preview says.
- **Use this answer** keeps the answer and goes to the next open question; Enter on a choice does the same. **Take pi's 2
  suggestions** answers every question you have not answered with the choice pi suggests, and shows them all to check.
- **Check and send** lists every answer with **Change** beside it. **Send 3 answers** opens the preview with the whole text under the
  form. One Confirm sends them as one answer, in one audit row, and starts one run. Nothing is sent before it.

Where the project has a [council](council.md#a-set-of-questions), what its members chose stands under each question ("The council: 3 of 3 chose Per API key"), or why it has no
vote. It picks nothing and counts as no answer. A flagged set shows none of it.

A question without a suggestion has nothing picked. A suggestion is picked as the page opens and
counts only once you use it, so nothing is sent that you did not press. An update of the page waits while a set is half
answered; reloading it drops the answers you had given. A set of one question has no steps: its choices, and **Send answer**.

A set asked again says "Sets asked: 2 so far" under what pi-dispatch checked, and a run's page which set of the task's it asked: a
task that asks in rounds shows there. A viewer
reads how many questions wait and none of their words.

### When a task is done

**Done means** on a task's page lists the lines that are true once the task is [done](work.md#when-a-task-is-done) (issue #1568), and who wrote them:
you, the issue or pi. After a review that judged by them each line shows whether it was true then, and what proved it. Under them stands what reviews found
beside the lines, each with the issue it became, or why there is none.

**Change these lines** opens a box with one line for each thing. **Set Done means** previews the lines as they will stand and each that goes. It costs nothing
and starts nothing: later runs work to the new lines, and a run or a review that works now keeps the ones it started with. If the lines
changed since the page was drawn, nothing is written and the page says so. **Undo** puts the earlier lines back, as yours. While nobody wrote any, the page
says that the next run does, and has the same box. On a task that is done nobody changes the lines any more, and the box is gone.

A viewer reads how many lines there are and how many were true at the last review. A read-only console shows the lines without the box.

### What is settled on a task

**What is settled**, under The rest of it on a task's page, lists every answer that [stands](questions.md#what-is-settled) on it, the newest first (issue
#1568): what was asked, when it was answered, and the answer. Later runs and reviews of the task work by them, and pi cannot ask one of them
again unless it says what changed since. Such a question comes with **What changed** as the first of its facts, or under its question in a
set. More than eight answers, and an answer over 280 characters, are folded.

Where the task's project keeps answers for [all its tasks](questions.md#an-answer-for-the-whole-project), one line under the list says how
many hold here too and leads to them.

**Let pi ask again** takes one answer off the list. It opens a preview, costs nothing and starts nothing: the next run may ask the
question, and a run that works now keeps the answers it started with. Where the project keeps the same answer, the preview says that its runs still get it. There is no undo; your next answer settles it again. A viewer
reads how many answers stand, and none of their words. A read-only console shows the list without the button.

### A To do on its task

A [To do](questions.md#a-to-do) is something only a person can do outside pi-dispatch, such as buying a battery (issue #1470). On
its task's page, beside the board and on the page of the run that asked, an operator reads it whole and does everything
about it: what pi asks, quoted; its steps; the day it is needed by, why, and from which day it is High; what it costs outside
pi-dispatch, as pi's estimate in its own currency, which is added to nothing, with the line that pi never buys or books;
whom it is for; and where to buy or book, each link with its host. A part pi left out has no line, its **Blocks** among them.
A day that passed says so, and the To do stays High.

**Its steps** are boxes. A press ticks one for every operator, with your name and when, and the next press takes it back.
It applies at once, the page stays where it is, and what you are typing beside it stays. While it is on its way the step is
grey and says "saving", and leaving the page asks first. A tick that could not be made puts the box back and says why under
the steps; press the box again to try once more. Where somebody else pressed the step meanwhile, the steps show as they now
stand. It costs nothing and starts nothing.

A To do of one step has no box, since **Done** says it all.

**What pi tried first** stands above the steps, at most 3 lines, with the sites pi-dispatch itself saw closed to the task's runs
([what is counted](questions.md#what-pi-tried-first)). Each site has its own button, so the work may not be yours at all:

| The line says | Its button | What it does |
|---|---|---|
| A site is on no list, **no work for you** | **Let pi read it** | Opens the preview of what opens, and for whom. The site opens and pi goes on |
| pi could not search the web, **no work for you** | **Let pi search** | The same, for the site its search uses |
| A site whose name a stranger may have written, or nobody knows who did | **Check this site** | The same preview, which says first where the name comes from |
| You block a site | **Open that list** | Leads to that list on Network. Nothing opens from here |
| A site is open now, since when and by whom | **Let pi look again** | pi goes on with that site. No list changes. Where more To dos met the site, one press is for all of them, at most 20. Its preview names each |

Who opened a site is kept for 30 days, for this page alone. Where that is not known, the line says on which list the site is.

**How it ends** stands right under the last step, in Needs you, on Tasks, on the task's page and on the page of an automation that is always on:
**When both are done**, what pi does next, the most its run may cost, what pi asked to have back under the name pi gave it (the order number, a
date, a photo), and one button, **Done, tell pi**. It names the automation where one that is always on asked. Nothing of what pi asked is required: the preview says what is missing.
**Add a note** opens a box for anything pi should know. Where a step was a message to somebody and pi wants to hear what came of it, the box stands open: **Paste what they write**.

**The button is never grey.** Press it with a step open, and the preview asks about that step by its words: "Step 2 has no tick yet, is it done as well?" **Yes, tell pi** sends it, and **Not yet** leaves it.
**Once the last step is ticked** the part turns purple and says "Both are ticked, and pi doesn't know it yet", since a tick tells pi nothing. Every list then has the same press: Home, Needs you, the board and the list say "both
ticked, pi doesn't know it yet" with **Done, tell pi**. Until then a list has **Open the To do**.

The preview says what pi gets, which run starts and what it may cost, and that the reference and the note go to pi and to operators, never
into the comment on the issue or pull request. After Confirm the banner says what became of it.

**Other answers** stand beside the steps, each with its own form. Done stays where it is while one of them is open:

| You pick | It asks for | What it does |
|---|---|---|
| **Ordered, not in yet** | The day it comes on, and a note. Only where pi says that it costs something outside pi-dispatch | The To do leaves Needs you until that day. Free |
| **I don't agree** | What pi should do in its place | The To do ends, and pi goes on another way in one more run |
| **Remind me on another day** | The day it asks you again | The To do leaves Needs you until that day. Free |

For an order the button names the day, "Wait until Sat 12 Dec", since pi is told nothing until the To do is reported.

**What should pi do?** is what I don't agree asks, with **Back**. pi looks it up itself on the sites you tick there, does it itself, does it another way in your words, or leaves it
out; and **I can't do it**, which was **Can't do this** and a choice of its own before, is its last one: what stops you goes to pi, which plans again. [What pi is told with
each](questions.md#when-you-dont-agree). Where a site was closed to pi, the first is picked. **Do this every time** keeps it as a rule of the project, and is never ticked for you.
**See what happens** opens the preview.

**Once it is reported** its task says what comes next: you did it, pi looks and goes on, and which tasks waited for this. If something is not there, pi asks once more. The To do is off every list that asks a person: Home and Needs you say under their items that it was
reported, its card waits in In line, and its task and the page of the run that asked show what was sent, with **Withdraw**,
which takes it back while its run has not started. Where you opened a site with it, **Close the site again** stands there too. One report waits at a time: a second one, from another tab, another person
or the Assistant's card, is refused with who sent the first, and so is another day. A report of what pi asked before, still in
line when pi asks for something else, stops neither. A choice that cannot be sent any more,
since a worker took the report meanwhile or pi asked again, is refused with that reason, and nothing starts. A report that is
withdrawn while the To do was held leaves it held.

**Remind me…** in a list and **Remind me on another day** ask for a day, with one suggested: the last working day before the day it is needed by, else tomorrow. It
says the bounds, which are the day after today and 60 days, or the last day pi's saved conversation can be resumed where
that is sooner. On that last day there is no later day to give, and the page says so.

**While it waits for its day** the task is In line, in no count of what needs you, and its page says who ordered it, when it
asks again, their note and that the task's follow-ups wait too. It has **It came early** (which opens Done), **Another
day** and **Take it back**; a reminder has **Done**, **Another day** and **Show it now**. Another day keeps the note and who
ordered it, and says who moved it. On its day it is in Needs you again and asks "Did it arrive?", with **Yes, it arrived** in the lists and **Not
yet, another day**.

**A task that waits for a To do** of another task says so on its page, with a link to it.

**Where the run of a report did not start** the To do asks again. Its card, its row and its task say so first, with who reported it,
and the task says why with what was reported. **Send it again** there sends the same report once that is settled. Where the automation that asked changed or is gone from the triggers file, nothing would
go on with a report, so the page says that in place of the form. Where its words could not be read just now the page says how
far its steps are and takes no report until they are.

A viewer reads how many steps are done, the day it is needed by and where it stands, and no word of it. A read-only console
shows an operator all of it and takes nothing. Without JavaScript the page shows everything, and the fields of a choice as
you pick it, but sends nothing, as every change the console makes: `pi-dispatch chat` is the way then.

### How a task ends

When pi went back as often as it may, a round found nothing new or the next would pass what the task may cost, its
[follow-ups](follow-ups.md#when-a-person-takes-over) stop, and pi-dispatch asks one question on the task's page: **How should this task
end?** (issue #1568, the WorkQuestionsCalm card). Its card on the board and its row in Needs you and on Home say what stopped it ("Stopped: PR
#538 is still red after 3 rounds."), why it is yours and what it cost, and lead there with **Choose how it ends**.

The page shows each round, oldest first, with what it went back for and what it cost, then what is left now, and for an operator what
the review found. Below that the ways it can end stand as in any set of questions, each explained beside the picked one:

- **One last round**: one paid follow-up for what is left and nothing else.
- **Make it smaller**: one paid follow-up that takes what is left out of the change.
- **Merge it now**: what the review left becomes issues, or a comment where [the same one is open](work.md#one-that-is-there-already), and so does a test only a person can do that nobody did yet, and you merge on the forge. It says so where pi-dispatch advises against it:
  checks that fail, or a finding about security or safety.
- **Something else**: a box with what the task [is done by](#when-a-task-is-done), to change. Your lines replace it, and pi gets one last round to
  make them true.
- **Close this task**, beside **Send answer**: its pull request and its issue are closed without merging.

One is marked **suggested**, by a plain rule ([which](follow-ups.md#how-a-task-ends)). A choice that cannot be made is left out, with why: no
round at the task's limit, no merge of a pull request that conflicts.

**Send answer** and **Close this task** show a preview (`task-end`). A round's says what it may cost, for what, at which commit, what may hold it and
what drops it, and its lines as they will stand where you typed your own. The Confirm only asks: the next look at the pull request sends the round, with
every check that any follow-up passes read again, opens the issues, or closes the two. A Confirm that is refused leaves nothing behind:
where no look can come for the task, nothing is asked for.

**It is asked once.** After it the page says what comes of it: its last round asked for (**Stop following** takes that back while no look has
sent it), under way, ready to merge as it is, or closing. A round that never ran, since anyone pushed first or an hour passed, ended nothing,
and the question stands again. What the last round leaves is under **Yours to finish**, with the pull request and Close this task; so is a
close the forge refused, with its status.

While a question of pi's waits on the task, that comes first, and how the task ends is asked once it is answered. A viewer reads the
rounds and how many things are left, with no pull request's number, no finding and no button. No tool, no agent, no
Assistant card and no kept page has this action.

### A task whose follow-ups stopped

When someone else pushed to its branch the follow-ups stop too, and nobody is asked: a person has the work. Two acts are on a task's follow-ups:

- **Stop following** (`follow-up-stop`): nothing is sent back for this task until you take that back, and the rounds stay counted. It
  only stops new runs, so it applies at once; the banner says whether one runs now and goes on, or that this could not be read.
- **Follow it again** (`follow-up-resume`) is its Undo and stays on the task. It is never free, since what the forge does next may be
  sent, and its preview holds two sentences. The first says what stands now, by the worker's own rule: a follow-up is under
  way, also as the recovery of one whose worker died; one waits in line; its failed checks or its conflict go back to pi once a look
  finds nothing in the way; nothing was wrong at the last look, and a new failure may go back; or nothing starts from this as things
  stood at the last look, and why ("its 3 rounds are used"; "a person said already how this task ends"; a stop that holds until a run that someone asks for, or that the roadmap
  starts, ends; a draft, a closed issue, a pull request that merged; an automation that sends none). What was not read it says as not
  read: the queue, the triggers file, its checks or its pull request at the last look, whose that is, whether it merges and, where it does
  not, into which commit, or that no look came since the last run ended. It promises no look and nothing others do next. The Confirm asks for a look, and the banner says so where none can
  come, since as many tasks are followed as [the bounds](work.md#the-pull-request-look) allow. The second says what each follow-up may cost from now on, and
  all of them at most for one task. Where either is another sentence by the Confirm,
  nothing is written and you preview again. After it the task says its own stop again.

After someone else's push a comment or the label hands the task back to pi. In shadow the page leads to the automation's
Follow-ups, where Turn on says its cost. Both are a person's: no tool, no agent, no Assistant card and no kept page has them. A
viewer reads where the follow-ups stand, with no pull request's number and no button.

### New task

New task, at `/tasks/new`, adds a task and starts pi on it (issues #1358 and #1707, the WorkNewTaskCalm card). It is a page of its own, opened from
the sidebar's **New task**, the **N** key on any page (not while you type), **New task** on Tasks, and the line on Home. An operator's alone, on a
console that takes changes.

- **What should pi do?** One field for your own words, with the project beside it, and its repository where it has more than one. Under it stand
  a few words to start from. **Draft it, up to $0.05** lets pi write the task ([below](#a-draft-by-pi)). Writing it yourself is free.
- **Up to 4 pictures** under your words (issue #1697): paste, drop or pick them, and say what each shows. Only operators see them, and pi gets them as files
  ([how](work.md#pictures-with-a-task)). They stay with the form as your words do. Once there is one, the Draft button says up to $0.15.
- **Looks like one you have** (issue #1698) comes under your words while you write, only when a task of the project says the same: at most 3, each with what became of it and which words
  both have. An open one offers **Add this to it**, one that was fixed **It came back**, any other **Open it**, and **Not the same** takes them away ([how](work.md#a-task-that-looks-like-one-you-have)).
  On a folder, and where pi's draft has more to tell, it is one line that you open, and so is one that goes along.
- **The task**: a title, and Done when, one line for each thing that is then true. A title is enough.
- **What happens**, step by step: the issue with its label, which automation starts and when, as the machines are now, the pull request, and who
  merges it, which is you unless the automation lets pi, or pi-dispatch by a [merge grant](merge-grant.md), do it. The steps follow the form: with
  **Let pi start right away** off nothing starts and no cost is named, and with an option of the task's own merging stays yours.
- **Under the steps, a line for each thing that is set**: who does it, the [goal](goals.md) it is for, what it costs at most and what today has left, and the
  options below. A line opens under itself, and what you set there is for this one task. The goal that fits is filled in, and you can pick another or none.
- **The options for this one task**: the model (`provider/model`), the turns at most (a number, or **No limit** beside it,
  [no limit](triggers.md#no-limit)), the skill and the image. An empty one is the automation's own. A model needs a known
  price and an image a pinned name. With any of its own, a task gets no follow-ups and its merge is yours. No limit lifts this
  task's own turn limit and no other: its dollar limit, the idle limit and Stop still stop it (#1456).
- **The bar at the foot** has Let pi start right away, Cancel, Only open the issue and Create task. On a wide window it stays in sight.

An automation is named by its skill and its row, "frontend-fix (Trigger 2)".

**Create task**, or Enter in a field, shows a preview: the issue's title and text as they will be written, its run and what it holds, and
who it is recorded as. The preview's button asks a machine for it, and the page follows it: waiting for a machine, opening the issue,
open and in line with a link to the task and the issue, or why not. **Only open the issue** makes the issue with no label
and no run. How it is made exactly once, and what an unknown answer means, is in [work items](work.md#one-press-one-run).

What you write is kept in this browser tab until the issue is there: another page, a reload and a change of project or automation keep it, **Cancel** and
signing out drop it, what was put by for a To do too, and another person who signs in on the tab does not see it. What you change in a draft of pi's
stays with that draft, for the last five drafts you changed, and New task keeps what you were writing there (issue #1881). It is in no address. Escape closes an open preview, and never leaves the page.

An automation edited or removed after the page was drawn refuses the preview, and one edited after the confirm starts
nothing: the worker holds the automation to the one you saw. `?project=<id>`, `?repository=<forge:owner/name>` and `?automation=<row>` choose what the
form starts with, `?todo=<id>` fills it from a [To do](questions.md#make-a-task-of-it) (`<id>:<number>` only while it still asks what it asked then), and `?ask=<id>` shows what became of one, for a day.

#### A goal, as several tasks

New task's second tab, `/tasks/new?goal=1` (issues #1310 and #1707, the WorkGoalTasksCalm card): what should be true at the end, in up to 600 characters, for
one project with a roadmap, with a day if it has one, and 1 to 8 tasks. Each has a title (120 characters), one of the project's repositories, the earlier
tasks it needs first, its text (4,000 characters) and its own [pictures](work.md#pictures-with-a-task). A task is one line, and opens under itself to read and change it. **Read all 4 texts** opens them one by one:
read them before you make anything. **Up** and **Down** on the line and **Take out** in it change the order, and what each needs follows it by its number;
**Add a task** adds one at the end. `?project=<id>` opens it on a project, and `?tasks=<n>` with that many rows.

- **The drawing** over the lines says in which order they run, from what needs what: tasks under each other run at the same time. Where pi's draft says how long each
  takes, it ends at the goal's day and says what is left over, or how late it would be. Those days are pi's guess. Nothing is refused for them.
- **Where its tasks go**: the first ones into Now while it has room, up to the project's Now limit, the rest into Next, in
  order, after what is there. Each line says Now or Next as the order changes.
- **Draft its tasks, up to $0.05** lets pi write them, as [a small job with a cap of its own](work.md#let-pi-draft-a-goals-tasks). They come together, into this form, for you
  to change. **Write them yourself** is free. The [Assistant](fleet-chat.md) can make the same plan too: its card has a Confirm of its own, bound to the very plan on the card.
- **For the goal**: these tasks can be for a [goal](goals.md) you have already, and then belong to it. Otherwise this is a goal of its own, and you may say which other one it helps.
- **Some of them look like tasks you have** (issue #1698) comes under the tasks, only when one does: at most 3, each with the task it is about. **Use api#142** lets an open issue of the same repository
  take the place of that task, **It came back** takes along what was tried, and **Not the same** takes them away ([how](work.md#a-task-that-looks-like-one-you-have)). What you chose stands there with a way back.
- **What happens**: the issues opened and linked, placed as your own moves, and the later ones going into Now
  by themselves as others close; that nothing starts by itself where the project's drive is in shadow or off, or that drive starts
  each where its real starts are on; and the automation that works on them, with its review, its follow-ups and who merges, which
  are its own and have no switch here.

**Create N issues** shows a preview: how many issues in which repositories, opened by which account, which task goes to an issue you have as a comment, the places, the links, which
tasks go into Now by themselves and until when, what starts, that the project's own goals stay, and each task's text. Where drive's
real starts are on it is the yellow one, and names the most the tasks may cost. There is no undo: an issue is never deleted on a
forge. It is refused where the project has no roadmap, where no machine keeps its roadmap, where a text holds what looks like a key,
where a task's text on GitLab has a line that starts with `/` (GitLab would take it as a quick action), and where the automation's
merge grant would leave every task to a person (`author-not-writer`) because pi-dispatch opens GitHub's issues as its App. The same
goal confirmed again within 15 minutes, from a second tab or a form sent again, opens the page of the plan the first made.

After the preview's button the page is the plan's, at `/tasks/new?goal=1&project=<id>&plan=<id>`: what became of each task as the machine
that keeps the roadmap makes them (made, with its number and its place; not known, never asked again, with **Look on GitHub** and
**Add it by its number**; refused, with **Try this one again** after its own preview), then the plan's record: the goal, how many
are done, its state (open, done, closed), who confirmed it and when, what it moved by itself, and each issue with where it is and
what starts it, read from its record (a task a person started is said as started). **Close plan** shows its preview: it moves
nothing back, closes no issue and stops no run. Close plan and Try this one again wait while the machine is making the issues. The plan stands on the
project's Roadmap too, in short, and each item it placed carries the mark **from a plan**. A viewer reads it there as its state, its
counts and its references with their lanes: never the goal's words, its date, a title or a text. [Workflows](workflows.md#the-delivery-chain)
says what a plan does on the roadmap.

#### On a folder

A project's folders are on the same page: as the project's only place, or beside its repositories in the list. pi-dispatch keeps the task
itself, and the run works on a copy ([a task with no forge](work.md#a-task-with-no-forge)). The form says which machine has the folder,
offers the skills there that may be started from here, and names the files that are not committed: the ones **Copy its uncommitted work
in too** brings along, and the ones that stay out (secrets by their name, files git was told not to look at, links, repositories inside). Exactly what
the preview names goes along: where the folder is another by then, the run does not start and the task says so. **Draft it** works here too, from the
folder's last commit, and picks one of those skills. The options are the model, the turns and the image. Where no run could start, the form says why and has no
Create task. `?folder=<place>` names one by its place in the project: no address holds its path.

On the task's own page (`/tasks/local:ops%2315`) **Apply to the folder**, **See the change** (`?change=1`), **Drop it** and **Run it again**
are where a pull request would be. With the change open, Apply stands with it, and is the solid button where the change fits the folder. Once it is
applied the page names the files of yours that were kept first, up to 12 and then a count, and says until when, with **Put them back**. After that
the card, the page and the story say that they were put back. Drop takes none of those. A viewer sees how
many, and nothing else of them. A run's own page leads to its task, which is where it is run again.

What pi asks on such a task stands at the top of its page (issue #1474), as on an issue, with **What pi did so far** under it. **Where a new run starts**, folded under the answer, has the two choices
for a run after its sandbox closed: from what pi changed so far, or from the folder as it is, with its uncommitted work if you want. **If pi asks** in New task's options says how long the sandbox waits.
A To do's Done has a field for [a photo](questions.md#a-photo-in-the-report) where pi asked for one (issue #1475): it shows as you will send it, with **Take it off**, and an operator opens it later from the task's page and the run's page. An always-on automation's To do has the same field wherever its form stands (issue #1653), where **Answered today** opens the photo that went along.

#### A draft by pi

**Draft it** asks pi to write the task from your words and the code of the repository you picked, or the last commit of the folder. The button says what it may
cost and the line under it which model your words go to; the preview says both again, with your words. [Work
items](work.md#a-draft-by-pi) says what pi gets and what a draft costs.

While pi is at it the form stays as it was, and you can write the task yourself. **Stop the draft** ends it. When the draft is
done it opens by itself if you wrote and set nothing meanwhile; if you did, the page says it is ready and **Use pi's draft** opens it. The start, the
options, the automation and the repository you set stay as you set them, and go into the draft's form. Picking another project, repository or automation
meanwhile keeps the draft and its Stop on the page.

Where the deployment's model can write no draft inside the cap, there is no button: the page says what one can cost and what to set.

A draft fills the title, the text and Done when, and picks the automation pi suggests, if that is still the one pi was shown, or on a folder the skill. All
of it is yours to change. Beside it stand what it cost, and what its text would do by itself: an account it names, or a phrase
that closes an issue. **Put mine back** returns what you had written before it came, **Write it yourself** goes on from your
own words, and **Draft again** asks for another.

When there is no draft, the page says why, what that cost and what you can do, and your words are still there.
`?draft=<id>` shows a draft for a day, to any operator.

### Pinned

The kept files and pages someone pinned (issue #1192): at most 8, the same on
every console, for every operator and viewer. Home draws the first five, each a small picture with its name, and [every kept page and file](#every-kept-page-and-file) has all of them behind **Pinned on Home**. An operator pins from a run's Kept files, a resident's Pages card or
a kept file's own page (Pin beside the file, Pinned once it is), an agent through `dispatch_artifact_pin`, and a
resident its own pages through its `pin_page` tool ([residents](residents.md#its-pins)). There each pin says who pinned it, its host and how long it stays, and has **Unpin**. On Home that is on hover. A page or text is
drawn small in the sealed frame of [A kept file inside the console](#a-kept-file-inside-the-console), an image as itself, and anything else is a download. A
resident's page follows its latest copy; a run's file is that one file,
and the pin stays until someone unpins it. A pin whose machine no longer has the file says **No longer kept**, with no frame and no
link. Home learns that on the side: opening it starts a look at each pin, at most once in ten minutes, and never waits for it;
no live update asks another machine. Pin and Unpin each open a preview first, audited as `artifact-pin` and `artifact-unpin`. A ninth pin is
refused: unpin one first. When a person unpins a page its resident pinned, that resident cannot pin it again for 7
days. The pins live in Valkey (`artifact:pins`); the row never reads a file's bytes to draw itself. An agent's page names each
pin and where it points, never the file.

### The Needs you item

The board's lanes count **tasks**. Needs you counts **requests**. One task can carry several requests.
The card links up to four additional requests by name. Open the task to see them all. For a question about a pull
request joined to an issue, the operator sees the pull request first and the linked task beneath it.

**Information needed** asks for a written answer. **Decision** asks you to choose or give a judgment. A **To do**
asks you to report something you did. A **Technical blocker** calls for a fix. “No recommendation supplied” applies
only when the agent could have recommended a choice. The first evidence link shows its host. Open the request for
the rest. A link supplied by the agent does not mean that pi-dispatch verified the contents.

Read the preview before confirming. It shows the full available question, including a resident's, and the effect of
your answer. A fresh question starts a new run. An answer to a waiting conversation resumes it. A resident gets
the answer on its own page without starting a run. The preview tells you whether a comment goes to the forge and
what the next run can spend. If the question changed, reopen it to read the new version.

Home, Tasks and a task's page draw a request as [Needs you](#needs-you) says: a line, or [in full](#a-request-in-full). An automation's page, an always-on automation's page, a run's page, a dispatcher's
starts and Tasks as a list still draw it as one item (issue #1356), each what follows here. Its top line has its mark (asks you, yours to decide, yours to do, or a problem to fix), its project, its reference (a forge item as
`api#131`, the whole name on hover), its kind, its priority when it is Blocking or High, and how long it has waited
(on hover, what began it and when, as "Asked 8 Oct, 15:13 UTC"). Then a title: a question's cue words ("Needs a
decision") or an approval's action, and the text it says first.

An always-on automation's question that names a task (issue #1495) is that task's item: its reference, project and title as
a run's, with "triage asked on its page" under its words, and its choices, or Approve and Decline, as buttons that open the
same preview its page does; on the task's own page the automation is the reference unless the request names a linked pull request.

For a question or an approval an operator reads the agent's own words, quoted, with the run that asked, then **Why
you**, **pi suggests** (the answer the agent recommends, how sure it is and why) and **Blocks** (what the request holds
up), and folded under **More from pi**: In short (the request's summary), its details, what each choice does, what
would change pi's mind, its links (opened in a new tab and never fetched), and **Checked by pi-dispatch**, when it was
asked and by which run, and how many of its images were held back and why. A detail's images (issue #1405) are drawn small
under its words, each with its caption, name, size and the run that kept it, and open full size in a new tab: a tall one
shows only its top here, and the line under the request says so. One that was held back, or whose file is no longer kept,
keeps its caption and name and says why ([images in a request](questions.md#images-in-a-request)), and a closed detail
says how many it shows and how many were held back. Nothing has checked what an image shows, and the same line says that
it was not scrubbed. All of the agent's text is scrubbed of the job's secrets and cut to its bounds by the worker,
and drawn as plain text, never as instructions. Where its words could not be read the item says so under who asked.

A [To do](#a-to-do-on-its-task) says in place of **pi suggests** and **Blocks** its steps, the day it is needed by and why,
and what it costs outside pi-dispatch, each only where pi wrote it. Its buttons, **Open the To do**, **Remind me…** and **I don't agree**, lead to where it stands in full. Once every step is ticked **Done, tell pi** takes the place of the first and settles it there,
and **Send it again…** stands before them where the run of a report did not start.

A question an [automation that is always on](residents.md#its-questions) asked on its page is in Home and Needs you too
(issue #1462): for an operator in its own words, with the automation that asked, and
**Answer**, which opens it there and starts no run. On a read-only console the operator reads its words and gets no
**Answer**: the item says the choices are made on a console that takes changes. Where they could not be read the item says its cue ("Awaiting input.") and "Its words could not be read just
now.", never the cue alone.

Where the console can take the answer, the item's choices are one row of small buttons, pi's suggestion first, each
opening its preview; only the first item's suggestion is solid. An approval offers Approve (with the new limit, for a
raise), Decline and its named choices; a reason for declining, or a question back, is given on its task's page, where
**Answer** and the item's reference lead ([Answering a request](#answering-a-request)). What pi-dispatch raises itself (a failed job, a failing doctor, an always-on
automation's need, a wait only you can clear) says so in its own fixed words, with **What to do** and its action:
**Retry** (its preview says what it holds), **Open the machine**, **Resume** or **Open its page**, **Open
Connections** or **Open the trigger**.

A viewer reads an item's kind, project, reference, priority and how long it has waited: no request's words, title,
images, suggestion or choices, and no control. The console never reads a request's words for a viewer's page, an agent's or
`/api/state`. On a read-only console an operator reads the ask and its words without its choices, their effects or
pi's suggestion, which its load drops as it reads them, and the item says "This console is read-only: the choices are
made on one that takes changes." More from pi, opened, holds its card still while you read it, and **Show it now**
folds it (see Live updates).

### The run timeline

Home > Timeline, `/timeline`, is what ran, what runs, and what is next, on one chart. An old address of Home with the timeline's query answers
308 there, the query kept; signed out, the sign-in returns there.

Each run is a bar with its task's title on it, and a mark that says how it stands: done, at work, needs you, failed, in line, or refused
with nothing spent. The reviews of a project are teal and its last line, so you can tell them from other work (issue #1884): pi-dispatch's
own review after the checks, a run of a skill an automation names for its review, and a run of the skill `review`. A review that failed is
red, and one that waits for a person purple. An automation that reviews with a skill of another name is drawn as any other run. So are the
reviews of more than a day ago on a machine whose worker is older than this console. Left of **now** is what ran, right of it what is in
line. An operator reads titles; a viewer reads each task's number. **Project** and **Machine** choose the rows; **1h**, **3h**, **24h** and
**7 days** the length; **Earlier**, **Later** and **Now** move it. A row draws a few lines and says how many more it has; that number opens
the project with a line for each run. The chart draws at most eight rows. All of this works without the page's script, and the address has
every choice, so a link opens the same chart.

Press a bar, and the page opens it under the chart: its project, how long it took or has been at work, its steps, and **Open the task**
and **Open run**. A review also says what it found, such as "It asked for 2 changes, and pi made them", with **Open the review**. Beside it, **Why the next ones wait** gives up to four jobs in line their reason, in the worker's own words, and
**All 9 in line** opens the others. A part that could not be read is said there, and is never drawn as nothing.

**The rest of it** has three lines: **One project alone**, **A time of your own**, and **Each run on its own line**. **Runs as a list** in the page's head
opens the Runs page.

#### A time of your own

This line opens the browser of every run that is kept, an interactive timeline across the page's width; its library loads when the
line is opened first. Drag horizontally or scroll sideways
with a trackpad to explore retained history. Ordinary vertical scrolling moves through the project rows and page.
Use **1h**, **3h**, **24h**, **Zoom in**, **Zoom out**, Ctrl + wheel, or the **Window** selector to zoom; **Earlier**
and **Later** step the window. **Now** returns to live following;
**Expand** gives the timeline more room. The fixed left column keeps project tags visible. **Project / Machine** chooses
the grouping. Without the page's script the line says that it needs it, and the same window is drawn with **Earlier**, **Later** and **Now**.
Runs are solid rounded pills, with quiet separators, a bottom time ruler and a
shaded future area. Short pills show an outcome symbol; the run id appears when it fits and remains in the preview
and accessible name at every zoom level.

Choose a project chip, or type a project id into **Project** and choose **Show** to filter, including a project with no recent activity.
Choose **All** or clear the field to return to all projects. The chips and suggestions come from loaded records, so they are not a complete
catalogue of every retained project. **Previous run** jumps across an empty gap when an earlier run has been found.

Hover or focus a run to preview its identity, target, outcome, timestamps and elapsed duration, and for a run under
way that its spend is shown when the run ends. Click it or press
Enter to open the existing run details. On a touch screen, tap selects the preview; **Open run** opens details.
Dragging never edits a run or opens its detail page. The preview uses text and an outcome symbol as well as colour.
Arrow keys inspect runs and move between projects; Shift + Left/Right pans. Escape closes the preview.

Overlapping runs stack into lanes. A **+N runs · Expand** mark or a project name opens that group, with individual
runs in the timeline. Extremely dense groups have **Previous runs** and **Next runs** controls, 200 individual runs
per view. **All projects** returns to the grouped view. More than 50 groups use those same navigation controls.
The **Runs as a list** fold under the chart provides links for the current visual page as an additional way to navigate.

Loaded neighbouring time ranges stay cached, so reversing direction does not replace the entire chart. The browser
keeps at most eight ranges, each up to 5,000 records, plus the bounded live snapshot; a range still containing more
records offers **More runs in this range**. Continuing discards that range's earlier batch. **Retry** or revisiting
an evicted range starts a fresh bounded scan. Zooming in or filtering a project reduces the amount that must be read.

Browsing history suspends live following. Live updates preserve the time range and selection while refreshing
current facts. Returning from run details restores the range, grouping, project and expanded group's page. The
address retains a compatible anchor/project/grouping; browser history state retains the exact custom range and
selection. The first view spans one day, with Now near the right edge. The old `zoom=1h`, `3h`, `24h` links and static
history controls remain supported as a fallback when the interactive assets cannot load.

The browser's timezone is named above the chart. Axis ticks include the offset of their own instant; Amsterdam
therefore uses UTC+1 in winter and UTC+2 in summer, including distinct labels for the repeated autumn hour. Previews
and details refer to the same instants. Geometry, ordering and elapsed duration use timestamps, so crossing a clock
change never adds or removes an hour from a run's duration. Without scripting, the fallback explicitly displays UTC.

**History means records still retained**, including records beyond the hot index. Deleted records and overwritten
retry attempts cannot be reconstructed. A run spanning a range boundary is included. Each request examines at most
400 directory entries and returns at most 100 records; wider views are split into requests of at most seven days.
The console reads its files, live workers' files over the existing Valkey connection, then mirror records for hosts
not read directly. No paid job starts. Upgrade the workers as well as the console to read beyond the mirror on other
hosts. Old or offline workers may hold inaccessible records, and the mirror cannot establish their oldest history.
A worker that could not subscribe to its history channel when it started tries again, 5 seconds later and then
less often, up to once a minute, for as long as it runs, so it answers again within about a minute of Valkey answering it.
Its log says `history_reader_unavailable` once at the first failure and `history_reader_recovered` once when it
subscribes, with how many attempts failed and the seconds that passed.

Loading, empty ranges, incomplete reads, unavailable hosts and retryable errors are distinct states. A finished scan
says which sources were read; it never claims to have proved the beginning of an offline host's history. A historical
record that requested input states that fact, without asserting that it remains unanswered. Current running, waiting,
parked and slot-holding facts still come from the live snapshot. Retention and run-record formats are unchanged.

### In line

The System page's In line lists the jobs waiting to start by why they wait, and for each job what holds it and what you can
do about it. A row reads, for example, "Its repository's concurrent limit is full. The limit `github:acme/web`, 6 at
once. What you can do: Change the limit", or for a random pool "No reviewed model is available; a model is cooling
down. Its pool: `openai/gpt-5.5` subscription used up until 18:00; `openrouter/anthropic/claude-sonnet-5.5` cooling
down until 15:52. The first frees up at 15:52. What you can do: See the models". Each "What you can do" is a link to
the page that changes it (the limits and pause windows under Settings, the subscription under Connections, the models
under Spend), never the row's own button again; an operator also reads a command to run on a host where there is one
(`pi-dispatch auth trial <connection>` lets one job try a used-up subscription). An operator reads a limit's or a
window's scope; a viewer reads the kind ("A limit on its repository or folder") and, since a viewer changes nothing,
"Where an operator changes it" in place of "What you can do". A job's id opens its run's page, which says the same for
a job that has not started (it reads the waiting jobs for that, never the whole snapshot). Under a read that was cut,
every count is a floor ("5 or more jobs") and no job is named as the longest. Each reason that has jobs is a fold with its
count, in this order; opened, it says first what its jobs mostly wait on ("Mostly: 6 held on a wait check, 2 dated."):

| Group | What its jobs wait for |
|---|---|
| Waiting for a free slot | a job slot on its host or room in its host's budget, a host where its size fits, its folder, repository, project or model endpoint to be free, or a host that serves its secret bundle's profile; and every job waiting its turn in a queue that is not paused |
| Waiting for another run to finish | the run a chained job follows, or the run a recovery continues while that run's attempt still runs |
| Waiting on a time or a check | its [`run.waitFor`](wait-for.md): the `after` time, or its wait check; or a [dated request](wait-for.md#dated-requests)'s date ("Dated: starts after <time>"), with where the date came from |
| Retry backoff | the next attempt after a failed one, or a recovery's own start asked again after it failed before anything ran |
| In a pause window | the end of a pause window (an edited or deleted window lets its jobs go at once), or a workflow dispatcher a person paused |
| Waiting for its host to get ready | rootful Podman's service to restart, the network keeper to settle, or its host's upgrade: a newer pi-dispatch queued the job, wrote the settings, triggers or pause windows file it reads, or wrote the run record a retry must choose its model from ("Queued or configured by a newer pi-dispatch: waits for this host's upgrade", asked again every ten minutes) |
| In a paused queue | its queue to be resumed |
| Due, and no worker has taken it | a worker to take it: it is more than 10 seconds past the time it was due, whatever it recorded ("Due since <time>; no worker has taken it"), a cron trigger's overdue next run among them |
| A reason this console does not know | what its record names, a reason this console has no words for (most often a newer worker's), shown as its word with "no explanation yet" |
| No reason was recorded | nothing the worker recorded: a worker older than the record, a retry the queue made by itself, a job added with a delay, or a record that is an earlier wait's or that names no reason at all |

Each group lists up to five jobs, then says how many more there are ("And 3 more waiting for this; every one is on Jobs."). A job's line has its project (where it is known before the job
starts; when a line shown has none, a note says once that such a job "is in no project, or its project is not known
until it starts"), its id and why it waits in the worker's own words: "build3 has no free job slot", "Chained after
gh-b3d7; starts when its folder is free", "Held until <time>", "Attempt 2 of 3 at <time>". A dated request's line adds where
its date came from, read from the hold the worker recorded and never from the job's data: "Dated by the label
pi:after:2026-12-01", the comment, the console or the CLI. A cron trigger's run is
named by its trigger and its run time ("hourly-sync, <time> run"), its id (`repeat:<trigger>:<time>`) in the tooltip.
The line adds the job that is gone and still holds one of the host's slots, where a job sits in the queue of a host
the registry no longer names ("It is in `pi-jobs@zeta`, whose machine does not answer": only that machine's worker
takes jobs from it, so the row leads to its page, where Retire moves them), how long a held job has been held, and for an operator each wait check's last answer (met, not
yet, fault, refused or unclear). A long id or name (a host, a host's queue, the job holding a slot) wraps inside its
line rather than pushing the line out of the card: a name that fits a line moves to the next one whole, and only a
longer one breaks. A line's action stays at its right, also when it wraps onto a line of its own.

For an operator on a console that takes changes, a line has at most one action:

- **Open** the host, on a job waiting for a slot on a host where a job that is gone still holds one: a link to that host's
  page. There is no button that frees the slot, since the console reaches no other host's container
  runtime, and the group says so for an operator ("The slot frees when that job's container is gone; nothing in the
  console reaches another host's runtime.").
- **Edit**, on a cron trigger's next run that is overdue, while the triggers file holds that trigger: a link to the
  configuration page, where it is. It gets no Cancel, since the queue refuses to remove a trigger's next run.
- **Chain**, on a job waiting for another run: a link to that run's page.
- **Start now**, on a dated request waiting for its date, or a job held on its wait check, waiting for a check slot, or
  whose check answers in a way the worker cannot read ([Starting a held job now](#starting-a-held-job-now)). Its
  trigger's Edit is then a link in the line.
- **Clear cooldown**, on a job waiting on models of which one is cooling down: the first such model, in the order the
  wait looked at them ([Clearing a model's cooldown](#clearing-a-models-cooldown)).
- **Edit**, on a job held on a check whose record names its trigger: a link to the configuration page, where the
  triggers are.
- **Cancel**, otherwise, on a job that never started ([Cancelling a queued job](#cancelling-a-queued-job)). A job
  waiting to retry has made an attempt, so it gets none.

A job too big for its host says its numbers where its worker recorded them: "Needs 8 GiB of memory; build3's job
budget gives at most 4 GiB", or "its project's share of build3" where the project's `hostShare` is the limit, with
links to its host, to its project's size (and share) under Settings, and to the other hosts. A job waiting for its
host's upgrade says what is newer: "Its job data was written by a newer pi-dispatch (version 19; this host reads up to
18). build3 runs pi-dispatch 5.6.0", or "version not known" for a file whose version the worker did not read, with a
link to the host's page. A worker older than these records says the sentence alone, as before.

When no job waits for a slot, another run, or a time or a check, the card says so in one line, but only when it read
every waiting job. When the read stopped short, one line says the counts are a floor, for both roles: "Only the first
64 queues were read; 3 more were not, so the counts are a floor.", or, when a queue holds more waiting jobs than one read
takes or a job whose id is not one the console shows, "Not every waiting job was read, so jobs in line may be missing here. The
counts are a floor." A queue whose list could not be read is named, with what Valkey answered. Otherwise a line under the folds
names the job that has waited longest, and what holds it. Then, always:

- **Scheduled next**: first every pause that is on, each with when it ends: a pause of everything ("Paused now: everything")
  before any other, then the ones that last longest, three outside the fold **Also paused now** and the rest in it. Windows of
  one scope that meet or overlap are one pause, to the end of the last; one with no end within a week says "at least until".
  Then the pause that starts next within a week, also while one is on ("Next pause: acme/web", with its times, "and 1 more"
  where another scope's starts with it), and a pause of everything that a narrower one comes before as well. Then the next three
  starts of the schedules, soonest first, each by its trigger's id, how many more, and how many schedules are overdue: their
  start is more than 10 seconds past, so In line lists the run as due. With none of these it says "No schedule has a start
  planned." and "No pause starts within a week." A pause that starts later is not looked for. The console
  shows a schedule's id only when it is made of the characters a trigger id may hold, at most 200 of them: wider than
  the 176 the triggers file takes since 5.0.0 ([triggers.md](triggers.md)), so a schedule an earlier release made for a
  longer id still shows by its id and can be removed; one written into Valkey by hand may be neither, and
  then no other name stands in for it (not the schedule's job name, `local` for every one): it is counted here, not named, and
  the fleet page's Schedules table shows it as "-", with "-" for its stalls, beside its pattern and next run. Pause windows
  that could not be read, or do not load, are said so;
- **What each queue holds**, a fold: the shared `pi-jobs` and each registered host's queue by its name (`@build3`): paused,
  how many wait, how many are delayed, and how many the pause holds; then each other queue that still holds jobs in
  line, most often one whose host left the registry ("3 in line, its machine not in the registry"); a queue a
  host left behind with nothing in it is not listed. One Valkey answered with an error says "not read".

### First run

Setting up is one page for a subscription and then a talk of five questions (#1762). Both have one question on the page and no menu.

**Which subscription may pi use?** (`/setup`) Sign in to Claude, ChatGPT or Google AI Ultra, to more than one if you like, or choose **I have an
API key instead**. The steps are those of [Subscriptions](subscription-auth.md), and the machine that runs the console keeps the sign-in.
**Go on** comes once there is one.

**The machine gets ready meanwhile.** After the one yes of `up --console` the console starts the queue, the network proxy, the worker and the
box that jobs run in by itself (`pi-dispatch setup ready`). One small line at the foot says how far it is and opens to the four. Only one that
does not start is more than that line: it says what to do, with **Try again**. Nobody has to wait for it.

**Then the talk** (`/setup/talk`):

1. **What shall I call you?** Home greets you by that name. The audit log keeps the name you sign in with.
2. **What may I take off your hands?** Pick as many as you like, or say it in a sentence. Words that fit one of the choices pick it for you. A
   sentence that fits none is kept, and Ask pi can draft an automation from it once everything is set up.
3. **Where does that work live?** For GitHub, one press makes pi its own App and GitHub asks which repositories it may open
   ([from the console](github.md#from-the-console)). For GitLab, Forgejo and Azure DevOps it asks an address and a token, and a
   label there starts work once you added the webhook ([GitLab](gitlab.md), [Forgejo](forgejo.md), [Azure DevOps](azure-devops.md)). A folder needs no git
   host. A digest, posts or sales work in a folder and ask one thing more, such as what pi should read.
4. **Shall I set this up?** The one look at what will be made: the projects, what pi does in them, the subscription and models, and the most it may
   cost in a day. **The lines it writes** shows the change to each file. **Set it up** writes them, and **Undo all of it**
   puts the files back byte for byte, unless somebody changed one since. On GitHub pi asks for news of the repositories you picked alone
   (`POLL_REPOS`), so no work starts outside the projects and their limits. For one you add on GitHub later, add it to that list on Settings
   too. A list you made yourself stays as it is, and the page names what it leaves out and what it adds. A deployment that GitHub sends its
   events to hears of every repository the App opens, now or later, and the page says that too.
5. **A first task**, from the newest open issues of the first repository that has some, or in a sentence. Start says once more what it may
   cost, adds the label of what you picked (`pi:fix`, or `pi:answer` for support questions), and then says what became of it. While the machine
   is still getting ready the issues stand there without Start. pi starts nothing in a repository where it could merge by itself, so where the main branch is not protected the page asks for that
   first, and offers the issues once it is ([what counts on GitHub](github.md#which-branches-count-as-protected)). Work in a folder alone
   starts by the clock: there the last page says what now runs by itself and when, and asks for no task.

Buttons answer every question, and questions 1 to 3 need no model, no job image and no worker. The answers stand in `setup-talk.json` in the
deployment and not in the browser, so another browser goes on where you were. **Go on later** leaves the talk, and Home has one line to go on with.

- **Connecting git writes its key at once**, as a sign-in does. Projects, automations and limits are written by Set it up only.
- **The console starts once more by itself** after Set it up where a git host was connected, since it reads that address when it starts. The
  page goes on by itself a few seconds later.
- **Undo leaves what someone changed since**, and says what it left. A start of one of these automations that no machine took yet is called off. `POLL_REPOS` stays too: change it on Settings. Where the console was stopped while it
  wrote, the talk says so and one button puts the files back. The App at GitHub stays until you delete it there. After it the talk is
  open again with the same answers, also when tasks ran in between.
- **A viewer or an agent** reads that pi-dispatch is being set up, and has no button.
- **Where the console may not set its machine up**, or on a deployment without that one yes, `/setup` is the list below.

Home is the usual page all along. When the first task ended, it says so once, with what can come next. A deployment that keeps an
[always-on automation](residents.md), or where a question, a goal's decision or a task further than its first steps waits, is in use already
and has no line about setting up. Neither has an established one after a month without work: the workers keep in Valkey that a run ever ended
here (`runs:ever`), and that stays when the run records expire.

**Do it by hand** opens the list with every step and its button (`/setup?by=hand`). Once pi-dispatch is set up, `/setup` is that list:

- **What is left** stands first, each step with what it waits for and its button. When a step is about another machine, the button asks that
  machine, or the step says that it is done there. What is ready stands small under it.
- **Add a model** saves a provider key, or leads to the ChatGPT and Claude sign-in. Saving makes no paid call.
- **The rest of it** has a line for each of these, and opens it in place:
  - **Services**: the worker, the receiver, the egress proxy, Valkey, this console, the [model relay](model-relay.md), the network
    keeper, the GitHub poller and the watch collector, with **Install and start**, **Start**, **Stop**, **Restart** and **Uninstall** where this console can do it.
    The preview of an install or an uninstall shows the service file. What it cannot do says why.
  - **Run doctor**, which checks all of this again.
  - **Let someone look along** makes a private link that works once, for a day. They see where work is, and no titles or text.
  - **A first automation** opens a filled-in form. Once automations are on, it gives each schedule's next start, and **Start it now**.
  - **A GitHub App** is made from this page ([from the console](github.md#from-the-console)).
  - **Or in a terminal** has the command of every step.

Uninstall stops the service and removes its file. Your settings, keys, runs and queue stay. It takes away only the worker's and the
receiver's own service; `pi-dispatch service uninstall` in a terminal also removes the proxy's and the keeper's.

The command of every step stands under "Or in a terminal" (#1293). Where the browser cannot do a step, a line says
why: no grant (`--host-setup`), a read-only console, or another host's step. A command with a placeholder says
what to put there under it. Every host's Doctor card on its own page has Run doctor, and so has its card on Fleet where the result is old or missing, and so does each
first-run step that names doctor (see [Host operations](#host-operations)).

From an empty folder, one command does all of it (Mac and Linux):

```bash
mkdir my-dispatch && cd my-dispatch
npx --yes --ignore-scripts @edgehero/pi-dispatch@5.9.1 up --console
```

[`install.sh`](../install.sh), a file of each release, does the same in `~/pi-dispatch` and brings Node.js along where it is missing ([README](../README.md#install)).

Run from npm's cache, `up --console` checks the platform, the folder, the deployment's settings, the tokens file and the
service manager first, so a refusal leaves nothing behind. It then lists what it will do and asks once: **y** for yes to
all, **a** to be asked before each step, anything else to stop. Yes means exactly `--yes`: every command is still printed, and
anything `--yes` does not cover still asks. It also lets the console start the worker, the proxy and the job image by itself, so the page
opens as soon as the queue answers. How that goes is in `setup-ready.json` in the folder. It installs the exact worker, admin and pi versions into the folder, with
install scripts off, and hands over to the folder's own binary. It refuses your home folder, a folder inside a cache, and
one that holds other files and is not a deployment. If a later step fails, Docker not running being the likely one, it says
what to run next. On a folder that is already a deployment it asks before each step instead.

The same thing by hand, for a folder you want to control yourself:

```bash
umask 022    # Debian and Ubuntu give 002, and setup refuses files your group could change
npm init -y
npm install --save-exact @edgehero/pi-dispatch@5.9.1 @edgehero/pi-dispatch-admin@5.9.1 @earendil-works/pi-coding-agent@1.12.0 --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
./node_modules/.bin/pi-dispatch up --console
```

A worker-only `npx` cache cannot become a service. A durable worker with no admin package refuses rather than installs. Neither
package, nor any folder above one, may be writable by its group or others. Under the umask of 002 that Debian and Ubuntu give a user with
a group of their own, npm installs everything that way; `up --console` then names the first such path and says to run `chmod -R go-w` on
the deployment, and `umask 022` before the next install (issue #1354). The one command install sets that umask itself.
Bootstrap preserves existing tokens, or creates an operator hash and discards its durable plaintext. The name defaults to
`operator`, and `--name` chooses another. It starts only the console service and adds a `./pi-dispatch` shortcut to the
folder's own binary, then opens your browser on `/setup`, signed in.

To get back in at any time, from the deployment folder:

```bash
./pi-dispatch console
```

It starts this deployment's console service if it has stopped, then signs you in. On your own machine it opens the browser and
prints no link; press Enter if no browser appeared and it prints a fresh one. Over SSH, or for a console on a unix socket, it
first shows the tunnel to open, then waits for Enter and only then makes a link, so the 60 seconds start when you can use them. A link works once.
`pi-dispatch-console link` still prints a link to pass along, and its `--name` can be left out when there is one operator.
Multiple operators require an explicit choice. On Windows the command opens the page and you paste a token.
`/dispatch setup` offers the same browser route and retains its terminal guided route.

The steps keep this order:

1. **Deployment** shows the deployment's last folder, never its full path.
2. **Queue** says whether Valkey answered, never its address.
3. **Console token** recognizes operator, viewer or agent. An operator invites a viewer on Access (`/settings/access`),
   a link that works once, for a day, under the host setup grant.
4. **A worker** uses the host's actual heartbeat or queue connection. A stale or unreadable observation says Check.
5. **Egress** uses published doctor checks and the actual Connections allowlist count. OpenShell uses gateway
   policy, so its instructions lead to Connections rather than a Docker/native-Podman proxy action.
6. **Provider key** uses doctor's credential check, never a sample credential or a successful key write alone.
7. **A first trigger** offers editable label-fix, nightly-tidy and comment-answer recipes through the normal
   trigger editor. Opening or cancelling a recipe writes nothing; saving still needs its preview and Confirm.
8. **Forge credentials** are optional for local cron jobs. The GitHub App is made on this page's **GitHub App** card
   (#1265, `OQ-054` resolved): Create on GitHub (writes nothing, opens GitHub's form from the host's own address in a
   new tab), the address GitHub sent your browser back to where that browser is not on the host, Write the key on the
   host, Install on GitHub's own page, the installation read back, and the key copied to other hosts sealed to each
   one's key; the merge identity's App the same way ([from the console](github.md#from-the-console)). The console's CSP
   is unchanged: GitHub's form is the host setup's own page. `pi-dispatch setup github --webhook-url '<receiver URL>'`
   (or `--no-webhook`) folds below, for a console without the grant.

Ready, Starting, Not yet, Check, To do and Optional are distinct. A step the console could not read says Not known
instead, and the count names those apart ("5 of 8 left, 4 not known"): with Valkey down that is the worker, egress
and provider steps, and the forge step when the triggers file holds a forge trigger (it stays Optional when the file
holds only cron triggers). The trigger step still reads the triggers file; when that file is there and cannot be read,
the trigger and forge steps say Not known, with Valkey up or down. An accepted worker start stays Starting until
a fresh heartbeat arrives; a 90-second wait ends in a named timeout with recovery. Provider, egress and forge readiness separately use
fresh doctor observations. Partial, stale
or missing records cannot make a step Ready. Every role sees the safe live steps; viewer and agent pages have
no setup mutations. Read-only operators retain terminal guidance, folded. Shared panels never carry a person's name,
service account, secret, private invitation or Valkey address; the GitHub App card names who started a setup, never
the address of GitHub's form, which only that person's confirm carries.

Host actions require the process argument `pi-dispatch-console serve --host-setup`. Install it persistently with
`pi-dispatch service install --console --host-setup`. Existing consoles have no grant; `.env`, a deployment pointer,
a browser request or a fleet host row cannot enable it. Reinstall without the flag and restart to revoke it.
Linux user systemd and macOS LaunchAgents are supported; Windows, system services and foreign/shared units use the
terminal. Each supported action has its own preview, Confirm, audit intent and Undo explanation.

Worker and installed receiver services can be installed/started, stopped, restarted or uninstalled. The preview names the
actual unit dependencies and, for worker starts/restarts, timestamped waiting/manual/cron exposure and reserve
estimates. An incomplete scan refuses. Starting can consume waiting work and arm cron; later arrivals still pass
the normal admission gates. Setup itself reserves no budget. Queue scans bypass the display cache; ambiguous
job ids or a changed reserve environment refuse. Review conflicting shell/deployment overrides and restart the
console before previewing under changed paths, provider defaults or dollar limits. Saving only a key does not
require a console restart. Stop, restart and Undo may interrupt in-flight or
newly admitted work; stopping cannot undo spending. Egress is start-only for a safe, owned local proxy. Replacement,
restart, removal, rules refresh, adoption and uncertain ownership require the terminal.

All setup mutations share the deployment lock, including viewer writes. A crash can leave
`.pi-dispatch-setup.lock`. Inspect its PID and the external service/file effects on the host first; remove it only
when no setup operation remains. The console never guesses that a stale lock is safe to remove. **When a step is refused**, folded under
Services, lists every refusal with what to do about it.

**Run doctor** is an explicit non-live, non-fixing observation. Its setup mode withholds probe containers, sweeps
and container-based forge authentication probes; the published warning says which probes were withheld. It makes
no paid provider call. Ordinary terminal doctor keeps its existing behavior.

The permanent **Provider API keys** card on Connections lists configured keys, including providers not currently
used, the default and referenced providers. Select a provider explicitly, then **Add key** to an empty slot or
**Replace key** to overwrite its existing deployment key through a separate danger confirmation. Shared slots name
every affected provider. Saving preserves the default provider, models, roles, routing and egress. Presence means
the slot is set, not that the key works or a running worker has loaded it. Incomplete sources remain unknown.
A row also names the triggers that bring their own key for its slot: those whose `run.secrets` binds the provider's
API-key variable for the model their jobs run on (a model role in the project the job lands in, as doctor resolves
it; a watch rule takes no role), a random candidate or a fallback the trigger may switch to, a watch rule's `decide`
model or an auxiliary model, a cron trigger by its id and any other, a watch rule included, by its row, with the
variable's name and never a value ([the provider key as a run secret](secrets.md#the-provider-key-as-a-run-secret)).
A trigger that reaches the slot only through its `decide` or auxiliary model says so ("for its decide model", "for its
auxiliary model"). After the triggers it names an answer rule (by its id) or the `zeroTouch` section whose own
`secrets` declare the variable ([a key of the rule's own](answer-rules.md#a-key-of-the-rules-own)), with "for its
decision model" or "for its grouping model" where only that model runs on the provider. Every call their jobs make to
that provider spends that key instead of this host's credential, so a slot can read Not set while they spend. Where this host refuses those jobs before they spend, because the row is a managed subscription or this host's
`PI_FORWARD_ENV` names the variable, the line says that instead. A line under the list says once that another host
refuses them where its own forward list or bindings do, which no host publishes to the console, and, when it applies,
that the projects file or a `PI_MODEL` line could not be read, which widens or leaves out what the lines say.

The field is write-only and limited to 4 KiB. Shadowed credentials, managed-subscription bindings, unsafe files and
changed inputs refuse. Preview clears the browser field; changing provider or mode, Cancel, expiry, session end
and shutdown discard the private 60-second ticket. Re-entry is required after failure or expiry. Neither the value
nor a secret-derived comparison hash appears in previews, audit or live state. No previous key is retained for
Undo. Saving does not reload a running worker; restart is a separate confirmed interruption. Keep the previous
provider-side key valid until reload is verified, then revoke it at the provider if appropriate.

Provider-specific **Get API key** links and short guides include OpenAI, Anthropic, Gemini, OpenRouter and DeepSeek.
See [Provider keys](provider-keys.md) for creation and replacement, and [Subscription authentication](subscription-auth.md)
for host sign-in. Subscription credentials use a separate managed connection; this form does not import raw
subscription tokens or perform browser OAuth. Setup keeps a management link after its provider step is ready.

### Invite someone to look along

A viewer sees where work is, what it delivered and what it cost: no titles, no text, and no button that changes something.

1. On **Settings > Access**, give a name and choose **Make the link**. The link shows once, on your screen alone. Send it yourself: whoever holds it can come in.
2. It works once and for a day. They need a way to reach this console, a route or their own tunnel.
3. Opening the link does nothing yet. The page says who invites them, and **Come in** signs them in. A chat app that opens the link for a preview does not use it up.

They get a session, not a token. When it ends, invite them again: they keep their name.

What they see is your console with the same numbers in the same places:

- A task by its number and a goal by its day. No title, question or anything pi wrote.
- **Waits for ops or sam**, where you read Needs you. They read the names of the people who can answer, and who invited them, and nothing else about anybody.
- Nothing in purple, since nothing waits for them, and no button that is not theirs to press.
- On a page that is not for them: whose it is, and the way back to Home. On a phone Projects stands where Ask pi stands for you.

| On Access | What it does |
|---|---|
| **Take it back** | The link stops, and the name goes out of the list. If they came in a moment before, it says so and changes nothing. |
| **Revoke** | They are signed out at once in every browser, and a link they have not opened stops. |
| **Make the link**, for a viewer you have | A new link for the same name. The older one stops. |

Sign everyone out stops every link that was not opened, and so do a new token for that name and another role.
If the link could not be made after the name was saved, the page says so: invite them again.

Without JavaScript the checklist, commands, details and recipe navigation remain readable. Mutations stay disabled
with instructions to use the terminal; no GET request starts a process or changes a file.

### Host operations

A person can ask a host's own worker to do these things from the console, each a preview and a Confirm like any other
change, each with its audit row:

- **Run doctor**, on every host's Doctor card (Fleet and the host's page), on a refused run's "Why it was refused" and
  on Set up. The worker runs the full doctor there, as its scheduled run does, stopped at 120 seconds; one at a time.
  The page says the run was asked until its result is published.
- **Restart the worker**, on the machine's Settings, under Services. Once its jobs finish, by a deadline of 1 to 240 minutes
  (past it, the worker restarts anyway), or now, which interrupts what runs (a durable run recovers on its own). Only
  that worker stops taking jobs: the shared queue is not paused, so other hosts go on. The preview names the jobs it
  waits for or interrupts. The page says the restart was asked until the worker's start time changes.
- **Restart the receiver**, beside Connections' "Live receivers do not serve ... yet", on each live receiver's host.
- **Start the egress proxy**, on the machine's Settings, and on a run refused because its host's proxy was stopped.
- **Allow, block or remove a host for everyone** (`egress-allow`, `egress-block`, `egress-remove`): each live host writes its own
  lists and its proxy reads them once. The preview names each host that cannot take it and says what stays as it was. A
  project's and an automation's lists are the same three actions, written to projects.json and triggers.json ([allow and
  block a host](egress.md#allow-and-block-a-host)). A person's alone, on Fleet's [Network](#network).
- **Open any site to a project, or close it again** (`project-any-site`), in the project's Settings and on Network. Before it opens, up to three machines are asked who may write an issue in its
  repositories (`issue-writers`). That reads the repository with the machine's own forge access and writes nothing. A person's alone.
- **Reload the rules** and **Take the new rules** (`host-proxy-reload`, `host-proxy-rules`), on the machine's Settings under Network proxy: the
  proxy reads the lists again and keeps its connections, or takes the rules of this release and restarts, which cuts the
  tunnels of the jobs that run. Your own lines stay.
- **Pull** the job image (`host-image-pull`), on the machine's Settings, on its disk's page where Docker has no image left, and on Fleet.
- **Free space now** (`host-disk-clean`), on the machine's page and its disk's: its preview is what the worker would remove and what stays with the reason,
  and it judges each thing again right before it goes. A danger confirm.
- **Ask for its images** and the ticks beside them (`host-image-list`, `host-image-adopt`), on the machine's Settings.
- **Try another agent** (`host-agent-try`), on Settings > Updates: [a trial](agents.md#try-another-agent) in a container without a network. It costs nothing and no job changes.
- **Read the worker's log** (`host-log-read`) and **Check a venue for real** (`venue-check`), on the machine's Settings.
- **Read a machine's settings** (`host-settings-read`): its `.env` and its runtime settings, on the Settings pages. A secret is only
  named as set. The answer stays on this console for ten minutes, on no disk, and a page asks a machine nothing until you press Read.
- **Try a secret bundle** (`host-bundle-try`): the machine asks the bundle's resolver, as a job's start does, and names the variables it
  gives. No value is shown or sent, no job starts, and it costs nothing.
- **Look for newer packages now** (`host-updates-look`), where `PI_UPDATES_LOOK` is on. It installs nothing.
- **Read and change the global files** (`host-global-read`, `host-global-write`): the persona (`APPEND_SYSTEM.md`), the skills
  and the model providers (`models.json`) in the machine's [global pi folder](global-pi-overlay.md). Every job there gets them from its next
  start. The machine refuses a text with a key in it, one pi would not load, and a change made from an older text than it has now.
- **Declare a model server or a private device** (`host-endpoint-set`) on a machine: its name, its address with the port, and how many
  jobs may use it at once. The machine writes its own file, makes its proxy's rules again and has the proxy read them. Every job there may
  reach a model server; a private device only the automations [granted it](egress.md). Undo puts it back.
- **Add an integration** (`integration-add`), **a server of your own** (`mcp-server-add`), and take either out (`integration-remove`): on every
  machine that runs, or on one ([integrations](mcp.md#integrations)). Each machine puts it in its own list and opens its host on the egress allow
  list. A machine that could not is named, and the others go on. No automation uses it until you turn it on there. An integration only reads, unless you
  tick that pi may write too. Added again without that tick, its name that writes is taken out.
- **Connect a forge** (`host-forge-connect`): GitLab, Forgejo or Azure DevOps with its address and a token. The machine asks the forge once
  whose token it is and writes nothing if the forge says no. The console makes the webhook secret and shows it once: paste it
  into the forge's webhook form. A receiver that had no way of checking set gets `token` for GitLab and `basic` for Azure DevOps.
- **Move them** (`host-jobs-move`), on the page that [renames or retires a machine](#retire-or-rename-a-machine): the jobs in line for a machine, given
  to the others while it works on. The preview names each job, up to 40 for each place, and where it goes. No Undo, since a job is not sent back.
- **Make the line** (`host-join-line`), on [Add a machine](#add-a-machine): one line for one new machine, good for an hour and one use. The press is the confirm. Five may wait at once.
- **Take it back** and **Take it off** (`host-join-drop`): a line that nobody used, or a machine's password. That machine is out at once, and no other notices. No Undo: make a new line.
- **Give it its own** (`host-own-password`), on a machine's Settings: a password of its own for Valkey in place of the shared one, sealed to that machine and tried there first. It starts again with it once its jobs are done. A console or a panel that runs there keeps the shared one until you start it again.
- **Send it** (`host-key-send`): a provider key or a git account of this machine, sealed to the new one. The page and the log never show it.
- **Rename a machine** (`host-rename`), on the machine's Settings ([rename or retire a machine](multi-host.md#rename-or-retire-a-machine)).
- **Remove a leftover**, and **Remove all leftovers**, on the machine's page under Jobs: a job
  container that was not seen to stop when its job ended, or one left from before the worker started. The preview is the
  host's own list of what its runtimes show in this deployment's job namespace and no job running there holds (a sandbox or a resident
  service is never in it), each with its runtime, at most 32 at a time; a runtime that could not be listed is named. The
  worker asks again right before each removal whether a job took it, then removes it, and the answer says what happened
  to each. A danger confirm: a removed container cannot be brought back. The host budget gives its room back within
  seconds.
- **Import pi packages**, under Connections' Staged pi packages, for this console's own host: its worker copies the
  credential-free part of its own pi setup into the overlay every job mounts and stages its pi packages, as `import-pi
  --with-packages` does on the host, stopped at 10 minutes. The preview names what it copies and each extension and
  package it stages (a danger confirm where it stages any, since their code loads in every job), and refuses a host with
  no overlay folder, no pi setup, or a key written into its models.json. The card says an import was asked until what
  it staged shows.
- **Sign in**, **Sign out**, **Read usage** and **Authorize one quota trial** for a login of a subscription, on its
  card under Connections' Subscriptions (Read usage and the trial on Change models, under Plans, too), done
  by the worker of the host that owns the connection, where its credentials are kept
  ([signing in from the browser](subscription-auth.md#signing-in-from-the-browser)). Sign in starts that host's own
  `auth login` for at most five minutes, one at a time on a host; the connection's box then shows the provider's page as
  a link to open in a new tab, a code to type there, and a box for what it asks (Claude's code, or for ChatGPT and Google the
  whole address the browser ended on), which the console sends to the host sealed to its key and keeps nowhere; Cancel ends it, and a reload picks
  it up again. Only the person who started a sign-in sees or answers it. Sign out is a danger confirm (its jobs wait until
  it is signed in again). Read usage says each window's percent used and reset in its answer. A host whose worker
  publishes no seal key gets no Sign in; on this console's own host whose worker takes no requests, **Sign in here**
  (host setup's browser sign-in) stays.
- **Upgrade** (issue #1293), on Fleet's card of a host whose worker runs an older release than this console ("Upgrade
  build3 to 5.7.0"), on the machine's page (The rest of it, Labels and versions) and its Settings (Services, any release you type),
  and as the lever of a job that waits for its host's upgrade (`newer-release`) on the System page's In line, Fleet's
  line and Jobs, and the job's own page. The preview names every package it moves and to which version, the exact pi that
  release pins, what restarts (the receiver where its service there is this deployment's, then the worker once its jobs
  finish, or after 30 minutes), what does not (a console service on that host keeps its release until it is restarted
  on its own), the mixed-version rules that apply while the fleet moves, a newer published release where the registry
  knows one, and how its last upgrade ended. It is a danger confirm: it changes the code the host runs. The worker
  installs exactly those versions with npm in its deployment folder, under umask 022 whatever its own, with no install
  scripts, checks that what npm installed is what the preview named and that what its services run belongs to its account
  alone, restarts the receiver and then itself. Its
  Undo upgrades back to the exact versions it replaced, and only Undo goes back. A deployment that is not an npm install
  (a git checkout or a linked package), a release the registry does not have, or files its group could already change
  (the umask of 002 Debian and Ubuntu give, issue #1354) are refused, with what to do; nothing is installed. The page
  says the upgrade was asked until the worker is back on the new release.

The preview is what the host itself planned: it asks the host for a plan, and its button sends the plan's digest back,
so a host that changed since the preview refuses and nothing is done. A restart cannot be taken back.

Two more are buttons on other pages and done by the console itself: **Pin** on a host's page beside a kept workspace
past its window (Sandboxes' own Pin), and **Resume the deployment's Valkey** on Fleet and its Jobs where this console's own
environment and the deployment's `.env` name two Valkeys, so Resume everything refuses: it resumes every queue on the
`.env`'s Valkey, the one the workers read, and nothing on the other, as `pi-dispatch resume --valkey-url <it>` does.
Two more are host requests on other pages: **Update pi on** *host* on Updates, for the pi the host's worker account
runs as its own ([Updates](#updates)), and **Run canary** on Change models, a paid model canary on the host that kept the
runs it replays ([`canary.md`](canary.md#run-canary-from-models)). A worker that stops or restarts gives each child it
runs a SIGTERM and up to 20 seconds before it kills it, so a canary stops its replay's container and gives the lease
back first. And **Back up now** and **Restore** on the Backup card of Updates ([Backup](#backup)), whose run the
host's service manager keeps apart from the worker, since a backup stops it.

Each command these stand for stays folded below its button ("Or on the host"), never beside it as a second way in; so
does the run page's terminal chat below its Chat, a kept workspace's `pi-dispatch sandbox` and `ssh -t` lines below Open
in Terminal, the opener's one-time install on your own computer below that, and the host page's capacity report below
the seven days it draws.

When a host's worker runs older settings than its `.env` says, Fleet says so on its card and names the keys to an operator, never
their values, with a link to the restart on its page.

Which way a request goes is chosen by what the host can answer: its own worker's request queue when its registry row
says it takes requests, this console's own host included; on this console's own host, when its worker is stopped or
from before host requests and the console has host setup granted, the setup child does it; otherwise the page says the
host's worker takes no requests (naming its version), and folds its command below. A viewer gets no button, and a
read-only console says why and folds the command. A host opts out in its own `.env` (`PI_HOST_REQUESTS`, see
[several machines](multi-host.md#host-requests)).

### Settings per host

A host's settings are forms, each a preview the host itself plans, a Confirm, an audit row and an Undo that writes the old
value back. Where they are:

- **Settings, Defaults for every job, Every setting**: every key of the `.env` with what it does and its value on the machine you picked; Change (a control
  that takes only what the key takes, and when to restart: once its jobs finish, now, or later) and Unset. A key only this
  console's own host may change and one never changed from a browser each say why. A secret's form is
  write-only on any host: a password field, Add a value or Replace the value (Replace its own action behind a danger
  confirm), and when to restart; the value is sealed to that host's own key when you confirm, and a receiver's webhook
  secret also has Generate one ([a host's secret values](secrets.md#a-hosts-secret-values)). A host whose worker
  publishes no seal key (from before sealed values, or one that refused its key file) says so in the form's place.
- **Connections, Provider API keys**: "Keys of" picks the host the same way; another host's key is written by its worker,
  sealed, as a secret row is ([a key on another host](provider-keys.md#a-key-on-another-host)).
- **Settings, How it works for you**: live transcripts, the daily look for updates and Stop for one fault as switches, and behind **All of them** run progress too, each with what it puts in
  Valkey. In the `.env` list under them: kept files per run, and on this console's own host whether a kept HTML page opens as a
  page, and whether its own scripts run (a danger confirm).
- **Updates, How it keeps up**: which hosts look for updates, and the daily look per host.
- **A machine's page, Health probes** (issue #1316): the names a [health target](watch.md#a-probe) can use there. On the console's own machine, and
  for an operator only, also which script answers to each, with Change, Remove and Add a probe. Each writes `PI_HEALTH_PROBES`, and the
  preview names the probe it adds, changes or removes. Where the probes changed since the page was drawn, in another tab say, the change
  is refused and nothing is written: reload and make it again. Setting or unsetting the whole value under Settings is refused the same way. The machine's worker reads it when it next starts, and until then the page says so. A name twice, a path that is not absolute and a name the
  worker refuses are said at the preview. Another machine's probes are set on that machine.
- **A machine's page, Settings** ([above](#a-machines-settings)): its description and labels, how many jobs run at once and the
  budgets, its venues and what it asks of them, what it keeps and for how long, the disk's marks, the egress policy and the
  overlay's extensions; where doctor says the concurrency is above the host's slot budget, Lower it.

A secret's preview never shows its value: it says whether the slot is set, Add or Replace, what restarts, and the host's
key id the value is sealed to; where that host's key is not the one this console saw first, a line says so and the
confirm is a danger. The typed value is held by the console for at most 60 seconds and one per sign-in, and gone on
Cancel, expiry and sign-out. A webhook secret the console generated is shown once in the confirm's answer, with Copy,
where its host cannot set it at the forge itself, and never again.

A change that widens what jobs may do (egress off, the overlay's extensions or a kept page's scripts on, a raised cap)
says so on its own line and is confirmed as a danger. A change to one of this console's own keys needs the console
restarted: where a service manager runs it, it restarts itself once the change is written, and the restart banner has
Restart the console; where none does, the banner says to restart it on its host, with the command folded below.

### Marks and the help button

A row of a list, and the head of a card whose state is known, starts with one fixed place that holds at most one mark. Its
shape says the state; hover it, or let a screen reader read it, for the word:

| Mark | Says |
|---|---|
| **?** on a round ground | Asks you: pi or an always-on automation asked a question |
| **!** on a round ground | Yours to decide: an approval, or a merge left to you |
| A box on a round ground | Yours to do: a To do, which only a person can do and outside pi-dispatch. One held until a day has no mark before it |
| A triangle | Needs a fix: it failed, or it could not start |
| A clock | Ends soon: it still works, and a person has to renew it, as a sign-in to a subscription |
| A check | Ready: it completed and nothing is left for a person |
| Nothing | Nothing there is yours: it runs, it is in line, or what it waits for is not known |

What waits for a person is marked as [Needs you](#needs-you) counts it, so a run whose question was answered since has no
mark. A task that waits without a question, for its failed checks or the merge it left, is marked on its last run, which then is
not ready. Where what waits could not be read, every slot is empty, and no run is ready while such a task names no last run. A viewer sees the same marks, in words that name a person ("Asks a person").
The other lists get theirs as their pages move to the one layout.

A **?** beside a card's title opens what the title means, with a link to its docs page. Press it, or Enter or Space on it;
Escape, a press elsewhere, or opening another one closes it. An open one holds its card still, so a live update never shuts
it while you read. It works with scripts off too, where its own ? closes it.

A row shows two chips at most, what matters most first, and says the rest after them in words.

### Money and times

Money in lists and on Home is shown in one form, to the cent with thousands commas
(`$1,234.56`), so the rows of a column compare at a glance; hover it for the exact amount. An amount spent against a
cap is rounded down, so a window a fraction of a cent short of its cap never reads as the cap (and a spend under a
cent reads `$0.00`); a cap or a price is rounded to the nearest cent. The System page's Limits show both to the cent.

A time says how long ago something happened: `now`, `2m ago`, `3h ago`, then `yesterday 17:39` and `Tue 17:39` for the last
7 days, and after that the date (`1 Oct 17:39`, with its year where it is another one). It is the same on every page, in
your browser's time zone and on the console's clock, and an age goes on being true while the page stays open. Hover a time
for the whole instant in UTC, after what it is the time of where the page knows ("Asked 2026-10-08 15:13 UTC").

Some times are written whole, because you compare them or act on them:

| Where | How it reads |
|---|---|
| A time to come: a schedule's next run, a deadline, "Held until" | the date, the time and the offset, `2026-10-08 17:39 UTC+2`; in a request's facts, whose column is narrow, `8 Nov 15:29` |
| A log: the audit log, an always-on automation's log, what changed on a roadmap, a live transcript | the same; a transcript's entry has its seconds on hover |
| A window's two ends, a budget split's dates | the same |
| In a sentence, after "at" or "since", in a task's story, and a run's Queued, Started and Ended | the time, `17:39`; the day with it on another day, `6 Oct 15:01` |
| In a banner or a line that is read aloud when it appears ("Shown as last seen at") | the date, the time and the offset: it is read once and not written again |
| A day with no time, as a roadmap's "waits since" | the day, `6 Oct` |
| How long something has waited | a duration, `9h 37m` |
| How long ago a host, a resident or this page's own read last answered | counted from the second, `18s ago`, beside the limit it is held to |

The console sends UTC, the same page for every reader, and the page's script says it in your zone, so with scripts off a
page reads UTC and names it. Some times stay UTC on purpose: the hours under the Spend today card's dots (plain `HH:00`,
under a chart of UTC hours), the receiver's counts an hour, the hover tips on the charts (they say "UTC"), the
charts' day labels and daily buckets (UTC days, the budget's), the day rows of the runs list, and the budget split's short
"at MM-DD HH:MM" notice, which uses the panel's words.

### Outcomes and reasons

The console and the `/dispatch` panel use the same words for how a run ended. The run record's `outcome` is `completed`,
`policy` or `failed`; both surfaces say completed, refused (for `policy`) and failed. Some reasons change the word: a
completed run with `awaiting-input` is **awaiting input**, a run with `operator-cancel` is **cancelled**, and a durable
run that was lost and could not be continued (`recovery-cap`, `recovery-checkpoint-absent`,
`recovery-unsafe-extensions`, recorded as `policy`) is **failed** ([durable-runs.md](durable-runs.md)). The record's
`backend` is the **Venue**, the spend page is **Spend** (its insights are the page's content, still at `/spend`), and
the jobs held on a wait are **Held**. The runs page filters and counts by those words: `outcome=` takes `completed`,
`refused`, `failed`, `awaiting-input`, `awaiting-approval` and `cancelled`, so `outcome=failed` finds the lost durable runs too and
`outcome=completed` leaves out the runs awaiting input, and it still takes the record's own `policy`, which lists every
refused, cancelled and lost run, so an older link keeps working ([Finding runs](#finding-runs)). The field names stay
the record's (`outcome`, `backend`).

In the runs list, a run that did not complete shows its reason as a short sentence after its badge, for example
"Refused" and `This project's run cap for the window was already reached…`, except where the word already says why
(awaiting input, cancelled); a completed run shows a quiet badge alone, so the runs that need you stand out, unless it
lacked its flow or an extension, when its badge says so ([What a run loaded](#what-a-run-loaded)). The
sentence is the reason catalog's explanation ([reasons.md](reasons.md)), cut to fit a row: the leading verdict
("Refused:") is dropped, the first sentence is kept, and a longer one first loses its asides (a part in parentheses, a
", which ...," clause) and is then cut at a word with an ellipsis: never on a word like "so" or "the" (except where
backing off would leave fewer than 24 characters), never on a "not" or "no" without the word before it, and never inside
a parenthesis. Hover it for the reason's word itself; click it to list every run with the same outcome and reason. A
reason this console does not know (from a newer worker) is shown as its word with "no explanation yet". A run whose
record names no reason word says "No reason was recorded": a record written by a worker older than the reasons for
infrastructure exits may name none, or may keep an error's own words where the reason belongs, which the runs list does
not show ([reasons.md](reasons.md)); the run page follows the same rule. Only the
record's reason word is ever shown in a list, never a job's own failure text. In pi, the panel's list row says the word
and puts the reason's word last (`✘ failed · 3t · 12.3k · container-never-started`), so a narrow terminal cuts the
reason before the counts, and its run detail prints the whole sentence and the next step under the reason.
`/dispatch runs` says the same word in its OUTCOME column and the reason's word in REASON. The panel's row, its run
detail and that REASON column leave out a reason that is not a reason word, as the runs list does.

**The Venues panel** on `/fleet` lists every venue this release knows, and any venue a newer worker blesses that it does
not. For each one: the hosts that bless it and the ones whose default it is, each host's
`PI_BACKEND_FLOOR`, every property the venue declares (the question it answers, its word, and what the word means:
`enforced`, `asserted` or `absent`, with the switch or the check it depends on), what it serves, who holds the job's
credentials, and for the OpenShell venues each host's engine, mode and whether its gateway was on that host when
its worker started. The hosts' parts are what each worker published about itself when it started; the rest is the
release's own table.
Nothing is checked live from the console, so a word is the venue's declared one: `pi-dispatch doctor` on a host says
whether it holds there. A host running a worker older than this console shows "not published". The runs table has a
Venue column, and in pi, `/dispatch` shows the same view: `u` for the hosts, then `v`.

**Links to the forge** come from your deployment's own settings, never from a guess. A GitHub run links to
`github.com`; a GitLab, Forgejo or Azure DevOps run links to the instance URL in your `.env` (`GITLAB_URL`,
`FORGEJO_URL`, `AZURE_ORG_URL`). When that URL is not set, or the run's target does not look like a repository and a
number on that forge, the page shows the target without a link.

**A parked run** is one that ended asking a person a question (see [sessions](sessions.md)). [Needs you](#needs-you) lists
each one nobody has answered. Its words are the agent's: an operator reads them there, quoted and scrubbed, from the copy
the run handed over; a viewer never does. A request of a run whose image is older has no copy, and its row says to read it
on its issue or run: it is the run's last message, on its run page while its live transcript is kept (24 hours after the
run). A park leaves the list once a later run on the same issue exists, because an answer is a new delivery on that issue.
"The same issue" ignores the case of the repository path and leading zeros in the number. Until that later run ends it has
no record, so the console also looks in the queue: a park with a run queued or running on its issue is **being answered**,
is named under the list with that run, and gets no answer form. The console reads the queue for this at most every 15
seconds while something is parked (a look that could not be read is made again after 5), up to 10,000 queued and running
jobs in all (it reads each job's kind and issue, never its text). When that look cannot see everything, the row and its
task say so and the park gets no answer form, on its run's page neither: a queue too deep to check says so
("answer it on the forge, or wait until the queue is shorter"), because on such a queue an answer already sent can wait
longer than the ten minutes in which a second one would be dropped as a duplicate. The open task says how often the
session was resumed and, for a question asked again, how often it was asked. The count of resumes comes from the session
store, so the console can read it only when `PI_SESSIONS_DIR` is on its own host; anywhere else, and for a pull request
(whose session the record cannot name), it is left out rather than shown as zero.

**A failed job's reason** (BullMQ's message for the attempt that failed) is the one free text the screens show. It
is the worker's own message, trimmed and cleaned, but it can still carry a fragment of something a job touched, so
only the operator role sees it, on the fleet page, in a "Why each failed" element below the failed jobs that you
open per job, never in a list row.

### A run with No limit

A run whose turns had no limit (#1456) reads its turns as taken, "74, No limit", never "of" a number, and a card, **A run with No
limit**, says what could still have stopped it: the cap it ran under, the idle limit and the stall and time limits it ran under, a
plan's window for a run on a plan, and Stop. A run whose automation lifted its own dollar cap has the card too (its record keeps
the word, `maxCostUsd`): its Paid says No limit of its own, its turns are "of" their number, and the cap it ran under is the
deployment's (`PI_MAX_COST_USD`), or none. A run that kept its own cap reads that cap and never names `PI_MAX_COST_USD` for it:
the cap may be its automation's. A paid Confirm of such a job says it holds the deployment's cap, or, where none is set, that a
dollar window refuses it before it starts, and lists what can still stop it. On New task, an automation with No limit says so
under Limit, with what is left to stop its run.

The settings page reads `maxTurns` set to `none` as No limit, and says that it holds for a run whose automation sets no number
of its own, while always-on automations, reviews and follow-ups use 30 turns.

### The page of an ended run

A run's page has one address from start to end. While the run is at work, waits for a person or was refused before it
started, it has [the page of a run that still goes on](#the-page-of-a-run-that-still-goes-on). Once the run has ended and nothing of its job goes on (no
retry in line under the same id, no recovery at work), the page draws what an attempt left behind, and a page that was open
meanwhile turns into it by itself. In sight stands what came out of it, and every other part is a line under The rest of it (issue #1713,
the WorkRunCalm card):

- **The title** is the task's, with Runs and its project in the line above it, for an operator; a viewer reads the task's
  short name. A run on no issue or pull request is titled with its id. **Run again** and **Open the task** stand beside it.
- **What came out** leads: where the change stands, then its checks, its review and whether it merges, a line each, and the one
  button that comes next. **Merge** opens the pull request on its forge: a person merges it there. A run that did not complete
  says why, and what to do. While pi's transcript is kept, an operator also reads its last words here. **In full** opens
  Outcome: what the run did to its branch, whether it was merged as the run left it, what followed the merge, and that it changed CI
  or review files, from its [outcome record](outcomes.md) and the task's [work record](work.md). It says "not read yet" while a look is
  still to come, "not known" or "could not be read" after it, and on a run nobody followed why there is none. A run that ended
  well and left its branch as it was reads **It changed nothing**, and **Completed, no change** in every list of runs.
- **How it looks**: the first two pictures the run kept. Where it kept none, its first three files stand here, as **What it kept**.
- **What pi did**: each step its skill declares, with pi's note, how long it took, and a bar that shows when. A skill without steps
  has the phases pi named, without times. **Transcript** opens under it, for as long as it is kept
  ([The live transcript](#the-live-transcript)).
- **What the review found**: a line for each of the first three findings, an operator's.
- **What it took**: what it paid and, apart from that and never in one sum, what plans carried at list price; then its turns, dollars
  and time against their limits. Turns and dollars have a mark at 70%, where the agent is warned. A viewer reads the time and the turns.

**The rest of it** has a line for each other part this run has, with what stands in it now. A line opens its part under the page,
and a link to a part does the same:

- **Its automation**, and **Tool calls**: the calls and turns, the failed ones kept after the transcript is gone, and every phase.
- **Every run on its task** and **The review**, as below.
- **Related runs**: its parent and children, how deep it stands, refused children, replicas, forks and recoveries.
- **What the agent could read**, an operator's: where the model key came from and, for each provider, whether the job held the key
  itself or a token for the [model relay](model-relay.md), with what the relay counted beside pi's own count; the variables of a secret bundle by name,
  each its value or, on OpenShell, a placeholder where the record tells, the name the automation's own secret took from the bundle; the automation's own secrets and
  what the machine gives every job, by name; whose forge token it was and how that ended; and
  folded under **Its sandbox** the venue, an OpenShell policy's mode, providers, placeholders and rule hosts, private
  endpoints, and why the bundle, the live transcript or steering was skipped. A run on a folder gets a forge token
  only where its automation asks for it (`run.github`), and the page says that instead of claiming one.
  The MCP servers its record holds are named, with those the job held an access token for
  ([Sign-in to a server](mcp.md#sign-in-to-a-server)). A record an earlier release wrote says what it does not tell.
  A run refused before its container started could read nothing: it says so, and offers no workspace, shell or chat.
- **What it loaded**, as [What a run loaded](#what-a-run-loaded) says.
- **Limits it ran under**: turns, dollars and time, what the time limits stood on (idle, stall, a ceiling), the last step
  and the last activity seen, and whether each 70% warning went out ([job limits](job-limits.md)).
- **What it cost, in full**, from What it took: calls, tokens and cache for each model, where the credential came from, the token
  split, the job's cap, and what the cost settled on. A floor is written with ≥.
- **Model, machine and memory**, which opens About this attempt: the task, the attempt, what started it (the person who made the task, a roadmap's drive, a follow-up and
  what it went back for, an answer or a decision, a recovery, another run, its schedule by name, the console, pi-dispatch itself, or its
  automation alone; the automation whose settings it ran with stands beside the others; "not recorded" where neither the record nor the run's id says), how long it took, turns, model and cost. Folded
  under them are the memory's peak against the size given, memory pressure, swap and what the host offered, and **Under the hood**: ids, host, times, exit
  code, session and plan, what each model role took and which were left out, and the raw log.
- **Its sandbox**, an operator's: open what the run left in a terminal, before you merge ([the sandbox
  commands](#opening-a-sandbox)).
- **Kept files**, as [A run's artifacts](#a-runs-artifacts) says, and **Merge gate**: what the gate decided ([merge grants](merge-grant.md)).
- **Hosts it was refused**: each host the network proxy refused, with how often, and **Allow** where the console may change the list.
- **What pi was told**: the messages it was sent and when it read each. **Its question**: what it asked and what came of that.
- **Recovery**: whether the run was lost and continued ([durable runs](durable-runs.md)). **What happens next**, on a run that failed or was
  refused: what stopped it, the cause, putting it right and running it again, with who moves each one on.
- **Go on in your own terminal**: the `pi-dispatch chat` command that goes on with its session, or why there is none.
- **Fork**, an operator's, beside Run again: both start new work from this run ([Re-running a run](#re-running-a-run),
  [Forking](#forking-a-retained-completed-issue-run)). Where one is missing the line opens **When these are not offered**, which says why.

A part this run does not have has no line, so nothing opens an empty one.

A viewer's page has nothing of this attempt's tokens and how its cost is made up, its dollar and time limits, its memory, its transcript and
failed tool calls, phase names and pi's notes, its chat, the secrets it could read, its sandbox and workspace, its session and plan,
its parent and child runs and its raw log, nor the task's title or any action, and the banner at its top names each of them. **This work** is a viewer's as it is an operator's,
what the whole task and each of its runs cost included, this attempt's too, and so are the kept files. A part the console could not
read says that, and is never drawn as empty. What an older record does not hold reads "not recorded", never "none". Old links to a panel of this page (`#p-cost`) lead to the part that holds it now.

#### The raw log

Under **Under the hood** an operator can read the end of what the run's container printed: **Read its last 200 lines**. It is
the file a worker writes where `PI_CAPTURE_JOB_LOGS=1` is set there (off by default), the one `/dispatch logs` reads.

- It is read only when somebody presses, on the machine this console runs on, and only of a run that machine captured. A run of
  another host names that host: the file does not travel. A run nothing was captured of says so.
- Operators only, on a read-only console too, since reading it changes nothing. No viewer, no agent token, no model, no tool,
  no fleet chat and no page's data ever holds a line of it, and neither does the audit log or the console's own output.
- At most the last 200 lines within the file's last 256 KB, each cut at 4,096 characters. It is shown as text, with control,
  terminal and text-direction characters taken out, and the browser is told to keep no copy.
- What the deployment's `.env` and the console's environment hold as a secret is blanked out: a value under a name with KEY, TOKEN,
  SECRET, PASS, PWD, CREDENTIAL or AUTH in it, a URL's password, and every variable `PI_FORWARD_ENV` hands to jobs, whatever its name. So are known
  token shapes and private keys. A value under 8 characters is not looked for. `/dispatch logs` blanks nothing.
- **A secret that only the job held**, such as a bundle's, or a key pi keeps in its `auth.json`, with no known shape, **can still stand in
  it**, as can issue text and what people wrote.
- What was blanked out reads `[redacted]`, and the line above the log says so: only a log shown whole is called "All of it."
- Where this console finds no `.env` of the deployment, the log is still shown, and says first that **this console does not know the
  deployment's keys, so they may stand in it**.

`GET /api/run-log?id=<run>` is the address behind the button: plain text for an operator's session, and 403 for everybody else.

### The page of a run that still goes on

A run that is in line, at work, waiting for a person, recovering, or was refused before it started has this page (issue #1713, the
WorkRunLiveCalm card). Everything on it updates by itself. A run at work opens with the step it is on; in any other state one card
at the top says which it is, in one sentence, with the button that moves it on where there is one.

- **At work.** [About when it is done](work.md#about-when-a-task-is-done) leads, or the step it is on where that is not known, with its skill's steps in a row: done, now and to come, each done one with how long it took. A
  skill without steps has the phases pi named. **What pi does now** under it is the transcript
  ([The live transcript](#the-live-transcript)), an operator's, a line for each thing and growing at the end; **Hold** stops it from
  moving. **Message pi** stands under it, and says whether this run takes messages. Beside them, for an operator, **Changed so
  far** has the lines of the last file pi changed and how many lines it changed in all, read from the transcript; a long change is cut
  there, so the count is then "at least". **What it uses** has the turns and the cost so far against their limits, its model, its
  machine and its tool calls. **Cancel** stands in the head, for an operator, with the same checks as on Fleet.
- **In line.** The card says why it waits, in the words the System page has ([In line](#in-line)): the lock it
  needs, a limit that is full, a pause, a model or a sign-in that is not there now. The one button is what takes it on where
  something does (Start now, or the page of the limit), and other ways stand beside it. A viewer reads where an operator
  changes it. Its transcript attaches when it starts, without a reload.
- **It asks a person.** [The request](#answering-a-request) leads the page, with everything it says and the form that
  answers it. Where this console cannot take the answer, the card says so, and where to answer.
  Answered, or being answered, it leads to the run that took the answer.
- **Its sandbox waits for the answer** ([a sandbox that waits](questions.md#a-sandbox-that-waits)). The card says which way it waits, and
  how long pi keeps its place, with **Keep a day longer** and **Free it now**: [the same line](questions.md#a-sandbox-that-waits) as on
  its task. The request stands under it and is answered here, and pi goes on in the same sandbox. Where the request could not be
  read, **Open its task** leads to it. Message pi is not offered, since nothing in the sandbox can read one. **Cancel** ends
  the run and closes the sandbox. The question stays open, and its answer then starts a new run. **Progress** and the
  transcript stand as they were when it paused, and the time it waits is not counted as work. Once the question is withdrawn, or
  closed some other way, the card says so and the sandbox closes.
- **No sign of life.** Its progress did not change for 3 minutes. That is what the card says, and not that it failed: Fleet
  shows whether its machine still beats.
- **Working again, or in line again.** An earlier try of the same run ended and the worker tries once more. The new try's
  progress and transcript lead, and the card says that what stands beside is the earlier try's. Between the end of the
  last try and its record, the card says that the record is not here yet.
- **Waits for its machine.** Its machine stopped answering, or its disk was full, while it ran. The same run goes
  [once more](sizing.md#when-docker-stops-while-a-job-runs), by itself, when that machine is well again. **Cancel** in the head stops
  that. Run again and Fork are not offered until it has ended or was cancelled, since each would start a second run beside it.
  The queue decides this, and the run's record only where the queue does not answer. Where neither tells, the preview says so; where the
  preview could tell and the press cannot, nothing is queued.
- **Recovering.** An infrastructure fault ended the attempt, such as a lost machine, and the run goes on from its last checkpoint under another id
  ([durable runs](durable-runs.md)). The card leads to that run, and **Recovery**, an operator's, shows both attempts on one line with
  their checkpoints, each attempt with its own cost and never a sum. A recovery in line says how long it waits for its machine.
- **Refused before it started.** **Why it was refused** has the reason and what to do from the [reason catalog](reasons.md), the
  rule that said no, how often the same rule refused in the last 24 hours, and its machine, queue, doctor and venue floor as they are now. Its button is the
  page that puts the cause right: Secrets for a profile, Connections for a sign-in to an MCP server, Limits for a budget. It had
  no container, so there is no Progress, transcript or workspace, and nothing was spent.
- **Cancelled before it started** says only that, and what ran: nothing.
- **What happens next**, on a refused run's page, is as on [an ended one's](#the-page-of-an-ended-run).

**The rest of it** has a line for each other part, as on [an ended run's page](#the-page-of-an-ended-run): its task, its automation, every
run on its task, what the agent could read, what pi was told and when it read it, and its sandbox. A line stands there only where the run has the part.
**In full**, at the step, opens **Progress**: turns against the limit, the tool that runs now and the last steps ([Run progress](#run-progress)).

**About this attempt**, behind its line, holds what is known while no record is written: its task, id, machine, model, when it
started and how long it stood in line, and its limit. In **What it uses** an operator also sees what the run has spent so far (#1603): "$0.42 of at
most $5.00 so far", with "at least" where not all of it is known, as for a call without a price that no plan paid: the run may then be booked at its full cap. It is renewed at most every ten seconds, after a call's
answer, and it is for reading alone: the run settles from its own last line. A run on an older job image says it when it ends.
What nobody knows until it ends says that, such as what started it. The rest of an attempt's facts are written when it ends.

**Its sandbox**, an operator's, says that a shell can be opened once the run ends or while it waits for you, and what to do
until then.

A viewer sees the states, the steps, the counts and the times, and no word pi or a person wrote: no transcript, chat, phase name, note, cost or
command.

When the console finds no record and nothing at work, the card says which it is: the address is not a run id; the job ended and
its record is on another host with no run mirror; its record could not be read (this host's file is not one it can read, or the
fleet's run mirror did not answer); or something else it looks in could not be read (the queues, the live transcript, the
progress), so it cannot say whether the run exists. A page that cannot say answers with status 503; a run the console finds
anywhere, a queued job included, is a 200; and an id it looked for everywhere and found nowhere opens the run-not-found page
([Error pages](#error-pages)). Before it calls a job gone, the console looks for the fleet's queues once more, so a job
queued a moment ago on a queue it had not seen yet is found. Only opening or reloading the page looks again: its live updates keep what the page was told when it opened.

Every reason on this page is a word of the catalog. One a newer worker wrote is shown as that word with "no explanation yet", an
outcome this console does not know is shown as it is, cut at 64 characters, and an older worker's error text is hidden.

### A run a newer release recorded

A run whose record a **newer pi-dispatch** wrote (issue #761), or whose record carries a version no release writes,
shows only what keeps its meaning in every release: how it ended, how long it took and on which host, and its job id, attempt, kind,
project and times, under the sentence "Written by a newer pi-dispatch; only its core facts are shown (id, attempt, outcome,
times, host, kind and project)." Every other panel and the transcript are left out, and the run cannot be re-run from here. Totals on the
other pages leave such records out and say how many ("2 records from a newer pi-dispatch not read"). Upgrade the
console to read them whole.

A viewer's banner names what is kept from them on the page they have: of a run that has not ended the transcript, chat, phase names,
notes and actions, and the failure reasons while no record is drawn, of an ended run [every part of the attempt that is an operator's](#the-page-of-an-ended-run). No
form or command is sent to a viewer.

### This work

A run on an issue or a pull request has **This work** (issue #1309), while it runs and after:
its task across every run on it, from the item's [work record](work.md). The task's pull request (open, a draft, merged or closed, and whether it
is the job's own) with a link to it on its forge, its head's checks ("9 of 9 passed at the head"), its review, whether
it merges cleanly, what every run on the task cost, and each run with why it started (the first run, an answer, an
approval's deadline, a comment, a follow-up, a review, the roadmap's drive) and how it ended, oldest first, the page's own run marked as
this attempt (a recovery's page marks the run it continues). Amounts are written to the cent, every digit on hover.
Under them, when the task was last looked at, or what stands instead: not looked at yet, could not be read (its forge
refused the last read), not followed (as many tasks are followed as the bounds allow), or no longer followed (nothing
moved on it for 7 days); each says what brings it back. Review and
merging read "not read on this forge" where the forge's reads were not measured yet (Azure DevOps for now).

A viewer sees the panel as an operator does: the record the console reads holds no check name and no text, and an agent
token's copy of the page is rebuilt from its closed words and numbers. A cron run, a local run and a run whose item has
no record draw no panel; a record that could not be read says so, with Reload, and
marks the page, never as no work.

### The review

On an automation with a review ([a review after the checks](triggers.md#a-review-after-the-checks), issue #1310), its own or its
merge grant's, a run page has **The review** behind its line, as the card draws it: the second agent's verdict on the head that run pushed, at which
head, when, its own run (a link to its page) and what it cost against its cap, and what it found, a key and one line each, at most
10. The findings are an operator's: the worker scrubbed each line of secrets, and the page escapes it. A rejection says where its
findings went: back to the job as a follow-up of the cause `review` ("round 1 of 3"), or, the same findings twice, to a person,
with **Choose how it ends**, which leads to [the question on the task's page](#how-a-task-ends). An older job image's verdict names no finding and sends nothing back; a review that
never gave a verdict says so and is no rejection. Before a verdict it says what it waits for: every check of the head, or, on a
repository with none, a second look at the same head. Only the newest three reviews of a task keep what they found. A viewer reads
the word and how many; an agent token's copy holds the same counts. Nothing of it is on the pull request.

### What a run loaded

A job starts with what four places give it, and each changes on its own: the host's overlay and staged packages
([global-pi-overlay.md](global-pi-overlay.md)), the repository at its base commit, the trigger, and the image. So two runs
of one trigger can start differently, and a job that lost its flow or an extension can still finish cleanly. Each run's
record keeps what it actually had, and the console reads that record, never today's triggers file, so what a page says
is what ran.

**Where to read it:**

- **A run's page**, once the run ended: **What it loaded**, folded under About this attempt, and open where something needs a look. Its top line says whether everything the trigger asks for
  loaded, or names what did not, with a button to where that is fixed. Under it is one line per kind: pi and its image,
  the model, extensions, skills, MCP servers and tools, plus **Prompt additions** when their source hashes were
  recorded. A fold holds each item and where it came from, what was left out,
  and what no top line mentions: a skill a package had replaced, prompt templates and themes, and an extension the
  recursion guard dropped.
- **The Runs list and the run's Outcome.** A run that completed without its flow reads **Completed, without its
  flow**, and one with an extension that failed to load reads **Completed, with a failed extension**, or says how many,
  or says both. Its record still says `completed`, so no count moves and `outcome=completed` still finds it, and **Only
  problems** lists it too ([Finding runs](#finding-runs)). The `/dispatch` panel's row and a project's recent runs say the
  same.
- **A project's page**, in **What its runs load**: the last 7 days' records, and whether they differ from host to host
  ([One project](#one-project)).
- **Sandboxes**, in **What is in the shell** and **What pi can load in the shell** ([Opening a sandbox](#opening-a-sandbox)).
- **`GET /api/run`**, as `run.loaded` and `run.outcomeNote` ([The state API](#the-state-api)).
- **Which skills it used**, an operator's: its **Used** line names each skill whose file the agent read,
  with where it came from, the flow's marked. It says "none" when the job's runner said it read none, and "not known"
  for a job image of an earlier release (which says nothing of skills), a run with the live transcript off, or one past
  the record's lifetime. A repository's skill names are said here, as an operator reads them in the transcript; a
  viewer reads the counts. A project's What its runs load has the same line, counting the skills its runs of the
  last 7 days used ([One project](#one-project)).

The page of a running job has no such fold yet, because the record is written from the job's exit line. A run from an older
release, or one that never reached its container, has no list, and the page says so rather than guess.

**Prompt additions.** The row shows overlay and repository append-file SHA-256 values, with `none` for an
absent or zero-length source. "SHA-256 of the append files loaded at session start. Role and provider prompts
are separate." No row means the hashes were not recorded, not that no additions loaded. They describe UTF-8
text read by the loader, not the complete request or an extension's child prompt. An extension in the reporting
process can forge a shaped hash. The worker validates its shape and checks for known secret values, but has
no independent copy to attest it. No prompt text appears here.

**What it can name.** Names and versions only of what you staged and configured: a staged package, an overlay extension
by its first path segment, a server the trigger names, pi's own tools, and the tools a package or an overlay extension
brought. What the repository holds is counts, because a repository picks its own names. On a run with a forge link, the
button on a repository extension's problem and the fold's row of repository skills open the base commit, the code that
ran. A failure's path and a fixed kind stay in the job's log. pi's error text is kept nowhere, because it can quote the
module's source. A repository's extension shares the
process that reports this, so the worker checks every name against what it knows, and holds a tool's name, which it has
nothing to compare with, to one closed shape (`INT-RUN-HISTORY-FILE-CONTRACT`). A viewer reads the same lines and gets no
button. No tool and no agent reads the list. A model that reads such a run reads `completed` and, as its `note`, the same word a
row says: fixed words and a count, with no name in it.

**What each top line means, and what to do.** The card's own words say more, including which name, host or commit. Each
line is one of these states:

| State | The top line says | What to do |
|---|---|---|
| `everything` | Everything the trigger asks for loaded, and each MCP server that connected. | Nothing. |
| `left-out` | Everything loaded, and what the trigger's `run.excludeTools`, `run.excludeExtensionTools`, `run.excludeExtensions` or `"packages": false`, this job's overlay switch or this kind of run left out, in green, as a choice and never as missing. A name the trigger gave that this host does not hold, or a tool's that no staged package or overlay extension brought, is said on its own line and is not counted as left out, and the Tools line says "no package or overlay extension brought it" of a tool's. | Nothing, unless you did not mean it: change the trigger, or `PI_GLOBAL_ALLOW_EXTENSIONS` on the host. |
| `host-differs` | This run loaded something from its host's overlay or staged packages that its host still publishes and another host's publication lacks, and which hosts have published nothing. A past run whose name every host has moved past is no difference. | A button opens the host that has it and up to 3 of the hosts that lack it, by name, and the sentence names the rest. If they should match, run `import-pi` on the one that is behind, or Adopt the version on [Updates](#updates). A host that has published nothing has no button, since nothing shows it is behind. A trigger's own choice and a canary's candidate are never counted as a difference. |
| `no-flow` | pi found no skill named for its flow in any tier it looked in. A skill with no description is not loaded and `name` in its frontmatter renames it, so this says what pi found, not what the repository holds. The line says it ran without them only where the record shows the run went on: it completed, took a turn that got an answer, or holds a metered call on a line with no count of turns that is no policy exit. | Read what it did before you trust it. Open the trigger and correct `run.flow` (a scheduled run keeps no row, so its button opens the Automations list on its schedules, where it stands under its name), open the base commit to read what it held, or add the skill to the repository's default branch, the overlay, the skills folder or a staged package. |
| `extension-failed` | An extension failed to load, by whose it was, and, only where the record shows the run went on, that it did. Its path and a fixed kind (`load`, `conflict` or `manifest-dir`) are in the job's log, and pi's error text is not. An overlay held back whole, because pi's ignore matcher could not be loaded while an ignore file was present, also counts as a failure, and logs `overlay_extensions_withheld` with the reason `ignore-matcher-unavailable` and a `root`. The record cannot tell that from the overlay's one entry failing under a name it would not carry, so one failure with no name and nothing loaded reads "failed to load or was held back, and the job's log says which". An ignore file that cannot be read holds nothing back and logs nothing. | The button goes where it is fixed: a repository's opens the base commit, an overlay's the host's page, a package's [Updates](#updates), a skills folder's the trigger. |
| `mcp-stopped` | An MCP server did not answer in time, so the run stopped before the agent started. The queue retries it as any infrastructure failure. The line says it was retried only where the queue holds the job again or the record is a later attempt, and that the queue has stopped retrying only where it says the job failed. | Open Connections, and check that the server answers from that host. |
| `mcp-failed` | An MCP server could not be used, so the run stopped before the agent started. It is not retried, because the next attempt would find it the same ([`mcp-unavailable`](reasons.md#mcp-unavailable)). | Open Connections, and check that the server starts and accepts its credentials. |
| `stopped` | It stopped before anything loaded, after its extensions and skills loaded but before its tools were ready, before its MCP servers started, while they were connecting, before the agent started, or after loading with no answered turn, as a command no extension registers does, and a provider that refuses the credential on the first prompt (the turn counts as it starts, the call as it goes out, and no token comes back). A run that completed, counts a turn a provider answered, or holds metered calls on a failure whose line has no count of turns never reads as this, whatever stage its list reached. A stopped run that shows a turn or a call, or reads `runner-policy` with its list at `session`, says only that it stopped after loading (with its list at `start`, that its runner did not say): nothing says when they came, and such a refusal comes after its servers answered, so the stage is not named. | Read the outcome above it, which names the cause or, for `runner-policy`, what can stop a run this way. |
| `no-agent` | This kind of run has no agent, so it has nothing to load. | Nothing. |
| `running` | The card arrives when the run ends. | Nothing yet. The trigger's page says what it asks for. |
| `not-recorded` | There is no list: an older release wrote this record, or the run ended before its container reported. | Nothing for this run. Later runs of an upgraded worker have one. |
| `refused` | Nothing loaded: the run was refused or cancelled before its container started. | Read the outcome's reason ([reasons.md](reasons.md)). |
| `absent` | This run's runner did not say what it loaded. An older image never says, a runner that died did not get to, and a stop can read the same, and the record cannot tell them apart, so the line names no cause. | If every run on a host says this, check that its job image is this release's. |
| `invalid` | What the runner said did not hold up, so the page keeps only what the worker knows. | Find `loaded_invalid` in the worker's log, which names the check by a fixed word. A re-stage during the run can cause it. Otherwise, read what the repository's extensions do. |
| `cut` | What the run loaded had no room, on its exit line or in its record. | Nothing: the rest of the record stands. |

Under the list an ended run says what it was told of its project and what it proposed (issues #1317, #1328), from its record's counts:

- **Knowledge**: how many standing answers it was given, how many were left out until a person agrees to them again and how many did not fit,
  or why it was given none.
- **Proposed notes**: how many it proposed, how many were kept for a person, and why the first other one was not. Only for a run that
  could propose one.
- **Proposed view**: whether it was proposed for a person to adopt, was the same as one the project had, or was refused and why.

These are what the record says of the run's end. What waits now is on the project's own pages.

An operator has a link to what waits. No note's and no view's own words stand on a run's page. A run that still goes on says that this
is written when it ends.

A smaller line under any of these says what a record left out, and when that was to fit. A name can also be left out because the job's redactor would have changed it.

### Doctor results

Every `pi-dispatch doctor` run publishes what it found to the deployment's Valkey, one result per host, and each
worker runs doctor itself a minute after it starts and then every `PI_DOCTOR_INTERVAL_HOURS` (24 by default; `0` turns
the worker's own runs off). A run the worker kills at its two-minute bound is followed by one more 15 minutes later,
twice as long after each run in a row that is killed too and never longer than the interval, so a slow daemon right
after a restart does not leave the host without a result for a day. The fleet page's **Doctor** panel shows each
host's last result: how long ago it ran, how many checks failed, warned and passed, and every failing and warning
check with its fix, failing first. A result older than two of that host's doctor intervals is marked stale. A live
host that has published nothing is named, so a host nobody checked never looks healthy.

What a result holds is doctor's own sentences with the private parts cut out before they leave the host: a path
becomes `<path>`, a URL keeps only its scheme and host, the value of every variable named like a secret (a token, a
key, a password) and every known token shape becomes `[redacted]`, and the file text a JSON parse error quotes becomes
`<content>`. A secret held under a name that does not look like one, with no known shape, is not recognised, so do not
rely on this to hide one. A passing check is published as its name only. A result is kept for 7 days after its last run. Both roles see
it.

When a file on the configuration page does not load (the triggers, the pause windows, the scoped limits, the projects
or the settings overlay), the sentence quotes the newest published doctor check about that file and names the host
and how long ago it ran. Without one it still says to run `pi-dispatch doctor` for the reason. Run
`pi-dispatch doctor --no-publish` to check a host without publishing. The `/dispatch` panel shows the same lines in
its hosts view (`u`).

### Run progress

Every running job shows where it is. The fleet page's running jobs have a Progress column (Home lists each in pi is working on with its step, and the Timeline page draws each
running job, without one): the
turn, the steps done and failed, the tool running now and for how long, and the phase (2 of 4) when the job reports
phases. The page of a run at work leads with **Progress**: turns against the limit, the same counters, the tool running and its duration, the three most recent steps with how
long each took, and the phase as numbers ("Phase 2 of 4: 3 of 10 done"). An operator also sees the phase names the
agent gave, a bar for the current phase and the note the agent gave with its latest report (a report without a note
clears it); a viewer sees the numbers and the tool names only. A finished run shows the summary its run record
keeps: the turns and steps, the "Sum of step durations" (steps the agent ran side by side overlap, so this can be
longer than the run), the longest step and the "Longest interrupted step" (a step still
running when the run ended, such as a command that hung until the job timeout). A job that resumed a session shows
what the earlier runs did as "Earlier runs of this session". A job with nothing yet says "No live progress: not published
(run progress is off on its host), expired, or no step has been recorded yet." The panel updates itself about every 2 seconds, so a
run page is a live page: its panels and transcript share one connection and one of your token's live-page slots.

- **The counts are automatic.** They need no trigger change and no new job image: the worker reads them from the
  job's transcript.
- **Phases are opt in.** A trigger with `"progress": true` gives its jobs a `report_progress` tool, and the agent
  names its phases with it ([triggers](triggers.md#optional-run-fields)).
- **A skill's own steps take the phases' place.** When the skill [declares its
  steps](workflows.md#say-what-a-skills-steps-are), the panel says "Step 3 of 5: Change the code" and lists them: done
  (the agent has since reported another), now, and not reached. Under the list it says which file and commit they were
  read from. Viewers see them too, since the names are the file's and not the agent's. After the run the same list comes
  from its record, with the last step it reported; that one counts as done only on a run that completed. Under each step an
  operator also reads pi's last note on it, while the run goes and for a day after; a viewer reads that there are notes
  for operators only. On such a run the panel's counts of what pi did read "Tool calls" and "Recent tool calls", so that
  "step" is always the skill's. A step that calls another skill names it under its own name. When the file's steps are not in the form they need, the panel says "steps unreadable, line
  9", the file and what to change; when the job image does not take steps, or the trigger does
  not set `progress`, it says that. For a skill that declares no steps, the panel of an ended run names the skills its text
  mentions as **Possible calls**, read from the repository or the folder as it was last read and not from the run: a guess,
  and said to be one. It says nothing where that was not read.
- **It is advisory.** The agent can write its own transcript, so a phase or a count can be wrong on purpose. Nothing
  decides anything from it.
- **Phase names and notes are the agent's words.** They are redacted like the transcript and shown to operators
  only, and never in a list, in `/api/state` or in the run record, which keeps numbers and a skill's declared steps.
- **Where it comes from**: each worker writes one small Valkey key per running job, kept 24 hours after the run
  ends. `PI_RUN_PROGRESS=0` on a worker stops it.
- **A stale job says so.** The worker rewrites a running job's key at least every 30 seconds. When it has not changed
  for 3 minutes the worker has probably stopped (a crash, a kill, a lost Valkey): the run page says "No sign of life", with "No update
  for 4 min; the worker may be gone.", the Progress column ends with "no update for 4 min; the worker may be gone",
  and the running ages stop counting.
- **A job without a step says so.** When the AI has taken no step for an hour and something keeps the job going, the run page
  and the task's card, row and panel on Tasks say how long and what: "No step for 2 h 10 min. Kept alive by network traffic."
  A step is the AI's here, never the skill's. Nothing is asked of you ([job limits](job-limits.md#a-job-that-has-taken-no-step-for-an-hour)).
- **A retried job.** A retry keeps the job's id. While the next attempt runs, the run page shows it live under "Working
  again": an earlier try of this run ended, and this is the one after it. A running job's row never shows the
  final numbers of the attempt before it.
- **A recovered run** (`run.recover`). A recovery has its own job id (`<run>.r1`), so it is not a retry: its page
  shows the run's live progress, and the page of the attempt it continues says "Recovering", with a link to the recovery
  job, how far the recovery is, and folded under that the attempt's own numbers.

The `/dispatch` panel's running rows show the same, with the phase name clipped.

### Which key a run spent

**Tokens and dollars**, on the page of a run with a record, has a **Credential** row: where its main model got its key. "the trigger's declared key
OPENAI_API_KEY" is a key the trigger named in `run.secrets` (an answer draft says "the answer rule's", a question grouping
"the zeroTouch block's"), "the host's key" a key in the worker's environment, "the host's pi login" a key from pi's
`auth.json` on the host, "a subscription connection" a connection's access, and "no key (keyless)" a keyless endpoint
([secrets](secrets.md#the-provider-key-as-a-run-secret)). It names the variable and never its value. The row is on an
operator's run page; a viewer's run page draws neither, as it draws no cost and no secrets. `/api/run`
carries it as `mainCredential`: to an operator with the variable's name, to a viewer and an agent token as the word alone,
since neither is shown a secret's name; `dispatch_runs` gives the word alone. A run refused before its container
started, one whose container never started (the runtime's never-started exit, with nothing spent), and one an earlier
release recorded, show no row.

### A run's artifacts

A forge job may leave files in `/artifacts` (a screenshot of what it ran, a test report, a log), and the worker keeps
them for `PI_ARTIFACTS_RETENTION_DAYS` ([artifacts](artifacts.md)). The run page's **Kept files** lists them: each
name opens the file, an image is drawn small under its name and opens whole, text opens inside the console
([A kept file inside the console](#a-kept-file-inside-the-console)), and anything else downloads. A file that was not kept is one line with its reason. **Viewers see this card and can open the files**, since
the evidence is for a pull request's reviewer; text files were cleaned of the job's secrets, images and other files were
kept as written, so a screenshot shows whatever the job's screen showed. An agent token cannot open them. A file the run's own
request named (issue #1405) is an operator's alone: an operator's card lists it, marked "part of its request: operators
only" and with no Pin, a viewer's says how many there are, and its address answers a viewer `403`
([artifacts](artifacts.md#a-file-a-request-shows)). Where the run's request could not be read, that is every file, and the
card says that instead.

Each file is served at `/api/artifact?id=<job id>&name=<name>`, looked up in the run's manifest, never a path, under a
policy of its own: a sandboxed page that may run, load and send nothing. Only the four image types and plain text are
shown in the browser; every other file is a download. Opening one is not written to the audit log, as reading a
transcript is not. Where this console's host sets `PI_ARTIFACTS_RENDER_HTML=1`, a text file that opens with
`<!doctype html` opens as a page, under a policy that lets it use its own inline styles and inline images and run, load
and send nothing ([artifacts](artifacts.md#on-the-console)). A resident's pages are served the same way, at
`/api/artifact?resident=<name>&name=<name>`, to an operator or a viewer, never to an agent token
([residents](residents.md#its-pages)).

### A kept file inside the console

A text file a run kept, and a resident's page, open at `/runs/kept` (issue #1192; calm since #1713, the WorkKeptPageCalm card): the
file's name as the title, with a way back to Runs and Kept pages, **Download** for the bare file and **Pin**. The file has the
most room, with one line under it that says what the frame allows. Beside it stand **About it**, which is who made it, the host that
keeps it, its size, when it was kept or updated, until when it is kept and whether it is pinned, and **Kept with it**: the first
8 other files of the same run or automation. An automation's files each say when they were updated, or when they left its
folder and until when they are kept. **The rest of it** opens how a page is drawn by the two settings below and which are on, what the
frame allows and who sees what; **What its buttons may ask**, which is what a button on the page may send; and **Every state it can be in**. A file a request named ([artifacts](artifacts.md#a-file-a-request-shows)) is in
Kept with it for an operator alone.

The file itself is drawn in a frame the console never draws into, from
`/api/artifact/frame`, which takes `/api/artifact`'s own query and serves text alone. The line under it says what the
frame allows on this console:

- `PI_ARTIFACTS_RENDER_HTML` unset: an HTML page is shown as its text.
- `PI_ARTIFACTS_RENDER_HTML=1`: drawn as a page with no scripts, forms or loads, as before.
- `PI_ARTIFACTS_RENDER_HTML=1` and `PI_ARTIFACTS_SCRIPTS=1`: drawn as a page whose own inline scripts run, so a chart can
  be hovered, a table sorted and a tab switched.

Its scripts are **sealed twice**. The frame is `sandbox="allow-scripts"` without `allow-same-origin`, and the frame's
answer carries the same sandbox in its own policy, so the page runs as an origin of its own even when its address is
opened by itself in a tab. It reads no console cookie or storage, calls no console route in your name, and loads,
fetches, posts and opens nothing by address, nor navigates away (the console's own `frame-src 'self'` stops that). The
frame's answer is the one answer the console lets its own pages frame; every other answer still refuses to be framed
anywhere. Browsers leave a few channels outside every policy (WebRTC, DNS prefetch), so a page could tell a server that
it was opened; it holds nothing of the console's to send, and nothing its job could not already send.

Viewers open it as operators do, as they open the files today; an agent token is refused it, as it is the file.

**Its buttons.** Such a page can post a message to the console, which takes two closed shapes from the page's own frame
and nothing else ([artifacts](artifacts.md#on-the-console)): go to a run, a resident, a trigger, a host or a console
page, or open an action's own preview above the page, any action's but a setup one's. That preview names the page that
asked as its first line, Confirm is ready a second after it opens and takes a press once the pointer moved, the page is put away while the preview is open,
one ask is open at a time, and the audit row of what
you confirm says which page asked (`asked`, [The audit log](#the-audit-log)). A viewer, or an operator on a read-only
console, sees what the page asked for and that nothing was sent. A message of any other shape is dropped, and The rest
of it says how many were.

| State | The page says | What to do |
|---|---|---|
| `kept` | The frame for text with its line, the image drawn whole, or a line saying Download gives the file. | Nothing. |
| `missing` | No longer kept: the host keeps no file of this name for that run or resident. | The file was never kept under that name, or a resident's retention removed it; open the run or the resident for what it keeps now. |
| `expired` | No longer kept: the host removed the run's files after its retention. | Nothing brings them back; `PI_ARTIFACTS_RETENTION_DAYS` keeps the next run's longer. |
| `elsewhere` | The host that keeps it is not running, did not answer, is busy, or runs an earlier version. | Reload once the host runs, or once it has sent its other files. |
| `operators` | This file is part of a request, so only an operator opens it; or the run's request could not be read, so only an operator opens the files it kept. | Ask an operator, who sees the file in the request, or on the run page where the request could not be read; the worker's log says why it could not (`request_files_operator_only`). |
| `no-run` | No run with this id is kept on this host or in the fleet's run mirror. | Check the id; a run past the mirror's retention is gone from every console. |
| `unread` | Not known: the file could not be read on this load. | Reload; the console's log says which read failed. |

### Every kept page and file

**Runs > Kept pages** (`/runs/kept-pages`, issue #1271; calm since #1713, the WorkKeptPagesCalm card) shows what every host keeps,
newest first, 50 to a page. Each file has a small picture of itself, its name, whose it is, when it was kept and until when, and
opens that host's file as above. An image shows itself. A page shows its first screen, drawn without its scripts, and a text its first
lines; each is loaded only once it is in sight. All, Pages, Pictures and Files narrow the list, and so does a project. **As a table** has the
same files with their kind, host and size. **Pinned on Home**, behind its line, lists what is [pinned](#pinned), with who pinned each and
**Unpin**. Nothing about the files is stored for it. This console reads its own host's store, and
asks every other running host for its list over the deployment's own Valkey, as it does for one file, each time the page is
opened; reload to ask again.

So a list can be short of a host, and then **Not in this list** stands under the files with that host's name. **Who sees what, and where
they are**, behind its line in The rest of it, has a line for each host:

| The line says | What to do |
|---|---|
| read | Nothing. |
| It keeps more than it reads in one go | Its oldest files may be missing. A host looks at the time of every folder, up to 100,000 of them, and reads what the newest 2,000 keep, by the folder's own time, or fewer where its disk is slow. `PI_ARTIFACTS_RETENTION_DAYS` on that host keeps fewer. |
| It could not look at everything it keeps in one go | Any of its files may be missing, the newest too: it has more than 100,000 folders, or looking at them took longer than 2.5 seconds, or its disk was too slow to read them in time. Lower `PI_ARTIFACTS_RETENTION_DAYS` on that host. A run's own page still shows its files. |
| folders of it could not be read | Check `PI_ARTIFACTS_DIR` on that host, its permissions and its disk: a folder the disk never answers for is passed by. |
| has a time still to come | Set that host's clock. A file kept while it was ahead is listed last, with "not to be trusted" for its time, until that time has come. |
| did not answer in time, or was busy | Reload. |
| runs an earlier release | Upgrade that worker. A run's own page still shows its files. |
| could not read its store, or sent a list this console cannot take | Check that host's `PI_ARTIFACTS_DIR` and its disk. Where the disk has stopped answering, lists come back once it answers again. |
| was not asked | One page asks at most 32 other hosts. |
| is not running now | Runs of late kept files there. Start its worker, then reload. |

When the list of running hosts itself could not be read, the page says that a host may be missing without its name. "Nothing
is kept" is said only when every host was read whole, and only in a list that asked for every file.

An operator and a viewer read the list, as both open a kept file. The files a run's request named, and every file of a run
whose request could not be read, are in an operator's list alone, marked operators only. Any other list, a viewer's and the
one an operator's fleet chat reads, says that such files are left out, whether or not there are any, and never how many;
when it is empty it says that no file it may show is kept, not that nothing is. An agent token is refused the page.

Files can outlive the record of their run, when a host keeps them longer. Open still draws such a file, for the same people:
what a request named is written with the files. Its page says that the record is gone, offers no Pin, and leads Back to Kept
pages. While the record is there but cannot be read, or shows images that the files' own host did not mark, only an operator
opens the file ([a file a request shows](artifacts.md#a-file-a-request-shows)); a viewer's Open then says so.

A resident's [living page](residents.md#its-living-page) reaches every console through Valkey. The state's residents
rows carry its head: its tone, its own time, the time the worker read it, its counts per kind and, after a refusal, the
reason; an operator's rows also carry its summary, the resident's own words, which a viewer's never do, and an agent's
carry the counts, times and closed words alone. A row's `page` is null for an entry without `pages`, `{ absent: true }`
where no page was published and `{ unknown: true }` where Valkey did not answer. A resident's page reads the whole page
from Valkey with its questions' records, within the page's own time, and draws it first, as Its page; each card on the
Always on tab draws its summary line (`/automation/residents` and `/automation/residents/<name>` above).

**One console for the whole fleet.** The files stay on the host that ran the job, under that host's retention. An
address that names a host (`&host=<host>`) is that host's file and no other's, since a run tried again on another host can
leave files on both. One that names none is looked for in the console's own host's store first; for a run another host kept
files for, the console asks that host over the deployment's own Valkey (the artifacts channel, beside the one a run's history is read over), so the link in the
job's forge comment works whichever host's console it names. The card then names the host the files are on, and each
file's address carries `&host=<host>`. A file from another host is sent a piece at a time and checked against the
size and digest in that host's manifest: a file that does not match never arrives whole, and the browser reports a
failed download. Nothing is copied to the console's disk. A host is asked only while it runs (its row in the fleet's
registry), and only once it runs a release with the channel. A host that could not subscribe to the channel when it
started tries again, as for history, and answers within about a minute of Valkey answering it; its log says
`artifacts_channel_unavailable` once and `artifacts_channel_recovered` once. One console fetches at most four files from other hosts
at once; a further request (a page's fifth picture, say) waits up to 15 seconds for one of them to finish, and is then
answered with a sentence asking to try again shortly. The card is asked for when the page is drawn, not on each live
update, so an open page costs the other host one request; reload the page to ask again.

| State | The card says | What to do |
|---|---|---|
| `kept` | Each file with its size and kind, what was not kept and why, and when the files go; for files another host keeps, which host | Open a file, or read the reason a file was not kept and change the setting it names |
| `dropped` | This run kept no file, and why each was not kept | Change the job, or the setting a reason names (`PI_ARTIFACTS_MAX_FILES`, `PI_ARTIFACTS_MAX_FILE_MB`, `PI_ARTIFACTS_MAX_RUN_MB`) |
| `expired` | The files were removed after the retention of the host that kept them (this host's, or the one it names) | Nothing to open; raise `PI_ARTIFACTS_RETENTION_DAYS` on that host to keep later runs' files longer |
| `elsewhere` | Another host keeps the files and could not be asked now, and why: it is not running; it did not answer in time, or runs an earlier version that cannot send files; or it is busy sending other files | Start that host, or upgrade it, then reload; for a busy or slow host, reload to ask again |
| `unreadable` | The files could not be read here, or on the host it names | Check `PI_ARTIFACTS_DIR` on that host and its permissions |

A run that kept and dropped nothing has no Kept files card.

### The live transcript

An operator's run page shows what the run is doing: what the agent said, each tool it called with its arguments,
and what the tool returned, as the run goes. It works for a run on any host, because each worker publishes its
running jobs' transcripts to Valkey, and for 24 hours after the run ends. New entries appear about a second after
the agent writes them; the view follows the bottom unless you scroll up, and says whether the run is live or ended,
and how it ended. Tool arguments and results are folded; a failed result is open. All, Messages and Tools filters narrow the entries. A running call shows its elapsed time. While you read at the bottom the bar says Following; scroll up and it says
Stopped following, then counts what arrives below you ("3 new entries below"), and Jump to newest takes you back. When a
live run has written nothing for 3 minutes, neither an entry nor its progress, and no tool call is open, a Stale line
under the bar says "No update for 3 minutes: the worker may be gone. Fleet shows whether mini1 still beats." with Open
Fleet; the next entry takes it away. A long tool call is not quiet: it writes nothing until it ends, and its own timer
counts. A viewer sees "Transcripts are shown
to operators only." A run with no transcript says "No live transcript: not published (live transcripts are off on its host), expired, or not
started yet."

- **A call and its result are one entry.** A tool's result is drawn inside the call it answers, so a failed call opens
  with the arguments it was called with above its error, and says under its short line how long the tool ran
  ("failed, took 2.1 s"); a call that worked says how long it took and stays folded. A call's short line opens it: bash's command, the
  path a read, edit, write or ls was given, grep's and find's pattern, a direct MCP tool's server and tool, codemode's
  first line. **Failed calls: N** in the bar counts the failed calls and steps to each, whatever the filter hides, and
  Tools shows one row per call. A run from a worker of an earlier release has no link between its calls and results, so
  each is drawn on its own, as before.
- **A long call or result keeps its end.** One past 4,096 characters keeps its first 3,072 and its last ones, with how
  many were left out between, since an error, or the end of a long command, is often what explains a failure.
- **The skills it used.** A skill whose file the agent read is an entry of its own, "used skill fix, from the
  repository", which Tools shows with the calls. Its job image notes it; an image of an earlier release says nothing of
  skills.
- **Failed calls after the transcript.** Once the transcript has expired, the run's last ten failed tool calls stay on
  its page, with where the transcript stood, for as long as the run is listed (`PI_LOG_RETENTION_DAYS`, at most 92 days): each
  call's tool, its short line and the start and end of its error, at most 1 KiB each, with when it failed. They are
  kept beside the run record, never in it, and only while the transcript is on: with `PI_LIVE_TRANSCRIPTS=0` nothing is
  kept. An operator's alone.
- **Operators only.** A viewer sees a sentence saying transcripts are shown to operators, and nothing of the text.
- **It is the transcript, not the raw log.** The model's thinking is not shown, and a job's `.log`
  (`PI_CAPTURE_JOB_LOGS`) stays on its host, where an operator can read its end from the run's page ([the raw log](#the-raw-log)).
- **Secrets are taken out before it leaves the worker**: the job's own tokens and keys, and anything shaped like a
  known token, read `[redacted]`. A secret the agent re-encoded is not caught, and issue text and tool output are
  shown on purpose ([`SECURITY.md`](../SECURITY.md)).
- **Long runs are trimmed**: Valkey keeps the last 2,000 entries of a run, and a long message or tool result is cut
  and marked.
- **No transcript** means one of: the worker has `PI_LIVE_TRANSCRIPTS=0`, the run has not started writing yet, or
  its transcript expired (24 hours after the end, or 7 days after the start if its worker died). The page cannot
  tell these apart and says so. Two more causes are said when they apply. A run whose record names why it had none
  (`liveSkipped`) gets that reason instead: its venue copies the job's files and does not stream the transcript back,
  its job image lacks `transcriptStderr`, or the image declares no `exitAuth`. And a run on a venue that does not
  always stream (the `openshell` copy mode, which needs an image with that capability), or a running job whose venue
  the page cannot name yet, adds "or its venue or job image does not stream it". The Progress panel follows the same
  rule, since progress is read from the live transcript. The run's own page also shows a "Steering" row when a
  steer-armed run took no message, and a "Live transcript" row when it had none, each with the reason.
- **An OpenShell run's sandbox.** A run on `openshell` or `openshell-bind` shows a "Sandbox policy" row (copy or bind
  mode, how many credential providers the sandbox was given and how many placeholders they bound) and a "Rule hosts"
  row (the hosts its network policy admitted, from your allowlist, model endpoints and the forge; up to 32 listed, the
  rest counted). A run that armed `run.secrets` shows a "Secrets profile" row with the profile's name. The `/dispatch`
  panel's run detail has the same lines. Whether an MCP server connected is **What it loaded**'s to say, on any venue
  ([What a run loaded](#what-a-run-loaded)), so none of these rows says it.
- **A run whose egress proxy went away.** A run whose egress proxy was recreated while it ran shows an "Egress proxy"
  row: how many times the worker put the proxy back on the run's network or granted it again, and, when it was off the
  network at the end, when it left and why it could not be put back, so the network errors after it are not read as
  the agent's own. A proxy no check could read is said as that, from when, and never as one that left
  ([egress.md](egress.md#the-shape)). The `/dispatch` panel's run detail does not show it yet.
- **A run's private endpoints.** A run whose trigger granted it private endpoints shows a "Private endpoints" row: the
  ids, and what enforced the grant (the egress proxy, or nothing when the egress policy was off). Ids only, never a host
  or a port ([private endpoints](egress.md#private-endpoints)).
- The transcript shares the run page's one live connection. A queued run attaches when its transcript appears, without reload. Reconnect resumes entries from their cursor and refreshes every panel. Transcript completion leaves the page connection open for later state updates.

The `/dispatch` panel's live tail (`l`) reads the same transcript.

## Finding runs

The runs page opens with **The last 24 hours** as one bar (issue #1713, the WorkRunsCalm card): how many runs completed, ask you, failed,
were refused and were cancelled, each part a link to those runs, with what they paid in dollars beside it. With a project chosen the
counts are that project's. A count says "at least" when the console could not read every run of the day (a busy day past the
newest 1,000 runs, or a host's history it could not read).

**Every run** has a line for each: a mark for what became of it, its project and task, what it did in short, how long it took, what it
cost, and when it ended. The runs at work stand first, six at most, with a line to the others on Jobs. A run that did not complete has
its reason under its task, in plain words. A viewer's line says how it ended, and the reason is in the table and on the run's page. All, Ask you, Failed and Refused narrow the list, and so does a project (All projects, then the
projects that ran in the last 24 hours, the busiest first). The list has the first 10 that ended; the line under it opens
**Every attempt**, the table with every column and 50 runs to a page. The counts are of the runs that ended in the last 24 hours; the list goes back through the
whole history.

**More filters** opens a plain form that works without JavaScript. First the search, which finds a run by any part
of its target or its job id, ignoring case (`web#12`, `acme/api`, `gh-2f6a`). It takes letters, digits, spaces between words and
`. _ : / # ! -`, and says so before it sends anything else. The [search in the top line](#the-search) opens a run by its whole id,
and Tasks leads here with the same words. An address ending in `#q` opens the page with the cursor there. Then the project, the
outcome and Apply. **More filters** in the form folds the rest and says how many of them are on: a list for forge, reason, flow, trigger,
host, venue and model, and the repository as text (the outcome and forge lists name every value, the others the values
the last 24 hours' runs carry, and each keeps the one you chose). With JavaScript the address Apply opens names only the
filters you set (`/runs?outcome=failed`); without it every field is sent, and an empty one means no filter. The filters
you applied show as chips, each with a link that removes it, and Clear filters removes them all.

**Only problems**, over the table, lists every run the page does not call completed: the
refused, failed and cancelled runs, the runs awaiting input (which wait on you, though their record says completed) and
any outcome this console does not know. It also lists a completed run that lacked its flow or an extension, whose record
still says completed, so `outcome=completed` finds it too ([What a run loaded](#what-a-run-loaded)).

**The rest of it** leads to [Outcomes](#outcomes), what runs keep asking ([Zero touch](#zero-touch)), the
[timeline](#the-run-timeline), [Kept pages](#every-kept-page-and-file), [Sandboxes](#opening-a-sandbox) and goals over several
repositories, each with its count where this page already reads it.

The same filters can be written in the query string. Each one is matched exactly, except `q`:

| Filter | Matches the run's |
|---|---|
| `repo` | repository, such as `acme/web` |
| `kind` | forge: `github`, `gitlab`, `forgejo`, `azure`, or `local` |
| `flow` | flow name |
| `trigger` | trigger: a forge trigger by its position in the triggers file, counted from 0, with its forge and type (`3:github:label`, which the list shows as "row 4, github label"), a schedule's id, or `event:forge:id` for a local event command. A position alone (`3`, from a link written before) matches every run of whatever trigger held that row, and the page says so |
| `project` | project id |
| `host` | worker name |
| `backend` | venue, as the Venues panel on `/fleet` names it (a run recorded before venues were recorded counts as `local`) |
| `outcome` | outcome, as the page words it: `completed`, `refused`, `failed`, `awaiting-input`, `awaiting-approval` or `cancelled`, or the record's own `policy` (every refused, cancelled and lost durable run); any other value is refused |
| `reason` | reason, such as `awaiting-input` or `over-budget` |
| `model` | model id |
| `q` | target or job id, any part of it, ignoring case (`web#12`, `gh-2f6a`) |
| `problems` | `1`: every run the page does not call completed, a run awaiting input included, and a completed run that lacked its flow or an extension |

For example, `/runs?kind=gitlab&outcome=failed`, `/runs?q=web%2312` (a `#` in a query is written `%23`) or
`/runs?problems=1`. A value is checked against the characters that field can hold and refused by name if it does not
fit; the page never repeats the refused value back.

For a local event command, `/runs?trigger=event:github:pr-sweep` finds the configured source and stable id
across edits to that trigger. The trigger detail's own history and counts are narrower: they match its current
source, id, event type and complete definition. Its status distinguishes pending work, an active generation and
one successor. If an active generation's queue job is missing, the page reports blocked recovery; it does not
pretend that uncertain work is safe to run again.

**Paging** goes by time, not by position. The Older link carries `before`, the moment of the last run on the page, so
runs that finish while you page do not shift anything or show a run twice; Newest goes back to the start. A page holds
up to 50 runs, a heading for each day (UTC) between them, and each run under its day's heading shows when it ended as
the time alone ([Money and times](#money-and-times)). To keep a filter that matches almost nothing from reading the
whole history in one request, one page examines at most 2000 runs; when it stops there it says so, and its Older link
carries on from where it stopped. Under the table the page says how many runs it shows and, when the fleet's run
mirror was read, from how many hosts.

The runs come from two places, merged as the panel merges them: this host's run records, and the fleet's run mirror
in Valkey, which holds every host's recent runs (see [multi-host](multi-host.md)). When the mirror cannot be reached,
the page shows this host's runs and says so. Reading the pages never changes the mirror.

### A run's short link

A run on an issue, a pull request or a merge request shows a short link under its id, in About this attempt:
`/run/acme/web/12` for issue or pull request 12 of `acme/web`, and `/run/group/project/!7` for merge request 7 of a
GitLab project. It is easier to read out, or to type on another device, than an id such as `gh-5f0c9a3e-...`. The
repository is written as the forge writes it, with every GitLab subgroup, and an Azure DevOps project's space as
`%20`. Its case makes no difference, and neither do leading zeros in the number. A local, scheduled or watch run has
no short link.

The link names the issue or request, so it opens the newest run on it. A run running on it now comes first, then one
waiting in the queue, then the newest run that ended. On the page of an older run the link therefore leads to the later
one, as its tooltip says. It opens the run's page at its usual address, `/run?id=<job id>`, which works as it always
has.

When no run on the issue or request is found, the console answers with its run-not-found page, with the search filled
with the issue (`acme/web#12`) so you can look further. When the run history or the queue could not be read, the page
says the console cannot tell, with status 503, rather than say there is no run. When two of the deployment's forges
both have runs on the same repository path and number, the link opens the runs search for it and you choose. That
search matches any target holding the text, so it can list `acme/web#120` beside `acme/web#12`. A path
that is not a short link, or one with anything after a `?`, is refused with the shape a short link has. If you are
signed out, you sign in and land on the run the link opens.

The `!` is the forge's own mark for a merge request. GitLab and Azure DevOps number merge requests apart from issues,
so `/run/group/project/7` and `/run/group/project/!7` are two different things. A browser keeps the `!` as you type it.
An interactive shell reads `!7` as a history reference, so put the link in single quotes there
(`'/run/group/project/!7'`).

The short link is drawn as a link, with no Copy button; the page has Copy only beside its commands. The comments
pi-dispatch posts on the issue carry no short link: the console listens on this machine's loopback address unless you set
it up otherwise, so a link to it would open nothing for the people reading the forge. Where `PI_CONSOLE_PUBLIC_URL` says at
which address they can open it, the comment about kept files links to the run's page ([artifacts](artifacts.md)).

## Actions

Operators can change the deployment from the pages that show it. Every action is the same two steps as any write
([Writes](#writes)): the preview shows what will happen (with a diff for a file or the list of jobs for a job
action under **Every detail**) and its button does it. Nothing happens on a preview: like opening a page, it only reads, so it creates no
queue key in Valkey and removes no stale entry (signing in, which writes its audit row, is the one exception; the zero
touch page settles nothing either, 2026-11-25, #1076). If something changed in between, the confirm is
refused with "changed since the preview" and nothing is done; preview again and you see the new state. Every action
goes through the same functions as the `/dispatch` panel and the pi extension's tools, so a value the panel refuses
is refused here with the same words, and every action lands in the [audit log](#the-audit-log).

One kind of change skips the shown preview: a move or an add of a roadmap's items on its Roadmap tab (#1294, the
owner's decisions of 7 and 8 Dec 2026). A drag, a button of an item's Move menu, the Add box under the lanes and each
button of Not on the roadmap apply at once with an **Undo** beside the board, and the page makes the same preview and
confirm itself, so every check, re-check and audit row is as for any action. A move that changes a goal, and a move or an add that would fill the
project's Now past its limit, shows its preview first ([roadmaps](roadmaps.md#the-roadmap-tab)). Making a new item writes
an issue on the forge, so it previews and confirms as every action does.

So do the presses that only stop [follow-ups](follow-ups.md) (#1309): **Put in shadow** and **Turn off** on an automation's
page, and **Stop following** on a task, and every switch under **What pi may do here** turned off in a project's Settings but the model relay's (#1709). They apply at once with an Undo, because
all they do is take something away from pi; the server says which change is one, never the page, and a paid one never is. What they leave
going, a follow-up that runs now, is in the banner. After one, as after every change you confirm, the page is read again with the
banner that says what was done and its Undo in view. If something else on the page is changed and not applied yet, reading it again would drop that, so the
press shows its preview, says so and waits for a Confirm. Turning follow-ups on, or raising a limit of theirs, always shows its
preview with what it may cost.

A press on a step of a [To do](#a-to-do-on-its-task) (#1470) applies at once too, for another reason: it starts, stops and
spends nothing, every operator sees it, and the same box takes it back. The steps are drawn again where they stand, with no
banner and without reading the page again, so it drops nothing you are typing. Every other change of a To do shows its preview.

| Where | Action | What it does |
|---|---|---|
| Home | Retry | A failed job in Needs you, as on Fleet (below). |
| New task | Draft it, Stop the draft | Asks pi to write a task from your words ([a draft by pi](#a-draft-by-pi)), for at most the amount the button says; it opens and starts nothing. Stop ends one, for nothing where it had not begun. No Undo: what a draft used is spent. A person's action, which no tool reaches. |
| New task | Draft its tasks, Stop the draft | Asks pi for the tasks that lead to a goal ([a goal, as several tasks](#a-goal-as-several-tasks)), for at most the amount the button says; it opens and starts nothing. Stop and Undo are as on the line above. |
| New task | Create task, Only open the issue | Opens an issue on a project's forge and starts the automation you picked on it, or opens it alone ([New task](#new-task)). Create task costs what its run costs, up to the limit the preview shows; opening the issue alone is free. No Undo: the issue stays on the forge, and its run can be cancelled. A person's action, which no tool reaches. |
| New task | Add this to it | Puts your words as a comment on an open issue that [looks the same](work.md#a-task-that-looks-like-one-you-have) (`task-add`), and starts the automation that listens to comments there. It costs what that run costs, up to the limit the preview shows; the comment alone is free. No Undo: it stays on the forge, and its run can be cancelled. A person's action, which no tool reaches. |
| System | Cancel | A job in In line that never started ([below](#cancelling-a-queued-job)). |
| System | Pause, Resume | One host's queue, in Machines' fold, or with Pause everything and Resume everything the whole fleet, as on Fleet (below). |
| System | Start now, Clear cooldown | On a job in In line that waits for its date or check ([below](#starting-a-held-job-now)), or for a model that is cooling down ([below](#clearing-a-models-cooldown)). |
| Fleet, Jobs | Cancel | Stops a running job on whichever host runs it, or removes a held one. A running job that no worker acknowledges is reported as not cancelled, never as done. A held job whose removal was asked for and not answered within the time limit, or whose hold was cleared while the job itself could not be removed, is reported as a change that did not finish, never as nothing changed. A held job's preview comes within 10 seconds whatever Valkey does (past that it says the fleet did not answer within 10 seconds, and that nothing was changed), and its answer within its own time limit. |
| Fleet, Jobs | Change when it starts | A held job's date, its check, or both ([below](#changing-a-held-job)). |
| Fleet, Jobs | Retry | Puts a failed job back in the queue. The worker runs it again from the start, through every budget check, so it can cost money. The job keeps the attempts it made, so it has no Undo: Cancel stops it once it runs. |
| Fleet, Jobs | Remove | Deletes a failed job from the queue. Its run record stays. |
| Fleet, Jobs | Pause, Resume | The whole fleet (Pause everything, Resume everything), as `p` and `r` do in the panel, or one queue. A fleet resume is refused while the console's environment and the deployment's `.env` name different Valkeys, as in the panel and the tools. A queue's preview waits for the fleet at most 10 seconds, then says it did not answer and that nothing was changed; a fleet resume's preview then leaves out how many jobs wait to start, and says whether the fleet did not answer in time or could not be read. A preview reads at most 200 of the fleet's queues and names at most 20 in a line, then says how many more; when it could not read them all it says so, its counts are "at least", and its Undo is by hand. A queue whose read Valkey answers with an error (its meta key holding a string, say) is named rather than failing the preview for the whole fleet: that queue's own preview refuses with its name and Valkey's error code ("pi-jobs@hostb could not be read: Valkey answered its read with an error (WRONGTYPE), ..."), another queue's goes on, and the fleet's pause and resume list it as "Not read, so not in these counts", the resume's count then "at least" and its Undo by hand. The pause and resume themselves still reach every queue. When some of the host registry's rows were not read in time, the console says the registry was read in part, adds the hosts it did read (and their queues) to those it last read, so a fleet pause or resume reaches them, and that pause or resume says the list of queues may be short. |
| Fleet, Jobs | Retry all, Remove all, Cancel all held | The bulk actions (below). |
| Needs you, an open task | Answer, Approve, Decline | Sends your answer to a run that is waiting on an issue, where the console has checked it can build the answer ([below](#answering-a-parked-run)). Costs money. |
| A task's page | Send answer, Close this task | How a task ends, asked once ([above](#how-a-task-ends)): `task-end`, whose last round costs money and says how much first, and whose merge as it is and close start no run. Close this task is also in Needs you, on Home and on the board once the last round left something. A person's action, which no tool reaches. |
| A task, the board, Needs you, Home | Stop following, Follow it again | What a person does about follow-ups that stopped ([above](#a-task-whose-follow-ups-stopped)): `follow-up-resume` costs money and says how much first, `follow-up-stop` applies at once. A person's actions, which no tool reaches. |
| A fault's page, Needs you, Home | Try one job now, Let jobs go on | `fault-try` and `fault-go-on`, for [one fault behind several stopped runs](#one-fault-one-request). Both can cost money, since jobs start. A person's actions, which no tool reaches, and neither has an undo: cancel the run that tries it, or let the next stopped runs hold the jobs again. |
| Needs you, Home, a task | End this request | Ends an approval request whose automation changed or moved in the triggers file since pi asked ([below](#answering-a-request)), or whose run has left the run history: nothing is approved and nothing starts. Free, a person's alone, and it has no undo. Refused where the request still follows its trigger and its run is there to answer it. It also ends a request whose answer was taken by a job that is gone ([when](approval-gates.md#a-trigger-that-changes)). |
| A task's page, the run page | Answer, Approve, Decline, Ask a question back | Every way to answer one request ([A task's page](#a-tasks-page)), through `parked-answer` or, for a question asked without a conversation, `question-answer`. Costs money. Its banner offers Withdraw. |
| A task's page, The rest of it | Pass it to someone, Undo | `request-pass`: puts the name of an operator beside a request that waits, or takes it away ([above](#a-tasks-page)). It gives no rights, tells nobody and writes nothing to the forge, and every operator can still answer. Free. The audit row names the request, never its words. A person's action, which no tool reaches. |
| A task's page, Before it starts | Start it | `task-start`: starts one automation on an issue that nothing has started ([how](work.md#start-an-issue-that-is-there)). Costs money, and its preview says how much at most, on which models and who may merge. It has no undo: take the run out of line on its task. The audit row names the task. A person's action, which no tool reaches. |
| A task's page, When is it done? | Tell me when it is done, Send no message, Undo | `task-tell`: one message through [your own script](notifications.md#pi_on_needs_person-when-something-waits-for-you) when this one task is done. It is there while a machine runs that script, and until the task is done. It applies at once, starts nothing and writes nothing to the forge. Free. The audit row names the task. A person's action, which no tool reaches. |
| A task's page and a machine's page, while its machine does not answer | Start again on another machine | `start-elsewhere`: takes a run that waits for that machine out of its line and starts it from the beginning, on any machine that can run it. Costs money, and its preview says how much at most. A person's alone. What was kept is not used. Where the machine is only cut off, what it still does is paid too, until it is back and stops. It has no undo: cancel the new run on its task |
| A task's page, while it waits for a plan or a sign-in | Start it on another model | `start-other-model`: gives this one waiting task a model that a key pays, and starts it. Costs money, and its preview says how much at most. A person's alone. Offered are the models that ran here to their end, that its automation allows and that no plan pays. Its automation keeps its own model. It has no undo: cancel the task once it runs |
| A task's page, under a question | Keep a day longer, Free it now | `question-keep`: the sandbox that asked waits 24 hours longer, and never past 48 hours after the run first waited. It is not there once that is reached. `question-free`: it is closed and its lock is free, and the answer then starts a new run. Both free, neither has an undo. A person's actions, which no tool reaches. |
| A task's page, Done means | Set Done means | `finish-set`: sets the lines the task is done by ([above](#when-a-task-is-done)). Free, and it starts nothing. Written only over the lines its preview showed. Undo puts those back. The audit row names the task and none of the words. A person's action, which no tool reaches. |
| Needs you, a goal's page, a project's Roadmap | Decide | `decision-answer`: keeps what you decided of something the project's goal waits for ([above](#needs-you)). Free, and it starts nothing. Every later run of the project and the next roadmap update get it. Refused where the roadmap asks it otherwise since the page was drawn, or somebody decided it. The audit row names the project and none of the words. A person's action, which no tool reaches. |
| A project's Roadmap | Undo, Take the answer back | `decision-undo`: the decision is open again, or the answer before it stands again. Free, and it starts nothing. A run that works keeps what it was told. A person's action, which no tool reaches. |
| A project's Settings, Answers | Let pi ask again | `settled-project-drop`: takes one answer off the project, so a later run of any of its tasks may ask that question again ([above](#what-is-settled-for-a-project)). Free, and it starts nothing. The audit row names the project and none of the words. A person's action, which no tool reaches. |
| A project's Settings, Answers, and its Knowledge page | Take it back, Change it | A rule you kept with [Do this every time](questions.md#when-you-dont-agree): `settled-project-drop` takes it off, and `settled-rule-change` puts other words in its place. Free, and neither starts anything. Every run that starts after it reads the rule as it then is. Change it has an Undo. The audit row names the project and none of the words. A person's actions, which no tool reaches. |
| A project's views | Save view, Delete, Open the project with it, Adopt, Replace, Dismiss | `project-view-set` and its neighbours, for a [project's own views](project-views.md). Free, each after a Confirm whose preview draws the view, and Delete, Save and Adopt have an Undo, but not over a view this release cannot read. Such a view can only be deleted or replaced, and such a proposal only dismissed. A person's actions, but for two: an agent may propose a view (`project-view-propose`) and choose which of the ones that stand the project opens with (`project-view-default`). The pages that hold these buttons come next. |
| A task's page, What is settled | Let pi ask again | `settled-drop`: takes one answer off the task, so a later run may ask that question again ([above](#what-is-settled-on-a-task)). Free, and it starts nothing. The audit row names the task and none of the words. A person's action, which no tool reaches. |
| A task's page, after an answer | Withdraw | `answer-withdraw`: takes back an answer, a decline, a question back or an approval whose run has not started ([below](#answering-a-parked-run)). Free. A person's action, which no tool reaches. |
| The Assistant | Review and confirm, on an answer card | The Assistant's draft of an answer to a parked question, or a decision on an approval (`parked-answer`, `question-answer`), or of what you told it of a To do (`todo-report`, `todo-hold`): the same preview as on the question's task, of exactly the answer the card shows, which only you confirm, in your session; recorded as yours, given through the Assistant ([Assistant](fleet-chat.md#answering-for-you)). A card sends one answer. |
| A task | Answer a question, Withdraw the question | Answers a question a skill asked without a saved conversation, or withdraws any open question ([below](#answering-a-question-a-skill-asked)), and on the run page one whose new run never went on. An answer costs money: it starts the asking flow's new run. An answer to a question a resident asked is given on its page, costs nothing and starts no run, and that question has no Withdraw. |
| A task's page, the run page, beside the board, Home | Done, tell pi, Send it again | What a person says of [a To do](questions.md#a-to-do) ([above](#a-to-do-on-its-task)): done, that it cannot be done, or what pi should do in its place, through `todo-report`. With a site to open it is `todo-site`, which puts the site on the list you pick and sends the answer in one Confirm, and which no tool, card or comment reaches. It costs money, since it starts the asking flow's new run, and its preview says that run's model and limit first. Its banner offers Withdraw. |
| A task's page, Needs you | Let pi look again for all | `todo-look`: for a site that is open by now, sends the answer of each To do that met it, at most 20 in one Confirm. No list changes. It costs money, since each starts its own run, and each can be taken back by itself. No tool, card or comment reaches it. |
| The same places | Ordered, Remind me, Not yet, another day, Another day, Take it back, Show it now | `todo-hold` keeps a To do out of Needs you until a day, and `todo-release` takes that back. Free, each after a Confirm, and nothing starts. |
| A task's page, the run page, beside the board, Home | A To do's steps | `todo-tick`: ticks a step, or takes a tick back. Free, and it applies at once. No tool reaches any of these. The Assistant may draft a report or a day on its card (above), never a tick. |
| Run | Run again | Runs the same thing again ([below](#re-running-a-run)). Costs money. Its banner's Undo cancels the new run before it starts. |
| After a re-run | Cancel a queued job | Takes the job the re-run queued out of its queue before it starts ([below](#cancelling-a-queued-job)). |
| Run | Steer, Follow up, Withdraw | Sends a message to a running, steer-armed job, or takes one back ([below](#steering-a-running-job)). Spends from the run's own reservation. |
| Run | Sandbox | Opens the operator’s terminal through its checked local handler, or copies the host command ([below](#opening-a-sandbox)). |
| A resident's page | Message it, Preview, Withdraw | Sends a message to a resident whose entry takes messages from people, or takes a person's message back while it is queued or delivered (`resident-message`, `resident-message-withdraw`; [residents](residents.md#messages-in-the-console)). It goes to the resident's read-only inbox through its worker, as data, and a paused or stopped resident gets it at its next start. A model side's answer spends from its own day hold, with no new reserve; any other side's spends nothing. The audit log keeps its sha256, never its words. A person's action, which no tool reaches. |
| Residents, a resident's page | Add, Change, Delete | A resident's entry in the triggers file (#1193), each previewed as the `residents` block will be, with an Undo. The console fills what the form leaves out: the image by the digest its host's worker published, that worker, venue `local`, a folder beside the deployment folder and the models' provider hosts as `egress`. The Assistant may propose one as a card, never a field that widens what the resident reaches or runs and never its own entry ([residents](residents.md#the-entry)). |
| Starters, a starter's page | Apply, Undo | Applies one to four starters in one Confirm, or takes one back out ([starters](starters.md)). The preview says what each adds and when it can first spend, with a diff of each file it writes (the triggers and desks, the project, its cap) and every one of the starter's files in full. Undo removes only what is still as the starter added it, cancels the tasks in line for the automations it removes (its preview names them), and its own Undo applies a built-in starter again. The Assistant may propose a built-in starter as a card; a folder or a repository is a person's alone. |
| A starter's page | Upgrade, Back to a version | Moves an added starter to this release's copy, or to a commit you type for one from outside, with the answers you gave it ([starters](starters.md#upgrading-one)): what is as it was written is replaced, what you changed is kept and named, each thing it may do more of is a line. Its Undo is the way back, one step from `starters/<name>/.previous`, whose own Undo is the upgrade again. The Assistant may propose upgrading a built-in starter; going back is a person's alone. |
| Setup | Switch on the Assistant | Adds the Assistant's entry (`fleet-chat-declare`) with the model you chose and a $2 day hold; a person's alone. Its Undo deletes the entry. |
| A project's Settings, Council | Preview changes, Undo | Its [council](council.md#change-it-in-the-console): the mode, the members and their models, the caps, the decision model, what it may decide and your decision notes, in one form with one preview (`council-settings`). Turning the council off applies at once, with an Undo, and so does what only narrows, unless it also starts its record again or ends a vote; that and anything else waits for your Confirm. A person's action, which no tool reaches. |
| A project's Settings, Council | Let the council decide, Back to shadow | Whether its [council](council.md#let-it-decide) settles requests by itself. **Let the council decide** (`council-decide-on`) is there once its record meets the bar, every worker runs this release and each run it could let go on has a dollar cap; until then the page says what has to change first. Its preview says what it means, and everything is judged again at your Confirm. **Back to shadow** (`council-decide-off`) applies at once. A person's action, which no tool, no chat and no kept page reaches. |
| The Assistant | Review and confirm, Undo, on a council's card | What a project's council may decide, or your decision notes as the chat drafted them (`council-mandate`, `council-notes`), confirmed in your session; and the Undo (`council-undo`) of a narrowing the chat made at once (`council-narrow`) ([Assistant](fleet-chat.md#what-it-changes)). |
| A trigger's page | Preview the change | What its jobs get ([below](#what-a-triggers-jobs-get)): its flow, its provider and model, its job cap, its subscription allowance, its allowed models and fallbacks, its random pool, its servers, its tools, whether it loads the staged packages, each extension it leaves out and each extension's tool it removes. A person's action, which no tool reaches. |
| A trigger's page | Switch off, Switch on | One automation off or on ([triggers](triggers.md#a-name-and-switching-one-off); `trigger-off`, `trigger-on`). Off applies at once with an Undo, since it only stops new starts: what it began goes on. On shows a preview, with what each run may hold, and waits for your Confirm. An agent may switch one off alone and never on. Refused, and the machine named, where one of your machines runs a release that would hold every job for it, or a receiver or poller that takes its events in does not read the switch and would go on starting it. |
| A trigger's page | Preview the name | What every page and message calls the automation (`trigger-name`), at most 60 characters; empty takes it away. |
| A trigger's page | When it asks | Whether the project's council looks at this automation's requests first (`trigger-run-set`, `run.council`): off applies at once, on opens a preview ([councils](council.md#leave-it-out-of-one-automation)). |
| An automation's page, After a change | Put it back | `trigger-put-back`: gives the automation the models, limits and instructions it had before a person last changed them, in one write behind a diff; a limit that goes up is said on its own line. Starts nothing. Its Undo puts the later values back |
| A project's Roadmap | Add, Undo | The Add box under the lanes takes an item's reference (`#1589`, `repo#1589`, `owner/repo#1589`, `github:owner/repo#1589`) or its address on the forge, a lane and where in it, and Not on the roadmap has Add to Now, Next and Later for each open item no lane holds: each applies at once, as a move does, and its Undo takes the item off the lanes again. An item the last read does not hold is read by the host that keeps the roadmap, which then places it; its line under the board says it is being added, then where it went, with its Undo ([roadmaps](roadmaps.md#adding-and-making-items)). |
| A project's Roadmap | Make a new item | A title, an optional description, the repository and the lane: the preview shows exactly what is written on the forge and where, and on Confirm the host that keeps the roadmap opens the issue with pi-dispatch's own identity, recorded as yours, then places it. Its Undo takes it off the lanes; the issue stays open on the forge. On Azure DevOps it is not tested yet, and the preview says so. The Assistant proposes one as a card. |
| A trigger's page | Change, Put in shadow, Turn off, Turn on | Its [follow-ups](#an-automations-follow-ups) (`trigger-follow-up`, audited as `trigger-edit`). A person's action, which no tool reaches. |
| Goals, One goal | New goal, Change it, Help another goal, Give it a task, Say it is completed or not yet, End it, Go on with it, Undo | A [goal](goals.md) in Valkey (`goal-make`, `goal-change`, `goal-help`, `goal-task`, `goal-reached`, `goal-end`, each audited under its own name), with a preview that says what it does to every other goal, and a Confirm. A circle, a fourth level and a ninth subgoal are refused in the preview. A change since the preview refuses it (preview it again). A new goal opens on its own page, which says how to begin. **Undo** puts back what was there; the Undo of a new goal takes it out again (`goal-unmake`) and leads back to Goals, unless other goals or tasks belong to it by then. Free, and it starts nothing. A person's alone: no agent token, page a job made or Assistant |
| Goals | Organise with pi, Ask pi, Make it again, Stop it | A paid job in which pi [looks at the goals](goals.md#let-pi-organise-them) (`goals-organise`), its cap in the preview, and its stop (`goals-organise-stop`). The Assistant proposes one as a card. |
| Goals | Confirm the ticked changes, Not now, Undo | What you keep of pi's proposal, in one write (`goals-keep`), with a preview that says what it does to each goal's slack. **Not now** leaves all of it out for 30 days (`goals-leave`). **Undo** takes back what pi did alone or what you kept, as one (`goals-undo`). A person's action, which no tool reaches. |
| Goals | A switch under What pi may do | What pi may do to the goals without asking (`goals-may`). Off applies at once, on needs a Confirm. A person's action, which no tool reaches. |
| A project's Settings, Health targets | Preview the change, Remove this target | A [health target](watch.md#health-targets), its source and the rule that keeps its issue (`health-set`), as forms: the file's lines first, then your Confirm. A person's action, which no tool reaches. |
| A project's Settings, Kinds of work | Add a rule, Take out, Undo | One rule of [what its tasks were for](outcomes.md#what-a-week-came-to) (`project-task-kinds`, audited as `project-edit`), with a preview. A person's action, which no tool reaches. |
| Outcomes, What it learned | Preview the change | One folder more that a person merges, for one automation's [merge grant](merge-grant.md#low-normal-and-person) (`merge-grant-person`): the file's lines first, then your Confirm. The console never takes one off. A person's action, which no tool reaches. |
| Outcomes, What it learned | Not now, Undo | Hides one pattern for 30 days (`learned-later`). It applies at once. A person's action, which no tool reaches. |
| A project's Progress | Add a part, Change, Remove, Undo | One [part of the project](progress.md#name-the-parts) in `projects.json` (`part-save`, `part-remove`, audited as `project-edit`), with a preview. A person's action, which no tool reaches. |
| A project's Progress | Let pi propose parts, Ask again, Propose others, Stop it | A paid job that [proposes the parts](progress.md#let-pi-propose-them) (`parts-draft`), its cap in the preview, and its stop (`parts-draft-stop`). It names nothing by itself. A person's action, which no tool reaches. |
| A project's Progress | Preview of what pi proposed, Undo | Adds the parts you left ticked, in one write of `projects.json` (`parts-add`, `parts-remove`, audited as `project-edit`), with a preview. A person's action, which no tool reaches. |
| A project's Progress | Mark as working, Take the mark back | A person's word that a part works (`part-mark`), which stands until a test fails. It needs a Confirm. A person's action, which no tool reaches. |
| A project's Progress | Change what counts as repair, Undo | The labels that say a task is repair (`project-repair`, audited as `project-edit`), with a preview. A person's action, which no tool reaches. |
| A project's Progress | Add a photo | The [picture of this week](progress.md#the-picture-of-a-week), PNG, JPEG or WebP (`POST /api/week-photo`, audited as `week-photo`). A person's action, which no tool reaches. |
| New task | Add a picture | A [picture with a new task](work.md#pictures-with-a-task), PNG, JPEG or WebP (`POST /api/task-picture`, audited as `task-picture`). It is kept an hour, or a day once pi drafts from it, and starts nothing: Create task names it. A person's action, which no tool reaches. |
| A project's Settings | Follow-ups, a switch | Turns them off or on for every repository of the project (`project-follow-ups`, audited as `project-edit`). A person's action, which no tool reaches. Taking a repository out of a project that turned them off, or deleting such a project, turns them on again there too: that preview names the automations and what each may cost, and only a person makes it. |
| A project's Roadmap | Move, Undo | Drag an item to another lane or a place in its own (several, picked with Cmd or Ctrl, together), or a timeline's row by its label within its lane, or use an item's Move menu (To the top, Up, Down, To the bottom, each other lane): one that changes no goal applies at once, the board is drawn again in place, and Undo puts each item back where it was ([roadmaps](roadmaps.md#the-roadmap-tab)). A move that [changes a goal](roadmaps.md#what-a-move-does-to-the-goals), or that goes past the Now limit, previews first. A drop on another goal's row, or a goal picked in the menu, gives the item that goal (`goal-place`) and moves it there, with one preview and one Undo; it is a person's alone. Pin, Unpin, Apply, Keep as is and the goals preview as every action does; a change of the settings that only narrows what the flow may do (a lower mode or limit, a box unticked) applies at once with its Undo, and one that widens it previews and waits for a Confirm. Letting the flow [move items into or out of Now, or drop them](roadmaps.md#what-the-flow-may-do-in-now), is such a widening, off until a person switches it on. |
| Projects, Lists | Add, Change, Delete a list; Move, Pin, Unpin its items | A [central list](roadmaps.md#central-lists): `list-add`, `list-edit` and `list-delete` declare, change and delete one (an id, a name, 1 to 10 projects `projects.json` names, goals, a Now limit, and whether its projects' jobs and residents may move and pin its items), a person's alone, the delete destructive and its Undo declaring it again without its lanes; `list-move`, `list-pin` and `list-unpin` move its items (several, to a place, with an Undo that puts each back), pin and unpin them, judged against its projects' open items and its Now limit, an operator's agent's too. On the Lists tab a move is a project board's: drag an item, or use its Move menu behind the item's round button (the way on a phone) or Not on the list's Add to a lane, and it applies at once with an Undo on the line above the lanes; a move past the list's Now limit shows its preview first. Add, Change, Delete, Pin and Unpin preview and confirm. |
| Configuration | Edit | Triggers, settings, pause windows, scoped limits, projects, the envelope, priorities, reverting the budget split, secret profile names, and bundle resolvers (a name, a path and a format). |

**Paid actions show what they reserve.** A re-run, an answer and a retry start a paid job, so their preview shows what the
worker will hold for it before it runs: one job from the job count, and in dollars the per-job cap (the trigger's
`maxCostUsd` or the deployment's, whichever is smaller), $0 for a job that can only call free local models, $0 "in the
dollar windows" for a job whose every model is bound to a subscription connection without paid extra usage, as the
hosts publish their connections at that moment (issue #1008; a fork and the reserve shown when a trigger is added
still name the cap, the larger figure), or "no cap" when neither is set. The models that your [model roles](model-roles.md) add count too: where one is
paid, a job whose own model is free names its cap, and "may cost up to" it where the role picks between models and could take a paid one. Beside a model on a subscription, such a role never takes an API key, so that changes nothing. It is the worker's own rule, so the figure is what the worker will hold, and the worker
still checks every cap when it picks the job up: a job the budget does not admit is refused then, as any job is. A
bulk retry shows each job's reserve and the sum, and "reserve unknown" for a job whose data cannot be read, never $0.
Resuming the fleet or a queue shows how many jobs are waiting to start, each of which reserves up to its own cap. A
message to a running job is paid too, but reserves nothing new: it spends from what its run already holds, and the
run's turn, dollar and token caps still bind, so its preview says so instead of showing a figure. Adding or changing an
always-on automation is paid the same way as resuming or restarting one (issue #1359): its worker starts it in a new segment
that may spend from its day hold, and reserves nothing at the confirm; one whose entry names no model spends nothing, and
its Confirm is the plain one.

**Configuration edits** change the same files the panel writes (`triggers.json`, the settings overlay, the money
files) and nothing else. Nothing is committed to git: if you keep the deployment folder in git, commit the change
yourself. A secret profile is a name and the path of its resolver script, and a bundle resolver also says the format its script
prints; the console never asks for or shows a secret's value, nor a bundle's reference. A project edit refused because
a secret bundle names the project shows that refusal in the form, and nothing is written. If another session (the panel, a tool, a hand edit) wrote the file after your preview, the confirm is
refused and the file is left as it is.

### Bulk actions

Retry all failed jobs, remove all failed jobs (optionally only one queue or one repository), and cancel all held jobs.
The preview lists every job the action will touch, at most 100; when more match, it says how many more (or, for a
repository filter whose scan stopped before the end, at least how many), and you run it again for the rest. The confirm
acts on exactly that list and re-checks each job: a job that was retried, removed or failed again since the preview is
skipped and reported, and the others go ahead. The answer lists what happened to each job ("did not finish" for a
held job whose cancel may have partly landed, never "not done"), and the audit log has one line per job. A bulk retry
can start up to 100 paid jobs from one confirm, each still held to every cap. The preview of cancel all held waits for
the fleet at most 10 seconds, as a held job's cancel does, then says the fleet did not answer: nothing was changed.

### Answering a request

Every way to answer a question or an approval is on its task: on [the task's own page](#a-tasks-page), where [Needs
you](#needs-you), Home and the board lead, and beside the list of Needs you, where the request is open. A run on no task is answered on its run's page. Where two requests wait on one task, both are there.

- **A question** has an answer box ("Your answer, as the reply on the issue", **Preview the answer**), or one button per
  choice where it names its choices.
- **An approval** has **Approve**, **Decline** and its named choices, and folded under them a decline with your reason and
  a question back, which resumes the run and approves nothing. It says whether the worker enforces the approval.
- **A question a rule drafted an answer for** has **Open the draft**, with what the draft cites and why the rule let it
  draft ([below](#cited-answer-drafts)); **Don't draft these** opens the rule's page.
- **Withdraw the question** takes any question with an open record back: its run stops waiting.

Each opens its preview right there, and nothing is sent until you confirm. The preview says first which request you answer
("Approve web#415's raise to $8.00"), then quotes what pi asked, with the whole reference and its forge, since several
requests can carry the same words; the banner after it names the same.

An approval belongs to its trigger as that was when it asked: its gates, their deadline, the raise and the job cap. Once one
of those changes, the trigger has no gates any more or it moved in the file, nothing can decide it until that is put back, and while it stands every other run on its
item is refused ([a trigger that changes](approval-gates.md#a-trigger-that-changes)). **End this request** then stands in
place of Approve, Decline, the choices and a question back, wherever the request stands: it approves
nothing and starts nothing, and the task can run again. Where it cannot be answered from the console
the task says why, in full, with a link to its item on the forge; one whose check could not be read says so and links its
run. A viewer, and a read-only console, read the request's state and get no control.

### Answering a question a skill asked

A question a skill asked ([questions.md](questions.md)) is purple on the Timeline page and waits in Needs you. Each surface
reads the question's record: a later run on the item does not clear it, and a record the console could not read says so.
On its task an operator answers a fresh-mode question on that record (an answer box, **Approve** and a decline with your
reason for one that takes a decision, or a button per choice for a choice question, each showing its label), through a
preview that shows the cap of the run the answer starts, and can withdraw any open question; both are recorded in the audit log, and no
agent tool can do either. The Assistant may draft an answer as a card, which you confirm in that same preview
([Assistant](fleet-chat.md#answering-for-you)); no tool sends one. A resume-mode choice question's choices answer its
parked run with the key and its label, and on its task it takes an answer in your own words too, as a reply on the forge
does. A
viewer sees the cue's words and no label. A question asked again since the page was drawn refuses the answer, so reload
and answer it as it stands. The run page of the run that asked keeps its own outcome and, while the question is open,
shows the whole request as [its task's page](#a-tasks-page) does; once it is settled a Question card says the record's
state, how often it was asked, the item, and for an operator the private copy of the question the skill handed over, with
a choice question's choices and the one taken.

**A question a resident asked** ([residents](residents.md#its-questions)) is a row of its own in Needs you, in the
resident's words for an operator, escaped. Its **Answer** opens that question on the resident's page, where it is answered
with the same forms, through a preview that says the answer starts no run and spends nothing: its confirm is not a paid
one and its button reads Send the answer. The answer reaches
the resident as a file in its `/inbox`, written by its own worker; there is no withdraw, since the question goes when
the resident takes it off its page, or when its entry stops asking or goes (pausing the resident leaves it open). Needs
you counts it among its questions, its row naming the resident and linking its page, and the Always on tab's Needs a look names the resident and how many questions it asks. A
viewer sees the state, the time and the cue's words, never the resident's words; an agent token reads ids, states and
counts.

**Right after an answer.** The console keeps its read of the question store for up to 15 seconds. An answer or a
withdrawal made on this console drops that read and what its open pages hold, so Home, Needs you, the board, Needs a
look and the resident's page say what the question's record now says as soon as the confirm returns: a resident's
question is answered, a withdrawn one is gone. A skill's question asked without a saved conversation stays open until
the worker takes the answer from its queue, usually seconds later; for 15 seconds after an answer the console reads the
store every second, so it shows then. One made in the pi panel, on another host's console, on the forge or with
`/choose` shows here within 15 seconds.

**Stopping the run an answer started.** Once a fresh-mode question is answered, its new run is queued. To stop it, cancel
that run while it waits, or withdraw the question: the Question card of an answered question offers Withdraw to an operator
(Needs you lists only open questions). Either ends the question: the new run never starts, nothing is queued for it
again, and nobody is asked again. A question whose new run already started cannot be withdrawn.

### An answer whose question changed

An answer is judged again at Confirm. If the question was withdrawn, answered, replaced or asked again since the preview,
nothing is queued, and the console says what a new preview would say. Two people who confirm an answer to one question at
the same moment start one run: the first answer goes, and the other person is told which job has it.

### Answering a parked run

On [its task's page](#a-tasks-page), in [Needs you](#needs-you) and on the run's own page, an operator can answer a
run that is waiting on an issue. The page offers the answer
box only where the console has checked, as it will before it queues anything, that it can build the answer (for the rows
Needs you draws and the task you open, each check kept 15 seconds, one that refused or could not be read 5): a park it
cannot answer from here (a pull request, expired data, a comment trigger that would not route a reply) says why under "This
question cannot be answered here", and one whose check could not be read sends you to its run page, whose card
takes the answer too. A viewer, and a read-only console, see the request without a box. Without JavaScript the page reads
and the box sends nothing. The console does not comment on
the issue itself: it queues the same job a reply on the issue would have queued, through your comment trigger, with your
answer as the reply text. The run resumes from where it stopped, and reads your answer as data, exactly as it reads a
comment.

What the issue shows: once the worker has checked that the issue really is waiting, and before anything is spent, it
posts one comment as the deployment:

> Answered from the operator console by rob:
>
> > your answer, quoted

The name is your token's name. An answer from pi's [`/dispatch chat`](chat.md#in-pi-dispatch-chat) reads "Answered
from an operator's /dispatch panel" instead, so a token named `panel` is refused here: give it another name. Any
`@name` in your answer is changed so it does not notify anyone. That comment is
the record of what the agent was told, for anyone who reads the issue later.

An answer is at most 8 KiB of text (8,192 bytes, counted after control characters are removed), and an empty answer or
a longer one is refused, never cut. The box stops you at 8,192 characters, which is the same limit only for plain
ASCII: an answer with accented letters, other scripts or emoji can be shorter than that and still over 8 KiB, and the
preview then refuses it, saying how many bytes it is. The console refuses, before queueing anything, a run that is not
waiting any more (answered already, or a later run on the same issue), a run being answered right now (an answer or
another run on the same issue is queued or running), a run for which that could not be told (the queue could not be
read, try again; or it holds more than 10,000 queued and running jobs, answer on the forge or wait), a run that parked
on a pull request (answer it on the forge, with your trigger phrase),
a run whose queue data has expired (31 days), a run whose job a newer pi-dispatch queued ("the reply cannot be built
here; answer it from a console of that release", and its run's page shows that sentence in place of the form), a
deployment whose comment trigger would not route a reply (none for
that forge, a command, or no `run.resume`), and a run whose record could not be read (it says which, and that nothing
was queued: try again). The audit log records the run and a hash of your answer, never the text.
Answering needs a worker of the same release as the console: an older worker runs the answer but posts no comment.

**The preview says what is true.** What is posted and where, that the run goes on in the same session, the limit the one
run holds (for an approval the approved one, with that what it spent before stays spent), your name in the audit log, and
that you can take it back until the run starts. Its button names the amount.

**Withdraw.** Confirm puts your answer in line as a job; nothing is posted and nothing is approved before a worker picks
that job up. Until then the banner after Confirm, and the task's page, offer **Withdraw** (`answer-withdraw`): it removes
the job, and the request waits again exactly as before, with the same question, the same expiry and any message held for
it. A withdrawn approval approved nothing, and you can decide again at once. A draft you sent counts as dropped then: the
next answer is in your own words. Withdraw has its own preview and is free. Once a worker took the answer it is refused,
and the page says "No undo: pi has your answer and goes on with it." That is so too for an approval a worker decided and
then had to put back in line, for a free slot say: the decision stands. If the run starts while you press Withdraw, the
run wins and Withdraw says so. Only an answer given from a console can be withdrawn: one given on the forge is a comment
there. To stop a run that started, use its Cancel ([Actions](#actions)).

### Forking a retained completed issue run

A run's page has a **Fork** card where the operator can read an eligible retained source and the console would take a
fork of the run now, which is never while the run is still at work or in line. Select a listed before/at entry position and optionally a provider, model, thinking level and
message, then **Preview the fork** and confirm it. The fork starts on its source host with a separate branch, pull
request, session and budget accounting. The original attempt stays intact. Where a fork is not offered, the card
**When these are not offered** says why in a sentence: no saved session, one that expired (saved sources are kept 7
days), files that are gone, a venue or a target that cannot be forked, an automation that changed, or a run that ended
before its container started. The preview refuses the same runs for the same reasons. Its preview shows the message as you
typed it, and says when a run like it is queued or running.

**The same fork is started once.** Two forks with the same run, point, message, provider, model and thinking level within
10 minutes are one: the second Confirm is refused, names the job that is there and queues nothing. A fork that differs in
any of them goes through. The queue keeps a digest of what was asked, never the message. If the automation no longer
lists the run's own model, the form asks you to pick one it does list.

**A run that drew its model from a [random pool](triggers.md#choosing-randomly-from-a-reviewed-pool).** Its fork runs on one model and draws nothing: the model the
run drew, unless you pick another of the pool. The preview names that model and what it holds for it. A model outside the
pool is refused, and where the run's record does not say what it drew, the form asks you to pick. If the pool changes before
the fork starts, the fork is refused and costs nothing (#1619; before, every fork of such a run was refused).

Before the first user message explicitly starts from the original base. Other positions need a retained quiet
transcript/workspace pair; not every transcript entry has one. The source archive is immutable and bounded, and
selection is checked against the trigger's current policy at preview, confirmation and worker pickup. Model and
thinking choices cannot widen that policy. Cron/local jobs, pull request targets, commands and replicas are
unsupported. Triggers enabling `run.awaitInput` refuse before spend as `fork-await-input-unsupported`; parked replies
cannot safely resume a fork namespace yet. Recovery-attempt records are not new fork sources, while an existing
managed fork can recover from its own checkpoint without re-forking the original source. Copy-mode OpenShell returns
`openshell-fork-unsupported`.

`GET /api/fork-points?id=<run-id>` is operator-only and returns entry ids, parent ids, type/role metadata and supported
positions. It returns no message text, raw stored transcript or archive path. The paid `run-fork` action uses
`POST /api/act/run-fork/preview` and its existing confirmation route. It accepts `jobId`, `entry`, `position` and
optional `provider`, `model`, `thinking`, `message`; the form may send its combined `point` instead of separate entry
and position fields. Confirmation is single-use and audited before enqueue. Message text is excluded from the audit
row and run record. The preview fixes the selected provider/model and positive cost ceiling. If a zero-cost
preview becomes paid or the paid reservation would grow before pickup, the worker refuses with
`fork-reservation-changed`; preview again to authorize the new amount. The run's optional `forkSource` record
explains a failed archive or skipped workspace point. The terminal's [`--fork-as-job`](chat.md#fork-as-a-managed-job) uses these same routes.

### Re-running a run

**Run again** on a run's page queues the same work again. Its card says what it starts, with which model, what it holds
in each dollar window until it settles, in the words its preview uses, and what Undo does. It does not say what today's limits have left: the worker
judges that when it takes the job.

- **A local run** (from `/dispatch run` or `pi-dispatch run`) runs its folder, flow and task again on this host,
  refused when the folder has uncommitted changes, as `/dispatch run` refuses. Its queue data is kept a day after it
  completes and a week after it fails.
- **A scheduled run** fires its trigger once, as the triggers file says now, like `pi-dispatch run --trigger <id>`.
- **A forge run** runs again on the same issue as a new delivery, so it gets a new job id, on the queue the receiver
  would choose. Its issue and the trigger it matched come from its queue data (kept 31 days), but what the run may do
  (flow, model, cost cap, secret profile, image, backend) comes from that trigger as the triggers file says now, and
  the preview lists it. If the trigger was deleted, changed kind, stopped matching that label or action, or runs
  another flow, the re-run is refused: start it again from the forge.

**Let pi go on** stands beside it on a run that another agent than pi had, or that was refused for one. It is the same re-run, held to
pi. A folder run keeps the model it had. See [Which agent worked on a task](agents.md#which-agent-worked-on-a-task).

**Run after** (issue #1126): a forge or cron run's re-run (scheduled or fired by hand), and a cron trigger's Fire now,
take an optional date
(`2026-12-01`, 00:00 UTC, or an instant with its zone, such as `2026-12-01T08:00Z`). The job is held until then and
shows in the System page's [In line](#in-line) as dated by the console; at the date the worker reads the item (or the trigger)
again and starts against it as it is then, and the preview says so. A date that has passed, one further out than
`PI_DEFERRED_START_MAX_MS` (60 days by default) or one that cannot be read is refused at the preview, and one that
passes while the preview waits for its confirm is refused at the confirm, never run now in its place. A folder run's
re-run takes none. Run after is a person's field: the agent tools (`dispatch_trigger_fire`, `dispatch_rerun`) refuse
`after`, and an agent session's preview is refused, since no model-callable tool chooses when a run starts
([wait-for.md](wait-for.md#dated-requests)). A re-run without a date of a label run, while a dated request for the same
flow is held on that item, ends `deferred-start-pending` instead of running and wakes the held job: to run now, remove
the item's date label first.

A run whose data has expired, a `/command` run, an answer to a parked run (answer the parked run again instead), a
run recorded by a newer pi-dispatch, and a job queued by one (its data carries a version this console cannot read, so
the copy would drop what it does not know) are refused by name; re-run either of the last two from a console of that
release. A scheduled run is not refused for its data, since it is rebuilt from its trigger alone. The run's page
offers the re-run only where the preview would take it. It asks the same check, over the run's record, its queue data,
the triggers file as it reads now and, for a run in a folder, git; where that refuses, the page says "Not offered for a
re-run" and the reason, in the same words the preview would give. An open page asks git again after 30 seconds. The page asks the queue for the run's data at most every 15 seconds (every 5
while the check refuses or could not be read, so a fix is seen within seconds); when it
cannot, it judges from the record alone, and then only says the data is gone once the run ended more than 8 days ago (a local run:
a week and a day) or 31 days and a day ago (a forge run, or a recovery of either kind). It looks in the same queues the
preview does, including the queue of a host that has stopped and left the host registry, and looks for the fleet's
queues again before it calls the data gone (when the page opens; its live updates keep what it found then); when the
registry or the list of queues cannot be read, it does not
conclude the data is gone, and judges from the record alone. A run whose record could not be read is refused with
which read failed: nothing is queued, try again. The preview and the confirm each check all of it again. The same issue and flow run or queued within the last 10 minutes take a forge re-run as a
duplicate, and a local or scheduled re-run within the same minute likewise; the console says so and nothing is
queued. The run you re-run is no such duplicate once it has ended: you can run it again at once. An agent's re-run waits those 10 minutes.

**A run that still goes on starts nothing new.** While a run is at work or in line again under its own id, or goes on as a
recovery that is, Run again and Fork give way to one sentence that names the job, and the preview and the Confirm refuse
with the same sentence. A project's council is refused the same way. Where the queue could not be read, the run's own
progress still counts: a later try that began and has not said that it ended holds both back. Where that says nothing
either, nothing is refused, and the page and the preview say that it could not be read.

After a re-run is queued, the banner's **Undo** offers to cancel the new run before it starts
([Cancelling a queued job](#cancelling-a-queued-job)).

### Cancelling a queued job

The console can take a job out of its queue before it starts: waiting, delayed, waiting by priority or in a paused
queue, held on a [`run.waitFor`](wait-for.md) condition or not. The ways to it are Cancel on the job's page, on its task's
and in the System page's [In line](#in-line), each only for a job this would take, and the Undo on a re-run's banner. It takes only
a job that has never started, and refuses, with nothing changed:

- a job that has made an attempt and waits to retry: a retry keeps its run's steer and held replies open for the next
  attempt, so the console leaves it alone; once it runs, Cancel on its run page stops it (`pi-dispatch cancel` at a
  terminal removes such a job too);
- a job handed back after a stall, since an attempt of it may have finished;
- a recovery, which owes the run it continues that run's final record;
- a cron trigger's next run: pause the trigger or edit its schedule (the queue refuses to remove it anyway; once it
  is overdue, its line in In line offers its trigger's Edit instead of Cancel);
- a job that is not waiting to start any more.

The preview names the job and says why it waits, in the worker's own words ("Its folder is busy with another run",
"Held until <time>"), from the reason the worker recorded when it put the job back in line
([wait-for.md](wait-for.md), trap 4). A delayed job more than 10 seconds past the time it was due, which no worker has
taken, says "Due since <time>; no worker has taken it", whatever it recorded. A reason this console does not know
(from a newer worker) is shown as its word with "no explanation yet". With no record, a delayed job says "No reason
was recorded" and a held one "Waiting on a time or a check"; a job ready to run (waiting, or waiting by priority) says
"Waiting for a free slot", or "In a paused queue" when its queue is paused. Each is the same sentence the job's line
in [In line](#in-line) starts with. It says the job is removed before it
starts and that no other job's run records are touched. The confirm button is red ("Cancel the queued job"), and
there is no Undo: a redelivery of the same event, or the trigger's next fire, queues the job again. The confirm looks
for the job again and refuses if it moved to another queue, if it started since the preview, or if any rule above now
applies, and reads the job once more right before the removal, refusing then too if it started or changed in
between; then it removes the job the way `pi-dispatch cancel` does (a held job's hold first, then the job, then its
recorded reason), writing no run record.

A job that answers an approval says one thing more. Where a worker had already taken the decision (a later check put the job
back in line), the approval request ends with the job: pi does not go on, and the item takes a run again. Where it had not,
the request waits for a person again.

A job that carries the answer to a [question a skill asked](questions.md) ends that question, whether a worker had taken the
answer or not, and the preview says which question, by the flow and the run that asked: the run does not come back, and nobody is asked again. To answer again instead,
withdraw the answer on its task's page while no worker has taken it. The question ends first, so a job that then could not be
taken out of line refuses itself when a worker takes it, and the confirm says that. Where the question could not be read the
job stays, and the confirm says to cancel it again.

A worker can still take the job in the moment between that last read and the removal. A job that is not held, taken
and still running, is refused by the queue itself, and the job runs on: the bar says it started since the preview and
that nothing was changed. A held job taken before the console reads its state once more is refused by that read, with
nothing changed; one taken after it is the case below, whose hold was cleared. A held job whose hold could not be
deleted (Valkey refused it, for a Valkey user that may not delete or a read-only replica, or the connection dropped)
is refused with nothing changed when the console then reads the hold back still in place; a hold it cannot read back
is answered as cleared (below), since after a dropped connection a refusal can be the answer to a delete sent again
that had already gone through. And a job a worker took and finished, or that failed back to the delayed set, in that
same moment is removed.

Once the removal is asked for, any answer but those refusals is a change that did not finish: the bar says so and offers
Look again, never that nothing was changed. That covers a removal that was asked for and not answered within the time
limit (it says only that the job may or may not have been removed, and for a held job that the job or its hold may or
may not be gone: look at the fleet), one answered in a way the console cannot read, a removal the queue refused whose
job could not be read back, and a held job whose hold was cleared while the job itself could not be removed: the bar
says the hold was cleared and the job was not removed, so it may still be queued without its hold (cancel it again if
it is), or that the job started while its hold was being cleared. These say it in the console's own words, never an
error's. Every answer of a cancel, its refusals included, says what happened first and names the job once, last, as
"(job gh-2f6a)", so its audit line, whose reason is cut at 200 characters, keeps what happened even for a job with a
very long id. An error's own words appear only with their control characters made spaces and at most 200 characters of
them, the job they name said as "the job", before the job is named. The preview and the confirm answer within their time
limit whatever Valkey does. The audit log's line has the kind `cancel-queued`.

For a local event command, cancellation also clears the successor already accepted for that generation. A timeout
can occur after this write, so the console, panel and CLI disclose that cancellation may have been stored and pending
signals cleared. Check trigger and run status before retrying. A repeated cancel cannot clear later new events;
those remain eligible. If the generation instead reports `queue-job-missing`, follow the
[blocked local event recovery procedure](triggers.md#recovering-a-blocked-local-event) while the queue is paused.

### Starting a held job now

A job waiting for its [date](wait-for.md#dated-requests) ("Dated: starts after <time>"), held on its
[wait check](wait-for.md), waiting for a check slot, or whose check keeps answering in a way the worker cannot read has
a **Start now** button for an operator, on its line of the System page's In line, on Fleet and its Jobs, and on its own run page. The
preview says why it waits, what Start now skips (its date; or its wait check and its profiles, as if they had answered
yes) and what still applies: host slots, scoped limits, the budget and the model limits, checked at its pickup as for
any job. For a dated request it says too that its item is read once more, as at its date (a date label taken off or an
item that is gone still ends the request), and whether its trigger's own time or check still applies after the date.
Confirm is paid, since the run may spend, with its reserve where the job's data can be read.

The confirm reads the job again and refuses, with nothing changed, if it is no longer waiting on the delayed set or its
wait is not the one the preview read. Then it writes a short-lived mark the worker reads at its next pickup (it lasts a
day, so a job that then waits for a slot still skips the same wait when it comes back) and moves the job to be picked up
now. The worker takes it as if its date had come or its check had answered yes, and the run's record says a person
started it now and what it skipped; the run page shows that line, and an operator reads who. The audit log's line has
the kind `start-now` and names who. A worker older than this console's release does not know the mark: it holds the
job to its date, or asks its check again, as before, so the job never runs wrong; start it again once that host is
upgraded. A start cannot be taken back: cancel the job from its run page before a worker takes it, or stop its run.

Start now is a person's (agent policy `person`): an agent's `dispatch_waiting` names the job's run page as where a
person starts it.

### Changing a held job

**Change when it starts**, under a held job on Fleet's Jobs, gives it another date, takes its date away, gives it another
[wait check](wait-for.md) or none. The date is written with its zone (`2026-12-08T18:00Z`, `2026-12-08T18:00+01:00`) or as a
day alone. The field shows the time the job waits for now, and is empty once that time has passed; leave it as it is to change the
check alone. A check is one that every machine that may take the job has; the job's own stays unless you pick another. The preview
says what the wait was and what it becomes, how many checks were used, and that nothing is reserved while it waits. The worker
then looks at the job at once and holds it to its new wait. **With a check and no time left ahead, that check is asked at once, and its
go starts the job**, with every limit checked as for any job; the preview says so. So may a job whose date is a label: the label is read
again, and one that was moved to a day that has passed no longer holds it. A change that leaves nothing to wait for is
refused, and a time that has already passed is nothing to wait for. Press **Start now** for that, whose preview says what the
start reserves. This is judged again when the change is written. A new check starts with no unclear answers counted against it. A
date that a label on the issue gave is changed at the label, until that date has come.

It is a person's action: no agent token and no tool reaches it. It is refused, with nothing changed, for a job that started, was
cancelled or was changed since the preview, and for one that waits for an approval, a lock or a slot, whose wait is no date and
no check. Undo gives it the wait it had, where that time is still ahead. The [audit log](#the-audit-log) has it as `held-change`, with the job's id and never a check's
name.

### Clearing a model's cooldown

A model a provider refused is put in a cooldown, and jobs that need it wait (`model-cooldown`, see
[model failover](model-failover.md)). When you know the provider is back (an outage that ended, a key that was fixed),
**Clear cooldown** on Models' Cooling down card, or on a job waiting on it, ends it. The preview names the model, when
its cooldown would have ended and how many jobs the waiting read finds held by it (a floor when that read was cut). The
confirm refuses, with nothing changed, a cooldown that ended or was cleared since the preview, or one a newer failure
set again; then it deletes the cooldown, only while it is the one the preview read, and moves every job held by it to
be picked up now, each of which asks for its model again (a job another model still holds waits again as it did). Each
such job also asks again within a minute by itself. The next failure of that model sets a new cooldown as usual. The
audit log's line has the kind `cooldown-clear` and names the model. A cooldown belongs to who paid for the refused call:
a [login](subscription-auth.md#which-work-uses-which-login) or an API key. Where a login has one, the card and the
preview name it by its id, and Clear ends all of that model's cooldowns together. It is a person's (agent policy `person`); an agent
names Models' Cooling down card.

### Steering a running job

An operator sends a message to a running job from **Message pi** on its page, under what pi does now, once its automation has `steer`
([steering.md](steering.md)):

1. Choose **Steer**, which pi reads after its current tool calls, or **Follow up**, which it reads when it would otherwise
   stop.
2. Write the message and press **Preview the message**. The preview shows it as the run will get it, and says that it
   spends from the run's own reservation: nothing new is reserved.
3. Confirm sends it, signed with your token's name.

The console refuses what `pi-dispatch steer` refuses: a job that is not running, a run that takes no messages, an empty
text, one above 8 KiB, and a Confirm after the run finished. Nothing is sent then. Where a run takes no message, the card
says why in the form's place: its automation takes none, it has not started its loop, its inbox has closed, its venue
cannot deliver, or its inbox is full. Where the inbox could not be read, it says that it cannot tell.

**Inbox**, behind **What pi was told** in The rest of it, lists every message of the run for both roles: whether it is a steer or a follow-up, where it came
from, its size, when it was sent, the start of its id and its state. It never shows a message's text. An operator also sees who
sent it, by the name of their token or, for a comment, the person's user number on the forge, and when pi read it (#1603). Two meters show how
full the inbox is, 16 messages and 64 KB, and a withdrawn message still counts. **Late** means that the run ended before pi
received the message. An ended run's inbox is kept for an hour. After that, **Messages it got** on the run's page, an operator's, still
says who sent each message, when pi read it and how it ended, for as long as the run is listed. A run from before this says that
this was not recorded.

**Withdraw**, an operator's, stands beside each message that is still queued or written. It is certain for a queued one. A
written one may have been read already, and its preview says so. Once pi received a message, there is no taking it back.

The audit log records the job, the message's id and a hash of the message, never the text. In the `/dispatch` panel, `t`
steers and `T` sends a follow-up ([steering.md](steering.md#from-the-console-and-the-panel)).

### The Chat panel

What a person can say to a run depends on where it stands. The console and `pi-dispatch chat` decide that by one rule
([`chat.md`](chat.md)):

- **It runs.** **Message pi**, as above. A run that goes on as a [recovery](durable-runs.md) says so, and a message sent
  from either page reaches the job at work.
- **It asks a person.** **Needs you**: the whole request in the order its [task's page](#a-tasks-page) has it (issue #1239),
  the same form, and **Open its task**. Where its words could not be read, the card says where they are. The form is there
  only where the console would take the answer. Where it would not (a pull request's park, job data that has expired, a
  comment automation that would not route a reply), the card gives the reason instead, and no terminal command. Where that
  could not be checked, the form stays and says that the preview checks again.
- **Its question was answered.** **Its question** says how often it was asked, its state, and for a set of questions
  whether each one stands in the answer. While the run that takes the answer waits in line, it says who answered and offers
  **Withdraw**.
- **It ended.** The rest of it has **Go on in your own terminal**: the command `pi-dispatch chat <job id>`, to run on the
  host that keeps the sessions. It opens the run's conversation in your own pi, as a fork. Where no session was kept, or
  the record cannot name it (a pull request's), it says why: a task on a folder never keeps one, so there you run it again or answer
  it. Where a later run continued the session, it links that run and
  warns that its turns are in the session too.
- **It is in line, was refused, or cannot be found.** There is nothing to chat with, and the card at the top of the page
  says where the run stands.

The same command stands folded (**Or on the host**) under Message pi, and under a request this console can answer. A
viewer reads the run's state and never a form or a command. A read-only console draws no form for anyone.

### Updates

**Updates** (`/settings/updates`, a tab of Settings) leads with what is newer: a line each, with one button for its next step. What is ready to adopt stands on top, and what fails our own checks at the end, since you can do nothing there. **Every version**, **pi on each machine** and **Adopted lately** under **The rest of it** open the tables. pi-dispatch pins every version a job runs, so nothing here updates by itself. Viewers see versions and results; the buttons are an operator's, and no agent can press them, whatever grant it holds.

**The look is off until you turn it on.** Set `PI_UPDATES_LOOK=1` on a worker host, and it looks a minute after it starts and then once a day: the newest pi and the newest version of each staged extension from the npm registry, and this project's public checks on its bump pull request. It runs on the host and never in a job, changes nothing and spends nothing. It does send your staged package names to the registry, so set `PI_UPDATES_REGISTRY` to a private mirror if those names are private, and `PI_UPDATES_PROXY` to send its requests through a proxy with no direct fallback. A read that fails says **unknown**, never that all is well, and a look older than two days says so.

**pi** arrives in a pi-dispatch release, so its row only tells you where it stands and links to the bump pull request. **pi on each host** is the pi where `/dispatch` runs, and the page says when it is newer or older than pi-dispatch is tested with.

**Update pi on** *host*, on each host's row, has that host's worker run `pi update --all` for the pi its account runs as its own: pi and every package it has installed. The preview is the host's own: the version installed, the newest its last look found and whether pi-dispatch's checks on it pass, the version pi-dispatch is tested with, and each staged package's newer version with whether its canary completed. No job changes: every job runs the pi of its image, so a running job ends on the pi it started with, and jobs go on loading the staged packages until you adopt a newer one here. It changes the pi that `/dispatch` and a chat start on that host, and what the next Import pi packages copies. The worker runs it as its own child, with no shell, no deployment token in its environment and ten minutes at most, one at a time, under the deployment's setup lock, so it never runs beside an upgrade or a setup step. When it ends, the row says what changed ("Updated from 1.7.0 to 1.8.0"), and a host that looks for updates looks again. A host whose account has no pi of its own (only pi-dispatch's own copy, which moves with a release) is refused. An update is not taken back from the page. The command stays folded below the button.

**Run a canary** tries one exact version of one extension on one paid job. Pick a cron trigger that loads staged packages and does not leave this one out by name; the preview shows the reserve. A package no such trigger can run says so where the button would be. The version replaces the staged copy for that job only, installed under that job's own folder, so a job running beside it never sees it, and it is deleted from a kept workspace. What it does to the trigger's own folder or repository stays done, as with any job of that trigger, and a failed canary cannot be retried: start another from this page. It is refused for free, before anything is spent, if the trigger sets `run.packages: false`, leaves this package out by name (`package-canary-excluded`) or resumes its transcript (its next run would continue the candidate's work), the package is a reviewed subscription adapter, it is not staged on that host, the version does not exist, or the image is too old to report the result.

The result reads **completed, read the run** or **failed**, and never "passed". Completed means the job finished and the runner saw the extension load. It does not prove the extension is good, so read the run. A candidate that did not load, or a run that did not say, reads as failed: a failed load only logs, and the job carries on without it.

A canary or an Adopt of a package whose dependency tree holds anything but registry tarballs with a hash, such as a git dependency, is refused before anything is installed: npm would run a git dependency's build script on the host, whatever `--ignore-scripts` says.

#### Try another agent

**Try another agent**, under **The rest of it**, [tries Antigravity](agents.md#try-another-agent) on a machine you pick, on a stand-in model and for free. It says what has to hold before a job may run with it; what it can do stands on Fleet, beside pi. Every job goes on with pi.

#### Backup

The **Backup** card on Updates (issue #1322) backs each host up and restores it, as [`backup.md`](backup.md#back-up-now-and-restore-in-the-console) explains. Each host's row says how many backups its folder holds, its last backup or restore and how it ended (completed, refused and why, or that it is running), and has **Back up now** with two choices: wait for the host's running jobs first or interrupt them (a danger confirm), and leave the sessions and checkpoints out or include them. Below the rows, the backups under a heading naming whose they are ("mini1's backups"), each by its id with the date and time it was taken, what it holds (the full set with Valkey, or that host's files, and whether the sessions are in it), how many entries and their size, and the release that wrote it. Each has **Restore**, named for that backup on that host, with the same choice about running jobs; a backup a newer release wrote says to upgrade first instead. The card ends with this console's own host's folder for backups (`PI_BACKUP_DIR`) and its change form; another host's is changed from the console on that host.

Back up now's preview is the host's own check: what stops there (this console too, where it runs on that host: the page then says it loses its connection while the services are stopped and comes back when the console starts again, so reload it then to read how it ended), the running jobs, how much it copies, how long the last backup kept the services stopped, the entries that hold secrets, and where the folder goes. Restore's preview is `restore --check`'s list, behind a danger confirm: the one-shots that fire again, the spend windows that under-count, the held jobs that come back and the newer run records, which stay; a backup a newer release wrote, or one whose files no longer match their checksums, is refused. Both are a person's: no agent, no Assistant card and no kept page asks for them, and a viewer and a read-only console see the facts with the commands folded. A host with no service manager that keeps such a run (Windows, or a Linux host without `systemd-run`), or one whose worker no service manager runs, is refused, and the command is the way there. While a backup or restore runs on a host, that host takes no other request but doctor.

**Adopt** needs a canary of that exact version that completed, on a run still retained. The page finds it on any host: it reads the last 30 days of this host's run records and of the run mirror (`PI_WORKER_NAME` on each host), up to the newest 1,000 mirrored runs. If some of those could not be read it says so, because a canary may then read as not tried. Each host stages the version in a folder of its own and pins it in its `pi-packages.json`, so a later `import-pi` does not put it back. Jobs that start afterwards load it, and running jobs keep what they have. A host that is offline adopts when it returns: the page shows it as pending, and as overdue after a day. A host that cannot adopt says why, for example a read-only overlay, and the row reads as partial until you fix that or undo.

A host never moves to an older version for an Adopt, so one you have since moved past with `import-pi` stays where you put it. **Undo** puts each host back as it was, including its `pi-packages.json`. The old version's folder is kept for a week, so going back is instant; after that it is staged again. A host that never took the adoption changes nothing.

Two limits, so that you can judge them. A package has no lockfile, so its dependencies are resolved again on each host and a tree can differ from the one the canary ran; each tree's digest is recorded and the page says when they differ, which does not make them the same. And Adopt is one host's overlay at a time unless your hosts share one, in which case a lock serialises them.

### Opening a sandbox

The **Sandboxes** tab under Runs (`/runs/sandboxes`) is for operators only. Viewers cannot open the tab, its event stream
or the opener configuration export. Private inventory and shell registrations do not join `/api/state`. It has:

- **Open now**: a line for each shell, with who opened it, on which host and when, who drives and watches it in the browser, **Attach** and
  **End**.
- **Kept**: a line for each workspace a host still keeps, with whose it is, its host and until when. Each has **Open in
  Terminal**, or **Pin it** where its window has passed. A list that is old, cannot be read or is cut short is said by host, and
  "none" is said only where every list was read whole.
- **Waiting for your answer**: every [sandbox that waits](questions.md#a-sandbox-that-waits), over all hosts, the one that closes first on
  top. A line opens its task. You cannot open a shell in one: answer it on its task, or on its run's page.
- **A fresh one**: a clone prepared from nothing, below.
- **One workspace**, which stands alone on the page once you click its name, until **Close**: its run and that run's task, its image, network and deadline, what is in the
  shell, Pin, the command to copy, and **Publish a port**. A shell that is open on it has its line of **Open now** right under it. Two hosts can keep a workspace of one id (a run tried again on
  another host): an address that names only the id opens neither and asks which host you mean.
- **The rest of it**, each line with its part behind it: every kept workspace with its venue; the shells with their
  commands to copy; the sandboxes that wait, each with its host, the memory it keeps, the lock it holds and how long it waits yet, with
  **Keep a day longer** and **Free it now**, and how many were not looked at where more than 50 questions are open; and **How it opens**: the
  opener with its install, how each host is reached, and the browser gateway.

**What is in the shell** says what pi can load there. A shell has no overlay, so
pi started there loads only the workspace's own `.pi/`, whatever the run loaded. The line says that first, then what the
run itself loaded, from its record, linked to it, or that its record could not be read. It names pi's version from the run's
record, or from the host where the sandbox's image is the one that host started on. A kept older image and a trigger's own
`run.image` hold their own pi, so otherwise it says it cannot name the version. Reviewing a fresh sandbox for a trigger says what a job of that trigger
would load on that host, from the host's last doctor run and with its time. A host that has published nothing, or whose
last doctor run could not read a part that job loads from, reads as unknown, never as nothing. Where the host published a
doctor run, a Flow row says whether a job there would find the trigger's flow and from where, or that this is unknown, in
the words the trigger page uses. That answer is for the triggers file as the host's last doctor run read it: after an edit
to `run.flow`, `run.folder`, `run.skillsDir`, `run.packages` or `run.excludeExtensions`, or where that host's own triggers file differs, the row says that run
answered for another version of the triggers file, and the answer is unknown. An MCP servers row says which servers the trigger names that host has on, has
switched off or lacks (a job is refused for either, before it spends), or cannot say. An old publication reads as unknown for both rows. It names no tool, since no host publishes one. The repository's part is
decided at its base commit ([What a run loaded](#what-a-run-loaded), and
[what the host's publication says](global-pi-overlay.md#what-a-run-loaded-and-where-to-read-it)).

On a desktop, **Open in Terminal** follows a credential-free `pi-dispatch-open://` link naming only an `open` or
`attach` verb, workspace id and host, and to open a shell at most one port. The locally installed opener checks its own approved host configuration and
opens a terminal with the command shown. **Nothing runs until you press Enter.** The copied command stays available;
on a phone it is the opening route. Without JavaScript the commands stay selectable, and navigation and **Review
settings** remain ordinary GET forms. Writes require JavaScript for the preview and its button.

**Publish a port** reaches a server you start in the shell. Type a port on an opened workspace: `3000`, or `8080:3000` for
port 3000 of the shell on port 8080 of the host. **Preview the port** opens nothing: it says where the port will answer, and
offers **Open with port 3000** and the same command to copy. The port is always bound to `127.0.0.1` of the host that keeps
the workspace, never to its network. That is that host's own `127.0.0.1`, not your browser's: where the host is reached by
SSH, the preview gives the `ssh -N -L` command that brings the port to your computer. Start your server on `0.0.0.0` inside
the shell, which is the container's own address: one that listens on the shell's own `127.0.0.1` is
[not reached](sandbox.md#publishing-a-port).

The page draws no link with a port, and says why, when what you typed is not a port, when a shell is open on the workspace
already (a port is published only when a shell starts), and when the host's egress policy is on or the host has published no
current settings. The policy is on by default, and a shell then joins a network that publishes nothing
([Publishing a port](sandbox.md#publishing-a-port)). The console cannot see whether something on the host already uses the
port, or which network a prepared workspace was prepared with: the host checks both, and your terminal says so and opens
nothing. Where the open shells could not be read, the preview says that one may be open already.

A `sandbox-hosts.json` that cannot be used is said as that: **How it opens** gives the reason, no host is called "not set",
and the page is Not live until it can be read. A run tried again on another host has one record, of one attempt: a workspace
its other attempt left says that its task and what its run loaded are not known.

Set each host's terminal target on its machine's Settings, under Open its sandboxes from here: an SSH host or `user@host` (use an SSH config alias for a port),
the worker account's absolute Node and CLI paths, the absolute deployment directory, and POSIX or PowerShell. The console stores this file at `PI_SANDBOX_HOSTS_FILE` or `<deployment>/sandbox-hosts.json`. The desktop opener uses its own private copy. Leave the
target blank only when the terminal should run on this computer. Rootless Podman must run as its worker account. The
copied remote command loads sandbox settings from that deployment and checks the expected host; the console does
not supply a runtime executable or credential in the link. PowerShell commands also show their expanded remote script.
These operator command/configuration regions show absolute paths because they are part of the command being approved.

Download the credential-free host configuration, inspect it, and register the opener on your computer. The command is
folded under **Install the opener**, since it installs the handler on your own computer, which no host can do for you:

```sh
pi-dispatch opener install --config sandbox-hosts.json
```

Re-running this command explicitly replaces the opener's approved hosts. A link cannot enroll or change a host. The
console never sends its own host configuration to the local handler automatically.

A run's page has one operator-only **Workspace** card. A completed run says **Try it before you merge**,
a failed run with a kept workspace says **Reproduce it**, a parked run says **Look before you answer**, and one that asked
for an approval **Look before you decide**. One that was answered, or was stopped, says **Look at what it left**. A shell
edit does not reach the job that an answer starts, so put the finding in the answer. A running or recovering run
says **Opens when it ends**, and links to steering while it takes a message. A run whose container never started has nothing to open, and one refused
before it started has no such card. An ended run's **Try it in its workspace**, in Outcome, scrolls to it and starts nothing.

The row names the host and known kept deadline, and who opened an existing shell. Its native opener remains available;
The command is folded below Open in Terminal ("Or on the host"), and **End the shell** folds the confirmed End control
where a shell is open. A native opener's
reported account is separate from the authenticated browser driver and watchers. Viewers get no Workspace facts or
controls. On a read-only console the row retains selectable commands only.

Only `local` and `podman` support reopening. A known missing, expired or unsupported workspace offers **Prepare from
this run**. This opens the ordinary preparation form with a validated repository and `HEAD`: records currently hold
no created pull request to prefill. A historical trigger row is a suggestion, never proof of the current rule. Choose
the current trigger explicitly. An OpenShell trigger remains incompatible until you deliberately select a compatible
local or podman trigger; the console never changes its venue or silently chooses another rule. The owning worker still
validates the final preview and request. Local retained manifests and fresh host publications supply evidence; stale,
unreadable or truncated publications and missing rows remain unknown, rather than being called swept.

**Found something?** leads to the current trigger chooser and its existing instruction editor, preview and Confirm.
Its fork link focuses the existing exact-point fork/message form when a retained source is available, and otherwise
says why a fork cannot be offered. Shell text is never copied into either action automatically.

To prepare a fresh workspace, enter its repository, choose a forge trigger and an eligible host, and choose a ref:
`HEAD` means the remote default branch; branches, tags, full commit SHAs and `pr:42` are accepted. **Review settings**
shows that trigger's resolved image, size, venue, egress and the selected host's retention or pin window. **Preview
preparation**, then **Prepare sandbox**, sends a bounded host request. The worker checks the trigger and plan digests
again before cloning, so changed settings refuse the request before credentials are minted. It clones on the host
with a repository-scoped credential, drops it and keeps an `sb-` workspace. No container or model starts, no dollars
are spent and no run slot is taken. The request page reports pending, preparing, ready, refused, failed or unknown;
refresh an unknown result before trying again. Open a ready workspace from your terminal.

**Pin it** previews the pin, which binds the workspace's manifest generation and current deadline, then requests that host's configured
pin window. A replacement workspace is refused. **End**, then **End this shell**, binds the exact registered
container and shell nonce; the terminal process closes it and acknowledges. The workspace remains kept. A missing
acknowledgement is explicitly ambiguous and asks you to refresh before retrying. The short shell registration expires
if its terminal stops answering; expiry alone does not prove the container stopped. Runtime-read failures and kept-network/cleanup failures appear as actionable host inspection notices, with an explicit warning if those notices could not be read. The console neither asks Docker for its list nor observes what is typed.

**Open in browser** is an additional route for an already running, registered shell when its host's separate gateway
is enrolled. It opens a new tab and asks for this sign-in's same operator token again on the console origin. The
single-use attachment grant lasts 60 seconds and is bound to the original tab, operator session, gateway browser
cookie and exact sandbox incarnation. Viewers, agents and read-only consoles cannot authorize it; windows 760 pixels
wide or narrower retain the native command. Closing the browser detaches and keeps the sandbox. **End this shell**
remains a separate confirmed action.

While a browser terminal is open the console reads the shell registrations every second. A shell that is no longer
registered, or that another container replaced, ends its terminal at once as "Shell no longer registered": the shell
may still be running, so open it in your terminal again, then reload Sandboxes. A read that does not answer, or one
that may have left the shell out (more than 256 shells registered, or a registration that does not parse), ends nothing
by itself: the console stops renewing the terminal's five-second authority, so one that stays that way ends it as
"Authorization could not be checked". **Open in browser** on such a read says the authorization could not be read and to
retry, not that the shell is no longer registered.

The gateway workbench holds up to four distinct drive or watch panes on one enrolled host, under one original sign-in.
Tabs, splits and keyboard layout controls preserve each attachment. Adding a terminal opens a host-bound chooser in
a helper tab; choosing its shell still requires fresh same-token verification. The chooser carries only a checked
host, has no preparation, pin or End controls, and returns the authorized opening to the existing workbench.

A browser driver can enable **Let operators watch**, off by default. Other operators then get **Watch** on the run
page and in Sandboxes. They verify with their own original sign-in and token. At most three pending or active watches
may join one driver, and each is read only at the driver's size. The driver sees a persistent named roster, including
watchers of hidden panes, and may remove a current watch or turn watching off. A native-only shell cannot be watched.
Watcher input and resize never reach the runtime; Stop watching does not disconnect the driver. Losing the driver's
authority or consent ends its watches within the five-second lease. Each watcher also keeps their own independently
checked console session; watching does not extend anybody's console idle time.

An operator name may belong to several sign-ins. When the name matches the driver, both browser actions remain
available: **Open in browser** can focus the existing drive pane, while **Watch** uses a separate sign-in. The exact
sign-in already driving cannot watch itself and is directed to its existing workspace.

After authorization the active pane can show six record facts: run id, normalized outcome, project, target, flow and
end time. The target is text, and **Back to `<run id>`** goes through the console's Strict-cookie bridge. Prepared or
unavailable records use the generic return; no transcript, question or issue text crosses in this context.

Gateway enrollment is hand-owned, off by default, and separate from the native opener's host import. It requires a
different hostname, rather than another port on the console hostname, and HTTPS for public origins. The console
obtains no pty, runtime socket or WebSocket and retains its CSP; the gateway serves its own terminal library and
attaches to the existing TTY. It never starts a shell/container. See [Sandbox browser gateway](sandbox-gateway.md)
for installation, configuration, revocation/idle behavior and the accepted runtime-socket and bootstrap-fragment risks.

## Live updates

The setup, set-up talk, Home, Tasks, task, New task, System, Timeline, Projects, project, runs, Sandboxes, run, Needs you, one fault, main of a project, fleet, jobs, host, a machine's disk, Retire, Add a machine, Upgrade, Always on, resident,
resident's Messages, resident's History, skills, views and council pages update
themselves while open. The console checks every second and reads each page's data at most once per check, however many tabs show it;
some pages read theirs less often: the setup page, the set-up talk, the run page, the Tasks page, a task's page, the New task page, a resident's page,
its Messages, its History, a project's council, the Add a machine page and the Upgrade page about every 2 seconds, a project's Skills about every 3 seconds, and
Sandboxes, runs, Projects, a project's Overview, a project's Views, main of a project, Needs you, a fault's page and the Retire page about every 5 seconds (a project's page that draws a custom view at every check; sooner after a read that did not answer, a part left unread, a new
setup or Sandboxes tab, or an answer made here). The run page's 2 seconds keep its progress current
([Run progress](#run-progress)), and its live transcript shares the page stream
([The live transcript](#the-live-transcript)). Insights, configuration and the audit log are drawn once per load:
their head says when ("Drawn at 17:39", in your own time zone, with its day once that is past) and that they are not live, beside **Reload**, which opens the same page again. The live pill in the top line
says:

- **Live** while updates arrive.
- **Reconnecting** while the connection is down (the console was killed or crashed, or the network dropped): the page
  stays as it is and the browser tries again every 2 seconds, back to Live if the console is still there. It also
  says Reconnecting when the console is stopped the ordinary way (it tells every open page as it stops) and when the
  browser has given up on the stream and the console does not answer: then a note under the title says "Console not
  reachable, retrying", and the page keeps itself, asks the console again every 2 seconds and reloads once it answers,
  if this browser is still signed in as the person the page was drawn for (signed in as someone else, it goes to the
  sign-in page, which says so; signed out, to the sign-in page, which says why).
- **Not live** until the page's script has connected (so a page without JavaScript always says so), and when the
  console refused the stream because the page was past a stream limit (below); a note then says how many live tabs
  one token may hold, with Reload. It also says Not live while the console cannot read all the page shows: the page then
  shows what it last read, or says what is not known, and goes back to Live by itself once it is read again.
- **Signed out** when your session ends: a note says so and the page goes to the sign-in page, which says why
  ([Sessions](#sessions)). A console that was restarted, whether stopped or killed, no longer knows your session, so
  once it answers again an open page goes to the sign-in page too, which says the console may have restarted (a
  remembered browser's page signs in again instead, [Remembered browsers](#remembered-browsers)).

When you sign out in one tab, that tab goes to the sign-in page once the console confirms it ([Sessions](#sessions)).
Every other open live tab of the same session waits 2 seconds and asks the console whether this browser is signed in
again (in another tab, say): if it is, as the same person, the tab reloads; as someone else, it goes to the sign-in
page, which says this browser is now signed in as someone else; and if it is not signed in, to the sign-in page,
which says you signed out in another tab.

**Data shown as last seen.** If the console cannot read the deployment's data for an open page (Valkey went away, for
one), the page keeps what it showed rather than fill with "could not be read": its panels are drawn flat, with no
ground of their own and a thin ring, their words as they were and each plain button given a ring of its own so it
still looks like one (each still works), under "Shown as last seen at" and the time, in your own time zone. Only the
next good read takes both back. A page whose connection drops and comes back while the data still cannot be read
stays marked, showing nothing newer than the last good read, because the console tells every connection first
whether the page is current, before it sends anything else. A page opened while the data cannot be read shows those
"could not be read" panels as before, since there is nothing older to keep. The same look shows while the console cannot
read its tokens file, and then the note says so: the console could not read its tokens file, and an operator should run
`pi-dispatch doctor` ([Sessions](#sessions)).

**A panel you are using is kept still.** While a preview is open for a panel, or you have typed into or focused one of
its fields, or its editor or a card's [?](#marks-and-the-help-button) is open, updates to that panel wait: it says "Updates paused while you edit" and "Newer data
is waiting. It shows when you are done here: once you leave a field you did not change, apply or set back what you
changed, and close what you opened.", and the newest update lands when you do. Show it now, on the note, closes what
holds the panel (its preview, an editor you did not change, the field you are in) and shows the update at once. It
never throws away something you changed: with a changed field the panel stays still, and the field takes the focus.
It leaves the bar alone once it shows something other than a preview to confirm: while a Confirm you pressed waits for
its answer, or the bar shows an answer (a secret shown once, a refusal), the panel waits until you close it. A
button is not a field: the one you pressed to open a preview, which has the focus again once the bar closes, keeps
nothing still. When a panel is redrawn under your keyboard focus, the focus stays on the same button in the new
panel, so Tab carries on from where you were. The runs page's filters are kept still the same way, with the same note,
for a viewer and on a read-only console too: while a field has the focus, and once you have typed a search or picked
from a list, until you press Apply or set it back as it was, even after you leave the field, the counts wait rather
than wipe what you chose, and filters you opened on a phone stay open when they update.

Each state is a word as well as a colour, and only Live pulses; Signed out shows the sign-out mark in place of the
dot. On a phone the pill never changes size: it is one small mark whose shape says the state, a dot for Live, a retry
arrow for Reconnecting, a stop square for Not live and the sign-out arrow for Signed out, and a screen reader still
hears the word, so neither the first load (drawn Not live, then Live) nor a reconnect moves the page. The console reads
Valkey once a second for every open page together,
and only while a page is open, so ten open tabs cost the deployment what one does; the Timeline page's choices
(`rows`, `zoom`, `project`) only regroup that one read, so every Timeline tab shares it, while the runs page, whose
filters make each view its own read, refreshes about every 5 seconds, a run's page, the Tasks page and the setup page about every 2
seconds, a resident's page, which also reads its living page, its questions and its files, about every 2 seconds, and
Needs you, which checks up to 20 answers on each read, and Sandboxes about every 5 seconds. Only the parts of the page that changed are sent,
the line under Home's title included.

A live page holds one connection open. Each token may hold `PI_CONSOLE_MAX_STREAMS` of them (default 4) across all
its sign-ins, and the console 32 in all, of which 8 are kept for operators. The console reads the open pages together
each second, so 32 open run pages mean about 37 connections to Valkey at once where there were 7; on a Valkey whose
`maxclients` is lower (16, say) the refused connects are tried again and no page is drawn stale or unread, only later. A page opened past either limit still loads, but stays still until you reload it after closing
another tab; its pill then says Not live, and its note says how many live tabs one token may hold and how many of the
32 are kept for operators, with Reload. A
run page with its transcript open counts as one, so two run tabs leave two slots spare at the default limit. The terminal chat's separate `/api/transcript` connection also counts as one. A page closes its connection as you leave it, so a page the
browser keeps for the back button holds none, and comes back reloaded.

**An open page does not keep you signed in.** Only a page load or a request counts as activity. A page left open
(in a browser that is not remembered) signs out after `PI_CONSOLE_IDLE_MINUTES`, and its updates stop and send you to the sign-in page when:

- you sign out, in this tab or another (its updates stop at once; another tab first asks the console whether this
  browser signed in again, above);
- your token is revoked or rotated, or its role changes;
- someone runs `pi-dispatch-console sessions end-all`;
- the session passes the idle limit or `PI_CONSOLE_MAX_HOURS`;
- this browser stops being remembered (`device revoke`, or someone else signed in on it).

A remembered browser's page whose record the console cannot read is held, not signed out: it says its data could not
be checked and carries on once the record reads again. All but sign-out take effect within a second, with no request needed. A browser that falls far behind (2 MiB of
updates it has not read) is cut off and reconnects to a fresh copy of the page.

## Error pages

When the console refuses or fails a page your browser opens, it answers with a page of its own instead of a line of
JSON: the same shell, the same theme, a status, a sentence, and a way back. A script, the live streams, every write
and the terminal chat still get the JSON they always got, and so does anything under `/api/` or `/static/`: the page
is only for a browser's own navigation (a GET whose `Accept` asks for HTML). Every error page carries the same
security headers as every other response, and says only fixed sentences: it never repeats the address you asked for
or a value you sent.

| Status | When | What it offers |
|---|---|---|
| 404 | no page at that address | Go to Runs, Go to Home |
| 404 | a run page (`/run?id=`) for an id that this host's run history, the fleet's run mirror, every queue (a stopped host's included, looked for again after you asked), the live transcript and the progress were each read for and found none of (when the console could not read one of those, or it did not answer in time, the run page itself answers 503 and says what it could not read); and a run's short link (`/run/acme/web/12`) that no run in the history or the queue answers, in its own words, or with status 503 when one of them could not be read ([A run's short link](#a-runs-short-link)) | the runs search filled with that id, or with the short link's issue (`acme/web#12`) (only one the search takes, and nowhere else on the page), Go to Runs, Go to Home, with Runs marked as the section you are in |
| 404 | Project not found: `/projects/<id>/settings` names no project in the projects file, or there is no projects file; a file that could not be read or does not load stays unavailable | Configuration and Runs, with Projects current in the sidebar; existing records keep their project id |
| 404 | Resident not found: `/automation/residents/<name>` names no resident in the triggers file's `residents` block; a file that could not be read or does not load is no "not found" | Go to Always on, Go to Fleet, with Automations current in the sidebar |
| 404 | Council not found: `/projects/<id>/council?run=` names no council of that project, or one whose record is past its 35 days; a record that could not be read is no "not found" | Its latest councils, Go to Home, with Projects current in the sidebar |
| 404 | Task not found: `/tasks/of-picture?id=`, the link an issue holds, names a [picture](work.md#pictures-with-a-task) that is not kept any more, or one that no task has yet; one that could not be read is no "not found" | Go to Tasks, Go to Home |
| 405 | an address that takes requests from the console's own buttons, not a page | Go to Home |
| 400 | a page refused its address (a filter or a cursor it cannot use); the sentence names the parameter and its rule | that page without its query (Runs, for a run page), and Go to Home |
| 403 | the audit log, for a viewer | Go to Home |
| 421 | the console does not answer to the name in the address | the `ssh -L` command for the address and port you came in on |
| 503 | the console cannot use its tokens file right now ([Sessions](#sessions)) | `pi-dispatch doctor` to run on the host, then reload |
| 500 | the console failed on the request | reload; its log has the reason |

The 404, 405, 400 and 403 keep the navigation when you are signed in; a 404 or a 405 does not count as activity, so it
neither keeps a session alive nor ends one. The 421, 503 and 500 have no navigation: a 421's links would go to the
same name it refused, and the other two cannot vouch for the session behind the request.

The 421 shows no session data at all. It names the hostname your browser asked for (cut to 64 characters), says the
console "answers only to the names it was started with (pi-dispatch.localhost, localhost, 127.0.0.1 and [::1] unless more were added)",
never which names were added, and gives the tunnel to open instead, for the address and port your request reached
(`127.0.0.1` below; `[::1]` for a console listening there, or the address it listens on):

```text
ssh -L 4790:127.0.0.1:4790 '<this host>'
```

Copy needs a page the browser treats as secure: https, or a loopback name such as localhost or `pi-dispatch.localhost`
(Chrome and Firefox; Safari unchecked); other names over plain http may not offer it, and there you select the command
instead.

On a unix socket, which has no port, it gives `ssh -L '4790:<console socket>' '<this host>'`: put in your socket's
path, which the page does not show.

## The state API

`GET /api/state` returns the deployment's live snapshot as JSON, so a script never has to read a page. It needs a
session like every page; both roles may read it, and a viewer's copy leaves out the failed jobs' reasons. The fields
are described in `INT-CONSOLE-STATE-API` ([`specs/interfaces.md`](../specs/interfaces.md)): within its `version`,
fields are only ever added. Each running job in `active` carries a `progress` object of numbers and the running
tool's name (never a phase name or note), or null when it has none, and `steer` (whether its trigger arms steering)
with `inbox`, that job's messages as `{id, mode, source, state, at, bytes}` and never their text (null when the job is
not steer-armed or its inbox could not be read). A row in `parked` names its run and its item, or, for a question a
resident asked on its page, `resident` with neither; a run that parked with a request carries `request`, its priority and
how many blocks, choices, details, links and images it has, never a word, a name or an address of them; and where its project's [council](council.md) was asked
about it, `council`, `{state, outcomes}`: where the council stands and what it came to, in fixed words. `parked` and its count hold every request
that waits, one a council has now too. A part the console could not read is marked with a boolean (`fleetDegraded`,
`parkedUnknown`, `councilsUnknown`, `activeUnknown`, `schedulersReadInPart`, `unreachable`), never with the error. `needsYou` is the one count of what needs a person in its three kinds, `{count, atLeast, decide, do, change}`, or null where it could not be read, and `goalDecisions` how many decisions each project's goal waits for, `{unknown, projects: [{project, open, since}]}`, without a word of them. When Valkey cannot be read at all the answer is `503` with
a short `error` sentence. Beside `fleetDegraded`, `registryReadInPart` says the host registry answered and some hosts' rows were not read, and
`unreadHosts` names those hosts, each with the code of Valkey's error reply for its row (`WRONGTYPE` for a key that is not a hash) or null
for a row that got no answer; `fleetError` is that code for the registry itself. Whether waiting reads a row with a code depends on the code:
a key of another type or a missing permission lasts, a busy or loading Valkey passes ([what an error reply's code means](service.md#what-an-error-replys-code-means)).
An agent session's copy carries the same codes. `queueErrors` names each queue whose paused state or counts Valkey answered with an error, with that reply's code, such as
`{"pi-jobs@hostb":"WRONGTYPE"}` for a queue whose `bull:<queue>:meta` key is not a hash, and is `{}` when there is none. Such a queue is in
neither `queues` nor `counts`, and whether it is paused is not known: `paused.state` is false while `queueErrors` is not empty, and
`paused.partial` is true only when a queue that was read is paused. The key and its shape are those of `pi-dispatch status`
([service](service.md)). One such queue used to fail the whole read with a `503`; now only a read that gets no answer does.

`work` (issue #1309) counts the items in each lane of work in flight, the same for every role:
`{"read": "whole", "lanes": {"line": {"count": 1}, "work": {"count": 2}, "you": {"count": 0}, "review": {"count": 3},
"merge": {"count": 1}, "done": {"count": 4}}}`. `read` is `partial` when a part was not read (the jobs waiting on the
queues, the running jobs, the parked questions, or an item's facts that did not parse), so a count may be short, and
`unreadable` with `lanes` null when the lanes could not be read at all. Which lane an item is in is said in [work items](work.md#lanes); the references are on a page and in
`dispatch_work`.

`refusedHosts` (issue #1416) counts what the egress proxies refused in the last seven days: `{read, recorded, requests, hosts, suggested}`,
the same for every role, never a host. `read` is `unreadable`, and the numbers null, when they could not be read. `recorded` says
whether the proxies that run now write down what they refuse, without which a 0 says nothing: `all`; `some`; `none` (a proxy from
before the lists, or jobs on OpenShell alone); `off`, no machine has an egress policy; `unknown`, no machine said.

Sign in once with a token and keep the session in a cookie file. Never put the token on a command line, where the
process list and your shell history can see it: read it into a variable and send it on standard input instead. The
console checks that a sign-in comes from its own origin, so the request names it.

```bash
umask 077   # the cookie file holds a live session
read -rs PDC_TOKEN   # paste the token; nothing is shown
printf '{"token":"%s"}' "$PDC_TOKEN" | curl -sS -c ~/.pdc-cookies \
  -H 'Content-Type: application/json' -H 'Origin: http://127.0.0.1:4790' \
  --data-binary @- http://127.0.0.1:4790/login
unset PDC_TOKEN

curl -sS -b ~/.pdc-cookies http://127.0.0.1:4790/api/state
```

`printf` is built into the shell, so the token never becomes a process argument. On a unix socket, add
`--unix-socket /path/to/console.sock` to both commands and keep the `http://127.0.0.1:4790` part as written (the
console checks the hostname in it, not the address). The session ends like any other: after
`PI_CONSOLE_IDLE_MINUTES` without a request, or when you sign out:

```bash
curl -sS -b ~/.pdc-cookies -X POST -H 'Content-Type: application/json' \
  -H 'Origin: http://127.0.0.1:4790' --data '{}' http://127.0.0.1:4790/logout
rm ~/.pdc-cookies
```

Each parked run in `parked` carries its `jobId` as well, so a script can open it or answer it without a second lookup.
`refusals24h` is the refused count beside `failures24h` (the two Home's Needs you counts in its last line):
`{count, top: [{reason, count}]}`, the runs refused in the last 24 hours (a run an operator cancelled is not counted)
and the five most frequent reasons, which no console page lists any more, or null when the run history could not be
read; `failures24hFloor` marks both counts as a floor. Both count by the console's words, so a durable run that was lost
and could not be continued (recorded `policy`, called failed) is in `failures24h` and not in `refusals24h`. Whether a
worker is online is `hosts[].lastBeatAgeMs` with `workers`: the System page's Machines counts a host whose last beat is
at most 60,000 ms old, and says no worker is online only when none is and `workers` (BullMQ's connected workers on the
shared queue, which holds no clock; null, read as 0, when unknown) is not above zero either. With `fleetDegraded` true
it judges neither way. `lastBeatAgeMs` is the age the card judges by: when Valkey last refreshed the host's row where
the console read it, so a host whose clock runs behind reads as beating to a script as it does to the card. A
scheduler's `name` in `schedulers` is its cron trigger's id, or null for a schedule whose id the console does not take
(never its job name).
Each failed job in `failed.rows` carries `supersededBy`: the id of a later run of the same work that completed after
it failed, or null (both roles; a job with one is not counted as to fix). The same work is a schedule's next run, a run for
the same issue or pull request with the same flow, or, in a folder, a run of the same automation an event started there
(issue #1877). A task a person ran in a folder is its own work, and no later run stands in for it.
Whether a park is being answered is not in `/api/state`; `/api/run` says it per run (`pendingRunOnTarget`).
The question of a [To do](questions.md#a-to-do) (`options: "todo"`) carries `todo`: how many `steps` it has and how many
are `ticked`, the day it is `neededBy`, and its `hold` (`{kind, until}`), for every role. The task of one that is held
counts in `work` as In line until that day.

`GET /api/run?id=<job id>` (or `?url=<issue or pull request link>`, which finds the run whose [To
do](questions.md#a-to-do) is open on that target, and else the newest run on it) returns
one run and the chat it can have now: its state, `mode` (`live`, `reply`, `fork`, or null with a fixed `says`
sentence), the running job it goes on as, whether it takes messages, whether a live transcript exists, its progress
numbers, its forge link, whether a newer run on its target exists, and for a parked run the job queued or running on
its target that takes its answer (`pendingRunOnTarget`). `steer.armed` is null when the run's inbox could not be read
(unknown, not "off"). A link finds the same run whatever the case of the repository path or leading zeros in the
number, among the newest 2000 runs it searches. Both roles may read it: it carries ids, fixed
words, times and numbers, and in `run.loaded` the names and versions of what the deployment staged and configured,
never a record's free text, a job's data, transcript text or a session key. `run.outcomeNote` is the word a row says for
a completed run that lacked its flow or an extension ([What a run loaded](#what-a-run-loaded)). An agent's copy has no `loaded`, and carries that word as `run.note`. An
operator's copy alone adds `toolLog`: the run's last failed tool calls and the skills it used (`{ failed, calls: [{
tool, line, error, at }], skills: [{ name, tier, count }], skillsReported, continues }`), the lists empty when none is
kept, `continues` true for a run that went on as a recovery (its recovery's page has them), or null when it could not
be read; a viewer's and an agent's copy have no such key. It also adds `todo`, the words of an open [To
do](questions.md#a-to-do) the run asked, which is answered for as long as the To do is open, also once the run has left
the history. A `question` whose answer came back because its run did not start carries `returned`, when and the reason's
word, for every role. Once a person reported a To do, the `question` of the run that asked carries `answer` (`{outcome, at}`),
`outcome` `done` or `cannot`, for every role too. `outcome`, beside `run`, is [what became of the run's work](outcomes.md)
on its forge, for every role: null for a run nobody followed, `{ unread: true }` when it could not be read. `run.logins` is the
[subscription logins](subscription-auth.md#which-work-uses-which-login) it ran on, `[{ provider, id, why }]`, by their ids for every role, and is left out of a run on none. This is what
`pi-dispatch chat` asks. The fields are `INT-CONSOLE-STATE-API`'s. A run id is a `404` only when everywhere a run is
kept was read and holds none of it, the run page's run-not-found rule; when one of those could not be read, the answer
is a `503` whose sentence names what the console could not read ("whether a run with that id exists could not be
told: this console could not read every queue; try again"), so a script should ask again rather than read it as no
such run. A run the console does find, but whose queue it could not read, is a `503` too: "the queue could not be
read, so this run's chat cannot be judged; try again". For a run whose record a newer pi-dispatch wrote, `run` holds
only its ids, kind, outcome, times, host, project and attempt (every other field null), plus `newer: true` and a
`note` with the run page's sentence. The `dispatch_runs` tool answers such a record the same way, with a note of its
own that names the fields it gives and says the others are left out. Every role, the agent included, gets both times,
`startedAt` and `finishedAt`, for every run.

`GET /api/lifecycle-feed?after=<cursor>&limit=<n>` returns this host's [job lifecycle feed](lifecycle-feed.md) after a
cursor, as `{lines, next}`: at most `limit` lines (1 to 500, 500 when left out), each an id-only line of what happened to
a job (admitted, deduplicated, dropped, deferred, started, parked, ended), and the cursor to ask with next. Leave `after`
out to start at the oldest day file this host keeps. A malformed cursor, a `limit` outside 1 to 500, or any other
parameter is a `400`, never read as the start; a well-formed cursor past the end of the feed answers no lines; a feed
folder the console cannot read is a `503`. Both roles and an agent token may read it: every line is ids, times, counts
and closed codes, and an agent's copy names a local job's folder by its last part and always leaves out a drop's
`forge`. It reads the files of the host the console runs on (`PI_LOGS_DIR`), never another host's. The console writes
into the same files only for a job its cancels remove before the job ran (writer `console`), whichever host the job was
queued for.

`GET /api/plans` says how full each plan is, as [the pages say it](subscription-auth.md#how-full-each-plan-is): `{version, plans, partial}`, each plan
`{name, provider, read, lines}`, `read` when its number was read (null for never) and `lines` its limits in words. `partial` is true where a machine's
status did not arrive whole, so a plan may be missing. Operators and viewers read it, a viewer with a login's id in place of its name. An agent token
gets a `403`, and logins that could not be read are a `503`. It is what `/plans` in `pi-dispatch chat` asks, and asking has each machine read its plans
again, at most once in five minutes.

### Spend, Zero touch and Outcomes as JSON

`GET /api/spend?range=<range>&project=<id>`, `GET /api/zero-touch?range=<days>&project=<id>` and
`GET /api/outcomes?range=<days>&project=<id>` give the numbers of [Spend](insights.md), of the Zero touch page and of
[Outcomes](outcomes.md), for a dashboard of your own (issue #1312). They take the pages' own ranges (Spend `24h`, `7d`, `30d`,
`90d` or `mtd`, the other two `7`, `30` or `90` days), a project's id (the other two also `~`, for runs of no project) and nothing else: any other key, one given twice and a
range the page has not got are a `400`. They answer a sign-in alone: an operator's, a viewer's, or one with an agent token,
which gets exactly the viewer's body. A token in a header is a `401` here as everywhere on the console; a collector reads
[the metrics file](metrics.md).

Each body has a `version`, 1, that only gains fields. Money is whole millionths of a US dollar. A sum that may be too low
has `atLeast` true, `coverage` says whether every run was read, and a number nobody knows is null, never 0: `merged` of a day before `delivered.followedFromMs`, for one. Numbers that
could not be put together are a `503`; Zero touch and Outcomes say it in `state` (`ready`, or `unavailable`, `not-started`,
Zero touch's `waiting` or Outcomes' `off` with no totals), as their pages do. An automation is its row and its kind, never the name you gave it; a folder is its last
part. Zero touch's question groups are in an operator's body alone, by id and without their names.

Spend says apart what a plan carried and what [the credit it includes](subscription-auth.md#the-credit-that-comes-with-a-plan) paid: `byLogin` (runs, and
what they would have cost at list price) and `byCredit` (runs, and `creditMicros`), a row for each login by its id and its `machine`, null
where the runs were not read. Neither is in `paid`. `credits` is how each credit stands now: `rows` with `amountMicros`, `spentMicros`,
`setAsideMicros`, `leftMicros` (null while the count is not known), `renewsAtMs` and `closed`, and `unsaid`, the logins whose machine did not
say; it is null where no machine's word was read.

Where [another agent than pi](agents.md#run-jobs-with-antigravity) ran something, `agentRuns` says how many of a sum's `planRuns` have no list price for that, and
`agentUse` what was used of that agent's own limits: a row for each agent on each `machine`, with its `runs`, how many of them do not say (`unsaid`), and in `used` the `percent` of each
`window`, at least. Two machines can be signed in to one account, so don't add the rows up. Both fields are left out where no such run is.

Outcomes has `totals` and the same numbers `byProject`, `byAutomation`, `bySkill`, `byModel` and `byForge`, in one body for every
role. A count is `n`, null where a zero is not known, with `atLeast` true where a run may be missing; `of` is how many a share,
a time or a mean cost is over, and `notKnown` how many merged ones it leaves out. `costPerMerged.inPart` says that a mean may miss a
run's cost, `recorded` false marks the runs whose own record is gone, and a pull request counts in each row a run on it belongs to.
`coverage` says from when the runs are followed (`fromMs`, with `cut` true where that is later than the range begins), how many were
not followed and since when, and the runs on a forge that is not followed (`elsewhere`). `followedHere` is false where the console's
own machine follows none. No repository, run or pull request is named: the page keeps those from an agent token, which reads this body too.

Without a session, `/api/state` answers 401 with a JSON error, never a redirect to the sign-in page:
`{"error": "sign in first", "ended": "idle"}`, where `ended` says why the session behind your cookie ended (one of the
reasons in [Sessions](#sessions), or null), so a script can tell an expired session from a revoked token. The 401
does not clear your cookie, so asking again still says why. While the console cannot use its tokens file it answers
503 instead and leaves your cookie as it is too: wait and ask again rather than signing in. Give a script its own token, named after the script, with the `viewer` role, so the audit log names
it and a revoke ends only its access.

## Parked runs in pi

The `/dispatch` panel in pi shows the same parked runs: press `k` in the list to open the PARKED
view, with each run's target, forge, age and resume count (`?` when this host cannot see the session store). Enter
opens the run's detail; when the run's record cannot be read it says so, and it says there is no record only when this
host and the run mirror were both read and hold none. The panel and the console read the deployment
through the same code, so the two never disagree about what is waiting.

## Reference

| Setting | Default | What it does |
|---|---|---|
| `PI_CONSOLE_LISTEN` | `127.0.0.1:4790` | Where `serve` listens: `127.0.0.1:<port>`, `[::1]:<port>` or `unix:/abs/path`. |
| `PI_CONSOLE_TOKENS_FILE` | `console-tokens.json` | The tokens file, relative to the deployment folder. |
| `PI_CONSOLE_ALLOWED_HOSTS` | none | Extra hostnames the console answers to, comma separated. |
| `PI_CONSOLE_READ_ONLY` | off | `1` refuses every write. |
| `PI_CONSOLE_BIND_PUBLIC` | off | `1` allows a non-loopback IP literal in `PI_CONSOLE_LISTEN`. |
| `PI_CONSOLE_LAN` | off | `1` adds a listener on this host's network address, announced as `pi-dispatch.local`, in plain HTTP and never remembered ([From a phone on the same network](#from-a-phone-on-the-same-network)). |
| `PI_CONSOLE_LAN_PORT` | 80 on macOS when free, else the console's port | The port of that listener, 1 to 65535. |
| `PI_ARTIFACTS_RENDER_HTML` | off | `1` draws a kept HTML page as a page, in the frame of [A kept file inside the console](#a-kept-file-inside-the-console), rather than as its text. |
| `PI_ARTIFACTS_SCRIPTS` | off | `1` runs such a page's own inline scripts there, sealed; it needs `PI_ARTIFACTS_RENDER_HTML=1`, and `serve` refuses it alone. |
| `PI_CUSTOM_VIEWS` | on | `0` draws no [custom view](project-views.md#a-page-of-your-own) here. One is drawn only where the two settings above are on and the project did not turn custom views off. |
| `PI_CONSOLE_IDLE_MINUTES` | 60 | Idle limit of a session, 5 to 1440. |
| `PI_CONSOLE_MAX_HOURS` | 12 | Absolute limit of a session, 1 to 168. |
| `PI_CONSOLE_MAX_STREAMS` | 4 | Live pages one token may hold open across its sign-ins, 1 to 32. The whole console holds at most 32, 8 of them kept for operators. |
| `PI_CONSOLE_AUDIT_RETENTION_DAYS` | `PI_LOG_RETENTION_DAYS`'s value | Days the audit log's month files are kept; `0` keeps them forever, and the newest is never removed. Read by the worker, which prunes them, not by the console; a value that is not a whole number of days (0 or more) stops the worker from starting. |

`PI_SANDBOX_GATEWAYS_FILE` selects the protected hand-owned gateway enrollment file (default
`<deployment>/sandbox-gateways.json`); an absent file disables browser attachment. This file is not
`PI_SANDBOX_HOSTS_FILE`, the terminal targets the native opener imports. The gateways file's canonical console origin
is also the exact Origin required for login and writes, with matching Host and the existing same-origin fetch-site
policy. No forwarded header establishes that authority.
Without enrollment, the existing `http://<Host>` rule remains. See the [gateway reference](sandbox-gateway.md).

The console also reads, from the same deployment, `VALKEY_URL` (the queues, hosts and run mirror), `PI_LOGS_DIR`
(this host's run records, the audit log and the lifecycle feed), `PI_PAUSE_WINDOWS_FILE`, the files the configuration page shows and
edits (the triggers, settings, scoped limits, projects and envelope), `PI_SESSIONS_DIR` when it is on this host (the
parked runs' resume counts) and `GITLAB_URL`, `FORGEJO_URL` and `AZURE_ORG_URL` (the forge links). The live
transcripts and the run progress come from Valkey; whether a worker publishes them is that worker's
`PI_LIVE_TRANSCRIPTS` and `PI_RUN_PROGRESS`.

`pi-dispatch chat`, the terminal client, reads two more variables, from your own shell only and never from the
deployment's `.env`: `PI_CONSOLE_TOKEN` (your token, else it asks) and `PI_CONSOLE_URL` (which console to dial, else
`PI_CONSOLE_LISTEN`). See [`chat.md`](chat.md#reference).

The design and its rejected alternatives are `DES-OPERATOR-CONSOLE` in [`specs/design.md`](../specs/design.md); the
testable rules are `REQ-CONSOLE-SECURITY`, `REQ-OPERATOR-CONSOLE-SCREENS`, `REQ-OPERATOR-CONSOLE-ACTIONS`,
`REQ-LIVE-TRANSCRIPT` and `REQ-RUN-PROGRESS` in [`specs/requirements.md`](../specs/requirements.md); the threat model and
what it does not defend are in [`SECURITY.md`](../SECURITY.md#the-operator-console).

### Approval requests

A run with declared gates can end as `awaiting-approval`. It leaves no container waiting. Needs you lists it with Approve and
Decline; its task's page, its open task and its run's page show the named action, whether the worker enforces it, and
operator controls to approve, decline with an optional reason, or ask a question ([Answering a
request](#answering-a-request)). Every choice previews and confirms through the existing audited
parked-answer action. A question resumes the agent without granting approval. Since issue #1238 an approval whose
request offers named choices beside Approve and Decline shows each to an operator, with what it does (labels and effects
are the agent's words, escaped): a choice previews as `parked-answer` with the
key, posts `/choose <key>`, and resumes the run with that choice and no approval, reserving the trigger's own cap. A
choice the request no longer offers is refused (`approval-choice-invalid`). Viewers and read-only consoles have no
decision controls and see no choice. The terminal chat uses `/approve`, `/decline [reason]`, `/choose <key>`, or
ordinary question text through the same API.

`budget-raise` is worker-enforced and uses the cap declared by the trigger, within deployment and scoped limits. Other declared external actions are advisory. Push-to-default-branch and PR-open gates are refused until they can be enforced. Summary and reason text stay in the transcript and forge comment, never the run record.

Model-role runs show the reviewed role beside the physical provider/model in run detail and the run API. Agent refusal counts contain bounded hashes and fixed reasons; the requested name stays in tool output. The model-callable tools cannot edit the reviewed `modelRoles` block. See [model-roles.md](model-roles.md).

Connections and Models also display explicitly configured [subscription authentication](subscription-auth.md).
Connections names the selected profile, owning host, compatibility, credential state and expiry. Models shows
the connection/application bucket's quota observations, their age, missing values, exhausted windows and paid
extra-usage policy separately from deployment dollar caps. A missing observation is unknown. Known weekly
resets are not shortened to the physical model cooldown's six-hour maximum; unknown-reset exhaustion remains
until newer evidence or one person's normally budgeted trial, or, when a provider's refusal recorded it (a ChatGPT
usage limit or a Google AI Ultra monthly allowance), until its automatic retest, which the Pickup line shows with its
time, ends with the provider answering.

Operators can ask the owning host to sign in, sign out, read usage where supported or authorize a trial. The browser
also shows the terminal commands. The owning host does the work, and viewers receive no management controls. Credentials, raw account/profile
identity and extension diagnostic prose never enter browser or machine projections. Community adapter status
describes tested exact package compatibility, not vendor endorsement. No read starts a paid run.


## Automations

Automations is everything that starts work on its own. Each of its pages is drawn from its card (issues #1710 and #1711, part of
#1675), light and dark: one question a page, one line a thing, and the rest one press away. An automation and an always-on automation
each have a page of their own with its tabs. Page by page:

- **Automations** (`/automation`, WorkAutomationsCalm): what needs a look, what starts pi, what they draw from and the next 7 days
  ([The Automations list](#the-automations-list)). **The rest of it** leads to every page below.
- **Map** (`/automation/map`, WorkFlowsMapCalm): what starts what, and is anything missing ([The map](#the-map)).
- **Check an event** (`/automation/check`, WorkEventCheckCalm): if this happens, what does pi do, and a whole triggers file
  checked before it replaces the one in use ([Check an event](#check-an-event)).
- **An automation** (`/automation/triggers/<row>`, WorkAutomationCalm, WorkAutomationEditCalm, WorkMergingCalm and
  WorkAutomationHistoryCalm): its Overview, Tasks, Edit, Merging and History tabs ([An automation's page](#an-automations-page)).
- **New automation** (`/automation/triggers/new`, WorkAutomationNewCalm): a page for each kind, from a sentence through the
  Assistant or by hand, an operator's ([New automation](#new-automation)).
- **Watch** (`/automation/watch`, WorkWatchCalm): what came in, and what did pi do with it. A rule's board
  (`/automation/watch/board`) and one dispatcher (`/automation/dispatchers?id=`) have a page of their own, opened from it
  ([Watch](#watch), [a rule's board](#a-rules-board), [one dispatcher](#one-dispatcher)).
- **Always on** (`/automation/residents`, WorkResidentEditCalm): every always-on automation with what needs a look, and New
  always-on automation (`/automation/residents/new`); each one's own page (`/automation/residents/<name>`, WorkResidentCalm) has
  its Overview, Messages, Edit and History ([the screens](#the-screens), [residents](residents.md#in-the-console)).
- **Starters** (`/automation/starters`, and a starter's own page at `/automation/starters/<name>`): what is
  applied here with its state, the nine this release ships and a starter from a folder or a repository
  ([A starter's state](#a-starters-state), [starters](starters.md)).

A viewer reads every page but New automation, New always-on automation and an always-on automation's Edit tab, each with a
line that says what is the operator's and what is held back; a read-only console draws no button, and Check an event stays.
Every address these pages had before answers with a permanent redirect to the page now, in one step, its query kept: the
Triggers list (`/automation/triggers` and `/triggers`, a `kind` filter as the list's own), `/config/trigger?index=`,
`/config/trigger-add`, `/triggers/check`, `/watch` and `/watch/board`, `/dispatchers`, `/fleet/residents`,
`/fleet/resident?name=` (with a `message`, straight to that one's Messages, as its own page's `?message=` does), `/starters`,
`/starters/starter?name=` and Spend's Flows map (`/spend/flows` and `/insights/flows`, which keep the map's view, rule, paths
and project and leave Spend's range behind). The old layout's cards these pages replaced are gone from the design.

## Watch

Watch (`/automation/watch`, issue #1711) answers one question: what came in, and what did pi do with it?

- **Today** is four numbers: the sources that send and when the last one did, what was held back (the same thing again, or
  over a cap), the findings and how many rules let them in, and how many were looked into and what became of them.
- **What was found** has the newest findings of one rule, the opened one or else the first in the file, each with its severity,
  its events and what came of it: an issue, a job, or nothing. A finding opens its story on its rule's board. An operator reads a finding's name, its fingerprint's
  fields; those are an event's words, so a viewer reads its fingerprint.
- **The rules** says for each from which source it reads, what it starts and how much of its day is used. A rule opens under
  its line (`?rule=<id>`): what it starts, its cooldowns running, what it held back, its row in the file, and for an operator
  **Change** and **Delete**; What was found then has that rule's findings. **Sources** are folded at the foot: how each is signed or
  read, its last delivery and what it takes a day. Whether a source's secret is set is not known there, since doctor checks it
  on the machine that receives, and what a source refused is not counted yet; both are said.
- **pi suggests** shows one automation, with when it would run, the most turns it may take and why, and **Look at it** and **Not now**;
  any more stand behind how many.
- **Who decides** is a line for each learning automation: its mode, what it did today, and for an operator **Pause** or
  **Resume**; what they paid today stands under them beside the deployment's own day. **Add one that learns** opens
  [New automation](#new-automation).
- **The rest of it** opens in place, a line each with what is in it: the models that decide, the workflows, what they may start,
  the issue a finding keeps, the day as a lane for each with where they meet, and how it decides.

Before the first finding, with no watch at all, with a store that could not be read and with a triggers file that does not
load, the page says which, and none of them is an empty list. **Add a source** and **Add a rule** open New automation's
[Watch something](#new-automation) form (`?starts=watch`), a source's **Change** too, and a rule's **Change** its own Edit
tab; each is previewed, confirmed and audited there. **Delete** previews in red, keeps the rule's findings and renumbers the
rows after it. Only a person makes these changes, and a read-only console draws no button.

### A rule's board

A rule's board (`/automation/watch/board?rule=<id>`) holds **its board**, **the issue a finding keeps** and the **decision
models**; with `finding=<id>`, **one finding**: its story from the trace (who sent it, what the rule checked, what the decision
model chose and for how much, the job it started), how sure the decision was against the probability each option acts from, and
for an operator its evidence: samples with secrets taken out, what the decision model saw, what the job asked, the provider's id
for its answer and Download as JSON (`/api/watch-trace?finding=<id>`, which refuses viewers). The issue panel reads the
publisher's own keys: the issue's number, linked on its forge, its latest count and severity, its last event (held back or
admitted, which its quiet time counts from), when it closes and whether it is open now; a close the forge did not answer, or one
an event raced, says so. Nothing keeps an issue's history, so none is drawn.

Board proposals wait for an operator. **Preview adoption**, **Freeze the board** (Unfreeze in its place while frozen), **Back to
version N** and **Clear the board** use the preview, Confirm and audit-before-write pipeline (`board-adopt`, `board-freeze`,
`board-unfreeze`, `board-revert`, `board-clear`). Each preview says what it does to the board and draws the blocks it puts
there; its Undo goes back to the version it replaced where the store keeps it (the last 20), and a freeze's is an unfreeze.
Freeze, clear and revert are destructive. A frozen board refuses adoption; a board that moved since its preview refuses any
change. A viewer reads every count, each finding's checks, chosen option and probabilities, and how many blocks, proposals and
versions a board keeps; samples, queries, an event's fields, the board's own values, response ids and every button are an
operator's. Agent-authored strings are escaped, and no agent HTML is served.
See [Watch findings](watch.md) and [Watch decisions and boards](watch-decisions.md).

### One dispatcher

One learning automation (`/automation/dispatchers?id=<id>`) opens from its line under **Who decides** on [Watch](#watch);
the address with no dispatcher named leads there. What they are is in [Dispatchers](dispatchers.md). These pages are not live:
Reload reads them again.

Across all of them, on Watch: what each does now (at work, waits, waits for a person, reads its rules, paused), its decisions,
or its steps and what they paid, today, what they paid today against the deployment's own day cap where it sets one, a floor ("at least") where a
workflow dispatcher's last 50 workflows all changed today, and under **Its day** a lane each and **Where they meet**: which watch
rule each reads, and the events two or more of them took today (each names the watch store's id of its event, so the event's
own finding is linked; an event written down as paused or capped made no call and is not counted, and one a worker of an
earlier release wrote names no finding, which is said as not known). An event that only woke a workflow is not counted: a
workflow keeps what woke it until its next step.

**One in shadow** (`?id=`): **Its journal**, newest first, each event with its rule and matches, what was asked and the
answer, what it would have done in the file's words, the proof (*answered* with the provider's response id, or *uncertain*,
its hold kept) and the cost, and a link to each other dispatcher; **How it decides** (its model, a fresh container a decision
at most its cap, the fields it sees and never a sample, the one question it asks and each option's threshold); **Its day**
(decisions and dollars against its own limits, the events over its limit and those while it was paused, none of them
called); and its card: four numbers, the shadow banner, what it reads and what it may start.

**One in steps** (`?id=` of a workflow dispatcher, and `&wf=` for one workflow): its last 50 workflows, each with its phase,
steps, next wake, spend and when it last changed; the chosen one's steps, each the fresh job it was with its run linked (a
step a worker of an earlier release wrote names none), each wake between them, the wait now and the step to come, and for an
operator what waits for its next step; how it runs; its totals against its limits (steps, age, spend, wakes this hour,
checkpoint); its checkpoint, by the step that wrote it and its size, never its words; and what a workflow can be, its eight
states. **What it may start** lists what a person let it start: whether each starts or is in shadow, how many of its last ones were
right, and what it works on, with **Let it start** (a paid preview) once it was right often enough, **Put back in shadow**, and **Stop
every start** for all of them. **What it started** has the newest 50, what became of each, and why one did not start; a person marks
each one in shadow **Right** or **Wrong**, at once. **pi suggests** has the schedules it proposed, as Home shows them. Viewers see the
list, the counts and what became of each, with no name and none of pi's words ([what its steps may
start](dispatchers.md#what-its-steps-may-start)). A paused workflow says that the events it waits for start
nothing until a person resumes or cancels it. A workflow that stopped for a person is a **Needs you** item (*Workflow
stopped*, a decision): the one record Home, the Tasks board's Needs you lane, Needs you and its own page draw where Waiting
would stand, with why in the reason catalog's words (one a later worker wrote is said as a reason this console does not
know), what it spent, that the events it waits for start nothing, and Resume and Cancel. Where its Resume would be refused or
stop it again at once (its dispatcher's step changed, or its steps, dollars, age or wakes this hour spent), it says what to
raise or do and offers Cancel alone, by the rule the Resume's preview refuses by. Its dispatcher's row on Automations counts it. The snapshot reads them from each workflow dispatcher's open
workflows (`workflowsStopped`); a read that failed is a read Needs you says it could not make, never All clear.

A viewer reads every count, each event's rule, the option it answered (by its id), proof and cost, and a workflow's steps,
waits and totals; a dispatcher's purpose, the triggers file's words for each option, an event's fields, a response id, who
paused a dispatcher, what waits for a step and every button are an operator's (#1359's "Automations as a viewer", which the
older DispatchersScreen card, showing the purpose, gave way to). An agent token's
page, and the Assistant's read, hold ids, numbers, amounts and closed words alone: never a dispatcher's purpose or its
file's words for an option.

`dispatcher-pause`, `dispatcher-resume`, `workflow-pause`, `workflow-resume` and `workflow-cancel` are a person's, through the
usual preview, Confirm and audit-before-write pipeline; the Assistant can only say so. A dispatcher's Pause spends nothing,
so its press applies it at once with its Undo, and it never writes over a pause stored since its preview. Its Resume, and a
workflow's, spend again, so each is a paid preview: a dispatcher's says what it may decide and spend a day and clears only
the pause it read, and a workflow's says what its next step may cost and where its totals go on from. A workflow's Pause
previews too. Each workflow act carries the record's `gen` its preview read, and the worker refuses a record written since
(a step that ran, a wake, another person): nothing is changed and the confirm says so. A workflow's Resume is refused where
its next step would stop it for a person again at once (its steps, dollars, age or wakes this hour spent), and says so where
its dispatcher is paused: the step then waits until a person resumes the dispatcher. A paid Confirm names what it may spend.
A pause whose stored record does not parse still pauses the dispatcher, as the worker judges it; the page says so, and its
Resume clears it. Cancel is red, its way out says Keep it, and it has no Undo: its checkpoint is deleted. A workflow is named
`wf-` and the first six characters of its id. None of them writes the `dispatchers` block, which is edited by hand.

## Settings

Settings answers one question: is it connected, is it kept safe, and does it tell you. Each line says one thing and opens the page that has the rest.
An address or an anchor of the pages before opens the part that took its place.

- **Connected** has a line for each place your code is, your folders, subscriptions, model keys and webhooks, each with whether it works. Where the
  machines could not be read, or not all of them, it says so.
- **Kept safe** has the last backup that ended well, who may sign in (for a viewer their own browsers that stay signed in), secrets, and for an operator the audit log with whether its chain holds. What is
  wrong is red and stands first on the page.
- **When it tells you** has [five switches for the whole deployment](notifications.md#the-switches), and names each machine that has no script or does not listen.
- **How it works for you** has the switches people reach for, of the machine this console runs on. **All of them** opens the rest, with *Times* (relative or
  exact), this browser's own choice.
- **Tools pi can use** has the tools you added and a button for a few you did not.
- **The rest of it** leads to Defaults for every job, What jobs hold, Updates, Reach per machine, Webhook deliveries and Limits.

**Search settings** stands in the top line, and on a phone above the page. It finds a setting by its name or its key, wherever it is set: for every job, in the
`.env` of the machine this console runs on, on a project or on an automation. You find what you may open: a viewer sees no path, and an agent token only the automations' own settings.
Of a project it finds the switches, login, members, council, hosts, kinds of task, budget, limits, secret bundle, goal and roadmap, each with a link to its place.

Every setting is a control. A change opens beside the list it belongs to, says what is there now, which machine it is for and what it
applies to, then shows a preview with the difference and waits for your Confirm. It writes an audit row, and its answer has Undo where one
is possible. A viewer reads the values, never a path, and gets no form. A read-only console draws no Change.

- **[Defaults for every job](#defaults-for-every-job)** has what a job gets, and when nothing starts.

Triggers have their own section, [Automations](#the-automations-list), and projects theirs.

### Defaults for every job

`/settings/defaults` says what a job gets that has nothing of its own (issue #1722). An automation can have its own.

- **One machine at a time**, since each has its own: the buttons on top. Another machine's worker reads its file when you ask, and the page keeps
  the answer for a while and says when it was read. A change is refused if what it was made from is no longer there.
- **Find a setting** takes what it does, or its name in the file, such as `maxTurns` or `PI_JOB_MEMORY`. A secret says only that it is set.
- **A job** and **All jobs together** have the settings most deployments change, a line each. Bold is set here, grey comes from pi-dispatch. A
  value that could not be read is not known, never the default.
- **When nothing starts** has the pause windows. They hold every paid start: jobs, councils, reviews before a merge, the grouping of questions and
  model checks ([Pause windows](pause-windows.md)).
- **Limits of their own** has the scoped limits, which cap jobs or dollars of one repository, folder, project or model.
- **The rest of it** opens **Every setting**, each with its value and where it comes from: `settings` (the settings file), `.env` or the
  built-in default. Under it stands the `.env` file: the other keys it can hold, in groups, with a sentence for each. A key that is never changed from
  a browser, or only on its own machine, says so. **Where settings live** names which file each kind is in and what has no value, and
  **Changes today** opens the audit log.

**Change** opens the form right under the buttons. **On every machine** makes one change on each machine that runs, each from its own preview.

### What jobs hold

`/settings/credentials` says what a job has in hand while it runs, and when that stops (issue #1311). Every reader sees it; it names no secret,
only how many there are. It changes nothing: each part is changed where it belongs.

- **Needs a look** stands first, and only where something does: a relay that does not answer, and each automation whose job holds the model key itself, with why.
- **What a job holds** if it started now, a line for each automation: for its model, for its code and how many secrets, the ones that hold a key first.
  *Every automation* has them all, and where machines differ it says so by name. The automation's own page says the same, with what its last run held.
  A run's page names each secret, to an operator.
- **Where the model keys are**: on the machines, or in the jobs where no machine uses the relay. It names the jobs that hold their key beside a relay that
  answers. A tile for each machine's [model relay](model-relay.md) says whether it answers and how many jobs use it now. *Each relay* has its release, whether
  it only counts or keeps each job to its cap too, what a job on a subscription holds, and which providers keep their key in the job.
- **Tokens of the last 24 hours**: which ended with the job, which end within the hour, and which go on because they are a machine's own. *Each token*
  has whose it was and what became of it.
- **The rest of it** leads to the calls that went through the relay, with the runs in which some came from a program other than pi, to what a
  subscription gives a job, and to Secrets.

A machine whose worker is of an earlier release does not publish this, and the page says that for it.

## What an automation's page reads

All row labels count from 1. Edit and Delete on a row carry its machine index, so you never type a row number.

Open a trigger to see [its own page](#an-automations-page): its Overview, and the tabs that hold every setting with its value, who may
start it, its last 24 hours and its runs, jobs in line, [what its jobs get](#what-a-triggers-jobs-get), sandbox capabilities and
the effect of a change on queued jobs. History's In line names each job in line a host would refuse now, in the words of
the edit preview: as `trigger-skew (run.mcp)` for a field it lacks, as `wait-skew (its wait conditions)` for its wait
conditions, as `model-selection-policy-changed (its model pool)` where the file no longer holds or
allows the random pool it was queued with, as `question-policy-changed (the trigger that asked its question)` for the run
an answer queued, whose question this trigger no longer asks as it did, or by the reason of another check the worker makes
of the file before it starts a job: `approval-policy-changed (its approval policy)`, `once-already-spent (a one-shot already
spent)`, `merge-policy-changed (its merge permission)` or `private-endpoint-withdrawn (its private endpoints)`. A trigger
that asks in fresh mode also says that a change of its event, forge, flow or ask mode, or taking off the label or phrase that
started the run that asked, withdraws its questions, and a gated one that a change of its gates, their deadline or raise, or its job cap cancels its parked approvals. A viewer sees these
facts but no write controls or private task/instruction text.
Instructions are escaped for operators.
Runs are matched by what the row says, so where the triggers file could not be read, or has no such row, the page says nothing of
its runs or its jobs in line. Where the file gives the row but does not load, it says it could not match runs to this row.
When the page could not read the deployment, it is drawn from the triggers file and offers no change: no Edit, Delete or Fire
now, and no form on [what its jobs get](#what-a-triggers-jobs-get). The page cannot show what a change would meet (the hosts that
read the file, what runs, what waits), so it offers none. It says why in the words of the cause: "Valkey could not be read, so this
page offers no change. What a change to the triggers file would meet is not known: the hosts that read it, what runs and what
waits. Reload to try again."; "Valkey answered this page's read with an error, so ..." where it did; and "This page could not
read the deployment in time, so it offers no change. ..." where Valkey answered too late for the page. The rule is the page's
alone: the console's routes answer as before. An operator still reads the instructions and the task, which the
page takes from the file, and the image, extensions and MCP rows say the hosts could not be read rather than that no host says.
New automation, Automations (which then has no New automation button), [a project's page](#one-project) and Models follow the same
rule, as Settings and Secrets do by showing their files read-only; so do the standing answer form on the answer rules' page and the
envelope and priorities forms of the budget split. Pause and Resume on Fleet and the System page are the one exception: the kill
switch is never withheld for this, and the event check under Automations, which only reads, stays too. When only the run history could
not be read every form is offered, since the page still shows the hosts, what runs and what waits; a trigger's counts are then "at least", and its page says the run history could not be read rather
than that no runs were found.
A row is found by its place in the file, as a change finds it, so an entry the file holds but no trigger can use reads "The file's
entry at this row is not a usable trigger" with no other row's facts or Delete in its place, and the lists link past it.
A spent one-shot explains how to re-arm it. Cron health uses the configured stall threshold. An automation that is switched
off says so on top of its page, with **Switch it on**, and the rest of its page stays what its jobs would get.

### An automation's page

An automation's page (issue #1710, the WorkAutomationCalm card) is at `/automation/triggers/<row>` and has five tabs: Overview,
Tasks, Edit, Merging and History. It answers one question: is it doing its work, and does it need you? Every tab keeps a run's
`?becauseRun=` where a refusal sent you, and the address it had before, `/config/trigger?index=`, still redirects to the Overview.
Edit is [its Edit tab](#an-automations-edit-tab) and History [its History tab](#its-history-tab).

Its head says what it does in one sentence, as the Automations list does ("When an issue is labelled `pi:fix`, pi runs
**fix**."). An operator has its On switch there, which applies at once with an Undo (`trigger-off`), or which previews turning it on
again (`trigger-on`), and Edit. A viewer, an agent token and a read-only console read On or Off. Off says that nothing new starts,
how many of its tasks in line still run, and that questions, approvals and follow-ups go on.

**On top**, only where it is so, stands the one line that says why it does not start now, with the button that helps:

- **It is off**, or [the first bound that would hold its next job](#what-applies).
- **A schedule held by a disagreement**: where two machines read different triggers files or clocks, no schedule is added,
  changed or removed until they agree. A table names each live machine with how many schedules its file holds and its clock,
  and marks the one that differs; a machine on another clock is said by its clock, since the machines compare the clock too.
  **Copy the triggers file to** each machine on this console's clock whose file differs from this console's own machine
  (`triggers-copy`, a danger confirm, an operator's): its preview is that machine's own plan of its file, said as the change
  (its schedules before and after, the automations that come, change and go, the other blocks that change, and whether the
  machines then agree, and the jobs in line there that may be refused as `trigger-skew`), and its worker writes the copy only
  while its file is the one the preview read and keeps the old one beside it as `triggers.json.before-copy-<16 hex>-<16 hex>`,
  which the preview names, with the newest four kept. Its Undo is **Put back** (`triggers-put-back`, a danger confirm): that
  machine writes its own file back, only while its file is still the copy. The Schedules of Fleet's Jobs and a schedule's Overview offer
  the same Put back later, for each machine whose file is still a copy with its own kept. Under the button the request says where it is: Sent, Done, Refused with that machine's
  reason, Not sent (not taken in 30 seconds, so taken back), No answer, or Not known (its answer gone: look at that machine's
  file). A machine on another clock is told which `TZ` to set: a copy changes no clock. Where this console's own machine is
  the one whose file differs, no Copy is offered: its file would spread over the others'.
- **A schedule no machine serves**: a schedule whose machine is not live, one served on another machine (Fire now asks that
  machine's worker, from its History), or one whose clock is another time zone.

Then, in order:

- **Needs you**: the same items Home and Tasks draw ([Needs you](#needs-you)), only this automation's, the most urgent in full and the
  rest on Tasks. An answer here settles the item everywhere. A viewer reads its references and counts. Where nothing waits it is not there.
- **Last 30 days**: how many were merged, how many were right the first time, and what each cost, in dollars paid and, on plans, at
  list price; then its weeks as bars. **In full** has what else [Outcomes](#outcomes) counts for it: no touch, what was taken back,
  the runs that changed nothing, and what all its runs paid, with a link to the runs. An automation on a folder opens no pull
  request, so it says that and shows its spend. A count that could not be read says so, never 0, and one from a read cut short says "at least".
- **Just made**, in the place of Last 30 days for an automation somebody added in this console: what starts it, the most its first run
  may cost in dollars paid, the way to start it, **Check an event**, and **Undo**, which takes it out again behind its preview. After its
  first run the same place says what that came to: how long it took, what it cost and how its task stands. From 10 runs on Last 30 days
  takes the place. One that came from the file, or that was added before 5.9.1, has Last 30 days from the start.
- **After a change**, in the place of Last 30 days once a person changed its models, limits or instructions: what a run paid, how many were merged and how many
  were right the first time, before beside since, each with its number of runs, and **Put it back**. Runs that no machine followed count too, with what they delivered not known. Under 10 runs since it draws no
  conclusion; from there on Last 30 days is back, with the change as one line in it. Until then **In full** has its numbers. Where
  nothing ran before the change it is not there.
- **Its models**: the [shared pool](#a-pool-on-an-automation) or pool of its own that it draws from and who else uses it, as it is set
  and as it draws now, with what a run may cost on a plan and on an API key. Then a line for each model: why it is left out, its runs of
  7 days, and **what it merged for this automation alone** with what each cost, from the records Outcomes reads. Under 10 pull requests
  that is a dot for each and no percentage. **Change the weights** says today and after beside each other, and asks for whom: a copy
  for this one, or everyone who draws from it. **Use another pool** has the pools with their mix, a pool of its own, one model, and
  another pool for its review. One model is one line.
- **When it may run, and its limits**: its week, 24 hours a day, with the quiet hours that hold it, its runs and now; beside it what one
  run and the repairs of one task may cost, the turns, and whether it waits for an answer. **All settings** opens Edit.
- **Its steps**: from the work to the merge on one line; a step that is not set is an outline that leads to its setting. **In full** is
  its chain over the last 30 days (#1310), from the [work records](work.md) of the items its runs worked on: Plan, Build, Checks, Review, Repair
  and Land, each with what it did, what went to you and what it paid, and **Inside Build**, the steps its skill
  declares ([What a trigger's skill does](#what-a-triggers-skill-does)). One that is not set names the field that would set it
  (`run.mergeGrant`, `run.followUp`, `run.review`).
- **Latest tasks**: four, each with where it is and the model that did it. **All** opens Tasks.
- **The rest of it**, a line each, some of which open in place: its follow-ups ([below](#an-automations-follow-ups), [follow-ups](follow-ups.md)) with Put in shadow
  and Turn off at once; [a goal](#a-goal-as-several-tasks) to plan with it; what applies to its jobs, below; **what its jobs hold** if one started now (the
  model key or a token for the [model relay](model-relay.md), whose forge token and how many secrets, by machine where they
  differ, and what its last run held; what its agent guarantees waits for #1320); and its merging in short, with how often a person agreed with the gate.

#### What applies

What applies (issue #1325) lists every bound a job of this automation meets, in the order the worker checks them: when it
may run, slots, models, room on a machine, who must agree, where, and money last. Each row says what holds now and where
it is set, linked for an operator: a field of the automation's own to the line on its Edit tab that changes it. Where nothing holds a job it is one line
under The rest of it, "nothing now". The first
bound that would hold or refuse a job is said on top of the page too; it is marked in the list, and the rows after it are folded as not reached:
they are checked again once it lets a job through. A bound that could not be read is marked the same way, never read as
free. It is a read: nothing is reserved. A merge grant acts after a run, so it is on the Merging tab, not in this list.

#### An automation's follow-ups

Under **The rest of it**, a label trigger's Overview says what its [follow-ups](follow-ups.md) are (issue #1309): whether they go, in shadow are only recorded, or
are off; what they go back for; how many rounds a task gets; what each may cost, the smallest of its own limit, the
trigger's and this deployment's, and whose that is; what one task may cost in all; and the four reasons they stop and come to
a person. **Last 30 days** says how many were sent and how many left their pull request green, or in shadow how many would
have gone and for what, and **Came to you** how many tasks stopped and why, that number a link to its Tasks tab. Both are summed from the
[work records](work.md) of the items its runs worked on: "at least" where the run history or a record was not read whole, and
not known where Valkey did not answer, never 0. A project that opted out is named, with its Settings linked. A trigger with no
limit anywhere says that nothing limits what one may cost. Where they are on, it says what that means for someone who never
opened the form: each is a paid run that starts by itself, how many a task gets and what they come to at most, and that a
start lost to a crash may cost that again. Where one task may cost less than one round is counted at, it says that none will start.
One that keeps no session (issue #1569) says that each would be [a new run on the same branch](follow-ups.md#without-a-session), and is off until a person
presses **Turn on**, which writes the mode. One that runs a command or starts several runs says why it has none, and so does one that an issue's close
starts; any other event's trigger has no such line.

**Change** goes to **Repairs** on its Edit tab, with every setting: On, Shadow or Off, the causes, **Rounds a task** (1 to 5) and the two limits, an empty box meaning
the limit it names. Its preview shows the file before and after; where it turns follow-ups on or raises a limit it is a paid
one, which says what each may cost, the most a task can come to, what shadow would have sent in the last 7
days, and which projects it does not reach. The Confirm is held to the amount the preview named: where this deployment's limit was
taken away or raised since, nothing is written and it asks for a new preview. **Put in shadow** and **Turn off** apply at once, since
they only stop new runs ([Actions](#actions)), and their Undo is previewed as paid, since it starts them again. On GitLab and Azure
DevOps there is no Put in shadow: they are in shadow there whatever the trigger says. A viewer reads the same facts and gets no
button. An agent reads the settings, whole, in its copy of the trigger and from `dispatch_triggers`; its page has no such line.

Keeping a session (`resume`) on a label trigger turns its follow-ups on too, since they are on wherever a trigger keeps one, unless its file says
otherwise. Taking the session away turns them off again, which that preview says. So
does taking `replicas` away, or moving the trigger's own `maxCostUsd` so that a round first fits the task's limit. That field's
own preview says so on a line of its own, names what each may cost and is a paid Confirm. A task's limit of exactly one try starts
none once the task cost anything, which the preview and the page say.

#### Its Merging tab

The Merging tab (issue #1710, the WorkMergingCalm card) answers two things: what may pi merge by itself, and did it choose as you did?
**Stop all merging** stands beside its title. In order:

- **What pi may merge**: a line for each [class of change](merge-grant.md#low-normal-and-person) of the [merge grant](merge-grant.md), named by the files in
  it, with what it does now and a mark for each of its last ten decisions: as you chose, not as you chose, or still to come. A class
  merges once 9 of its newest 10 pull requests came out as the gate would have done; below that it stays in shadow, whatever the file asks for,
  and the line says how many are missing. **Turn shadow off** stands on it once it is there. **What each needs** opens the classes
  with their files, their conditions and their record. A grant without classes is one line.
- **Did it choose as you did?**: the gate's last decisions on its pull requests with what a person did against each. The last line opens every one, with the reason it left one to you.
- **Never by pi**: the floor, on every automation.
- **The reviewer**: its skill, what a review may cost and its model; **What it answers** opens the rest.
- **The rest of it**: who may change this; the grant as it stands in the file, its paths, how many files and lines, its
  method and how long it waits for checks, with **Change the grant**; how a decision counts; and what merging stands on: whether the
  newest decision found the branch ready, its branch rules, and in shadow what doctor says of each machine's merge identity (`merge.identity`, or
  `merge.identity-none` where a machine has none), since merging for real needs one.

With no grant, the tab says what one is and where a person writes it. A merge that went wrong stands on top, with what it counts against.

**Add to the floor** puts more paths on this deployment's own floor, which no grant
merges; taking one off again is done in the file. An agent token reads the mode and the counts. It can put a grant back in shadow,
which only takes a right away, unless the project opts out in its Settings. It can never turn shadow off.
Its grant (issue #834, [merge grants](merge-grant.md)) offers an operator one button, and one for each class where it has classes:
**Turn shadow off** (`merge-grant-on`, destructive, a person's alone) while the grant is in shadow mode, and **Back to shadow**
(`merge-grant-shadow`) while it merges. Each goes through the usual preview, Confirm and audit-before-write
pipeline, against the triggers file the preview read and the entry the page drew, and changes the grant's `mode` and
nothing else of it; a file not in the writer's layout is rewritten whole, as the Confirm's diff shows. The preview of
turning shadow off says what the worker will then do, and that doctor on each worker says whether it has a merge
identity. The switch reaches each host whose worker reads this triggers file. A viewer sees no button, and a page a job
wrote cannot ask for either. Every other field of a grant is a person's to change on the Edit tab, with Change the grant.
**Merge its parts together** and **Let each part merge by itself** (`trigger-run-set`, a person's) set what happens with a change that
[spans repositories](merge-grant.md#merging-a-change-in-several-repositories-together). The preview of a change to a grant says what it opens: more files, a file that is low from now on
or no longer always yours, or parts that wait for each other no more. A schedule has no such switch, since its runs belong to no issue.

A run's page says the same of its own pull request, in **Merge gate**: the outcome with its reason, its class, and each condition with what was
found. An operator also reads why the second agent asked for a person.

The same tab holds the stop that reaches every worker (issue #1228): **Stop all merging** (`merge-gate-stop`, which an
operator or an agent token may take: it only prevents harm and spends nothing) and, while merging is stopped, a banner
naming who stopped it and when, with **Resume merging** (`merge-gate-resume`, a person's alone). A stop Valkey did not
answer is said as not known. Both go through the usual preview, Confirm and audit-before-write pipeline.

The Tasks tab is [Tasks](#tasks) for this automation alone: its lanes three by two with Needs you first, or its list. The
Overview's Came to you opens it kept to the tasks its follow-ups handed to a person (`?show=came`).

#### Its History tab

The History tab (issue #1710, the WorkAutomationHistoryCalm card) answers how its runs went, and whether the next one will. In order:

- **The last 24 hours** as one bar, each part the sum of the runs listed under it: the runs that started in the day,
  completed, asking a person, failed or at work, and what they paid with how many ran on plans. A run history that was not read reads
  Not known, never none; a fleet mirror that did not answer beside runs this machine read makes each a floor ("at least").
- **Its runs**: the runs that started in the day, newest first, else its last five, each with its task (an operator
  reads its title), how it ended with its reason's sentence (a viewer reads the outcome alone), when it started, and what it
  paid or which plan carried it; **All** opens them in Runs by the filter Runs takes for it. A file the snapshot could not use
  gives the page its row, and the card says no run can be matched to it.
- **In line**: each job in line with the worker's own sentence for why it waits, a job a change already refuses with its
  word (`trigger-skew`, `wait-skew`, `model-selection-policy-changed` and the worker's other reasons, as the edit preview words
  them), and a floor where the queues were not all read. Its jobs are found by what queued them, as its Delete finds them, so
  one queued before a row above it was deleted is still its own; one its row's number matched that another entry queued (or
  this one before an edit), or one another automation alike matches as well, is named apart, out of the count, and its Delete
  does not cancel it.
- **Start it on an issue**, in the same card: a label automation starts when its label is added, **Pick an issue** opens the roadmap whose open issues each have Start it, and New task makes a task with it; a comment, a
  pull request, an issue and a finding each say theirs. A schedule has **Schedule and Fire now** instead, under The rest of it (its pattern in its
  machines' zone, the machine with its folder, its next fires, its health: On time, Overdue, Not known, Never again or Not
  installed, and its stalls of the cap) and **Fire now** with Run after (`trigger-fire`, its paid preview unchanged). A
  schedule another machine serves has **Fire now** of that machine (`trigger-fire-elsewhere`, a person's, paid): its preview is
  this console's row of it with its reserve and that machine's own plan over its file, and its Confirm asks that machine's
  worker, which holds it to every gate a Fire now on its own console meets (its file holds the same automation, its folder under
  its run roots and with no uncommitted change, its flow's `ai-trigger: allow`, one of this hour's starts, which a refusal after
  it says was used) and queues the schedule's own job on its own queue. Under the button the request says where it is: Sent, Taken (its job on that
  machine's queue), Done once its run shows, Refused with that machine's reason, No answer in two minutes. A worker from
  before it says so in words. A viewer, an agent token and a read-only console draw no Fire now.
- **A one-shot, or a command**, where the line stands: a spent one-shot with **Arm again** (`trigger-arm`); a command's current generation and the
  follow-up that waits for its quiet, which an operator can cancel.
- **What its jobs get**: a line for each machine, one that would refuse its jobs first (`mcp-server-unknown` for a
  server it names that is not on, `backend-unblessed` for a venue a machine does not run), else one that differs and how,
  else that it is as this automation says. **All 8 kinds** opens a row per kind (pi and the image, the model with its pool's kind, cap and allowance,
  the skill with doctor's answer, extensions, MCP servers, tools, secrets as a count, its sandbox) with what the file says,
  each machine's own answer marked the same, only here, differs or unknown, and what its newest run that kept a record had.
  Change it opens the form on the Edit tab, Ask each machine again opens Fleet, and Prepare a sandbox as this automation
  opens Sandboxes with it chosen.
- **The rest of it**, a line each: its merging with how often a person agreed (issue #1315); a schedule's hours, above; **Before you change
  it**, what a change does to a job in line: the three words above, the jobs in line, and what holds a queued job to its automation
  as it stands (merge permission, a random pool, a question, its gates); a sandbox as this automation; and Delete.
- **Delete it** (`automation-delete`), the one way to delete one, a person's alone: Settings' Delete opens this
  line, an add's Undo opens its preview held to the entry it added, and the pi tool and the Assistant say where it is and
  delete nothing.
  It has no Undo, so its preview holds every line it deletes, with Copy, and names the tasks in line it cancels (each held to
  the entry that queued it, never only to its row's number; a job that may be another automation's as well is named and
  kept, and may still run), what each cancel ends, the runs waiting on a
  person whose question or approval ends with it, the rows it renumbers, that the later rows' questions and approvals end
  too, and its merge grant, audited as `trigger-delete`. A page drawn over another entry, a file changed since the preview, or a line that
  holds another job than the preview listed is refused before anything is written. Its Confirm writes the file, then cancels
  each task through the queued cancel's own check, and says how many of how many it cancelled. One it could not cancel is
  refused when a worker takes it (`automation-gone`, [reasons](reasons.md#automation-gone)), unless a worker took it in that
  moment or an earlier release queued it: that one may still run. **Paste lines on New automation** makes it again from them, with a new record and its row at the end.
  A job in line says which entry queued it, so of two automations alike each Delete cancels its own jobs. Two kinds are named
  and kept instead, since nothing says whose they are: a job an earlier release queued that both match, or that no automation in
  the file matches, and a job whose own automation has no name and was edited since, while another automation was changed too.

A viewer reads the runs, their outcomes and costs and every row of what its jobs get, with no reason code, title or button.
An agent token reads ids, outcomes, times and counts, and no row of what its jobs get. A read-only console draws no button.

An automation is added on [New automation](#new-automation), for cron, label, comment, pull request and issue triggers.
Only blessed venues and the forges whose events reach this deployment are offered: a forge whose webhook secret is set, and
GitHub where a new GitHub trigger would fire, by its webhook or, under `GITHUB_INGEST=poll` or `both`, by the poller. A
`GITHUB_INGEST` the receiver refuses offers no GitHub, and the forge field says why. Where a GitHub trigger added now
would be the first to make the receiver serve GitHub, the page says to restart the receiver once it is added: the
receiver arms GitHub only when it starts. Forge actions use that forge's own words. Its form writes the add tool's
`run.secretBundle: false`, and so do lines pasted as JSON unless they name the key; lines that name it `true` grant the
project's bundle, said as a widening on a line of its own.

Every edit previews a diff before confirmation, with where it is written, when it applies, the five-minute
ticket and Undo. A refusal keeps the input and stands under the field it names. A read-only console says forms are off.
Everything a person changes on an automation is on its [Edit tab](#an-automations-edit-tab): its name, venue (`backend`),
`maxTurns`, its jobs' own memory and CPUs (`memory`, `cpus`), the progress, statusComment, steer and recover switches (cron offers neither statusComment nor recover), its
flow, model, caps, servers and tools in the one form, and on lines with a Preview of their own the job image, the skills
folder, how many hours its sandbox waits for an answer, its locks, the labels its machine must hold, which of them it gives back meanwhile, and every other key but `run.kind`, as JSON, each `trigger-run-set`, a person's alone, with a widening said on
its own line and an Undo ([triggers](triggers.md#editing-and-firing-from-the-console)).
A trigger's thinking level (`run.thinkingLevel`) shows there only where the file sets one; raising it is said as more
spend, and a re-run's preview names it ([thinking level](triggers.md#thinking-level)).
A spent one-shot has **Arm again** on its History tab (`trigger-arm`). A random pool's weights are typed beside each
candidate on its Edit tab and on Change models. Elsewhere, a person changes the role map (`model-role-edit`), a shared pool on its own page and on an automation's Edit tab
(`model-pool-edit`), which agent runs a provider's models (`model-agent-edit`), and the model checks (`model-checks-save`) on Change models, a resident's entry
one field at a time on its page and its pages with one button (`resident-edit`), a watch source and the rule on it on New
automation's watch form and a watch rule's own Edit tab (`watch-set`), a learning automation on New automation's learning form
(`dispatcher-set`), a rule's or a source's Delete on Watch (`watch-rule-set`, `watch-source-set`), the answer rules on their own page (`answer-rule-set`, never a tool), a project's limits on
its page (`limit-edit`, `limit-add`), and the budget split's stray key with **Re-base** (`envelope-rebase`).

### What a trigger's skill does

**Inside Build** (under **In full** of Its steps, on an automation's Overview) opens the steps the trigger's skill
[declares](workflows.md#say-what-a-skills-steps-are), before any run: each step, its id, the skill it calls, and the file and
commit they were read from, in each of the first 5 places a job of this trigger can run in. They are read as
[a project's Skills](#a-projects-skills) are, so a repository must be a member of a project, and the first look may say
"Reading acme/web now": reload in a few seconds. A place whose skill declares no steps, does not read, is skipped by pi or is
not there says that in a line. Viewers read it too.

### An automation's Edit tab

An automation's Edit tab (`/automation/triggers/<row>/edit`, issue #1710, the WorkAutomationEditCalm card) has a line for every
setting the automation can have, with its value. **Bold** is set here. Grey comes from its project or the deployment, and is the
value that counts now. A press on a line opens its fields under it, with what it does and its name in the file. On top, **All**,
**Set here** and the rest hide lines, and **Find a setting** looks through their names, their values and their fields in the file.

What one planner takes together (`trigger-environment-edit`, a person's) collects in one bar, each change in words, with one
**Preview the change** over the digest of the entry the page drew. These are its fields, by the panel they stand in:

| Panel | What the one Preview takes | What its lines say |
|---|---|---|
| When it may run | Nothing here | Its week with the quiet hours that hold it. Beside it the quiet hours, what it waits for, its locks, how many run at once, and whether it starts at a plan's reserve. |
| What it does | `name`, `flow` | Its name, what starts it and who may, its skill, its task or your instructions, and what follows: tries side by side, the review, the repairs and the merging. Another kind of start is another automation. |
| What it may spend | `maxCostUsd`, `maxSubscriptionUsd`, `maxTurns` | Dollars a run on a key, list price a run on a plan, a plan's extra credit, turns, and its time limits. Under the dollars stands what still stops a run with **No limit**. |
| When it needs you | `steer` | Whether it may ask, whether a council looks first, how long it waits for an answer, a raise, its session, and whether it hears your comments. |
| What its jobs get | `mcp`, `packages`, `excludeExtensions`, `excludeExtensionTools`, `excludeTools` | Keys as a count and never a name, a switch for each MCP server with the machines that have it, one for each extension, a chip for each tool, the hosts and private devices it may reach, and what it is told of its project. |
| Its models | `provider`, `model`, `modelSelection`, `fallbackModels`, `models` | What it draws from, with each weight and its share, its thinking, the login its jobs run on, and the models for side work. A shared pool is changed on its own page. |
| Where it runs | `backend`, `memory`, `cpus`, `progress`, `statusComment`, `recover` | Its machine, its venue and job image, its skills folder, the memory and CPUs of a job, how it shows its steps, what happens after a crash, and what it may propose. |

Every other setting is taken one at a time, so its line has a **Preview** of its own (`trigger-run-set`, `login-choose`,
`plan-credit-use`, `trigger-follow-up`, `egress-allow`, `egress-remove` and the council's switch), each a person's. A Confirm of one of them, or of the
head's On switch, loads the page again, so the bar says to save its changes first. **Another field** takes any other key a person sets,
as JSON. A line that only the triggers file can set gives the lines to paste. A setting this kind of automation can't have is no line,
unless its file holds it all the same. Over a triggers file the worker refuses, the tab says so first: a change here is judged over the whole
file, so it is refused unless it mends it, and its write puts the version the file needs; `pi-dispatch doctor` says why. A file that
does not load here at all, a newer release's or one that cannot be read, draws the card every tab draws, in doctor's words, and no form.

**Whose plan pays.** Signed in as chooses the [login](subscription-auth.md#which-work-uses-which-login) its jobs run on for each provider, where
one has a second login. A plan's extra credit says whether they go on with [the credit that comes with a
plan](subscription-auth.md#the-credit-that-comes-with-a-plan) when it is full, which needs dollars a run, with each credit named that they use
whatever the switch says. The preview names its jobs in line and the machine they go to.

**What it knows and may propose** (issues #1316, #1317, #1328) are four fields on two lines, each with its own preview (`trigger-run-set`):
whether its jobs are [told what the project knows](knowledge.md#jobs-that-read-it) (`run.knowledge`), whether they
[may propose notes](knowledge.md#notes-a-run-proposes) (`run.proposeNotes`) or [a view](project-views.md#what-may-propose-one)
(`run.proposeViews`), which need a job image that has their tool, as the preview says, and whose [health targets](watch.md#see-what-it-would-repair) it repairs (`run.healthRepair`), chosen from the
projects. A command has none of them, since it has no agent, and only an issue's label can start a repair.

**No limit** (issue #1456) is a word, never 0. On turns it lets a run go on until it is done, on a schedule too; on dollars it
lifts this automation's own cap and nothing else, so the deployment's `PI_MAX_COST_USD` still applies where it is set. What still
stops a run is listed under its dollars and said again in the preview: the idle limit, the stall and time limits where they are set, a
plan's window and its reserve, the day's windows, the deployment's cap and Stop. A review, a follow-up and an always-on automation
keep 30 turns and their own caps. Setting No limit is said as a widening on its own line, in the bar with the black line a paid act has,
and only a person sets it here: an agent's proposal of it, through `dispatch_trigger_edit`, waits for a person's Confirm, which
says the same. Taking the automation's own number away where the deployment's turns are No limit lifts its limit too, and says so.
No limit on dollars where neither the automation nor the deployment sets a cap for one run and a dollar row of
`scoped-limits.json` would hold a job is refused: every job it reached would be refused before it spends. A higher turn limit,
and **Go on after a machine stops** turned on (a lost run is continued, at most twice, each recovery holding a cap of its own),
are widenings too.

**A refusal stands under its field** and ends "Nothing was changed.": the planner names the control it is about (`field`), and the
page puts the words there and nowhere else, never by reading them. A turn limit of 0, or a word it does not know, says "Refused:
turns is a whole number of 1 or more, or No limit"; a venue not blessed here is refused under its venue, a run option a kind cannot take
under its switch, a name the writer refuses under its name. A page out of date is refused at the preview (`This trigger changed since
the page drew it`). The rest of what it refuses and warns of is [below](#what-a-triggers-jobs-get).

**Who reads what.** A viewer and a read-only console read every line with its value and change nothing; an operator still opens the
instructions, the task, what starts it and its hosts there. A watch rule's tab is its watch form, below, with its source. An agent token's page says what it may do: it
may propose a skill, a venue, a model, turns, a job's size and the four run options through `dispatch_trigger_edit`, which a person confirms, and
its dollar and list-price limits, its models, pool and fallbacks, its servers, tools, packages and extensions are out of every
`dispatch_*` tool's reach. A field its read leaves out reads "not shown", never "not set". A page reached from a refused run says a change here is not linked to that run.

### New automation

New automation (`/automation/triggers/new`, issue #1710, the WorkAutomationNewCalm card) adds one: what should start pi, and what
should it do. It asks for a sentence, shows what the automation will do, holds its settings a line each, and says beside them what
happens when it is saved. Nothing is written before its preview's one Confirm.

- **What should start pi, and what should it do?** takes one sentence. Where an Assistant is set up ([the Assistant](fleet-chat.md)),
  **Fill in the rest** hands it over beside the page, and it answers with the fields it read and a card. The card writes nothing:
  **Fill New automation** opens this page with the proposed fields filled in as a draft (`?draft=`), which the person reads, changes and
  saves here. The page says the draft is the Assistant's only where the card it names (`from`) is in the person's own conversation and
  proposed these very fields; any other link's fields are said to be a link's. A draft fills a fresh form, so what was typed before it
  opened is not kept. A card for a new automation never confirms on its own, wherever the conversation is. Where no Assistant is set
  up, the page says the lines are filled in by hand, with **Set up the Assistant**. **Start from a template** opens the
  [starters](starters.md), and a recipe Setup offers (`?recipe=`) fills the lines, by its name.
- **What it will do** draws the automation in four steps, what starts it, the skill pi works with, what checks it and that a person
  merges, and three for a schedule in a folder, whose work stays there. The steps say what the lines below hold, as they are typed, and
  a line that is empty is said to be: "which one is not said yet".
- **Its settings** are lines like the [Edit tab](#an-automations-edit-tab)'s, each opening in place: Called, Starts when, Does, Models, A
  run, paid, A run, on a plan, Turns, When it asks, Shares a lock, Review after it, Repairs, Its jobs get, Runs in, Memory and CPUs and
  While it runs. A value filled in here is bold, and a grey one is what stands without it. The first line that must be said and is not
  is open. Every other setting is on the Edit tab, once it is saved.
  - **Starts when** picks the forge and its event: a label, a phrase, a pull request in its forge's own words with review states, or a
    close with its number, once or every time. On a schedule it is **Starts**, with its name in the file, its 5 or 6 field pattern and
    its folder, and **Its task** under it.
  - **When it asks** says whether it may stop and ask a person, and how many hours its sandbox then
    [waits for the answer](questions.md#a-sandbox-that-waits) (1 to 24, empty for none); **Shares a lock** names its locks, and which of
    them it gives back while it waits. Hours without Stop and ask, and a lock given back that is not one of its locks, are refused. A
    schedule does not ask.
  - **Review after it** switches its own review on, with its skill and what one may cost. **Repairs** sends a label's pull request that
    goes red, stops merging or is rejected back to pi, with **Rounds a task** from 1 to 5, three where none is named (issue #1568).
    That keeps the runs' session (`run.resume`), and the preview says it as the paid runs nobody asks for. A schedule has neither.
  - **Runs in** picks the venue, and lists the labels live machines hold and where to ask for one, after the save. **Its jobs get** says
    that keys, servers, tools and hosts of its own are added on the Edit tab, or on Fleet's [Network](#network).
- **When you save it** says what follows: it is on at once, and Undo takes it out; which repositories it starts in; what a run may cost,
  with its review; and that its jobs hold no keys until a person switches them on. **Save automation** previews it
  (`automation-add`, a person's), and the preview opens under it: one automation added as the next row, in words, what each run may cost
  and what it holds before it starts, No limit and what still stops a run, each widening on its own line, and its lines in the file.
  Confirm opens its own page, which says how it starts; the Undo there, as any Delete, leads back to the list.
  Its fields go through the add tool's own planner, so a form and `dispatch_trigger_add` make one shape of entry, with its name and
  its dollar limits on top; a new one opts out of its project's keys. It is judged as the Edit tab judges a change, every key it sets
  counted as new: a machine whose release reads less waits it, a cap above the deployment's and a model whose first call does not fit its
  cap are refused under their fields, and a server a machine may lack is said.
- **Or start it another way** leads to every other kind, each at its own address: `?starts=phrase`, `schedule`, `merge`, `watch`,
  `learning` and `json`, and New always-on automation. After a merge, Watch something and Learning draw a form of their own.
- **Paste it as JSON** (`?starts=json`) takes one automation's lines, a Delete's among them, previewed as they are, each field only a
  person sets said as a widening on a line of its own, and a venue this deployment does not bless refused. Lines that do not name
  `secretBundle` opt out of the project's keys, as the form's entry does; lines that name it `true` say that widening on its own
  line. What the file's loader refuses stands under the box, with the file's name and never this host's path to it.
- **After a merge** (`?starts=merge`, issue #1581) has a form of its own, which reads as a sentence: the repository, the files (one a line), what proves
  that main works (a skill's run or the repository's own checks), whether merges of the same files wait, which automation fixes main, and the status on open
  pull requests. **Preview the change** says what it does (`main-set`, a person's): what starts by itself, what each test and each round may cost, and what waits. It is
  a paid Confirm where it starts runs that did not start before, and free otherwise. The same form changes one on its Edit tab, with an Undo.

A viewer and a read-only console have no New automation.

**Watch something** (`?starts=watch`, issue #1359) is one form of a source, the rule on it and what it starts, with one
preview (`watch-set`, a person's):

- **A source that sends**: its name, the environment variable on the receiver that holds its signing secret (its name, never its
  value: a box that holds anything else is refused, in words that never repeat it), how large a finding and how many a day.
  **Or a source pi-dispatch reads**, picked in From: a log file (its whole path and the words a line holds), journald (its unit)
  or Loki (its address, its query and the variable that holds its read key), each with how often and the fields each finding
  says. A source of a name the file holds is used as it is where its boxes are left empty.
- **The rule**: its name, what it matches (`severity error, service checkout`), the fields one finding is, how many events
  within how long, how long it is quiet after, and how many a day.
- **What it starts**: an issue, on a forge and in a repository, closed after a quiet time where one is given; or an
  investigation, with its skill, its folder, its task (the job's whole prompt) and its dollar limit, which No limit never lifts.

`&source=<id>` draws one source filled in, to change it, and a rule on it is the form's to add; a watch rule's own Edit tab is
the same form filled in with its source, the rule's name and its source fixed there. Watch's Change and Add open these. A page
that changes one is titled **Change** and its name, with no sentence, and a source's and a rule's form has its **Delete** (the
row's own action, a red preview whose diff holds the lines to put back; its findings are kept, and Undo puts it back).

**Learning** (`?starts=learning`) is one form of a learning automation, a dispatcher ([dispatchers](dispatchers.md)), with one
preview (`dispatcher-set`, a person's): **It decides, in shadow** (the watch rules it reads, the decision model it asks, what a
decision may cost, its answers, each with when it is the answer, from what certainty it is acted on and what it would do, in the
fold **Change** opens, and its decisions and dollars a day) or **Or it follows something, step by step** (each step's model,
task, dollars, turns and minutes, the watch rules it reads and those that wake it, its waits, what a step hands on, and one run's
steps, hours, wakes an hour, dollars and how many at once), then its name and what it is for. `&dispatcher=<id>` draws one filled
in; Add one and Change on Learning open these. A change of one in steps that moves its step, waits, checkpoint or the watch rules it
reads, a move out of steps, and a delete each say on a line of their own that its open workflows (how many, where the read
answers) stop for a person at their next step (`dispatcher-config-changed`): they were started under the old ones. Raising a
limit stops none.

Each form carries the digest of each part its page drew, so a page out of date is refused, and lays the boxes over what it drew:
a box left as it was keeps the file's value, even one its words cannot say. Each refusal stands under its box and ends "Nothing
was changed."; a decision model the catalog does not admit is said under Asks. The preview says the change in words, each
widening on its own line (a new source, a read, a paid look or an issue, a higher cap, steps instead of shadow, a rule it did not
read, another model), then its lines in the file; Undo puts them back. The Assistant's proposal of either (`dispatch_trigger_add`
of kind `watch` or `learning`, the form's boxes by name) fills the form and writes nothing. No tool writes either.

### What a trigger's jobs get

**What its jobs get** (on the Edit tab, `p-waec-gets`, since #1710; History says it of each machine
in a line, `p-wahc-gets`) says what a job of this trigger would start with on each host
it runs on, and it is where a person changes that. It reads three sources and never lets one read as another: the triggers
file says what the next job gets, what each host's last doctor run published (`doctor:loads:<name>`) says what that host
can load, and a run's record says what that run had ([What a run loaded](#what-a-run-loaded)). The repository's part is
decided at its base commit, so the card says that rather than guess.

**The hosts come first.** One pill per live host that can run the trigger. A host that does not bless its venue refuses the
job before it spends, so it gets no pill. With no live host listed, because every worker has stopped or the fleet has not been
read, there is one pill per host that last published, running or not, and none of them says it is the only host: a stopped
host's last doctor run can still be in date. A note under the pills says how old each host's answer is, why the rest have
none, and when no live host is listed.

| The pill says | When |
|---|---|
| `the same` | Two or more hosts can say, and they agree on everything the rows beneath say: what this trigger loads from (its staged packages unless it withholds them, the overlay's extensions where the host allows them, less what it leaves out by name, the overlay's skills, the servers it names and how each is defined, and where doctor found its flow), and the image and its pi, unless the trigger names its own image. |
| `the only host` | There is one host on the list of live hosts, so it has nothing to be the same as. |
| `the only one known` | The other hosts read `unknown` or hold this file's jobs, or no live host is listed, so it has nothing to compare with. |
| `also …; without …; … defined differently; its flow …; runs …` | Hosts differ. Each part is there only when it is true of this host: what it has over another, what it goes without (a server this trigger names, even where every host does), a server it names defined differently, where it finds the flow when hosts find it in different places, and the image it runs when hosts run different ones. |
| `its flow in no tier` | As doctor last read it, a job on this host would not find its flow: the repository's folder is on this host and does not hold it, and no other tier this trigger loads from does. It says so whoever agrees with it, beside other hosts or alone. A forge's repository is not on a host, so that answer stays unknown and is never this. |
| `no answer for its flow`, `its flow …`, `its image unknown` | Not known to differ, and not the same either. A doctor run from before this flow was named has no answer for it, nor has one that answered for another version of the triggers file, and beside it a host with an answer says what it is. A host that beats no image has none to compare. |
| `differs in the order or kind of what it loads` | The same names, in another load order, or one a file and the other a folder. |
| `holds this file's jobs` | Its worker publishes that it reads the triggers file only below the version this file says, so it holds every job of this file (`newer-release`) until it is upgraded, whatever else it published. The page refuses a change that would do this, and a hand edit is not stopped. The note under the pills says so too. |
| `unknown` | It published nothing, its record is old or could not be read (one a newer release wrote reads so), or it left out part of what this trigger loads from. On a file above version 1, also when nothing says which version of the file it reads. Silence never reads as the same. Every pill reads this over a triggers file the worker refuses, whatever each host published. |

**On the Edit tab** (issue #1710) its controls are lines of [the Edit tab](#an-automations-edit-tab): the flow under What it does,
the model under Its models, the dollars under What it may spend, and the servers, tools and extensions under What its jobs get. History draws what each machine
gives them, row by row, with what the newest run that kept a record had. Its flow row is doctor's answer for each host, which
cannot see a forge's repository, for the triggers file as that host's last doctor run read it: after an edit to `run.flow`,
`run.folder`, `run.skillsDir`, `run.packages` or `run.excludeExtensions`, or where that host's own triggers file differs, the host
"answered for another version of the triggers file, so it is unknown there".

**Changes collect in one bar** (*2 changes.*, each in words after it), with **Preview the change** and **Discard**. The browser sends
the digest and only what differs from what the page drew, and judges nothing: whether a model fits a cap or a server would be
refused is the preview's to say. An emptied box or list removes the key, and every key not sent keeps its value and its place
in the file. A name already on a list is no change. **Any move of a control closes an open preview**, because its Confirm no longer
says what the form says; preview again. Discard closes it too. A Confirm elsewhere on the page reloads it and drops what the bar
holds, and the bar says so. With no script the page reads the same, every control disabled.

**The preview says, before anything is written:**

- each change in words, never an arrow, with a widening said as one on a line of its own (`MCP: linear on.`, then "a job that reaches
  its container connects to" where the server is, with its key by name). An extension left out says what goes with it, and one coming back, or an extension's tool back on, is said as a widening, less what another name on the list still leaves out where one means an entry it means;
- when it takes effect, only as far as is true of this file on this host: "The services reading this file use it from their
  next reload, for the jobs they queue after that." A job in line keeps what it was queued with and runs without this change, unless
  the preview names it as refused, and a running job is not touched. A job size is the exception, and the preview says so: a job in
  line takes it as it starts. "A host with its own copy of this file keeps what it has
  until that copy changes." A schedule adds that while hosts' copies differ, no host installs a change to one;
- the jobs in line a host reading this file refuses, judged on the proposed entry and named up to five, each by the worker's
  reason: `trigger-skew` or `wait-skew` for what the job lacks, and `model-selection-policy-changed (its model pool)` for a job
  whose random pool the change no longer holds or allows (a candidate added or taken off, or `run.models` taken off where the
  deployment's `PI_ALLOWED_MODELS` leaves a candidate out). A pool
  put in another order, or a change to its weights alone, refuses none. A job both would refuse is named once, by the pool check,
  which the worker asks first. That check reads `PI_ALLOWED_MODELS` from the deployment's `.env`, as the worker does, never from
  the console's own environment, and where it cannot read it a job with a pool is not judged. A schedule with a pool reads its
  jobs in line for this too. The worker settles a question job before its skew check, so the preview asks that check in
  between, as the worker does: the run an answer queued for a question this trigger asked in fresh mode is named
  `question-policy-changed (the trigger that asked its question)` where the change moves the trigger's event, forge, flow
  or ask mode (a flow edit, on this card), or where its question was already withdrawn for that; a comment that answers an
  open question ends there and is never named, also where the change adds a field the job lacks. The pool check still
  comes first, so after a pool edit an answer on a pooled trigger is named `model-selection-policy-changed`. The worker's
  other checks of the file come between the question check and the skew check, and the preview asks them too: a job of a
  gated trigger whose job cap the change moves is named `approval-policy-changed (its approval policy)`, and so is a reply
  to one of its parked approvals: its comment rule queued the reply, but the worker checks it against the trigger that
  parked the approval, so it counts as that trigger's job in line. A reply the store will refuse (another reply decided
  first, or the deadline passed) ends at the approval check and is not named. Any change to a trigger that may merge names
  its jobs `merge-policy-changed (its merge permission)`; and a job of a one-shot another job spent, or one whose private endpoint the trigger no longer grants, is
  named `once-already-spent` or `private-endpoint-withdrawn`. Where the line could not all be read, the preview says so,
  and that any of them may also be refused as `trigger-skew` (not said on a schedule), as `model-selection-policy-changed`
  where the trigger has a pool, as `question-policy-changed` where it asks in fresh mode, or by another check's reason
  where the trigger declares what that check reads (gates, a one-shot, merge permission, private endpoints);
- the open questions this trigger asked that the change withdraws, where it moves the trigger's event, forge, flow or ask
  mode: "This change withdraws 2 open questions this trigger asked, each at its next check; each item gets a comment
  saying so." A store whose list of open questions was cut says "at least", and one that could not be read says so, never
  none ([questions](questions.md#a-trigger-that-changes));
- the parked approvals of a gated trigger that the change cancels, where it moves the trigger's gates, their deadline or
  raise, or its job cap: "This change cancels 1 parked approval of this trigger when it is answered or reaches its
  deadline." A trigger with a `gateTimeout` has every such approval in the approval store's deadline index, so that count
  is whole (or "at least" where the index could not all be read). Without one, an approval has no deadline and no index
  lists it, so the count is the ones the parked runs the console read name, said as "at least", and the sentence says an
  approval parked before those runs is cancelled too when it is answered. A store that could not be read is said, never
  none, and one the file as it stands already cancels is not this change's
  ([approval gates](approval-gates.md#a-trigger-that-changes));
- what it warns of, below, and which hosts have a server it adds, or that what the hosts published could not be read;
- where it is written and how it is audited (`trigger-edit`, by you), then the file's lines as they would change, the Undo and
  one Confirm.

The Confirm judges again, because a deployment's cap can move between the two, and it is refused if the file moved. A change
that says the same is no change, and the page says the row already says this: `1.5` and `"1.50"` are one cap. The staged packages
switch writes `"packages": false` when it goes off, and removes that when it goes on. Off still loads [the package a Claude login signs in with](global-pi-overlay.md#a-claude-logins-own-package). It is drawn on over a file that says `true`, and
`true` and no key are not one value: a job loads the staged packages under either, and doctor fails a host with none staged while any trigger says `true`. That one
package keeps a switch of its own while the others are off. With it off too, a job on a Claude login is refused.

**Undo** is an edit like any other, previewed the same way, and puts back the keys the change touched, in their places. Where this
page could not write them (a key the file held as `null`, a file the loader refused as it was, or a trigger this page would refuse
today), the preview says to edit it back by hand, and why. A first write to a file this writer did not write also puts the whole file
in the writer's form, as every writer of this file does: its layout, a `"version": 1`, which is written as nothing, and a number as
JSON reads it. The stamp is the writer's too: it takes off one nothing needs, and adds one back first, wherever the file held it. No Undo
restores those. The Confirm says what it does to a layout and to a stamp, and an Undo reads "back as it was" only where it writes the very
bytes it found, and "Put trigger row 2's values back; the file stays in the form the writer gives it" anywhere else.

**What it refuses.** What the file alone decides on every host, what would cost more later than a refusal at pickup (a cap above the
deployment's, which stops the whole file at the loader, and a cap the trigger's main model or the model a job starts on cannot clear, which stops every call inside
a paid container), a name to leave out that every live host says it does not hold, and what could not be judged. A refusal here costs nothing, and nothing is written. Each quote is part of what the
page says, which also names the model, the amount or the row:

| It says | Why | What to do |
|---|---|---|
| `This trigger changed since the page drew it` | Its entry in the file is not the one the page drew. An edit of another trigger is no reason, so nobody is sent back for that. | Reload the page and make the change again. |
| `There is no usable trigger at row` | The row has gone from the file, or what it holds has no usable `run`. | Reload the page. If it stays, correct that row in the file. |
| `The triggers file could not be read` | Nothing is written over a file this page cannot read. | Correct the file. `pi-dispatch doctor` names what is wrong with it. |
| `the triggers file could not be read (`, `the triggers file does not load (` | The same, met later in the same preview by a change of the flow, the provider or the model: the file stopped reading as it did when the page drew it. | Correct the file. `pi-dispatch doctor` names what is wrong with it. |
| `nothing was written and nothing in it was lost; change it with that release` | A newer release wrote the file. | Upgrade this console, or change it with that release. |
| `A trigger's flow cannot be removed` | The Flow box was emptied. | Choose another flow. |
| `trigger row`, `rejected:` | The loader's own words for a value, from the trigger edit's check or a dry run of the write: a provider with a space, an allowed model with no provider, a cap that is not an amount. Or the file moved while the preview read it. | Correct the value it names, or look again and retry. |
| `A trigger's job cap can only lower the deployment's` | The cap is above the deployment's. A job runs under the smaller of the two, and a value above `PI_MAX_COST_USD` is refused when the worker loads the file. | Set the amount it names or less, or remove this trigger's cap. The deployment's own cap belongs to its settings ([costs](costs.md#a-job-cap-on-a-trigger)). |
| `A random pool needs an explicit allowed-model list` | A pool chooses a model but does not grant authority to use it. | Set `run.models` on this trigger, or `PI_ALLOWED_MODELS` on the worker. |
| `needs at least` | The cap is below the least any call to the trigger's main model, or to the model a job starts on, can be bounded at, so the runner would refuse every call to it before it is sent. That holds of the main whatever this host's list says and whether or not it has fallbacks, since a host whose list holds it starts on it. A listed or fallback model under the same cap warns instead (below). Never said of a model whose provider the hosts publish as bound to a subscription connection without paid extra usage (issue #1008): the cap does not count such a call, so no amount of it refuses one; with paid extra usage, or when the published status cannot be read, the model is judged as any other. | Choose another model, or set the amount it names ([costs](costs.md#a-job-cap-on-a-trigger)). If it is the deployment's cap that is too small, choose another model. |
| `could not be resolved` | The trigger's model or role resolves to nothing for any of its jobs, so every job would be refused before it spends. | Correct its model or its role. |
| `has no verified local cost bound`, `travels as max_completion_tokens` | No cap can bound a call to the model a job starts on, so the runner refuses it under any cap. A listed or fallback model warns instead (below), and so does a main with fallbacks, since the worker's selection answers `model-unpriced` and no container starts on it. | Choose another model. A local server takes the `maxTokensField` the sentence names ([egress](egress.md)). |
| `On every host this trigger's jobs would be refused as mcp-excluded` | The exclusions leave a server it names no way in, however a host routes it. | Remove the server from `run.mcp`, or keep a tool that reaches it out of `run.excludeTools`. |
| `No live host holds` | A name this change adds to `run.excludeExtensions` that every live host answered for, and none holds as a staged package or an overlay extension, as its last doctor run published it. Leaving it out would keep nothing out, while the file reads as though it did. Where a host cannot say, this warns instead (below). An Undo that would write such a name back says to edit it by hand. | Check the name, or run `pi-dispatch doctor` on the host that has it. |
| `The deployment's settings file could not be read, or is invalid`, `PI_ALLOWED_MODELS is invalid`, `The deployment's job cap could not be read`, `The trigger's project or role policy could not be read` | Something the judgement of a model or a cap needs could not be read, so it could not be judged. An edit that does not need it is not refused for it. | Correct what it names. |
| `this form cannot set` | The Add form's pasted JSON named a field that a new trigger gets on its own page once it exists: its job cap, its allowed models or fallbacks, its servers, its removed tools, its staged packages, or the extensions and extension tools it leaves out. This card is not that form: the sentence is here because it sends a person to this card. | Leave that field out and add the trigger, then set it on that trigger's page, never by a tool. |

**What it warns of.** What depends on the host (its overlay, its `.env`, its allowlist and its endpoints), and what stops a job only if
it makes that call. Another host may run the job, and a refusal at pickup is free and names its reason, so the preview says so, in the
worker's own reason, and Confirm stays. It speaks only of what the change touches, and a change of the model, the provider, a list or the fallbacks is judged on the entry as it will be, since those decide together what a job runs on. The check's lines end by saying what they read: "This reads this host's .env and
overlay; what the worker's own service environment sets cannot be seen from here."

| It says | Why | What to do |
|---|---|---|
| `is a model this deployment does not know` | On this host a job with no fallbacks would be refused as `model-unknown`. | Choose one from the catalog, or declare it in the overlay's `models.json`. |
| `could not be read or used for` | The overlay's `models.json` could not be read or used, so this host cannot run the model it names, and another model may be refused the same way. A pickup says `model-unknown`, with this as its why. | Fix that file. |
| `declares fallback models the allowed list does not name`, `is not on the models they may call here` | On this host a job with no fallbacks would be refused as `model-not-allowed`. | Add it to the list, or remove the list or choose another model. |
| `is outside this host's allowed models` | This random candidate cannot run on the observing host. | Choose an allowed candidate, or review `PI_ALLOWED_MODELS` on the worker. |
| `beside models an API key pays for` | The automation draws from a pool, its own or a shared one, that mixes who pays, and it has no limit of its own, so its jobs are refused as `auth-route-unbounded`. | Give it a number, or No limit. A review takes a number. See [what a shared pool may cost](model-pools.md#what-it-may-cost). |
| `No machine can run a job with` | Another agent than pi was chosen for a model of it, or has a share of its pool, and no machine can start it now ([agents](agents.md#which-agent-runs-a-model)). The line says why of each machine, and whether its jobs go on with other models or are refused, with the reason a pickup gives. | Do what the line says on that machine. Or keep the automation with pi, or give it another model. |
| `which is asked here` | That agent can't do what this automation asks, such as a limit in dollars ([what it can't do](agents.md#what-each-agent-can-do)). Its jobs go on with other models, or are refused as `agent-guarantee-missing`. | Keep the automation with pi, or give it another model. |
| `its pool has no share with pi` | The automation is kept with pi, and its pool gives its models to another agent alone ([agents](agents.md#which-agent-runs-a-model)). Its jobs are refused as `agent-not-allowed`. | Take the split between agents out of that pool, or give it another model. |
| `every fallback must be on the allowed list` | On this host every job would be refused as `model-failover-no-candidate`. | Add it to `run.models`, or to `PI_ALLOWED_MODELS` when the trigger has no list. |
| `On this host a job cannot use`, `and has no model left` | On a trigger with fallbacks, what the file and this host's settings hold against a model the job would otherwise try, with why. A job does not use that model, whatever else it has. With every one of its models held against, it is refused as `model-failover-no-candidate`. Which model a job then starts on is not said: a key, an egress entry, a cooldown or a busy endpoint can decide that, and no preview reads those. | Correct the model it names, or leave it if another host can use it. |
| `this trigger's model could not be resolved` | Its model or role resolves to nothing for the jobs of one project, and those would be refused before they spend. | Correct its model or its role. |
| `would be refused as` | The worker's own pickup check, on the entry as it would be: a server this overlay does not offer or turns off, a key that does not reach the job, and the rest of [mcp.md](mcp.md#naming-servers-in-a-trigger)'s reasons. | What the line says. `run.secrets` is set in the file, not on this page. |
| `On this host this trigger's jobs would be refused as mcp-excluded` | The exclusions leave a server no way in as this overlay routes it, and another host's may route it another way. | Remove the server from `run.mcp`, or keep a tool that reaches it out of `run.excludeTools`. |
| `so a job cannot use it under this cap` | A model other than the one a job would start on has a first call that does not fit the cap, or no cap can bound it. | Choose another model, or the amount it names ([costs](costs.md#a-job-cap-on-a-trigger)). |
| `A job on a host without` | What a host does with a server this change adds, whichever host runs the job: refused at pickup, before it spends, as `mcp-server-unknown` or `mcp-config-invalid`. The sentence goes on to name the hosts that have it, as far as they published. | Add the server to that host's overlay `mcp.json`, or read it, and decide. |
| `no skill named` | The hosts that answered list no such skill in their overlay, nor a staged package that holds it for this flow. A job there runs without its flow unless something else it loads holds it, such as its repository. A host that did not answer is not named. | Check the flow's name, or add the skill where a job can find it. |
| `What the hosts published could not be read` | The read failed, so nothing is said of which hosts have the flow it names, a server, or a name it leaves out: no host is claimed to have it or to lack it. | Read it, and decide. Doctor's run on each host publishes this again. |
| `No host that can say holds` | A name this change adds to `run.excludeExtensions`, which no host that answered holds, beside a host that cannot say: it published nothing, its record is old, or it left out its packages or its overlay. That host may hold it. | Check the name, or run `pi-dispatch doctor` on the host that reads unknown. |
| `is refused as job-image-load-exclusions-unsupported` | Said where this change is what first gives a job either list, of no host in particular. An image whose `dev.pi-dispatch.capabilities` label does not list `loadExclusions` has a runner that would ignore both, so the worker refuses the job, for free. It refuses a job with `run.excludeTools` whose scope has a role map the same way ([what a fleet needs](upgrading.md#what-a-fleet-needs-before-a-trigger-leaves-something-out)), and this line does not speak of that: a job's role map is set at its pickup. No host publishes that label to this page, and `run.image` can name any image, so nothing here says which hosts run such an image. The live hosts each reading the file says nothing of this. | Rebuild the job image from this release. The Image row says which image each host runs, and the label is on it ([job image](job-image.md)). |
| `No host is live right now, so no running host says` | The same with no live host to ask. The card's rows read what each host last published, running or not, so they can say a host holds a name that no running host vouches for today. | Check the name. |
| `which this change leaves out` | Doctor found the trigger's flow in that package on the hosts it names, so no tier above it held it there. A job there runs without its flow unless something else it loads holds it: another package, or a forge's repository, which is not on a host. | Keep the package, or choose a flow a job can find. |
| `is a subscription connection's adapter` | A job on that connection is refused as `auth-adapter-disabled`, before it spends. | Keep it, on a trigger whose jobs use that connection. |
| `is refused as package-canary-excluded` | Said of a schedule, of a name a host stages. A canary of a package its trigger leaves out would put it back in a job that keeps it out, and say nothing of the jobs it goes into, so [Updates](#updates) does not offer this trigger for that package. One already in line carries no such key, and is not refused for it. | Run the canary as a trigger that loads it. |
| `so it cannot confirm` | A name this change adds to `run.excludeExtensionTools` that no run of this trigger this page can read shows. An extension's tools are known only once it runs. | Check the name against what a run listed. |
| `stops before its prompt as exclude-tool-not-loaded` | What a job does with a name no staged package or overlay extension registered, even one a repository registers, where nothing was held back from it, it has no parent job and every extension loaded. Said of a name this change adds, and of every name the file holds where this change is what turns that on. [What a stop costs](exclude-tools.md#an-extensions-tools-runexcludeextensiontools) is that doc's. | Keep the name where each host's jobs load what brings the tool, or leave that extension out instead. |
| `stops no job of this trigger while it holds extensions back` | With `"packages": false` or a name in `run.excludeExtensions` the tool may be in what the job did not load, so a job runs, and its log and record name it (`loaded.tools.unmatched`). Said of a name no run confirms, and where this change is what turns the stop off. | Read a run's record if a tool you removed is still there. |
| `clears this` | The cap is above the floor and below a short task's first call ([costs](costs.md#a-job-cap-on-a-trigger)). | Choose another model, or the amount it names. |
| `could not be bounded here` | This page could not work out what a first call on this model costs. A host that does not know the model will not run a job on it, and one that does judges each call when a job runs. | Read it, and decide. |
| `of this host's .env could not be read as the worker reads it, so the deployment's job cap`, `in a line that could not be read as the worker reads it, so the deployment's job cap`, `This host's .env could not be read as the worker reads it, so the deployment's job cap` | A line of this host's `.env` that its reader cannot vouch for, a key in such a line, or a `.env` it could not read at all. The cap and the list it judged by leave that out, and another host reads its own. So a cap can be written that is above what the worker reads, and the worker then refuses the whole file. Where a shell sources the file, as on macOS, any line that is not blank, a comment or an assignment is named whatever it spells, since a shell runs it and it can set or unset any key: `. ./more.env` spells none. A key's own line beside it is not believed either. | Correct the line it names, and preview again. |
| `could not be read just now`, `pickup check could not`, `still reach a server could not be judged here`, `its line in the .env could not be read`, `The model catalog could not judge` | What the check reads could not be read, so it could not judge this. The sentence names which: a file of the overlay, or this host's egress allowlist. A pickup asks again. | Correct what it names, or try again. |

Any of these can stop a job at pickup, so what a preview says of an added server holds beside them: "a job that reaches its container connects to" it.

Either exclusion makes the proposed file need version 2 and job data version 3, and so does a row of the file that already holds one. The preview then reads each
live worker's release, and so does the Confirm, and each refuses on a lower one, none, or a registry it cannot read whole (a host row not read in time counts: that host may read less; so does a row Valkey answers with an error, or the registry's own index: that refusal names the key and the reply's code and says what the code supports, to remove or repair the key first for `WRONGTYPE`, to fix the Valkey user's ACL first for a missing permission, and to try again only where Valkey could not serve the read just then ([what an error reply's code means](service.md#what-an-error-replys-code-means))). It reads live workers alone, not receivers or stopped workers. A host that reads less would hold every job this file touches. A host
that publishes no version is from before issue #761: it drops what it does not know and can run a job wider on a clean record. The refusal names each, and what to do is to upgrade it
([what a fleet needs](upgrading.md#what-a-fleet-needs-before-a-trigger-leaves-something-out)). Where they all read it, it says "mini1 and mini2 each read what this change needs.", and with no live host, "No host is live right now, so no host's release could be checked." Neither says anything of an image, which has its own line above. It says what the write does to the file's stamp: "Stamps the file version 2:
a host from before 5.0.0 ignores that and runs this trigger's jobs wider, and a later host that reads less waits on every trigger's jobs.", "The file stays at version 2.", or "The file no longer needs version 2, so
this write takes the stamp off." A `"version": 1`, or one the loader cannot read, on a file that needs no more: "This write also takes the file's "version" line off: a file that needs no more than version 1 is written without one." A file that needs no more than version 1 asks no host, and any change to it keeps every other key's bytes.

**Who reads what:**

| Who, or which row | What they get | What it says |
|---|---|---|
| An operator, on a console that takes changes | Every line of the Edit tab with its fields, and the one form with the digest of the entry it drew. | |
| An operator, on a read-only console | Every line with its value, and the instructions, the task, what starts it and its hosts to read. No control and no digest. | |
| A viewer | Every line with its value, and what starts it. No instructions, no key's name, no control and no digest. | |
| An agent | What it may propose and what no tool reaches, on top of the Edit tab. Its lines say what its read holds, and one its read leaves out reads "not shown". | An agent may propose its skill, venue, model, turns, size and run options with dispatch_trigger_edit, and a person confirms each. Not shown: what no dispatch_* tool reads. |
| A watch rule | Its watch form (Watch something), with the digests of its source and of itself, and the few lines a rule has. | A change of its source here is a change for every rule that reads it. |
| A row the file did not give back | No form. | This row could not be read whole, so it can't be changed here. Load the page again. |
| A triggers file a newer release wrote, or one the page cannot read | No card. What starts it says that the file does not load, or that it cannot be read and the error's code. | |
| A triggers file the worker refuses that the page can still read: a key with no stamp, a row that is no trigger, a value the loader refuses | The card, from what the file holds, with its form, so the row can be fixed here, and every pill `unknown`. Before you change it says the file does not load, by what doctor last published of it or that doctor names why. | The worker refuses this file as it stands, so the rows say what it holds, not what a job gets. |
| A page whose Valkey read failed | The card, from the file it read, and no form: it says Valkey could not be read, so the page offers no change. History's runs say what is unread. | The rows say what the next job gets, from the triggers file. The run history could not be read just now, so this says nothing of what its runs had. |
| A page reached from a refused run | The form and this line, because the page's banner links other changes to that refusal. | A change made on this card is not linked to that run's refusal. |

**What a tool cannot reach.** `trigger-environment-edit` is a person's action (`rule("person", ...)`): only the console's own
process loads its planner, a test walks the tools' import graph to hold that, and no tool and no agent reaches it, behind a confirm or
not. pi's own `bash` is outside this, as it is outside every action ([Delegated agent control](#delegated-agent-control)). `dispatch_trigger_edit` keeps its eleven fields, flow, provider and model among them, and `dispatch_set` still sets the deployment's own
caps, behind a confirm wherever a cap could rise. A tool call carrying `run.maxCostUsd`, `run.maxSubscriptionUsd`, `run.models`, `run.fallbackModels`, `run.modelSelection`,
`run.mcp`, `run.excludeTools`, `run.packages`, `run.excludeExtensions` or `run.excludeExtensionTools`, or a near miss of one, is refused by name before anything is confirmed. Those
ten are the operator's to write, and a person at the console is the operator while a model's call is not.

### The Automations list

Automations (`/automation`, issue #1710, the WorkAutomationsCalm card) is everything that makes pi start on its own, in one
list. It replaced the Triggers list, whose address opens it, its filters with it (a schedule's kind as On a schedule, every
forge's as On the forge).

- **Needs a look** leads where something is wrong or waits for a person, each with its reason and the one button that helps; the first
  four stand there and the rest behind one line. It holds:
  - what waits on an automation, the most urgent first, as Needs you counts it (#1462);
  - a schedule that slipped, and a pool that is gone from the file;
  - what never takes effect, only where the files prove it (`neverTakesEffect`, [Triggers](triggers.md#rules-that-never-take-effect)):
    a rule an earlier one always takes first, labels that rule each other out, a schedule with no next run, a job cap
    above a dollar window it is held to, pause windows that together cover the whole week;
  - a file that does not load, and what of the page could not be read.
- **What starts pi**: one line for each automation, the ones used last on top, seven shown and the rest behind one line. A line has its switch, its
  name, a sentence with what starts it and the skill it runs ("When an issue is labelled `pi:triage`, pi runs triage."), its
  project (where its last run was), what it draws from (the bar of its [pool](#one-shared-pool) as it draws now, or its model) and its last 7 runs as dots. The
  filters count each kind and narrow the list, each a link: Needs you, On the forge, On a schedule, Always on, Watching and Learning, then a
  project. A kind that was not read has no count, and All has none then either.
- **A line opens in place**: what starts it, what it does, what it draws from and may cost, who may start it, where it runs, this
  week since Monday 00:00 UTC, its last run, its runs in 30 days, its next start and whether it slipped, what its options add, its rule
  number, and a line where its forge would surprise a person; then Open, Edit and Start now, which opens how it starts on its History tab, or Arm again for a spent one-shot. A
  count that is a floor says "at least".
- **The switch** is the rule's `off` field (#1484): Off applies at once, with the done banner and its Undo, and stops
  new starts only; On opens its preview. The switch of an always-on automation pauses and resumes it.
  A viewer reads each state with no switch, and a console that takes no changes draws none.
- **What they draw from**: each pool that something here draws from, with who draws now, how much of that runs on plans, what is
  left out, and the automations that use it. Where none draws from a pool it is not there.
- **The next 7 days**: a line a schedule, from today in UTC, with a mark for each day: ran, will start, or will be refused; a start inside
  a pause window that holds it stands where the window ends. Under them the quiet hours, a small bar of 24 hours for each day, grey
  where it waits. A window on a repository holds forge tasks, one on a folder its schedules, and one on everything both.
  Recurrences follow the owning worker's published timezone; where that is not known the line says so, and a published next start is still drawn. **Quiet
  hours** opens them in Settings.
- **Say what you want** hands a sentence to the [Assistant](fleet-chat.md) beside the page, which drafts it and
  shows its preview. With no Assistant it says so and leads to the form. Three starters stand under it, and All opens every one.
- **The rest of it**: Map, Check an event, Starters (with how many have an upgrade), Always on, Watch and dispatchers, and the files.

### A starter's state

**Yours**, on Starters, says of each starter you added the first of these that is true. What has something to do stands first:

| It says | When | What you can do |
|---|---|---|
| build3 has another copy of its folder | build3's current doctor record gives the starter's folder another digest than this computer's copy has, or says it does not read | copy the folder from this computer to that machine, then check it again: its page has both |
| 5.8.0 is out | this release's copy of a built-in starter differs from the one you added | See the upgrade, on its page |
| what it wrote was not kept | a starter from a folder or a repository whose ledger is from before version 2, which keeps no digest of its files | its upgrade writes that down first |
| Up to date | its files and entries are this release's, or its commit's. What you changed since is named on its page, and stays | nothing |

A built-in starter whose ledger is from before version 2 is judged by the files the built-in starters shipped, which this
release keeps a record of, so it says one of the others; its line offers **Record it**, which writes version 2 and changes
nothing else. A machine whose record is old, or whose doctor has not run since its upgrade, is not named: its copy is not
known. A viewer reads an upgrade's files and parts and what happens to each, never an entry, a file's text or the answers
given at apply. A starter's own page plans its upgrade from what is on this computer alone (a built-in starter's target is this release's copy), so it
reads no network; an outside starter's upgrade is a newer commit you type, read once at its preview. Settings, Updates gives
a built-in starter with a newer copy a row beside pi and its extensions. An agent token reads only how many are applied and
how many are in each state.

What could not be read is said where it would be drawn, never as none: the triggers file that could not be read or does
not load, the always-on automations, the learning ones, the schedules, the pause windows, and machines whose triggers
files differ, by name. A viewer reads every row, the week, the counts and the starters, and a line saying what is an
operator's and what is held back (an always-on automation's purpose, the triggers file's place).

### The event checker

The event checker is [Check an event](#check-an-event) (`/automation/check`), which took the Triggers list's **Which rule
would run?** with #1359. It describes an event and applies the same grouping and filters as the receiver.
The result identifies a match, special steering or parked routing, first-wins precedence and why the other
rules do not match. A comment can borrow another allowed flow while retaining the comment rule's settings.
The actor and author permissions are the assumptions you enter, not a live permission lookup. A real delivery's signature,
identity and repository are checked when it arrives, and so is whether a run is at work on the item or waits there for an
answer. Quiet hours, the queue pause, the job image, branch protection and every limit are asked later, when its run
starts. Nothing is sent or spent.

Under the match the answer says **What it would meet now**: each of those limits in the order the worker asks, in the
event's repository, with how it stands, where it is set, and the first that would make the task wait or refuse it. A
limit that could not be read says so and never counts as free. One whose answer is not settled yet says what it depends
on: the repository, which machine takes the task (one without the key, or on an older release), which model a pool
draws, or a free slot on a model server. Some are asked only when a run starts (a wait check, the forge's branch
protection, a machine's own answer), and the row says that. An event that asks for a date (the label
`pi:after:2026-12-25`, or `after 2026-12-25` in a comment) is said to wait until then. Type the item's number to also
see whether the same task and skill were asked in the last ten minutes: such an event joins that job and starts none. It
is a read: nothing is held for you, so the live check may differ. Where a rule that is switched off would have taken the
event, the answer says that first: it starts nothing until a person switches it on. **Never takes effect** then names
the rules the files prove can never start or run ([below](triggers.md#rules-that-never-take-effect)). Everyone who may
open the page reads both; the names of a lock and of a wait check are an operator's.

The checker is a viewer read, usable on a read-only console. Its JSON POST keeps comment text out of URLs; input is
neither saved nor logged, and results contain no private trigger prompt text. Invalid configuration refuses the whole
check. Loading, refusal and connection/session errors stay beside the form; a newer input cannot acquire an older answer.
Without JavaScript the checker explains that it is unavailable, and its controls remain disabled.

### Check an event

**Check an event** (`/automation/check`, Automations > Check an event) answers two questions in one place: which automation
is it, and would it run. Describe an event: the forge, the repository, what happens, who does it (an assumption you make:
nothing asks the forge), its labels and its number. A field another event asks for (a comment, a pull request's action and
author, a submitted review's verdict and summary, the labels a GitLab or Azure DevOps item had before) shows when it applies,
and **What other events ask for** names each. Press **Check**. Nothing is sent, queued, reserved or spent, and what you typed
goes in the body of one request, never into an address or a log.

The answer:

- **Then this starts**: the automation and its skill, then what the worker asks before it starts the task, in its own order: may
  it run now, is a slot free, can its model be used, has a machine room, who must agree, may it reach what it needs, is there
  money. A mark says each is fine. The first that says no is marked, says why, and has the button to the page that changes it,
  and what would come after it is not drawn. A comment that names another rule's skill runs that skill with everything else its
  own rule's, and the answer says so. A comment the receiver routes to a task at work or to a question is said with what
  happens if one is there: the check asks no queue. One that is switched off and would have taken the event is said first.
  With no winner, it says nothing would happen, and an operator gets **New automation for this event**.
- **Every check** opens under them: the seven groups with every row, what it comes to and where it is set. What comes after the
  marked one is asked again once that is fixed. A row that could not be read says not known and why. Branch protection is
  asked of the forge when a run starts: this console asks no forge, so the row says that. The live check may differ, since
  nothing is held for you here.
- **Why not the others**: the nearest ones with a reason in a few words (its label, its phrase, the forge it listens to, that a
  schedule starts it, that it is off or spent, or that an earlier rule takes the event first), and how many more.

**This one never runs** is there only when one does not: an automation the files prove can never start or run
([why](triggers.md#rules-that-never-take-effect)), with the button to the page that changes it. Under **The rest of it**, **What a
real one must also pass** says what a described event is never checked for: its signature, who did it, its repository, and that
it is not the same delivery twice; and **What other events ask for** names each field and when it shows.

**Check a whole triggers file**, there too, checks a file from git or an editor before it replaces the
one in use. Paste it or choose it (at most 1 MiB) and press **Check it**. It is judged exactly as
[`pi-dispatch triggers check`](triggers.md#check-a-file-before-you-swap-it-in) judges it, by the rules the worker, the
receiver, the poller and the watch collector load it by, against this deployment's settings as its services read them (the
console's own settings, else the deployment folder's `.env`; where the two disagree it says it cannot judge the file), as if
it stood where the deployment's own file stands. The answer names each service that would refuse it and why, which take it,
its rules by kind, its notes and what in it can never take effect, in the page's words: a rule by its number, a cap with its
two amounts, a setting by what it is. An operator also has the command's own words, folded under the answer. Nothing is
written and no service is told. A path in a reason is shown by its last name, as everywhere in the console.

Whether the folders a file names are on this machine, and whether a job's paths hold a folder this deployment keeps private,
is judged for an operator alone: for anyone else those checks would tell the host's layout, so a viewer's answer leaves them
out and says they are an operator's to see. So is whether a secret it needs is set (a watch source's signing secret, which
the file names, or the webhook secret), and which setting could not be told and where it is set: anyone else reads that the
file was not judged, and that why is an operator's.

Everyone who may open the page has the whole of it, a viewer too: both checks only read, so a read-only console keeps them.
The names of a lock and of a wait check stay an operator's, and so do the file's folder and secret checks. An agent's session reads
which services take a file and its counts, never a loader's reason, which can name this deployment's settings and folders,
nor what never takes effect. Without JavaScript the form stays
disabled and says why, so nothing typed can reach the address bar.

### The map

**Automations > Map** (`/automation/map`, the WorkFlowsMapCalm card, issue #1711) answers what starts what, and is anything
missing, from the triggers file, the folders' skills at their newest commit and the last 30 days of run records. It was Spend's
Flows map: `/spend/flows` and `/insights/flows` answer with a 308 to it, keeping `view`, `select`, `paths` and `project` and
leaving Spend's `range`, which it does not take. With `project=<id>` it counts the runs and money of that project's records
alone, says so beside the map, and links back to every project.

- **The map found** leads: a skill that is not there, a call to nothing, a rule that can loop, a setting that does nothing, a
  skill nothing starts. Three stand there, what is wrong first and each with its button, and the rest behind how many more.
  *Not there* is said only where every place the skill can be was read; where one could not be read it is *not found here*.
  With nothing missing it says so in one line, but only where every skill was read: a forge's skills are read by no map, and it says how
  many rules start one. What could not be read, runs or a part of them, stands on top of whatever was found.
- **What starts what** is a line for each rule: what starts it ("label pi:fix", "every night 03:00"), its skill, what that one
  chained to, and its runs with what they paid in 30 days. Red is not there. An outline is switched off or over. The rules stand
  in groups: one for each forge, one for the folders, and one for what is watched. The folders' group names each by its last name; the
  machine a folder is on is not drawn. Past 14 rules the page shows twelve, some of every group, and each group says how many more.
- **A line opens its rule** under it: its schedule, skill, folder, runs and last outcome in 30 days, its next start, what it paid,
  what it chained to, calls and may call, whether it may be chained to, the loops in its skill's text and, for a spent
  one-shot, the run that spent it, with **Open the automation** and **Its runs**. The opened rule is the address
  (`?select=<index>`), so it works without the script, and the line or Escape closes it again.
- **Map and List**: `view=list` says the same in words, a row a rule, with what nothing reaches under it.
- **The whole map** (`view=drawn`, a link where The map found opens and under the List) draws every skill a folder has, each as a box whose outline is its
  state, with its **Key**: what a rule starts; a step's `uses` ([declared steps](workflows.md#say-what-a-skills-steps-are)); a
  chain the run records hold, thicker, with how many times; a possible call, dashed, guessed from the text of a skill that
  declares no steps; and a schedule that starts itself again. A dot is a warning, a ring says other runs may chain to it. It
  keeps its size and scrolls inside its card; it has no zoom.
- **Not on the map** counts what it does not draw: runs whose rule is no longer there, chains refused by the gate or the
  limits, chains no one folder here holds, what it left out past its bounds (16 folders, 64 skills a folder), a shared or a
  rule's skills folder that could not be read, and the always-on and learning automations, which run no skill of a
  repository. Where the triggers file is missing or does not load, a banner says so and nothing else is drawn. Where the
  run records could not be read, it says so, and each rule's runs and money read "not read", never none.

It reads and changes nothing, so a viewer and a read-only console have the whole page. Whole folder paths are an operator's,
with **Full paths** (`paths=full`), for as long as the address says so; a viewer reads a folder's last name. An agent
token's copy keeps each rule's number, runs and money, the skills with their states and warnings, the lines, and a name of
one plain word; never a rule's labels, phrase or actions, a name with a space in it, or a folder's path: its rules stand in a
group that says where is not said, and a file that does not load is said in one word.

### Fire a cron trigger now

Fire now previews the reserve for a cron trigger with a scheduler in this deployment's queue. The tool
`dispatch_trigger_fire` takes its zero-based `index` from `dispatch_triggers`. Interactive calls require a
person's confirm. A headless call may fire unattended with the `PI_DISPATCH_AGENT_WRITES=1` grant
and explicit valid roots and hourly limits.
Both paths refuse commands and portfolio triggers, require a clean repository under `PI_DISPATCH_RUN_ROOTS`,
and require the flow's committed `SKILL.md` at current HEAD to set `ai-trigger: allow`. [A person sets
them](#what-agents-may-do-on-a-machine); the deployment pointer and the settings overlay carry none.

`PI_DISPATCH_RUN_PER_HOUR` bounds attempts with the same counter as `dispatch_run`. Preview does not
consume an attempt. Execution rechecks the trigger file, scheduler and admission gates, then counts the attempt.
A second fire in the same minute is refused; it may still count as an attempt. A successful fire keeps the
trigger's full model, image, secret and run configuration. Worker budget gates still run before spending.
The result links the new job and offers cancellation while it has not started.

## Secrets

Open **Secrets** in Settings (`/settings/secrets`). **Needs a look** leads, only while there is something: what can't be read, with the work it
stops, and a secret nothing uses. **Your secrets** has each by name, who uses it and when it was last read. **Where a value is** says why this
page never shows one: it stays where you keep it, the machine reads it, and the job gets it.

A line of **Your secrets** and the lines of **The rest of it** open what follows. The worst problem leads there: invalid env declarations, a name declared in both sources, empty resolver roots,
a resolver whose jobs will be refused, then one no live host serves. Refusing rows are tinted and say why.
Trigger links count rows from 1; a refused cron also names its next fire. A last resolve links its run.
No declaration date is recorded, so an unused profile says **no run in view**.

Bundle resolvers include declarations in both the `.env` and settings overlay. Each bound bundle shows its
project, resolver, format, fork-review rule, OpenShell endpoint hosts, opt-outs and the newest run's received
variable names, with its run and time. A project absent from projects.json is flagged. A project's bundle is bound
on its Settings page, under Secrets: the resolver, its reference (never shown back) and whether a fork's pull request
gets it, previewed as the triggers file's `secretBundles` with the reference not shown, a widening line, and Unbind.

Operators can declare a profile or bundle resolver in one form; a bundle also chooses dotenv or json.
The hint explains that the worker executes it as its own account, once per reference for a profile and once
per job start for a bundle. Only overlay resolvers must sit inside `PI_SECRET_RESOLVER_ROOTS`.
A relative path is refused under its field. Every preview and refusal shortens resolver/root paths to their
last folder. No response contains a secret reference, a value or a resolver's full path.

With Valkey not answering, the page draws the declarations from the settings overlay, the triggers file, the projects
file and the `.env`, read-only, and says what a run last received and which hosts serve a profile are not known. Where
the settings overlay could not be read or does not load, a profile or bundle resolver the `.env` declares says whether
the overlay declares it too is not known, and a name the `.env` does not declare is not called undeclared or missing:
the overlay may declare it. An agent's view of this page shows what `dispatch_secrets` returns: names, sources, the
roots' words, trigger rows, projects and variable counts, and says that a run's last resolve, the hosts that serve a
profile and the variables' names are not in that view.

Remove previews the settings diff and effect before its red confirm. Removing an overlay-only profile
refuses future jobs naming it before spend; removing an env/overlay duplicate ends ambiguity and leaves
the env resolver in use. It names the affected triggers. The script stays on disk; Undo tells you to declare
the same name again with the same resolver. A viewer or a read-only console has no declaration/removal controls.

**What a run gets** explains profiles, bundles, resolver execution, variable/output bounds, precedence, all
five bundle exclusions, and how local/Podman values differ from OpenShell placeholders. The safe agent read
`dispatch_secrets` goes further than this person page: it returns variable counts, never variable names,
paths, roots, references or values. See [Secrets](secrets.md).

## Connections

Open **Connections** in Settings (`/settings/connections`). It reads this deployment's sources on demand, and each form in it
changes one thing after a preview. A failed source leaves the other sections visible. Home and `/api/state` do not pay for
these extra file/lease reads.

The page itself is five short cards:

- **What needs a look**, only while something does: each problem with its way out.
- **Subscriptions:** each login with its room, and **Add a login**. It opens [Subscriptions](#subscriptions).
- **Where the code is:** each forge that is connected, whether its events arrive, and what is wrong where they do not; the folders jobs may
  work in; and a **Connect** button for each forge that is not connected.
- **Model keys:** each provider's key on this console's machine, first the ones that something uses and that are not there.
- **Of your own:** [MCP servers](mcp.md), model servers and private devices, with what waits for you.
- **The rest of it:** a line for each part that is seldom needed. A line opens its part under the page, and a link to the part opens it too.

What stands behind those lines:

- **Forges:** receiver port, configured forges and their triggering rows, auth source and job token, webhook
  verification and secret key presence, delivery identity, GitHub polling and who may fire. An unconfigured
  forge explains its 404 route. GitHub under `GITHUB_INGEST=poll` reads as polled rather than unconfigured: its route
  answers 404 too, and its auth, polling and who may fire stay shown. A missing `WEBHOOK_SECRET` on this console's
  host leads with a warning when GitHub is armed: the receiver refuses to start unless its service environment
  supplies it, and the warning's Generate secret writes one there and restarts the receiver. A `GITHUB_INGEST` the receiver refuses leads with its own warning in that place. An armed forge whose
  live receivers report but do not serve it says to restart the receiver, which arms a forge only when it starts. States pair a
  glyph with a word. Webhook method/key state and route/delivery identity occupy separate lines; polling
  shows its interval only when configured on. Phone fields keep readable label widths even for a forge armed
  by many triggers; numeric trigger links retain their full accessible names. Live receivers now name their host, actual listening port, bind category, version and beat age. Each served forge
  shows last taken/refused times and counts by outcome in 24 UTC hours; native disclosures give the hourly counts.
  The receiver start qualifies coverage: earlier hours say not observed, and the first partial hour names its start.
  Receiver names stay complete at phone widths, including unreadable observations. Unserved routes retain their
  last taken/refused times even after their 24-hour counts reach zero; routes without
  history stay hidden. Warnings name an armed forge without a reported receiver, unauthorized-only deliveries (check
  the webhook secret on both sides), deliveries reaching an unconfigured route, and a forge the receiver answered 503
  in the window (a lookup or an enqueue it could not finish): the count, that the forge does not send those
  deliveries again (Azure DevOps does, for about 3 minutes, then retries one still failing on probation for about 36
  hours while it sends no new events), and where to redeliver them, linked to that forge's page. It counts answers,
  so it reads "at least" after an incomplete read and a later redelivery that succeeds does not lower it. Under GitHub's
  polling a second line comes from the pollers' heartbeats: the host of each running poller and when it beat; "on an
  older triggers file" when one refused the current file and runs on the last copy that loaded, with
  `pi-dispatch triggers check` to run on that host for an operator and a sentence for viewers, and a problem at the top
  after any other; and, where the deployment runs a poller by the rule `pi-dispatch status` uses (`GITHUB_INGEST=poll`
  or `both`, or with it unset a `POLL_REPOS` that names repositories), "no poller reported" when no poller publishes one
  (a poller older than this release publishes none) and "poller not known" when the heartbeats could not be read. A
  GitHub App deployment that takes webhooks shows its installation's repositories as polling on and gets neither
  ([is it running](polling.md#is-it-running)). Unknown or
  incomplete reads never mean zero or healthy. The window is the current UTC hour plus the
  preceding 23; last-event times are kept independently. Queued, deduplicated, held, steered and accepted count as taken;
  accepted means a local event signal is durable, before a job is necessarily published or started;
  filter drops are separate. The forge's delivery history still identifies individual deliveries.
- **Egress:** policy posture, listed hosts and exact model endpoints, then each host's proxy check with its
  date and age. An absent doctor check remains unknown. A failed proxy leads with its latest refused run and fix.
- **Model endpoints:** id, host/port, keyless state and declared capacity. Fleet leases lead, followed by
  each host's own `n of slots`, linked host, beat age and scope. Agreed live bounds provide the fleet
  denominator; conflicting bounds have none. The console's local file declaration is labelled separately. Per-machine aliases and workers without
  `PI_WORKER_NAME` show host occupancy and say they have no fleet bound. Different shared slot declarations
  are flagged with "one server, one id"; independent per-machine capacities may differ. A reduced capacity
  can show more held slots than its new limit until existing jobs finish. A host's endpoint still appears
  without a declaration in this console's local file, with no invented address. Missing or unreadable
  publications say not reported or unknown; zero appears only after a successful observation. Newer formats
  are refused, and truncated or partial reads are labelled. Each host's failing endpoints-file doctor check
  keeps its own fix. Wider tables scroll in their own labelled region; focus it and use the arrow keys.
- **Private endpoints:** each device this deployment folder's `private-endpoints.json` declares, its host and port, how
  many jobs may hold it at once, and the triggers granted it, linked. An id a trigger names that this folder does not
  declare reads "not declared here". Each host reads its own copy and no host publishes it, so the table is this
  folder's; a file that does not load reads unavailable, and a host whose own copy does not load is a problem at the
  top, from its doctor. The agent view does not carry this table. A trigger's page shows `run.privateEndpoints` under By
  hand when it names any, and the trigger list a `private:` marker
  ([private endpoints](egress.md#private-endpoints)).
  Phone rows stack their labels. These facts are read on page load; reload to see a later beat.
  Provider rows name the first candidate set in the `.env`, or say none is set there, with the configured
  source at the row's end. Actual per-host credentials remain unpublished.
- **Notifications**, on a page of their own (`/settings/notifications`)**:** each machine with its two scripts, on a failure and when it needs a person, the fixed comments on a forge, and the automations with a comment that is kept up to date. Two switches on Settings turn either kind off for every machine ([the switches](notifications.md#the-switches)), and this page says so while one is off.
  The last ones of 7 days each say what the script ran for, how it ended, its machine and when: four of them, and the rest a press away, over up to 20 kept
  entries. An unread history is said as that, never as none. A good exit does not prove that a message arrived. Timing, arguments and exclusions
  are in the linked [hook reference](notifications.md).
- **MCP servers**, on a page of their own (`/settings/connections/mcp`)**:** transport, location, exposure, on/off and referenced variable names, with refused names and
  reasons. The worker's forge server is described separately; its version belongs to the image. **Add a server of your own** takes a name, an
  address or a command, and the variable that holds its token; it is kept in `mcp.integrations.json`, apart from the list an import from
  the host's own pi rewrites. A known tool is added on Integrations instead ([MCP servers](mcp.md)).
- **Staged packages:** exact package versions, receipt time and trigger opt-outs. Stage them with **Import pi
  packages**, which this console's own host's worker runs after a preview naming each extension and package
  ([Host operations](#host-operations)), its command folded below; the receipt does not record who staged them.

With Valkey not answering, the page still shows what the deployment's files hold: the forges and the triggers that arm
them, private endpoint grants, which triggers keep a status comment, the MCP servers and the staged packages. A banner
says the host registry and doctor's records could not be read. The egress card says the hosts' doctor results could not
be read, and Subscriptions says "Subscription status not known" (it says "not published" only where the
status was read and holds none). Models says the same of its subscription quota. The provider key card says a source of
provider references "does not load" where a file that names them was read and is refused, and "could not be read" where
nobody could read it.

Viewers read fixes as sentences without commands to copy. `dispatch_connections` provides a safe agent read
of names, hosts, receiver counts/times and key presence, with no credentials, references or full paths. See [Egress](egress.md) and
[Notifications](notifications.md).

## Subscriptions

Open **Subscriptions** from Connections (`/settings/connections/subscriptions`). It says which plans the deployment signs in to and whether they
have room. **Each login** stands first with [how full it is](subscription-auth.md#how-full-each-plan-is) and when that was read, the share its machine keeps for people, what uses it, [until when it is signed in](subscription-auth.md#signing-in-again-before-it-ends) and the button that signs it in again. **More of this plan**
  folds the rest: what each number means, the part of each model, what pi-dispatch did on it, and the provider's own page. **Which work uses which** has a line for
each choice of a project or an automation. **When one is full** has a row for each full one, [what pays for the next job](subscription-auth.md#the-credit-that-comes-with-a-plan): its plan, its credit, the next login, paid extra usage where that is on, or a wait. It says too when only
the limit of one family is full, so that the other models go on, what waits for a login and until when, and has the switch that lets new jobs take the next login. Behind its lines:

- **Subscriptions:** a card for every [login](subscription-auth.md#several-logins-of-one-provider) of a Claude, ChatGPT or Google plan: its name, plan, id and
  machine, whether it is the default, its state, its own limits (one of some models apart, with [which models it stops](subscription-auth.md#claude-community-compatibility)), the credit its plan includes and the work that uses it.
  Then when its sign-in ends, from what share its machine keeps a reserve, and whether a full plan may go on as paid extra usage, and up to what a job. An
  operator adds a login here, makes one the default, edits its name and plan, signs it in or out, reads its usage where its provider reports it, authorizes
  one trial of a full plan whose reset nobody knows, and removes it. **Change** beside the reserve opens that machine's setting. **Set paid extra usage** says up to what a job may cost
  [beside the plan](subscription-auth.md#paid-extra-usage), and **Turn it off** ends it. **Use it on another machine too** adds the same login there, signed out. A machine that takes no request from the console has the fold below open, with the commands. A viewer reads a login's id in place of its name and plan. An agent token reads the state
  of each login alone.
- **Which work uses which login:** everything, then the projects, automations and always-on automations that chose one, each linked to its page. A choice
  that names a login no machine has says so. There only with a second login of a provider, or a choice.
- **Go on with the next login:** [the ordered list](subscription-auth.md#going-on-with-the-next-login) of each machine and provider, off from the start. **Add** names a login that another
  machine keeps in this machine's file, so that its list can have it, and **Take ... out of its file** ends that.
- **One amount for each login:** [the credit that comes with a plan](subscription-auth.md#the-credit-that-comes-with-a-plan), what is left of it by our count, when it renews,
  whether its key is stored and who may use it. **Set the count**, **Change**, the key and **Stop using it** stand under each. Beside it: what pi-dispatch can't see.
- **Sign-in and its details,** a fold on each login's card: selected adapter and exact version, owner machine, compatibility, credential health, token expiry, refresh time and what the provider says of extra usage. Community adapters are labelled. A recognized package is not a verified installation, and connected means a credential record exists, not that a paid request succeeded. Credentials, profile details and private paths never reach this page.
  A [Google AI Ultra](subscription-auth.md#the-weekly-sign-in) card shows pi's client or your own, acceptance of Google's
  Unpaid Services terms, Google's notice and the last day of the weekly sign-in, separate from the short-lived token.
  **How each provider signs in**, under the cards, folds the three guides.
  A writable operator can [sign in from the browser](subscription-auth.md#signing-in-from-the-browser) or copy
  `pi-dispatch auth login CONNECTION_ID`, `logout`, `usage` (only where the adapter reads usage, never for ChatGPT) or an offered `trial` command to the owning host's terminal. Viewers, agents and read-only operators
  see safe subscription facts only. Other deployment metadata is not published in the agent Connections view.

## Roadmaps, the timeline and lists

The roadmap pages of Projects (issue #1363) show what each project works on next and why, and each is built from its card,
light and dark. A project's three are under its Roadmap tab; Timeline and Lists are views of the section, beside All
projects. Page by page:

- **A project's Roadmap tab** (`/projects/<id>/roadmap`, the WorkRoadmapCalm card): a row for each goal with its items in Now, Next and Later, the move pi suggests,
  what changed today, and a line for each other part of the page, which opens it. Its timeline is a tab of its own (`?view=timeline`, the WorkProjectTimelineCalm card), `?range=2w` draws two weeks of it, and `?repo=`
  keeps one repository's items ([the Roadmap tab](roadmaps.md#the-roadmap-tab)). An address that names a part (`#p-wrm-keep`) opens the page with that part, as before.
- **One item** (`/projects/<id>/roadmap/<item>`, its reference one segment of the address, the WorkRoadmapItemCalm card): the lanes
  with this one dark, why it is there, Move and Pin, what it waits for, what it may take, what it is a part of and what
  happened to it; the open items no lane holds are a line under The rest of it ([One item's page](roadmaps.md#one-items-page)). Each item on the tab's
  lanes and in its timeline's table links here.
- **The newest update** (`/projects/<id>/roadmap/update`, the WorkRoadmapRunCalm card), which the tab's Last update opens: what it asks
  you, what it changed and why, what worker code checked, and what it read ([An update's own
  page](roadmaps.md#an-updates-own-page)).
- **Timeline** (`/projects/timeline`, the WorkTimelineCalm card): at most four tasks of each project by title over the weeks, each with
  what it waits for in words; what your answer moves; and whether the goals make it. Every link as a drawing, the lists in time and
  what was done are lines under The rest of it.
  `?project=`, `?only=stuck` and `?range=2w` narrow it ([The Timeline](roadmaps.md#the-timeline)).
- **Lists** (`/projects/lists`, `?id=` naming the list, the WorkListsCalm card): the chosen central list in four lanes, each task by its
  title, what changed with Undo, and who may move its tasks ([Central lists](roadmaps.md#central-lists)).
An operator reads the goals, a goal's name, the flow's reasons and the titles pi-dispatch keeps of the items it worked on; a viewer reads
references, lanes, statuses, marks and pi-dispatch's facts (a goal's day, slack and path, never its name), with no form; an agent's token reads a list by its id and
references alone; a read-only console draws no button. Every move, pin, add, make, apply, keep as is, change of the
settings and change of a list is the action it was, with its preview, Confirm or Undo and its audit row.

Every address these pages had before opens them as it did: each page kept its address, and the queries it took still open
it (`?view=lanes` or `?view=timeline` and `?repo=` on a Roadmap tab, `?id=` on Lists). A link or a bookmark to a part of an
older page by its anchor lands on what took its part, since the page's script swaps the fragment in place: `#p-wtl-parked` is
Your answer moves these, `#p-list-lanes` and `#p-wl-board` the list's lanes, and `#p-wri-off` opens the line Not on the roadmap.

## The Projects list

`/projects` answers which project to open, on one line a project, in the projects file's order (issue #1708). The page updates itself.
A project's name opens its Overview.

- **Works toward**: the goals nobody named another goal over, the first two by name, and the number of the others. A viewer
  reads "a goal" and its day; the name is an operator's. A project with none offers an operator **Set one**.
- **What works**: a mark for each [part](progress.md) a person named, which opens Progress; the mark says how many of them work.
- **Needs you**: how many requests of this project wait for a person. No number is none, and "not known" is a list that could not be read.
- **Under its name**, only where something is off, the worst first: main fails, a health target is off, its share of the budget is used up,
  or a goal is late. More than one says "and 1 more".

What fits on a line stays there: tasks by lane, money, council and roadmap are on the project's own pages. With more than 12 projects the ones that
need a person stand first, then those where something is off, and **All 30 projects** opens the rest and says how many of them are such. A read that failed is one sentence under the lines.

**Coming up** has the next days of the goals of every project, a goal's own day or the day a completed one is proven, and the way to the Timeline. **Merged** has how many pull requests each
project had merged in 30 days, from the same report as [Outcomes](#outcomes). **The rest of it** stands there only when there is any:

- a change that [spans repositories](merge-grant.md#merging-a-change-in-several-repositories-together), with how many of its parts are ready and what merges first,
- the requests and the jobs in line that are of no project, with why: a machine, a subscription and an always-on automation are no
  project's, and a run's repository may be in none of them,
- the jobs in line for a machine that is gone, which Fleet says what to do about,
- a project whose id the console keeps for its own pages, with where its Overview opens.

The numbers on the lines, those of no project and those past the rows that were read add up to the number [Needs you](#needs-you) and the
sidebar say. A request that a project's council looks at first is not yours yet, so it is in none of them.

**New project** opens a page of its own, `/projects/new`, for the id, the name and the members, one a line. **Preview the
project** shows what would be written, and nothing is written before you confirm. A viewer, an agent's token and a read-only
console get no form. **Timeline** and **Lists** are the section's other views.

## A project's Overview

`/projects/<id>` is the first tab of a project, and updates itself (issue #1708). It answers how the project is; the rest has pages of its own.
Each panel is read on its own: one that could not be read says so in its place and leaves the others as they are,
and none of them shows a zero, an empty list or good health for something that was not read.

- **What is off**, a line on top, only where something is: main fails, with since when and who fixes it, or a health target is off.
- **Needs you**: the first request, to answer there, the next two as lines, and the way to all of them on Tasks. A request that the council
  looks at first is counted apart, and so is a To do that is held until a day.
- **The goal**: the first [goal](goals.md) the project works toward that has work left, with its day, its slack and its first open tasks, each with where it
  stands. **Change the goal** opens the form on that goal's own page.
- **What works**: this week in one sentence, each [part](progress.md) with its mark and the newest picture. Progress has the weeks. A viewer reads the counts alone.
- **Next**: the first items after Now on its roadmap, each with the goal it is for.
- **Delivered**, over 30 days: how many pull requests were merged, what each one cost, how many were reverted, and what the last goals were that it
  reached. These are the numbers of [Outcomes](#outcomes) for the same project and days, which **Outcomes** opens. Under it what the
  project paid in the budget's window, against its share where a split is set, with what is only held for its runs that are going.
  A count that may miss a run says "at least", and one nobody can tell is "not known".
- **The view it opens with**, where a person chose one that is not the built-in board.

**The rest of api** (it names your project) has a line for each other thing, with its value now. Each opens in its place:

- **How work runs in api**: each automation with what starts it and the steps its skill declares, then the council and the roadmap. An
  automation without a repository in its rule starts work in every project of its forge, so it stands on each, and a line
  says why. An Azure DevOps rule names a repository by its last part, and stands on the project that has it.
- **main**, where an [After a merge](triggers.md#after-a-merge) automation tests one of its repositories: whether it works, which opens [its page](#main-of-a-project).
- **Health**: each target against its bound, the ones that are off first, and what a repair would have started. Repairs are
  recorded and none is started.
- **Council**: its mode, its record, what it may decide and what it came to today.
- **What api knows**: the first note pi proposes, which an operator adopts or dismisses here, or how many answers stand and how many to look at again.
- **The week**: how many tasks finished last week, and what each was for ([the week](outcomes.md#what-a-week-came-to)).
- **Views**: which one it opens with, one that waits to be adopted, and **New view** ([a project's own views](project-views.md)).

Its members, limits, secrets and what its runs load are on its **Settings** tab, its runs on **Runs**, and its board on [Tasks](#tasks).

A viewer sees the same panels with references, numbers and times, and no words a person or a model wrote. A read-only console
draws no button.

A link to a panel of an older Overview or Projects list by its anchor lands on what took its part: `#p-wp-you` is
`#p-wprc-you`, `#p-wp-goal` is `#p-wprc-goal`, `#p-wps-grid` is `#p-wpc-list`, and so on.

### main of a project

`/projects/<id>/main` is one page about the default branch, where an [After a merge](triggers.md#after-a-merge) automation tests it. The page's name is the
branch's own, so "main of api". Home's line about a main that fails opens it, and so do the line on top of the project's Overview while main fails and the one under The rest of it.

- **When main still fails after the last round**, the page leads with the question and your answer: what each round came to, what does not work, which merges wait for
  you, and the choices with what each one does. It is the same request as on its task, so one answer closes both. For a merge that is taken out you get the pull request to merge.
- **Before that, nothing is asked of you.** The page says how main stands: works, fails with the round pi is in and the merges that wait, or not tested yet. "Not tested" and "not known" are never drawn as working.
- **What was merged today**, oldest first: one mark for a group of merges that got one test, red where main fails since, and the merges that wait at the end. With none today it is the last ones. Today is the UTC day, as everywhere in the console.
  The merge that broke main stands there as long as pi-dispatch keeps it (its newest 40), also one of an earlier day. How many others have no room is said under it, and **Every merge** lists the newest.
- **How pi checks main**: what asks for a test, the skill or the checks that prove it, where it runs and what one run may cost. **Change** opens the automation's form.
- **While main fails**: three switches, to hold merges of those files, to let pi fix it first, and to say it on open pull requests. Each opens a preview, and changes the automation
  (`main-set`). Where no automation fixes main, **Choose who** leads to the form.
- **The rest of it**: every merge with what its test said, the two ways to prove that main works, what waits and what does not, the step on a task's page, the automation, and the task that fixes it.

An operator has **Test main now** (`main-test`, a paid preview that names what it may cost; with the
repository's own checks as proof it is **Read its checks again**, and free; it is there too while a test that gave no answer waits half an hour
for its next try) and, while main fails, **Let them go on** (`main-let-go`, for this failure and no later one): a choice of the question where one is asked and a button elsewhere, on this page's request as **Let merges go on**. Its way
back is **Hold them again**. A project that tests several repositories has a line for each, and the page opens the one that needs you most. A viewer reads the state, commits,
numbers and times, and never what failed, a title or who opened a merge.
The automation's own Overview says the same of main in short. A round that an older worker counted has no line of its own, and the page then says only what it knows.

## One project

A project's **Settings** tab is `/projects/<id>/settings`. Its title is Settings, with the project and its members under it. An id
the projects file does not hold has its own not-found page. Where the file cannot be read, the page says so and shows no project.

The page answers one question: what may pi do here, and what may it spend? (Issue #1709.) What a person changes most stands on it. The rest is a
line with how it stands, and opens a page of its own. What the project spent and its newest runs are on its Overview, its goal and how
its roadmap is kept are on its Roadmap, and what its runs load is on its tab Runs. Each part reads its own source: one that cannot be
read says **not known**, the others stay, and nothing is shown as zero, as met or as the same on every host for want of a read.

- **Needs a look**, only when something does: a size its runs suggest or runs killed for memory, a health target that could not be measured,
  runs that load something else on one machine, and a council that is on and can't start. Each has its reason and one button. Where one of
  those could not be read, a line says which.
- **What pi may do here** holds what is on for every project unless this one says otherwise, a switch each: its
  [follow-ups](follow-ups.md) (issue #1309), its [drafted fixes](zero-touch.md#let-pi-draft-the-fix) (issue #1314), its **custom views** (issue #1329: whether a [page somebody drew](project-views.md#a-page-of-your-own) may show as a view
  here, with this project's numbers), **merging back to shadow** (issue #1315: whether the Assistant and other agents may put a merge grant of
  this project back in shadow) and the **model relay** (issue #1311: whether its jobs hold a token of their own or the model key
  itself). **Any site** (issue #1876) is the sixth, and off until a person turns it on: whether its jobs reach [every public site that nobody
  blocks](egress.md#any-site-for-one-project). Its preview says what those jobs hold and whether anyone may write an issue there. A switch that is turned off applies at once and has an Undo; one that is turned on opens a preview first, which for follow-ups
  says which automations send them and what each may cost. The model relay is the other way round and always previewed: off puts the key in the
  project's jobs. The switches are kept in projects.json (`followUps: false`, `anySite`, and the words of `optOut`), and a fleet whose hosts keep their own copies
  needs them on each. Taking a repository out of such a project, or deleting the project, ends that for it: the preview says so, and only
  a person can do it. A viewer reads their state.
- **What it may spend**: what was paid this week of its share, then a day, jobs at once, jobs a day and what one job gets. **Change** opens Money
  and size.
- **What pi does not ask again**: the newest answers kept for the whole project, and the way to all of them.
- **The other settings**: Council, Health targets, Kinds of work, Secrets and network, Quiet hours and Repositories, each with how it stands.

Its sections each have an address under `/projects/<id>/settings/`, with the list of all of them beside the one that is open; on a phone
that is one link back. A form opens under its own button, and every preview under what asked for it. Where nothing can be changed, the
section says why once, at its top.

- **Council** (`/council`, [councils](council.md#change-it-in-the-console)): how far it may go, its record, its members, what it may decide, your
  notes and its limits.
- **Answers** (`/answers`), [below](#what-is-settled-for-a-project).
- **Health targets** (`/health`, [watch.md](watch.md#health-targets)): each target with its repository or its script's name, its limit and what
  it is now. One that is off says since when and which issue is open for it, and stands first with those that are not known; the rest of
  a long list is folded. A target that could not be measured reads **Not known**, with the reason and the number it last had, and is
  never counted as met. **Change targets** (**Add a target** where there are none) opens one form a target, one to add a target to a
  source and one for a new source. Each is previewed (`health-set`), as its removal is: taking away the last target that opens an issue an
  automation can repair (`healthRepair`) names that automation as left with nothing to repair, and so does changing or deleting that rule
  on its own page. A viewer reads the table.
- **Money and size** (`/money`): a day, jobs at once and jobs a day at most; its share of a [budget split](allocation.md) with its weight and
  what it never gets less than, and behind it who applied the split, until when, and what it refused this week; and its
  [job size](#a-projects-job-size). Under it **Choose a login**: the [login](subscription-auth.md#which-work-uses-which-login) its work runs on for each subscription provider, or
  Same as everyone, with the default beside it, the machine the login is kept on and what is left of its included credit. An automation
  with a login of its own keeps it, and is named. The preview names the automations that change, the jobs in line, the machine they go to
  and who pays; Undo puts the last choice back. A viewer reads the choice by the login's id, and an agent token none. There only with a
  second login of a provider, or a choice. Who may use a credit is set on Connections and on an automation.
- **Kinds of work** (`/kinds`): the rules that say which label or automation means product, upkeep or the pipeline itself. **Add a rule**
  and **Take out** change one at a time, each with a preview and an Undo. [The week](outcomes.md#what-a-week-came-to) counts by them, from its next one on.
- **Secrets and network** (`/secrets`): the names a job gets and from which bundle, never a value, and which automations go without; the hosts
  this project allows and blocks beyond everyone's list (`egress` in projects.json), and what its jobs were
  refused in the last 7 days, with the hosts. A machine that records no refusals, or whose row did not answer, is named or said, so
  "none on record" is not "none". A viewer reads how many hosts, never which. An operator changes the lists on Fleet, Network, which **Change
  the network** opens at the project's own list.
- **Repositories** (`/repositories`): each repository or folder with its runs this week and its last run, the name people read, and **Delete**, which names
  everything that refuses it before any press.

A link to a panel of Settings from before (`#p-wps-council`, `#p-wps-size`, `#p-proj-members` and the rest) opens the section that took its
part. An agent's token reads counts, ids and closed words of these pages, never the name of a host a job was refused.

### A project's runs of a day

The project's tab Runs opens with **The last 24 hours**: what was paid, and its runs by outcome. **What started them** counts each automation's runs
of those hours, and the rest of it says how many jobs are in line. **Filter them in Runs** opens Runs on this project. With the history read in
part each count is "at least".

### What is settled for a project

**What pi does not ask again**, on the project's Settings with its newest ones and whole at `/projects/<id>/settings/answers`, lists the answers a person kept for
[all its tasks](questions.md#an-answer-for-the-whole-project) (issue #1568), the newest first: what was asked, when and on which task it was
answered, and the answer. A rule you kept with **Do this every time** ([when you don't agree](questions.md#when-you-dont-agree)) stands there in its own words: **Take it back**
takes it off, and **Change it** opens its words. **Let pi ask again** takes one off, with one free preview; the task it was given on keeps it. What a person decided of [what the goal waits for](roadmaps.md#what-a-goal-waits-for) is listed too. A viewer reads how many
there are, and none of their words. Where they could not be read the page says so.

### What a project's runs load

**What its runs load**, on the project's tab Runs, reads the records of the project's runs in the last 7 days (and, for an
operator, a **Used** line: the skills those runs read, the most used first, from the newest 200 runs' tool logs, or
"not known" where no run's job image says); Repositories
counts this week, so the two can differ. It says the runs differ by host, and how, when two hosts it can read differ, however few
runs it read, and it then says how few. It says they load the same only when every host that ran something has a record that says
so and the history could be read whole; otherwise it says how many runs it read and why it will not say more. A trigger that
withholds its packages is no difference, and neither is a canary. **A host's fact comes from the newest of its runs able to show
that fact:** pi and its image from its newest run on the host's own image, its packages from its newest run that did not withhold them, was no canary and kept
their whole list, and its overlay from its newest run with the overlay open and its whole list kept. So an update every host took is no difference
whichever trigger ran last, while a host still behind is. A run on an image its job named (`run.image`, `--image`) shows neither the pi nor the image
of its host, so a trigger's own image is no difference; its page still names what it used, and the pi line counts it by run. A version or an image no run shows is unknown, and an unknown one differs from nothing.
A list past its cap (16 packages, 16 overlay names) is cut short of what the run had, so it is neither the same as another host's nor different. Where any of these leaves a host unknown, the card will not say the same and says which. When the only reason it names is a choice (a job's own image, withheld packages, a shut overlay) and every run was read, it says so without a warning.
A package canary is an ordinary job on its host's overlay switch, so its overlay
counts, and so does a host's own `PI_GLOBAL_ALLOW_EXTENSIONS=0`; a model canary and a restricted run have the overlay shut by their kind. A
run with no agent loads nothing, so the card leaves it out and says how many it left out. A difference also draws a table of each host's runs, extensions and flows. **Missing** counts runs without their flow, with a failed
extension or stopped by an MCP server, and with anything in it the line is not green, however well the hosts agree. A run from an
older release, or one refused before its container, is counted as not read ([What a run loaded](#what-a-run-loaded)).

### A project's job size

**One job gets**, on Money and size, says the size a job is given, and **Why this size** where each half comes from and the size suggested. The chart plots peak memory over the
last 30 days, at most 50 measured runs, against the size each ran with (solid) and the suggestion (dashed); a red dot is a run killed
for memory. The verdicts for memory and for CPUs explain the sample and the host's CPU ceiling. It is measured inside the jobs, so it
advises. **Preview** with the size it suggests, on Settings under Needs a look too, adds or changes the project's row of scoped limits through the usual Confirm, and **The same change as
a call** has the exact tool call to copy, in the worker's own units; both are an operator's, on a console that takes changes. No
suggestion means no button, and **Suggested** says why: runs killed for memory ask for more than they have or than this host offers, or
there are not enough runs yet. It is the size it has only where memory and CPUs both fit. With the host registry read in part the size is judged against the hosts that answered, and
the ones that did not are named.

An automation can have [a size of its own](triggers.md#its-own-job-size), which its jobs get instead of the project's. **Given** then ends with
"unless its automation sets its own", and each such flow has a line with its size, what its own runs suggest and **Change its automation**. Where
several automations run one flow at different sizes, the line says which trigger gives which. A flow without one has a line when its runs ask
for another size than the project's. An automation that runs a command has a line of its own with its size. So has one that is off or has
run its one time: it starts no job now, so Given leaves it out, and only its jobs still in line get its size. Past four lines the rest are folded.

### A project's members, its share and Delete

Existing records keep the project recorded at pickup, also after its members change. A local folder appears by its last folder.
**Edit members and name**, on Repositories, uses the usual preview, with the lines of the projects file it changes under **Every detail**: a member that joins counts from the
next pickup, one that leaves can widen what it may spend, and written records keep their id. The name is previewed by itself; the id
never changes. While a secret bundle names the project the planner's refusal stands in place of the members' form, and the name can
still be changed. Triggers that are invalid or unreadable make the bundle's state unknown, never absent, and what the page says
of them never repeats the file's text or a secret's reference. Delete names the scoped limit, the bundle or the envelope floor that refuses it,
with a disabled button; otherwise its button is red. No allocation envelope means no share.

A viewer reads the chart and the facts, with no form, no call to copy, no preview of a size and no Delete.
With Valkey not answering, the page still reads the project from the projects file and its runs from this host's
files: its counts are "at least", and no form is drawn.
`dispatch_projects` includes safe spend/share, size suggestions/calls and edit/delete refusal facts; project
and sizing writes still require a person. See [Projects](projects.md).

### A project's Skills

**Skills** on a project's pages (`/projects/<id>/skills`) lists every skill pi can run there, in the order a job looks for one:
the repositories at their default branch and the folders at their `HEAD`, the skills folders its triggers name, the overlay
and the staged packages. **Needs a look** stands first, only where a file is broken: what is wrong, and a button that opens the line. Then each skill says:

- **What it does**: the first sentence of its description. A worker of an earlier release does not send it, and the name stands alone. A viewer
  and an agent do not read it, since it is a repository's own words.
- **Steps**: a dot for each one the skill [declares](workflows.md#say-what-a-skills-steps-are), "no steps", or "steps are wrong". "pi skips it" is a `SKILL.md` pi does not load, for frontmatter that is not valid YAML or has no description;
  "name taken" one whose name another file in the same place has first; "no skill's name" one whose own name no automation
  can start; "not opened" one that did not open or is larger than is read here; "still to come" one the machine had no
  time for, which is read again after a minute.
- **Started by**: the triggers that name it, a merge grant's review that does, or the step of another skill. "nothing starts
  it" is said only when every place a job would look first was read, and "not known" otherwise.

Choose a name to see that skill beside the list, on a phone under it: its steps in order with the skills they use, whether a job or an agent may start
it, what starts it, and its file and commit with its frontmatter. **The rest of it** has where each skill lives (the repository or folder, or the overlay
or package and the machines that hold it; "after acme/web's own" says that a job there loads the repository's skill of that name and not this one),
where a skill's steps show, and what steps cannot do.

**How it is read.** The console holds no clone and no forge credential. An operator who opens the page asks for each repository whose last
answer is more than 5 minutes old, and a worker that holds the credential and has the repository in its own projects file
takes it: one shallow fetch of the default branch, of `.pi/skills` alone, with the credential a job clones with. What it
reads is bounded: 20 repositories a page, 1024 entries under `.pi/skills`, 128 skills of one repository, 1 MiB a `SKILL.md`
and 45 seconds for all of it. The worker logs each read as `repository_skills_read`. The answer is kept 30 minutes in
Valkey. Every worker also says what its own overlay, its packages and the triggers' skills folders hold. A folder is read on the
console's own machine. No job, gate or bound reads any of it: a run reads its own skill at the commit it pins.

**What was not read is said**, one line each, and the skills that were read stand. Where a person has to do something the line
has the red mark and says what, and where nothing is listed it comes first: a forge that refused the credential (renew it, or
let it read the repository), a repository that was renamed or moved (write its new name in the projects file; its jobs still
run), a `.pi/` too large for a job, and one no machine took within 30 seconds because the ones that could are stopped, hold no
credential for that forge or run an earlier release. The rest mend themselves or need nothing: a repository being read, a
forge that gave no answer (tried again after a minute), a folder this machine does not hold, a machine that has not answered
yet.

**Who reads what.** Viewers read every name and step, the file's path and the commit. The frontmatter's text and who wrote the
commit are for operators. An agent reads which skills there are and how many steps each has, never a step's name. Only an
operator's page has a repository read: a viewer's and an agent's show what was last read, and a viewer's says so where that is
nothing. The page changes nothing, so a read-only console shows it whole.

### A project's Knowledge

**Knowledge** on a project's pages (`/projects/<id>/knowledge`) is what pi knows in one project (issues #1317 and #1708). An operator reads, what needs a person first:

- **pi proposes**: a note a run or an always-on automation left, with where it came from, the files it rests on and the day it ends,
  and **Adopt**, **Edit, then adopt** and **Dismiss**. Nothing reads a note until a person adopts it. A note in a form this release does
  not know, as a newer one may write it, is counted and said, never left out: it takes one of the 100 places too.
- **Is this still true?**: an answer whose file changed or is gone, whose review date passed, or whose words hold a character nobody
  sees, with why. **Agree again** agrees to it as it reads now, and its question opens it in the form. Until then no job, draft or council reads it.
- **Settled for the whole project**: what a person answered once for every task of this project, so pi asks it no more here.
  Opening one makes it a standing answer too, which names the run that asked where the console knows it.
- **What pi knows and how often it helped**: each standing answer with how often a kept draft cited it, and **Add an answer**.
- **The rest of it**: what each member of the project's council reads with every request, with the way to Settings, where it is written; and
  every answer with who adopted it and when, the run it came from, the files it rests on and how each is now (the same, changed since, gone, or not
  read since when and why), and when it is asked about again. An answer with no file and no review date says that nothing asks for it again.

The one form, for a new answer, one that is changed or a note that is edited, has the question, the answer, the repository or folder it is about, the files it
rests on and after how many days to look at it again. While it is open it has the page to itself.

A viewer and an agent's token read how many of each there are and no words. A viewer also reads how many answers are kept for the
project and whether its council has notes. What could not be read says so and is never 0.

Every change shows a preview first and asks a person's Confirm; the Assistant and an agent's token are refused. See
[What pi knows](knowledge.md).

### A project's Views

**Views** (`/projects/<id>/views`, issue #1328) draws one view of a project at a time: the one its address names (`?view=`), or the one
the project opens with. Its name heads the page. Each view the project has is a tab of it, the first six; "N more" goes to the list. The
page updates itself while open.

- **The view** leads: a board, a table, a timeline (it opens with today in sight), a matrix or counts of what pi-dispatch records: tasks, runs, the roadmap, spend, what
  became of the work, or an always-on automation's own page. It shows its first rows: six of a table, fewer where it has many columns, eight of a timeline, seven of a matrix, whose first six
  columns stand (five where they are days), twelve numbers, two cards a lane of a board and about five over four lanes (over every lane where they are the tasks' or the
  roadmap's own), and the first lines of an always-on automation's page. Of days it shows the newest. **All of this view** draws every row it holds (`rows=all`). An operator reads its title and its rows' titles; everyone else reads
  its id and the same rows by reference.
- **A custom view** (#1329): a [page somebody drew](project-views.md#a-page-of-your-own), in a sealed frame under one line that says who
  drew it and from when its numbers are. Where a switch keeps it from being drawn, the page says which one and how to turn it on. An
  operator sees how often it was opened, under Its shape.
- **Views of the project**: up to five others beside the board, each with a small drawing of its shape and who made it. **All** opens every one.
- **New view**, and **Change** on the view: a form that has the page to itself. Choose what it shows and its shape, then its fields. The form has the fields of that source and no
  other, so a field it does not have cannot be chosen. A column that stays ticked keeps its place and its label. The preview draws
  the view before the Confirm. On the project's Overview, **ask pi to propose one** beside New view opens the Assistant with the
  project named, and nothing is sent until you send it; it is there where an Assistant is switched on.
- **Proposed**: what a run, an agent's token, the Assistant or an always-on automation asks for, with who asks. They show nothing until a person takes one.
  **Look at it** opens a proposal at its own address (`?proposal=`), drawn as it would be, with **Adopt**, which makes it the project's, **Replace** over a view of its name, and
  **Dismiss**, which takes it off.
- **The rest of it**: Open the project with it; its shape, what it is made of and who sees it; all its views, with who made each, and Delete on one this release cannot read;
  the views from the repository, the files under `.pi/views/` at a commit, a file that is no view and why, and the choice of the
  repository; and Delete this view. The work board is built in, and a view of the repository is a file, so neither has Change or Delete, and the page says why.
A view the Assistant proposed is also drawn in its answer, with Adopt. The answer holds only the names of the project and the view; the
console draws what the project keeps under them, and you press Adopt in your own session. When the proposal changed, was adopted or
went away since, the card says so and has no button.

Making, changing, deleting and adopting a view are a person's: the Assistant and an agent's token are refused. See
[A project's own views](project-views.md).

### A project's council

A project with a [council](council.md) has its latest ones at `/projects/<id>/council`, newest first: the request, what the
council came to, what a person then chose and what it cost. Choose one to read it whole. Its address
(`/projects/<id>/council?run=<the council's id>`) stays the same for as long as its record is kept, 35 days.

- **What came of it** leads (issue #1709): the question, how many chose what, why it came to you, and **Answer**. While it waits or votes, or where something stopped
  it, that stands there with the one thing to do about it: a member flagged the request,
  there was too little to go on, a cap had no room, it failed, its worker never ended it, or a person was first. Of a council that decides:
  it settled the request, with the run that went on; how a person said no to it, and whether that run is known to have stopped; or it would have settled it and something moved first.
  **What was asked** opens the request as it was judged: quoted, its choices with their keys and what each does, its
  priority, how much it holds, and what the decision model took it for, or why it has no class.
- **What each one said**: a card for each member with its model, its first choice and its last, its reason, how sure it was and what it cost. **In full** opens the votes as a
  table, whether each had enough to go on, and what each member said the request is before anybody voted: what it asks to allow, the language,
  and how many things it leans on were found.
- **Why it came to you**: a line for each reason. **Every check** opens the seven conditions, each with the fact behind it. Worker code counts.
- **Of [a set of questions](council.md#a-set-of-questions)** the votes stand in one table, a column for each question, with the reasons under each. The count says of each condition how every question stands, and
  the page names the question that made the set yours. A viewer reads "Question 2" and never what it is called.
- **What they knew**, an operator's: the issue, how many choices you made before, and your decision notes, which **Change the notes** opens in the project's
  [Settings](council.md#change-it-in-the-console). **All of it** adds the project's files it was handed and what was chosen before on requests like this one. The issue's text is gone once a council ended.
- **The rest of it**: its cost and its time, the councils before this one, and this council's settings. **In full** opens the job (its run, its machine, its caps)
  and what a council can record.

**Decide now** takes the request over while its council waits or votes. It has a preview and a Confirm, costs nothing and is in
the audit log under your name. One that votes is stopped, and the votes it had stay beside the request as advice; one that has
not started never does. If the council finished before your Confirm, nothing is stopped and its votes stand: one of the two is
first, and the page says which. Then answer the request on its task, as any other. You never have to press it: an answer given
while a council votes wins the same way, so while it has the request **Answer** is there and is not the page's main button.

One of the [roadmap's requests](council.md#the-roadmaps-requests) is named by its issue, or as the roadmap's goals, and its button leads
to the project's Roadmap tab, where a person decides it. There each request a council looked at says what it came to, with the
way to its votes.

A run that a council let go on says so on its own page, **Let go on by**: whose council, the vote, and that no person answered.

The council's own run, on Runs, leads to its votes. It changed no file, so there is nothing to open, to try, to run again or to fork.

**Who reads what.** Viewers read the members, their votes as the choices' keys, the count, the job and its cost, and of the
request its priority and how much it holds. The request's words, the reasons, the earlier choices and the notes are for
operators. An agent reads the priority, the counts, where the council stands with its times, and the outcome, here, in `/api/state` and in its tools. Only a
person has Decide now, and not on a read-only console.


## Outcomes

Runs has a second tab, **Outcomes** (issue #1308; calm since #1713, the WorkOutcomesCalm card): what became of the work of the last 7,
30 or 90 days, whether it gets better, and what to change. It draws what pi-dispatch [wrote down about each run](outcomes.md), and
changes nothing. In sight, in order:

- **What became of it**, as one drawing. The first row is every pull request of these days, the second how they stand (merged, open,
  closed), and the third stands under the merged ones: held for 7 days, still watched, reverted, checks failed after the merge. A
  width is a count, and each part leads to its runs. A part too narrow for its word is named under the drawing. Six numbers
  follow: first time right, without you, time to merge, paid for each merged one, on plans for each at list price, and runs that changed
  nothing. Each share says how many it is of, and what was paid is never in one sum with list price. Under 10 pull requests there
  are counts and no percentage.
- **What to change**, only where there is something: at most three lines, each with one button. A folder in which pull requests of one
  automation went wrong twice or more, with the change that leaves it to a person ([what it learned](outcomes.md#what-it-learned)); an
  automation that makes work for itself; and runs that are in no number.
- **Does it get better?**: first time right, without you and paid for each, by week over the last 8 weeks, with now and then in words. A
  line needs 3 whole weeks, and a week with no merge is a gap and not a zero. How far back it goes depends on how long runs are kept
  (`PI_LOG_RETENTION_DAYS`, 30 by default).
- **What it was for**: the finished tasks of the last weeks by kind, and what each product task cost, in paid dollars and apart from
  that at list price. **The week** opens one project's week in full, with **Earlier**, **Last week** and **This week**
  ([what a week came to](outcomes.md#what-a-week-came-to)).
- **Where it goes well**: a line for each project, repository, automation, skill, model or forge: its merged, open and closed as a bar,
  first time right, time to merge and paid for each. A name narrows the whole page to it, and stands as a chip that takes it off again. Runs
  whose own record is gone are "not recorded", a line with no link.
- **The runs behind it**: the newest four, each with what became of its work.

And behind a line:

- **All** has the runs, 25 a page: the task, the run and how it ended, its pull request and how that ended, the checks at
  its head, the review, what followed the merge, and what it was paid. A part of the drawing and a number open the same table with their runs alone.
- **Every number** has the numbers with their counts and the split as a table.
- **What the numbers miss**: runs on a forge nobody follows yet (GitLab, Azure DevOps), left out of every number and share;
  runs nobody followed and since when; runs whose own record is gone; records that were trimmed, lost or written by a newer
  release; a machine whose `PI_OUTCOMES` is 0. While something may be missing a count reads "≥", and a zero reads "not known".
- **What it learned**, an operator's (a viewer reads that it is there, without a name), and **The words**, which says what each word means.

Records that could not be read, following that has not started, following that is switched off, and nothing in these days are
four sentences of their own, with no number under them. Where a machine's setting is off, an operator on a writable console
gets the form that turns it on for that machine, with its preview. A viewer reads every number and row, and no form. An agent
token reads the numbers and the runs, without the repositories and tasks, and no number of one repository. Spend and Models count with the same reader, so a
number is the same there.

## Zero touch

Runs has a third tab, **Zero touch** (issue #1360; calm since #1713, the WorkZeroTouchCalm card): what runs keep asking, how often a run
needed a person over 7, 30 or 90 days against a goal of 5%, and whether the last fix helped. In sight, in order:

- **The question they keep asking**, for operators: the group of similar questions with the most runs and, where pi
  [drafted a fix](zero-touch.md#let-pi-draft-the-fix), the line it wrote for the instructions with what that did on kept runs. **Add to instructions** opens
  the exact change to the triggers file; **Edit first** and **Try on kept runs**, which holds
  [a command to copy](zero-touch.md#try-it-on-kept-runs), stand beside it. The page never quotes a question.
- **How often a run needed a person**: the share with the interval before it, week by week over the goal's line.
- **Did the last fixes help?**: how often each of the newest fixes was asked before and after, over equal spans, with **Undo** of the
  last one.
- **By project** and **Why they needed one**: a bar each, the longest first. A project narrows the page to it, and a cause
  opens what counts as one and what lowers it.

And behind a line:

- **Every number**: touches per 10 attempts with the change, and a word (Under goal below 5%, High from 30%, Above goal between);
  attempts with no person; questions; approvals; the zero-touch
  streak and whose it is, where 30 days make a zero-touch project; the hours runs waited for a person, the median and what waits
  now; and what was answered from a draft. A window covered in part says from when, and why.
- **Every question runs keep asking**: each group with its runs, **Name this group**, its draft and **Add
  to instructions**. A fixed group stays, with "none since" where no question came back. **Group it** starts the small paid job that groups a
  question, and **Draft a fix** has pi write the sentence, as a paid job you confirm. **Questions and drafts** sets what is kept, which model groups and drafts, and what each may cost.
- **Every project**: a meter with the goal's tick, the change against the interval before, the days since the last touch and the
  most common cause. A project opens to its repositories and folders, and **Open as runs** lists the touched runs.
- **Every fix**, each with [a word for how it does](zero-touch.md#see-whether-a-fix-helps), and **Undo**.
- **What counts as a touch**: the six causes as one bar for every project, each with its count and a link to its fix, and by
  project in a fold, with each project's counts in words under its bar.

A viewer reads the numbers, projects, causes and fixes, with no question groups, no person and no instruction text, and no
Sandboxes tab. Until tracking has started, or when the report could not be read, one panel stands, and says so. All
writes are for operators, and grouping and drafting are capped jobs a person confirms, not a page-load model call. Read
[Zero touch](zero-touch.md) for counting rules, opt-in private capture, retention, source-linked fixes and settling
incomplete accounting.

The touched-run view uses `touched=1` with `days=7`, `30` or `90` and optional opaque `scope`; these page controls
persist through pagination and live updates. A page that fixes something may carry `becauseRun=<retained refusal id>` to
link their confirmed changes to that refusal. That is for a change to a file: the envelope, a priorities plan and an
allocation revert write Valkey and take no `becauseRun` (the field is refused by name, 2026-11-23, #987). What tracks
such a fix never answers in the change's place: a change that was refused, or that failed, says so in its own words
whatever became of its accounting. What it could not take back is in the console's log, one line per event with its
cause: `console: Zero touch accounting needs repair (<event>: <cause>)`, where the cause is an error's name and code,
with its message only when that is one of the console's own fixed sentences, so never a stored value. Of a change
whose accounting did not finish and whose file does not show it, the Zero touch page says that no settle records it
and when its record ends.

Opening the Zero touch page, or the touched runs list, writes nothing (2026-11-25, #1076). When an earlier write left
accounting unfinished on this host (an action that ran and whose touch was not recorded, or a fix whose change landed
and whose completion was lost), the page says how many wait. Where that is all that keeps the touch rate from being
counted, the rate's panel alone says so: "Zero touch is waiting for 2 actions to be settled". An operator on a writable
console settles them with **Settle them**, then the preview's button: the preview lists what it records, and the press
records each once and never runs an action again. Settling twice records nothing twice, and the worker's daily sweep
also records unfinished touches on a host that shares the logs folder. A viewer, and an operator on a read-only
console, see who can settle. An action interrupted before it said whether it ran stays unknown: a settle cannot prove
it. A change the console knows was not made, whose refusal Valkey did not take, waits for the same settle (2026-11-25,
#1072): "1 change that was not made is waiting to be settled". The settle closes it, and it is never listed as a fix,
whatever bytes its file shows later ([Zero touch](zero-touch.md#fix-a-recurring-cause)).
Ordinary record-field filters remain unchanged.


## Delegated agent control

Upgrade the console and the host’s `pi-dispatch` before adding an agent token. Older versions reject the whole
access file when it contains an unknown role, which also blocks sign-in, doctor and console service installation.
From 5.0.0 on, a role a console does not know is kept and signs in nowhere instead
([Managing tokens](#managing-tokens)), so the order matters only for hosts and consoles older than that.
Create the token on the host, print it once and keep it outside job-visible folders:

```sh
pi-dispatch-console token add --name automation --role agent
```

An agent reads a redacted viewer copy: typed counts and reason tokens, without job/operator prose, variable names,
resolver paths or private answer data. It uses the same preview and single-use Confirm tickets as an operator.
Every action shows one policy and its reason: unattended, person-confirmed, or person-only. An answer to a parked
question or a decision on an approval is person-only too, with one way in beside the person's own forms: the
Assistant's card, which the person confirms (#1292); no agent token or tool reaches it. A cap decrease is
unattended only when the file explicitly sets the old cap. Raising, unsetting or inheriting one requires a person.
Undo is checked again; it cannot raise a cap an agent just lowered. Revocation ends sessions on their next request.

The pi tools use the same planners and policy. With a UI, every model write asks a person. Without a UI, unattended
writes additionally require `PI_DISPATCH_AGENT_WRITES=1`. Disable pi’s own bash,
write and edit tools for such a session; those tools are outside the dispatch action policy.

#### Failed jobs from a terminal

A failed job stays in the queue for up to 31 days, also when a later run did its work. You can tell a session in your terminal
"clean up the old failed jobs", and it does that with these commands. It needs an agent token as `PI_CONSOLE_TOKEN`, and never
the queue's address or password.

```sh
pi-dispatch failed list
pi-dispatch failed remove --replaced --preview
pi-dispatch failed remove --replaced
pi-dispatch failed remove --all --before 2026-12-31
pi-dispatch failed remove gh-7b21 gh-7b44
```

- `list` gives each failed job, the newest first: its id, its issue, pull request or folder, its skill, when and why it failed, its attempts, and the later run that
  completed the same work. It shows 1000 at most, and says how many more there are. "No later run was found" is no proof that the work is undone: a person may have done it.
- `--replaced` takes only the jobs whose work a later run completed. Where that can't be read, it removes nothing.
- `--all` takes every failed job. `--before` leaves the ones alone that failed on that day or later. The day begins at 00:00 UTC.
- One removal takes 100 jobs, as **Remove all** does, and says how many are left.
- `--preview` names the jobs and removes nothing. `--json` is for a program.

Each job is looked at once more right before it goes. One that was tried again in between stays, and the command names it. The records
of the runs stay. A removed job can't be tried again. None of these commands tries a job again, since that starts a paid run: that stays yours, in the console.

Every removal is a row in the [audit log](#the-audit-log) with the token's name. With your own operator token the command asks you
yes or no first. A viewer's token can't use it.

#### A session that handles your requests

You can tell a session in your terminal "that one is done, close it", and let it do that for you. You give one agent token
the right in **Settings > Access**, under **Handling requests for you**. It is off until you do.

1. Make a token for the session, as above, and give it a name you will know in the log: `my-terminal`.
2. In **Settings > Access**, press **Let it** beside that name. Tick the projects and what it may do, set the most it may send and spend in a day, and choose when it ends (90 days at most). Then confirm.
3. Put the token in that session's shell as `PI_CONSOLE_TOKEN`.

The session then has these commands:

```sh
pi-dispatch requests list
pi-dispatch requests show 3f9a1c0b7d2e
pi-dispatch requests withdraw 3f9a1c0b7d2e --on-word-of "yes, close it, I did that yesterday" --reason "Done by hand" --link acme/web#12
pi-dispatch requests answer 3f9a1c0b7d2e --choice per-account --on-word-of "do it per account"
pi-dispatch requests report 81c04e7a92bb --outcome done --reference "PO 4417" --on-word-of "I ordered it, PO 4417"
pi-dispatch requests tick 81c04e7a92bb --step 2 --on-word-of "the second one is done too"
```

- `answer` takes one of `--choice`, `--text "<words>"`, `--approve` or `--decline`. A request with more than one question takes
  `--pick <question>=<choice>` or `--say <question>="<words>"` once for each. `show` prints the names to use.
- `report` says how a To do ended, `done` or `cannot`. It takes `--reference`, `--date` and `--note` where the To do asks for them.
- `tick` marks one step of a To do. With `--undo` it takes the mark off again.

`--preview` says what would happen and sends nothing. `--json` is for a program. An id may be cut to its first 8 characters or more.

- **It sees only the projects you ticked.** A request of another project does not exist for it.
- **It says on whose word.** It must quote what you said, and give a reason to withdraw one. The [audit log](#the-audit-log) keeps both, with its own name and yours.
  The run and the task say who withdrew it, for whom and why, to people who change things.
- **It has a limit a day.** An answer and a report each count as one, and a tick counts as none. The form suggests 10 a day and $20 for the
  runs they start. A run counts for the most it may cost. A run on a subscription costs you nothing extra, so it counts as an answer
  alone. A paid run with no maximum, or one whose cost can't be told, stays yours. The day begins at 00:00 UTC.
  A run counts as free only when every model it may call is, also those of your [model roles](model-roles.md).
  A review that such a run gets, and a next task it starts, have limits of their own and are not counted here.
- **Everybody can see who it was.** The comment on the issue says "Answered from the operator console by the agent my-terminal for rob". For a question it has the answer with it. The run and the task say it too.
  A task on a folder has no issue to comment on, so there the run says who withdrew its question.
- **You can take an answer back** until its run starts, with **Withdraw** on the task, as you can with your own. It still counts for that day.
- **Home shows it.** Under **Today** stands how many answers each session sent, with the way to them in the audit log and a **Stop**.
- **You stop it at once.** Press **Stop** on the same page. Its next call is refused, also one it had already previewed.
- **It can't give itself more.** Only a person gives, changes or stops this, and never from a page or a card.

Some requests stay yours, whatever you tick:

- an approval, and a change to a protected file
- a higher limit, a merge, a secret, a sign-in, a goal, an answer rule and who has access
- opening a website for a job, how a task ends, and keeping an answer for the whole project
- a question about a `main` branch that fails, since its answers let merges go on
- the report of a To do that a review asked for, since a merge may follow it
- the answer to a task on a folder, which also says from which files pi goes on
- a request that a council still has
- a question an always-on automation asks on its page, which belongs to no project
- an owner's decision, unless you tick that too

With your own operator token you read every request with these commands, answer it, report it or withdraw it, and each change asks
you yes or no in the terminal. An approval and a question of an always-on automation are handled on their page.

If **Stop** is refused because the audit log can't be written, use `pi-dispatch-console token revoke --name my-terminal`: the token then
does nothing at all. A grant also ends when the token of the person who gave it is made anew.

**What this cannot do.** pi-dispatch can't check that you really said the quoted words. A session that runs under your own account on
the console's machine can also open the tokens file itself, whatever you ticked. The right limits the token, not that account.
The words of a request come from a run, and through it from issues and pages, so the commands mark each line of them.
A run goes on with whoever paid for the run that asked. Where a key paid for that one, or nobody wrote down who did, it counts as paid
here, also when another machine has a subscription for it. One rare case is not seen: a run in a saved conversation that turned out too
old begins anew, and a machine whose login is no longer its default may then use a key.

#### What agents may do on a machine

Three limits, each a person's to set, machine by machine: this console's own in Settings > Access, any machine's in its `.env` file under Settings > Defaults for every job:

| Limit | Setting | Unset |
|---|---|---|
| The folders an agent may start a run in | `PI_DISPATCH_RUN_ROOTS` | none |
| Runs an agent may start an hour | `PI_DISPATCH_RUN_PER_HOUR` | 3 for `dispatch_run`; Fire now and a re-run need a number set |
| Changes by a pi session with nobody at it | `PI_DISPATCH_AGENT_WRITES` | off |

- **A person alone.** Each change has a preview and a Confirm, and a folder more, a higher number or the switch turned on stands on
  its own line. No agent token, tool or card of the Assistant can change one.
- **At once for agents.** The console and a pi session read them at each call. The worker, which runs the tasks of a folder, takes the
  first two after a restart, which the preview offers.
- **The narrower one wins** where a pi process was started with a value of its own and the file has another: fewer folders, fewer runs,
  no writes. A wider value in the shell counts no longer. A process that could not trust the file
  when it started takes what the file says as soon as it can be read, and a limit the file does not name holds no longer. A number of runs an
  hour below 3 stays, since 3 is what holds where nothing is set.
- **The machine judges a folder you add.** It has to be there, and it may not hold, or lie in, what the machine keeps for itself:
  the deployment's folder, a file or folder its settings name, the system's folders (`/usr`, `/etc` and the like), a folder it finds
  programs in, and in the home folder every hidden folder (`.ssh`, `.config`), `Library` and `bin`.
- They come from that machine's `.env` only while the file is the account's own and nobody else can write it, never from the pointer.

Agent Fire now and local/cron re-run require explicit `PI_DISPATCH_RUN_ROOTS` and `PI_DISPATCH_RUN_PER_HOUR`. Current HEAD flow permission, realpath containment, a clean tree and the shared hourly
attempt count are checked again before enqueue. Commands and portfolio starts refuse; a forge re-run stays with
a person. These starts still use the chosen trigger’s model, secrets, turns and forge token and can spend outside
its schedule. The worker’s own gates apply when it consumes the job.

Audit filters include `role=agent`. Home’s count uses this console host’s verified applied-write receipts
since UTC midnight, not a fleet total or a pre-write intent. Partial/unavailable counts say so. Its audit link has
the broader retained history. A missing receipt after a successful write is an accounting warning, not a reason
to repeat the action. Interactive model proposals are audited as agent writes; their human confirmation still
counts as a human intervention for Zero touch.

## Cited answer drafts

[Answer rules](answer-rules.md) start an isolated, capped draft job when an eligible run parks. Its line in
[Needs you](#needs-you) says that an answer is drafted; opened, it says too that the draft job is on its way, or why none was
made, and shows an operator the draft, the sources it cites, and its class with both probabilities against the rule. The
question and draft stand on [the task's page](#a-tasks-page) too, with every class it weighed, and Open the draft fills the answer, and on the pages of the run that asked and the run that wrote the draft. Preview and Confirm send
it as the signed-in person’s answer, naming its draft run.
Editing it is allowed. Dropping it changes no question. “Don’t draft these” opens the rule at that kind of question, with
a narrower rule a person previews and confirms, or classify-only when it is the rule's last kind.

Viewers and agents see that a question waits, that a draft exists and who answered. They see no question, draft,
sources, probabilities, rule or standing answers. Operators can read `/parked/rules`; only a person may adopt a
standing answer. The adoption checkbox prepares a separate preview after sending; it does not silently save text.
A draft that cites a standing answer that is [held back](knowledge.md#an-answer-that-is-held-back) is not offered until a person agrees to that answer again.
A successful send followed by a refused adoption remains a successful send with an unsaved standing proposal.


## Models

Open **Spend → Models**. The page is not live and says when it was drawn; Reload reads again.

| Panel | What it says |
|---|---|
| Needs a look | What stops a model or a pool, or soon will: a login that is signed out or whose sign-in ends soon, with the button to its steps and, for a login that no pool uses, how many jobs wait for it; an automation whose pool is gone, a role that resolves to nothing, a file that could not be read. |
| pi suggests | The change the numbers speak for, with a button that opens it filled in. Nothing changes unless you confirm it. |
| Pools | Every [shared pool](model-pools.md), one line each: who draws now, how much of that is on plans and on API keys, which model is left out, and the automations that draw from it. Above 8 pools each is one short row. |
| Who does what | Every role with its model, and the automations that run on one model without a pool. |
| What runs each model | Only once an agent other than pi was tried: each provider that has a choice, with the agent that runs its models and the limit it draws from, and the others in one line ([agents](agents.md#which-agent-runs-a-model)). The names are what pays: the plan, the API key, or both where one automation is on each. |
| Used of each plan and key | What each plan's windows and the OpenRouter key have used, and when each starts again. |
| The rest of it | The ways to the pools of one automation, every model, the comparison in full, a canary, the paid check, what cools down and the models that retire. |

In every bar, **blue is a plan and black is an API key**. A dashed segment is a model that is left out now, such as one whose
login is signed out: the others share its part until it is back. A grey one is a model of which nobody knows who pays: its work
may use only some of your logins, and the [groups](subscription-auth.md#only-this-login) that say which could not be read from `triggers.json`. Put them right there. The order of the models never changes.

What could not be read is said as not known. It is never drawn as nothing or as zero.

### One shared pool

Click a pool. Its page shows:

- **Its mix**: the share you gave each model above, and who draws now under it.
- **What it merges for each automation**: of the pull requests each model worked on, how many were merged. Under 10 the page
  gives only the count. An automation's own limits stand under its name: a pool has none.
- **Its models**, each with its state and its runs, and **pi suggests** where the numbers speak for a change.

From there you can:

- **Change it**: its weights, or its models with two empty rows for new ones. The bar moves as you type.
- **Use it in another** automation, or in the review of one.
- **Make a copy** under a new name, or **a version for one project**, which that project's work draws from in its place.
- Give one automation **its own copy**, which later changes do not reach.
- **Delete** it, once nothing draws from it. Else the page offers to move its automations to another pool, or to give each its own copy.

Every change is one preview and one Confirm:

- It names the automations it touches, the jobs in line that draw from the pool as it will be, and the retries it refuses because
  their model leaves the pool.
- An automation that needs a dollar limit for the change (its pool would hold a plan and an API key) is asked for one there. The
  limit is saved in the same write.
- If the file changed since the preview, Confirm writes nothing and asks you to look again.
- The change has an Undo, and a row in the audit log.

Tools, the chat and an always-on automation read the pools and can't change one.

### A pool on an automation

**Use another pool**, on an automation's page and on its **Edit** tab, opens **Its model**, which is one of four: one model, a [role](model-roles.md), a shared pool, or a pool of its
own. With a shared pool you pick it from the list and set what a run may cost under it. **Review after it**, a line of the Edit tab, gives its
review a pool of its own, also where the review is its merge grant's. **Share it** gives a pool the automation already has a name, so that others can draw from it too.

The pool is named on the automation's page, on a job in line, on a run and in the terminal panel. A run says which model it drew, and
the share that model had then.

### Every model and its numbers

**Every model** on the Models page opens `/spend/models/all`:

| Panel | What it says |
|---|---|
| Needs a look | A role that resolves to nothing, a price that is missing, a pool candidate that cannot run, a file that could not be read. |
| Pools | One table for each automation that draws its model from a pool, its own or a shared one: each candidate, its share of the draws, how often it was drawn in 7 days and whether it can run now. Where [the logins it is held to](subscription-auth.md#only-this-login) leave none for one of its providers, every job of it is refused, so each of its models is left out. |
| Compared by what they delivered | What each model of one pool, or of one role with one skill, delivered in 30 or 90 days ([below](#what-each-model-delivered)). |
| pi's advice | The change the numbers speak for on a role or an automation's own pool, and the bar an advice must pass. Nothing changes unless a person makes the change. |
| Who does what | Every role with its model, its fallbacks in order and the automations on it. |
| Cooling down | Each model a provider refused and until when, with **Clear cooldown**, and each job that waits for a model: every model it tried, what holds each and when the first is free. |
| Each on its own login | Where automations with the same pool run on [different logins](subscription-auth.md#which-work-uses-which-login): which model can run on which login, which is left out and until when, and which goes on with its plan's included credit. |
| Plans and the key | What each login's plan has used, what is left of the credit it includes, and the OpenRouter key's budget. Never added up: one is a window, the other is dollars. |
| Models in use | Every model a role, a pool or an automation names: its provider, its price, its dollar windows and its state. |

### What each model delivered

Two models are compared only on the same work: the candidates of one random pool, or two models that filled one role for one
skill. A pool hands out its runs by chance, and the table says so; a role does not, so part of a difference may be the work.

A pull request counts for the model of the first run that pushed to it, with the cost of every run on it. A model whose work
another one had to repair pays for the repair. **Merged** is how many of the pull requests merged or
closed were merged, **First pass** those merged with nothing sent back, **Sent back** those that took another run, **Stood** those
not reverted and with no failed check after the merge. **Paid, each merged** is the mean that was billed for one; **At list price**
counts what a plan carried too. A cost that is not known is left out of the mean and counted. That is also so where a run on the
pull request was not followed, as on a machine with outcomes turned off: what it cost is then missing. A run that a recovery went on
with is one run, with the cost of both.

A model with fewer than 10 merged or closed pull requests is greyed, "too few to compare". Where the outcomes of the runs are not
followed or could not be read, the page says that and draws no shares.

pi advises a change when both sides have at least 20 merged or closed pull requests, and one is either at least 15% cheaper for
each merged one and merged at most 5 points less, or no dearer and merged at least 10 points more. The numbers are in one place in
the code (`ADVICE_BAR`) and stand on the page. Where a cost is not known, or a run that was not followed may be missing from one, pi
says so and advises nothing. Advice changes nothing:

- **For a role**, **Adopt it** opens the role's form with the model filled in and the scope still to choose. The preview repeats the numbers.
  If they moved since you opened it, the form asks you to reload first.
- **For a pool**, **Open its weights** opens the pool with one step filled in: the weaker model's weight halved, or the better one's
  doubled where the weaker weighs 1 already. The same weights are
  there as JSON to copy into the triggers file.
- **For a shared pool**, the button opens the pool's page with the change filled in. A model that does worse for every automation
  with enough results is drawn less, for all of them. One that does worse for some of them is left out of a copy for one automation, and
  the others keep the pool as it is.
- **For two automations with the same pool of their own**, the button opens the form that shares it.

A model has the same numbers in the tool `dispatch_models`, and no way to adopt one.

### Change models

**Change** opens `/spend/models/edit`:

- **What is ready to change** stands first: a model that retires, by its day, with **Replace it**, which opens the role's form with the
  replacement you checked filled in; a newer model of the same line, with **Try it first**; and a machine where doctor could not ask. The day
  is there from the first doctor run of this release's worker on; until then the line says that it retires, and names no day.
- **The last canary**, two bars for each measure, and one sentence of what it found, with **Adopt it** and **Run more**. It says "less" or
  "more" only where every run on both sides says what it cost.
- **Pools**, each with its mix and how many of its models can run now, and **Roles**, each with what it goes on with and who uses it.
  **Change its weights** and **Change** open their form.
- **What runs the models of a provider** opens from the last card, or from Models, once an agent other than pi was [tried](agents.md#try-another-agent): the choice for each provider that has one, the limit each agent draws from, what the other can't do and which
  automations need that. An operator changes it (`model-agent-edit`), with a preview and an Undo.
- **Ask which models retire**: a switch for Anthropic and one for OpenAI. A switch turns its own provider and keeps the rest of the file as
  it is. Without a proxy there is none, and the page links the form that has the field for one.

Behind them stand the forms:

- **A role**: its model, its fallbacks in order, and where it holds. The preview shows the difference, the jobs in line it would refuse,
  and says so where the ChatGPT sign-in does not offer the model. A run that is refused for that names the model on its page.
- **Pools**: each candidate's weight in a pool of one automation, 1 to 100. Empty weighs 1. Which models are in it is on the
  automation's Edit tab. A shared pool is changed on [its own page](#one-shared-pool).
- **In numbers**, and **Try a model first**: what doctor proposes, each canary's result with **Run more**, and a canary with no
  earlier one needed. Its preview says the most it can cost ([canaries](canary.md#run-canary-from-models)).
- **Model lifecycle checks**: which provider doctor asks about models that retire, through which proxy, how many days ahead it warns,
  the replacements and the cheaper routes you declared ([`model-proposals.json`](model-proposals.md)). The form never writes over a
  file that does not load, or one that somebody changed since you opened it.

A role edit's preview names the jobs in line the edit makes a worker refuse, each by the worker's reason, in the
words of the trigger edit preview: *With this change, a host reading this file refuses 2 jobs in line, before they
spend: cli-7d02 as model-not-allowed (a model its allowed-model list does not name), gh-4f21 as
model-role-provider-conflict (a provider that conflicts with its role model).* It asks the worker's role step and
then the model checks after it, so a job is named also where the edit takes its model off its allowed-model list,
as when the role was all that listed the deployment default the job runs on, and the checks that read a host's own
job image and keys, naming the hosts that would refuse a job: *gh-4f21 as job-image-model-roles-unsupported (on
mini2)*. Where the jobs in line could not all be judged (a host from before these facts, for one) it says so, never
that none is refused
([editing in the console](model-roles.md#editing-in-the-console)). A trigger's Before you change it names no
such job: a trigger edit does not move the role map.

The confirm of a role names the automations it touches, says that nothing runs now and that recovery keeps its physical model, and has
an Undo. **Run canary** (the host that kept the runs, the cap for the whole experiment, and 1 to 10 runs) is previewed by that host's
worker and confirmed as a paid act; while it runs, its deployment lease holds back every other start. Its command stays folded below
it. Viewers, agents and a read-only console get no form and no button.

The host policy's `quotaWindows` preference chooses which five-hour and seven-day account windows every page shows. Available or unknown unselected account rows are left out; one that is full, or at the login's reserve, is always shown and still affects pickup. Scoped and other provider window types remain visible because they are not independently selectable. This display preference cannot disable a provider cooldown. A Google AI Ultra connection has neither account window but **Month**, with the number Google gives or, once Google refused the plan, full with Google's reset or the six-hour retest ([subscription authentication](subscription-auth.md#the-plans-monthly-allowance)).

**How full each plan is** on Models in full shows [what each provider said](subscription-auth.md#how-full-each-plan-is), with the time it was read, and in a fold per login the account and application-bucket observations apart from dollar caps: their freshness, extra usage and explicit paid-overage policy. Unknown utilization and resets remain unknown; stale observations do not promise remaining capacity. Retained exhaustion still matters after its observation becomes stale. A resetless exhaustion offers a host trial command only to a writable operator, and a trial does not clear exhaustion or bypass other pickup gates. A connection whose adapter has no usage read (ChatGPT's) is offered no usage refresh, and the card says that OpenAI gives apps no number, so a limit is known only from refusals and the automatic retest. Jobs using the same connection and application bucket share its quota. Quota observations cannot prove that separately linked connections belong to the same vendor account. With Valkey not answering, or its read of the hosts' status failing, the card says "Subscription status not known" rather than that nothing is published, and the page reads its settings overlay from the files the page's load already read.

The model tool `dispatch_models` shares the reader but receives only bounded machine facts, not doctor prose,
commands, paths, diffs or repository-agent definitions. Its `waiting` is null when the waiting jobs could not be read
(`waitingUnread: true`), never an empty list, `proposalsUnread` is true when what doctor said of the models could not be read, and `cooldownsUnread` is true when the cooldowns could not be read, so that
which models can run now is not known; when the list is a floor, `waitingIncomplete` is true and `waitingMarks`
says why. See [Model roles](model-roles.md),
[Model failover](model-failover.md), [Proposals](model-proposals.md) and [Canaries](canary.md).

Random model pools use the Model row of an automation: Fixed model, Ordered fallback or Random model pool. The pool has no primary or predicted next model. Models draws each pool in its own table under **Pools**, with each candidate's [check line](model-failover.md#random-pool-candidates-checked-before-a-run-draws-them): whether it can run, by the free read of its OpenRouter key's budget that doctor makes, by its newest run, or Not checked; a candidate that cannot run is a banner at the top naming the rows that would draw it (`dispatch_models` gives each candidate's `check.state` and the host that read it). An operator can start a paid check of a pool on Change models with **Preview the check**: one short call to each candidate no free read speaks for, behind a paid preview that names each call's most possible cost. It shows observed blockers and, when a candidate is at a limit, a line that says how many of the pool are ("1 of 3 at a limit (`openai/gpt-5.5` cooling down until 15:52). The others of the same billing kind take its work until it frees up, and a job that drew it before its run started draws again among them."), or that every candidate is and new runs wait for the first to free up; and, for a [weighted pool](triggers.md#weighting-the-pool), each candidate's share of the whole pool (`dispatch_models` gives a pool's `weighted` and each candidate's `share`, null without weights); run details show the actual model and selection reason. Retry keeps the run's choice, while fresh Re-run chooses anew. Subscription-limit replacement follows the [random-pool rules](triggers.md#choosing-randomly-from-a-reviewed-pool).

Fleet's machine cards and the host page show queue consumer health separately from the heartbeat (#924): responding,
stopped, stalled or unknown. The host page includes per-consumer state, last fetch and last job taken. An older
worker's missing observations are unknown; a fresh process heartbeat cannot clear a stopped consumer.
See [queue consumer health](multi-host.md#queue-consumer-health) for the thresholds and restart behavior.
