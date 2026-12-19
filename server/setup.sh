#!/usr/bin/env bash
# gLag — установка узла на VPS (Ubuntu 22.04+/Debian 12+).
# Запуск от root:  bash setup.sh
# Переменные (необязательно): WG_PORT=51820 ECHO_PORT=51821 PUBLIC_HOST=<ip или домен>
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Запустите от root (sudo bash setup.sh)"; exit 1; }

WG_PORT="${WG_PORT:-51820}"
ECHO_PORT="${ECHO_PORT:-51821}"
SUBNET="10.66.66"

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y wireguard python3 iptables curl

IFACE="$(ip route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1);exit}}')"
PUBLIC_HOST="${PUBLIC_HOST:-$(curl -4 -fsS --max-time 8 https://ifconfig.me || true)}"
[ -n "$PUBLIC_HOST" ] || { echo "Не удалось определить внешний IP — задайте PUBLIC_HOST=..."; exit 1; }

mkdir -p /etc/glag /opt/glag
umask 077

# --- ключи сервера (один раз) ---
if [ ! -f /etc/wireguard/server.key ]; then
  wg genkey | tee /etc/wireguard/server.key | wg pubkey > /etc/wireguard/server.pub
fi

# --- конфиг WireGuard ---
if [ ! -f /etc/wireguard/wg0.conf ]; then
  cat > /etc/wireguard/wg0.conf <<EOF
[Interface]
Address = ${SUBNET}.1/24
ListenPort = ${WG_PORT}
PrivateKey = $(cat /etc/wireguard/server.key)
PostUp = iptables -A FORWARD -i wg0 -j ACCEPT; iptables -A FORWARD -o wg0 -m state --state RELATED,ESTABLISHED -j ACCEPT; iptables -t nat -A POSTROUTING -s ${SUBNET}.0/24 -o ${IFACE} -j MASQUERADE
PostDown = iptables -D FORWARD -i wg0 -j ACCEPT; iptables -D FORWARD -o wg0 -m state --state RELATED,ESTABLISHED -j ACCEPT; iptables -t nat -D POSTROUTING -s ${SUBNET}.0/24 -o ${IFACE} -j MASQUERADE
EOF
fi

echo 'net.ipv4.ip_forward=1' > /etc/sysctl.d/99-glag.conf
sysctl -p /etc/sysctl.d/99-glag.conf >/dev/null

cat > /etc/glag/env <<EOF
PUBLIC_HOST=${PUBLIC_HOST}
WG_PORT=${WG_PORT}
ECHO_PORT=${ECHO_PORT}
SUBNET=${SUBNET}
EOF
touch /etc/glag/peers

# --- UDP-эхо для замера пинга/джиттера/потерь ---
cat > /opt/glag/echo.py <<'EOF'
import os, socket
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.bind(("0.0.0.0", int(os.environ.get("ECHO_PORT", "51821"))))
while True:
    data, addr = s.recvfrom(64)
    if data[:4] == b"GLAG" and len(data) == 8:
        s.sendto(data, addr)
EOF

cat > /etc/systemd/system/glag-echo.service <<EOF
[Unit]
Description=gLag UDP echo
After=network.target

[Service]
Environment=ECHO_PORT=${ECHO_PORT}
ExecStart=/usr/bin/python3 /opt/glag/echo.py
Restart=always
DynamicUser=yes

[Install]
WantedBy=multi-user.target
EOF

install -m 755 "$(dirname "$0")/glag-add-peer" /usr/local/bin/glag-add-peer

# --- фаервол (если используется ufw) ---
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow "${WG_PORT}/udp"
  ufw allow "${ECHO_PORT}/udp"
fi

systemctl daemon-reload
systemctl enable --now wg-quick@wg0 glag-echo

echo
echo "Готово. Адрес узла: ${PUBLIC_HOST}  (WireGuard ${WG_PORT}/udp, эхо ${ECHO_PORT}/udp)"
echo "Не забудьте открыть эти UDP-порты в панели хостера (Security Group / Firewall)."
echo "Добавить клиента:  glag-add-peer \"Frankfurt\" <публичный ключ из приложения>"
