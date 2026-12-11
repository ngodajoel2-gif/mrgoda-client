const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

const storeAddressCache = new Map();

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

function formatPrice(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return `${val.toFixed(2).replace('.', ',')} $`;
  }
  const s = String(val).trim();
  if (!s) return '';
  return /\$/i.test(s) ? s : `${s} $`;
}

function parsePriceValue(rawPrice) {
  if (typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0) return rawPrice;
  const match = String(rawPrice || '').replace(',', '.').match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return Number.POSITIVE_INFINITY;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : Number.POSITIVE_INFINITY;
}

async function getAreaCoords(postal, city) {
  const queryText = [postal, city].filter(Boolean).join(' ').trim() || 'H2X1Y4';
  const cacheKey = `coords:${queryText.toLowerCase()}`;
  if (storeAddressCache.has(cacheKey)) return storeAddressCache.get(cacheKey);

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(queryText)}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': 'MRGODA-Express/1.0 (contact@mrgoda.trade)' }
    });
    if (!r.ok) return null;
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) return null;
    const coords = {
      lat: Number(rows[0].lat),
      lon: Number(rows[0].lon),
      label: rows[0].display_name || queryText
    };
    if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lon)) return null;
    storeAddressCache.set(cacheKey, coords);
    return coords;
  } catch {
    return null;
  }
}

async function findNearbyStores(lat, lon) {
  const cacheKey = `stores:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  if (storeAddressCache.has(cacheKey)) return storeAddressCache.get(cacheKey);

  const query = `
[out:json][timeout:12];
(
  node["shop"="supermarket"](around:8000,${lat},${lon});
  way["shop"="supermarket"](around:8000,${lat},${lon});
  node["shop"="convenience"](around:5000,${lat},${lon});
);
out center tags 80;
`.trim();

  try {
    const r = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'MRGODA-Express/1.0 (contact@mrgoda.trade)'
      },
      body: `data=${encodeURIComponent(query)}`
    });
    if (!r.ok) return [];
    const data = await r.json();
    const stores = [];

    for (const el of (data.elements || [])) {
      const tags = el.tags || {};
      const name = (tags.name || tags.brand || '').trim();
      const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim();
      const locality = (tags['addr:city'] || tags['addr:suburb'] || '').trim();
      const postcode = (tags['addr:postcode'] || '').trim();
      const address = [street, locality, postcode].filter(Boolean).join(', ');
      if (name && address) {
        stores.push({ name: name.toLowerCase(), address });
      }
    }

    storeAddressCache.set(cacheKey, stores);
    return stores;
  } catch {
    return [];
  }
}

function resolveMerchantAddress(merchant, stores, fallbackCity, fallbackPostal) {
  const m = String(merchant || '').toLowerCase().trim();
  if (m && Array.isArray(stores) && stores.length) {
    const tokens = m.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const hit = stores.find((s) => {
      if (s.name.includes(m) || m.includes(s.name)) return true;
      return tokens.some((tok) => s.name.includes(tok));
    });
    if (hit) return hit.address;
  }
  const zone = [fallbackCity, fallbackPostal].filter(Boolean).join(', ');
  return zone ? `Succursale locale — ${zone}` : 'Adresse en magasin';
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
      headers: { 'User-Agent': 'MRGODA-Express/1.0 (contact@mrgoda.trade)' }
    });
    if (!r.ok) throw new Error('Geocode indisponible');
    const data = await r.json();
    const addr = data.address || {};
    res.json({
      city: addr.city || addr.town || addr.village || addr.county || 'Votre zone',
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
  const q = String(req.query.q || 'poulet').trim().slice(0, 60);
  const locale = detectLocale(postal, country);

  const coords = await getAreaCoords(postal, city);
  const nearbyStores = coords ? await findNearbyStores(coords.lat, coords.lon) : [];

  if (!locale) {
    const locationLabel = city || postal || 'ma region';
    return res.json({
      supportedDirect: false,
      region: locationLabel,
      count: 0,
      items: []
    });
  }

  try {
    const url = `https://backflipp.wishabi.com/flipp/items/search?locale=${locale}&postal_code=${encodeURIComponent(postal)}&q=${encodeURIComponent(q)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Flux indisponible');
    const data = await r.json();

    const seen = new Set();
    const items = [];

    for (const it of (data.items || [])) {
      const name = it.name || 'Article en promotion';
      const merchant = it.merchant_name || 'Supermarche';

      const promoRaw = it.current_price ?? it.pre_price_text ?? '';
      const promoPrice = formatPrice(promoRaw) || 'En rabais';
      const numericPrice = parsePriceValue(promoRaw);

      const rawRegular = it.orig_price ?? it.original_price ?? it.was_price ?? it.regular_price ?? it.post_price_text ?? '';
      const regularNumeric = parsePriceValue(rawRegular);
      let regularPrice = formatPrice(rawRegular);

      if (regularPrice && Number.isFinite(numericPrice) && Number.isFinite(regularNumeric) && regularNumeric <= numericPrice) {
        regularPrice = '';
      }

      const key = `${merchant}-${name}-${promoPrice}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const address = resolveMerchantAddress(merchant, nearbyStores, city, postal);

      items.push({
        name,
        merchant,
        address,
        promoPrice,
        regularPrice,
        numericPrice,
        validTo: it.valid_to ? String(it.valid_to).slice(0, 10) : '',
        image: it.clean_image_url || it.clipping_image_url || ''
      });
    }

    items.sort((a, b) => a.numericPrice - b.numericPrice);
    const trimmed = items.slice(0, 40);

    res.json({
      supportedDirect: true,
      postal,
      query: q,
      cheapest: trimmed[0] || null,
      count: trimmed.length,
      items: trimmed
    });
  } catch {
    res.status(502).json({ error: 'Erreur lors de la recherche', items: [] });
  }
});

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Comparateur express actif sur le port ${PORT}`);
});