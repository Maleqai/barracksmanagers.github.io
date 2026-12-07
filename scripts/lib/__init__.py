"""Shared helpers for the data scripts in scripts/.

Scripts are run as ``python3 scripts/<name>.py`` (by the workflows in
.github/workflows/ and by hand), which puts scripts/ on sys.path, so they
import this package as ``from lib import files, sheets``.

Standard library only: the workflows install nothing beyond Python itself.
See docs/CODING_STANDARD.md.
"""


class ScriptError(Exception):
    """A problem with the input data or config that a person has to fix.

    Each script catches it in main(), prints "ERROR: <message>" and exits 1,
    so the workflow run fails with a readable reason instead of a traceback.
    Write the message for whoever edits data/: name the file, the line or
    field, and what to change.
    """
