# Production Deployment Guide

This guide explains how to set up automated deployment of Castle Celestial View releases to your production server.

---

## Overview

The deployment automation consists of two scripts:

- **`verify-production-release.sh`** — Locally verifies a release works before deployment
- **`deploy-production-release.sh`** — Deploys a release to production (requires sudo, systemd, and configuration)

---

## Prerequisites

### System Requirements

- **Linux server** with systemd (Ubuntu 20.04 LTS or later recommended)
- **Root/sudo access** on the server
- **Git** (for cloning the repository)
- **Python 3.9+** (3.14 preferred, matches the wheel)
- **Node.js 22.22.2+** (24 LTS recommended) (for frontend)
- **curl, unzip** (included in most Linux distributions)

### GitHub Access

For automated downloads, set a GitHub token:

```bash
# Generate a token at https://github.com/settings/tokens (no scopes needed for public repos)
export GITHUB_TOKEN="ghp_xxxxxxxxxxxx"
```

---

## Step 1: Set Up Systemd Service

The deployment script expects a systemd service for gunicorn:
- `castle-celestial-api` — Python API service (gunicorn)

The service configuration is included in the repository at `scripts/castle-celestial-api.service`.

### Option A: Download from Repository (Recommended)

On your production server:

```bash
# Download the service file from the repository
sudo curl -fsSL https://raw.githubusercontent.com/JECastle4/Castle-Celestial-View/main/scripts/castle-celestial-api.service \
  -o /etc/systemd/system/castle-celestial-api.service

# Or if using a different default branch/fork, adjust the URL accordingly

# Reload systemd, enable, and start
sudo systemctl daemon-reload
sudo systemctl enable castle-celestial-api
sudo systemctl start castle-celestial-api

# Verify it's running
sudo systemctl status castle-celestial-api
```

### Option B: Manual Setup

Create `/etc/systemd/system/castle-celestial-api.service` with this content:

```ini
[Unit]
Description=Castle Celestial View API (Gunicorn)
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/home/deployuser
ExecStart=/home/deployuser/venv/bin/gunicorn -k uvicorn.workers.UvicornWorker api.main:app --bind 127.0.0.1:8000
Restart=on-failure
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

Then enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable castle-celestial-api
sudo systemctl start castle-celestial-api

# Verify it's running
sudo systemctl status castle-celestial-api
```

**Note:** The frontend is served as static files by nginx from `/home/deployuser/dist`, so no separate frontend service is needed.

### Ephemeris kernel (required)

`scripts/deploy-production-release.sh` fetches and verifies the kernel into `/home/deployuser/data/ephemeris/de440s.bsp` on every deploy (`EPHEMERIS_KERNEL_PATH`), and the service unit sets `CCV_DE440S_PATH` to that path. Existing servers must add `Environment=CCV_DE440S_PATH=...` to `/etc/systemd/system/castle-celestial-api.service` (see `scripts/castle-celestial-api.service`) and run `systemctl daemon-reload` once. For manual or wheel-only installs (where `scripts/` is not available), fetch into the path the service will use, point the service at it and make it readable by the service user, then restart:

```bash
sudo install -d -o "$USER" -g "$(id -gn)" -m 755 /var/lib/castle-celestial/ephemeris
python -c "import sys; from api.services.eclipse_ephemeris_kernel import fetch_kernel; sys.exit(fetch_kernel(sys.argv[1]))" /var/lib/castle-celestial/ephemeris/de440s.bsp
chmod 644 /var/lib/castle-celestial/ephemeris/de440s.bsp
# and add to the service unit: Environment=CCV_DE440S_PATH=/var/lib/castle-celestial/ephemeris/de440s.bsp
```

The API refuses to start if the kernel is missing, unreadable or fails its SHA-256 check. See `docs/BUILD.md`.

---

## Step 1.5: Set Up nginx Reverse Proxy and Security Headers

The nginx configuration provides reverse proxy support (forwarding `/api` to gunicorn), static file serving (frontend), and security hardening with recommended HTTP headers.

The configuration is included in the repository at `scripts/castle-celestial.nginx.conf`.

### Option A: Download from Repository (Recommended)

Use the deploy script. It downloads the config from a release tag, backs up the live config, runs `nginx -t`, reloads nginx, smoke-tests the body URLs and restores the backup if anything fails:

