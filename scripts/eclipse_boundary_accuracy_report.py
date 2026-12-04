"""Print the eclipse boundary accuracy measured against NASA Besselian elements.

Run from the repository root: ``PYTHONPATH=. python scripts/eclipse_boundary_accuracy_report.py``.
It uses the same measurements as ``tests/test_eclipse_boundary_accuracy.py`` and writes a
Markdown table to stdout (redirect it to refresh ``docs/ECLIPSE_BOUNDARY_ACCURACY.md``).
"""

from tests.test_eclipse_boundary_accuracy import DATES, ELEMENTS, measure


def cell(stats, *keys):
    """Format selected statistics, or a dash when the layer does not exist for the event."""
    if not stats:
        return "-"
    return " / ".join(f"{stats[key]:.2f}" if key != "fraction" else f"{stats[key] * 100:.2f}%" for key in keys)


def main():
    """Print one table row per event."""
    print("| Event | NASA dT s | Central line km (median / max) | North limit km (median / max) "
          "| South limit km (median / max) | Umbra grid mismatch (fraction / p95 km) "
          "| Penumbra grid mismatch (fraction / p95 km) |")
    print("|---|---|---|---|---|---|---|")
    for date in DATES:
        result = measure(date)
        print(f"| {date} | {ELEMENTS[date]['delta_t_seconds']} "
              f"| {cell(result.get('central_line'), 'median', 'max')} "
              f"| {cell(result.get('northern_limit'), 'median', 'max')} "
              f"| {cell(result.get('southern_limit'), 'median', 'max')} "
              f"| {cell(result.get('umbra'), 'fraction', 'p95_km')} "
              f"| {cell(result.get('penumbra'), 'fraction', 'p95_km')} |", flush=True)


if __name__ == "__main__":
    main()
