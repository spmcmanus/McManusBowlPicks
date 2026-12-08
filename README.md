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
