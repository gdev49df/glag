'use strict';
const $ = (id) => document.getElementById(id);
let state = null;
let busy = false;

const pingClass = (p) => (p == null ? '' : p < 40 ? 'good' : p < 90 ? 'mid' : 'bad');

function bestId(servers) {
  let best = null;
  for (const s of servers) {
    const st = s.stats;
    if (!st || st.ping == null) continue;
    const sc = st.ping + st.jitter * 2 + st.loss * 8;
    if (!best || sc < best.sc) best = { id: s.id, sc };
  }
  return best && best.id;
}

function render() {
  if (!state) return;
  const connected = !!state.current;
  $('dot').classList.toggle('on', connected);
  const cur = state.servers.find((s) => s.id === state.current);
  $('status').textContent = connected ? `Подключено · ${cur ? cur.name : ''}` : 'Отключено';
  $('wgWarn').classList.toggle('hidden', state.wgInstalled);
  $('empty').classList.toggle('hidden', state.servers.length > 0);
  $('auto').checked = state.auto;
  $('pub').value = state.publicKey;
  if (document.activeElement !== $('ranges')) $('ranges').value = state.ranges;

  const main = $('main');
  main.textContent = connected ? 'Отключить' : 'Подключить';
  main.classList.toggle('on', connected);
  main.disabled = busy;

  const best = bestId(state.servers);
  const list = $('list');
  list.textContent = '';
  for (const s of state.servers) {
    const st = s.stats;
    const card = document.createElement('div');
    card.className = 'card' + (s.id === state.current ? ' active' : '') + (s.id === best ? ' best' : '');
    card.addEventListener('click', () => connectTo(s.id));

    const left = document.createElement('div');
    const name = document.createElement('div'); name.className = 'name'; name.textContent = s.name;
    const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = s.host;
    left.append(name, sub);

    const right = document.createElement('div');
    const ping = document.createElement('div');
    ping.className = 'ping ' + (st ? pingClass(st.ping) : '');
    ping.textContent = st ? (st.ping == null ? '—' : `${st.ping} мс`) : '…';
    const met = document.createElement('div'); met.className = 'metrics';
    met.textContent = st ? `джиттер ${st.jitter ?? '—'} · потери ${st.loss}%` : 'не измерено';
    right.append(ping, met);

    const x = document.createElement('button'); x.className = 'x'; x.textContent = '✕'; x.title = 'Удалить';
    x.addEventListener('click', async (e) => { e.stopPropagation(); await call(window.glag.removeServer(s.id)); });

    card.append(left, right, x);
    list.append(card);
  }
}

async function call(promise) {
  busy = true; render();
  try {
    const r = await promise;
    if (r.ok) state = r.data;
  } finally {
    busy = false; render();
  }
}

const connectTo = (id) => (busy ? null : call(window.glag.connect(id)));

$('main').addEventListener('click', () => {
  if (busy || !state) return;
  if (state.current) call(window.glag.disconnect());
  else call(window.glag.connect(state.auto ? 'auto' : (bestId(state.servers) || (state.servers[0] && state.servers[0].id) || 'auto')));
});
$('refresh').addEventListener('click', () => !busy && call(window.glag.probe()));
$('auto').addEventListener('change', (e) => call(window.glag.setAuto(e.target.checked)));
$('addBtn').addEventListener('click', () => { $('profile').value = ''; $('dlg').showModal(); });
$('dlg').addEventListener('close', async () => {
  if ($('dlg').returnValue === 'ok' && $('profile').value.trim()) {
    await call(window.glag.addServer($('profile').value));
    call(window.glag.probe());
  }
});
$('saveRanges').addEventListener('click', () => call(window.glag.saveRanges($('ranges').value)));
$('copyKey').addEventListener('click', () => { $('pub').select(); document.execCommand('copy'); });
$('wgInstall').addEventListener('click', () => window.glag.openWgSite());

window.glag.onState((s) => { state = s; render(); });
window.glag.onLog((m) => { const l = $('log'); l.textContent += m + '\n'; l.scrollTop = l.scrollHeight; });

window.glag.state().then(async (r) => {
  if (r.ok) { state = r.data; render(); if (state.servers.length) call(window.glag.probe()); }
});
