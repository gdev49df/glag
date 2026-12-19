'use strict';
const assert = require('assert');
const dgram = require('dgram');
const { spawn } = require('child_process');
const path = require('path');
const { summarize, score, pickBest } = require('../lib/route');
const { parseProfile, parseRanges } = require('../lib/profile');
const { generateKeyPair } = require('../lib/keys');
const { buildConfig } = require('../lib/wireguard');
const { probe } = require('../lib/probe');

let passed = 0;
const t = async (name, fn) => { await fn(); passed++; console.log('ok  ', name); };

(async () => {
  await t('summarize: потери и джиттер', () => {
    assert.deepStrictEqual(summarize([20, 22, 20], 4), { ping: 20.7, jitter: 2, loss: 25 });
    assert.deepStrictEqual(summarize([], 8), { ping: null, jitter: null, loss: 100 });
  });

  await t('pickBest: выбирает минимальный score', () => {
    const r = [
      { id: 'a', stats: { ping: 60, jitter: 2, loss: 0 } },
      { id: 'b', stats: { ping: 35, jitter: 3, loss: 0 } },
      { id: 'c', stats: { ping: null, jitter: null, loss: 100 } },
    ];
    assert.strictEqual(pickBest(r).id, 'b');
  });

  await t('pickBest: потери перевешивают низкий пинг', () => {
    const r = [
      { id: 'fast-lossy', stats: { ping: 20, jitter: 2, loss: 10 } },
      { id: 'slower-clean', stats: { ping: 45, jitter: 2, loss: 0 } },
    ];
    assert.strictEqual(pickBest(r).id, 'slower-clean');
  });

  await t('pickBest: гистерезис не даёт мигать между серверами', () => {
    const r = [
      { id: 'cur', stats: { ping: 50, jitter: 0, loss: 0 } },
      { id: 'new', stats: { ping: 46, jitter: 0, loss: 0 } }, // лучше на 8% < 15%
    ];
    assert.strictEqual(pickBest(r, 'cur').id, 'cur');
    r[1].stats.ping = 30; // лучше на 40%
    assert.strictEqual(pickBest(r, 'cur').id, 'new');
  });

  await t('pickBest: текущий упал — переключаемся', () => {
    const r = [
      { id: 'cur', stats: { ping: null, jitter: null, loss: 100 } },
      { id: 'other', stats: { ping: 90, jitter: 5, loss: 0 } },
    ];
    assert.strictEqual(pickBest(r, 'cur').id, 'other');
    assert.strictEqual(pickBest([{ id: 'x', stats: { ping: null, jitter: null, loss: 100 } }]).id, null);
  });

  await t('score: Infinity для недоступного', () => assert.strictEqual(score({ ping: null }), Infinity));

  await t('keys: корректные x25519-ключи WireGuard', () => {
    const k = generateKeyPair();
    for (const v of [k.publicKey, k.privateKey]) {
      assert.match(v, /^[A-Za-z0-9+/]{43}=$/);
      assert.strictEqual(Buffer.from(v, 'base64').length, 32);
    }
    assert.notStrictEqual(k.publicKey, k.privateKey);
  });

  await t('profile: валидный и невалидный', () => {
    const good = JSON.stringify({ name: 'FRA', host: '1.2.3.4', port: 51820, echoPort: 51821,
      serverPublicKey: generateKeyPair().publicKey, address: '10.66.66.2/32' });
    assert.strictEqual(parseProfile(good).id, '1.2.3.4:51820');
    assert.throws(() => parseProfile('не json'));
    assert.throws(() => parseProfile(good.replace('10.66.66.2/32', 'bad')));
    assert.throws(() => parseProfile(good.replace('"1.2.3.4"', '"a b; rm -rf"')));
    assert.throws(() => parseProfile(good.replace('51820', '70000')));
  });

  await t('ranges: разбор и ошибки', () => {
    assert.deepStrictEqual(parseRanges('1.2.3.0/24 # x\n\n5.6.0.0/16\n'), ['1.2.3.0/24', '5.6.0.0/16']);
    assert.throws(() => parseRanges('999.1.1.1/24'));
    assert.throws(() => parseRanges('1.1.1.1/33'));
    assert.throws(() => parseRanges('1.1.1.1'));
  });

  await t('wireguard: конфиг — split tunnel без DNS и без 0.0.0.0/0', () => {
    const k = generateKeyPair();
    const conf = buildConfig({ privateKey: k.privateKey,
      server: { address: '10.66.66.2/32', serverPublicKey: generateKeyPair().publicKey, host: '1.2.3.4', port: 51820 },
      ranges: ['155.133.224.0/19', '192.69.96.0/22'] });
    assert.match(conf, /AllowedIPs = 155\.133\.224\.0\/19, 192\.69\.96\.0\/22/);
    assert.doesNotMatch(conf, /0\.0\.0\.0\/0|DNS/);
    assert.throws(() => buildConfig({ privateKey: k.privateKey, server: {}, ranges: [] }));
  });

  await t('probe: реальный замер против server/echo (python), потери при недоступном порте', async () => {
    // вырезаем echo.py из setup.sh, чтобы тестировать именно то, что уйдёт на сервер
    const fs = require('fs');
    const sh = fs.readFileSync(path.join(__dirname, '..', 'server', 'setup.sh'), 'utf8').replace(/\r\n/g, '\n');
    const py = sh.match(/cat > \/opt\/glag\/echo\.py <<'EOF'\n([\s\S]*?)\nEOF/)[1];
    const f = path.join(require('os').tmpdir(), 'glag-echo-test.py');
    fs.writeFileSync(f, py);
    const port = 40000 + Math.floor(Math.random() * 10000);
    const exe = ['python3', 'python'].find((c) => require('child_process').spawnSync(c, ['--version']).status === 0);
    if (!exe) { console.log('     (python не найден — живой замер пропущен)'); return; }
    const p = spawn(exe, [f], { env: { ...process.env, ECHO_PORT: String(port) } });
    await new Promise((r) => setTimeout(r, 600));
    try {
      const s = await probe('127.0.0.1', port, { count: 6, interval: 30, timeout: 300 });
      assert.strictEqual(s.loss, 0);
      assert.ok(s.ping >= 0 && s.ping < 50, `ping=${s.ping}`);
    } finally { p.kill(); }
    const dead = await probe('127.0.0.1', port, { count: 3, interval: 20, timeout: 200 });
    assert.strictEqual(dead.loss, 100);
    assert.strictEqual(dead.ping, null);
  });

  console.log(`\n${passed} тестов пройдено`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
