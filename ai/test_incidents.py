import tempfile
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import Mock
from incidents import Tracker, EXPIRY
from edge import PendingWrites


class Lifecycle(unittest.TestCase):
    def setUp(self):
        self.tracker = Tracker(dict(axis="x", position=.7, direction=1),
                               {"tiger": ["indicator light", "light and tone"]})

    def see(self, now, x, y=.5, human=False):
        return self.tracker.step(now, [("tiger", .83, (x, y))], human)

    def test_approach_leave_person_then_expire(self):
        first = self.see(0, .50)[0]
        self.assertFalse(first[1]["warning"])
        self.see(1, .55)
        key, alert = self.see(2, .61)[0]
        self.assertEqual(key, first[0])
        self.assertEqual(alert["movement"], "approaching")
        self.assertEqual(alert["confidence"], .83)
        self.assertTrue(alert["warning"])
        self.assertEqual(self.tracker.step(13, [], human=True), [])
        self.assertEqual(self.tracker.step(2+EXPIRY, [], human=True),
                         [(key, {"status":"resolved","deterrentState":"stopped"})])
        self.assertEqual(self.tracker.step(30, []), [])

    def test_parallel_movement_and_missing_calibration(self):
        for i in range(3):
            events = self.see(i, .4, .4+i*.05)
        self.assertEqual(events[0][1]["movement"], "passing")
        self.assertFalse(events[0][1]["warning"])
        tracker = Tracker()
        for i in range(5):
            for _, e in tracker.step(i, [("bear", .75, (.5+i*.04, .4))]):
                self.assertEqual(e["movement"], "uncertain")
                self.assertFalse(e["warning"])

    def test_tracks_individuals_and_observed_human(self):
        events = self.tracker.step(0, [("tiger",.81,(.2,.5)),("tiger",.91,(.8,.5))])
        self.assertEqual(len({e[0] for e in events}), 2)
        self.see(1,.25)
        key, alert = self.see(2,.30,human=True)[0]
        self.assertTrue(alert["humanPresent"])
        self.assertFalse(alert["warning"])

    def test_observed_retreat_closes_warning(self):
        observations = [.50, .56, .62, .66, .60, .54, .48]
        events = [e for t, x in enumerate(observations) for _, e in self.see(t, x)]
        self.assertTrue(any(e.get("warning") for e in events))
        self.assertTrue(any(e.get("movement") == "withdrawing" and
                            e["status"] == "resolved" for e in events))

    def test_single_frame_wrong_species_does_not_create_an_incident(self):
        tracker = Tracker(min_hits=2)
        bear = ("bear", .96, (.5, .5))
        self.assertEqual(tracker.step(0, [bear]), [])
        self.assertEqual(tracker.step(.2, [("elephant", .73, (.5, .5))]), [])
        events = tracker.step(.4, [bear])
        self.assertEqual([item["species"] for _, item in events], ["bear"])
        self.assertEqual([key for key, _ in tracker.step(30, [])], [events[0][0]])

    def test_adaptive_patterns_are_bounded(self):
        patterns = set()
        for i in range(28):
            for _, e in self.see(i,.52+i*.018):
                patterns.add(e["deterrentState"])
        self.assertEqual(patterns, {"idle","simulated: indicator light","simulated: light and tone"})

    def test_conflicting_labels_cannot_rename_a_confirmed_incident(self):
        tracker = Tracker(dict(axis="y", position=.6, direction=1), min_hits=3)
        events = []
        for i, (label, y) in enumerate([
            ("bear", .43), ("elephant", .68), ("elephant", .71),
            ("bear", .72), ("bear", .72), ("elephant", .66), ("bear", .65),
        ]):
            events.extend(tracker.step(.3*i, [(label, .8, (.65, y))]))
        self.assertTrue(any(e["warning"] for _, e in events))
        self.assertEqual({e["species"] for _, e in events}, {"bear"})
        self.assertEqual(len({key for key, _ in events}), 1)

    def test_recover_pending_write_after_disconnect(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"queue.sqlite"
            queue = PendingWrites(path)
            queue.add([("track", {"status":"active","species":"tiger",
                                   "expiresAt":datetime.now(timezone.utc)-timedelta(seconds=1)})])
            target = Mock()
            target.document.return_value.set.side_effect = TimeoutError
            with self.assertRaises(TimeoutError):
                queue.flush(target)
            queue.close()
            recovered = PendingWrites(path)
            target = Mock()
            recovered.flush(target)
            data = target.document.return_value.set.call_args.args[0]
            self.assertEqual(data["status"], "resolved")
            self.assertEqual(data["species"], "tiger")
            recovered.flush(target)
            target.document.return_value.set.assert_called_once()
            recovered.close()


if __name__ == "__main__":
    unittest.main()
