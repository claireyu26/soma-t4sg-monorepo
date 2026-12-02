"""SOMA roster ingest: messy school rosters in, one contract-valid participants_clean.csv out.

Run it with:  python -m ingest <folder of rosters> --out output/
"""

__all__ = ["run"]


def run(*args, **kwargs):
    from .pipeline import run as _run

    return _run(*args, **kwargs)
