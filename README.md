# WildWatch

WildWatch connects a YOLO camera worker, Firebase incident processing, and a React field monitor. Rangers inspect sightings and coordinate a response. Residents subscribe to a zone, receive approach warnings, and confirm or dispute sightings.

## Run the interface

Use Node 22 for Firebase Functions. From the repository root:

```sh
npm --prefix frontend ci --legacy-peer-deps
npm --prefix functions ci
npm --prefix frontend start
```

Open **Explore the demo** on the sign-in screen or visit `/demo`. It runs without credentials and uses sample records. Switch between ranger and resident, update a response, submit feedback, or change the monitored zone. The sample warning expires after one minute. Restart the scenario to reset it.

## Set up a connected workspace

1. Configure the Firebase web app in `frontend/src/firebase.js` and choose the matching Firebase CLI project. The checked-in project is the original WildWatch project. Use a development project for integration testing.
2. Configure Firestore, Firebase Authentication, and the Functions service account's permission to sign custom tokens. Both roles verify a phone through Twilio Verify. Create a **server-managed** `rangers/{id}` document with an E.164 `phone` field for each ranger. Retire the old `verifyRangerPassword` deployment and remove legacy plaintext password fields during rollout. Sign-in preserves existing phone-keyed user profiles.
3. Create `zones/North` and `cameras/cam_02` using matching zone IDs. A zone can include a `center` map with `lat` and `lon` plus a numeric `radiusKm`. These enable the optional **Find my zone** action. Coordinates from the resident's device stay in the browser. Workers publish a zone heartbeat every 15 seconds. An uncalibrated camera can log observations. Configure its boundary before expecting approach warnings.
4. Set the Firebase Functions secrets `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SID`. Configure `TWILIO_FROM` for SMS/voice. WhatsApp requires an approved sender in `TWILIO_WHATSAPP_FROM` and an approved template in `TWILIO_WHATSAPP_TEMPLATE` for business-initiated messages (variables 1–3 are species, zone, and status). For device notifications configure a web push certificate in Firebase and set `REACT_APP_VAPID_KEY` before building.
5. Build the frontend, then deploy the checked-in rules, indexes, functions, and hosting together in your chosen environment. The scheduled expiry function needs Cloud Scheduler. Set billing and provider quotas appropriate for that environment.

Example camera document:

```json
{
  "name": "North crossing",
  "zone": "North",
  "location": {"lat": 11.0168, "lon": 76.9558},
  "boundary": {"axis": "x", "position": 0.75, "direction": 1},
  "patterns": {"tiger": ["indicator light", "light and tone"]}
}
```

The boundary is a normalized vertical (`x`) or horizontal (`y`) line in the camera image. Direction is +1 or -1 toward the settlement. The location and calibration above are examples. Set them per camera. An optional `streamUrl` points to the worker's `/video_feed/{camera_id}` endpoint through an HTTPS reverse proxy. The Python server binds to loopback. In connected mode it consumes a single-use, camera-specific ticket from the ranger callable. Tickets expire after 45 seconds and a stream lasts up to ten minutes. Set a Firestore TTL policy on `streamTickets.expiresAt` to clean up unredeemed tickets. Use local mode for local demos only.

## Start the camera worker

Install `ai/requirements.txt` in a Python environment. The camera worker, streaming server and replay use `ai/weights/best.pt` for wildlife and `ai/yolov8s.pt` for people. Both models run on the first CUDA device when PyTorch reports CUDA available, otherwise on CPU. Startup prints the selected device and paths. To run the previous model, use `python ai/detect.py --local --model ai/weights/previous.pt`. The media and weights are local files excluded from Git. For other files, pass `--model`, `--person-model` and `--source`. For Firestore writes, use Application Default Credentials or an untracked `ai/serviceAccount.json`.

```sh
python ai/detect.py --local --preview
python ai/lag_detect.py --camera cam_02 --source 0 --port 5001
```

The first command prints local events. The second runs a connected camera and serves `/video_feed/cam_02`. Run one worker per camera, with separate camera IDs and ports. Files play once. A supervisor should restart live workers after device disconnects.

The tracker associates observations by bounding-box center and prefers matching species. It requires three matching labels within the last five observations and uses those matching positions to estimate movement. Briefly conflicting labels cannot rename an active incident. Passing animals are logged. An approach opens a zone warning. Human presence records co-occurrence in the sampled frame. Confidence comes from the animal model. Movement uses a trajectory heuristic that needs calibration on labeled local clips.

