# clinic-after-hours-agent

Danish after-hours phone receptionist demo for Kiropraktorerne (kiropraktorerne.dk). A Retell voice agent answers in Danish, finds out why the caller is calling and reserves a time. It does not ask for an email: it asks when the caller wants to be rung back, and the clinic gets a "Ring og bekræft" email so staff can call and confirm. If the caller asks for an email, they get one with a calendar file. It can also take a message (cancellation, question, call-back).

```
Caller ─► phone number ─► Retell agent (da-DK) ──tool calls──► this app on Vercel
                                                                ├─► calendar (built-in demo calendar, or Cal.com)
                                                                └─► Resend (Danish emails + .ics)
Staff  ─► browser ─► https://<your-app>.vercel.app/ ─► login ─► dashboard (demo data)
```

| Endpoint | Called by | Does |
|---|---|---|
| `POST /api/check-availability` | agent | returns up to 3 free slots, already phrased in Danish |
| `POST /api/book-appointment` | agent | books the slot, emails caller + clinic |
| `POST /api/take-message` | agent | emails a message to the clinic |
| `GET /api/health` | you | shows whether the env vars are set and which calendar is active |
| every other path | staff, in a browser | the dashboard: a login page, then overview, calls (live from Retell) and schedule |

Every agent call is checked against Retell's `x-retell-signature` header using `RETELL_API_KEY`.

## Setup, in order

### 1. Resend (email)

1. In Resend → **Domains** → **Add domain**. Use a domain you own (a subdomain such as `mail.yourdomain.com` is fine). Don't use kir.dk.
2. Add the DNS records Resend shows (SPF/DKIM) at your DNS provider, then click **Verify**.
3. **API Keys** → create a key with sending access → this is `RESEND_API_KEY`.
4. `EMAIL_FROM` must use the verified domain, e.g. `Kiropraktorerne (demo) <booking@mail.yourdomain.com>`.

For a first test before the domain is verified, Resend's `onboarding@resend.dev` sender works, but only to the email address on your Resend account.

### 2. Vercel (the app)

1. Push this folder to a new GitHub repo on your personal account.
2. vercel.com → **Add New → Project** → import the repo. Framework preset: **Other**. No build command is needed.
3. Add the environment variables (see `.env.example`):
   - `RETELL_API_KEY`: from your **personal** Retell workspace (the key with the webhook badge).
   - `RESEND_API_KEY`, `EMAIL_FROM`.
   - `CLINIC_NOTIFY_EMAIL`: your own inbox for the demo.
   - `DEMO_MODE=true`.
4. Deploy, then open `https://<your-app>.vercel.app/api/health`. It should show `"ok": true, "calendar": "mock"`.

### 3. Cal.com (optional: a real calendar)

Without Cal.com the app uses a built-in demo calendar: slots inside opening hours, some marked busy, and nothing is stored. That's fine for a demo. Cal.com adds a real calendar the client can see filling up.

1. Sign up, then go to **Settings → General** and set the time zone to `Europe/Copenhagen`.
2. **Availability**: Monday–Thursday 07:00–18:00, Friday 07:00–16:00.
3. **Event types**: create four, with the durations in `src/clinic.ts`:
   - Forundersøgelse hos kiropraktor (30 min)
   - Opfølgende behandling hos kiropraktor (15 min)
   - Første konsultation hos fysioterapeut (45 min)
   - Opfølgende behandling hos fysioterapeut (30 min)
4. Each event type's id is the number in its URL (`/event-types/123`).
5. **Settings → Developer → API keys**: create a key that never expires.
6. In Vercel, set:
   - `CALCOM_API_KEY`
   - `CALCOM_EVENT_TYPE_IDS={"kiropraktor_forundersoegelse":123,"kiropraktor_opfoelgning":124,"fysioterapi_foerste":125,"fysioterapi_opfoelgning":126}`

   Redeploy. `/api/health` should now show `"calendar": "calcom"`.

Cal.com also sends its own confirmation email. If the caller gets two, turn off Cal.com's emails for those event types.

### 4. Retell (the agent)

Create `.env.local` from `.env.example` with `RETELL_API_KEY` (personal workspace) and `PUBLIC_BASE_URL` (the Vercel URL). Then:

