/**
 * Built-in, clearly labeled local e-commerce sandbox (ShopSmart) for reliable
 * product discovery, search, filtering, and multi-product comparison tests
 * without external bot-protection / CAPTCHA gates.
 *
 * Served both over HTTP (/demo/shopsmart*) and directly inside Playwright route
 * interception for demo://shopsmart so SSRF rules stay 100% strict.
 */

export interface SandboxProduct {
  slug: string;
  sku: string;
  title: string;
  category: 'laptops' | 'beauty' | 'headphones';
  brand: string;
  priceInr: number;
  priceDisplay: string;
  rating: number;
  reviewCount: number;
  shortDesc: string;
  tags: string[];
  specs: Array<[string, string]>;
  reviews: Array<{ author: string; rating: number; date: string; text: string }>;
}

const SHOPSMART_PRODUCTS: SandboxProduct[] = [
  {
    slug: 'velvet-matte-nude-lipstick-warm-taupe',
    sku: 'BTY-LIP-101',
    title: 'Velvet Matte Nude Lipstick — Warm Taupe',
    category: 'beauty',
    brand: 'LumaHue',
    priceInr: 299,
    priceDisplay: '₹299',
    rating: 4.4,
    reviewCount: 312,
    shortDesc: 'Everyday wearable matte nude lipstick in warm taupe shade, smudge-resistant 8h hold.',
    tags: ['lipstick', 'nude', 'matte', 'taupe', 'warm', 'everyday', 'budget', 'affordable', 'beauty', 'makeup'],
    specs: [
      ['Shade', 'Warm Taupe (Nude 04)'],
      ['Finish', 'Soft Velvet Matte'],
      ['Net Weight', '3.8 g'],
      ['Wear Time', 'Up to 8 hours'],
      ['Skin Undertone', 'Warm & Neutral'],
      ['EMI Option', 'N/A under ₹3,000'],
    ],
    reviews: [
      { author: 'Priya S.', rating: 5, date: '2026-10-12', text: 'Great everyday nude shade for office wear and does not feel dry on lips.' },
      { author: 'Ananya M.', rating: 4, date: '2026-09-28', text: 'Color matches the swatch well. Needs a light touch-up after lunch.' },
    ],
  },
  {
    slug: 'soft-petal-satin-nude-lipstick-dusty-rose',
    sku: 'BTY-LIP-102',
    title: 'Soft Petal Satin Nude Lipstick — Dusty Rose',
    category: 'beauty',
    brand: 'Velora',
    priceInr: 389,
    priceDisplay: '₹389',
    rating: 4.6,
    reviewCount: 548,
    shortDesc: 'Hydrating satin nude lipstick with vitamin E, subtle dusty rose tone for daily wear.',
    tags: ['lipstick', 'nude', 'satin', 'rose', 'pink', 'hydrating', 'everyday', 'beauty', 'makeup'],
    specs: [
      ['Shade', 'Dusty Rose (Nude 09)'],
      ['Finish', 'Hydrating Satin'],
      ['Net Weight', '4.0 g'],
      ['Key Ingredient', 'Vitamin E & Jojoba Oil'],
      ['Skin Undertone', 'Cool, Neutral & Warm'],
    ],
    reviews: [
      { author: 'Meera R.', rating: 5, date: '2026-11-03', text: 'Smooth glide and comfortable for long days. My go-to nude lipstick under ₹400.' },
      { author: 'Kavya N.', rating: 4, date: '2026-10-19', text: 'Very flattering rose-nude tint, mild vanilla scent.' },
    ],
  },
  {
    slug: 'silk-creme-lipstick-honey-beige-nude',
    sku: 'BTY-LIP-103',
    title: 'Silk Crème Lipstick — Honey Beige Nude',
    category: 'beauty',
    brand: 'Solene',
    priceInr: 469,
    priceDisplay: '₹469',
    rating: 4.2,
    reviewCount: 194,
    shortDesc: 'Full-coverage creamy honey beige nude lipstick suited for medium to deep skin tones.',
    tags: ['lipstick', 'nude', 'beige', 'creme', 'cream', 'honey', 'beauty', 'makeup'],
    specs: [
      ['Shade', 'Honey Beige (Nude 12)'],
      ['Finish', 'Creamy Satin'],
      ['Net Weight', '4.2 g'],
      ['Coverage', 'Full in one swipe'],
      ['Transfer Proof', 'No (moisture-rich formula)'],
    ],
    reviews: [
      { author: 'Nisha T.', rating: 4, date: '2026-10-01', text: 'Nice warm beige color that does not wash out medium skin.' },
      { author: 'Divya P.', rating: 4, date: '2026-09-14', text: 'Pigmentation is strong, transfers slightly on coffee cups.' },
    ],
  },
  {
    slug: 'luxe-velvet-lip-tint-bare-caramel-nude',
    sku: 'BTY-LIP-104',
    title: 'Luxe Velvet Lip Tint — Bare Caramel Nude',
    category: 'beauty',
    brand: 'AuraHaus',
    priceInr: 649,
    priceDisplay: '₹649',
    rating: 4.7,
    reviewCount: 421,
    shortDesc: 'Long-wear weightless liquid nude lip tint with matte-blur finish and angled applicator.',
    tags: ['lipstick', 'nude', 'caramel', 'liquid', 'tint', 'matte', 'premium', 'beauty', 'makeup'],
    specs: [
      ['Shade', 'Bare Caramel (Nude 15)'],
      ['Finish', 'Blurred Liquid Matte'],
      ['Net Volume', '5.0 ml'],
      ['Wear Time', 'Up to 12 hours'],
    ],
    reviews: [
      { author: 'Rhea K.', rating: 5, date: '2026-11-11', text: 'Feels weightless and lasts through an entire workday.' },
    ],
  },
  {
    slug: 'crimson-velvet-matte-lipstick-classic-red',
    sku: 'BTY-LIP-105',
    title: 'Crimson Velvet Matte Lipstick — Classic Red',
    category: 'beauty',
    brand: 'LumaHue',
    priceInr: 329,
    priceDisplay: '₹329',
    rating: 4.3,
    reviewCount: 276,
    shortDesc: 'High-impact classic blue-red matte lipstick for evening occasions.',
    tags: ['lipstick', 'red', 'crimson', 'matte', 'beauty', 'makeup'],
    specs: [
      ['Shade', 'Classic Red (01)'],
      ['Finish', 'Matte'],
      ['Net Weight', '3.8 g'],
    ],
    reviews: [
      { author: 'Sana A.', rating: 4, date: '2026-09-20', text: 'Bold vibrant red with good staying power.' },
    ],
  },
  {
    slug: 'aceris-aspirebook-14-lite',
    sku: 'CMP-LAP-201',
    title: 'Aceris AspireBook 14 Lite (Core i3, 8GB, 512GB SSD)',
    category: 'laptops',
    brand: 'Aceris',
    priceInr: 38990,
    priceDisplay: '₹38,990',
    rating: 4.1,
    reviewCount: 186,
    shortDesc: '14" FHD IPS laptop, Intel Core i3-1215U, 8GB RAM, 512GB NVMe SSD, 9h battery, Windows 11 Home.',
    tags: ['laptop', 'laptops', 'notebook', 'computer', 'i3', '8gb', '512gb', 'ssd', 'student', 'budget', 'windows'],
    specs: [
      ['Display', '14.0" FHD IPS (1920 × 1080)'],
      ['Processor', 'Intel Core i3-1215U (6 cores)'],
      ['Memory', '8GB DDR4 RAM (upgradeable)'],
      ['Storage', '512GB PCIe NVMe SSD'],
      ['Battery Life', 'Up to 9 hours'],
      ['Weight', '1.48 kg'],
      ['OS', 'Windows 11 Home'],
    ],
    reviews: [
      { author: 'Rohan D.', rating: 4, date: '2026-10-25', text: 'Fast boot time for classes, docs, and browsing. Speakers are average.' },
      { author: 'Neha G.', rating: 4, date: '2026-09-30', text: 'Good budget laptop; keyboard feels comfortable for long typing sessions.' },
    ],
  },
  {
    slug: 'lenova-ideanote-15-pro',
    sku: 'CMP-LAP-202',
    title: 'Lenova IdeaNote 15 Pro (Ryzen 5, 16GB, 512GB SSD)',
    category: 'laptops',
    brand: 'Lenova',
    priceInr: 52490,
    priceDisplay: '₹52,490',
    rating: 4.5,
    reviewCount: 412,
    shortDesc: '15.6" FHD Anti-Glare laptop, Ryzen 5 7520U, 16GB RAM, 512GB SSD, backlit keyboard, 11h battery.',
    tags: ['laptop', 'laptops', 'notebook', 'computer', 'ryzen', '16gb', '512gb', 'ssd', 'work', 'study', 'windows'],
    specs: [
      ['Display', '15.6" FHD Anti-Glare (300 nits)'],
      ['Processor', 'AMD Ryzen 5 7520U'],
      ['Memory', '16GB LPDDR5 RAM'],
      ['Storage', '512GB NVMe SSD'],
      ['Battery Life', 'Up to 11 hours'],
      ['Weight', '1.62 kg'],
      ['Keyboard', 'Backlit with numeric pad'],
      ['OS', 'Windows 11 Home'],
    ],
    reviews: [
      { author: 'Arjun V.', rating: 5, date: '2026-11-08', text: '16GB RAM makes multitasking effortless. Best balance of price and specs.' },
      { author: 'Tanya B.', rating: 4, date: '2026-10-16', text: 'Display is crisp indoors and battery comfortably lasts a full day of lectures.' },
    ],
  },
  {
    slug: 'novatech-ultraslim-14',
    sku: 'CMP-LAP-203',
    title: 'NovaTech UltraSlim 14 (Core i5, 16GB, 1TB SSD)',
    category: 'laptops',
    brand: 'NovaTech',
    priceInr: 64990,
    priceDisplay: '₹64,990',
    rating: 4.6,
    reviewCount: 295,
    shortDesc: '14" 2.2K IPS aluminum ultrabook, Intel Core i5-1340P, 16GB RAM, 1TB SSD, 1.28 kg, 13h battery.',
    tags: ['laptop', 'laptops', 'notebook', 'ultrabook', 'computer', 'i5', '16gb', '1tb', 'ssd', 'lightweight', 'windows'],
    specs: [
      ['Display', '14.0" 2.2K IPS (100% sRGB)'],
      ['Processor', 'Intel Core i5-1340P (12 cores)'],
      ['Memory', '16GB LPDDR5 RAM'],
      ['Storage', '1TB PCIe Gen4 SSD'],
      ['Battery Life', 'Up to 13 hours'],
      ['Weight', '1.28 kg (aluminum chassis)'],
      ['OS', 'Windows 11 Home'],
    ],
    reviews: [
      { author: 'Siddharth P.', rating: 5, date: '2026-11-14', text: 'Very light for commuting and the 2.2K screen is noticeably sharper than 1080p.' },
      { author: 'Aisha L.', rating: 4, date: '2026-10-22', text: 'Runs quietly and fast. Only two USB-A ports, so keep a hub handy.' },
    ],
  },
  {
    slug: 'edubook-chromebook-14',
    sku: 'CMP-LAP-204',
    title: 'EduBook Chromebook 14 (Celeron, 4GB, 64GB eMMC)',
    category: 'laptops',
    brand: 'EduBook',
    priceInr: 24990,
    priceDisplay: '₹24,990',
    rating: 3.9,
    reviewCount: 94,
    shortDesc: '14" HD display Chromebook, Celeron N4500, 4GB RAM, 64GB eMMC, ChromeOS for web-based tasks.',
    tags: ['laptop', 'laptops', 'chromebook', 'budget', 'affordable', 'student', 'chromeos'],
    specs: [
      ['Display', '14.0" HD (1366 × 768)'],
      ['Processor', 'Intel Celeron N4500'],
      ['Memory', '4GB RAM'],
      ['Storage', '64GB eMMC'],
      ['OS', 'ChromeOS'],
    ],
    reviews: [
      { author: 'Vikram K.', rating: 4, date: '2026-09-10', text: 'Fine for Google Docs and YouTube, not meant for heavy desktop apps.' },
    ],
  },
  {
    slug: 'sonicwave-quietpods-anc',
    sku: 'AUD-HDP-301',
    title: 'SonicWave QuietPods ANC Earbuds',
    category: 'headphones',
    brand: 'SonicWave',
    priceInr: 2499,
    priceDisplay: '₹2,499',
    rating: 4.3,
    reviewCount: 630,
    shortDesc: 'Active noise cancelling wireless earbuds with 30h total playback and fast USB-C charging.',
    tags: ['headphones', 'earbuds', 'audio', 'wireless', 'anc', 'bluetooth'],
    specs: [
      ['Driver Size', '11 mm dynamic'],
      ['Battery', 'Up to 30h with case'],
      ['Noise Cancellation', 'Hybrid ANC'],
    ],
    reviews: [
      { author: 'Karan S.', rating: 4, date: '2026-10-05', text: 'Solid noise reduction on metro rides and clear call mic.' },
    ],
  },
  {
    slug: 'bassline-studio-wired-over-ear',
    sku: 'AUD-HDP-302',
    title: 'Bassline Studio Wired Over-Ear Headphones',
    category: 'headphones',
    brand: 'Bassline',
    priceInr: 1299,
    priceDisplay: '₹1,299',
    rating: 4.0,
    reviewCount: 145,
    shortDesc: 'Closed-back 40 mm wired over-ear headphones for lectures, editing, and casual listening.',
    tags: ['headphones', 'wired', 'audio', 'over-ear', 'studio', 'budget'],
    specs: [
      ['Driver Size', '40 mm'],
      ['Connector', '3.5 mm stereo jack'],
      ['Cable Length', '1.8 m'],
    ],
    reviews: [
      { author: 'Maya J.', rating: 4, date: '2026-09-18', text: 'Comfortable ear cushions and balanced sound for the price.' },
    ],
  },
];

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderCard(p: SandboxProduct): string {
  const starInt = Math.max(1, Math.min(5, Math.round(p.rating)));
  return `
    <article class="product-card" data-sku="${escapeHtml(p.sku)}">
      <div class="card-cat">${escapeHtml(p.brand)} · ${escapeHtml(p.category)}</div>
      <h3><a class="product-title" href="demo://shopsmart/product/${escapeHtml(p.slug)}" title="${escapeHtml(p.title)}">${escapeHtml(p.title)}</a></h3>
      <p class="card-desc">${escapeHtml(p.shortDesc)}</p>
      <div class="card-meta">
        <span class="price_color">${escapeHtml(p.priceDisplay)}</span>
        <span class="star-rating" data-rating="${p.rating.toFixed(1)}" aria-label="${p.rating.toFixed(1)} out of 5 stars">${'★'.repeat(starInt)}${'☆'.repeat(5 - starInt)} ${p.rating.toFixed(1)} out of 5</span>
        <span class="review-count">(${p.reviewCount} reviews)</span>
      </div>
      <div class="card-actions">
        <a class="btn-outline" href="demo://shopsmart/product/${escapeHtml(p.slug)}">View Details &amp; Reviews</a>
      </div>
    </article>
  `;
}