```bash
sudo ./scripts/deploy-nginx-config.sh v1.1.0.3 --dry-run   # preview
sudo ./scripts/deploy-nginx-config.sh v1.1.0.3
```

`deploy-production-release.sh` runs this automatically (`NGINX_CONFIG_UPDATE=true`), so the config always matches the frontend release. It fetches the helper from the release tag itself, so a standalone copy of the release script is enough. If your frontend root or certificates differ from the defaults (`/home/deployuser/dist`, `/etc/letsencrypt/live/castlecelestialview.net`), run the helper with `FE_INSTALL_DIR` and `SSL_LIVE_DIR` set; the release script passes `FE_INSTALL_DIR` through, so set `SSL_LIVE_DIR` in its environment too if needed. Backups are kept in `/var/backups/castle-celestial-nginx`. An existing hand-installed `celestial-view` site is backed up, disabled and replaced so only one site is enabled (`NGINX_MIGRATE_LEGACY=false` aborts instead); any failure rolls everything back. The manual steps below are the equivalent for a first-time setup:

On your production server:

```bash
# Download the nginx configuration file from the repository
sudo curl -fsSL https://raw.githubusercontent.com/JECastle4/Castle-Celestial-View/main/scripts/castle-celestial.nginx.conf \
  -o /etc/nginx/sites-available/castle-celestial

# Enable the site by creating a symlink
sudo ln -s /etc/nginx/sites-available/castle-celestial /etc/nginx/sites-enabled/castle-celestial

# (Optional) Disable the default site if still enabled
sudo rm /etc/nginx/sites-enabled/default 2>/dev/null || true

# Test the configuration
sudo nginx -t

# Reload nginx to apply the configuration
sudo systemctl reload nginx

# Verify it's running
sudo systemctl status nginx
```

### British English URL migration

When deploying the British locale migration, update the nginx configuration as
well as the frontend/API artifacts. The original-request-URI mappings permanently
redirect legacy British URLs to the same `/en-GB` path and preserve query
parameters. Browsers retain fragments across this redirect. Vue Router provides
a client-side compatibility redirect, but that is not a substitute for the HTTP
301 used by crawlers. Validate a representative old link after reloading:

```bash
curl -I 'https://castlecelestialview.net/en-UK/events?date=2026-11-03'
# Expect 301 with Location: https://castlecelestialview.net/en-GB/events?date=2026-11-03
```

Valid certificates are required for HTTPS redirects and public crawl validation.

Deploy the entire frontend `dist/` tree, including `en-GB/` and `en-US/`, alongside
the updated nginx configuration. Regional Home pages use `index.html`; Events
and About use flat `events.html` and `about.html` files. The static location's
`try_files $uri $uri.html $uri/ /index.html` resolves the clean public routes to
their own documents without redirecting Events to a trailing-slash URL.
Generated HTML revalidates on every request; fingerprinted assets remain
long-lived. The same security headers apply to regional HTML and the root page.

Verify direct HTTP responses, not just client-side navigation:

```bash
curl -sS -D - 'https://castlecelestialview.net/en-US/events?source=search'
# Expect 200, text/html, lang="en-US", Events title/content and a self-canonical
# without the query string. Repeat for both locales and Home/Events/About.
```

Do not configure all regional URLs to serve only the root `index.html`: that
would lose the page-specific initial content required by crawlers and visitors
without JavaScript.

### Canonical URLs and discovery files

The production URL policy is `https://castlecelestialview.net`, British English
by default, with independently self-canonical `en-GB` and `en-US` pages. Home ends
with `/`; Events and About do not. nginx issues permanent redirects for HTTPS
`www`, the bare root, legacy/case-variant regional tags, trailing-slash variants
and direct `.html` aliases. The `map` must be included at nginx's **http context**
(as it is when this site file is included from `sites-enabled`), not pasted into
an existing server block. It uses the original request URI to avoid redirect
loops during internal index-file resolution. Queries are preserved; browsers
retain fragments. Canonicals, `og:url` and sitemap URLs omit query/fragment state.
The legacy suffix also comes from the original encoded request URI, never a
decoded location capture, so encoded control characters cannot become response
headers.

