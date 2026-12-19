'use strict';
const crypto = require('crypto');

/** Пара ключей WireGuard (x25519) в base64 — приватный ключ не покидает компьютер. */
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const pub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const priv = privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32);
  return { publicKey: pub.toString('base64'), privateKey: priv.toString('base64') };
}

module.exports = { generateKeyPair };
