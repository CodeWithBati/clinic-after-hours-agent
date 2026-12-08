# clinic-after-hours-agent

Danish after-hours phone receptionist demo for Kiropraktorerne (kiropraktorerne.dk). A Retell voice agent answers in Danish, finds out why the caller is calling and reserves a time. It does not ask for an email: it asks when the caller wants to be rung back, and the clinic gets a "Ring og bekræft" email so staff can call and confirm. If the caller asks for an email, they get one with a calendar file. It can also take a message (cancellation, question, call-back).

```
Caller ─► phone number ─► Retell agent (da-DK) ──tool calls──► this app on Vercel
                                                                ├─► calendar (built-in demo calendar, or Cal.com)
                                                                └─► Resend (Danish emails + .ics)
```

| Endpoint | Called by | Does |
|---|---|---|
| `POST /api/check-availability` | agent | returns up to 3 free slots, already phrased in Danish |
| `POST /api/book-appointment` | agent | books the slot, emails caller + clinic |
| `POST /api/take-message` | agent | emails a message to the clinic |
| `GET /api/health` | you | shows whether the env vars are set and which calendar is active |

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

## Development

```bash
npm test          # vitest: date parsing, calendar, emails, signature check, booking flow
npm run typecheck
```

To test locally without Vercel, put your keys in `.env.local` and run two terminals:

```bash
npm run dev                                   # local API on http://localhost:3000
npm run try:booking                           # checks slots, reserves the first one, emails the clinic
npm run try:booking -- you@example.com        # same, plus the optional patient email
```

`try:booking` signs its requests with `RETELL_API_KEY` when that is set. Otherwise, set `RETELL_SKIP_SIGNATURE_CHECK=true` (it is ignored on the production deployment). Run `BASE_URL=https://<your-app>.vercel.app npm run try:booking -- you@example.com` to test the deployed app the same way.

## Limits and notes

- **The demo calendar stores nothing.** The clinic email is the only record of a booking, and a slot can be offered again on a later call.
- **The clinic's real booking system is not connected.** It books in its own system, which has no public API that we know of. Bookings land in Cal.com or the demo calendar instead.
- **Clinic facts were copied from kiropraktorerne.dk on 2026-12-08** into `src/clinic.ts` and `agent/prompt.da.md`. Service durations and holiday closures are assumptions.
- **Before real patients use it:** this is health data under GDPR. It needs data processing agreements with Retell, Twilio, Resend and Vercel, a recording notice, and the clinic's own sending domain.
