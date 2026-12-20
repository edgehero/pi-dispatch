"""The Triggers page's generator, kept for the one helper the watch and dispatcher generators import: the Automation section's tab
row. Since #1359 the Triggers page is gone (its cards, TriggersScreen, TriggersViewer and TriggersPhone, with it), and the Automations
list is WorkAutomations' (gen_work11.py)."""
from pulse import *


def tabs(cur):
    """Automation's tab row (#1257): Triggers, Watch and Dispatchers are its tabs, beside All, Residents and Starters."""
    return automation_tabs({"Rules": "Triggers"}.get(cur, cur))


if __name__ == "__main__":
    # Issue #1359: TriggersScreen, TriggersViewer and TriggersPhone are gone with the page they drew; the Automations list is
    # WorkAutomations' (gen_work11.py). The helper above stays: the watch and dispatcher generators import it.
    print("triggers: no card of its own")
