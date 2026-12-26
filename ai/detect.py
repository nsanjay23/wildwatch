"""WildWatch camera worker. Run with --help for local or Firestore operation."""
import argparse
import json
from datetime import datetime, timezone, timedelta
import os
from pathlib import Path
import threading
import time

from incidents import EXPIRY, Tracker
from edge import EdgeDevices, PendingWrites

ROOT = Path(__file__).resolve().parent
DEFAULT_MODEL = ROOT / "weights" / "best.pt"
PERSON_MODEL = ROOT / "yolov8s.pt"
STATUS = {"tiger": "Endangered", "asian elephant": "Endangered",
          "amur leopard": "Critically endangered"}
SPECIES = {"elephant", "tiger", "leopard", "boar", "bear", "cheetah", "deer", "fox", *STATUS}
PATTERNS = {name: (["light", "alternating light"] if "elephant" in name else
                   ["indicator light", "light and tone"]) for name in SPECIES}


def asset(path):
    if "://" in str(path):
        return str(path)
    path = Path(path)
    if not path.exists() and not path.is_absolute() and (ROOT/path).is_file():
        return str(ROOT/path)
    if not path.exists():
        raise FileNotFoundError(f"Missing {path}. Restore the local assets or supply its path explicitly.")
    return str(path)


class Camera:
    def __init__(self, args):
        import cv2
        import torch
        from ultralytics import YOLO
        self.cv = cv2
        self.args = args
        self.db = None
        config = {}
        if not args.local:
            import firebase_admin
            from firebase_admin import credentials, firestore
            key = ROOT / "serviceAccount.json"
            if not firebase_admin._apps:
                firebase_admin.initialize_app(credentials.Certificate(str(key)) if key.exists() else None)
            self.db = firestore.client()
            cache = ROOT / (args.camera + ".camera.json")
            try:
                config = self.db.collection("cameras").document(args.camera).get(timeout=4).to_dict() or {}
                cache.write_text(json.dumps({k: config[k] for k in ("zone", "location", "boundary", "patterns") if k in config}))
            except Exception:
                if not cache.exists():
                    raise
                config = json.loads(cache.read_text())
        self.zone = args.zone or config.get("zone", "unknown")
        self.location = config.get("location")
        self.tracker = Tracker(config.get("boundary"), config.get("patterns", PATTERNS), min_hits=3)
        if args.boundary:
            axis, position, direction = args.boundary.split(",")
            self.tracker.boundary = dict(axis=axis, position=float(position), direction=int(direction))
        b = self.tracker.boundary
        if b and (b["axis"] not in ("x", "y") or b["direction"] not in (-1, 1) or not 0 <= b["position"] <= 1):
            raise ValueError("Invalid boundary")
        self.device = "cuda:0" if torch.cuda.is_available() else "cpu"
        self.animal = YOLO(asset(args.model))
        self.person = YOLO(asset(args.person_model))
        print(f"WildWatch inference on {self.device} | wildlife: {args.model} | people: {args.person_model}", flush=True)
        self.jpeg = None
        self.latest_at = 0
        self.stop = threading.Event()
        self.pending = PendingWrites(ROOT / (args.camera + ".queue.sqlite")) if self.db else None
        self.devices = EdgeDevices(args.led, args.buzzer, args.pir) if args.led is not None else None
        self.retry_at = 0
        self.next_signal = 0

    def persist(self, events, stamp):
        for key, data in events:
            if self.devices:
                self.devices.apply(key, data)
            if data["status"] == "active":
                data.update(camera_id=self.args.camera, zone=self.zone, location=self.location,
                            timestamp=stamp, expiresAt=stamp+timedelta(seconds=EXPIRY),
                            conservation=STATUS.get(data["species"], "Unknown"))
            if not self.db:
                print(key, data, flush=True)
        if not self.db:
            return
        self.pending.add(events)
        if time.monotonic() >= self.retry_at:
            try:
                self.pending.flush(self.db.collection("detections"))
                if not self.stop.is_set() and self.zone != "unknown" and time.monotonic() >= self.next_signal:
                    self.db.collection("zones").document(self.zone).set(
                        {"lastSignal": stamp}, merge=True, timeout=4)
                    self.next_signal = time.monotonic() + 15
            except Exception as exc:
                print(f"Incident write delayed: {exc}", flush=True)
                self.retry_at = time.monotonic()+5

    def run(self, observe=None):
        cv = self.cv
        source = self.args.source
        source = int(source) if source.isdecimal() else asset(source)
        cap = cv.VideoCapture(source)
        live = isinstance(source, int) or "://" in str(source)
        frame_number = 0
        next_sample = 0
        elapsed = 0
        try:
            if not cap.isOpened():
                raise OSError(f"Could not open camera source {source}")
            fps = cap.get(cv.CAP_PROP_FPS) or 25
            while not self.stop.is_set():
                ok = cap.grab()
                if not ok:
                    if live:
                        raise OSError("Camera disconnected")
                    break
                elapsed = frame_number / fps
                frame_number += 1
                now = time.monotonic() if live else elapsed
                if now + 1e-6 < next_sample:
                    continue
                ok, frame = cap.retrieve()
                if not ok:
                    raise OSError("Could not decode frame")
                if not live and observe is None:
                    self.stop.wait(max(0, self.latest_at + self.args.interval - time.monotonic()))
                next_sample = now + self.args.interval if live else next_sample + self.args.interval
                stamp = datetime.now(timezone.utc)
                self.latest_at = time.monotonic()
                animals = []
                labels = []
                h, w = frame.shape[:2]
                motion = not self.devices or not self.devices.pir or self.devices.pir.motion_detected
                boxes = []
                if motion or self.tracker.tracks:
                    boxes = self.animal(frame, device=self.device, verbose=False, conf=0.7)[0].boxes
                for box in boxes:
                    species = self.animal.names[int(box.cls.item())].lower()
                    if species not in SPECIES:
                        continue
                    x1, y1, x2, y2 = map(int, box.xyxy[0].tolist())
                    animals.append((species, float(box.conf.item()), ((x1+x2)/(2*w), (y1+y2)/(2*h))))
                    labels.append((species, x1, y1, x2, y2))
                human = False
                if animals:
                    people = self.person(frame, device=self.device, verbose=False, classes=[0], conf=0.5)
                    human = len(people[0].boxes) > 0
                for species, x1, y1, x2, y2 in labels:
                    cv.rectangle(frame, (x1, y1), (x2, y2), (153, 220, 169), 2)
                    cv.putText(frame, species, (x1, max(16, y1-5)), cv.FONT_HERSHEY_SIMPLEX, .6, (153, 220, 169), 2)
                events = self.tracker.step(now, animals, human)
                self.persist(events, stamp)
                if observe:
                    observe(elapsed, animals, labels, human, events, (w,h))
                ok, encoded = cv.imencode(".jpg", frame)
                if ok:
                    self.jpeg = encoded.tobytes()
                if self.args.preview:
                    cv.imshow("WildWatch", frame)
                    if cv.waitKey(1) & 255 == ord("q"):
                        break
        finally:
            self.stop.set()
            closing = self.tracker.step(float("inf"), [])
            self.persist(closing, datetime.now(timezone.utc))
            if observe and closing:
                observe(elapsed, [], [], False, closing, None)
            cap.release()
            if self.pending:
                self.pending.close()
            if self.devices:
                self.devices.close()
            if self.args.preview:
                cv.destroyAllWindows()


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--camera", default="cam_02")
    parser.add_argument("--source", default=str(ROOT/"test_video.mp4"))
    parser.add_argument("--model", default=str(DEFAULT_MODEL))
    parser.add_argument("--person-model", default=str(PERSON_MODEL))
    parser.add_argument("--zone")
    parser.add_argument("--boundary", help="axis,normalized position,direction e.g. x,0.75,1")
    parser.add_argument("--interval", type=float, help="Seconds between samples (default 0.5, porch replay 0.2)")
    parser.add_argument("--local", action="store_true", help="Print events without Firebase")
    parser.add_argument("--preview", action="store_true")
    parser.add_argument("--led", type=int, help="Optional GPIO status/deterrent LED pin (BCM)")
    parser.add_argument("--buzzer", type=int, help="Optional active buzzer pin (BCM)")
    parser.add_argument("--pir", type=int, help="Optional PIR input pin (BCM)")
    parser.add_argument("--port", type=int, default=int(os.getenv("STREAM_PORT", "5001")))
    args = parser.parse_args()
    porch = (args.local and "://" not in args.source and
             Path(args.source).resolve() == ROOT / "test_video.mp4")
    if args.interval is None:
        args.interval = 0.2 if porch else 0.5
    if porch and not args.boundary:
        args.boundary = "y,0.60,1"
        args.zone = args.zone or "North"
    if not args.camera.replace("-", "").replace("_", "").isalnum():
        parser.error("Camera ID must be alphanumeric, with optional hyphens or underscores")
    if (args.pir is not None or args.buzzer is not None) and args.led is None:
        parser.error("GPIO mode requires an LED pin")
    if not 0.1 <= args.interval <= 3:
        parser.error("Sampling interval must be between 0.1 and 3 seconds")
    return args


if __name__ == "__main__":
    Camera(arguments()).run()
