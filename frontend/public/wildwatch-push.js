self.addEventListener("push", (event) => {
  const data = event.data?.json() || {};
  const notice = data.notification || {};
  event.waitUntil(
    self.registration.showNotification(notice.title || "WildWatch", {
      body: notice.body || "A wildlife warning has changed.",
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/"));
});
