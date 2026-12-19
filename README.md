# SmartApply

Apply to jobs faster: build one profile, search live jobs, get an AI-tailored cover letter in one click,
auto-fill application forms with the Chrome extension, and track every application.

**Live demo:** https://smartapply-6spr.onrender.com (free tier - the first load may take about a minute to wake up)

**Stack:** Flask, PostgreSQL (Neon) / SQLite locally, Gemini API, Adzuna API, Chrome extension (Manifest V3), deployed on Render.

## Highlights
- Email/OTP and Google sign-in, with passwords hashed and Aadhaar/PAN values encrypted at rest.
- Live job search (Adzuna) with one-click **AI Apply** (Gemini cover letter and profile match) and one-click tracking.
- Chrome extension that fills job-application forms from your profile (React-compatible, never overwrites typed text, never submits).
- Resume manager with an ATS score; uploads are private to their owner and stored in PostgreSQL.
- Automated tests (pytest + Node) and a Render Blueprint for one-click deployment.

## The fast apply flow
1. **Smart Job Search** (`/jobs`) - each result has three buttons:
   - *View & Apply* - opens the job on the source site.
   - *AI Apply* - sends the job straight into AI Auto Apply, which matches it to your profile and writes a cover letter.
   - *Mark applied* - logs it in the tracker in one click, without leaving the results.
2. **AI Auto Apply** (`/auto-apply`) - copy the letter, *Open job & apply*, or *Track this application*.
3. **Chrome extension** - on the job's form, click the extension and *Auto Fill* to fill your details.
4. **Application Tracker** (`/applications`) - everything in one place (duplicates are ignored).

## Run locally
```bash
python -m venv .venv && .venv\Scripts\activate        # Windows  (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
copy .env.example .env                                  # then fill in the keys you have
python app.py                                           # http://localhost:5000
pytest                                                  # Python tests
node tests/test_extension_content.cjs                   # extension tests
```
Locally the app uses SQLite automatically. Set `DATABASE_URL` to use PostgreSQL.

## Deploy on Render (with Neon PostgreSQL)
1. Push this folder to GitHub (`.env`, `*.db`, `static/uploads/` and `.venv` are git-ignored).
2. In Neon, copy the connection string. It must end with `?sslmode=require`.
3. Render -> **New -> Blueprint** -> pick the repo. `render.yaml` creates the web service
   (build runs `flask db upgrade`, health check is `/healthz`).
4. In the Render dashboard fill the variables marked `sync: false`:
   `DATABASE_URL`, `GEMINI_API_KEY`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, SMTP_* (for OTP email),
   and optionally `GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI`.
   `FLASK_SECRET_KEY` and `ENCRYPTION_SECRET` are generated for you - **never change `ENCRYPTION_SECRET`
   later**, or saved Aadhaar/PAN values can't be decrypted.
5. For Google login, add `https://<your-service>.onrender.com/auth/google/callback` as an authorised redirect URI.

### Things to know on the free plan
- Uploaded files (resume, photo, documents) are stored **inside the Neon database**, so they survive Render
  redeploys and restarts. Neon's free plan has 0.5 GB of storage; each file is limited to 5 MB.
- Back up your data now and then: `pg_dump "<DATABASE_URL>" > backup.sql` (needs PostgreSQL tools installed).
- The service sleeps after ~15 min idle; the first request afterwards takes about 30-60 s.
- Uploaded files are only served to their owner (logged in); anyone else gets a 404.

## Chrome extension
1. Log in and open `<your site>/extension`, click **Download extension**, and extract the zip
   (or, for development, use the `chrome/` folder directly).
2. `chrome://extensions` (or `edge://extensions`) -> enable Developer mode -> **Load unpacked** -> choose the folder that contains `manifest.json`.
3. Copy the token from the `/extension` page and paste it in the extension popup with your site URL.
4. Open a job form and click **Auto Fill This Page**. It fills only blank fields, shows which ones it filled, and never submits.
5. The extension only talks to the URL in `DEFAULT_API_BASE_URL` (in `chrome/background.js` and `chrome/popup.js`)
   plus localhost. **If your Render URL changes, update it in those two files, in `popup.html` and in `host_permissions` of `manifest.json`.**

## Security notes
- Never commit `.env`. If it was ever shared or zipped, rotate its keys (Gemini, Adzuna, SMTP app password, Google secret).
- API keys are no longer written to logs on failures.
