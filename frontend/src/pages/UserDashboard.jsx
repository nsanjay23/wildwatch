import React from "react";
import { isActive, millis, useClock } from "../feed";
import { Action, FeedStatus, Preferences } from "../panels";

export default function Resident({
  items,
  status,
  lastSignal,
  profile,
  zones,
  onSave,
  onFeedback,
}) {
  const now = useClock();
  const signalMissing =
    lastSignal !== undefined && now - millis(lastSignal) > 45000;
  const active = items.filter(
    (i) => i.zone === profile.zone && isActive(i, now),
  );
  const recent = items
    .filter((i) => i.zone === profile.zone && !isActive(i, now))
    .slice(0, 10);
  function row(item, open) {
    return (
      <article className="panel incident" key={item.id}>
        <span className={"badge " + (open ? "warn" : "")}>
          {open ? "Active warning" : "Ended"}
        </span>
        <h3>{item.species}</h3>
        <p>
          Zone {item.zone} · {new Date(millis(item.timestamp)).toLocaleString()}
        </p>
        <p>{item.response || "Awaiting ranger response"}</p>
        <div className="actions">
          {["Confirmed", "False alarm"].map((v) => (
            <Action key={v} run={() => onFeedback(item, v)}>
              {v === "Confirmed" ? "Confirm sighting" : "Report false alarm"}
            </Action>
          ))}
        </div>
      </article>
    );
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Community alerts</h1>
          <p>
            {profile.zone
              ? "Monitoring zone " + profile.zone
              : "Choose the area you want to monitor."}
          </p>
        </div>
        {profile.zone && (
          <FeedStatus
            status={
              status === "Connected" && signalMissing
                ? "Camera signal unavailable"
                : status
            }
          />
        )}
      </div>
      {profile.zone && (
        <>
          <h2>Current warnings</h2>
          {active.map((i) => row(i, true))}
          {!active.length && (
            <div className="panel empty">
              {(status === "Connected" && !signalMissing) ||
              status === "Simulation"
                ? "No active warnings for this zone."
                : status === "Connecting"
                  ? "Loading zone warnings…"
                  : "Current warning status unavailable."}
            </div>
          )}
          {!!recent.length && (
            <>
              <h2>Recent warnings</h2>
              {recent.map((i) => row(i, false))}
            </>
          )}
        </>
      )}
      <Preferences {...{ profile, zones, onSave }} />
    </>
  );
}
