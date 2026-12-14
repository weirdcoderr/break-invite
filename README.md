# Break Invite

## Background notifications

Background push uses Firebase Cloud Messaging (FCM); no ntfy topics or sender secrets are shipped to the browser. The browser stores its FCM registration in the authenticated user's `push_tokens` documents. Firestore rules allow each user to manage only their own registration, while Cloud Functions send invite and reply notifications using the Admin SDK.

Before deploying:

1. In Firebase Console, open **Project settings → Cloud Messaging → Web configuration** and generate a Web Push certificate key pair.
2. Replace `VAPID_KEY` in `index.html` with the certificate's **public** key. It is expected to be public.
3. Ensure Cloud Messaging and Cloud Functions are enabled for the Firebase project. Cloud Functions deployment may require the Blaze billing plan.
4. Deploy the Firestore rules and functions:

   ```sh
   firebase deploy --project break-invite --only firestore:rules,functions
   ```

5. Publish the updated static site to GitHub Pages and sign in on each device. Select **Enable Alerts** once per device and allow browser notifications.

Push delivery requires a supported browser, notification permission, and a secure origin (GitHub Pages is HTTPS). A browser/device must enable alerts separately. Signing out removes that device's registration. The legacy ntfy topics were removed from the client; because they appeared in repository history, do not reuse them.
