#!/bin/sh
# pi-dispatch: set up this computer, on Linux or a Mac.
#
#   curl -fsSL https://github.com/edgehero/pi-dispatch/releases/download/v@VERSION@/install.sh | sh -s -- 10.0.0.5 K7QX-9M2D-4TFA
#       this computer joins the pi-dispatch at that address. Copy the line from System > Fleet > Add a machine.
#   curl -fsSL https://github.com/edgehero/pi-dispatch/releases/download/v@VERSION@/install.sh | sh
#       the first computer: it asks once, and opens the page that sets the rest up.
#
# What it writes: one folder, ~/pi-dispatch (PI_DISPATCH_HOME names another), and the service that starts it again. It needs Docker or
# Podman, and never asks for root. Where there is no Node.js 22.19 or newer it puts one in that folder, held to the checksum below, and
# leaves yours alone. When something is missing it says so, and takes away what it made.
#
# Everything is in a function that the last line calls, so a download that was cut off runs nothing.
set -eu
umask 022

VERSION="@VERSION@"
WORKER="@WORKER@"
CONSOLE="@CONSOLE@"
PI="@PI@"
NODE_VERSION="22.24.0"

say() { printf '%s\n' "$*"; }
fail() {
	say "$1"
	if [ -n "${made:-}" ]; then rm -rf "$made"; say "Nothing of it is left on this machine."; fi
	exit 1
}

checksum_of() {
	case "$1" in
		darwin-arm64) echo 3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
		darwin-x64) echo c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
		linux-arm64) echo c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85 ;;
		linux-x64) echo 041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463 ;;
	esac
}

node_fits() {
	command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 &&
		node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 19) ? 0 : 1)' >/dev/null 2>&1
}

get_node() {
	case "$(uname -m)" in x86_64 | amd64) arch=x64 ;; aarch64 | arm64) arch=arm64 ;; *) fail "There is no Node.js here for this computer's processor ($(uname -m)). Install Node.js 22.19 or newer, then run the line again." ;; esac
	sum=$(checksum_of "$system-$arch")
	say "Getting Node.js $NODE_VERSION, for this folder alone"
	curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-$system-$arch.tar.gz" -o "$home/node.tar.gz" || fail "Node.js could not be fetched from nodejs.org."
	if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$home/node.tar.gz"); else got=$(shasum -a 256 "$home/node.tar.gz"); fi
	[ "${got%% *}" = "$sum" ] || fail "What came from nodejs.org is not the Node.js this script knows, so it was not used."
	mkdir "$home/node"
	tar -xzf "$home/node.tar.gz" -C "$home/node" --strip-components 1 || fail "Node.js could not be unpacked."
	rm -f "$home/node.tar.gz"
	PATH="$home/node/bin:$PATH"
	export PATH
	node_fits || fail "The Node.js from nodejs.org does not run on this computer. Install Node.js 22.19 or newer, then run the line again."
}

main() {
	made=""
	case "$(uname -s)" in Linux) system=linux ;; Darwin) system=darwin ;; *) fail "This runs on Linux and on a Mac. On Windows, use WSL 2, or do it by hand: docs/multi-host.md." ;; esac
	[ "$(id -u)" != 0 ] || fail "Run this as yourself, without sudo: pi-dispatch runs as the account that installs it."
	[ $# = 0 ] || [ $# -ge 2 ] || fail "Copy the whole line from Add a machine: it ends with an address and a code of twelve signs."

	# Before anything is fetched: a computer without either has nothing to do with the rest, and a code works once.
	if docker version >/dev/null 2>&1; then :; elif podman info >/dev/null 2>&1; then :; else
		fail "Neither Docker nor Podman answers here. Start one of them, then run the line again."
	fi

	home="${PI_DISPATCH_HOME:-$HOME/pi-dispatch}"
	case "$home" in /*) ;; *) fail "PI_DISPATCH_HOME is not a whole path: $home" ;; esac
	if [ -e "$home" ] || [ -h "$home" ]; then fail "There is a $home here already. If pi-dispatch runs from it, run 'npx pi-dispatch service uninstall' in it. Then take the folder away, or set PI_DISPATCH_HOME to another one."; fi
	mkdir -p "$(dirname "$home")" && mkdir "$home" || fail "$home could not be made."
	made="$home"
	trap 'fail "It was stopped."' INT TERM HUP
	cd "$home"

	node_fits || get_node
	say "Getting pi-dispatch $VERSION"
	printf '{ "name": "my-dispatch", "private": true }\n' >package.json
	if [ $# = 0 ]; then set -- "" "" "$WORKER" "$CONSOLE" "$PI"; else set -- "$1" "$*" "$WORKER"; fi
	address="$1"; line="$2"; shift 2
	npm install --save-exact "$@" --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund --loglevel=error >npm.log 2>&1 || { tail -n 5 npm.log; fail "pi-dispatch $VERSION could not be fetched from npm."; }
	rm -f npm.log
	say "pi-dispatch $VERSION is in $home"

	if [ -z "$address" ]; then
		# From here on a person answers, on the terminal: this script itself is what stands on the standard input.
		trap - INT TERM HUP
		if ! (: </dev/tty) 2>/dev/null; then say "Go on in a terminal: cd $home && ./node_modules/.bin/pi-dispatch up --console"; exit 0; fi
		exec ./node_modules/.bin/pi-dispatch up --console </dev/tty
	fi
	# The line again as words. The address and the code hold no spaces and no signs a shell reads.
	set -f
	# shellcheck disable=SC2086
	set -- $line
	# Stopped from here on, the command takes its own work away first; the folder goes after it.
	trap : INT TERM HUP
	./node_modules/.bin/pi-dispatch join "$@" </dev/null || {
		# 1: it took its own work away and said so. 2: it refused before it made anything. Anything else ended it halfway, so what is here is not known.
		case $? in
			1) ;;
			2) say "Nothing of it is left on this machine." ;;
			*)
				say "It was ended before it could take its work away. Its folder is still here, and maybe a service and containers named pi-dispatch."
				say "To take those away: cd $made && ./node_modules/.bin/pi-dispatch service uninstall. Then remove what 'docker ps -a' or 'podman ps -a' still shows of it, and the folder."
				exit 1
				;;
		esac
		cd /
		rm -rf "$made"
		exit 1
	}
}

# In braces: cut off anywhere, also in this last line, it is no whole command, and nothing runs.
{ main "$@"; }
