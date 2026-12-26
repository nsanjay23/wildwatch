"""Optional Raspberry Pi devices and a durable last-state queue for Firestore."""
import json
from datetime import datetime, timezone
import sqlite3


class PendingWrites:
    def __init__(self, path):
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute("CREATE TABLE IF NOT EXISTS pending (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")

    def add(self, events):
        with self.conn:
            for key, data in events:
                old = self.conn.execute("SELECT payload FROM pending WHERE id=?", (key,)).fetchone()
                payload = json.loads(old[0]) if old else {}
                payload.update(data)
                self.conn.execute("INSERT OR REPLACE INTO pending VALUES (?,?)",
                                  (key, json.dumps(payload, default=lambda x: x.isoformat())))

    def flush(self, collection):
        for key, payload in self.conn.execute("SELECT id,payload FROM pending ORDER BY rowid LIMIT 40").fetchall():
            data = json.loads(payload)
            for name in ("timestamp", "expiresAt"):
                if name in data:
                    data[name] = datetime.fromisoformat(data[name])
            if data.get("expiresAt") and data["expiresAt"] <= datetime.now(timezone.utc):
                data.update(status="resolved", deterrentState="stopped")
            collection.document(key).set(data, merge=True, timeout=4)
            with self.conn:
                self.conn.execute("DELETE FROM pending WHERE id=?", (key,))

    def close(self):
        self.conn.close()


class EdgeDevices:
    def __init__(self, led, buzzer, pir):
        from gpiozero import LED, Buzzer, MotionSensor
        self.led = LED(led)
        self.buzzer = Buzzer(buzzer) if buzzer is not None else None
        self.pir = MotionSensor(pir) if pir is not None else None
        self.last = {}

    def apply(self, key, data):
        action = data["deterrentState"]
        if not action.startswith("simulated: "):
            if key in self.last:
                self.last.pop(key)
                self.led.off()
                if self.buzzer:
                    self.buzzer.off()
            return
        pattern = action.removeprefix("simulated: ")
        if pattern not in ("light", "alternating light", "indicator light", "light and tone"):
            data["deterrentState"] = "Unconfigured pattern"
            return
        if self.last.get(key) != pattern:
            self.led.blink(on_time=0.25, off_time=0.75, n=2 if pattern=="alternating light" else 1)
            if self.buzzer and pattern=="light and tone":
                self.buzzer.beep(on_time=0.2, off_time=0.8, n=1)
            self.last[key] = pattern
        data["deterrentState"] = "Device command: "+("light" if pattern=="light and tone" and not self.buzzer else pattern)

    def close(self):
        for device in (self.led, self.buzzer, self.pir):
            if device:
                device.close()
