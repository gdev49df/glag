'use strict';
// Чистая логика оценки и выбора маршрута (без сети и Electron) — легко тестируется.

const round1 = (n) => Math.round(n * 10) / 10;

/** rtts — массив RTT (мс) полученных ответов, sent — сколько пакетов отправлено */
function summarize(rtts, sent) {
  const ok = rtts.length;
  if (!sent || !ok) return { ping: null, jitter: null, loss: 100 };
  const avg = rtts.reduce((a, b) => a + b, 0) / ok;
  let j = 0;
  for (let i = 1; i < ok; i++) j += Math.abs(rtts[i] - rtts[i - 1]);
  const jitter = ok > 1 ? j / (ok - 1) : 0;
  return {
    ping: round1(avg),
    jitter: round1(jitter),
    loss: round1(((sent - ok) / sent) * 100),
  };
}

/** Чем меньше — тем лучше. Потери и джиттер штрафуются сильнее, чем пинг. */
function score(s) {
  if (!s || s.ping == null) return Infinity;
  return s.ping + s.jitter * 2 + s.loss * 8;
}

/**
 * results: [{ id, stats }]
 * currentId: сервер, на котором сидим сейчас (или null)
 * margin: насколько новый должен быть лучше текущего, чтобы переключаться (гистерезис)
 */
function pickBest(results, currentId = null, margin = 0.15) {
  const scored = results
    .map((r) => ({ id: r.id, score: score(r.stats) }))
    .filter((r) => Number.isFinite(r.score))
    .sort((a, b) => a.score - b.score);
  if (!scored.length) return { id: null, reason: 'no-reachable' };
  const best = scored[0];
  if (currentId && currentId !== best.id) {
    const cur = scored.find((r) => r.id === currentId);
    if (cur && best.score > cur.score * (1 - margin)) {
      return { id: currentId, reason: 'keep-current' };
    }
  }
  return { id: best.id, reason: currentId === best.id ? 'same' : 'best' };
}

module.exports = { summarize, score, pickBest };
