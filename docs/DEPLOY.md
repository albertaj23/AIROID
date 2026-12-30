# Putting the hub online (Railway)

This guide puts the hub on the internet with Railway, so the dashboard and the Android app can reach it from anywhere. It is written for someone who has not done this before. Each step says what to click and what value to type. Where a menu name is not confirmed, the step describes what you are trying to reach.

Each step below is marked **[tried]** or **[not tried]**. Only what has been run on the real service counts as tried. On 2026-12-30 the hub was running on Railway. **Google and Brevo have not been run yet.**

| Part | Status |
|---|---|
| Image build (`Dockerfile`) | Tried: built by CI and by Railway. |
| CI workflow (`.github/workflows/ci.yml`) | Tried: all four jobs pass on GitHub. |
| Image smoke test (`scripts/smoke-image.sh`) | Plain mode: tried by CI on the real image. Hosted mode: only against a stand-in for Docker. |
| Hosted mode (`NEXUS_HOSTED`, `NEXUS_PUBLIC_URL`, `NEXUS_SETUP_CODE`) | Tried on Railway: the owner account was made, plain HTTP is redirected, address limits hold. |
| Brevo email (`NEXUS_MAIL_TRANSPORT=brevo`) | Built, tested against a stand-in only. Not tried with Brevo. |
| Google sign-in | Built, tested against a local stand-in only. Not tried with Google. |
| Daily database copy and restoring it | Tested on the Mac. Not tried on Railway. |
| Railway steps | Steps 1 to 6, 8 and 9 tried. Health check, restart, backups, going back and restoring: not tried. |
| Google Cloud and Brevo steps | Not tried. Menus change, so the steps describe the goal and link the official docs. |

---

## Before you start

