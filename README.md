# Break Invite

## Notifications without Firebase Functions

Background phone notifications use a Cloudflare Worker and ntfy, so this app does not need Firebase Cloud Functions or a Firebase billing-plan upgrade. The Worker verifies Firebase ID tokens, checks invite documents through the existing Firestore rules, and sends to recipient topics held as Cloudflare secrets. The app source does not contain the topics.

### Deploy the Worker

1. Create a Cloudflare account and install/use Wrangler from Cloud Shell:

   ```sh
   cd worker
   npm install
   npx wrangler login
   ```

2. Generate two separate high-entropy topic names and keep them private:

   ```sh
   openssl rand -hex 24
   openssl rand -hex 24
   ```

   Set each value as a Worker secret. Save the first privately for Khaled and the second for Nour:

   ```sh
   npx wrangler secret put NTFY_TOPIC_KHALED
   npx wrangler secret put NTFY_TOPIC_NOUR
   ```

3. Deploy the Worker:

   ```sh
   npx wrangler deploy
   ```

4. Copy the `workers.dev` URL printed by Wrangler into `NOTIFICATION_WORKER_URL` in `index.html`, then publish that change to GitHub Pages.

5. On each phone, install the ntfy app, sign in to Break Invite, select **Set up phone alerts**, and subscribe to the displayed topic in ntfy. Each account sees only its own topic.

### Firestore rules

Deploy rule changes separately; this does not require Firebase Functions:

```sh
npx --yes firebase-tools@latest deploy --project break-invite --only firestore:rules
```

The ntfy topics are unguessable bearer secrets, not private authenticated channels. Do not commit them, share them publicly, or reuse the old topic names from repository history. Cloudflare Worker free-tier limits and ntfy availability apply.
