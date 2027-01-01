# Pollwave

Create a single-choice poll, share a link or QR code, and see results change as people vote. Creators sign in. Anyone with the link can vote and view the results.

## Quick start

Install Docker with Compose v2, start Docker, and run these commands from the repository root.

```sh
docker compose up -d --build
docker compose ps
docker compose logs -f app
```

Open [Pollwave](http://127.0.0.1:8080) after [the health endpoint](http://127.0.0.1:8080/api/health) returns `{"ok":true}`. The first build downloads dependencies and compiles Go. No local Go installation, environment file, API keys, or seed data are required. Ctrl+C exits the log viewer. Use `docker compose down` to stop the project. Keep the named MongoDB volume to preserve users and polls.

1. Enter a question and two to eight answers. Remove unused rows. The preview follows your edits.
2. Choose **Create poll**, then **New here? Create account**. Choose a username and password. After signing in, click **Create poll** again to publish the draft.
3. Copy the link into a private window. Pick an answer and submit it. Watch the creator window without reloading. A localhost link or QR code only works on the same machine.
4. Return through **My polls**. Only the creator can close voting. Results remain visible after closure.

## Architecture

| Component | Responsibility |
| --- | --- |
| React and Vite in `frontend/` | Builder and preview, account dialog, owner library, share controls, voting and live results |
| Go and Gin in `backend/` | HTTP routes, request limits, authentication, ownership, validation, vote rules and streaming |
| MongoDB | Durable users and polls. Username is the unique user key. A compound index supports listing the creator's latest polls. |
| Redis | Poll-specific Pub/Sub channels, expiring login sessions and atomic rate limits |
| Docker | Builds React and Go in separate stages. The unprivileged Go process serves both the static build and same-origin API. |

### What happens when someone votes

1. Opening the site establishes a random HttpOnly voter cookie. The server hashes the cookie with the poll ID to produce a poll-specific key. The voter key and username stay out of public responses.
2. Gin checks the JSON body, choice type and bounds. MongoDB matches an open poll with the requested option and no entry for this key. A single update stores the selection and increments its counter and the revision. Simultaneous duplicate writes cannot both match. Closing uses a conditional write on the same document and includes the authenticated owner in its filter.
3. After the write, Go publishes a change signal to Redis. Each connected server-sent event (SSE) handler subscribes to the corresponding channel and flushes a refresh event to its browser. SSE fits this one-way stream. Ordinary POST requests handle writes.
4. React fetches the current totals and that browser's selection. Reads are serialized and bursts coalesced so older responses cannot overwrite newer ones. The server subscribes before sending the first refresh. A 25-second heartbeat reconciles lost notifications. EventSource reconnects after transient disconnects and a five-second fallback fetch runs while disconnected. Polls stop streaming when closed.

MongoDB owns the count. The application never needs to reconcile two independently updated counters. Publishing can fail after a successful write. That failure is logged and the heartbeat repairs stale displays. A Redis outage can interrupt sign-in, session checks, voting and live delivery.

### API

All paths below start with `/api`. POST requests require `X-Pollwave: 1`. Send JSON with `Content-Type: application/json` and keep cookies between requests. Responses use JSON, or an empty 204 for successful logout, vote and close. Errors have an `error` message.

| Method and path | Purpose |
| --- | --- |
| GET /health | Check both datastores |
| GET /me | Initialize voter cookie and get the signed-in name, if any |
| POST /signup or /login | Send `{"name":"sam","password":"use-a-long-unique-password"}` |
| POST /logout | Revoke the current session |
| POST /polls | Signed-in creator sends `{"question":"When?","options":["Today","Tomorrow"]}` |
| GET /polls | List the signed-in creator's latest 100 polls |
| GET /polls/:id | Read totals, ownership flag and choice (-1 before voting) |
| GET /polls/:id/events | Subscribe to SSE with EventSource |
| POST /polls/:id/vote | Send a zero-based integer, e.g. `{"choice":0}` |
| POST /polls/:id/close | Permanently close an open poll as its creator |

Usernames are case-insensitive, 3–24 ASCII letters, digits or underscores. Passwords are 8–72 bytes and bcrypt-hashed. Sessions expire after seven days. The server checks cross-origin writes, rejects unknown JSON fields and limits decoded requests to 8 KiB. Questions allow 160 Unicode code points and options allow 80. Labels are trimmed, nonempty and unique ignoring case. IDs come from 128 bits of randomness.

## Development and verification

For frontend development, leave Compose running and run the following in a second terminal with Node 24 and Chrome installed.

```sh
cd frontend
npm ci
npm run build
npm test
npm run dev
```

Vite proxies /api to port 8080. Playwright targets the built app at http://127.0.0.1:8080 by default. Rebuild Compose after source changes before testing. Set TEST_URL to override the test origin. Tests create real random accounts and polls, so use a disposable environment. The browser test checks draft preservation, mobile voting, live results within 3.5 seconds, reload and live closure. The API test races 40 submissions from 20 cookie jars and checks permissions, validation and exact counts.

With Go 1.26 installed, run from the root.

```sh
cd backend
go test -tags=nomsgpack ./...
go vet -tags=nomsgpack ./...
```

The build tag omits Gin's unused MessagePack codec. To run Go outside Compose, provide reachable MongoDB and Redis services and set the variables below. Start `go run -tags=nomsgpack .` in backend and use the Vite dev server for the UI. Compose deliberately leaves database ports unexposed.

| Variable | Standalone default | Deployment notes |
| --- | --- | --- |
| PORT | 8080 | HTTP listen port |
| MONGO_URI | mongodb://localhost:27017 | Database name is pollwave. Use a dedicated database account for external hosting. |
| REDIS_URL | redis://localhost:6379 | Use rediss:// for TLS. The service must support Pub/Sub and Lua. |
| COOKIE_SECURE | true | Compose sets false for local HTTP. Use true with HTTPS. |

## Public deployment

### Render with MongoDB Atlas and a private Redis process

[Deploy to Render](https://render.com/deploy?repo=https://github.com/Anjali140600/pollwave)

The Render Blueprint requests a single free Docker web service in Singapore. It serves React and Go. Supply only the private MongoDB connection string in Render. Never commit it.

- `MONGO_URI` is the Atlas driver URI with a database user granted readWrite on pollwave. Allow the Render service's outbound IP ranges in Atlas. Keep the database password URL-encoded.
- The Blueprint sets `LOCAL_REDIS=true`. The startup script runs Redis 7 on loopback only, with a 48 MB memory limit and no disk persistence. Redis sessions and rate limits reset when Render sleeps or restarts. Polls, votes and accounts persist in Atlas. This deployment supports a single instance. For multiple replicas, unset LOCAL_REDIS and configure a shared TLS-enabled Redis via REDIS_URL. Compose already uses its own Redis service.

Check the free plan before confirming. The web service may take about a minute to wake after 15 minutes without traffic. Open /api/health and test in two browsers after deployment. The local Compose volumes remain separate from the cloud databases.

### Public demo from Windows with ngrok

The public demo uses an isolated Compose project with its own MongoDB volume, Redis instance and secure cookies. Its HTTPS link requires the computer to stay awake and online, Docker Desktop to stay running and the ngrok process to remain connected. First-time visitors may need to select **Visit Site**. Only the app is forwarded. Do not forward the database ports.

To resume after a reboot, start Docker Desktop and run the commands below from this folder in PowerShell. Use an authenticated ngrok installation. If the tunnel is already running, keep that process instead of starting another one.

```powershell
$env:APP_PORT = '18081'
docker compose -p pollwave-public -f compose.yaml -f compose.tunnel.yaml up -d --build
Invoke-RestMethod http://127.0.0.1:18081/api/health
ngrok http http://127.0.0.1:18081 --inspect=false
```

Wait for the health check to return true. Keep the terminal open and confirm the HTTPS address shown by ngrok before sharing. To stop a foreground tunnel press Ctrl+C. For a background tunnel, identify the correct process with `Get-Process ngrok` and stop only its process ID. To stop the public containers run `docker compose -p pollwave-public -f compose.yaml -f compose.tunnel.yaml down` with the same APP_PORT. The regular development stack stays separate.

### Always-on server

Use a Linux server with Docker Compose, a public IP and a domain you control. Point the hostname's DNS record to the server. Allow inbound TCP 80 and 443. Keep 8080, 27017 and 6379 private. Copy the repository to the server, then run the following from its root, replacing the example domain.

```sh
export DOMAIN=polls.example.org
docker compose -f compose.yaml -f compose.production.yaml config --quiet
docker compose -f compose.yaml -f compose.production.yaml up -d --build
docker compose -f compose.yaml -f compose.production.yaml logs --tail=80 app caddy
curl -f "https://$DOMAIN/api/health"
```

The production override turns on Secure cookies and runs Caddy for automatic HTTPS. Leave BIND_ADDRESS unset so the direct app port stays on loopback. Caddy forwards the same hostname for UI, API and events. Preserve the certificate and MongoDB volumes across updates, schedule backups, and keep the server patched. For updates, pull the changes and repeat the same deployment commands. Verify from a second network with two independent browsers, including voting, QR sharing and live closure. A healthy API alone does not verify streaming.

Alternatively deploy the root Dockerfile on a host that supports long-lived HTTP responses and set MONGO_URI and REDIS_URL as private service secrets. Disable proxy buffering on SSE routes and allow idle timeouts longer than 25 seconds.

## Trade-offs

- One vote per browser cookie is a convenience guard. Clearing cookies, using another device or creating fresh clients can bypass it. This is for informal polls. Anyone with the link can read the results before voting.
- Voter records grow inside the poll document, subject to MongoDB's 16 MiB limit. Each viewer uses a Redis subscription and fetches updates. This design targets small groups. Larger events would benefit from shared subscriptions per server, fan-out of cached totals and a separate indexed vote collection.
- Compose is a single-host setup with private network services and no database replication. Losing Redis sessions requires signing in again. Behind proxies the IP throttle may group visitors because forwarded IPs are deliberately untrusted. Configure trusted proxies and edge rate limits before larger public events.
- Drafts live in React memory. Reloading discards them. Password recovery, poll editing and reopening are outside this version. Internal test accounts and polls remain in the local database until removed.
