const express = require('express');
const crypto = require('crypto');
const path = require('path');

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const workersState = new Map();

function createLaunchUrl(userId, action = 'start') {
  const secret = process.env.LAUNCH_SECRET || 'change_me_in_env';
  const exp = Math.floor(Date.now() / 1000) + 300; // valide 5 minutes
  const payload = `${userId}:${action}:${exp}`;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex')
    .slice(0, 16);

  const params = new URLSearchParams({
    user: userId,
    exp: String(exp),
    sig
  });

  return `mrgoda://${action}?${params.toString()}`;
}

app.get('/api/launch-url', (req, res) => {
  const action = req.query.action === 'stop' ? 'stop' : 'start';
  const rawUser = (req.query.user || 'testUser1').toString();
  const safeUser = /^[a-zA-Z0-9_-]{3,64}$/.test(rawUser) ? rawUser : 'testUser1';

  res.json({ url: createLaunchUrl(safeUser, action) });
});

app.post('/api/telemetry', (req, res) => {
  const { userId, status, threads, maxRamMb, hashrate, pid } = req.body || {};
  if (!userId || !/^[a-zA-Z0-9_-]{3,64}$/.test(userId)) {
    return res.status(400).json({ error: 'userId invalide' });
  }

  workersState.set(userId, {
    status: status === 'running' ? 'running' : 'stopped',
    threads: Number(threads) || 0,
    maxRamMb: Number(maxRamMb) || 0,
    hashrate: Number(hashrate) || 0,
    pid: Number(pid) || null,
    updatedAt: Date.now()
  });

  res.json({ ok: true });
});

app.get('/api/status', (req, res) => {
  const userId = (req.query.user || 'testUser1').toString();
  const state = workersState.get(userId);

  if (!state || Date.now() - state.updatedAt > 20000) {
    return res.json({ status: 'stopped', threads: 0, maxRamMb: 0, hashrate: 0 });
  }

  res.json(state);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Serveur actif sur http://localhost:${PORT}`);
});