import React, { useState } from "react";
import { Link } from "react-router-dom";
import { signInWithCustomToken } from "firebase/auth";
import { isValidPhoneNumber } from "react-phone-number-input";
import { auth, functions, httpsCallable } from "../firebase";
import { Brand } from "../visuals";

export default function Login() {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e) {
    e.preventDefault();
    setError("");
    const normalized = phone.replace(/[\s()-]/g, "");
    if (!isValidPhoneNumber(normalized)) {
      setError("Include your country code and a valid phone number.");
      return;
    }
    setBusy(true);
    try {
      const result = await httpsCallable(
        functions,
        sent ? "checkOtp" : "sendOtp",
      )({ phone: normalized, code });
      if (sent) await signInWithCustomToken(auth, result.data.token);
      else setSent(true);
    } catch (err) {
      setError(
        err.code === "functions/internal"
          ? "Sign-in is unavailable. Please try again."
          : err.message,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="shell entrance">
      <header>
        <Brand />
        <Link className="demo-link" to="/demo">
          Explore the demo <span aria-hidden="true">↗</span>
        </Link>
      </header>
      <main className="signin">
        <section className="terrain-panel" aria-label="Tiger in a forest">
          <div className="intro">
            <h1>Wildlife monitoring</h1>
            <p>Track sightings and coordinate local alerts.</p>
          </div>
        </section>
        <section className="signin-form">
          <h2>{sent ? "Verify your number" : "Sign in"}</h2>
          <p className="lead">
            {sent
              ? "Enter the code sent to " + phone + "."
              : "Access your ranger or community dashboard."}
          </p>
          <form onSubmit={submit}>
            <label htmlFor="login-field">
              {sent ? "Verification code" : "Phone number"}
            </label>
            {sent ? (
              <input
                key="otp"
                id="login-field"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                autoFocus
              />
            ) : (
              <input
                key="phone"
                id="login-field"
                type="tel"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button className="primary" disabled={busy}>
              {busy
                ? "Please wait…"
                : sent
                  ? "Verify and sign in"
                  : "Send verification code"}{" "}
              <span aria-hidden="true">→</span>
            </button>
            {sent && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSent(false);
                  setCode("");
                  setError("");
                }}
              >
                Change number or request a new code
              </button>
            )}
          </form>
          {process.env.NODE_ENV === "development" && (
            <Link className="replay-link" to="/replay">
              <span aria-hidden="true">▷</span> Watch a detection replay
            </Link>
          )}
        </section>
      </main>
    </div>
  );
}
