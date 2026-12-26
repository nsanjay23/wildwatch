import React, { useEffect, useState } from "react";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  updateDoc,
  setDoc,
  serverTimestamp,
  query,
  orderBy,
  startAfter,
  limit,
} from "firebase/firestore";
import { signOut } from "firebase/auth";
import { auth, db } from "./firebase";
import { useFeed } from "./feed";
import Ranger from "./pages/RangerDashboard";
import Resident from "./pages/UserDashboard";
import { Brand } from "./visuals";

export function Frame({ role, onExit, demo, children }) {
  return (
    <div className="shell">
      <header>
        <Brand />
        <div className="header-actions">
          <span className="muted">
            {demo
              ? "Demo workspace"
              : role === "ranger"
                ? "Ranger workspace"
                : "Community workspace"}
          </span>
          <button onClick={onExit}>{demo ? "Exit demo" : "Sign out"}</button>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}
export default function Workspace({ session }) {
  const ranger = session.role === "ranger";
  const [profile, setProfile] = useState(null),
    [zones, setZones] = useState([]),
    [cameras, setCameras] = useState({}),
    [error, setError] = useState("");
  useEffect(() => {
    const stop = onSnapshot(
      doc(db, "users", session.uid),
      (s) => setProfile(s.data()),
      () => setError("Profile unavailable."),
    );
    getDocs(collection(db, "zones"))
      .then((s) => setZones(s.docs.map((d) => ({ ...d.data(), id: d.id }))))
      .catch(() => setError("Zones unavailable."));
    if (ranger)
      getDocs(collection(db, "cameras"))
        .then((s) =>
          setCameras(Object.fromEntries(s.docs.map((d) => [d.id, d.data()]))),
        )
        .catch(() => setError("Camera directory unavailable."));
    return stop;
  }, [session.uid, ranger]);
  return (
    <Frame
      role={session.role}
      onExit={() => signOut(auth).catch(() => setError("Sign-out failed."))}
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {profile ? (
        <Connected
          key={profile.zone || "unset"}
          {...{ profile, zones, cameras, ranger, session }}
        />
      ) : (
        <p>Loading profile…</p>
      )}
    </Frame>
  );
}
function Connected({ profile, zones, cameras, ranger, session }) {
  const feed = useFeed(ranger, profile.zone);
  const [lastSignal, setLastSignal] = useState(null);
  useEffect(() => {
    if (ranger || !profile.zone) return;
    return onSnapshot(
      doc(db, "zones", profile.zone),
      (s) => setLastSignal(s.get("lastSignal") || null),
      () => setLastSignal(null),
    );
  }, [ranger, profile.zone]);
  const [older, setOlder] = useState([]),
    [cursor, setCursor] = useState(null),
    [end, setEnd] = useState(false);
  async function more() {
    const ref = collection(db, "detections");
    const last = cursor || feed.lastRecent;
    if (!last) {
      setEnd(true);
      return;
    }
    const result = await getDocs(
      query(ref, orderBy("timestamp", "desc"), startAfter(last), limit(40)),
    );
    setOlder((items) => [
      ...items,
      ...result.docs.map((d) => ({ ...d.data(), id: d.id })),
    ]);
    setCursor(result.docs.at(-1));
    setEnd(result.size < 40);
  }
  async function save(zone, channels) {
    const patch = { zone, channels };
    if (channels.includes("push")) {
      const { getMessaging, getToken, isSupported } = await import(
        "firebase/messaging"
      );
      if (!(await isSupported()) || !process.env.REACT_APP_VAPID_KEY)
        throw Error("Push is unavailable on this device or deployment.");
      if ((await Notification.requestPermission()) !== "granted")
        throw Error("Allow notifications to enable push.");
      const worker =
        await navigator.serviceWorker.register("/wildwatch-push.js");
      patch.pushToken = await getToken(getMessaging(), {
        vapidKey: process.env.REACT_APP_VAPID_KEY,
        serviceWorkerRegistration: worker,
      });
    }
    await updateDoc(doc(db, "users", session.uid), patch);
  }
  const prefs = {
    profile,
    zones,
    onSave: save,
    onFeedback: (item, verdict) =>
      setDoc(
        doc(db, "zones", item.zone, "alerts", item.id, "feedback", session.uid),
        { verdict, at: serverTimestamp() },
      ),
  };
  if (ranger)
    return (
      <Ranger
        {...feed}
        {...prefs}
        cameras={cameras}
        older={older}
        more={!end && feed.hasMore ? more : null}
        onResponse={(id, response) =>
          updateDoc(doc(db, "detections", id), { response })
        }
      />
    );
  return <Resident {...feed} lastSignal={lastSignal} {...prefs} />;
}