- **Cost.** Railway needs no credit card to start. A new account gets a 30-day trial with $5 of usage. After that, the Free plan gives $5 of usage each month, and the service stops when that is used up. A container service on the Free plan sleeps when idle, so the first visit after a pause is slow. Source: [Free plan](https://docs.railway.com/pricing/free-plan).
- **What runs.** One container (the hub), one volume (`/data`, the database and the encryption key). Nothing else.
- **Secrets.** Type secrets only into Railway's Variables screen. Never put them in GitHub, in a file, or in a chat.

---

## 1. Put the code on GitHub (your decision)

**[tried]** Only you can do this. The Mac copy stays as it is.

1. Create a private repository on GitHub.
2. Push the `main` branch. CI runs on every push to `main` and on every pull request.

## 2. Wait for CI to pass

**[tried]**

1. Open the repository on GitHub, then the **Actions** tab.
2. Wait for the workflow named **CI** to show a green tick. It has four jobs: Node packages, Android, Secret scan, Docker image.
3. If any job is red, do not continue. Open the job and read the first red step. Railway waits for this result in step 9.

## 3. Create a Railway account

**[tried]**

1. Go to [railway.com](https://railway.com) and sign up. Signing in with your GitHub account is the simplest, because Railway then reads your repositories.
2. Do not add a card. The trial starts without one. Source: [Quick start](https://docs.railway.com/quick-start).
3. If Railway offers to verify the account through GitHub, do it. An account that is not verified gets a trial with restricted outbound network access, which may stop Google sign-in and mail. Source: [Free plan, Full vs limited trial](https://docs.railway.com/pricing/free-plan).

## 4. Create an empty project and service

**[tried]** Start empty and connect the code last (step 9), so that the first start already has its settings. Railway recommends the same order. Source: [Deploying a monorepo](https://docs.railway.com/deployments/monorepo).

1. In Railway, create a new project and choose **Empty project**.
2. On the project canvas, add an **Empty Service** and rename it, for example `airoid`.
3. Railway collects changes and applies them when you click **Deploy**. Do that now.

This step and steps 5 to 8 do not need the code on GitHub.

## 5. Add the volume at /data

**[tried]**

1. Create a volume and connect it to this service. Railway's volume docs show creating one from the right-click menu on the project canvas.
2. Set its mount path to **`/data`**. Source: [Volumes](https://docs.railway.com/volumes).
3. The volume keeps the database and the encryption key. Without it, every restart starts empty.

## 6. Set the variables

**[tried]** Open the service's **Variables** tab. Use **New Variable** for each row, or paste them all into the **RAW Editor**.

| Variable | What it is | How to make the value |
|---|---|---|
| `NEXUS_HOSTED` | Turns on the strict online rules. | Type `1`. |
| `NEXUS_PUBLIC_URL` | The address people type, with `https://`. | Set it in step 8, once Railway gives you the address. |
| `NEXUS_SETUP_CODE` | A one-time code for creating the first owner account. | Run `openssl rand -hex 5 \| tr a-f A-F` in a terminal. You get 10 characters such as `3F9A07C2BE`. It must be exactly 10 letters and digits (spaces, hyphens and capitals are ignored), or the hub does not start. Without it the hub cannot be set up. Keep it until the first sign-in. |
| `NEXUS_SECRET_KEY` | Encrypts device keys in the database. | Run `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '='`. You get 43 characters. A value made by a "generate" button (standard base64 of 32 bytes) works too. Copy it into the Variables screen and then into a password manager. **If you lose it, the device keys cannot be read.** |
| `NEXUS_GOOGLE_CLIENT_ID` | Google sign-in, public part. | From step 10. |
| `NEXUS_GOOGLE_CLIENT_SECRET` | Google sign-in, secret part. | From step 10. |
| `NEXUS_MAIL_FROM` | The sender of the password-reset email, for example `AIROID <you@example.com>`. | The address you verify in step 11. |
| `NEXUS_MAIL_TRANSPORT` | Which mail service to use. | Type `brevo`. With none, nobody can confirm an email address or reset a password. |
| `NEXUS_BREVO_API_KEY` | Brevo's key for sending mail. | From step 11. |
| `NEXUS_ANDROID_CERT_SHA256` | Optional. Lets links to your hub open the Android app. | The SHA-256 fingerprint of the certificate the app is signed with, shown by `keytool -list -v -keystore <your keystore>` (32 pairs such as `AB:CD`). It is public, not a secret. Two or more: separate with a comma. The hub then answers `/.well-known/assetlinks.json`; a mistyped value stops it from starting. |
| `PORT` | The port inside the container. The public address (step 8) points at it. | Type `3000`. |
| `RAILWAY_RUN_UID` | Lets the hub (which runs as a normal user) write to the root-owned volume. | Type `0`. Railway's docs describe this as the workaround for non-root images. Source: [Volumes, Permissions](https://docs.railway.com/volumes). |

Do not set `NEXUS_LAN`, `NEXUS_UDP` or `NEXUS_UDP_PORT` either: the hub refuses to start with them (a relay, `NEXUS_RELAY_*`, is fine).

Keep the setup code and the secret key in a password manager. Do not commit them. Railway keeps variables in its own store.

## 7. Health check

**[not tried]** In the service settings, add an **HTTP** health check with the path **`/api/v1/health`**. Any `2xx` answer passes. Railway waits up to 300 seconds for the first pass by default. Source: [Healthchecks](https://docs.railway.com/deployments/healthchecks).

## 8. Get the public address

**[tried]**

1. In the service's **Settings**, under **Networking**, **Public Networking**, click **Generate Domain**. If it asks for a port, type `3000`, the same as `PORT`. Railway shows a name ending in `.up.railway.app`.
2. Go back to **Variables** and set `NEXUS_PUBLIC_URL` to `https://` followed by that name, with nothing after it.
3. The hub refuses to start unless `NEXUS_PUBLIC_URL` is `https://` and a public name, with no path, user name or query.

## 9. Connect the repository and deploy

**[tried]** Needs steps 1 and 2.

1. In the service's **Settings**, under its source, select **Connect Repo**, allow Railway to read this one repository, and choose the `main` branch. Leave the root directory empty. Railway finds the `Dockerfile` by itself; its build log says `Using detected Dockerfile!`. Source: [Dockerfiles](https://docs.railway.com/builds/dockerfiles).
2. Turn on **Wait for CI**. Railway then holds each deploy until every GitHub Actions run for that commit has finished. Source: [GitHub autodeploys](https://docs.railway.com/deployments/github-autodeploys).
3. Click **Deploy**. Open the deploy logs. Wait for the health check to pass. The status shows as active.

## 10. Google sign-in (needed for Google sign-in to work)

**[not tried]** Google changes these pages often. Look for the OAuth client and the consent screen settings in the Google Cloud console, under the APIs and services or Google Auth Platform area. Official guide: [Using OAuth 2.0 for web server applications](https://developers.google.com/identity/protocols/oauth2/web-server).

1. Create a Google Cloud project.
2. Set up the consent screen: an app name, a support email, and the **External** audience. While the screen is in testing, only the test users you add can sign in. You publish it later, after you have tried sign-in.
3. Create an OAuth client of the type **Web application**.
4. Add this **authorised redirect URI**, replacing the address with yours from step 8:
   `https://<your address>/api/v1/auth/google/callback`
   It must match exactly, including `https://` and no trailing slash. A mismatch gives a `redirect_uri_mismatch` error.
5. Copy the client ID and secret into `NEXUS_GOOGLE_CLIENT_ID` and `NEXUS_GOOGLE_CLIENT_SECRET`.

## 11. Brevo mail (needed for password reset emails)

**[not tried]** Brevo's pages change too. Official docs: [developers.brevo.com](https://developers.brevo.com/).

1. Create a free Brevo account. Free accounts need no card.
2. Add and verify the sender address you will use. Brevo sends a confirmation email to it.
3. Create an API key from Brevo's API keys page. Brevo shows the key once. Copy it into `NEXUS_BREVO_API_KEY` and keep it out of everything else.
4. Set `NEXUS_MAIL_FROM` to your verified address.

Two things to check with your account (from Brevo's documentation, not tried):

- A new account may have to be activated by Brevo before it can send. Until then sending fails with `account_under_validation` ([how it works](https://developers.brevo.com/docs/how-it-works)).
- With a Gmail address as the sender, people may see an address of Brevo's own domain instead of yours ([sender authentication](https://help.brevo.com/hc/en-us/articles/14925263522578)). The mail still arrives; look in the spam folder.

## 12. First sign-in

**[not tried]**

1. Open `https://<your address>` in a browser.
2. The first screen asks for the **setup code**. Enter the value of `NEXUS_SETUP_CODE`. The hub asks only once, while no account exists.
3. Create the owner account. Use a password of at least 10 characters and store it in your password manager.
4. Sign out, then sign in again with the same password. This checks the account works.

**Do these before you give anyone the address.**

1. In Railway's Variables, delete `NEXUS_SETUP_CODE` and redeploy. The code would work again if the database were ever emptied or the volume not mounted.
2. On the account page, add an email address to your owner account and press the button in the mail at once. Without it, a lost password can only be reset from a command line on the host.
3. Check that a visitor cannot pretend to be another address. Run this in a terminal, with your own address in the first line:

   ```sh
   HUB=https://your-hub.up.railway.app
   for i in $(seq 1 12); do
     curl -s -o /dev/null -w '%{http_code}\n' -H 'content-type: application/json' \
       -H "X-Real-IP: 203.0.113.$i" \
       -d "{\"username\":\"nobody$i\",\"password\":\"wrong-password-$i\",\"clientType\":\"android\"}" \
       "$HUB/api/v1/auth/login"
   done
   ```

   Right: ten `401`, then `429`. **Stop if you see twelve `401`**: the hub believes the fake header, and every address limit is worth nothing. Do not share the address. The other checks are in the [threat model](security/WAVE8_THREAT_MODEL.md#only-the-real-service-can-show).
4. Turn on two-factor sign-in at GitHub, Railway, Google and Brevo. Whoever gets into one of them can change or read your hub.

**Once your people are in**, set `NEXUS_SIGNUP` to `off` and redeploy. Invitations still work.

**Never** set `NEXUS_BOOTSTRAP_USER`, `NEXUS_BOOTSTRAP_PASSWORD` or `NEXUS_ENV=test` on the online hub.

Other people can sign up with an email address. They can create or join a network only after they confirm that address, or if they use Google. You, the owner, need neither.

## 13. Check after the first sign-in

**[not tried]**

- The address opens the dashboard, and `https://<your address>/api/v1/health` shows `"status":"ok"`.
- Restart the service from Railway's controls. Sign in again. The account must still work, which proves the volume keeps data.
- Turn on backups for the volume: the service's **Backups** section, where you can schedule daily, weekly or monthly copies. Source: [Backups](https://docs.railway.com/volumes/backups).
- Check the usage page of your workspace after a day. Railway's [cost-control guide](https://docs.railway.com/pricing/cost-control) explains how to set a spending limit. Set one before you leave the service running.

## 14. Day 30: the trial ends

**[not tried]** After 30 days, or once the trial's $5 is used, the services stop. To keep the service, switch to the **Free** plan on Railway's Plans page and redeploy. Source: [Free plan, Trial](https://docs.railway.com/pricing/free-plan). The Free plan gives $5 each month, and the service sleeps when idle.

## 15. Updating

**[not tried]** Push to `main` on GitHub. CI runs. Once CI passes, Railway builds and deploys the new version (because of **Wait for CI**). Watch the deploy logs and the health check.

## 16. Going back to an older version

**[not tried]**

1. In Railway, open the list of deployments for the service. Pick the earlier one that worked and choose **Redeploy** on it. Railway redeploys that deployment's source. Source: [Deployments reference](https://docs.railway.com/deployments/reference).
2. Redeploying an old version does not undo database changes. The hub copies the database before some upgrades that move data. If an older version fails to read a newer database, restore a copy from before the upgrade (step 17).

## 17. Backup and restore

**[not tried]**

- **Railway's volume backups** (step 13) are the main copy. Restore one from the volume's **Backups** section.
- **The hub's own copies** are on the same volume, next to `nexus.db`: one a day (`nexus.db.daily-YYYY-MM-DD`, the newest three are kept), and one before some upgrades that move data. They help when the database is damaged, not when the volume is lost. How to restore one is in [HANDBOOK.md](HANDBOOK.md#9-online).
- **Keep the key with the database.** `nexus.db` and the secret key (`NEXUS_SECRET_KEY`, or `secret.key` in the data folder) must go together. A database without its key cannot read the device keys.
- **Restore procedure:** stop the service in Railway, restore the volume backup, start the service, then sign in. The restore has not been tried on the real service. Try it once before you rely on the service, using a test account.

## 18. Common problems

| Symptom | What to do |
|---|---|
| The build fails | Read the first red line in the build log. If it mentions a missing file, check the repository is the one with the `Dockerfile` in its root. |
| CI is red | Do not deploy. Fix the failing step first. |
| The health check never passes | Open the deploy logs. Check `NEXUS_PUBLIC_URL` starts with `https://` and the health path is `/api/v1/health`. |
| `permission denied` on `/data` | Set `RAILWAY_RUN_UID` to `0` (step 6) and redeploy. |
| `403` with "Host not allowed" | The address in your browser must match `NEXUS_PUBLIC_URL` exactly. |
| The hub stops at once after starting | The deploy log names the setting that is wrong. |
| "Confirm your email address, or link Google" | Open the link in the confirmation email. If no email arrives, check step 11 and the variables. |
| Google says `redirect_uri_mismatch` | The redirect URI in Google must match step 10, character for character. |
| The setup code is refused | Type the value of `NEXUS_SETUP_CODE`; if the page says the variable is missing, add it and redeploy. After many wrong tries, wait a minute. The code works only before the first owner exists. |
| The first load after a pause is slow | Normal on the Free plan: the service wakes up on the first request. |
| Services stopped | The trial or the monthly $5 is used up. See step 14. |
