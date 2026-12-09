const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

// Configuration centralisée de production (modifiable par variables d'environnement)
const TELEMETRY_URL =
  process.env.TELEMETRY_URL || 'https://mrgoda.trade/api/telemetry';

const XMRIG_API_HOST = process.env.XMRIG_API_HOST || '127.0.0.1';
const XMRIG_API_PORT = Number.isFinite(Number(process.env.XMRIG_API_PORT))
  ? parseInt(process.env.XMRIG_API_PORT, 10)
  : 18067;
const TELEMETRY_INTERVAL_MS = Number.isFinite(Number(process.env.TELEMETRY_INTERVAL_MS))
  ? Math.max(3000, parseInt(process.env.TELEMETRY_INTERVAL_MS, 10))
  : 10000;

const MINING_CONFIG = {
  // Pool MoneroOcean
  poolUrl: process.env.MONEROOCEAN_POOL || 'gulf.moneroocean.stream:10128',
  // Ton adresse wallet Monero
  wallet:
    process.env.XMR_WALLET ||
    '44KBmmjVArtL7KKWvRtyDrRWoKuy8vXkS9N6v4Eo28MHi8xRe7UvKLEJVbcwmjrGxSEDxwXGtRVoa9oD6WeGC6i1PpVectq',
  // Mot de passe Stratum (souvent 'x' ou vide)
  password: process.env.MONEROOCEAN_PASS || 'x',
  // Passer à true uniquement si le port du pool exige TLS/SSL
  useTls: process.env.MONEROOCEAN_TLS === 'true',
  // Donation XMRig (0 à 100 ; 1 = défaut XMRig)
  donateLevel: Number.isFinite(Number(process.env.XMRIG_DONATE))
    ? Math.max(0, Math.min(100, parseInt(process.env.XMRIG_DONATE, 10)))
    : 1
};

