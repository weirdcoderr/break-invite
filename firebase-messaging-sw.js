importScripts("https://www.gstatic.com/firebasejs/12.2.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.2.1/firebase-messaging-compat.js");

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
  const title = payload.notification?.title || "Break Invite";
  const options = {
    body: payload.notification?.body || "You have a new break invite.",
    data: { url: payload.data?.url || "https://weirdcoderr.github.io/break-invite/" }
  };
  return self.registration.showNotification(title, options);
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "https://weirdcoderr.github.io/break-invite/";

  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.navigate(targetUrl);
        return client.focus();
      }
    }
    return clients.openWindow?.(targetUrl);
  })());
});
