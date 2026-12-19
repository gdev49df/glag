'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const WG_EXE = process.env.GLAG_WG_EXE || 'C:\\Program Files\\WireGuard\\wireguard.exe';
const TUNNEL = 'glag';
const SERVICE = `WireGuardTunnel$${TUNNEL}`;

const run = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || stdout || err.message).toString().trim()));
      else resolve(stdout.toString());
    });
  });

function isInstalled() {
  return fs.existsSync(WG_EXE);
}

/** Конфиг: в туннель уходят ТОЛЬКО указанные диапазоны (split tunnel), остальной интернет — напрямую. */
function buildConfig({ privateKey, server, ranges, mtu = 1380 }) {
  if (!ranges.length) throw new Error('Список диапазонов пуст — нечего направлять в туннель');
  return [
    '[Interface]',
    `PrivateKey = ${privateKey}`,
    `Address = ${server.address}`,
    `MTU = ${mtu}`,
    '',
    '[Peer]',
    `PublicKey = ${server.serverPublicKey}`,
    `Endpoint = ${server.host}:${server.port}`,
    `AllowedIPs = ${ranges.join(', ')}`,
    'PersistentKeepalive = 25',
    '',
  ].join('\n');
}

async function connect(dir, cfg) {
  if (!isInstalled()) throw new Error('WireGuard не установлен (https://www.wireguard.com/install/)');
  await disconnect(dir).catch(() => {});
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${TUNNEL}.conf`);
  fs.writeFileSync(file, buildConfig(cfg), { mode: 0o600 });
  await run(WG_EXE, ['/installtunnelservice', file]);
}

async function disconnect(dir) {
  if (isInstalled()) await run(WG_EXE, ['/uninstalltunnelservice', TUNNEL]).catch(() => {});
  try { fs.rmSync(path.join(dir, `${TUNNEL}.conf`), { force: true }); } catch (_) { /* нет файла */ }
}

async function isUp() {
  try {
    const out = await run('sc', ['query', SERVICE]);
    return /RUNNING/.test(out);
  } catch (_) {
    return false;
  }
}

module.exports = { isInstalled, buildConfig, connect, disconnect, isUp };
