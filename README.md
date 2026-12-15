# McManus Bowl Picks

Single-page app (`index.html`) backed by Firebase (Firestore + Auth). No build step.

## How access works
- Family: enter a shared passcode (set by the admin in the Admin tab). This signs them in anonymously.
- Admin: "Admin sign in" on the passcode screen, using the Firebase email/password user for the admin email.
  Only that account can write games, results, records, roster, round settings and the passcode.
- The passcode check is a light gate, not strong security. Rules in `firestore.rules` enforce who can write what.

## One-time Firebase setup
1. Authentication > Sign-in method: enable **Anonymous** and **Email/Password**.
2. Authentication > Users > Add user: the admin email and a strong password.
3. Firestore Database > Rules: paste the contents of `firestore.rules` and Publish.
4. Authentication > Settings > Authorized domains: add the domain the site is hosted on.
5. Open the site, sign in as admin, set the family passcode, then click **Load starting data** (schedule, roster, records).

## Hosting
- GitHub Pages: repo Settings > Pages > Deploy from branch `main`, folder `/ (root)`.
- Or Firebase Hosting (`firebase.json` is included).

## Updating
Edit `index.html` and push to `main`; the host redeploys. Results, matchups, records and opening rounds are done in the app's Admin tab, no deploy needed.

## Automatic results
`.github/workflows/update-results.yml` runs every 15 minutes. `scripts/update-results.mjs` reads final scores from ESPN
(and College Football Data when `CFBD_API_KEY` is set) and writes winners to Firestore when sources agree.
It never overwrites a winner you entered by hand, and opens a GitHub issue when it needs attention.

One-time setup (repo Settings > Secrets and variables > Actions > New repository secret):
- `FIREBASE_SERVICE_ACCOUNT`: the full JSON from Firebase > Project settings > Service accounts > Generate new private key.
- `CFBD_API_KEY` (optional, recommended): free key from collegefootballdata.com.
Then Actions > "Update results" > Run workflow to test.