function filterProducts(query: string, category: string, maxPrice: number | null, sort: string): SandboxProduct[] {
  let list = [...SHOPSMART_PRODUCTS];
  if (category && category !== 'all') {
    list = list.filter((p) => p.category === category);
  }
  if (query.trim()) {
    const tokens = query
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !['find', 'me', 'a', 'an', 'the', 'under', 'below', 'in', 'colour', 'color', 'with', 'for', 'and', 'some'].includes(t));
    if (tokens.length > 0) {
      const scored = list
        .map((p) => {
          const hay = `${p.title} ${p.brand} ${p.category} ${p.shortDesc} ${p.tags.join(' ')}`.toLowerCase();
          const hits = tokens.filter((t) => hay.includes(t) || (t.endsWith('s') && hay.includes(t.slice(0, -1)))).length;
          return { p, hits };
        })
        .filter((x) => x.hits > 0)
        .sort((a, b) => b.hits - a.hits);
      const exactMatches = scored.filter((x) => x.hits === tokens.length);
      list = (exactMatches.length > 0 ? exactMatches : scored).map((x) => x.p);
    }
  }
  if (maxPrice !== null && Number.isFinite(maxPrice) && maxPrice > 0) {
    list = list.filter((p) => p.priceInr <= maxPrice);
  }
  if (sort === 'price_asc') list.sort((a, b) => a.priceInr - b.priceInr);
  else if (sort === 'rating_desc') list.sort((a, b) => b.rating - a.rating);
  return list;
}

