import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Frame } from "./Workspace";
import Ranger from "./pages/RangerDashboard";
import Resident from "./pages/UserDashboard";
function sample() {
  const now = Date.now();
  return [
    {
      id: "example-1",
      species: "Tiger",
      camera_id: "north",
      zone: "North",
      movement: "approaching",
      conservation: "Endangered",
      confidence: 0.89,
      warning: true,
      humanPresent: false,
      priority: "high",
      status: "active",
      timestamp: now,
      expiresAt: now + 60000,
      deterrentState: "simulated: indicator light",
    },
    {
      id: "example-2",
      species: "Elephant",
      camera_id: "east",
      zone: "East",
      movement: "passing",
      confidence: 0.94,
      conservation: "Unknown",
      priority: "routine",
      status: "resolved",
      timestamp: now - 120000,
    },
  ];
}
export default function Demo() {
  const navigate = useNavigate(),
    [role, setRole] = useState("ranger"),
    [items, setItems] = useState(sample);
  const [profile, setProfile] = useState({ zone: "North", channels: [] }),
    [feedback, setFeedback] = useState({});
  const props = {
    items,
    status: "Simulation",
    profile,
    onFeedback: async (item, verdict) =>
      setFeedback({ ...feedback, [item.id]: verdict }),
    zones: ["North", "East"],
    onSave: async (zone, channels) => setProfile({ zone, channels }),
  };
  return (
    <Frame role={role} demo onExit={() => navigate("/")}>
      <div className="demo-bar">
        {process.env.NODE_ENV === "development" && (
          <Link to="/replay">Watch bear replay ↗</Link>
        )}
        <span>Sample incidents · simulated data</span>
        <div className="tabs">
          {["ranger", "resident"].map((v) => (
            <button
              aria-pressed={v === role}
              key={v}
              onClick={() => setRole(v)}
            >
              {v}
            </button>
          ))}
        </div>
        <button
          onClick={() => {
            setItems(sample());
            setFeedback({});
          }}
        >
          Restart scenario
        </button>
      </div>
      {role === "ranger" ? (
        <Ranger
          {...props}
          cameras={{
            north: { name: "Forest boundary" },
            east: { name: "East crossing" },
          }}
          onResponse={(id, response) =>
            setItems(items.map((i) => (i.id === id ? { ...i, response } : i)))
          }
        />
      ) : (
        <Resident {...props} items={items.filter((i) => i.warning)} />
      )}
      {Object.entries(feedback).map(([id, v]) => (
        <p key={id}>Sample sighting feedback · {v}</p>
      ))}
    </Frame>
  );
}
