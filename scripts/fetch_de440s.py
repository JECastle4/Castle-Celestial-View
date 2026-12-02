#!/usr/bin/env python
"""Download the pinned JPL DE440s kernel and verify its SHA-256.

Usage: python scripts/fetch_de440s.py [destination]
Default destination: $CCV_DE440S_PATH or data/ephemeris/de440s.bsp
"""

import os
import sys
import tempfile
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# pylint: disable=wrong-import-position
from api.services.eclipse_ephemeris_kernel import (  # noqa: E402
    DEFAULT_KERNEL_PATH, KERNEL_ENV_VAR, KERNEL_SHA256, KERNEL_URL, _sha256 as sha256_of,
)


def fetch(destination):
    """Fetch the kernel to destination unless a valid copy already exists."""
    destination = Path(destination)
    if destination.is_file() and sha256_of(destination) == KERNEL_SHA256:
        print(f"DE440s already present and verified: {destination}")
        return 0
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as tmp:
        temp_name = tmp.name
    try:
        urllib.request.urlretrieve(KERNEL_URL, temp_name)  # nosec B310 - pinned https URL
        if sha256_of(temp_name) != KERNEL_SHA256:
            print("SHA-256 mismatch; refusing to install kernel", file=sys.stderr)
            return 1
        os.replace(temp_name, destination)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)
    print(f"DE440s installed: {destination}")
    return 0


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else os.environ.get(
        KERNEL_ENV_VAR, str(DEFAULT_KERNEL_PATH))
    sys.exit(fetch(target))
