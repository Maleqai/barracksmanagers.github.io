"""Downloading a URL, with a few retries for brief network problems.

Google and GitHub occasionally drop or stall a connection for a few seconds.
Without retries one such blip fails the whole sync run (and emails the repo
owner) even though the next run, 15 minutes later, works. A URL that is
really wrong (404, unpublished Sheet) fails the same way on every attempt.
"""

import time
import urllib.error
import urllib.request

ATTEMPTS = 3
WAIT_SECONDS = (5, 15)  # pause before the 2nd and 3rd attempt


def read_url(url, timeout, attempts=ATTEMPTS, sleep=time.sleep):
    """The response body as bytes. Retries on timeouts and connection
    errors, not on an HTTP error status. Raises the last error (a
    urllib.error.URLError or an OSError such as TimeoutError)."""
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(url, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError:
            raise
        except OSError:  # URLError, TimeoutError, ConnectionError, ...
            if attempt == attempts:
                raise
            sleep(WAIT_SECONDS[min(attempt - 1, len(WAIT_SECONDS) - 1)])
