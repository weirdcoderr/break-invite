# Break Invite

## Notifications without Firebase Functions

Background phone notifications use a Cloudflare Worker and ntfy, so this app does not need Firebase Cloud Functions or a Firebase billing-plan upgrade. The Worker verifies Firebase ID tokens, checks invite documents through the existing Firestore rules, and sends to recipient topics held as Cloudflare secrets. The app source does not contain the topics.

Pending coffee and lunch invitations remain actionable for five minutes. Older pending invitations are hidden and won't trigger a new in-app alert.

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

## Spotify search and sharing

The Song activity can search Spotify and share a track without copying a link. Each person connects their own Spotify account; shared tracks appear in the live list with an embedded player and an **Open in Spotify** link. Playback is controlled independently on each device, not synchronized.

To enable in-app search:

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add this exact redirect URI in the app settings: `https://weirdcoderr.github.io/break-invite/`.
3. Copy the app's Client ID into `SPOTIFY_CLIENT_ID` in `index.html`. The Client ID is public; do not put a Spotify client secret in the website.
4. If the Spotify app is in Development Mode, add both Spotify accounts as allowed users in its dashboard.
5. Publish the updated site. Each person opens **Song → Connect Spotify**, approves access, searches for a track, and taps **Share**. Album, playlist, and track links can still be shared manually.

Spotify's account, app-mode, playback, and API restrictions apply. A Spotify app login is separate from the Break Invite login.

## Shared Wordle

The Games activity contains a cooperative Wordle board for the two Break Invite accounts. Choose Daily or Unlimited; the game starts after both players select the same mode. Guesses and turns sync live, with players alternating guesses on one shared six-row board. The in-app word list is intentionally compact.

Deploy the updated Firestore rules before playing so only the two configured accounts can access and update the shared game:

```sh
npx --yes firebase-tools@latest deploy --project break-invite --only firestore:rules
```

### Firestore rules

Deploy Firestore rules and indexes separately; this does not require Firebase Functions:

```sh
npx --yes firebase-tools@latest deploy --project break-invite --only firestore:rules,firestore:indexes
```

The ntfy topics are unguessable bearer secrets, not private authenticated channels. Do not commit them, share them publicly, or reuse the old topic names from repository history. Cloudflare Worker free-tier limits and ntfy availability apply.
