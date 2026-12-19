'use strict';
const dgram = require('dgram');
const { summarize } = require('./route');

/**
 * Измеряет RTT, джиттер и потери до UDP-эхо сервиса на VPS (его ставит server/setup.sh).
 * Пакет: 'GLAG' + seq(uint32). Сервер возвращает его как есть.
 */
function probe(host, port, { count = 8, interval = 90, timeout = 700 } = {}) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const sentAt = new Map();
    const rtts = [];
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      try { sock.close(); } catch (_) { /* уже закрыт */ }
      resolve(summarize(rtts, count));
    };

    sock.on('error', finish);
    sock.on('message', (msg) => {
      if (msg.length < 8 || msg.toString('latin1', 0, 4) !== 'GLAG') return;
      const seq = msg.readUInt32BE(4);
      const t0 = sentAt.get(seq);
      if (t0 === undefined) return;
      sentAt.delete(seq);
      rtts.push(Number(process.hrtime.bigint() - t0) / 1e6);
    });

    let seq = 0;
    const timer = setInterval(() => {
      if (seq >= count) {
        clearInterval(timer);
        setTimeout(finish, timeout);
        return;
      }
      const buf = Buffer.alloc(8);
      buf.write('GLAG', 0, 'latin1');
      buf.writeUInt32BE(seq, 4);
      sentAt.set(seq, process.hrtime.bigint());
      seq++;
      sock.send(buf, port, host, (err) => { if (err) finish(); });
    }, interval);
  });
}

module.exports = { probe };
