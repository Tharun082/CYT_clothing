/* ==========================================================================
   CYT_clothing — Centralized Data, Original Artwork & Policy Content
   All artwork is original & trademark-safe. Pricing is computed dynamically.
   ========================================================================== */

window.CYT_DATA = (function () {
  const BASE_PRICE = 380;
  const MAX_PRICE = 650;
  const FREE_SHIPPING_THRESHOLD = 500;
  const STANDARD_SHIPPING_FEE = 40;
  const WHATSAPP_NUMBER = '918973068736';
  // Automatic actual WhatsApp image delivery (zero user taps):
  // Deploy this folder on Vercel with WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID env vars
  // and set this to '/api/send-whatsapp-order'. Leave '' to use mobile share / desktop copy.
  const WHATSAPP_API_ENDPOINT = '';
  // Optional alternative: Cloudinary unsigned upload (sends clickable image links in wa.me)
  const CLOUDINARY_CLOUD_NAME = '';
  const CLOUDINARY_UPLOAD_PRESET = '';
  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
  const MAX_LAYERS_PER_SIDE = 1; // 1 image per side (Front, Back, Chest)
  const RECOMMENDED_MIN_PX = 1000;

  const TEE_COLORS = [
    { name: 'Black', hex: '#121215', stroke: '#3f3f46', checkColor: '#D4FF00' },
    { name: 'White', hex: '#f4f4f5', stroke: '#d4d4d8', checkColor: '#09090b' },
    { name: 'Navy', hex: '#172554', stroke: '#1e3a8a', checkColor: '#D4FF00' },
    { name: 'Charcoal', hex: '#3f3f46', stroke: '#52525b', checkColor: '#D4FF00' },
    { name: 'Olive', hex: '#365314', stroke: '#4d7c0f', checkColor: '#D4FF00' },
    { name: 'Maroon', hex: '#4c0519', stroke: '#881337', checkColor: '#D4FF00' },
  ];

  const SIZES = [
    { label: 'S', chest: 96, length: 68, shoulder: 44, backWidth: 38 },
    { label: 'M', chest: 102, length: 71, shoulder: 46, backWidth: 40 },
    { label: 'L', chest: 108, length: 74, shoulder: 49, backWidth: 42 },
    { label: 'XL', chest: 114, length: 76, shoulder: 51, backWidth: 44 },
    { label: 'XXL', chest: 120, length: 78, shoulder: 53, backWidth: 45 },
  ];

  const PLACEMENTS = [
    { id: 'blank', label: 'Blank (No Print)', sub: 'Plain Heavyweight Tee', cost: 0, view: 'front', zones: [] },
    { id: 'chest', label: 'Small/Front', sub: '10–28 cm Front', cost: 70, view: 'front', zones: ['front'] },
    { id: 'back', label: 'Large / Back Print', sub: '42 cm Standard', cost: 150, view: 'back', zones: ['back'] },
    { id: 'combo', label: 'Front + Back Combo', sub: 'Both Sides Full', cost: 220, view: 'back', zones: ['front', 'back'] },
    { id: 'fullcombo', label: 'Front + Back + Chest', sub: 'All 3 Print Zones', cost: 270, view: 'chest', zones: ['front', 'back', 'chest'] },
  ];

  const FONT_OPTIONS = [
    { value: 'impact', label: 'Impact (Streetwear)', cssFamily: 'Anton, Impact, sans-serif' },
    { value: 'mono', label: 'JetBrains Mono', cssFamily: 'JetBrains Mono, ui-monospace, monospace' },
    { value: 'display', label: 'Space Grotesk', cssFamily: 'Space Grotesk, system-ui, sans-serif' },
    { value: 'sans', label: 'Inter Bold', cssFamily: 'Inter, system-ui, sans-serif' },
  ];

  // Original, trademark-safe streetwear vector graphics
  const PRESET_GRAPHICS = [
    {
      id: 'glitch',
      name: 'Glitch CYT',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180" width="180" height="180">
        <text x="87" y="98" text-anchor="middle" fill="#00F0FF" font-family="Anton, Impact, sans-serif" font-size="52" letter-spacing="3" opacity="0.8">CYT</text>
        <text x="93" y="98" text-anchor="middle" fill="#ff0055" font-family="Anton, Impact, sans-serif" font-size="52" letter-spacing="3" opacity="0.6">CYT</text>
        <text x="90" y="98" text-anchor="middle" fill="#ffffff" font-family="Anton, Impact, sans-serif" font-size="52" letter-spacing="3">CYT</text>
        <text x="90" y="128" text-anchor="middle" fill="#D4FF00" font-family="JetBrains Mono, monospace" font-size="11" letter-spacing="4">GLITCH.UNIT</text>
      </svg>`,
    },
    {
      id: 'cyber',
      name: 'Cyber Core',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180" width="180" height="180">
        <polygon points="90,18 158,56 158,124 90,162 22,124 22,56" fill="none" stroke="#00F0FF" stroke-width="4"/>
        <polygon points="90,34 142,64 142,116 90,146 38,116 38,64" fill="rgba(0,240,255,0.14)" stroke="#D4FF00" stroke-width="2"/>
        <circle cx="90" cy="90" r="22" fill="#D4FF00"/>
        <circle cx="90" cy="90" r="9" fill="#09090b"/>
      </svg>`,
    },
    {
      id: 'street',
      name: 'Volt Skull',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180" width="180" height="180">
        <circle cx="90" cy="84" r="52" fill="#18181b" stroke="#D4FF00" stroke-width="4"/>
        <circle cx="70" cy="78" r="10" fill="#D4FF00"/>
        <circle cx="110" cy="78" r="10" fill="#D4FF00"/>
        <path d="M74,112 L106,112 M82,112 L82,124 M90,112 L90,124 M98,112 L98,124" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
        <text x="90" y="158" text-anchor="middle" fill="#00F0FF" font-family="JetBrains Mono, monospace" font-size="11" letter-spacing="3">NO.MERCY</text>
      </svg>`,
    },
    {
      id: 'crest',
      name: 'Volt Crest',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180" width="180" height="180">
        <path d="M90,18 L148,40 L140,112 L90,160 L40,112 L32,40 Z" fill="#09090b" stroke="#D4FF00" stroke-width="4" stroke-linejoin="round"/>
        <path d="M90,32 L134,50 L127,104 L90,142 L53,104 L46,50 Z" fill="none" stroke="#00F0FF" stroke-width="2" stroke-dasharray="6 3"/>
        <path d="M98,48 L66,94 L88,94 L80,130 L114,82 L92,82 Z" fill="#D4FF00"/>
      </svg>`,
    },
    {
      id: 'eclipse',
      name: 'Neon Eclipse',
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180" width="180" height="180">
        <circle cx="90" cy="86" r="52" fill="#ff2a6d"/>
        <circle cx="102" cy="78" r="42" fill="#09090b"/>
        <line x1="28" y1="106" x2="152" y2="106" stroke="#D4FF00" stroke-width="3"/>
        <line x1="38" y1="118" x2="142" y2="118" stroke="#00F0FF" stroke-width="2"/>
        <line x1="52" y1="129" x2="128" y2="129" stroke="#ff2a6d" stroke-width="2"/>
        <text x="90" y="158" text-anchor="middle" fill="#f4f4f5" font-family="JetBrains Mono, monospace" font-size="11" letter-spacing="3">AFTER.HRS</text>
      </svg>`,
    },
    {
      id: 'none',
      name: 'No Graphic',
      svg: '',
    },
  ];

  // Unified catalog — Hero carousel pulls directly from the featured drops below
  // Explicit prices preserved exactly as given (BASE_PRICE ₹380 – MAX_PRICE ₹650)
  const GALLERY_ITEMS = [
    {
      id: 'drop-1',
      title: 'CYT Glitch Unit',
      category: 'Oversized Back Print',
      colorIdx: 0,
      placementId: 'back',
      presetId: 'glitch',
      text: 'WEAR.VISION',
      textColor: '#D4FF00',
      font: 'impact',
      price: 530,
      tint: 'radial-gradient(circle at 20% 20%, rgba(212,255,0,0.2), transparent 60%)',
      featured: true,
    },
    {
      id: 'drop-2',
      title: 'Cyber Core Tee',
      category: 'Limited Drop',
      colorIdx: 2,
      placementId: 'back',
      presetId: 'cyber',
      text: 'SYSTEM // 26',
      textColor: '#00F0FF',
      font: 'mono',
      price: 549,
      tint: 'radial-gradient(circle at 80% 25%, rgba(0,240,255,0.22), transparent 60%)',
      featured: true,
    },
    {
      id: 'drop-3',
      title: 'No Mercy Heavy',
      category: 'Streetwear',
      colorIdx: 3,
      placementId: 'back',
      presetId: 'street',
      text: 'NO.MERCY',
      textColor: '#D4FF00',
      font: 'impact',
      price: 530,
      tint: 'radial-gradient(circle at 25% 75%, rgba(212,255,0,0.16), transparent 60%)',
      featured: true,
    },
    {
      id: 'drop-4',
      title: 'Volt Crest Combo',
      category: 'Front + Back',
      colorIdx: 4,
      placementId: 'combo',
      presetId: 'crest',
      frontPresetId: 'crest',
      frontText: 'CYT.',
      text: 'STAY UNREAL',
      textColor: '#D4FF00',
      font: 'impact',
      price: 600,
      tint: 'radial-gradient(circle at 75% 20%, rgba(163,230,53,0.2), transparent 60%)',
      featured: true,
    },
    {
      id: 'drop-5',
      title: 'Neon Eclipse Drop',
      category: 'After Hours Series',
      colorIdx: 5,
      placementId: 'back',
      presetId: 'eclipse',
      text: 'AFTER.HRS',
      textColor: '#ff2a6d',
      font: 'mono',
      price: 530,
      tint: 'radial-gradient(circle at 50% 20%, rgba(255,42,109,0.24), transparent 60%)',
      featured: true,
    },
    {
      id: 'drop-6',
      title: 'Minimal Volt Chest',
      category: 'Essential',
      colorIdx: 1,
      placementId: 'chest',
      presetId: 'crest',
      text: '',
      textColor: '#09090b',
      font: 'display',
      price: 450,
      tint: '',
      featured: false,
    },
    {
      id: 'drop-7',
      title: 'Blank Heavyweight',
      category: 'Base T Shirt',
      colorIdx: 0,
      placementId: 'blank',
      presetId: 'none',
      text: '',
      textColor: '#D4FF00',
      font: 'impact',
      price: 380,
      tint: '',
      featured: false,
    },
  ];

  const POLICIES = {
    shipping: {
      title: 'Shipping & Delivery',
      html: `
        <p>Every custom DTF t shirt is printed and heat-pressed in-house before dispatch.</p>
        <h4>Processing Time</h4>
        <ul>
          <li>Orders dispatch within <strong>24–48 business hours</strong> after confirmation.</li>
          <li>Bulk/college fest orders may take 3–5 business days.</li>
        </ul>
        <h4>Shipping Rates (India)</h4>
        <ul>
          <li><strong>Free standard shipping</strong> on orders of ₹${FREE_SHIPPING_THRESHOLD.toLocaleString('en-IN')} or above.</li>
          <li>Flat <strong>₹${STANDARD_SHIPPING_FEE}</strong> shipping fee for orders below ₹${FREE_SHIPPING_THRESHOLD.toLocaleString('en-IN')}.</li>
          <li>Typical delivery: 3–6 business days depending on PIN code.</li>
        </ul>
      `,
    },
    returns: {
      title: 'Returns & Exchanges',
      html: `
        <p>Because custom prints are made to order, we handle returns with fairness and clarity.</p>
        <h4>Eligible for Free Replacement</h4>
        <ul>
          <li>Damaged items, misprints, wrong size, or wrong color shipped.</li>
          <li>Report within <strong>48 hours of delivery</strong> on WhatsApp with clear photos.</li>
        </ul>
        <h4>Not Eligible</h4>
        <ul>
          <li>Custom-uploaded artwork or text typos approved by the customer.</li>
          <li>Size exchanges on personalized tees (please check the cm size guide carefully before ordering).</li>
        </ul>
      `,
    },
    care: {
      title: 'DTF Wash Care Guide',
      html: `
        <p>Follow these simple steps to maximize your 50+ wash print life:</p>
        <ul>
          <li>Turn the t shirt <strong>inside out</strong> before washing and drying.</li>
          <li>Machine wash cold (≤ 30°C) with mild detergent; avoid bleach.</li>
          <li>Do not tumble dry on high heat — line dry in shade.</li>
          <li>Never iron directly on the DTF print; iron from the reverse side if needed.</li>
        </ul>
      `,
    },
    privacy: {
      title: 'Privacy & Terms',
      html: `
        <h4>Your Data & Artwork</h4>
        <ul>
          <li>Your customizer draft and cart are stored locally in your browser (<code>localStorage</code>) and never uploaded to third-party servers by this website.</li>
          <li>When you choose to order via WhatsApp or email, you share your order summary directly with CYT_clothing.</li>
        </ul>
        <h4>Artwork Responsibility</h4>
        <ul>
          <li>Customers uploading graphics confirm they own the rights or have permission to print that artwork.</li>
        </ul>
      `,
    },
  };

  function getPlacement(id) {
    return PLACEMENTS.find(p => p.id === id) || PLACEMENTS[0];
  }

  function getItemPrice(placementId) {
    const p = getPlacement(placementId);
    return Math.min(MAX_PRICE, Math.max(BASE_PRICE, BASE_PRICE + p.cost));
  }

  return {
    BASE_PRICE,
    MAX_PRICE,
    FREE_SHIPPING_THRESHOLD,
    STANDARD_SHIPPING_FEE,
    WHATSAPP_NUMBER,
    WHATSAPP_API_ENDPOINT,
    CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_UPLOAD_PRESET,
    MAX_UPLOAD_BYTES,
    MAX_LAYERS_PER_SIDE,
    RECOMMENDED_MIN_PX,
    TEE_COLORS,
    SIZES,
    PLACEMENTS,
    FONT_OPTIONS,
    PRESET_GRAPHICS,
    GALLERY_ITEMS,
    POLICIES,
    getPlacement,
    getItemPrice,
  };
})();
