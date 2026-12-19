'use strict';
// Профиль сервера — JSON, который печатает `glag-add-peer` на VPS.

const B64_KEY = /^[A-Za-z0-9+/]{43}=$/;
const IPV4_CIDR = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/;

function parseProfile(text) {
  let o;
  try { o = JSON.parse(text); } catch (_) { throw new Error('Это не JSON. Вставьте профиль целиком.'); }
  const need = ['name', 'host', 'port', 'serverPublicKey', 'address', 'echoPort'];
  for (const k of need) if (o[k] === undefined || o[k] === '') throw new Error(`В профиле нет поля «${k}»`);
  if (!B64_KEY.test(o.serverPublicKey)) throw new Error('Некорректный публичный ключ сервера');
  if (!IPV4_CIDR.test(o.address)) throw new Error('Некорректный адрес клиента (нужно вида 10.66.66.2/32)');
  if (!/^[A-Za-z0-9.-]+$/.test(o.host)) throw new Error('Некорректный адрес сервера');
  const port = Number(o.port);
  const echoPort = Number(o.echoPort);
  for (const p of [port, echoPort]) if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('Некорректный порт');
  return {
    id: `${o.host}:${port}`,
    name: String(o.name).slice(0, 40),
    host: o.host,
    port,
    echoPort,
    serverPublicKey: o.serverPublicKey,
    address: o.address,
  };
}

/** Валидация диапазонов: по одному CIDR на строку, пустые строки и # комментарии игнорируются */
function parseRanges(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    if (!IPV4_CIDR.test(line)) throw new Error(`Некорректный диапазон: ${line}`);
    const [ip, mask] = line.split('/');
    if (ip.split('.').some((n) => Number(n) > 255) || Number(mask) > 32) throw new Error(`Некорректный диапазон: ${line}`);
    out.push(line);
  }
  return out;
}

module.exports = { parseProfile, parseRanges };
