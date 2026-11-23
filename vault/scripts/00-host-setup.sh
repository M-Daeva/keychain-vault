#!/usr/bin/env bash
# Prepare a fresh Ubuntu 24.04 VPS for the Vault stack. Run as root, once.
#   sudo ./scripts/00-host-setup.sh
# Optional: ADMIN_SSH_CIDR=1.2.3.4/32 sudo -E ./scripts/00-host-setup.sh   (lock SSH to your IP)
source "$(dirname "$0")/lib.sh"
[[ $EUID -eq 0 ]] || die "run as root"

GUARD_PORT="${GUARD_PUBLIC_PORT:-8443}"

# No prompts, and stop needrestart from restarting services (incl. ssh) mid-install,
# which can drop your SSH session and kill this script halfway.
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1

info "packages"
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg jq openssl python3 ufw unattended-upgrades >/dev/null

if ! command -v docker >/dev/null; then
  info "installing Docker Engine from the official repository"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin >/dev/null
fi
systemctl enable --now docker >/dev/null

info "automatic security updates"
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null

info "disabling swap (Vault runs with disable_mlock; secrets must never hit disk)"
swapoff -a
sed -i.bak -E '/\sswap\s/ s/^([^#])/# \1/' /etc/fstab

info "disabling core dumps"
echo 'fs.suid_dumpable = 0' > /etc/sysctl.d/90-vault.conf
echo 'kernel.core_pattern = |/bin/false' >> /etc/sysctl.d/90-vault.conf
sysctl -q --system
echo '* hard core 0' > /etc/security/limits.d/90-nocore.conf

info "firewall (ufw)"
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
if [[ -n "${ADMIN_SSH_CIDR:-}" ]]; then
  ufw allow from "$ADMIN_SSH_CIDR" to any port 22 proto tcp >/dev/null
else
  ufw limit 22/tcp >/dev/null
fi
ufw allow from "$BACKEND_IP" to any port "$GUARD_PORT" proto tcp >/dev/null

# Docker publishes ports through its own iptables chains and BYPASSES ufw's
# INPUT rules. DOCKER-USER is evaluated first, so restrict the guard port there.
if ! grep -q 'oracle-vault' /etc/ufw/after.rules; then
  cat >> /etc/ufw/after.rules <<EOF

# BEGIN oracle-vault: only the backend may reach the signing-guard port
*filter
:DOCKER-USER - [0:0]
-A DOCKER-USER -p tcp -m conntrack --ctorigdstport ${GUARD_PORT} --ctdir ORIGINAL ! -s ${BACKEND_IP}/32 -j DROP
-A DOCKER-USER -j RETURN
COMMIT
# END oracle-vault
EOF
fi
ufw --force enable >/dev/null
systemctl restart docker # re-create Docker chains after ufw reload
ok "firewall: SSH + ${GUARD_PORT}/tcp from ${BACKEND_IP} only; Vault 8200 bound to 127.0.0.1"

info "data directories"
mkdir -p data/vault data/logs tls/vault tls/guard out
chmod 700 data out

ok "host ready. Next: ./scripts/01-gen-tls.sh"
