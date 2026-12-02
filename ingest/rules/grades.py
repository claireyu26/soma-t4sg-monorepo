"""Grade rules (project plan > Cleaning rules > Grade).

Grade stays text. "K", "Kindergarten", "9th", "Grade 9" normalize to K / 9. "12+" is
kept as-is and flagged; so are post-12th values like "Post Grad" and "Transition". Anything unrecognized is kept exactly as written and flagged.

The numeric value (K = 0, PK = -1) is also returned so the DOB placeholder rule can
use it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from .text import cell_text, squash

_NUMBERED = re.compile(r"^(?:grade|gr\.?)?\s*0?(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:grade|gr\.?)?$")
_K = re.compile(r"^(?:grade\s*)?(?:k|kg|kdg|kinder|kindergarten)$")
_PK = re.compile(r"^(?:pk|pre\s*-?\s*k|pre\s*-?\s*kindergarten)$")
_12PLUS = re.compile(r"^(?:grade\s*)?12\s*(?:\+|plus)")
# Post-12th / transition students under other names. Kept as written, treated like 12+.
_POST_12 = re.compile(r"^(?:post\s*-?\s*grad(?:uate)?|transition(?:al)?|18\s*-\s*22|18\s*\+|ages?\s*18\s*-\s*22)$")
CLASS_YEARS = {"freshman": 9, "sophomore": 10, "junior": 11, "senior": 12}


@dataclass
class GradeResult:
    grade: str
    number: int | None
    flags: list[str] = field(default_factory=list)


def clean_grade(value: Any, value_map: dict[str, str] | None = None) -> GradeResult:
    text = squash(cell_text(value))
    if not text:
        return GradeResult("", None)
    low = text.casefold()
    if value_map and low in value_map:
        text = value_map[low]
        low = text.casefold()

    if _12PLUS.match(low):
        return GradeResult("12+", None, ["grade_12plus"])
    if _POST_12.match(low):
        return GradeResult(text, None, ["grade_12plus"])
    if _K.match(low):
        return GradeResult("K", 0)
    if _PK.match(low):
        return GradeResult("PK", -1)
    if low in CLASS_YEARS:
        n = CLASS_YEARS[low]
        return GradeResult(str(n), n)
    m = _NUMBERED.match(low)
    if m:
        n = int(m.group(1))
        if n == 0:
            return GradeResult("K", 0)
        if 1 <= n <= 12:
            return GradeResult(str(n), n)
    return GradeResult(text, None, ["grade_unrecognized"])
