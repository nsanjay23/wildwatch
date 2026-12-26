"""Run both real models on the local porch recording and record a seekable timeline."""
import json
from types import SimpleNamespace

from detect import Camera, DEFAULT_MODEL, PERSON_MODEL, ROOT


def replay():
    import torch
    torch.set_num_threads(min(4, torch.get_num_threads()))
    args = SimpleNamespace(local=True, camera="porch", zone="North", boundary="y,0.60,1",
                           source=str(ROOT/"test_video.mp4"), model=str(DEFAULT_MODEL),
                           person_model=str(PERSON_MODEL), interval=.2, led=None, preview=False)
    camera = Camera(args)
    timeline = []

    def record(seconds, animals, boxes, human, events, size):
        detections = []
        for (species, confidence, _), (_, x1, y1, x2, y2) in zip(animals, boxes):
            w, h = size
            detections.append(dict(species=species, confidence=round(confidence, 4),
                                   rect=[x1/w, y1/h, (x2-x1)/w, (y2-y1)/h]))
        updates = []
        for key, data in events:
            update = {k: v for k, v in data.items() if k not in ("timestamp", "expiresAt")}
            updates.append(dict(id=key, **update))
        timeline.append(dict(time=round(seconds, 3), detections=detections, human=human, updates=updates))

    camera.run(observe=record)
    output = ROOT/".runtime"/"replay.json"
    output.parent.mkdir(exist_ok=True)
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(dict(model=DEFAULT_MODEL.relative_to(ROOT).as_posix(),
                                         device=camera.device, boundary=camera.tracker.boundary,
                                         frames=timeline)))
    temporary.replace(output)
    print(f"Recorded {len(timeline)} samples in {output}")


if __name__ == "__main__":
    replay()