```bash
npm install
npm run agent:voices          # pick a Danish voice → RETELL_VOICE_ID
npm run agent:sync            # dry run: shows the workspace's existing agents and what would be created
npm run agent:sync -- --apply # creates the LLM + agent, publishes it, prints the ids
```

Put the printed `RETELL_LLM_ID` and `RETELL_AGENT_ID` in `.env.local`. Later runs then update the same agent instead of creating a new one. The prompt lives in `agent/prompt.da.md`.

Test with a **web call** in the Retell dashboard first. When the phone number is ready, import it into Retell (for Twilio: Elastic SIP trunk pointed at Retell) and set this agent for inbound calls.

### 5. Staff dashboard

Opening the app's URL in a browser shows a login page. After signing in, staff see an overview, the call log (with each call's recording, transcript and summary) and a practitioner schedule. The dashboard is in Danish by default, with an EN | DA switch in the header; transcripts stay in the language spoken. The colors follow the MCODX palette.

- **Calls are live from Retell** when `RETELL_AGENT_ID` is set: the list, the outcome (booked, message, answered, hung up, worked out from the agent's tool calls), the transcript and the recording. Web calls from the Retell dashboard are marked as tests. Without `RETELL_AGENT_ID` it shows made-up demo calls and says so.
- **The schedule is demo data.** Changes to it are saved in that browser only, and nothing on it changes what the voice agent books.
- **Recordings** play through `/calls/<id>/audio`, which checks the login, asks Retell for the recording and redirects to it. The page's security policy allows audio only from Retell's recording host.

Setup:

1. In Vercel, add `DASHBOARD_ADMIN_EMAIL`, `DASHBOARD_ADMIN_PASSWORD`, `DASHBOARD_SESSION_SECRET` (at least 32 characters: `openssl rand -hex 32`) and `RETELL_AGENT_ID`. Add them to Production and Preview, then redeploy.
2. There is one admin login and no sign-up. To change the password, edit the variable and redeploy; that signs everyone out.
3. For Danish summaries and expiring recording links, run `npm run agent:sync` (dry run), then `npm run agent:sync -- --apply`. This republishes the agent from this repo (prompt, tools, voice and all), so anything changed only in Retell's dashboard is overwritten. It adds the `resume_da` post-call field and `opt_in_signed_url`. Both apply to calls made after the update; older calls show Retell's English summary with a note.

How it fits in: [vercel.json](vercel.json) rewrites every path outside `/api/` to one function, [api/dashboard.ts](api/dashboard.ts). That function is an Express app ([src/dashboard/](src/dashboard/)) that renders the Pug templates in [views/](views/). Vercel serves real functions and files before it applies the rewrite, so the agent's `/api/*` endpoints are untouched. Only [public/](public/) (the stylesheet, favicon and robots.txt) is served without a login, and the repo's own files are not served at all.

## Development

```bash
npm test          # vitest: date parsing, calendar, emails, signature check, booking flow
npm run typecheck
```

To test locally without Vercel, put your keys in `.env.local` and run two terminals:

```bash
npm run dev                                   # local API and dashboard on http://localhost:3000
npm run try:booking                           # checks slots, reserves the first one, emails the clinic
npm run try:booking -- you@example.com        # same, plus the optional patient email
```

`try:booking` signs its requests with `RETELL_API_KEY` when that is set. Otherwise, set `RETELL_SKIP_SIGNATURE_CHECK=true` (it is ignored on the production deployment). Run `BASE_URL=https://<your-app>.vercel.app npm run try:booking -- you@example.com` to test the deployed app the same way.

## Limits and notes

- **The demo calendar stores nothing.** The clinic email is the only record of a booking, and a slot can be offered again on a later call.
- **The clinic's real booking system is not connected.** It books in its own system, which has no public API that we know of. Bookings land in Cal.com or the demo calendar instead.
- **Clinic facts were copied from kiropraktorerne.dk on 2026-12-08** into `src/clinic.ts` and `agent/prompt.da.md`. Service durations and holiday closures are assumptions.
- **Before real patients use it:** this is health data under GDPR. It needs data processing agreements with Retell, Twilio, Resend and Vercel, a recording notice, and the clinic's own sending domain.
