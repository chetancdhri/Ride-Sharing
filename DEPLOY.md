# Hosting Safar

This guide puts Safar on the internet: one server, your own domain, HTTPS, and login codes sent by SMS.
Plan on about 30 minutes once the accounts below are ready.

```
            internet (only ports 80 and 443)
                        │
                  ┌─────▼─────┐   HTTPS with free Let's Encrypt certificates, renewed automatically
                  │   Caddy   │
                  └─────┬─────┘
                  ┌─────▼─────┐   traveller app /, partner app /driver/, admin /admin/
                  │ web nginx │   routes /api/... to the services, rate-limits logins
                  └─────┬─────┘
     ┌──────────────┬───┴──────────┬─────────────────┐
 trip-service  location-service  pricing-service  matching-service     (private Docker network)
     └──────────────┴──────┬───────┴─────────────────┘
                     Redis (data, saved to disk)  ·  Kafka (events)
```

## 1. What you need

| | |
|---|---|
| **A server** | Ubuntu 22.04 or 24.04 with **2 vCPU, 4 GB RAM** (8 GB is comfortable) and 40 GB of disk. For riders in India, pick an Indian region: AWS Lightsail or EC2 Mumbai/Hyderabad, DigitalOcean Bangalore, Azure Pune, Google Cloud Mumbai/Delhi. |
| **A domain** | For example `safar.example.in`, from any registrar. |
| **An SMS provider** | Login codes must reach phones. Supported: **MSG91**, **Fast2SMS**, **Twilio**, or any gateway through a webhook (section 4). |
| **A Google Maps key** (recommended) | Gives precise routes, every Google place in search, and Google map tiles. Without it, Safar uses the free public OpenStreetMap servers, which are for light use only. |

## 2. Point your domain at the server

At your domain registrar, add an **A record**: name `@` (or a subdomain such as `ride`), value = your server's public IP address.
Wait until `ping your-domain` shows that IP. This usually takes minutes, sometimes an hour.

In your cloud provider's firewall or security group, allow inbound **22** (SSH), **80** and **443** (TCP, plus 443 UDP for HTTP/3).
Keep every other port closed. Safar doesn't need any other port open.

## 3. Install and start

On the server:

```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/<you>/ride-sharing.git safar && cd safar
./deploy/deploy.sh
```

On the first run, `deploy.sh`:
1. Offers to install Docker if it is missing (log out and in once afterwards, then run it again).
2. Offers to add swap if the server has less than 4 GB of memory.
3. Asks for the domain, an email for certificates, the SMS provider with its keys, and the Google keys. It writes them to
   **`.env.production`**, which only you can read. That file is never committed; back it up somewhere safe.
4. Generates the sign-in secret (`JWT_SECRET`) and the admin password (`ADMIN_PASSWORD`, which is in `.env.production`).
5. Builds everything and waits until all services are healthy. The first build takes 5–10 minutes.

Then open:

- `https://your-domain/`: travellers book rides. Phones can "Add to Home screen" to install it like an app.
- `https://your-domain/driver/`: partners sign up, go on duty and take rides. This can be installed too.
- `https://your-domain/admin/`: operations console (live map, rides, demand, service health). Use the admin password.

The services refuse to start in production on demo-only settings. That covers login codes shown on screen, no SMS provider, a weak
admin password, or a known sign-in secret. If that happens, the error lists exactly what to fix in `.env.production`.

## 4. SMS for login codes

Set `SMS_PROVIDER` and that provider's keys in `.env.production`, then run `./deploy/deploy.sh update`.

| Provider | Settings | Notes |
|---|---|---|
| `msg91` | `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` | Indian SMS needs a **DLT-registered** sender and template (TRAI rules). Create an OTP template in MSG91 whose text contains `##otp##`, e.g. `##otp## is your Safar login code. Do not share it.` |
| `fast2sms` | `FAST2SMS_API_KEY` | Uses Fast2SMS's OTP route; the quickest to start with. Check their current DLT terms for your volume. |
| `twilio` | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | `TWILIO_FROM` is a Twilio number or a Messaging Service SID (`MG…`). Sending to India also needs Twilio's India DLT setup. |
| `webhook` | `SMS_WEBHOOK_URL`, optional `SMS_WEBHOOK_TOKEN` | For any other gateway: Safar POSTs `{"phone":"+91…","code":"123456","message":"…"}` with `Authorization: Bearer <token>`. |

Abuse protection is built in:
- Each number can get **6 codes an hour**.
- A code expires after 5 minutes and allows 5 wrong tries.
- Each visitor's IP is limited to 30 login requests a minute.
- A failed SMS doesn't count against the number's limit.

## 5. Google Maps keys

In Google Cloud Console (APIs & Services), enable billing on the project, then create two keys:

- **Server key**: `GOOGLE_MAPS_API_KEY`
  - Enable **Routes API**, **Places API (New)** and **Geocoding API**.
  - Restrict it to those APIs and to your server's IP address.
  - It never reaches the browser.
- **Browser key**: `GOOGLE_MAPS_BROWSER_KEY`
  - Enable **Map Tiles API**.
  - Restrict it to the HTTP referrer `https://your-domain/*`.

Also set a budget alert and per-API quotas. Each search uses Places autocomplete plus Text Search.
If Google refuses a key, that part falls back to OpenStreetMap by itself. The Admin console's breaker tiles show when this happens.

## 5a. Legal pages and privacy

Indian law requires the Terms, a Privacy Policy and a named **Grievance Officer** (IT Rules 2021, DPDP Act 2023).
Safar ships them at `https://your-domain/legal/terms.html` and `/legal/privacy.html`. The apps link to them, and
nobody can sign up without ticking "I agree". Fill in who runs the service in `.env.production` (`deploy.sh` asks):

