"""Signing in to a subscription again (#1756): the line of each login that says until when, and the steps, for each page that has them."""
from planuse import *


def until_(day, act="", soon=False):
    """The foot of a login: until when it is signed in, and the button that is always there. `soon` is from 3 days before, 1 for Google."""
    return f'<div class="lgc-e{" lgc-e--soon" if soon else ""}"><span>{ic("clock", "ic ic--sm") if soon else ""}{day}</span>{act}</div>'


def in_steps(host, site, check):
    li = lambda k, t, w, x: f'<li><i class="st-i">{ic(k, "ic ic--sm")}</i><span><b>{t}</b><small>{w}</small>{x}</span></li>'
    return ('<ol class="nt-s">' + li("globe", f"Sign in at {site}", "in a new tab, as you always do", acts(btn("Open the sign-in page", "primary", "globe"))) +
            li("key", "Bring back the code it shows", "", '<span class="sayit"><input type="text" placeholder="Paste the code" aria-label="The code">' + btn("Hand it over", "") + "</span>") + li("done", f"{host} checks it", check, "") + "</ol>")


SIGNIN_CSS = """
.lgc-e { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; margin: auto 0 0; padding-top: 12px; font-size: 14px; line-height: 20px; } .lgc-e > span { display: inline-flex; align-items: center; gap: 7px; } .lgc-e--soon > span { color: var(--attention-ink, var(--ink)); font-weight: 600; } .lgc-e--out > span { color: var(--failed-ink); font-weight: 600; } .lgc-e .btn { margin: 0; }
"""
