"""Per-camera tracking and incident lifecycle. Coordinates are normalized to 0..1."""
from collections import deque
from dataclasses import dataclass, field
from uuid import uuid4
from math import hypot

EXPIRY = 20
MAX_GAP = 4
WRITE_INTERVAL = 5


@dataclass
class Track:
    species: str
    point: tuple
    seen: float
    id: str = field(default_factory=lambda: uuid4().hex)
    observations: deque = field(default_factory=lambda: deque(maxlen=5))
    warned: bool = False
    written: float = float("-inf")
    last_state: tuple = ()
    pattern: int = 0
    next_pattern: float = 0


class Tracker:
    def __init__(self, boundary=None, patterns=None, min_hits=1):
        self.tracks = []
        self.boundary = boundary
        self.patterns = patterns or {}
        self.min_hits = min_hits

    def classify(self, points):
        if self.boundary is None or len(points) < 3:
            return "uncertain"
        axis = 0 if self.boundary["axis"] == "x" else 1
        sign = self.boundary["direction"]
        line = self.boundary["position"]
        start, end = points[0], points[-1]
        advance = sign * (end[axis] - start[axis])
        if advance >= 0.06 and sign * (end[axis] - line) >= -0.12:
            return "approaching"
        if advance <= -0.06 or abs(end[1-axis] - start[1-axis]) >= 0.08:
            return "passing"
        return "uncertain"

    def step(self, now, animals, human=False):
        events = []
        for track in self.tracks[:]:
            if now - track.seen >= EXPIRY:
                if track.last_state:
                    events.append((track.id, {"status": "resolved", "deterrentState": "stopped"}))
                self.tracks.remove(track)
        available = [t for t in self.tracks if now - t.seen <= MAX_GAP]
        frame_species = {animal[0] for animal in animals}
        for species, confidence, point in sorted(animals, key=lambda a: -a[1]):
            # Allow more motion across dropped frames, but never match two boxes
            # in one frame to the same individual.
            candidates = []
            for candidate in available:
                distance = hypot(candidate.point[0]-point[0], candidate.point[1]-point[1])
                radius = min(.36, .28 + .12 * (now - candidate.seen))
                if distance >= radius:
                    continue
                same_label = candidate.species == species
                if not same_label and (candidate.species in frame_species or self.min_hits == 1):
                    continue
                candidates.append((not same_label, distance, candidate))
            if candidates:
                track = min(candidates, key=lambda match: match[:2])[2]
                available.remove(track)
            else:
                track = Track(species, point, now)
                self.tracks.append(track)
            # A confirmed incident keeps its species. Two conflicting reads
            # can be noise. A sustained change must qualify as a new track.
            if track.last_state and track.species != species:
                if len(track.observations) < 2 or any(
                        label == track.species for label, _ in list(track.observations)[-2:]):
                    track.observations.append((species, point))
                    continue
                replacement = Track(species, point, now)
                replacement.observations.extend(list(track.observations)[-2:])
                self.tracks.append(replacement)
                track = replacement
            track.seen, track.point = now, point
            track.observations.append((species, point))
            points = [p for label, p in track.observations if label == species]
            if len(points) < self.min_hits:
                continue
            track.species = species
            movement = self.classify(points)
            if track.warned and movement == "passing":
                axis = 0 if self.boundary["axis"] == "x" else 1
                direction = self.boundary["direction"]
                retreat = direction * (point[axis] - points[0][axis])
                outside = direction * (point[axis] - self.boundary["position"]) < -0.12
                if retreat <= -0.06 and outside:
                    events.append((track.id, {"status": "resolved",
                                             "deterrentState": "stopped",
                                             "movement": "withdrawing"}))
                    self.tracks.remove(track)
                    continue
            track.warned |= movement == "approaching"
            patterns = self.patterns.get(species, [])
            action = "idle"
            if movement == "approaching" and patterns:
                if now >= track.next_pattern and track.pattern < min(3, len(patterns)):
                    track.pattern += 1
                    track.next_pattern = now + 10
                action = "simulated: " + patterns[track.pattern-1]
            state = (movement, human, action)
            if state != track.last_state or now-track.written >= WRITE_INTERVAL:
                events.append((track.id, dict(species=species, confidence=confidence,
                    movement=movement, warning=track.warned, humanPresent=human,
                    priority="critical" if human else "high" if track.warned else "routine",
                    status="active", deterrentState=action)))
                track.last_state, track.written = state, now
        return events