| Setting | What it is |
| --- | --- |
| `LEGAL_OPERATOR` | Legal name of the company or person running the service (required) |
| `LEGAL_ADDRESS` | Registered address (required) |
| `GRIEVANCE_EMAIL` | Grievance Officer's email (required); `GRIEVANCE_OFFICER`, `GRIEVANCE_PHONE` optional |
| `SUPPORT_EMAIL` | Where riders and partners write for help |
| `LEGAL_JURISDICTION` | City for disputes, e.g. `Pune, Maharashtra` |
| `TRIP_RETENTION_DAYS` | Ride records are deleted this many days after they end (default 90) |

trip-service refuses to start in production without the three required ones. The pages are a solid starting point
written for this app; have a lawyer review them for your business before launch (the text is in
`frontend/public/legal/`). When you change them in substance, bump `POLICY_VERSION` in `LegalProperties.java`.

What the app does for privacy and security:
- **Consent:** sign-up needs the terms box ticked; the version and time are stored (`consent:{id}` in Redis).
- **Your data:** travellers and partners can download everything held about them (Privacy, Download my data) and
  delete their account (Privacy, Delete my account). Deletion signs them out on every device. Their rides are kept for the other
  party's records, but without their name or number. A traveller's pickup and drop are cut to the area (about 1 km).
- **No phone numbers to strangers:** account ids contain the mobile number, so riders see their partner (and the cars on
  the map) by a pseudonym, and partners see riders by one. A rider follows their partner's position only during the ride.
- **Retention:** rides expire automatically after `TRIP_RETENTION_DAYS`; login codes after 5 minutes (hashed).
- **Sign-out is real:** signing out revokes the token on every service, not only in the browser.
- **Audit log:** admin sign-ins (and failed attempts, with IP), support cancellations, suspensions and
  account deletions are recorded. Open it at Admin, Audit log.
- **Headers:** HTTPS with HSTS (Caddy); a strict Content-Security-Policy (only Safar's own scripts run), no framing,
  no sniffing, a restricted Permissions-Policy (nginx). `robots.txt` keeps the partner and admin apps out of search engines.
- **Breach duty:** under the DPDP Act you must tell the Data Protection Board and the people affected about a personal data
  breach. Keep `./deploy/deploy.sh logs` and the audit log for that.

## 6. Running it

```bash
./deploy/deploy.sh status          # every service and its health
./deploy/deploy.sh logs            # all logs (Ctrl-C to stop); or: logs trip-service, logs caddy
./deploy/deploy.sh update          # git pull, backup, rebuild, restart (run this after every code change)
./deploy/deploy.sh backup          # snapshot of all data into backups/ (the newest 14 are kept)
./deploy/deploy.sh restore backups/safar-redis-20260101-023000.tgz
./deploy/deploy.sh stop            # stop everything; data stays on disk
```

**Daily backups:** run `crontab -e` and add
`30 2 * * * cd /home/ubuntu/safar && ./deploy/deploy.sh backup >/dev/null 2>&1`.
Copy `backups/` and `.env.production` off the server regularly, for example to S3 or Google Drive.

**What survives restarts:** accounts, partners, trips, ratings and earnings. They live in Redis, which saves every write to
disk (the `redis-data` volume). HTTPS certificates are kept in the `caddy-data` volume.

**Changing settings:** edit `.env.production`, then run `./deploy/deploy.sh update`.
Changing `JWT_SECRET` signs everybody out.

## 7. Before you announce it

Safar is ready to host, and these parts are complete:
- Booking, matching, offers, rides, ratings and earnings.
- Live maps, SMS login and the admin console.
- HTTPS, backups and health checks.
- Terms, Privacy Policy, consent, data download, account deletion, retention, revocable sign-in and an audit log (section 5a).

For a public commercial launch in India, also plan for:

- **Payments:** riders choose Cash or UPI and pay the driver directly. There is no online payment gateway (Razorpay, Cashfree, …)
  or commission settlement yet.
- **Partner verification:** partners sign up with a verified mobile number only. Driving licence, RC, insurance and police
  verification aren't collected or checked yet. Most states require these for commercial ride-hailing, along with an aggregator licence.
- **Partner profile on the server:** a partner's vehicle details are kept on their phone. A partner who switches phones signs
  up again with the same number, and their trips and earnings are still there.
- **Legal review:** the Terms and Privacy Policy pages (section 5a) are generic. Have them reviewed for your company,
  and register for GST and any aggregator licence your state requires.
- **Routing at scale:** with real traffic, use the Google key, or run your own OSRM and Photon servers and set `ROUTING_URL` and `GEOCODER_URL`.
  The public OpenStreetMap servers are not meant for production load.
- **More than one server:** this setup runs on one machine. The four services are stateless and can run several copies
  behind the web server, with Redis and Kafka moved to managed services (e.g. AWS ElastiCache and MSK).

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| Browser says the certificate is invalid, or the site doesn't load | DNS doesn't point at the server yet, or ports 80/443 are blocked. Check `./deploy/deploy.sh logs caddy`. |
| A service keeps restarting | `./deploy/deploy.sh logs trip-service`. A "Not safe to run in production" message lists the missing settings. |
| "We couldn't send the SMS right now" | The SMS provider refused: wrong key, template not approved, or no balance. The reason is in `./deploy/deploy.sh logs trip-service`. |
| Search or routes are imprecise | No Google key, or Google refuses it. Check the `googlePlaces` / `googleRouting` / `googleGeocoding` breakers in Admin. |
| GPS button does nothing on a phone | The site must be opened over **https://** and the browser must be allowed to use location. |
| The server is slow or out of memory | `docker stats`. Use 8 GB of RAM, or let `deploy.sh` add swap. |
