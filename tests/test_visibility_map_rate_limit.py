"""The visibility-map limit must be shared across event ids and kinds (not per URL path)."""
import ast
import os
import subprocess
import sys
import textwrap

PROBE = textwrap.dedent("""
    from fastapi.testclient import TestClient
    import api.main as m
    client = TestClient(m.app)
    ids = [f"{kind}-2026-08-{day:02d}" for day in range(1, 7) for kind in ("solar", "lunar")]
    codes = [
        client.get(f"/api/v1/astronomical-events/{event_id}/visibility-map").status_code
        for event_id in ids
    ]
    print("CODES", codes)
""")


def test_varying_event_id_does_not_bypass_rate_limit():
    """Twelve distinct solar and lunar ids from one client get 8 answers, then 429."""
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
