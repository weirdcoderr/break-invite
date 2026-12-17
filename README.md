# Break Invite

## Notifications without Firebase Functions

Background phone notifications use a Cloudflare Worker and ntfy, so this app does not need Firebase Cloud Functions or a Firebase billing-plan upgrade. The Worker verifies Firebase ID tokens, checks invite and shared-song documents through the existing Firestore rules, and sends to recipient topics held as Cloudflare secrets. The app source does not contain the topics.

Sharing a song also sends a notification to the recipient's existing ntfy topic. The notification opens the Break Invite site when tapped; the recipient must still subscribe to their topic in the ntfy app.

Pending coffee and lunch invitations remain actionable for five minutes. Older pending invitations are hidden and won't trigger a new in-app alert.

### Deploy the Worker

1. Create a Cloudflare API token with **Account → Workers Scripts → Edit** permission for the account that owns the Worker. In Cloud Shell, export it as a secret environment variable (do not paste it into source files or commit it), then install/use Wrangler:

   ```sh
   cd worker
   npm install
   read -s -p "Cloudflare API token: " CLOUDFLARE_API_TOKEN
   export CLOUDFLARE_API_TOKEN
   printf '\n'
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
   unset CLOUDFLARE_API_TOKEN
   ```

4. Copy the `workers.dev` URL printed by Wrangler into `NOTIFICATION_WORKER_URL` in the root `index.html`, then publish that file to GitHub Pages. Confirm `index.html` is included at the archive/repository root if deploying from a bundle.

5. On each phone, install/open the ntfy app and sign in to Break Invite. Select **Set up phone alerts**, copy the displayed topic, then in ntfy tap **+ → Add topic** and paste it. The website cannot subscribe the phone app automatically. After adding it, use **Send test alert** on the website; a delivered test notification confirms the phone is subscribed and receiving alerts. Each account sees only its own topic.

## Spotify search and sharing

The Song activity can search Spotify and share a track without copying a link. Each person connects their own Spotify account; shared tracks appear in the live list with an embedded player and an **Open in Spotify** link. Playback is controlled independently on each device, not synchronized.

To enable in-app search:

1. Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Add this exact redirect URI in the app settings: `https://weirdcoderr.github.io/break-invite/`.
3. Copy the app's Client ID into `SPOTIFY_CLIENT_ID` in `index.html`. The Client ID is public; do not put a Spotify client secret in the website.
4. If the Spotify app is in Development Mode, add both Spotify accounts as allowed users in its dashboard.
5. Publish the updated site. Each person opens **Song → Connect Spotify**, approves access, searches for a track, and taps **Share**. Album, playlist, and track links can still be shared manually.

Spotify's account, app-mode, playback, and API restrictions apply. A Spotify app login is separate from the Break Invite login.

## Wordle

The Games activity contains a shared Unlimited Wordle board. Both signed-in players see the same guesses live and take turns. Guesses must be in the bundled five-letter English dictionary; the answer list stays focused on common words. Unlimited starts on Easy (six guesses), moves to Medium (five) and Hard (four) after wins, and Reset clears the shared board and returns it to Easy. The guess dictionary is based on the CC0 English word list used by the `word-list` package; see `WORD-LIST-LICENSE.txt`.

### Firestore rules

Deploy Firestore rules and indexes separately; this does not require Firebase Functions:

```sh
npx --yes firebase-tools@latest deploy --project break-invite --only firestore:rules,firestore:indexes
```

Deploy Firestore rules and indexes after changes to shared data or notification behavior. This update adds delivery-ledger permissions and switches shared-list ordering to server timestamps; deploy these rules and indexes before using the updated site or Worker.

The ntfy topics are unguessable bearer secrets, not private authenticated channels. Do not commit them, share them publicly, or reuse the old topic names from repository history. Cloudflare Worker free-tier limits and ntfy availability apply.

If a Cloudflare API token or ntfy topic was exposed, revoke/replace it before deployment. Update the two Worker secrets with newly generated, separate topics, then have both recipients subscribe to their new topic in the ntfy app.
