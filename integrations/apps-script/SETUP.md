# Deploying Bandwidth (Firebase Hosting, Auth, Firestore, Storage, Functions + Calendar & Gmail)

This connects your Bandwidth PWA to your real Google accounts (1–5 workspace members), enables cross-device sync & push reminders, and installs natively on **Android, Windows, and Web** (effectively **$0/month** on Firebase Blaze's free tier).

---

## Step 1: Create Your Firebase Project (~3 minutes)
1. Open [Firebase Console](https://console.firebase.google.com/) → **Create a project** (e.g., `bandwidth-tasks`).
2. Upgrade the project to the **Blaze (pay-as-you-go)** plan in the bottom-left sidebar (required for Cloud Functions; set a \$5 billing alert — for 1–5 users you stay well inside the free monthly quotas).
3. Enable these 4 services in the left sidebar:
   - **Authentication → Sign-in method → Google** (Enable)
   - **Firestore Database → Create database** (Production mode, pick your nearest region)
   - **Storage → Get started** (Production mode)
   - **Project Settings → Your apps → Web (`</>`)**: Register a Web app and copy the `firebaseConfig` object.
4. Under **Project Settings → Cloud Messaging → Web Push certificates**, click **Generate key pair** and copy the **Key pair (VAPID)** string.

## Step 2: Paste Config & Deploy via CLI (~2 minutes)
Copy `.env.example` to `.env.local` and fill in your Firebase values (or paste the `firebaseConfig` + VAPID key into chat and let Antigravity wire `.env.local` and `public/firebase-messaging-sw.js` and run the deploy for you!):

```powershell
npm.cmd install -g firebase-tools
firebase.cmd login
firebase.cmd use --add
firebase.cmd functions:secrets:set BRIDGE_SECRET
npm.cmd run build
firebase.cmd deploy
```

Once deployed, Firebase prints your live HTTPS URL (e.g. `https://<project-id>.web.app`):
- **Android**: Open the URL in Chrome → menu (`⋮`) → **Install app** (also enables Android Share Target!).
- **Windows**: Open the URL in Edge/Chrome → click the **Install** icon in the address bar.
- **Add up to 5 members**: Have each person sign in with Google, then enter your workspace invite code in **Settings → Workspace Members**.

## Step 3: Set Up Google Calendar 2-Way Sync & Gmail Add-on (Each Account)
Repeat once per Google account that wants Calendar/Gmail sync:
1. Open [script.google.com](https://script.google.com/) → **New Project** (`Bandwidth Bridge`).
2. In **Project Settings**, check **Show "appsscript.json" manifest file in editor**.
3. Paste `integrations/apps-script/appsscript.json` and `integrations/apps-script/Code.gs`.
4. In **Project Settings → Script Properties**, add:
   - `BRIDGE_URL`: your deployed `bridgeApi` Cloud Function URL from Step 2
   - `BRIDGE_SECRET`: the same secret you set in Step 2
5. Run `installTriggers` once from the editor toolbar and grant Gmail + Calendar permissions.
6. Click **Deploy → Test deployments → Install** to activate the **Gmail Add-on sidebar** in both Gmail Web and the Android Gmail app!
