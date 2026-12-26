import React, { lazy, Suspense, useState, useEffect } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db, functions, httpsCallable } from "../firebase";
import { isActive, millis, useClock } from "../feed";
import { Action, FeedStatus, Preferences } from "../panels";
const IncidentMap = lazy(() => import("./AnalyticsSidebar"));
const stamp = (i) =>
  millis(i.timestamp)
    ? new Date(millis(i.timestamp)).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Unknown";
function CameraFeed({ camera, cameraId }) {
  const [showFeed, setShowFeed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  async function toggle() {
    if (showFeed) {
      setShowFeed(false);
      return;
    }
    setFailed(false);
    setBusy(true);
    try {
      const url = new URL(camera.streamUrl, window.location.origin);
      const result = await httpsCallable(
        functions,
        "cameraTicket",
      )({ camera: cameraId });
      url.searchParams.set("ticket", result.data.ticket);
      setSource(url.href);
    } catch {
      setFailed(true);
    } finally {
      setShowFeed(true);
      setBusy(false);
    }
  }
  return camera.streamUrl ? (
    <>
      <button disabled={busy} onClick={toggle}>
        {showFeed ? "Close feed" : "Open camera feed"}
      </button>
      {showFeed &&
        (failed ? (
          <p>Camera feed unavailable.</p>
        ) : (
          <img
            className="camera"
            alt={"Live feed from " + (camera.name || "camera")}
            src={source}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
        ))}
    </>
  ) : (
    <p className="subtle">Camera stream unavailable</p>
  );
}
function Evidence({ item, camera, onResponse, onFeedback, demo }) {
  const [response, setResponse] = useState(item.response || "Unassigned");
  const [reviews, setReviews] = useState("");
  useEffect(() => {
    setResponse(item.response || "Unassigned");
  }, [item.response]);
  useEffect(() => {
    if (!item.warning || demo || !item.zone) return;
    return onSnapshot(
      collection(db, "zones", item.zone, "alerts", item.id, "feedback"),
      (s) => {
        const confirmed = s.docs.filter(
          (d) => d.get("verdict") === "Confirmed",
        ).length;
        setReviews(
          confirmed + " confirmed · " + (s.size - confirmed) + " false alarm",
        );
      },
      () => setReviews("Feedback unavailable"),
    );
  }, [item.id, item.warning, item.zone, demo]);
  const fields = {
    Camera: camera.name || item.camera_id,
    Zone: item.zone,
    Movement: item.movement,
    Confidence: Number.isFinite(item.confidence)
      ? Math.round(item.confidence * 100) + "%"
      : "Unknown",
    Conservation: item.conservation,
    "Human observed":
      item.humanPresent == null ? "Unknown" : item.humanPresent ? "Yes" : "No",
    Deterrent: item.deterrentState,
    "Last observed": stamp(item),
  };
  return (
    <section className="panel evidence">
      <div className="panel-head">
        <h2>Incident detail</h2>
        <span className="badge">{item.priority || "Recorded"}</span>
      </div>
      <h3>{item.species}</h3>
      <dl>
        {Object.entries(fields).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v || "Unknown"}</dd>
          </div>
        ))}
      </dl>
      {item.warning && (
        <p>
          Community feedback · {demo ? "Demo record" : reviews || "Loading…"}
        </p>
      )}
      {item.warning && (
        <div className="actions">
          {["Confirmed", "False alarm"].map((v) => (
            <Action key={v} run={() => onFeedback(item, v)}>
              {v === "Confirmed" ? "Confirm sighting" : "Report false alarm"}
            </Action>
          ))}
        </div>
      )}
      <label>
        Ranger response
        <select value={response} onChange={(e) => setResponse(e.target.value)}>
          {[
            "Unassigned",
            "Ranger dispatched",
            "Rescue in progress",
            "Response complete",
          ].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <Action run={() => onResponse(item.id, response)}>Save response</Action>
      <CameraFeed camera={camera} cameraId={item.camera_id} />
      {Number.isFinite(item.location?.lat) &&
        Number.isFinite(item.location?.lon) && (
          <Suspense fallback={<p>Loading map…</p>}>
            <IncidentMap location={item.location} />
          </Suspense>
        )}
    </section>
  );
}
export default function Ranger({
  items,
  status,
  cameras,
  older = [],
  more,
  onResponse,
  onFeedback,
  profile,
  zones,
  onSave,
}) {
  const now = useClock(),
    [choice, setChoice] = useState(null),
    [tab, setTab] = useState("Active");
  const known = new Set(items.map((i) => i.id));
  const all = [...items, ...older.filter((i) => !known.has(i.id))];
  const open = all.filter((i) => isActive(i, now));
  const list = tab === "Active" ? open : all.filter((i) => !isActive(i, now));
  const selected = list.find((i) => i.id === choice) || list[0];
  const counts = new Map();
  const [showMap, setShowMap] = useState(false);
  const mapped = all
    .filter(
      (i) =>
        Number.isFinite(i.location?.lat) && Number.isFinite(i.location?.lon),
    )
    .slice(0, 40);
  all.forEach((i) => counts.set(i.species, (counts.get(i.species) || 0) + 1));
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Field monitor</h1>
          <p>Wildlife activity and incident response</p>
        </div>
        <FeedStatus status={status} />
      </div>
      <div className="metrics">
        {[
          ["Active incidents", open.length],
          ["Approach warnings", open.filter((i) => i.warning).length],
          ["Registered cameras", Object.keys(cameras).length],
        ].map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <div className="columns">
        <section>
          <div className="panel">
            <div className="panel-head">
              <h2>Incident log</h2>
              <div className="tabs">
                {["Active", "History"].map((t) => (
                  <button
                    key={t}
                    aria-pressed={tab === t}
                    onClick={() => setTab(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
            {list.map((i) => (
              <button
                className={"row " + (i === selected ? "selected" : "")}
                key={i.id}
                onClick={() => setChoice(i.id)}
              >
                <span>
                  <b>{i.species || "Unknown species"}</b>
                  <small>
                    Zone {i.zone || "unknown"} ·{" "}
                    {cameras[i.camera_id]?.name || i.camera_id}
                  </small>
                </span>
                <span>
                  <span
                    className={
                      "badge " + (i.warning && isActive(i, now) ? "warn" : "")
                    }
                  >
                    {i.movement || "Recorded"}
                  </span>
                  <small>{stamp(i)}</small>
                </span>
              </button>
            ))}
            {!list.length && (
              <p className="empty">
                {status === "Connecting"
                  ? "Loading incidents…"
                  : status === "Unavailable" || status === "Offline"
                    ? "Feed unavailable."
                    : "No " +
                      (tab === "Active"
                        ? "active incidents."
                        : "incident history.")}
              </p>
            )}
            {tab === "History" && more && (
              <Action run={more}>Load older incidents</Action>
            )}
          </div>
          {!!all.length && (
            <div className="panel">
              <h2>Species in loaded records</h2>
              {[...counts]
                .sort((a, b) => b[1] - a[1])
                .map(([s, n]) => (
                  <div className="summary-row" key={s}>
                    {s}
                    <b>{n}</b>
                  </div>
                ))}
            </div>
          )}
        </section>
        {selected ? (
          <Evidence
            key={selected.id}
            item={selected}
            camera={cameras[selected.camera_id] || {}}
            onResponse={onResponse}
            onFeedback={onFeedback}
            demo={status === "Simulation"}
          />
        ) : (
          <aside className="panel empty">
            Select an incident to view its evidence.
          </aside>
        )}
      </div>
      {mapped.length > 0 && (
        <details
          className="panel prefs"
          onToggle={(e) => setShowMap(e.currentTarget.open)}
        >
          <summary>Detection map</summary>
          {showMap && (
            <Suspense fallback={<p>Loading map…</p>}>
              <IncidentMap sightings={mapped} />
            </Suspense>
          )}
        </details>
      )}
      <details className="panel prefs">
        <summary>Camera directory</summary>
        {Object.entries(cameras).map(([id, camera]) => (
          <section key={id} className="camera-entry">
            <h3>{camera.name || id}</h3>
            <p>{camera.zone ? "Zone " + camera.zone : id}</p>
            <CameraFeed camera={camera} cameraId={id} />
          </section>
        ))}
        {!Object.keys(cameras).length && <p>No cameras registered.</p>}
      </details>
      <Preferences {...{ profile, zones, onSave }} />
    </>
  );
}
