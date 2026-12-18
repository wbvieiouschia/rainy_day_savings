# Our Rainy Day - Savings Tracker (Firebase)

## Setup
1. Create a Firebase project; enable **Authentication > Email/Password** and **Firestore Database**.
2. Your web app config is already in `public/js/firebase-init.js`.
3. Install the CLI: `npm install -g firebase-tools`, then `firebase login`.
4. In this folder: `firebase use --add` (choose your project).
5. Publish rules: `firebase deploy --only firestore:rules`
6. Test locally: `firebase emulators:start --only hosting`
7. Go live: `firebase deploy`

## Layout
- `firebase.json`        Hosting + Firestore config
- `firestore.rules`      Security rules (members-only access, invites)
- `public/index.html`    App page (login screen + temporary signed-in view)
- `public/js/`           `firebase-init.js` (config) and `auth.js` (sign in/up/out/reset)

## Features so far
- Step 2: sign up / log in / log out / reset password (Firebase Auth)
- Step 3: individual + shared savings (Add popup asks which type), switcher, email invites (accept / decline)
- Step 4: monthly savings tracker (goal, deposits/withdrawals, per-member totals, history)

## Deploy after changes
`firebase deploy --only hosting` (rules only change when `firestore.rules` changes: `firebase deploy --only firestore:rules`)