## Replay the real porch clip

Run `python ai/replay.py` to regenerate `ai/.runtime/replay.json` from `ai/test_video.mp4` and both models. Start the web app and use **Watch a detection replay** on the sign-in page. The development server serves the recording only over loopback. The timeline uses video time, a 0.2 second sample interval and a horizontal boundary at 60% of the frame height. The North zone and line are test settings for this camera. The seven-class checkpoint on CPU produced one bear warning at 4.2 s, a critical update at 4.8 s and withdrawal at 8.0 s. A different checkpoint may yield different results.

For an isolated dispatch test, start Firestore with `firebase emulators:start --only firestore --project demo-wildwatch`. In a second PowerShell terminal, set `$env:FIRESTORE_EMULATOR_HOST='127.0.0.1:8080'` to match the emulator port and run `node --test functions/replay.test.js`. The test feeds the recorded updates into the real function handlers and emulator, replays duplicate triggers and captures push submissions locally. It requires a disposable emulator database.

## Train new weights in Colab

Open `ai/WildWatch_Train.ipynb` in Google Colab, select a GPU runtime and choose **Run all**. It fetches [Open Images bounding boxes](https://storage.googleapis.com/openimages/web/download.html) and matching [CVDF photographs](https://github.com/cvdfoundation/open-images-dataset). It trains on bear, cheetah, deer, elephant, fox, tiger and leopard. Default limits are 400 training images per class and 60 each for validation and test. **QUICK** runs one epoch on a smaller sample. **SAVE_TO_DRIVE** keeps the run directory in Drive.

The final cell downloads `WildWatch-model.zip`. Keep the original checkpoints for comparison. Extract the new archive into a separate directory and test its weights with `python ai/detect.py --local --model path/to/best.pt --person-model path/to/yolov8s.pt --preview`. Place the selected animal checkpoint at `ai/weights/best.pt` and the person checkpoint at `ai/yolov8s.pt`, then regenerate the replay.

The worker records supported conservation labels for [tigers](https://www.worldwildlife.org/species/tiger/), [Asian elephants](https://www.worldwildlife.org/species/asian-elephant/), and [Amur leopards](https://www.worldwildlife.org/species/amur-leopard/). A broad label such as “elephant” or “bear” stays unknown when the taxon cannot be identified.

## Incidents, notifications, and edge devices

- Recent observations refresh one incident per tracked animal. Reports expire 20 seconds after the last published observation. The client applies expiry even without another snapshot. A scheduled reconciler resolves abandoned records. Older detections without lifecycle fields appear in ranger history.
- The detector caches camera settings after a successful configuration read and stages pending writes in a per-camera SQLite file. On reconnect it publishes the latest state, including expiry. Wi-Fi or a system-managed cellular IP connection can carry the same traffic.
- A Firestore trigger publishes a limited incident summary under `zones/{zone}/alerts`. Delivery jobs are separate for opening and resolution. Rangers and opted-in residents receive the channels they select. Duplicate trigger executions share a delivery ID. Provider submission failures or ambiguous outcomes are retained for operator review in the delivery document. A provider receipt indicates submission only.
- Both dashboards expose current status and ranger response. Feedback lives under each zone alert. Rangers see confirmed and disputed counts for review. Use reviewed examples for model evaluation before retraining.
- Deterrent commands are simulated by default. On a Raspberry Pi, install `gpiozero` and configure BCM pins with `--led`, optional `--buzzer`, and optional `--pir`. PIR gates idle inference. Configured approach patterns issue bounded pulses locally and record the command. Loss of visual contact ends the incident; it does not establish that a deterrent caused withdrawal. Validate placement, wiring, and patterns with the field team before use.

## Verification

```sh
python -m unittest discover -s ai -p "test_*.py" -v
npm --prefix frontend test -- --watchAll=false --runInBand
npm --prefix frontend run build
npm --prefix functions run lint
node --test functions/incident.test.js
```

For field acceptance replay the same labeled crossing, approach, and empty-frame clips on the target hardware. Record missed approaches, false warnings, inference latency, alert delivery latency, and Firestore usage. Verify provider receipts, ranger access, zone isolation, and actual device behavior in the configured development deployment.
