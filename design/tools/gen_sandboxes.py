"""A kept workspace's command, as the old run cards show it. It writes no card: WorkSandboxes (gen_work4.py) is the page."""
from pulse import *

def command(job="gh-9575", host="mini1"):
    return cmd(f"ssh -t -- ops@{host} '/usr/bin/node' '/srv/pi/node_modules/@edgehero/pi-dispatch/src/cli.mjs' 'sandbox' '{job}' '--deployment' '/srv/pi' '--expected-host' '{host}'")
