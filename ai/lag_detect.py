"""Serve the shared detector's latest frame on loopback behind a ranger-authenticated proxy."""
from flask import Flask, Response, abort, request
from datetime import datetime, timezone
import time
from uuid import UUID
from threading import Thread
from detect import Camera, arguments


def serve(camera):
    app = Flask(__name__)

    @app.get("/video_feed/<camera_id>")
    def video(camera_id):
        if camera_id != camera.args.camera:
            abort(404)
        if not camera.jpeg or camera.stop.is_set():
            abort(503)
        if camera.db:
            from firebase_admin import firestore
            try:
                ticket = str(UUID(request.args.get("ticket", "")))
            except ValueError:
                abort(403)
            ref = camera.db.collection("streamTickets").document(ticket)

            @firestore.transactional
            def consume(transaction):
                record = ref.get(transaction=transaction).to_dict() or {}
                if record.get("camera") != camera_id or record["expiresAt"] <= datetime.now(timezone.utc):
                    return False
                transaction.delete(ref)
                return True

            if not consume(camera.db.transaction()):
                abort(403)

        def frames():
            previous = None
            until = time.monotonic() + 600
            while not camera.stop.is_set() and time.monotonic() < until:
                current = camera.jpeg
                if current is not previous:
                    yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + current + b"\r\n"
                    previous = current
                camera.stop.wait(0.1)
        return Response(frames(), mimetype="multipart/x-mixed-replace; boundary=frame",
                        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})

    Thread(target=camera.run, daemon=True).start()
    try:
        app.run(host="127.0.0.1", port=camera.args.port, threaded=True)
    finally:
        camera.stop.set()


if __name__ == "__main__":
    serve(Camera(arguments()))