Deploy generated `robots.txt`, `sitemap.xml` and both versioned PNG files under
`social/`. Discovery files revalidate; versioned sharing images are cached for a
year. Explicit nginx locations return **404** when these files are absent,
never a successful SPA document, and inherit the server's security headers.
The sitemap contains the Home, Events and body information pages in each
production locale, not About, development locales, per-event eclipse map deep
links or date/location/filter combinations. Robots permits public crawling; it is not
access control. Protect non-production deployments separately (authentication
and/or an appropriate indexing policy), rather than changing the public sitemap.

With nginx available and the frontend built, run the isolated local checks:

```bash
python -m pytest tests/test_landing_deployment.py -o addopts='' -q
```

These start a temporary HTTP-only nginx using the repository's actual mapping,
location and header rules. They do not change the system service or validate TLS.
CI's `landing-production` job builds the frontend, installs nginx and sets
`REQUIRE_LANDING_DEPLOYMENT_TESTS=true` so missing prerequisites fail rather than
skip. It also exercises the production landing specs in Chromium, Firefox and
WebKit; the dev-server suite excludes production-only static/discovery specs.

After deploying and repairing the public certificate, verify:

```bash
curl -I 'https://www.castlecelestialview.net/en-US/events'
curl -I 'https://castlecelestialview.net/?source=search'
curl -I 'https://castlecelestialview.net/en-us/events/?source=search'
# Expect permanent redirects to the preferred host and canonical regional paths.
curl -i 'https://castlecelestialview.net/robots.txt'
curl -i 'https://castlecelestialview.net/sitemap.xml'
curl -I 'https://castlecelestialview.net/social/home-v1.png'
curl -I 'https://castlecelestialview.net/social/events-v1.png'
# Expect real text/XML/PNG files, not SPA HTML; PNGs decode at 1200 x 630.
curl -I 'https://castlecelestialview.net/social/missing.png'
# Expect 404.
```

Fetch all six regional documents directly and inspect their title, description,
canonical, alternates and Open Graph/X tags before executing JavaScript. Confirm
that `og:url` is the current page and artwork URLs are public. Refresh previews
with the relevant platform's sharing debugger/inspector; previews may remain
cached and are platform-selected. Submit the sitemap in Google Search Console
and Bing Webmaster Tools, then inspect Home and Events indexing separately.
Record deployed-response and preview results with the release; do not treat a
local build as evidence of live indexing or guarantee a ranking/indexing date.

### Security Headers Included

The configuration implements production-grade security headers:

- **HSTS** (HTTP Strict-Transport-Security) — Forces HTTPS for 1 year
- **CSP** (Content-Security-Policy) — Restricts resources to same-origin, prevents XSS
- **X-Frame-Options** — Blocks embedding in iframes (clickjacking prevention)
- **X-Content-Type-Options** — Prevents MIME type sniffing
- **Referrer-Policy** — Restricts referrer information leakage
- **Permissions-Policy** — Disables unnecessary browser features (camera, microphone, etc.)
- **TLS 1.2+** — Modern cipher suites only
- **OCSP Stapling** — Certificate validation optimization

### Customization

Edit `/etc/nginx/sites-available/castle-celestial` to update:

1. **Domain names** (line 17):
   ```nginx
   server_name your-domain.com www.your-domain.com;
   ```

2. **Certificate paths** (lines 21-22):
   ```nginx
   ssl_certificate /path/to/certificate.crt;
   ssl_certificate_key /path/to/key.key;
   ```

3. **Request size limit** (line 73, should match API middleware):
   ```nginx
   client_max_body_size 5M;  # Must match MAX_REQUEST_SIZE_MB in api/main.py
   ```

After editing, test and reload:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

---

## Step 1.6: Harden SSH (provider cloud-init)

Some hosting providers inject cloud-init user-data (not changeable from this repository) that, on first boot **and on every rebuild**, sets `ssh_pwauth: True`, writes `/etc/ssh/sshd_config.d/50-cloud-init.conf` with `PasswordAuthentication yes`, sets a root password and appends `PermitRootLogin yes` to `/etc/ssh/sshd_config`. Re-apply the hardening after any rebuild.

`scripts/harden-ssh.sh` is idempotent and safe to re-run:

