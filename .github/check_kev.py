"""Escalate reviewed CVEs in CISA's Known Exploited Vulnerabilities catalog."""
import json
import re
import subprocess
import sys
import time

SOURCES = (
    "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json",
    "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
)
CVE = re.compile(r"\bCVE-\d{4}-\d{4,}\b")


def validate(catalog):
    entries = catalog["vulnerabilities"]
    if not isinstance(entries, list) or not entries or type(catalog["count"]) is not int:
        raise ValueError("Invalid CISA catalog")
    known = {entry["cveID"] for entry in entries}
    if len(known) != len(entries) or len(known) != catalog["count"] or not all(
        CVE.fullmatch(key) for key in known
    ):
        raise ValueError("Incomplete CISA catalog")
    if not isinstance(catalog["dateReleased"], str) or not catalog["dateReleased"].strip():
        raise ValueError("Missing CISA catalog release date")
    return known


def check(aliases, catalog):
    hits = sorted(validate(catalog).intersection(aliases))
    if hits:
        raise SystemExit("Urgent review required for known exploitation of " + ", ".join(hits))
    print(f"Checked {len(aliases)} CVEs against CISA KEV {catalog['dateReleased']}")


def verify(aliases):
    if not aliases:
        return
    # Try the other official source immediately. Back off only if both fail.
    for delay in (0, 5, 20):
        if delay:
            time.sleep(delay)
        for url in SOURCES:
            try:
                raw = subprocess.check_output([
                    "curl", "-qfsS", "--connect-timeout", "5", "--max-time", "20", url
                ])
                # A confirmed match raises SystemExit and must never trigger fallback.
                check(aliases, json.loads(raw))
            except (subprocess.CalledProcessError, ValueError, KeyError, TypeError) as error:
                print(f"CISA KEV unavailable at {url} ({error})", file=sys.stderr)
                continue
            return
    raise SystemExit("Cannot verify CVEs against either CISA KEV source after three rounds")


if __name__ == "__main__":
    verify(set(CVE.findall(sys.stdin.read())))
