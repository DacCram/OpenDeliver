#!/usr/bin/env bash
set -euo pipefail

# Idempotent bootstrap for a fresh Oracle Cloud Always Free Ubuntu ARM64 VM.
# Run as a sudo-capable user from the OpenDeliver repository root.

ENABLE_CADDY_PORTS="${ENABLE_CADDY_PORTS:-true}"
SWAPFILE_PATH="${SWAPFILE_PATH:-/swapfile}"
DATA_HOST_DIR="${DATA_HOST_DIR:-/data}"

if [[ "$(uname -m)" != "aarch64" && "$(uname -m)" != "arm64" ]]; then
  echo "Warning: expected ARM64/aarch64, found $(uname -m). Continuing anyway."
fi

sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg ufw

if ! command -v docker >/dev/null 2>&1; then
  sudo install -m 0755 -d /etc/apt/keyrings
  if [[ ! -f /etc/apt/keyrings/docker.gpg ]]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    sudo chmod a+r /etc/apt/keyrings/docker.gpg
  fi

  . /etc/os-release
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null

  sudo apt-get update
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

sudo systemctl enable --now docker
sudo usermod -aG docker "${USER}" || true

if [[ ! -f "${SWAPFILE_PATH}" ]]; then
  sudo fallocate -l 2G "${SWAPFILE_PATH}" || sudo dd if=/dev/zero of="${SWAPFILE_PATH}" bs=1M count=2048
  sudo chmod 600 "${SWAPFILE_PATH}"
  sudo mkswap "${SWAPFILE_PATH}"
fi

if ! swapon --show=NAME | grep -qx "${SWAPFILE_PATH}"; then
  sudo swapon "${SWAPFILE_PATH}"
fi

if ! grep -q "^${SWAPFILE_PATH} " /etc/fstab; then
  echo "${SWAPFILE_PATH} none swap sw 0 0" | sudo tee -a /etc/fstab >/dev/null
fi

sudo mkdir -p "${DATA_HOST_DIR}/states"
sudo chown -R 1000:1000 "${DATA_HOST_DIR}"
sudo chmod 750 "${DATA_HOST_DIR}" "${DATA_HOST_DIR}/states"

sudo ufw allow OpenSSH
if [[ "${ENABLE_CADDY_PORTS}" == "true" ]]; then
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
  sudo ufw allow 443/udp
  echo "Also allow TCP 80 and 443 in the Oracle Cloud security list or network security group."
fi
sudo ufw --force enable

cat <<'NEXT_STEPS'

Docker is ready. From the OpenDeliver repository root, create .env with placeholder-safe values:

cp .env.example .env
nano .env

Set at least:
NODE_ENV=production
MOCK_MODE=false
COOKIE_SECURE=true
OWNER_ACCESS_SECRET=<replace-with-a-long-random-value>
SESSION_SECRET=<replace-with-a-long-random-value>
PUBLIC_DOMAIN=<your-duckdns-or-sslip-hostname>

For Caddy HTTPS:
docker compose -f deploy/oracle/docker-compose.oracle.yml --profile caddy up -d --build

For Cloudflare Tunnel HTTPS with no open inbound ports, set CLOUDFLARE_TUNNEL_TOKEN in .env, then run:
docker compose -f deploy/oracle/docker-compose.oracle.yml --profile tunnel up -d --build

Check status:
docker compose -f deploy/oracle/docker-compose.oracle.yml ps
docker compose -f deploy/oracle/docker-compose.oracle.yml logs -f opendeliver
NEXT_STEPS
