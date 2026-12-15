#!/usr/bin/env bash
# One-time Ubuntu 24.04 VPS bootstrap script for Roder (roder.com.ng)
# Run as root on your fresh Contabo VPS:
#   curl -fsSL https://raw.githubusercontent.com/bits-agency/rorder/main/deploy/setup-vps.sh | sudo bash

set -euo pipefail

APP_DIR="/srv/roder"
DEPLOY_USER="deploy"
REPO_URL="https://github.com/bits-agency/rorder.git"

echo "==> [1/6] Updating Ubuntu packages & installing essentials..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git ufw sqlite3 fail2ban

echo "==> [2/6] Configuring UFW firewall (22, 80, 443 only)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
systemctl enable --now fail2ban

echo "==> [3/6] Installing Docker Engine & Docker Compose plugin..."
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | tee /etc/apt/sources.list.d/docker.list >/dev/null
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker

echo "==> [4/6] Creating dedicated '$DEPLOY_USER' user & GitHub Actions SSH key..."
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$DEPLOY_USER"
fi
usermod -aG docker "$DEPLOY_USER"

DEPLOY_HOME="/home/$DEPLOY_USER"
mkdir -p "$DEPLOY_HOME/.ssh"
chmod 700 "$DEPLOY_HOME/.ssh"

KEY_PATH="$DEPLOY_HOME/.ssh/github_actions_ed25519"
if [ ! -f "$KEY_PATH" ]; then
  ssh-keygen -t ed25519 -N "" -C "roder-github-actions" -f "$KEY_PATH"
  cat "${KEY_PATH}.pub" >> "$DEPLOY_HOME/.ssh/authorized_keys"
fi
chmod 600 "$DEPLOY_HOME/.ssh/authorized_keys"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$DEPLOY_HOME/.ssh"

echo "==> [5/6] Cloning Roder into $APP_DIR..."
if [ ! -d "$APP_DIR/.git" ]; then
  git clone --branch main "$REPO_URL" "$APP_DIR"
fi
mkdir -p "$APP_DIR/data/uploads" "$APP_DIR/backups"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR"

echo "==> [6/6] Installing daily 03:00 UTC PostgreSQL backup cron (keeps 14 days)..."
cat >/etc/cron.d/roder-backup <<'CRON'
0 3 * * * root docker exec roder-postgres pg_dump -U "${POSTGRES_USER:-roder}" "${POSTGRES_DB:-roder}" | gzip > "/srv/roder/backups/roder-$(date +\%Y\%m\%d).sql.gz" && find /srv/roder/backups -name "roder-*.sql.gz" -mtime +14 -delete
CRON
chmod 644 /etc/cron.d/roder-backup

echo ""
echo "=================================================================="
echo "  RODER VPS BOOTSTRAP COMPLETE!"
echo "=================================================================="
echo ""
echo "NEXT STEPS:"
echo "1. Create your production .env file:"
echo "     cp $APP_DIR/.env.example $APP_DIR/.env && nano $APP_DIR/.env"
echo "     chown $DEPLOY_USER:$DEPLOY_USER $APP_DIR/.env && chmod 600 $APP_DIR/.env"
echo ""
echo "2. Add these 3 GitHub Repository Secrets (Settings -> Secrets -> Actions):"
echo "     VPS_HOST    = $(curl -fsS https://api.ipify.org || echo '<YOUR_VPS_IP>')"
echo "     VPS_USER    = $DEPLOY_USER"
echo "     VPS_SSH_KEY = (copy the ENTIRE private key printed below)"
echo ""
echo "----- COPY EVERYTHING BELOW FOR VPS_SSH_KEY -----"
cat "$KEY_PATH"
echo "----- END OF VPS_SSH_KEY -----"
echo ""
echo "3. Point your WhoGoHost '@' A-record to $(curl -fsS https://api.ipify.org || echo '<YOUR_VPS_IP>')."
echo "4. Run 'Deploy to VPS' in GitHub Actions (or push to main)!"
