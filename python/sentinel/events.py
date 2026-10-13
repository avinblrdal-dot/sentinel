"""Segment motion into discrete events.

An event starts when motion energy rises above on_db and continues while it
stays above off_db (hysteresis), allowing gaps shorter than merge_gap_s. It is
force-split at max_len_s so continuous walking becomes a series of events
rather than one endless one. Events with less than min_active_s of active hops
are discarded as blips.
"""

from __future__ import annotations

from dataclasses import dataclass

from .config import Config


@dataclass(frozen=True)
class EventSpan:
    start: int   # first hop of the event
    end: int     # one past the last active hop
    active: int  # number of hops above threshold


class EventSegmenter:
    def __init__(self, cfg: Config, hop_rate: float):
        e = cfg["events"]
        self.on_db, self.off_db = e["on_db"], e["off_db"]
        self.min_active = max(1, int(round(e["min_active_s"] * hop_rate)))
        self.gap = max(1, int(round(e["merge_gap_s"] * hop_rate)))
        self.max_len = int(round(e["max_len_s"] * hop_rate))
        self.start: int | None = None
        self.last_active = -1
        self.active = 0

    def update(self, hop: int, energy_db: float) -> EventSpan | None:
        if self.start is None:
            if energy_db > self.on_db:
                self.start, self.last_active, self.active = hop, hop, 1
            return None
        if energy_db > self.off_db:
            self.last_active = hop
            self.active += 1
        quiet_too_long = hop - self.last_active > self.gap
        too_long = hop - self.start >= self.max_len
        if quiet_too_long or too_long:
            span = EventSpan(self.start, self.last_active + 1, self.active)
            self.start = None
            if too_long and energy_db > self.on_db:
                self.start, self.last_active, self.active = hop, hop, 1
            if span.active >= self.min_active:
                return span
        return None


def segment(energy_db, cfg: Config, hop_rate: float) -> list[EventSpan]:
    seg = EventSegmenter(cfg, hop_rate)
    spans = []
    for h, e in enumerate(energy_db):
        s = seg.update(h, float(e))
        if s is not None:
            spans.append(s)
    # Flush an event still open at the end of the recording.
    if seg.start is not None and seg.active >= seg.min_active:
        spans.append(EventSpan(seg.start, seg.last_active + 1, seg.active))
    return spans
