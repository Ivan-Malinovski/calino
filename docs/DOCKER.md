# Self-Hosting with Docker

Calino is a static React app. The Docker image bundles it with Caddy for a production-ready setup.

## Quick Start

```bash
docker compose up -d
```

Calino is now running at http://localhost:8080.

To start with calendars already configured, use the [single-user Compose export](SELF_HOSTED_CONFIG.md#single-user-docker-quick-start) in `/setup`.

For a dashboard, open `/agenda?display=true`. The [Glance example](SELF_HOSTED_CONFIG.md#add-calino-to-glance)
uses a [subpath](#serve-calino-under-a-url-subpath) to keep both applications on the same origin.
Keep the frame protection in place. Display mode works with encrypted credentials.

**CAUTION**

Anyone with access to a plaintext configuration file can use its credentials.
The [advanced JSON export](SELF_HOSTED_CONFIG.md#plaintext-credentials-for-unattended-displays)
requires a read-only directory mount and an explicit runtime setting.
Do not use a plaintext file in a Docker build or in the Compose export.

## ⚠️ Build-Time vs Runtime Variables

The site URL, service-worker flag, and other build settings in the table below are baked into the JavaScript. To change a build setting, pass it as a build argument and rebuild the image:

```bash
# ❌ This does NOT change the site URL:
environment:
  - VITE_SITE_URL=https://other-domain.com  # No effect!

# ✅ This does:
docker compose build --build-arg VITE_SITE_URL=https://other-domain.com
docker compose up -d
```

Or use a `.env` file in the project root:

```bash
# .env (in same directory as docker-compose.yml)
VITE_SITE_URL=https://calendar.example.com
CALINO_ENABLE_SW=true
```

Then rebuild.

```bash
docker compose build
docker compose up -d
```

## Serve Calino under a URL subpath

Set the deployment path and public URL when building the image.

```bash
docker compose build --build-arg CALINO_BASE_PATH=/cal/ --build-arg VITE_SITE_URL=https://calendar.example.com/cal
docker compose up -d
```

Configure the reverse proxy to strip `/cal` from every request it forwards
to the container, including `/cal/calino.config.json`. For example, if Caddy
runs on the same host as Docker, add these routes to your site's Caddyfile.

```caddyfile
redir /cal /cal/ 308
handle_path /cal/* {
    reverse_proxy 127.0.0.1:8080
}
```

If you use the single-user Compose export, set `CALINO_IMAGE` to your subpath
build when starting it. The default image serves from `/`.

For a static deployment, serve the built `dist/` files under `/cal/` and
route client-side URLs to `/cal/index.html`. Use separate hostnames if you
need isolated Calino instances. Browser storage is shared across paths on
the same origin.

## Environment Variables

| Variable | Description | Default | Requires Rebuild |
|----------|-------------|---------|:---:|
| `VITE_SITE_URL` | Public URL for SEO / Open Graph meta tags. No trailing slash; include the subpath if any. | `https://calino.io` | ✅ |
| `CALINO_BASE_PATH` | Serve the app under a subpath, e.g. `/cal/`. Assets, routes, manifest and in-app links follow it. Must start and end with `/`. | `/` | ✅ |
| `CALINO_GITHUB_REPO` | GitHub repo slug (shown in footer). | `ivan-malinovski/Calino` | ✅ |
| `CALINO_CONTACT_EMAIL` | Contact email (shown in footer). | `calendar@malinov.ski` | ✅ |
| `CALINO_ENABLE_SW` | Enable service worker for offline support. The worker is scoped to the Calino deployment path. | `false` | ✅ |
| `CALINO_SELF_HOSTED` | Marks the build as self-hosted and permits direct connections to plain-HTTP DAV servers. | `true` | ✅ |

Caddy reads these access settings at runtime. Pass these
to the container with Compose's `environment:` section. Run `docker compose up -d`
after changing them so Compose can recreate the container. No image rebuild is needed.

| Variable | Runtime use | Default |
|---|---|---|
| `CALINO_CONFIG_AUTH_USER`, `CALINO_CONFIG_AUTH_HASH` | Username and password hash for a shared config download. Both are required to enable built-in authentication. | Unset |
| `CALINO_CONFIG_AUTH_ALGORITHM` | Hash algorithm for the shared config. The single-user Compose export uses `argon2id`. | `bcrypt` |
| `CALINO_CONFIG_QUICK_START` | Enables password-only sign-in for the single-user Compose export. The wizard sets it automatically. | `false` |
| `CALINO_CONFIG_PER_USER` | Uses separate config files and authentication entries for each user. | `false` |
| `CALINO_CONFIG_ALLOW_PUBLIC` | Explicitly allows the shared config to be downloaded without built-in authentication. | `false` |
| `CALINO_ALLOW_PLAINTEXT_CREDENTIALS` | Allows [plaintext runtime credentials](SELF_HOSTED_CONFIG.md#plaintext-credentials-for-unattended-displays) only with `"credentialMode": "plaintext"` in the file. Anyone with download access can read the credentials. | `false` |

`CALINO_CONFIG_DIR` is a host-side Compose variable for deployments using a
directory mount. The single-user export uses inline Compose config instead.
See the [self-hosted config guide](SELF_HOSTED_CONFIG.md) for access modes and examples.

## Architecture

```
┌──────────────────────────────────────────┐
│  caddy:2-alpine (~15 MB compressed)      │
│  ├── /srv                                │  ← built React SPA (static files)
│  └── /etc/caddy/Caddyfile                │  ← SPA fallback, gzip, security headers
│                                          │
│  Runs as root (no privilege escalation)  │
│  Listen on port 8080                     │
│  Read-only filesystem                    │
└──────────────────────────────────────────┘
```

Calino stores local user data in the browser's localStorage and IndexedDB.
There is no data volume for the app. Self-hosted provisioning can optionally
mount a config directory or use inline Compose config.

### Why Caddy over nginx?

| | nginx | Caddy |
|-|-------|-------|
| Config files | 3 (`nginx-main.conf`, `nginx.conf`, `nginx-security-headers.conf`) | 1 (`Caddyfile`) |
| Security headers | Manual, shared via include (nginx inheritance gotcha) | Built-in `header` directive |
| SPA fallback | `try_files` | `try_files` |
| Gzip | Manual `gzip_types` list | `encode gzip` — auto-detects |
| Server version hiding | `server_tokens off` (still sends `Server: nginx`) | `-Server` header (fully stripped) |
| HTTPS | Manual cert config | Automatic (Let's Encrypt) if needed |
| Image size | ~23 MB | ~15 MB |

## Multi-Arch Builds

The image supports **amd64** (x86) and **arm64** (Apple Silicon, Raspberry Pi 4+, Oracle Cloud ARM).

### Pull from GHCR (no build needed)

Pre-built multi-arch images are published to GitHub Container Registry from
version tags. The `main` and `latest` moving tags are updated for stable
version releases; ordinary `main` pushes run CI but do not publish an image:

```bash
# Latest from main
docker pull ghcr.io/ivan-malinovski/calino:main

# Specific version
docker pull ghcr.io/ivan-malinovski/calino:0.7.0

# Run directly
docker run -d -p 8080:8080 \
  --tmpfs /tmp:rw,noexec,nosuid \
  ghcr.io/ivan-malinovski/calino:0.7.0
```

Docker automatically pulls the correct architecture for your machine.

### Build locally for current platform

```bash
docker compose build
docker compose up -d
```

On Apple Silicon this produces an arm64 image natively — no emulation.

### Build multi-arch locally

Requires `docker buildx` and QEMU:

```bash
# One-time setup: create a buildx builder with multi-platform support
docker buildx create --name calino-builder --driver docker-container --use
docker buildx inspect --bootstrap

# Build for both platforms (loads only native into local Docker)
docker buildx build --platform linux/amd64,linux/arm64 -t calino:latest .

# Build and push to a registry
docker buildx build --platform linux/amd64,linux/arm64 -t your-registry/calino:latest --push .
```

## Security Posture

The Docker setup follows least-privilege principles:

| Hardening | Status | Details |
|-----------|:------:|---------|
| Read-only filesystem | ✅ | `read_only: true` + `tmpfs` for temp dirs |
| All capabilities dropped | ✅ | `cap_drop: ALL` |
| No new privileges | ✅ | `no-new-privileges` |
| Process limit | ✅ | `pids_limit: 256` |
| Memory limit | ✅ | `mem_limit: 128m` (static site needs very little) |
| Server header stripped | ✅ | `header -Server` in Caddyfile |
| Security headers | ✅ | X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy |
| Request body limit | ✅ | `max_size 1mb` |
| Log rotation | ✅ | 3 × 10 MB max |

### Content Security Policy

Calino does **not** ship an HTTP `Content-Security-Policy` response header
because the app connects to **user-configured CalDAV servers** at arbitrary
origins — a static header would break the app for most deployments. The HTML
contains a build-specific baseline meta CSP. Public builds use
`connect-src 'self' https:`. Self-hosted builds additionally permit `http:` so
Calino on a private network can connect directly to plain-HTTP CalDAV and
CardDAV servers. Those servers must still allow Calino's origin through CORS.

Plain HTTP sends account passwords, calendars, and contacts over the network
without encryption. Use it only on a network or VPN you trust. If Calino itself
is served over HTTPS, browsers may still block an HTTP DAV server as mixed
content; use HTTPS for DAV or put an HTTPS proxy in front of it instead.

If your DAV server has a fixed origin, add a stricter response header in your
reverse proxy. A reasonable starting point:

```
Content-Security-Policy: default-src 'self'; connect-src 'self' https://your-caldav.example.com; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self';
```

## Updating

Pull the latest changes and rebuild:

```bash
git pull
docker compose build
docker compose up -d
```

Or if using a pre-built image from a registry:

```bash
docker compose pull
docker compose up -d
```

Docker Compose only restarts containers whose image changed.

Keep the same public origin (scheme, hostname and port) and browser profile to retain
local preferences, cached calendars and pending changes. No manual data migration is
needed for Today. Existing installations keep their startup view. To revisit the
introduction, open **Settings → About**.

After installing a release with update detection, open tabs check the installation’s
own `calino-version.json` on startup, periodically while visible and on reconnect.
Allow this file through your reverse proxy under the same base path as the app.
Don’t cache it or the HTML shell, and don’t rewrite missing `/assets/` files to HTML.
Updates never force a reload. Finish editing, reconnect and let queued changes sync
before choosing **Reload**. Tabs still running an earlier release without this
feature need a manual refresh after the first upgrade.

## Reverse Proxy

Put Calino behind a reverse proxy for TLS and custom domains. The container listens on port **8080**.

### Caddy

```caddy
calendar.example.com {
    reverse_proxy calino:8080
}
```

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name calendar.example.com;

    ssl_certificate /etc/letsencrypt/live/calendar.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/calendar.example.com/privkey.pem;

    location / {
        proxy_pass http://calino:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Traefik

```yaml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.calino.rule=Host(`calendar.example.com`)"
  - "traefik.http.routers.calino.entrypoints=websecure"
  - "traefik.http.routers.calino.tls.certresolver=letsencrypt"
  - "traefik.http.services.calino.loadbalancer.server.port=8080"
```

### With Auth (Authelia / Authentik)

To require sign-in for the whole Calino site, use your identity provider's reverse proxy integration. The Docker image's [built-in authentication](SELF_HOSTED_CONFIG.md#docker-compose-example) protects config downloads only.

## Offline Support / Service Worker

By default, the service worker is disabled. To enable offline mode:

1. Set `CALINO_ENABLE_SW=true` in your `.env`
2. Rebuild: `docker compose build`
3. Ensure your reverse proxy returns `Service-Worker-Allowed: /` header for `/sw.js`

Example Caddy config:

```caddy
handle /sw.js {
    header Service-Worker-Allowed "/"
    reverse_proxy calino:8080
}
```

## CalDAV CORS Proxy (optional)

Calino talks to your CalDAV server directly from the browser. If that server
doesn't send CORS headers, the browser blocks the requests. Rather than editing
your reverse proxy, you can run the bundled proxy container — it's included in
`docker-compose.yml` behind a `proxy` profile, so it's off unless you ask for it:

```bash
docker compose --profile proxy up -d
```

The service pulls the published multi-architecture
`ghcr.io/ivan-malinovski/calino-proxy:latest` image. It retains the local
`proxy/` build context as a fallback; use this to force a local rebuild:

```bash
docker compose --profile proxy up -d --build
```

This starts a small, separate `caldav-proxy` container on port **8081** (the
Calino app container is unchanged). In Calino settings set:

- **Server URL** — your CalDAV server, e.g. `https://cal.example.com`
- **Proxy URL** — `http://<your-host>:8081` (put it behind HTTPS in production)

To restrict which Calino origins may use it, set `CALINO_PROXY_ALLOWED_ORIGINS`
in your `.env` (comma-separated; empty = open to any origin). For an
internet-facing proxy, also set `CALINO_PROXY_ALLOWED_TARGETS` to the allowed
CalDAV host suffixes. Credentials and calendar bodies are passed through and
never logged, but the proxy operator can see them in memory; use HTTPS and
trust the operator. Full details, including a Cloudflare Worker alternative,
are in [`CORS_PROXY.md`](./CORS_PROXY.md).

## Troubleshooting

### Container won't start

Check logs:

```bash
docker compose logs calino
```

Common causes:
- Port 8080 already in use → change the left side of `ports` in compose
- Caddyfile syntax error → rebuild after editing `Caddyfile`

### Blank page on refresh

Ensure your reverse proxy rewrites all paths to `index.html`. The included Caddyfile handles this internally (`try_files`), but if you're proxying through another server, add SPA fallback there too.

### CalDAV CORS errors

Calino runs in the browser — your CalDAV server must allow CORS from your Calino origin. Even if CalDAV is on the same host, different port or subdomain = different origin = CORS required. See the main [README](../README.md#cors-headers) for Caddy examples, or use a CORS proxy.

### Read-only filesystem errors

The container runs with `read_only: true`. If a plugin or modification needs to write files, add a `tmpfs` mount in `docker-compose.yml`:

```yaml
tmpfs:
  - /some/writable/path
```
