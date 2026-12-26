"""Exercise the OpenCV file pipeline with deterministic observations, without model weights."""
from argparse import Namespace
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import Mock, patch
import cv2
import numpy as np
from detect import Camera, ROOT, arguments


class MarkerModel:
    names = {0: "tiger"}

    def __call__(self, frame, **kwargs):
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        y, x = np.where(gray > 180)
        boxes = []
        if len(x):
            boxes.append(SimpleNamespace(cls=np.array(0), conf=np.array(.83),
                         xyxy=np.array([[x.min(), y.min(), x.max(), y.max()]])))
        return [SimpleNamespace(boxes=boxes)]


class CameraReplay(unittest.TestCase):
    def test_cli_selects_trained_weights_and_honors_override(self):
        with patch.object(sys, "argv", ["detect.py", "--local"]):
            self.assertEqual(Path(arguments().model), ROOT / "weights" / "best.pt")
        with patch.object(sys, "argv", ["detect.py", "--model", "previous.pt"]):
            self.assertEqual(arguments().model, "previous.pt")

    def test_file_input_produces_one_approach_and_closure(self):
        with TemporaryDirectory() as tmp:
            clip = Path(tmp)/"boundary.avi"
            writer = cv2.VideoWriter(str(clip), cv2.VideoWriter_fourcc(*"MJPG"), 10, (120,80))
            self.assertTrue(writer.isOpened())
            for i in range(25):
                frame = np.zeros((80,120,3), dtype="uint8")
                if i < 18:
                    x = 20 + 3*i
                    cv2.rectangle(frame, (x,25), (x+8,45), (255,255,255), -1)
                writer.write(frame)
            writer.release()
            args = Namespace(local=True, zone="North", camera="fixture", source=str(clip),
                             boundary="x,0.58,1", model=str(clip), person_model=str(clip),
                             interval=.1, led=None, preview=False)
            for available, device in [(False, "cpu"), (True, "cuda:0")]:
                with self.subTest(device=device):
                    animal = Mock(wraps=MarkerModel(), names=MarkerModel.names)
                    person = Mock(return_value=[SimpleNamespace(boxes=[])])
                    modules = {
                        "ultralytics": SimpleNamespace(YOLO=Mock(side_effect=[animal, person])),
                        "torch": SimpleNamespace(cuda=SimpleNamespace(is_available=lambda: available)),
                    }
                    with patch.dict(sys.modules, modules):
                        camera = Camera(args)
                    docs = []
                    with patch("builtins.print", side_effect=lambda key, data, **kw: docs.append((key, data.copy()))):
                        camera.run(observe=lambda *args: None)
                    for model in (animal, person):
                        self.assertTrue(model.called)
                        self.assertTrue(all(c.kwargs["device"] == device for c in model.call_args_list))
                    self.assertEqual(len({key for key,_ in docs}), 1)
                    self.assertTrue(any(d.get("warning") and d.get("movement")=="approaching" for _,d in docs))
                    self.assertEqual(docs[-1][1]["status"], "resolved")
                    self.assertTrue(all(d.get("confidence",.83)==.83 for _,d in docs))
                    self.assertIsNotNone(camera.jpeg)
