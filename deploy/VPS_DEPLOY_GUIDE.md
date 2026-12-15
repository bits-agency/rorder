# Roder VPS Deployment & CI/CD Guide (Contabo Ubuntu 24.04)

Every push to `main` runs the full **CI** suite (`.github/workflows/ci.yml`: lint, 144 Vitest tests, Vite build, Playwright E2E). When CI passes, **CD** (`.github/workflows/deploy.yml`) automatically SSHs into your Contabo VPS, builds the Docker container, verifies `/health`, and rolls back automatically if anything fails.

---

## Step 1 — One-Time VPS Setup (5 Minutes)

Once Contabo emails your VPS IP and root password, open PowerShell or Terminal and SSH in:

```bash
ssh root@YOUR_VPS_IP
```

Run the bootstrap script:

```bash
curl -fsSL https://raw.githubusercontent.com/bits-agency/rorder/main/deploy/setup-vps.sh | sudo bash
```

This automatically:
- Locks down the firewall (UFW: ports `22`, `80`, `443` only) + enables `fail2ban`
- Installs Docker & Docker Compose
- Creates a non-root `deploy` user and generates a dedicated GitHub Actions SSH key
- Clones `bits-agency/rorder` into `/srv/roder`
- Sets up a **daily 3:00 AM UTC SQLite backup** in `/srv/roder/backups` (keeps 14 days)

**Copy the `VPS_SSH_KEY` printed at the end of the script.**

---

## Step 2 — Create `/srv/roder/.env` on the VPS

Still in your VPS SSH session:

```bash
cp /srv/roder/.env.example /srv/roder/.env
nano /srv/roder/.env
```

Set these production values (save with `Ctrl+O`, `Enter`, `Ctrl+X`):

```env
NODE_ENV=production
PORT=3001
DATA_DIR=/data
UPLOADS_DIR=/data/uploads
TRUST_PROXY=true
APP_BASE_URL=https://roder.com.ng
ALLOWED_ORIGINS=https://roder.com.ng,https://www.roder.com.ng
VITE_PLATFORM_HOST=roder.com.ng,www.roder.com.ng
VITE_DEMO_MODE=false
SESSION_SECRET=<generate-a-long-random-string>
KYC_SECRET_KEY=<generate-a-long-random-string>
SUPER_ADMIN_EMAIL=ibamidele@gmail.com
SUPER_ADMIN_PASSWORD=<your-strong-password>
RESEND_API_KEY=<your-resend-key>
EMAIL_FROM=Roder <onboarding@resend.dev>
CLOUDINARY_CLOUD_NAME=<your-cloud-name>
CLOUDINARY_API_KEY=<your-api-key>
CLOUDINARY_API_SECRET=<your-api-secret>
```

Lock down `.env` permissions:

```bash
chown deploy:deploy /srv/roder/.env
chmod 600 /srv/roder/.env
```

---

## Step 3 — Add 3 GitHub Secrets

In your GitHub repo (`bits-agency/rorder`) → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret Name | Value |
|---|---|
| `VPS_HOST` | Your Contabo VPS IP address |
| `VPS_USER` | `deploy` |
| `VPS_SSH_KEY` | The full private key printed in Step 1 (`-----BEGIN OPENSSH PRIVATE KEY-----` … `-----END OPENSSH PRIVATE KEY-----`) |

---

## Step 4 — Switch DNS & Trigger First Deploy

1. In **WhoGoHost / GO54 DNS Management** for `roder.com.ng`:
   - Edit the `@` **A** record from `216.24.57.1` → **`YOUR_VPS_IP`**.
   - Keep `www` **CNAME** pointing to `roder.com.ng` (Caddy automatically 301-redirects `www` → apex with HTTPS).
2. In GitHub → **Actions → Deploy to VPS → Run workflow** (or push any commit to `main`).
3. Caddy automatically provisions a free Let's Encrypt HTTPS certificate for `https://roder.com.ng` within ~15 seconds.

### Useful VPS Commands
```bash
# View live logs
cd /srv/roder && docker compose logs -f roder

# Check container health
docker compose ps && curl http://127.0.0.1:3001/health

# View daily SQLite backups
ls -lh /srv/roder/backups/
```
