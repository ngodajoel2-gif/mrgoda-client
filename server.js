const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/reverse-geo', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: 'Coordonnees invalides' });
  }
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': 'MRGODA-Promos/1.0 (contact@mrgoda.trade)' }
    });
    if (!r.ok) throw new Error('Geocode indisponible');
    const data = await r.json();
    const addr = data.address || {};
    res.json({
      city: addr.city || addr.town || addr.village || addr.county || 'Votre zone',
      postcode: (addr.postcode || '').replace(/\s+/g, '')
    });
  } catch {
    res.status(502).json({ error: 'Erreur de geolocalisation' });
  }
});

app.get('/api/promos', async (req, res) => {
  const postal = String(req.query.postal || 'H2X1Y4').replace(/\s+/g, '').slice(0, 10);
  const q = String(req.query.q || 'epicerie').trim().slice(0, 60);
  try {
    const url = `https://backflipp.wishabi.com/flipp/items/search?locale=fr-ca&postal_code=${encodeURIComponent(postal)}&q=${encodeURIComponent(q)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Flux promos indisponible');
    const data = await r.json();
    const items = (data.items || []).slice(0, 30).map((it) => ({
      name: it.name || 'Article en promotion',
      merchant: it.merchant_name || 'Supermarche',
      price: it.current_price ? `${it.current_price} $` : (it.pre_price_text || 'En circulaire'),
      validTo: it.valid_to ? String(it.valid_to).slice(0, 10) : '',
      image: it.clean_image_url || it.clipping_image_url || ''
    }));
    res.json({ postal, query: q, count: items.length, items });
  } catch {
    res.status(502).json({ error: 'Impossible de charger les promotions', items: [] });
  }
});

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Serveur en ligne sur le port ${PORT}`);
});