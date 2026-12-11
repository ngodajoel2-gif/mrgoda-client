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

function isDirectProductLink(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const u = new URL(urlStr);
    if (!['http:', 'https:'].includes(u.protocol)) return false;
    const host = u.hostname.toLowerCase();
    if (host.includes('google.') || host.includes('bing.') || host.includes('yahoo.')) return false;
    return true;
  } catch {
    return false;
  }
}

function buildMerchantProductUrl(merchant, productName, itemUrl) {
  if (isDirectProductLink(itemUrl)) {
    return itemUrl;
  }

  const m = String(merchant || '').toLowerCase().trim();
  const q = encodeURIComponent(String(productName || '').trim());

  const knownRoutes = [
    { match: 'super c', url: `https://www.superc.ca/recherche?filter=${q}` },
    { match: 'maxi', url: `https://www.maxi.ca/search?search-bar=${q}` },
    { match: 'iga', url: `https://www.iga.net/fr/search?q=${q}` },
    { match: 'metro', url: `https://www.metro.ca/epicerie-en-ligne/recherche?filter=${q}` },
    { match: 'walmart', url: `https://www.walmart.ca/search?q=${q}` },
    { match: 'costco', url: `https://www.costco.ca/CatalogSearch?keyword=${q}` },
    { match: 'provigo', url: `https://www.provigo.ca/search?search-bar=${q}` },
    { match: 'jean coutu', url: `https://www.jeancoutu.com/recherche/?q=${q}` },
    { match: 'pharmaprix', url: `https://www.pharmaprix.ca/Shop/search?q=${q}` },
    { match: 'loblaws', url: `https://www.loblaws.ca/search?search-bar=${q}` },
    { match: 'no frills', url: `https://www.nofrills.ca/search?search-bar=${q}` },
    { match: 'sobeys', url: `https://www.sobeys.com/?s=${q}` },
    { match: 'safeway', url: `https://www.safeway.ca/search?q=${q}` },
    { match: 'target', url: `https://www.target.com/s?searchTerm=${q}` },
    { match: 'kroger', url: `https://www.kroger.com/search?query=${q}` }
  ];

  for (const route of knownRoutes) {
    if (m.includes(route.match)) {
      return route.url;
    }
  }

  const slugDomain = m
    .replace(/[^a-z0-9]+/g, '')
    .trim();

  if (slugDomain) {
    return `https://www.${slugDomain}.com/search?q=${q}`;
  }

  return `https://www.superc.ca/recherche?filter=${q}`;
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

  if (!locale) {
    const locationLabel = city || postal || 'ma region';
    return res.json({
      supportedDirect: false,
      region: locationLabel,
      count: 0,
      items: [],
      fallbackSearchUrl: `https://www.superc.ca/recherche?filter=${encodeURIComponent(q)}`,
      mapsSearchUrl: `https://www.openstreetmap.org/search?query=${encodeURIComponent(`supermarket ${locationLabel}`)}`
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

      const productUrl = buildMerchantProductUrl(merchant, name, it.item_url || it.url || '');

      items.push({
        name,
        merchant,
        promoPrice,
        regularPrice,
        numericPrice,
        validTo: it.valid_to ? String(it.valid_to).slice(0, 10) : '',
        image: it.clean_image_url || it.clipping_image_url || '',
        url: productUrl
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