importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDPX05h894tMAIH8PMq9b56l6JOcJerhRs",
  authDomain: "break-invite.firebaseapp.com",
  projectId: "break-invite",
  storageBucket: "break-invite.firebasestorage.app",
  messagingSenderId: "1077330103840",
  appId: "1:1077330103840:web:0097756face94d5acff645"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || payload.data?.title || "Break Invite";
  const body = payload.notification?.body || payload.data?.body || "Time for a break!";
  const url = payload.fcmOptions?.link || payload.data?.url || "https://weirdcoderr.github.io/break-invite/";

  self.registration.showNotification(title, {
    body,
    data: { url }
  });
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "https://weirdcoderr.github.io/break-invite/";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
