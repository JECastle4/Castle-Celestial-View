"""The visibility-map limit must be shared across event ids (not per URL path)."""
import ast
import os
import subprocess
import sys
import textwrap

PROBE = textwrap.dedent("""
    from fastapi.testclient import TestClient
    import api.main as m
    client = TestClient(m.app)
    codes = [
        client.get(f"/api/v1/astronomical-events/solar-2026-08-{day:02d}/visibility-map").status_code
        for day in range(1, 13)
    ]
    print("CODES", codes)
""")


def test_varying_event_id_does_not_bypass_rate_limit():
    """Twelve distinct event ids from one client get 8 answers, then 429."""
    # Pytest swaps in a MockLimiter, so exercise the real limiter in a clean interpreter.
    env = {**os.environ, "PYTHONPATH": ".", "RATE_LIMIT_ENABLED": "true"}
    env.pop("PYTEST_CURRENT_TEST", None)
    result = subprocess.run(
        [sys.executable, "-c", PROBE], env=env, capture_output=True, text=True,
        timeout=300, check=False,
    )
    line = next(item for item in result.stdout.splitlines() if item.startswith("CODES"))
    codes = ast.literal_eval(line[len("CODES "):])
    assert codes.count(429) == 4, codes
    assert 429 not in codes[:8], codes