function wrapLayout(title: string, bodyHtml: string, searchValue = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — ShopSmart Sandbox</title>
  <style>
    :root { --bg: #faf6f0; --card: #fffdf9; --ink: #261a13; --muted: #6f5848; --line: #dfd2c0; --accent: #3b281e; --gold: #9a7032; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.5; }
    .sandbox-banner { background: #f1e6d7; border-bottom: 1px solid #d5c1a8; color: #4a3324; padding: 7px 20px; font-size: 12px; text-align: center; }
    header { background: var(--card); border-bottom: 1px solid var(--line); padding: 14px 24px; display: flex; flex-wrap: wrap; align-items: center; gap: 16px; justify-content: space-between; }
    .brand { font-weight: 700; font-size: 18px; color: var(--ink); text-decoration: none; }
    form.search-bar { display: flex; flex: 1; max-width: 520px; gap: 8px; }
    form.search-bar input { flex: 1; padding: 9px 12px; border: 1px solid #cbb79d; border-radius: 8px; font-size: 14px; background: #fff; color: var(--ink); }
    form.search-bar button { padding: 9px 16px; border: none; border-radius: 8px; background: var(--accent); color: #faf6f0; font-size: 14px; cursor: pointer; }
    nav.cats { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13px; }
    nav.cats a { color: #4a3528; text-decoration: none; font-weight: 500; }
    nav.cats a:hover { color: var(--gold); text-decoration: underline; }
    main { max-width: 1080px; margin: 0 auto; padding: 24px 20px 48px; }
    .crumbs { font-size: 12px; color: var(--muted); margin-bottom: 12px; }
    .crumbs a { color: var(--muted); }
    h1 { font-size: 26px; margin: 0 0 8px; }
    .subtitle { color: var(--muted); margin: 0 0 20px; font-size: 14px; }
    .filter-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 18px; font-size: 12px; }
    .filter-row a { padding: 5px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--card); color: var(--ink); text-decoration: none; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 16px; }
    .product-card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 8px; }
    .card-cat { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    .product-card h3 { margin: 0; font-size: 15px; line-height: 1.35; }
    .product-title { color: var(--ink); text-decoration: none; }
    .product-title:hover { text-decoration: underline; color: var(--gold); }
    .card-desc { margin: 0; font-size: 13px; color: #544033; }
    .card-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; font-size: 13px; margin-top: auto; }
    .price_color { font-weight: 700; font-size: 16px; color: var(--ink); }
    .star-rating { color: var(--gold); font-size: 12px; font-weight: 600; }
    .review-count { color: var(--muted); font-size: 12px; }
    .btn-outline { display: inline-block; padding: 7px 12px; border: 1px solid #cbb79d; border-radius: 7px; font-size: 12px; color: var(--ink); text-decoration: none; background: #faf6f0; }
    .detail-box { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 24px; display: grid; gap: 18px; }
    table.specs { width: 100%; border-collapse: collapse; font-size: 13px; }
    table.specs th, table.specs td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); }
    table.specs th { width: 180px; color: var(--muted); font-weight: 500; }
    .review { border-top: 1px solid var(--line); padding-top: 12px; font-size: 13px; }
    .demo-cart-note { font-size: 12px; color: #7a5c46; background: #f4ece2; border: 1px solid #dfd2c0; padding: 10px 12px; border-radius: 8px; }
    footer { max-width: 1080px; margin: 0 auto; padding: 16px 20px 32px; font-size: 11px; color: #8c7665; border-top: 1px solid var(--line); }
  </style>
</head>
<body>
  <div class="sandbox-banner">
    <strong>ShopSmart Sandbox</strong> — Built-in synthetic e-commerce catalog for usability testing (not Amazon; no real checkout or CAPTCHA).
  </div>
  <header>
    <a class="brand" href="demo://shopsmart">ShopSmart</a>
    <form class="search-bar" role="search" method="get" action="demo://shopsmart/search">
      <label for="shopsmart-search" style="position:absolute;left:-9999px;">Search products</label>
      <input id="shopsmart-search" type="search" name="q" value="${escapeHtml(searchValue)}" placeholder="Search laptops, nude lipstick, headphones..." aria-label="Search products" />
      <button type="submit">Search</button>
    </form>
    <nav class="cats" aria-label="Categories">
      <a href="demo://shopsmart/category/laptops">Laptops</a>
      <a href="demo://shopsmart/category/beauty">Lipsticks &amp; Beauty</a>
      <a href="demo://shopsmart/category/headphones">Headphones</a>
      <a href="demo://shopsmart/products">All Products</a>
    </nav>
  </header>
  <main>${bodyHtml}</main>
  <footer>
    ShopSmart Sandbox · Synthetic test inventory for Synthetic User Lab heuristic research. Prices &amp; EMI notices are illustrative only.
  </footer>
</body>
</html>`;
}

export function renderShopSmartPage(rawPath: string): { status: number; contentType: string; body: string } {
  const safeUrl = new URL(rawPath.startsWith('/') ? `https://local${rawPath}` : `https://local/${rawPath}`);
  const pathname = safeUrl.pathname.replace(/\/+$/, '') || '/';
  const q = safeUrl.searchParams.get('q') || '';
  const sort = safeUrl.searchParams.get('sort') || '';
  const maxRaw = safeUrl.searchParams.get('maxPrice');
  const maxPrice = maxRaw ? Number(maxRaw) : null;

  // Product Detail Page
  if (pathname.startsWith('/product/')) {
    const slug = pathname.replace('/product/', '');
    const product = SHOPSMART_PRODUCTS.find((p) => p.slug === slug);
    if (!product) {
      return {
        status: 404,
        contentType: 'text/html; charset=utf-8',
        body: wrapLayout(
          'Product Not Found',
          `<h1>Product not found</h1><p class="subtitle">The requested sandbox item could not be located.</p><a class="btn-outline" href="demo://shopsmart/products">Browse All Products</a>`,
        ),
      };
    }
    const specsRows = product.specs
      .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
      .join('');
    const reviewsHtml = product.reviews
      .map(
        (r) => `<div class="review"><strong>${escapeHtml(r.author)}</strong> · <span class="star-rating">${r.rating} out of 5</span> · <span class="review-count">${escapeHtml(r.date)}</span><p style="margin:4px 0 0;">${escapeHtml(r.text)}</p></div>`,
      )
      .join('');
    const html = wrapLayout(
      product.title,
      `
      <nav class="crumbs"><a href="demo://shopsmart">Home</a> / <a href="demo://shopsmart/category/${escapeHtml(product.category)}">${escapeHtml(product.category)}</a> / ${escapeHtml(product.brand)}</nav>
      <div class="detail-box">
        <div>
          <p class="card-cat">SKU: ${escapeHtml(product.sku)} · ${escapeHtml(product.brand)}</p>
          <h1>${escapeHtml(product.title)}</h1>
          <p class="subtitle">${escapeHtml(product.shortDesc)}</p>
          <div class="card-meta" style="margin-top:8px;">
            <span class="price_color" style="font-size:24px;">${escapeHtml(product.priceDisplay)}</span>
            <span class="star-rating" data-rating="${product.rating.toFixed(1)}">${product.rating.toFixed(1)} out of 5</span>
            <span class="review-count">(${product.reviewCount} customer reviews)</span>
          </div>
        </div>
        <div class="demo-cart-note">Checkout &amp; cart actions are intentionally disabled in this usability sandbox. You can return to the catalog to compare another product.</div>
        <div>
          <h2 style="font-size:16px;margin:0 0 8px;">Specifications</h2>
          <table class="specs">${specsRows}</table>
        </div>
        <div>
          <h2 style="font-size:16px;margin:0 0 4px;">Customer Reviews (${product.reviewCount})</h2>
          ${reviewsHtml}
        </div>
        <div>
          <a class="btn-outline" href="demo://shopsmart/category/${escapeHtml(product.category)}">Back to ${escapeHtml(product.category)}</a>
        </div>
      </div>
      `,
      q,
    );
    return { status: 200, contentType: 'text/html; charset=utf-8', body: html };
  }

  // Search Page
  if (pathname === '/search') {
    const matches = filterProducts(q, 'all', maxPrice, sort);
    const body = `
      <nav class="crumbs"><a href="demo://shopsmart">Home</a> / Search</nav>
      <h1>Search results${q ? ` for "${escapeHtml(q)}"` : ''}</h1>
      <p class="subtitle">Showing ${matches.length} synthetic catalog item(s)${maxPrice ? ` priced up to ₹${maxPrice}` : ''}.</p>
      <div class="filter-row">
        <span>Quick sort:</span>
        <a href="demo://shopsmart/search?q=${encodeURIComponent(q)}&sort=price_asc">Price: Low to High</a>
        <a href="demo://shopsmart/search?q=${encodeURIComponent(q)}&sort=rating_desc">Highest Rated</a>
        <a href="demo://shopsmart/search?q=${encodeURIComponent(q)}&maxPrice=500">Under ₹500</a>
      </div>
      ${matches.length ? `<div class="grid">${matches.map(renderCard).join('')}</div>` : `<p class="subtitle">No matching items found. Try searching for "nude lipstick", "laptop", or "headphones".</p>`}
    `;
    return { status: 200, contentType: 'text/html; charset=utf-8', body: wrapLayout(`Search: ${q || 'Catalog'}`, body, q) };
  }

  // Category / All Products Pages
  if (pathname.startsWith('/category/') || pathname === '/products') {
    const category = pathname === '/products' ? 'all' : pathname.replace('/category/', '');
    const validCat = ['laptops', 'beauty', 'headphones', 'all'].includes(category) ? category : 'all';
    const matches = filterProducts('', validCat, maxPrice, sort);
    const labelMap: Record<string, string> = {
      all: 'All Products',
      laptops: 'Laptops',
      beauty: 'Lipsticks & Beauty',
      headphones: 'Headphones',
    };
    const body = `
      <nav class="crumbs"><a href="demo://shopsmart">Home</a> / ${escapeHtml(labelMap[validCat])}</nav>
      <h1>${escapeHtml(labelMap[validCat])}</h1>
      <p class="subtitle">${matches.length} product(s) available in the ShopSmart sandbox catalog. Compare specs and reviews directly without checkout or CAPTCHAs.</p>
      <div class="filter-row">
        <span>Sort:</span>
        <a href="demo://shopsmart${pathname}?sort=price_asc">Price: Low to High</a>
        <a href="demo://shopsmart${pathname}?sort=rating_desc">Highest Rated</a>
      </div>
      <div class="grid">${matches.map(renderCard).join('')}</div>
    `;
    return { status: 200, contentType: 'text/html; charset=utf-8', body: wrapLayout(labelMap[validCat], body) };
  }

  // Storefront Home
  const featured = [
    ...SHOPSMART_PRODUCTS.filter((p) => p.category === 'beauty').slice(0, 3),
    ...SHOPSMART_PRODUCTS.filter((p) => p.category === 'laptops').slice(0, 3),
  ];
  const homeBody = `
    <h1>ShopSmart E-Commerce Sandbox</h1>
    <p class="subtitle">Search for nude lipsticks, browse laptops to compare specs and customer reviews, or inspect product pages safely. All listings are synthetic test data created for usability research.</p>
    <div class="filter-row">
      <a href="demo://shopsmart/category/laptops">Browse Laptops (4)</a>
      <a href="demo://shopsmart/category/beauty">Browse Lipsticks &amp; Beauty (5)</a>
      <a href="demo://shopsmart/category/headphones">Browse Headphones (2)</a>
      <a href="demo://shopsmart/search?q=nude+lipstick&maxPrice=500">Nude Lipsticks Under ₹500</a>
    </div>
    <h2 style="font-size:18px;margin:18px 0 12px;">Featured Listings</h2>
    <div class="grid">${featured.map(renderCard).join('')}</div>
  `;
  return { status: 200, contentType: 'text/html; charset=utf-8', body: wrapLayout('Storefront Home', homeBody) };
}
