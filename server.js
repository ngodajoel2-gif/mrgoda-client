const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.status(200).json({ ok: true });
});

function detectLocale(postal, countryCode) {
  const cc = (countryCode || '').toUpperCase();
  if (cc === 'US' || /^\d{5}(-\d{4})?$/.test(postal)) return 'en-us';
  if (cc === 'CA' || /^[A-Z]\d[A-Z]\d[A-Z]\d$/i.test(postal)) {
    return /^[GHJ]/i.test(postal) ? 'fr-ca' : 'en-ca';
  }
  return null;
}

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
      city: addr.city || addr.town || addr.village || addr.county || 'Votre ville',
      postcode: (addr.postcode || '').replace(/\s+/g, ''),
      country: (addr.country_code || '').toUpperCase()
    });
  } catch {
    res.status(502).json({ error: 'Erreur de geolocalisation' });
  }
});

app.get('/api/promos', async (req, res) => {
  const postal = String(req.query.postal || 'H2X1Y4').replace(/\s+/g, '').slice(0, 12);
  const city = String(req.query.city || '').trim().slice(0, 60);
  const country = String(req.query.country || '').trim().toUpperCase().slice(0, 4);
  const rawQ = String(req.query.q || '').trim().slice(0, 60);
  const locale = detectLocale(postal, country);

  if (!locale) {
    const locationLabel = city || postal || 'ma region';
    const searchTerm = rawQ || 'promotions supermarche circulaire';
    return res.json({
      supportedDirect: false,
      region: locationLabel,
      count: 0,
      items: [],
      fallbackSearchUrl: `https://www.google.com/search?q=${encodeURIComponent(`${searchTerm} ${locationLabel}`)}`,
      mapsSearchUrl: `https://www.google.com/maps/search/${encodeURIComponent(`supermarche ${locationLabel}`)}`
    });
  }

  const queries = rawQ && rawQ.toLowerCase() !== 'epicerie'
    ? [rawQ]
    : (locale === 'fr-ca'
        ? ['poulet', 'fruits', 'lait', 'pain', 'boeuf', 'fromage']
        : ['chicken', 'fruit', 'milk', 'bread', 'beef', 'cheese']);

  try {
    const responses = await Promise.all(
      queries.map(async (term) => {
        const url = `https://backflipp.wishabi.com/flipp/items/search?locale=${locale}&postal_code=${encodeURIComponent(postal)}&q=${encodeURIComponent(term)}`;
        const r = await fetch(url);
        if (!r.ok) return [];
        const data = await r.json();
        return (data.items || []).slice(0, 25);
      })
    );

    const seen = new Set();
    const items = [];
    for (const batch of responses) {
      for (const it of batch) {
        const key = `${it.merchant_name}-${it.name}-${it.current_price}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const directUrl = it.item_url
          || (it.flyer_id && it.id
              ? `https://flipp.com/item/${encodeURIComponent(it.id)}-${encodeURIComponent(it.name || 'promo')}`
              : `https://www.google.com/search?q=${encodeURIComponent(`${it.merchant_name || ''} ${it.name || ''} circulaire`)}`);

        items.push({
          name: it.name || 'Article en promotion',
          merchant: it.merchant_name || 'Supermarche',
          price: it.current_price ? `${it.current_price} $` : (it.pre_price_text || 'En circulaire'),
          validTo: it.valid_to ? String(it.valid_to).slice(0, 10) : '',
          image: it.clean_image_url || it.clipping_image_url || '',
          url: directUrl
        });
      }
    }

    res.json({ supportedDirect: true, postal, locale, count: items.length, items: items.slice(0, 120) });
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