#!/usr/bin/env python
"""Download the pinned JPL DE440s kernel and verify its SHA-256.

Usage: python scripts/fetch_de440s.py [destination]
Default destination: $CCV_DE440S_PATH or data/ephemeris/de440s.bsp
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# pylint: disable=wrong-import-position
from api.services.eclipse_ephemeris_kernel import (  # noqa: E402
    DEFAULT_KERNEL_PATH, KERNEL_ENV_VAR, fetch_kernel as fetch,
)

if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else os.environ.get(
        KERNEL_ENV_VAR, str(DEFAULT_KERNEL_PATH))
    sys.exit(fetch(target))