```bash
# The server usually has no repo checkout; download the script from a release tag (or main) first
curl -fsSLo harden-ssh.sh https://raw.githubusercontent.com/JECastle4/Castle-Celestial-View/main/scripts/harden-ssh.sh
chmod +x harden-ssh.sh   # then run it as ./harden-ssh.sh instead of ./scripts/harden-ssh.sh

# Preview, then apply (optionally also lock the root password)
sudo ./scripts/harden-ssh.sh --dry-run
sudo ./scripts/harden-ssh.sh [--lock-root-password] [--yes]
```

It refuses to run unless `~deployuser/.ssh/authorized_keys` contains a public key that `ssh-keygen` can parse and sshd allows public-key login for that user (override the user with `DEPLOY_USER`), and it asks you to confirm key login from a second session (`--yes` skips the prompt; non-interactive runs require it), so you cannot lock yourself out. It also refuses to run if any `Match` block (e.g. `Match Address 203.0.113.0/24`) sets password, keyboard-interactive or root login to anything but `no`, since such exceptions cannot be tested with a single connection context; remove them first. It then writes `/etc/ssh/sshd_config.d/00-castle-hardening.conf` (`PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `ChallengeResponseAuthentication no`, `PermitRootLogin no`), which wins over `50-cloud-init.conf` because sshd keeps the first value it reads and reads drop-ins in name order. It removes stray `PermitRootLogin yes` lines, runs `sshd -t`, verifies the effective values with `sshd -T -C` globally and for `deployuser` and root (so `Match` blocks and earlier directives that keep password, keyboard-interactive or root login enabled make it fail and roll back), and reloads sshd. All checks honour `SSHD_CONFIG` via `sshd -f` (open sessions stay connected). Any failure restores every file it changed; backups are kept in `/var/backups/castle-celestial-ssh`.

**Before closing your session**, open a second terminal and confirm key login works (`ssh deployuser@<host>`), and that password login is refused:

```bash
ssh -o PubkeyAuthentication=no -o PreferredAuthentications=password deployuser@<host>   # expect: Permission denied (publickey)
sudo sshd -T | grep -E '^(passwordauthentication|permitrootlogin) '                     # expect: both "no"
```

### Optional: cloud-init user-data template for the provider panel

If the provider lets you supply your own user-data at rebuild time, this template applies the same policy on first boot. It is a template: replace the key, and test it on a throwaway server first (it has not been tested against a specific provider).

```yaml
#cloud-config
ssh_pwauth: false
disable_root: true
users:
  - default
  - name: deployuser
    shell: /bin/bash
    lock_passwd: true
    ssh_authorized_keys:
      - ssh-ed25519 AAAA... replace-with-your-public-key
write_files:
  - path: /etc/ssh/sshd_config.d/00-castle-hardening.conf
    permissions: '0644'
    content: |
      PasswordAuthentication no
      ChallengeResponseAuthentication no
      PermitRootLogin no
```

`lock_passwd: true` means `deployuser` cannot use a password for `sudo`; grant passwordless sudo (see `scripts/setup-passwordless-sudo.sh`) or omit that line if you rely on one.

---

## Step 2: Configure the Deployment Script

Edit `scripts/deploy-production-release.sh` and update these variables at the top to match your server:

```bash
# Systemd service name (no changes needed if using the provided service file)
SERVICE_API="castle-celestial-api"

# Deployment user and directories (must match your setup)
DEPLOY_USER="deployuser"
API_VENV_DIR="/home/deployuser/venv"
FE_INSTALL_DIR="/home/deployuser/dist"

# nginx is automatically reloaded after frontend update
NGINX_RELOAD=true
```

---

## Step 2: Set Up Directory Structure and Permissions

```bash
# Create/ensure venv directory exists and is owned by www-data
sudo chown -R www-data:www-data /home/deployuser/venv

# Create/ensure frontend dist directory exists and is owned by www-data
sudo chown -R www-data:www-data /home/deployuser/dist

# Verify nginx has read access
sudo chmod -R o+rx /home/deployuser/dist
```

---

## Step 4: Test the Deployment Script Locally (Dry-Run)

Before deploying to production, test the script on your development machine:

```bash
# Dry-run: shows what would happen without making changes
./scripts/deploy-production-release.sh v1.1.0.3 --dry-run

# Verify your last release was successful
./scripts/verify-production-release.sh v1.1.0.3
```

---

## Step 5: Deploy to Production

### Recommended Workflow

1. **Set up the server (first time only):**
   ```bash
   # SSH into your production server
   ssh user@castlecelestialview.net
   
   # Update system packages
   sudo apt update && sudo apt upgrade
   
   # Download and install the systemd service file from the repo
   sudo curl -fsSL https://raw.githubusercontent.com/JECastle4/Castle-Celestial-View/main/scripts/castle-celestial-api.service \
     -o /etc/systemd/system/castle-celestial-api.service
   
   # Enable and start the service
   sudo systemctl daemon-reload
   sudo systemctl enable castle-celestial-api
   sudo systemctl start castle-celestial-api
   
   # Verify it's running
   sudo systemctl status castle-celestial-api
   ```

2. **Prepare for deployment:**
   ```bash
   # Adjust directory permissions
   sudo chown -R www-data:www-data /home/deployuser/venv
   sudo chown -R www-data:www-data /home/deployuser/dist
   sudo chmod -R o+rx /home/deployuser/dist
   
   # (optional) Reboot after system updates
   sudo reboot
   ```

3. **Download the deployment script to the server:**
   ```bash
   cd /home/deployuser
   
   # Download the deployment script from the release tag you are about to deploy
   # (replace vX.Y.Z; re-run this before every release so the script stays current)
   # Save the current script first: it holds your service, user, path and nginx settings.
   [ -f deploy-production-release.sh ] && sudo cp deploy-production-release.sh deploy-production-release.sh.bak
   sudo curl -fsSL https://raw.githubusercontent.com/JECastle4/Castle-Celestial-View/vX.Y.Z/scripts/deploy-production-release.sh \
     -o deploy-production-release.sh
   
   # Re-apply your customised settings (compare with: diff deploy-production-release.sh.bak deploy-production-release.sh)
   sudo chmod +x deploy-production-release.sh
   ```

4. **Run the deployment (with dry-run first):**
   ```bash
   # Test without making changes
   sudo ./deploy-production-release.sh v1.1.0.3 --dry-run
   
   # Review the output carefully!
   # Then deploy for real:
   sudo ./deploy-production-release.sh v1.1.0.3
   ```

5. **Verify the deployment:**
   ```bash
   # Check services are running
   sudo systemctl status castle-celestial-api
   sudo systemctl status nginx
   
   # Check API is responding
   curl -fsS http://localhost:8000/health
   
   # Check frontend is serving
   curl http://localhost:80/
   ```

6. **Reboot if needed:**
   ```bash
   # If kernel or critical system packages were updated
   sudo reboot
   ```

---

## Monitoring Deployments

### Check Service Status

```bash
# Quick status
systemctl status castle-celestial-api
systemctl status castle-celestial-frontend

# Follow logs in real-time
journalctl -u castle-celestial-api -f
journalctl -u castle-celestial-frontend -f

# See last N lines of logs
journalctl -u castle-celestial-api -n 50
journalctl -u castle-celestial-frontend -n 50
```

### Access the Application

- **Frontend:** `http://your-domain` or `http://your-ip`
- **API:** `http://your-domain/api` or `http://your-ip:8000`

### API timeouts and runtime metrics

The supplied nginx configurations use `proxy_read_timeout 250s` and
`proxy_send_timeout 250s` for `/api/`, above the backend's maximum expensive-request
budget of 240 seconds (120 seconds times the generous adaptive multiplier).
These nginx settings limit inactivity, not total response duration. The
contact-time frontend timeout is 240 seconds; a response at that exact boundary
can still race with the client timeout and network overhead.

Existing installations must **manually apply** the updated `/api/` settings to
their active nginx configuration, then validate and reload:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Changing the repository file alone does not update the deployed configuration.
Keep these budgets aligned if changing `api/timeout_config.py` or frontend
timeouts.

Prometheus exposition is available at `/api/metrics`. See
[runtime monitoring and cancellation](LOAD_BALANCING_STRATEGY.md#runtime-monitoring-and-cancellation)
for cache expiration versus eviction, error categories, background-work metrics,
and their limitations. Counters and caches are process-local; this does not
configure Prometheus multiprocess aggregation for gunicorn workers.

---

## Troubleshooting

### Services fail to start after deployment

```bash
# Check the error logs
sudo journalctl -u castle-celestial-api -n 50 --no-pager

# Try restarting manually
sudo systemctl restart castle-celestial-api

# If there's a Python error, try reinstalling the wheel
cd /opt/castle-celestial
sudo /opt/castle-celestial/venv/bin/pip install --upgrade --force-reinstall /path/to/wheel.whl
```

### Ports already in use

The script checks if ports are free before starting. If deployment fails:

```bash
# Find what's using port 8000 or 80
sudo lsof -i :8000
sudo lsof -i :80

# Kill the conflicting process (carefully!)
sudo kill -9 <PID>
```

### Restore a backup

The deploy script restores the previous API venv and frontend automatically when a deployment fails. Its persistent backup (`/home/<DEPLOY_USER>/backups/backup-<tag>-<timestamp>/`) holds only the frontend (`dist/`), `pip-list.txt` and `BACKUP_INFO.txt`; it does **not** contain the API venv.

If automatic rollback itself fails, the script prints the exact paths of the retained snapshot (`/home/<DEPLOY_USER>/.deploy-rollback.*`, containing `venv/` and `fe/`). Follow those printed instructions; do not copy a `failed-venv` back.

To return to an earlier release after a successful deploy, redeploy it (see "Rolling back a release" in [RELEASE_PROCESS.md](RELEASE_PROCESS.md)). To restore only the frontend from a backup:

```bash
ls -la /home/deployuser/backups/
sudo rm -rf /home/deployuser/dist && sudo cp -r /home/deployuser/backups/backup-<tag>-<timestamp>/dist /home/deployuser/dist
sudo systemctl reload nginx
```

If the nginx config was changed, also restore the matching file from `/var/backups/castle-celestial-nginx` to `/etc/nginx/sites-available/castle-celestial`, then `sudo nginx -t && sudo systemctl reload nginx`.

---

## Script Usage Reference

### Full Syntax

```bash
sudo ./scripts/deploy-production-release.sh <tag> [options]
```

### Options

| Option | Description |
|--------|-------------|
| `<tag>` | **Required.** Git tag to deploy (e.g., `v1.1.0.3`) |
| `--dry-run` | Show what would happen without making changes |
| `--skip-backup` | Don't create a backup before deployment |
| `--verbose` | Enable verbose debug output |
| `--help` | Show help message |

### Examples

```bash
# Standard deployment with backup
sudo ./deploy-production-release.sh v1.1.0.3

# Dry-run to verify configuration
sudo ./deploy-production-release.sh v1.1.0.3 --dry-run

# Deployment with verbose output (useful for debugging)
sudo ./deploy-production-release.sh v1.1.0.3 --verbose

# Skip backup (not recommended, but faster for non-critical updates)
sudo ./deploy-production-release.sh v1.1.0.3 --skip-backup
```

---

## Automation Tips

### Run deployment from a cron job (optional)

You can schedule automatic deployments by creating a cron job:

```bash
# Edit root crontab
sudo crontab -e

# Add a line to deploy weekly (e.g., Sundays at 2 AM)
0 2 * * 0 /opt/castle-celestial/deploy-production-release.sh v1.1.0.3 >> /var/log/ccv-deploy.log 2>&1
```

### Set up deployment notifications

Modify the script or add a wrapper to send notifications:

```bash
#!/bin/bash
# deploy-with-notifications.sh

if sudo /opt/castle-celestial/deploy-production-release.sh v1.1.0.3; then
    echo "Deployment successful" | mail -s "CCV Deployment Success" ops@example.com
else
    echo "Deployment failed" | mail -s "CCV Deployment FAILED" ops@example.com
    exit 1
fi
```

---

## Next Steps

1. ✅ Create systemd service files (`.service` files)
2. ✅ Configure `deploy-production-release.sh` with your paths
3. ✅ Test locally with `--dry-run`
4. ✅ Set up on production server
5. ✅ Run first deployment
6. ✅ Verify application is working
7. ✅ Monitor logs for any issues

For questions or issues, check the script's inline comments or run `./scripts/deploy-production-release.sh --help`.
