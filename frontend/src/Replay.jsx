import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Brand } from "./visuals";

function milestones(frames) {
  const steps = [];
  const alerts = new Set();
  const seen = new Set();
  for (const frame of frames) {
    for (const event of frame.updates) {
      let label;
      if (event.status === "resolved") {
        label =
          event.movement === "withdrawing"
            ? "Withdrawal observed"
            : "Recording ended";
        alerts.delete(event.id);
      } else if (event.warning && !alerts.has(event.id)) {
        alerts.add(event.id);
        seen.add(event.id);
        label = "Zone warning opened";
      } else if (!seen.has(event.id)) {
        seen.add(event.id);
        label = "Sighting confirmed";
      } else if (
        event.warning &&
        event.humanPresent &&
        !seen.has(event.id + "person")
      ) {
        seen.add(event.id + "person");
        label = "Person and animal in frame";
      }
      if (label) steps.push({ time: frame.time, label, event });
    }
  }
  return steps;
}

export default function Replay() {
  const [data, setData] = useState(null);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState(false);
  const video = useRef(null);
  useEffect(() => {
    const abort = new AbortController();
    fetch("/local/replay.json", { signal: abort.signal })
      .then((r) => r.json())
      .then((json) => setData({ ...json, steps: milestones(json.frames) }))
      .catch((e) => {
        if (e.name !== "AbortError") setError(true);
      });
    return () => abort.abort();
  }, []);
  const frame = data?.frames.filter((f) => f.time <= seconds + 0.001).at(-1);
  const changes =
    data?.frames
      .filter((f) => f.time <= seconds + 0.001)
      .flatMap((f) => f.updates) || [];
  const incidents = new Map();
  for (const update of changes) {
    incidents.set(update.id, { ...incidents.get(update.id), ...update });
  }
  const records = [...incidents.values()];
  const current = records.find((i) => i.status === "active" && i.warning)
    || records.find((i) => i.status === "active") || records.at(-1) || {};
  const open = current.warning && current.status === "active";
  const last = data?.steps.filter((s) => s.time <= seconds + 0.001).at(-1);
  function seek(t) {
    video.current.pause();
    video.current.currentTime = t;
    setSeconds(t);
  }
  return (
    <div className="shell replay">
      <header>
        <Brand />
        <Link className="demo-link" to="/">
          Back to sign in
        </Link>
      </header>
      <main>
        <div className="page-heading">
          <div>
            <h1>Detection replay</h1>
            <p>Porch camera · North zone</p>
          </div>
          <Link to="/demo">Explore dashboards ↗</Link>
        </div>
        {error ? (
          <p role="alert">
            Recording unavailable. Run <code>python ai/replay.py</code> with the
            local model and video files.
          </p>
        ) : !data ? (
          <p>Loading recording…</p>
        ) : (
          <div className="playback">
            <section className="screen" aria-label="Recorded camera footage">
              <div className="footage">
                <video
                  ref={video}
                  src="/local/porch.mp4"
                  muted
                  playsInline
                  controls
                  preload="auto"
                  onError={() => setError(true)}
                  onLoadedMetadata={() =>
                    seek(data.steps.find((s) => s.event.warning)?.time || 0)
                  }
                  onTimeUpdate={(e) => setSeconds(e.currentTarget.currentTime)}
                />
                <div
                  className="boundary"
                  style={{ top: data.boundary.position * 100 + "%" }}
                >
                  <span>Boundary</span>
                </div>
                {frame?.detections.map((d, i) => {
                  const [x, y, w, h] = d.rect;
                  return (
                    <div
                      className="detection"
                      key={i}
                      style={{
                        left: x * 100 + "%",
                        top: y * 100 + "%",
                        width: w * 100 + "%",
                        height: h * 100 + "%",
                      }}
                    >
                      <span>
                        {d.species} {Math.round(d.confidence * 100)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
            <section className="replay-info">
              <div className="panel">
                <div className="panel-head">
                  <h2>Resident alert</h2>
                  <span className={"badge " + (open ? "warn" : "")}>
                    {open
                      ? "Active"
                      : current.status === "resolved"
                        ? "Ended"
                        : "Monitoring"}
                  </span>
                </div>
                <h3>
                  {open
                    ? current.species + " approaching"
                    : current.status === "resolved"
                      ? "Warning ended"
                      : "No active warning"}
                </h3>
                <p>
                  {open
                    ? "North zone · " +
                      (current.humanPresent
                        ? "Person also detected"
                        : "Boundary approach detected")
                    : current.status === "resolved"
                      ? "The incident has closed."
                      : "Waiting for a confirmed approach."}
                </p>
                <small>Local playback · External messages disabled</small>
              </div>
              <div className="panel">
                <div className="panel-head">
                  <h2>Event timeline</h2>
                  <button
                    onClick={() => {
                      seek(0);
                      video.current.play();
                    }}
                  >
                    Replay from start
                  </button>
                </div>
                {data.steps.map((step, i) => (
                  <button
                    key={i}
                    className={"moment " + (last === step ? "current" : "")}
                    onClick={() => seek(step.time)}
                  >
                    <span>{step.time.toFixed(1)}s</span>
                    {step.label}
                  </button>
                ))}
              </div>
              <p className="caption">
                Boxes show individual model predictions. The tracker waits for
                repeated sightings before it opens an incident.
              </p>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
