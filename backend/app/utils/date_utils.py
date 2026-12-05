from datetime import date, datetime, timedelta
from typing import Optional


def shift_sunday_date(d: date) -> date:
    """Shift a Sunday date 1 day earlier to Saturday; leave other days unchanged."""
    if isinstance(d, datetime):
        return d - timedelta(days=1) if d.weekday() == 6 else d
    return d - timedelta(days=1) if d.weekday() == 6 else d


def shift_sunday_iso(date_str: Optional[str]) -> Optional[str]:
    """If an ISO date string (YYYY-MM-DD...) falls on Sunday, return Saturday YYYY-MM-DD."""
    if not date_str:
        return date_str
    raw = str(date_str).split("T")[0].strip()
    if not raw:
        return date_str
    try:
        parsed = datetime.strptime(raw, "%Y-%m-%d").date()
        return shift_sunday_date(parsed).isoformat()
    except ValueError:
        return date_str
