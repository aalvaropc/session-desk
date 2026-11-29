from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
from typing import Any

from ..models import Session

ACTIVITY_PROVIDERS = ("claude", "codex", "antigravity")


@dataclass(frozen=True)
class ProjectPeriod:
    boundaries: tuple[int, ...]
    day: int | None = None
    provider: str = "all"

    def __post_init__(self) -> None:
        if len(self.boundaries) not in (8, 31):
            raise ValueError("Invalid project activity period")
        for start, end in zip(self.boundaries, self.boundaries[1:]):
            if not 0 < end - start <= 172_800:
                raise ValueError("Invalid project activity day")
        if self.day is not None and self.day not in self.boundaries[:-1]:
            raise ValueError("Unknown activity day")
        if self.provider != "all" and self.provider not in ACTIVITY_PROVIDERS:
            raise ValueError("Unknown activity provider")

    def summarize(self, rows: list[Session]) -> tuple[dict[str, Any], list[Session]]:
        starts = self.boundaries[:-1]
        counts = [0] * len(starts)
        providers = dict.fromkeys(ACTIVITY_PROVIDERS, 0)
        file_dates = 0
        matching = []
        for row in rows:
            if not self.boundaries[0] <= row.timestamp < self.boundaries[-1]:
                continue
            index = bisect_right(starts, row.timestamp) - 1
            counts[index] += 1
            providers[row.provider] += 1
            file_dates += row.activity_source != "recorded"
            if (self.day is None or starts[index] == self.day) and (
                self.provider == "all" or row.provider == self.provider
            ):
                matching.append(row)
        return {
            "days": [{"start": start, "count": count} for start, count in zip(starts, counts)],
            "providers": providers,
            "file_dates": file_dates,
            "total": sum(counts),
            "selected_day": self.day,
            "selected_provider": self.provider,
        }, matching
