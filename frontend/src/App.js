import React, { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { onIdTokenChanged } from "firebase/auth";
import { auth } from "./firebase";
import Login from "./pages/Login";
const Workspace = lazy(() => import("./Workspace"));
const Demo = lazy(() => import("./Demo"));
const Replay = lazy(() => import("./Replay"));

function Session() {
  const [session, setSession] = useState(undefined);
  useEffect(() => {
    let sequence = 0;
    const stop = onIdTokenChanged(auth, async (user) => {
      const current = ++sequence;
      try {
        const claims = user ? (await user.getIdTokenResult()).claims : {};
        if (current === sequence)
          setSession(user ? { uid: user.uid, role: claims.role } : null);
      } catch {
        if (current === sequence) setSession(null);
      }
    });
    return () => {
      sequence++;
      stop();
    };
  }, []);
  const home = session?.role === "ranger" ? "/ranger" : "/user";
  const loading = (
    <main className="shell">
      <p role="status">Opening WildWatch…</p>
    </main>
  );
  function protectedPage(path) {
    if (session === undefined) return loading;
    if (!session || home !== path)
      return <Navigate replace to={session ? home : "/"} />;
    return <Workspace key={session.uid} session={session} />;
  }
  return (
    <Suspense fallback={loading}>
      <Routes>
        <Route
          path="/"
          element={session ? <Navigate replace to={home} /> : <Login />}
        />
        <Route path="/ranger" element={protectedPage("/ranger")} />
        <Route path="/user" element={protectedPage("/user")} />
        <Route path="/demo" element={<Demo />} />
        {process.env.NODE_ENV === "development" && (
          <Route path="/replay" element={<Replay />} />
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
export default function App() {
  return (
    <BrowserRouter>
      <Session />
    </BrowserRouter>
  );
}
