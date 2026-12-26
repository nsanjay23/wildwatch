import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import App from "./App";
import Resident from "./pages/UserDashboard";
import { onIdTokenChanged } from "firebase/auth";
import { httpsCallable } from "./firebase";
jest.mock("./firebase", () => ({
  auth: {},
  db: {},
  functions: {},
  httpsCallable: jest.fn(),
}));
jest.mock("firebase/auth", () => ({
  onIdTokenChanged: jest.fn(),
  signInWithCustomToken: jest.fn(),
}));

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  onIdTokenChanged.mockImplementation((auth, callback) => {
    callback(null);
    return () => {};
  });
});
test("protected ranger entry redirects to sign-in and can request an OTP", async () => {
  window.history.replaceState({}, "", "/ranger");
  const send = jest.fn().mockResolvedValue({ data: { success: true } });
  httpsCallable.mockReturnValue(send);
  render(<App />);
  fireEvent.change(await screen.findByLabelText("Phone number"), {
    target: { value: "+919876543210" },
  });
  fireEvent.click(screen.getByText("Send verification code"));
  expect(await screen.findByLabelText("Verification code")).toBeInTheDocument();
  expect(send).toHaveBeenCalledWith({ phone: "+919876543210", code: "" });
});
test("resident sees only their zone and the warning expires without another snapshot", async () => {
  jest.useFakeTimers();
  const now = Date.now();
  const item = {
    id: "a",
    species: "Tiger",
    zone: "A",
    timestamp: now,
    expiresAt: now + 1200,
    status: "active",
  };
  const feedback = jest.fn().mockResolvedValue();
  render(
    <Resident
      items={[item, { ...item, id: "b", zone: "B", species: "Bear" }]}
      status="Connected"
      profile={{ zone: "A" }}
      zones={["A", "B"]}
      onSave={jest.fn()}
      onFeedback={feedback}
    />,
  );
  expect(screen.getByText("Active warning")).toBeInTheDocument();
  expect(screen.queryByText("Bear")).not.toBeInTheDocument();
  await act(async () => fireEvent.click(screen.getByText("Confirm sighting")));
  await waitFor(() => expect(feedback).toHaveBeenCalledWith(item, "Confirmed"));
  act(() => jest.advanceTimersByTime(2000));
  expect(
    screen.getByText("No active warnings for this zone."),
  ).toBeInTheDocument();
  expect(screen.getByText("Ended")).toBeInTheDocument();
  jest.useRealTimers();
});
test("a disconnected feed never claims there are no active warnings", () => {
  render(
    <Resident
      items={[]}
      status="Offline"
      profile={{ zone: "A" }}
      zones={["A"]}
    />,
  );
  expect(
    screen.getByText("Current warning status unavailable."),
  ).toBeInTheDocument();
});
