import React, { useEffect, useState } from "react";

export function Preferences({ profile, zones, onSave }) {
  const [zone, setZone] = useState(profile.zone || ""),
    [channels, setChannels] = useState(profile.channels || []);
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const mapped = zones.filter(
    (z) =>
      Number.isFinite(z.center?.lat) &&
      Number.isFinite(z.center?.lon) &&
      z.radiusKm > 0,
  );
  function locate() {
    if (!navigator.geolocation) {
      setMessage("Location unavailable. Choose a zone manually.");
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const rad = Math.PI / 180;
        const matches = mapped
          .map((z) => {
            const a =
              Math.sin(((z.center.lat - coords.latitude) * rad) / 2) ** 2 +
              Math.cos(coords.latitude * rad) *
                Math.cos(z.center.lat * rad) *
                Math.sin(((z.center.lon - coords.longitude) * rad) / 2) ** 2;
            return {
              z,
              distance: 12742 * Math.asin(Math.sqrt(Math.min(1, a))),
            };
          })
          .filter((m) => m.distance <= m.z.radiusKm)
          .sort((a, b) => a.distance - b.distance);
        if (matches.length) {
          setZone(matches[0].z.id);
          setMessage("Nearby zone selected. Save to subscribe.");
        } else
          setMessage("Outside configured coverage. Choose a zone manually.");
        setBusy(false);
      },
      () => {
        setBusy(false);
        setMessage("Location unavailable. Choose a zone manually.");
      },
      { timeout: 8000 },
    );
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await onSave(zone, channels);
      setMessage("Preferences saved.");
    } catch (err) {
      setMessage(err.message || "Could not save preferences.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel prefs" open={!profile.zone || undefined}>
      <summary>Notification preferences</summary>
      <form onSubmit={save}>
        <label>
          Monitoring zone
          <select
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            required
          >
            <option value="">Select a zone</option>
            {zones.map((z) => (
              <option key={z.id || z}>{z.id || z}</option>
            ))}
          </select>
        </label>
        {mapped.length > 0 && (
          <button type="button" disabled={busy} onClick={locate}>
            Find my zone
          </button>
        )}
        {!zones.length && <p>No zones have been configured.</p>}
        <fieldset>
          <legend>Additional notifications</legend>
          {Object.entries({
            sms: "SMS",
            whatsapp: "WhatsApp",
            voice: "Voice call",
            push: "Device push",
          }).map(([id, label]) => (
            <label className="check" key={id}>
              <input
                type="checkbox"
                checked={channels.includes(id)}
                onChange={(e) =>
                  setChannels(
                    e.target.checked
                      ? [...channels, id]
                      : channels.filter((c) => c !== id),
                  )
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
        <button disabled={busy || !zone}>
          {busy ? "Saving…" : "Save preferences"}
        </button>
        <span role="status">{message}</span>
      </form>
    </details>
  );
}
export function FeedStatus({ status }) {
  return (
    <span
      className={"connection " + (status === "Connected" ? "connected" : "")}
    >
      <i />
      {status}
    </span>
  );
}
export function Action({ children, run }) {
  const [busy, setBusy] = useState(false),
    [msg, setMsg] = useState("");
  useEffect(() => {
    setMsg("");
  }, [children]);
  return (
    <div className="action">
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await run();
            setMsg("Saved.");
          } catch {
            setMsg("Could not complete. Try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Working…" : children}
      </button>
      {msg && <small role="status">{msg}</small>}
    </div>
  );
}
