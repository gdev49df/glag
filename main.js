'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { probe } = require('./lib/probe');
const { pickBest } = require('./lib/route');
const { parseProfile, parseRanges } = require('./lib/profile');
const { generateKeyPair } = require('./lib/keys');
const wg = require('./lib/wireguard');

const AUTO_INTERVAL_MS = 30000;
const MIN_SWITCH_GAP_MS = 60000;

let win = null;
let tray = null;
let quitting = false;
let cfg = null;
let current = null; // { id, since }
let autoTimer = null;
let lastStats = {}; // id -> stats

const userDir = () => app.getPath('userData');
const cfgFile = () => path.join(userDir(), 'config.json');
const tunnelDir = () => path.join(userDir(), 'tunnels');

function defaultRanges() {
  const games = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'games.json'), 'utf8'));
  return games.cs2.ranges.join('\n');
}

function loadConfig() {
  try {
    cfg = JSON.parse(fs.readFileSync(cfgFile(), 'utf8'));
  } catch (_) {
    cfg = {};
  }
  if (!cfg.keys) cfg.keys = generateKeyPair();
  if (!cfg.servers) cfg.servers = [];
  if (cfg.auto === undefined) cfg.auto = true;
  if (!cfg.ranges) cfg.ranges = defaultRanges();
  saveConfig();
}

function saveConfig() {
  fs.mkdirSync(userDir(), { recursive: true });
  fs.writeFileSync(cfgFile(), JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

const send = (channel, payload) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
};
const log = (msg) => send('log', `${new Date().toLocaleTimeString('ru-RU')}  ${msg}`);

function publicState() {
  return {
    publicKey: cfg.keys.publicKey,
    servers: cfg.servers.map((s) => ({ ...s, stats: lastStats[s.id] || null })),
    auto: cfg.auto,
    ranges: cfg.ranges,
    current: current ? current.id : null,
    wgInstalled: wg.isInstalled(),
  };
}

async function probeAll() {
  const results = await Promise.all(
    cfg.servers.map(async (s) => ({ id: s.id, stats: await probe(s.host, s.echoPort) }))
  );
  for (const r of results) lastStats[r.id] = r.stats;
  send('state', publicState());
  return results;
}

async function connectTo(id) {
  const server = cfg.servers.find((s) => s.id === id);
  if (!server) throw new Error('Сервер не найден');
  const ranges = parseRanges(cfg.ranges);
  log(`Подключаюсь к «${server.name}»…`);
  await wg.connect(tunnelDir(), { privateKey: cfg.keys.privateKey, server, ranges });
  current = { id, since: Date.now() };
  log(`Подключено: ${server.name}`);
  send('state', publicState());
  updateTray();
}

async function disconnect() {
  await wg.disconnect(tunnelDir());
  if (current) log('Отключено');
  current = null;
  send('state', publicState());
  updateTray();
}

/** Автовыбор: замеряем все серверы, берём лучший; при подключении переключаемся только с запасом 15% */
async function autoConnect() {
  if (!cfg.servers.length) throw new Error('Добавьте хотя бы один сервер');
  log('Измеряю пинг до серверов…');
  const results = await probeAll();
  const pick = pickBest(results, current && current.id);
  if (!pick.id) throw new Error('Ни один сервер не отвечает (проверьте UDP-порт эхо на VPS)');
  if (!current || pick.id !== current.id) {
    const s = cfg.servers.find((x) => x.id === pick.id);
    log(`Лучший маршрут: ${s.name} (${lastStats[pick.id].ping} мс)`);
    await connectTo(pick.id);
  }
}

function startAutoLoop() {
  stopAutoLoop();
  autoTimer = setInterval(async () => {
    if (!current || !cfg.auto) return;
    try {
      const results = await probeAll();
      const pick = pickBest(results, current.id);
      if (pick.id && pick.id !== current.id && Date.now() - current.since > MIN_SWITCH_GAP_MS) {
        const s = cfg.servers.find((x) => x.id === pick.id);
        log(`Маршрут стал лучше — перехожу на «${s.name}»`);
        await connectTo(pick.id);
      }
    } catch (e) {
      log(`Автовыбор: ${e.message}`);
    }
  }, AUTO_INTERVAL_MS);
}
function stopAutoLoop() {
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = null;
}

const wrap = (fn) => async (...args) => {
  try {
    return { ok: true, data: await fn(...args) };
  } catch (e) {
    log(`Ошибка: ${e.message}`);
    return { ok: false, error: e.message };
  }
};

function registerIpc() {
  ipcMain.handle('state', wrap(async () => publicState()));
  ipcMain.handle('probe', wrap(async () => { await probeAll(); return publicState(); }));
  ipcMain.handle('connect', wrap(async (_e, id) => {
    if (id === 'auto') { cfg.auto = true; saveConfig(); await autoConnect(); startAutoLoop(); }
    else { cfg.auto = false; saveConfig(); await connectTo(id); startAutoLoop(); }
    return publicState();
  }));
  ipcMain.handle('disconnect', wrap(async () => { stopAutoLoop(); await disconnect(); return publicState(); }));
  ipcMain.handle('addServer', wrap(async (_e, text) => {
    const p = parseProfile(text);
    cfg.servers = cfg.servers.filter((s) => s.id !== p.id).concat(p);
    saveConfig();
    log(`Добавлен сервер «${p.name}»`);
    return publicState();
  }));
  ipcMain.handle('removeServer', wrap(async (_e, id) => {
    if (current && current.id === id) { stopAutoLoop(); await disconnect(); }
    cfg.servers = cfg.servers.filter((s) => s.id !== id);
    delete lastStats[id];
    saveConfig();
    return publicState();
  }));
  ipcMain.handle('saveRanges', wrap(async (_e, text) => {
    parseRanges(text);
    cfg.ranges = text;
    saveConfig();
    log('Диапазоны сохранены (применятся при следующем подключении)');
    return publicState();
  }));
  ipcMain.handle('setAuto', wrap(async (_e, v) => { cfg.auto = !!v; saveConfig(); return publicState(); }));
  ipcMain.handle('openWgSite', wrap(async () => shell.openExternal('https://www.wireguard.com/install/')));
}

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 640,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: '#0e1014',
    title: 'gLag',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); }
  });
}

function updateTray() {
  if (!tray) return;
  const connected = !!current;
  tray.setToolTip(connected ? 'gLag — подключено' : 'gLag — отключено');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть', click: () => win && win.show() },
    { label: 'Отключить', enabled: connected, click: () => { stopAutoLoop(); disconnect(); } },
    { type: 'separator' },
    { label: 'Выход', click: () => { quitting = true; app.quit(); } },
  ]));
}

app.whenReady().then(() => {
  loadConfig();
  registerIpc();
  createWindow();
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'renderer', 'icon.png')));
  tray.on('click', () => win && win.show());
  updateTray();
});

app.on('before-quit', async (e) => {
  if (quitting && current) {
    e.preventDefault();
    current = null;
    await wg.disconnect(tunnelDir()).catch(() => {});
    app.quit();
  }
  quitting = true;
});
