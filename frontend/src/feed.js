import { useEffect, useState } from "react";
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "./firebase";

export function millis(value) {
  return (
    value?.toMillis?.() ??
    (value?.seconds ? value.seconds * 1000 : Number(value) || 0)
  );
}
export function isActive(item, now) {
  return item.status === "active" && millis(item.expiresAt) > now;
}
export function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}
export function useFeed(ranger, zone) {
  const [state, setState] = useState({ items: [], status: "Connecting" });
  useEffect(() => {
    setState({ items: [], status: "Connecting" });
    if (!ranger && !zone) return;
    const ref = ranger
      ? collection(db, "detections")
      : collection(db, "zones", zone, "alerts");
    const groups = [[], []],
      states = ["Connecting", "Connecting"];
    let lastRecent = null;
    function publish() {
      const unique = new Map(
        [...groups[1], ...groups[0]].map((item) => [item.id, item]),
      );
      setState({
        lastRecent,
        hasMore: groups[1].length === 40,
        items: [...unique.values()].sort(
          (a, b) => millis(b.timestamp) - millis(a.timestamp),
        ),
        status: states.includes("Unavailable")
          ? "Unavailable"
          : states.includes("Connecting")
            ? "Connecting"
            : states.includes("Offline")
              ? "Offline"
              : "Connected",
      });
    }
    const queries = [
      query(ref, where("status", "==", "active")),
      query(ref, orderBy("timestamp", "desc"), limit(40)),
    ];
    const stops = queries.map((q, i) =>
      onSnapshot(
        q,
        { includeMetadataChanges: true },
        (snap) => {
          if (i === 1) lastRecent = snap.docs.at(-1);
          groups[i] = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
          states[i] = snap.metadata.fromCache ? "Offline" : "Connected";
          publish();
        },
        () => {
          groups[i] = [];
          states[i] = "Unavailable";
          publish();
        },
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [ranger, zone]);
  return state;
}