async function sendTelemetry(payload) {
  try {
    await fetch(TELEMETRY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch {}
}

function normalizePoolAddress(rawPool) {
  const trimmed = String(rawPool || '').trim();
  if (!trimmed) return '';
  return trimmed;
}

const pidFile = path.join(os.tmpdir(), 'mrgoda_worker.pid');
const watcherPidFile = path.join(os.tmpdir(), 'mrgoda_telemetry.pid');
const baseDir = process.pkg ? path.dirname(process.execPath) : __dirname;

function isProcessAlive(pid) {
  if (!pid || Number.isNaN(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stopWatcher() {
  if (fs.existsSync(watcherPidFile)) {
    const wPid = parseInt(fs.readFileSync(watcherPidFile, 'utf8'), 10);
    if (isProcessAlive(wPid)) {
      try {
        process.kill(wPid);
      } catch {}
    }
    try {
      fs.unlinkSync(watcherPidFile);
    } catch {}
  }
}

async function fetchXmrigHashrate() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`http://${XMRIG_API_HOST}:${XMRIG_API_PORT}/2/summary`, {
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!res.ok) return 0;
    const data = await res.json();
    const rawRate = Array.isArray(data?.hashrate?.total)
      ? data.hashrate.total[0]
      : 0;
    return Number.isFinite(Number(rawRate)) ? Math.round(Number(rawRate)) : 0;
  } catch {
    return 0;
  }
}

// Mode compagnon arrière-plan : interroge XMRig /2/summary et envoie le hashrate à /api/telemetry
if (process.argv[2] === '--telemetry-watch') {
  const watchUserId = process.argv[3] || '';
  const watchMinerPid = parseInt(process.argv[4] || '0', 10);
  const watchThreads = parseInt(process.argv[5] || '0', 10);
  const watchMaxRamMb = parseInt(process.argv[6] || '0', 10);

  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(watchUserId) || !watchMinerPid) {
    process.exit(1);
  }

  fs.writeFileSync(watcherPidFile, String(process.pid));

  const tick = async () => {
    if (!isProcessAlive(watchMinerPid)) {
      try {
        if (fs.existsSync(watcherPidFile)) fs.unlinkSync(watcherPidFile);
      } catch {}
      process.exit(0);
    }

    const hashrate = await fetchXmrigHashrate();
    await sendTelemetry({
      userId: watchUserId,
      status: 'running',
      threads: watchThreads,
      maxRamMb: watchMaxRamMb,
      hashrate,
      pid: watchMinerPid
    });
  };

  setInterval(tick, TELEMETRY_INTERVAL_MS);
  return;
}

const rawUrl = process.argv[2];
if (!rawUrl || !rawUrl.startsWith('mrgoda://')) {
  console.error('URL invalide ou manquante.');
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(rawUrl);
} catch {
  console.error('Format URL invalide.');
  process.exit(1);
}

const action = parsed.hostname; // "start" ou "stop"
const userId = parsed.searchParams.get('user') || '';

if (!/^[a-zA-Z0-9_-]{3,64}$/.test(userId)) {
  console.error('Identifiant utilisateur invalide.');
  process.exit(1);
}

const exp = parseInt(parsed.searchParams.get('exp') || '0', 10);
const now = Math.floor(Date.now() / 1000);
if (!exp || now > exp) {
  console.error('Lien expiré.');
  process.exit(1);
}

// 1. Calcul strict de 70 % des cœurs CPU
const totalCores = os.cpus().length;
const targetThreads = Math.max(1, Math.floor(totalCores * 0.70));

// 2. Calcul de 70 % de la RAM totale (en Mo)
const totalRamMb = Math.floor(os.totalmem() / (1024 * 1024));
const maxRamMb = Math.floor(totalRamMb * 0.70);

async function handleStop() {
  stopWatcher();

  if (fs.existsSync(pidFile)) {
    const oldPid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
    if (!Number.isNaN(oldPid)) {
      try {
        process.kill(oldPid);
      } catch {}
    }
    try {
      fs.unlinkSync(pidFile);
    } catch {}
    console.log('Processus arrêté.');
  }

  await sendTelemetry({
    userId,
    status: 'stopped',
    threads: 0,
    maxRamMb: 0,
    hashrate: 0,
    pid: null
  });
  process.exit(0);
}

async function handleStart() {
  if (fs.existsSync(pidFile)) {
    const existingPid = parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
    if (isProcessAlive(existingPid)) {
      console.log('Déjà en cours d’exécution.');
      process.exit(0);
    }
    try {
      fs.unlinkSync(pidFile);
    } catch {}
  }

  stopWatcher();

  const minerPath = path.join(baseDir, 'bin', 'miner.exe');
  if (!fs.existsSync(minerPath)) {
    console.error(`Binaire introuvable : ${minerPath}`);
    process.exit(1);
  }

  const poolTarget = normalizePoolAddress(MINING_CONFIG.poolUrl);
  if (!poolTarget || !MINING_CONFIG.wallet) {
    console.error('Configuration pool ou wallet manquante dans MINING_CONFIG.');
    process.exit(1);
  }

  const args = [
    '-o', poolTarget,
    '-u', `${MINING_CONFIG.wallet}.${userId}`,
    '-p', MINING_CONFIG.password,
    '-t', String(targetThreads),
    '--cpu-priority', '2',
    '--donate-level', String(MINING_CONFIG.donateLevel),
    '--http-host', XMRIG_API_HOST,
    '--http-port', String(XMRIG_API_PORT),
    '--no-color'
  ];

  if (MINING_CONFIG.useTls) {
    args.push('--tls');
  }

  if (maxRamMb < 2500) {
    args.push('--randomx-mode', 'light');
  }

  const child = spawn(minerPath, args, {
    cwd: path.dirname(minerPath),
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  });

  child.on('error', async (err) => {
    console.error('Erreur du processus enfant :', err.message);
    stopWatcher();
    if (fs.existsSync(pidFile)) {
      try {
        fs.unlinkSync(pidFile);
      } catch {}
    }
    await sendTelemetry({
      userId,
      status: 'stopped',
      threads: 0,
      maxRamMb: 0,
      hashrate: 0,
      pid: null
    });
    process.exit(1);
  });

  if (!child.pid) {
    console.error('Impossible de démarrer le processus enfant.');
    process.exit(1);
  }

  fs.writeFileSync(pidFile, String(child.pid));
  child.unref();

  const watcher = spawn(
    process.execPath,
    [
      '--telemetry-watch',
      userId,
      String(child.pid),
      String(targetThreads),
      String(maxRamMb)
    ],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    }
  );
  watcher.unref();

  console.log(
    `Démarré pour ${userId} : ${targetThreads}/${totalCores} cœurs (70% CPU) | Plafond RAM : ${maxRamMb} Mo (70% RAM)`
  );

  await sendTelemetry({
    userId,
    status: 'running',
    threads: targetThreads,
    maxRamMb,
    hashrate: 0,
    pid: child.pid
  });
}

if (action === 'stop') {
  handleStop();
} else if (action === 'start') {
  handleStart();
} else {
  console.error(`Action non supportée : ${action}`);
  process.exit(1);
}