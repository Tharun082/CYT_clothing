/* ==========================================================================
   CYT_clothing — Application Logic
   Modular, XSS-safe, offline-ready studio + validated WhatsApp checkout.
   ========================================================================== */

(function () {
  const D = window.CYT_DATA;
  const CART_STORAGE_KEY = 'cyt_clothing_cart_v2';
  const STUDIO_STORAGE_KEY = 'cyt_clothing_studio_v2';

  // ---- Helpers ----
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(amount) {
    return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
  }

  function formatBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function safeOpenExternal(url) {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function getFontLabel(fontKey) {
    const found = D.FONT_OPTIONS.find(f => f.value === fontKey);
    return found ? found.label : fontKey;
  }

  function getFontCssFamily(fontKey) {
    const found = D.FONT_OPTIONS.find(f => f.value === fontKey);
    return found ? found.cssFamily : 'Inter, system-ui, sans-serif';
  }

  function getShippingCost(subtotal) {
    if (subtotal <= 0) return 0;
    return subtotal < D.FREE_SHIPPING_THRESHOLD ? D.STANDARD_SHIPPING_FEE : 0;
  }

  function getShippingLabel(subtotal) {
    if (subtotal <= 0) return '—';
    const cost = getShippingCost(subtotal);
    return cost === 0 ? 'FREE' : formatINR(cost);
  }

  function getTeeBodyPath() {
    return 'M115,38 L52,72 L10,148 L72,186 L96,144 L96,386 Q200,400 304,386 L304,144 L328,186 L390,148 L348,72 L285,38 Q200,66 115,38 Z';
  }

  // ---- Studio State (Front / Back / Chest) ----
  let layerSeq = 1;
  function createLayer(overrides = {}) {
    return {
      id: `layer-${Date.now()}-${layerSeq++}`,
      type: 'preset', // 'preset' | 'upload'
      presetId: 'none',
      dataUrl: null,
      name: '',
      width: 0,
      height: 0,
      sizeBytes: 0,
      scale: 95,
      posX: 0,
      posY: 0,
      ...overrides,
    };
  }

  function defaultSideDesign(initialLayers = []) {
    const layers = initialLayers.filter(Boolean);
    return {
      layers,
      activeLayerId: layers.length > 0 ? layers[layers.length - 1].id : null,
    };
  }

  const state = {
    view: 'back',
    colorIdx: 0,
    size: 'L',
    placementId: 'back',
    designs: {
      front: defaultSideDesign([createLayer({ type: 'preset', presetId: 'glitch', scale: 88, posX: 0, posY: -10 })]),
      back: defaultSideDesign([createLayer({ type: 'preset', presetId: 'glitch', scale: 95, posX: 0, posY: -10 })]),
      chest: defaultSideDesign([createLayer({ type: 'preset', presetId: 'crest', scale: 46, posX: 48, posY: -54 })]),
    },
  };

  let cart = [];
  let pendingWaSendAfterUpload = false;
  let pendingSlotIndex = null;
  const waUploadSlots = [null, null, null]; // 3 dedicated WhatsApp upload slots: Front, Back, Chest
  let activeWaSlotIdx = 0;
  const originalUploads = new Map(); // itemId -> [{ zone, name, dataUrl }] (session-only)
  let currentOrderSheet = { blob: null, dataUrl: '', filename: 'CYT-order.png', message: '', orderRef: '' };
  let lastTriggerEl = null;
  let activeModalId = null;

  // ---- LocalStorage Persistence ----
  function loadPersistedState() {
    try {
      const savedCart = localStorage.getItem(CART_STORAGE_KEY);
      if (savedCart) {
        const parsed = JSON.parse(savedCart);
        if (Array.isArray(parsed)) cart = parsed;
      }
    } catch {
      cart = [];
    }

    try {
      const savedStudio = localStorage.getItem(STUDIO_STORAGE_KEY);
      if (savedStudio) {
        const parsed = JSON.parse(savedStudio);
        if (parsed && typeof parsed === 'object') {
          if (['front', 'back', 'chest'].includes(parsed.view)) state.view = parsed.view;
          if (Number.isInteger(parsed.colorIdx) && D.TEE_COLORS[parsed.colorIdx]) state.colorIdx = parsed.colorIdx;
          if (D.SIZES.some(s => s.label === parsed.size)) state.size = parsed.size;
          if (D.PLACEMENTS.some(p => p.id === parsed.placementId)) state.placementId = parsed.placementId;
          ['front', 'back', 'chest'].forEach(zone => {
            const savedZone = parsed.designs && parsed.designs[zone];
            if (!savedZone) return;
            if (Array.isArray(savedZone.layers)) {
              const restored = savedZone.layers
                .filter(l => l && l.type === 'preset' && l.presetId && l.presetId !== 'none')
                .map(l => createLayer({ type: 'preset', presetId: l.presetId, scale: l.scale ?? 95, posX: l.posX ?? 0, posY: l.posY ?? 0 }));
              state.designs[zone] = defaultSideDesign(restored);
            } else if (savedZone.presetId && savedZone.presetId !== 'none') {
              state.designs[zone] = defaultSideDesign([
                createLayer({ type: 'preset', presetId: savedZone.presetId, scale: savedZone.scale ?? 95, posX: savedZone.posX ?? 0, posY: savedZone.posY ?? 0 }),
              ]);
            }
          });
        }
      }
    } catch {
      // Ignore corrupt draft
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Storage quota full — retry saving cart items without thumbnail data URLs
      try {
        const slim = cart.map(item => ({ ...item, previews: [] }));
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(slim));
      } catch {
        // Storage unavailable
      }
    }
  }

  function saveStudioDraft() {
    try {
      const serializable = {
        view: state.view,
        colorIdx: state.colorIdx,
        size: state.size,
        placementId: state.placementId,
        designs: {},
      };
      ['front', 'back', 'chest'].forEach(zone => {
        const d = state.designs[zone];
        serializable.designs[zone] = {
          layers: (d.layers || [])
            .filter(l => l.type === 'preset' && l.presetId && l.presetId !== 'none')
            .map(l => ({ type: 'preset', presetId: l.presetId, scale: l.scale, posX: l.posX, posY: l.posY })),
        };
      });
      localStorage.setItem(STUDIO_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // Ignore quota errors
    }
  }

  function getNextLayerPosition(view, existingCount) {
    // Distinct non-overlapping slots across the shirt so previous layers always stay visible
    if (view === 'chest') {
      return { scale: 46, posX: 48, posY: -54 };
    }
    if (view === 'front') {
      const frontSlots = [
        { scale: 88, posX: 0, posY: -10 },    // Layer 1: Center front
        { scale: 50, posX: -46, posY: -52 },  // Layer 2: Upper-right chest
        { scale: 58, posX: 0, posY: 10 },     // Layer 3: Center front
        { scale: 48, posX: -48, posY: 66 },   // Layer 4: Lower-right
        { scale: 48, posX: 48, posY: 66 },    // Layer 5: Lower-left
        { scale: 44, posX: 0, posY: -78 },    // Layer 6: Upper center
      ];
      if (existingCount < frontSlots.length) return frontSlots[existingCount];
      const extra = existingCount - frontSlots.length;
      return {
        scale: 44,
        posX: ((extra % 3) - 1) * 52,
        posY: 112 - Math.floor(extra / 3) * 44,
      };
    }
    // Back slots
    const backSlots = [
      { scale: 85, posX: 0, posY: -14 },
      { scale: 55, posX: -52, posY: 68 },
      { scale: 55, posX: 52, posY: 68 },
      { scale: 50, posX: -52, posY: -78 },
      { scale: 50, posX: 52, posY: -78 },
    ];
    if (existingCount < backSlots.length) return backSlots[existingCount];
    const extra = existingCount - backSlots.length;
    return { scale: 46, posX: ((extra % 3) - 1) * 54, posY: 108 - Math.floor(extra / 3) * 46 };
  }

  function getActiveDesign() {
    return state.designs[state.view];
  }

  function getActiveLayer(d = getActiveDesign()) {
    if (!d || !Array.isArray(d.layers) || d.layers.length === 0) return null;
    let found = d.layers.find(l => l.id === d.activeLayerId);
    if (!found) {
      found = d.layers[d.layers.length - 1];
      d.activeLayerId = found.id;
    }
    return found;
  }

  function getLayerDisplayName(layer) {
    if (layer.type === 'upload') return layer.name || 'Uploaded Image';
    const preset = D.PRESET_GRAPHICS.find(p => p.id === layer.presetId);
    return preset ? preset.name : 'Graphic';
  }

  function sideHasContent(d) {
    return Boolean(d && Array.isArray(d.layers) && d.layers.length > 0);
  }

  function sideSummaryObject(zoneName, d) {
    const layers = (d && d.layers) || [];
    if (layers.length === 0) {
      return { zone: zoneName, graphic: 'None', isUpload: false, scale: 95, posX: 0, posY: 0 };
    }
    const labels = layers.map(l => {
      const name = l.type === 'upload' ? `Upload: ${l.name || 'image.png'}` : getLayerDisplayName(l);
      const posNote = (l.scale !== 95 || l.posX !== 0 || l.posY !== 0) ? ` (${l.scale}%, X:${l.posX}, Y:${l.posY})` : '';
      return name + posNote;
    });
    const first = layers[layers.length - 1];
    return {
      zone: zoneName,
      graphic: labels.join(' + '),
      isUpload: layers.some(l => l.type === 'upload'),
      scale: first.scale,
      posX: first.posX,
      posY: first.posY,
    };
  }

  // ---- Render Static Inline Icons ----
  function hydrateIcons() {
    document.querySelectorAll('[data-icon]').forEach(el => {
      const name = el.getAttribute('data-icon');
      const cls = el.getAttribute('data-icon-class') || '';
      el.innerHTML = window.renderIcon(name, cls);
    });
  }

  // ---- Hero Carousel (Powered by Featured Gallery Drops) ----
  const featuredDrops = D.GALLERY_ITEMS.filter(item => item.featured);
  let currentHeroSlide = 0;
  let heroTimer = null;
  let heroUserPaused = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let heroHoverPaused = false;

  function renderHeroCarousel() {
    const track = document.getElementById('heroSliderTrack');
    const dots = document.getElementById('heroSliderDots');
    if (!track || !dots) return;

    track.innerHTML = featuredDrops.map((item, idx) => {
      const color = D.TEE_COLORS[item.colorIdx];
      const preset = D.PRESET_GRAPHICS.find(p => p.id === item.presetId);
      const isFront = item.placementId === 'chest';
      return `
        <div class="hero-slide" role="group" aria-roledescription="slide" aria-label="${idx + 1} of ${featuredDrops.length}: ${escapeHtml(item.title)}">
          <div class="hero-slide-tint" style="background:${item.tint || 'none'}"></div>
          <div class="hero-slide-mockup">
            <svg viewBox="0 0 400 420" width="100%" aria-hidden="true" style="filter:drop-shadow(0 20px 30px rgba(0,0,0,0.65))">
              <path d="${getTeeBodyPath(isFront ? 'front' : 'back')}" fill="${color.hex}" stroke="${color.stroke}" stroke-width="2.5"/>
              <path d="M138,44 Q200,66 262,44" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="2.5" stroke-linecap="round"/>
            </svg>
            <div class="hero-slide-overlay">
              <div class="hero-slide-graphic">${preset ? preset.svg : ''}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    dots.innerHTML = featuredDrops.map((item, idx) => `
      <button type="button" class="hero-dot ${idx === 0 ? 'active' : ''}" data-slide="${idx}" aria-label="Show ${escapeHtml(item.title)}"></button>
    `).join('');

    dots.querySelectorAll('.hero-dot').forEach(btn => {
      btn.addEventListener('click', () => {
        currentHeroSlide = Number(btn.getAttribute('data-slide'));
        updateHeroCarouselUI();
      });
    });

    updateHeroCarouselUI();
    updateCarouselPauseButton();
    startHeroTimer();
  }

  function updateHeroCarouselUI() {
    const track = document.getElementById('heroSliderTrack');
    if (track) track.style.transform = `translateX(-${currentHeroSlide * 100}%)`;
    const item = featuredDrops[currentHeroSlide];
    if (!item) return;

    const price = item.price != null ? item.price : D.getItemPrice(item.placementId);
    const numStr = String(currentHeroSlide + 1).padStart(2, '0');
    const totalStr = String(featuredDrops.length).padStart(2, '0');
    const printLabel = item.placementId === 'combo' ? 'F+B' : '42 cm';

    const tag = document.getElementById('heroSlideTag');
    const title = document.getElementById('heroSlideTitle');
    const meta = document.getElementById('heroSlideMeta');
    if (tag) tag.textContent = `DROP // ${numStr} OF ${totalStr}`;
    if (title) title.textContent = `${item.title} • Size L`;
    if (meta) meta.textContent = `${printLabel} • ${formatINR(price)}`;

    document.querySelectorAll('#heroSliderDots .hero-dot').forEach((dot, idx) => {
      dot.classList.toggle('active', idx === currentHeroSlide);
      dot.setAttribute('aria-current', idx === currentHeroSlide ? 'true' : 'false');
    });
  }

  function updateCarouselPauseButton() {
    const btn = document.getElementById('heroPauseBtn');
    if (!btn) return;
    btn.setAttribute('aria-pressed', heroUserPaused ? 'true' : 'false');
    btn.setAttribute('aria-label', heroUserPaused ? 'Resume auto-sliding' : 'Pause auto-sliding');
    btn.innerHTML = window.renderIcon(heroUserPaused ? 'play' : 'pause', 'icon-sm');
  }

  function nextHeroSlide() {
    currentHeroSlide = (currentHeroSlide + 1) % featuredDrops.length;
    updateHeroCarouselUI();
  }

  function prevHeroSlide() {
    currentHeroSlide = (currentHeroSlide - 1 + featuredDrops.length) % featuredDrops.length;
    updateHeroCarouselUI();
  }

  function startHeroTimer() {
    clearInterval(heroTimer);
    if (heroUserPaused || heroHoverPaused) return;
    heroTimer = setInterval(nextHeroSlide, 4000);
  }

  // ---- Studio Rendering ----
  function syncControlsToActiveView() {
    const layer = getActiveLayer();
    const scale = layer ? layer.scale : 95;
    const posX = layer ? layer.posX : 0;
    const posY = layer ? layer.posY : 0;
    const scaleSlider = document.getElementById('scaleSlider');
    const posXSlider = document.getElementById('posXSlider');
    const posYSlider = document.getElementById('posYSlider');
    if (scaleSlider) { scaleSlider.value = scale; scaleSlider.disabled = !layer; }
    if (posXSlider) { posXSlider.value = posX; posXSlider.disabled = !layer; }
    if (posYSlider) { posYSlider.value = posY; posYSlider.disabled = !layer; }
    document.getElementById('scaleValue').textContent = `${scale}%`;
    document.getElementById('posXValue').textContent = `${posX}px`;
    document.getElementById('posYValue').textContent = `${posY}px`;

    const uploadInput = document.getElementById('imageUploadInput');
    if (uploadInput) uploadInput.value = '';
    renderLayersList();
  }

  function renderLayersList() {
    const list = document.getElementById('layersList');
    const waLabel = document.getElementById('sendImageWaLabel');
    const d = getActiveDesign();
    const uploadLayer = d.layers.find(l => l.type === 'upload') || null;

    if (waLabel) {
      const filledWa = waUploadSlots.filter(Boolean).length;
      waLabel.textContent = filledWa > 0
        ? `Upload & Send Images on WhatsApp (${filledWa}/3)`
        : 'Upload & Send Images on WhatsApp (3 Slots)';
    }

    if (!list) return;
    // Main slot only: hide extra slot UI completely unless a file is uploaded
    if (!uploadLayer) {
      list.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    const isGoodRes = uploadLayer.width >= D.RECOMMENDED_MIN_PX || uploadLayer.height >= D.RECOMMENDED_MIN_PX;
    list.classList.remove('hidden');
    list.innerHTML = `
      <div class="upload-meta-pill">
        <div class="upload-meta-info">
          <span class="upload-meta-name" title="${escapeHtml(uploadLayer.name || 'Artwork')}">${escapeHtml(uploadLayer.name || 'Artwork')}</span>
          <span class="upload-meta-details">
            ${escapeHtml(`${uploadLayer.width}×${uploadLayer.height} px • ${formatBytes(uploadLayer.sizeBytes)}`)}
            <span class="dpi-badge ${isGoodRes ? 'good' : 'warn'}">${isGoodRes ? 'Print-Ready' : 'Low Res'}</span>
          </span>
        </div>
        <button type="button" class="upload-remove-btn" data-remove-layer="${escapeHtml(uploadLayer.id)}" aria-label="Remove uploaded image">
          ${window.renderIcon('trash-2', 'icon-sm')}
          Remove
        </button>
      </div>
    `;

    const rm = list.querySelector('[data-remove-layer]');
    if (rm) {
      rm.addEventListener('click', () => {
        d.layers = [];
        d.activeLayerId = null;
        const input = document.getElementById('imageUploadInput');
        if (input) input.value = '';
        syncControlsToActiveView();
        renderPresetGraphics();
        updateArtworkGraphic();
        updateViewTabs();
        saveStudioDraft();
        showToast(`Removed image from ${state.view.toUpperCase()} view`);
      });
    }
  }

  function renderColorSwatches() {
    const container = document.getElementById('colorSwatches');
    if (!container) return;
    container.innerHTML = D.TEE_COLORS.map((c, idx) => `
      <button type="button"
        class="swatch-btn ${idx === state.colorIdx ? 'active' : ''}"
        data-color-idx="${idx}"
        aria-label="${escapeHtml(c.name)} t shirt color"
        aria-pressed="${idx === state.colorIdx ? 'true' : 'false'}"
        title="${escapeHtml(c.name)}"
        style="background-color:${c.hex}; color:${c.checkColor};">
        <span class="swatch-check">${window.renderIcon('check', 'icon-sm')}</span>
      </button>
    `).join('');

    container.querySelectorAll('.swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.colorIdx = Number(btn.getAttribute('data-color-idx'));
        renderColorSwatches();
        updateStudio();
        saveStudioDraft();
      });
    });
  }

  function renderSizeButtons() {
    const container = document.getElementById('sizeButtons');
    if (!container) return;
    container.innerHTML = D.SIZES.map(s => `
      <button type="button"
        class="size-btn ${state.size === s.label ? 'active' : ''}"
        data-size="${s.label}"
        aria-pressed="${state.size === s.label ? 'true' : 'false'}">
        ${s.label}
      </button>
    `).join('');

    container.querySelectorAll('.size-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.size = btn.getAttribute('data-size');
        renderSizeButtons();
        updateStudio();
        saveStudioDraft();
      });
    });
  }

  function renderPlacementButtons() {
    const container = document.getElementById('placementButtons');
    if (!container) return;
    container.innerHTML = D.PLACEMENTS.map(p => `
      <button type="button"
        class="placement-btn ${state.placementId === p.id ? 'active' : ''}"
        data-placement="${p.id}"
        aria-pressed="${state.placementId === p.id ? 'true' : 'false'}">
        <div class="placement-btn-title">${escapeHtml(p.label)}</div>
        <div class="placement-btn-sub">${escapeHtml(p.sub)} • ${p.cost === 0 ? 'Included' : '+' + formatINR(p.cost)}</div>
      </button>
    `).join('');

    container.querySelectorAll('.placement-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-placement');
        state.placementId = id;
        const placement = D.getPlacement(id);
        if (placement.zones.length > 0 && !placement.zones.includes(state.view)) {
          state.view = placement.view;
          syncControlsToActiveView();
        }
        renderPlacementButtons();
        renderPresetGraphics();
        updateStudio();
        saveStudioDraft();
      });
    });
  }

  function renderPresetGraphics() {
    const container = document.getElementById('presetGraphics');
    if (!container) return;
    const activeLayer = getActiveLayer();
    const activePreset = activeLayer && activeLayer.type === 'preset' ? activeLayer.presetId : null;
    container.innerHTML = D.PRESET_GRAPHICS.map(p => `
      <button type="button"
        class="preset-btn ${activePreset === p.id ? 'active' : ''}"
        data-preset="${p.id}"
        aria-pressed="${activePreset === p.id ? 'true' : 'false'}">
        <div class="preset-thumb">${p.svg || '<span class="font-mono" style="font-size:0.7rem">CLEAR</span>'}</div>
        <div class="preset-name">${escapeHtml(p.name)}</div>
      </button>
    `).join('');

    container.querySelectorAll('.preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-preset');
        const d = getActiveDesign();
        if (id === 'none') {
          d.layers = [];
          d.activeLayerId = null;
        } else {
          const slot = getNextLayerPosition(state.view, 0);
          const newLayer = createLayer({
            type: 'preset',
            presetId: id,
            scale: slot.scale,
            posX: slot.posX,
            posY: slot.posY,
          });
          d.layers = [newLayer];
          d.activeLayerId = newLayer.id;
          if (state.placementId === 'blank') {
            state.placementId = state.view === 'chest' ? 'chest' : state.view === 'front' ? 'combo' : 'back';
            renderPlacementButtons();
          }
        }
        syncControlsToActiveView();
        renderPresetGraphics();
        updateStudio();
        saveStudioDraft();
      });
    });
  }

  function updateViewTabs() {
    const placement = D.getPlacement(state.placementId);
    const allowedZones = placement.zones || [];
    ['front', 'back', 'chest'].forEach(zone => {
      const btn = document.getElementById(`viewTab-${zone}`);
      if (!btn) return;
      const isVisible = allowedZones.includes(zone);
      btn.classList.toggle('hidden', !isVisible);
      btn.classList.toggle('active', state.view === zone);
      btn.setAttribute('aria-pressed', state.view === zone ? 'true' : 'false');
      btn.classList.toggle('has-content', sideHasContent(state.designs[zone]));
    });
  }

  function getVisibleLayersForView(view, placement, designMap = state.designs) {
    if (!placement || placement.id === 'blank') return [];
    if (view === 'back') return (designMap.back && designMap.back.layers) || [];
    // Front & Chest sit on the SAME front side of the t-shirt — show both together!
    const combined = [];
    if (placement.zones.includes('front') && designMap.front) {
      combined.push(...(designMap.front.layers || []));
    }
    if (placement.zones.includes('chest') && designMap.chest) {
      combined.push(...(designMap.chest.layers || []));
    }
    if (combined.length === 0 && designMap[view]) {
      combined.push(...(designMap[view].layers || []));
    }
    return combined;
  }

  function updateArtworkGraphic() {
    const wrapper = document.getElementById('artworkWrapper');
    if (!wrapper) return;
    const placement = D.getPlacement(state.placementId);
    if (placement.id === 'blank') {
      wrapper.innerHTML = '';
      return;
    }
    const visibleLayers = getVisibleLayersForView(state.view, placement, state.designs);
    const desiredIds = new Set(visibleLayers.map(l => l.id));

    // Remove DOM nodes for layers that no longer exist on this side
    Array.from(wrapper.querySelectorAll('.artwork-layer')).forEach(el => {
      if (!desiredIds.has(el.getAttribute('data-layer-id'))) el.remove();
    });

    // Render all visible layers on the same shirt (Front + Chest together!)
    visibleLayers.forEach((layer, idx) => {
      let node = wrapper.querySelector(`[data-layer-id="${layer.id}"]`);
      if (!node) {
        let inner = '';
        if (layer.type === 'upload' && layer.dataUrl) {
          inner = `<img src="${layer.dataUrl}" alt="${escapeHtml(layer.name || 'Custom artwork')}" />`;
        } else {
          const preset = D.PRESET_GRAPHICS.find(p => p.id === layer.presetId);
          inner = preset ? preset.svg : '';
        }
        if (!inner) return;
        node = document.createElement('div');
        node.className = 'artwork-layer';
        node.setAttribute('data-layer-id', layer.id);
        node.innerHTML = `<div class="artwork-layer-inner">${inner}</div>`;
        wrapper.appendChild(node);
      }
      node.style.zIndex = String(idx + 1);
      node.style.transform = `translate(${layer.posX}px, ${layer.posY}px) scale(${layer.scale / 100})`;
    });
  }

  function applyArtworkTransform() {
    const layer = getActiveLayer();
    if (!layer) return;
    const wrapper = document.getElementById('artworkWrapper');
    if (!wrapper) return;
    const node = wrapper.querySelector(`[data-layer-id="${layer.id}"]`);
    if (node) {
      node.style.transform = `translate(${layer.posX}px, ${layer.posY}px) scale(${layer.scale / 100})`;
    }
  }

  function updateStudio() {
    const color = D.TEE_COLORS[state.colorIdx];
    const sizeObj = D.SIZES.find(s => s.label === state.size) || D.SIZES[2];
    const placement = D.getPlacement(state.placementId);
    const isBlank = placement.id === 'blank';

    // Update SVG T-shirt silhouette AND fabric clip-path
    const teePathD = getTeeBodyPath();
    const teeBody = document.getElementById('teeBodyPath');
    const teeClip = document.getElementById('teeClipPath');
    const neckHole = document.getElementById('teeNeckHole');

    if (teeBody) {
      teeBody.setAttribute('d', teePathD);
      teeBody.setAttribute('fill', color.hex);
      teeBody.setAttribute('stroke', color.stroke);
    }
    if (teeClip) {
      teeClip.setAttribute('d', teePathD);
    }
    if (neckHole) neckHole.classList.toggle('hidden', state.view !== 'front' && state.view !== 'chest');

    updateViewTabs();

    // Free-flowing print zone (full shirt silhouette, no rectangular border)
    const printZone = document.getElementById('printZone');
    const zoneLabel = document.getElementById('zoneLabel');
    const previewBadge = document.getElementById('previewBadge');
    const summaryPrintDim = document.getElementById('summaryPrintDim');

    if (printZone) printZone.classList.toggle('is-blank', isBlank);

    // Hide image upload, presets, WhatsApp image button & sliders when Blank (No Print) is selected
    const designControls = document.getElementById('designControlsSection');
    if (designControls) designControls.classList.toggle('hidden', isBlank);
    const viewTabsEl = document.querySelector('.view-tabs');
    if (viewTabsEl) viewTabsEl.classList.toggle('hidden', isBlank);
    const resetBtn = document.getElementById('resetViewBtn');
    if (resetBtn) resetBtn.classList.toggle('hidden', isBlank);

    let activeDimText = '';
    if (isBlank) {
      if (zoneLabel) zoneLabel.textContent = 'Blank Tee';
      if (previewBadge) previewBadge.textContent = 'No Print • Blank';
      activeDimText = 'No Print (Blank)';
    } else if (state.view === 'front') {
      if (zoneLabel) zoneLabel.textContent = 'Front';
      if (previewBadge) previewBadge.textContent = 'Front • Free All-Over Print';
      activeDimText = 'Front Print: Free Placement';
    } else if (state.view === 'chest') {
      if (zoneLabel) zoneLabel.textContent = 'Chest';
      if (previewBadge) previewBadge.textContent = 'Chest • 10–28 cm Print';
      activeDimText = 'Chest Print: 10–28 cm';
    } else {
      if (zoneLabel) zoneLabel.textContent = `${sizeObj.backWidth} cm`;
      if (previewBadge) previewBadge.textContent = `Back • ${sizeObj.backWidth} cm Free Print`;
      activeDimText = `Back Print: ${sizeObj.backWidth} cm`;
    }

    // Dynamic Pricing (single source of truth)
    const total = D.getItemPrice(placement.id);
    document.getElementById('selectedColorName').textContent = color.name;
    document.getElementById('summaryColor').textContent = color.name;
    document.getElementById('summarySize').textContent = state.size;
    document.getElementById('summaryPlacement').textContent = placement.label;
    if (summaryPrintDim) summaryPrintDim.textContent = activeDimText;
    document.getElementById('pricePrintLabel').textContent = isBlank ? 'No Print Selected' : `DTF ${placement.label}`;
    document.getElementById('pricePrintCost').textContent = formatINR(placement.cost);
    document.getElementById('priceTotal').textContent = formatINR(total);

    updateArtworkGraphic();
    applyArtworkTransform();
  }

  function setStudioView(view) {
    if (!['front', 'back', 'chest'].includes(view)) return;
    state.view = view;
    syncControlsToActiveView();
    renderPresetGraphics();
    updateStudio();
    saveStudioDraft();
  }

  function resetCurrentView() {
    state.designs[state.view] = defaultSideDesign();
    syncControlsToActiveView();
    renderPresetGraphics();
    updateStudio();
    saveStudioDraft();
    showToast(`Reset ${state.view.toUpperCase()} view`);
  }

  // ---- File Upload (Single main slot per side) ----
  function handleArtworkFiles(fileList) {
    const file = fileList && fileList[0];
    if (!file) { pendingSlotIndex = null; return; }

    const targetView = state.view;
    const targetDesign = state.designs[targetView];
    pendingSlotIndex = null;

    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      pendingWaSendAfterUpload = false;
      showToast('Please upload a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > D.MAX_UPLOAD_BYTES) {
      pendingWaSendAfterUpload = false;
      showToast('File too large (max 10 MB).');
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => { pendingWaSendAfterUpload = false; showToast('Could not read file. Try another image.'); };
    reader.onload = ev => {
      const dataUrl = ev.target.result;
      const img = new Image();
      img.onerror = () => { pendingWaSendAfterUpload = false; showToast('Invalid image file.'); };
      img.onload = () => {
        const slot = getNextLayerPosition(targetView, 0);
        const newLayer = createLayer({
          type: 'upload',
          dataUrl,
          name: file.name,
          width: img.naturalWidth,
          height: img.naturalHeight,
          sizeBytes: file.size,
          scale: slot.scale,
          posX: slot.posX,
          posY: slot.posY,
        });
        targetDesign.layers = [newLayer];
        targetDesign.activeLayerId = newLayer.id;

        const input = document.getElementById('imageUploadInput');
        if (input) input.value = '';
        if (state.placementId === 'blank') {
          state.placementId = targetView === 'chest' ? 'chest' : targetView === 'front' ? 'combo' : 'back';
          renderPlacementButtons();
        }
        syncControlsToActiveView();
        renderPresetGraphics();
        updateStudio();
        const lowRes = img.naturalWidth < D.RECOMMENDED_MIN_PX && img.naturalHeight < D.RECOMMENDED_MIN_PX;
        showToast(lowRes ? 'Uploaded (warning: low resolution)' : `Uploaded to ${targetView.toUpperCase()} view`);
        if (pendingWaSendAfterUpload) {
          pendingWaSendAfterUpload = false;
          sendUploadedImageOnWhatsApp();
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  // ---- 3-Slot WhatsApp Image Upload Modal ----
  const WA_SLOT_LABELS = ['Front', 'Back', 'Chest'];

  function renderWaSlotsGrid() {
    const grid = document.getElementById('waSlotsGrid');
    const sub = document.getElementById('waUploadSubtitle');
    const sendBtn = document.getElementById('waSendAllSlotsBtn');
    const sendLabel = document.getElementById('waSendAllSlotsLabel');
    const mainBtnLabel = document.getElementById('sendImageWaLabel');
    if (!grid) return;

    const filledCount = waUploadSlots.filter(Boolean).length;
    if (sub) sub.textContent = `${filledCount}/3 images added — Front, Back & Chest (max 10 MB each)`;
    if (sendBtn) sendBtn.disabled = filledCount === 0;
    if (sendLabel) {
      sendLabel.textContent = filledCount === 0
        ? 'Add an image to send'
        : filledCount === 1
          ? 'Send 1 Image on WhatsApp'
          : `Send ${filledCount} Images on WhatsApp`;
    }
    if (mainBtnLabel) {
      mainBtnLabel.textContent = filledCount > 0
        ? `Upload & Send Images on WhatsApp (${filledCount}/3)`
        : 'Upload & Send Images on WhatsApp (3 Slots)';
    }

    grid.innerHTML = waUploadSlots.map((slot, idx) => {
      const slotName = WA_SLOT_LABELS[idx] || `Image ${idx + 1}`;
      if (!slot) {
        return `
          <div class="wa-slot-card">
            <span class="wa-slot-badge">${slotName}</span>
            <button type="button" class="wa-slot-trigger" data-wa-slot-pick="${idx}">
              ${window.renderIcon('upload-cloud', 'icon-lg')}
              <span style="font-size:0.85rem;font-weight:700">${slotName}</span>
              <span style="font-size:0.68rem;color:var(--text-subtle)">Tap to upload</span>
            </button>
          </div>
        `;
      }
      return `
        <div class="wa-slot-card filled">
          <span class="wa-slot-badge">${slotName}</span>
          <button type="button" class="wa-slot-remove" data-wa-slot-remove="${idx}" aria-label="Remove ${slotName} image">
            ${window.renderIcon('x', 'icon-sm')}
          </button>
          <img src="${slot.dataUrl}" alt="${slotName}: ${escapeHtml(slot.name)}" class="wa-slot-preview" />
          <div class="wa-slot-footer">
            <span class="wa-slot-filename" title="${escapeHtml(slot.name)}">${escapeHtml(slot.name)}</span>
            <button type="button" style="color:var(--accent);font-size:0.68rem;font-weight:600;flex-shrink:0" data-wa-slot-pick="${idx}">Change</button>
          </div>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('[data-wa-slot-pick]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeWaSlotIdx = Number(btn.getAttribute('data-wa-slot-pick'));
        const input = document.getElementById('waSlotFileInput');
        if (input) { input.value = ''; input.click(); }
      });
    });

    grid.querySelectorAll('[data-wa-slot-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-wa-slot-remove'));
        waUploadSlots[idx] = null;
        renderWaSlotsGrid();
      });
    });
  }

  function openWaUploadModal() {
    renderWaSlotsGrid();
    openOverlay('waUploadModal', '#closeWaUploadBtn');
  }

  function closeWaUploadModal() {
    closeOverlay('waUploadModal');
  }

  function handleWaSlotFile(file) {
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      showToast('Please upload a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > D.MAX_UPLOAD_BYTES) {
      showToast('File too large (max 10 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => showToast('Could not read file.');
    reader.onload = ev => {
      waUploadSlots[activeWaSlotIdx] = {
        name: file.name,
        dataUrl: ev.target.result,
        sizeBytes: file.size,
      };
      renderWaSlotsGrid();
      showToast(`${WA_SLOT_LABELS[activeWaSlotIdx] || 'Image'} image added!`);
    };
    reader.readAsDataURL(file);
  }

  async function sendUploadedImageOnWhatsApp() {
    const filledEntries = waUploadSlots
      .map((slot, idx) => (slot ? { ...slot, label: WA_SLOT_LABELS[idx] || `Image ${idx + 1}` } : null))
      .filter(Boolean);
    if (filledEntries.length === 0) {
      showToast('Add at least 1 image first.');
      return;
    }

    const color = D.TEE_COLORS[state.colorIdx];
    const sizeObj = D.SIZES.find(s => s.label === state.size) || D.SIZES[2];
    const placement = D.getPlacement(state.placementId);
    const price = D.getItemPrice(placement.id);
    const dim = state.view === 'back' ? `${sizeObj.backWidth} cm` : state.view === 'chest' ? 'Chest (10–28 cm)' : 'Front';
    const fileLines = filledEntries.map(s => `  • ${s.label}: ${s.name}`).join('\n');
    const msg = [
      `Hi CYT_clothing! Sending ${filledEntries.length} custom artwork image(s) for printing:`,
      `• Color: ${color.name} | Size: ${state.size}`,
      `• Placement: ${placement.label} (${dim})`,
      `• Price: ${formatINR(price)}`,
      `• Images (${filledEntries.length}/3):`,
      fileLines,
    ].join('\n');

    try {
      const shareFiles = [];
      for (const s of filledEntries) {
        const res = await fetch(s.dataUrl);
        const origBlob = await res.blob();
        const mime = origBlob.type || 'image/png';
        shareFiles.push(new File([origBlob], s.name || 'custom-artwork.png', { type: mime }));
      }

      // 1. Mobile: send ALL uploaded image files + details straight into WhatsApp via Share Sheet
      if (navigator.canShare && navigator.canShare({ files: shareFiles })) {
        try {
          await navigator.share({ files: shareFiles, title: 'CYT_clothing Custom Artwork', text: msg });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }

      // 2. Desktop fallback: copy latest image (as PNG), download each image, and open WhatsApp
      const latest = filledEntries[filledEntries.length - 1];
      const latestRes = await fetch(latest.dataUrl);
      let pngBlob = await latestRes.blob();
      if (pngBlob.type !== 'image/png') {
        const img = await loadImg(latest.dataUrl);
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        pngBlob = await canvasToBlob(c, 'image/png');
      }
      const copied = await copyBlobImageToClipboard(pngBlob);
      filledEntries.forEach(s => downloadDataUrl(s.dataUrl, s.name || 'custom-image.png'));
      safeOpenExternal(`https://wa.me/${D.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`);
      showToast(copied ? 'Images saved & latest copied! Paste/attach in WhatsApp.' : 'Images downloaded & WhatsApp opened — attach them in chat.');
    } catch {
      safeOpenExternal(`https://wa.me/${D.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`);
      showToast('WhatsApp opened — attach your image file(s).');
    }
  }

  // ---- Shared Mockup Canvas Renderer ----
  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function canvasToBlob(canvas, type = 'image/png', quality) {
    return new Promise(resolve => {
      canvas.toBlob(blob => resolve(blob), type, quality);
    });
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let current = '';
    words.forEach(word => {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    });
    if (current) lines.push(current);
    return lines;
  }

  async function renderZoneMockupCanvas({ view, color, sizeObj, placementId, design, width = 1000, height = 1080, showHeaderFooter = true }) {
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch { /* ignore */ }
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const sx = width / 1000;
    const sy = height / 1080;

    // Background + subtle grid
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    const step = Math.round(50 * sx);
    if (step >= 12) {
      for (let x = 0; x < width; x += step) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
      }
      for (let y = 0; y < height; y += step) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
      }
    }

    const shirtW = showHeaderFooter ? 840 * sx : 900 * sx;
    const shirtH = showHeaderFooter ? 882 * sy : 945 * sy;
    const shirtX = (width - shirtW) / 2;
    const shirtY = showHeaderFooter ? 90 * sy : (height - shirtH) / 2;

    const shirtSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 420" width="840" height="882">
        <path d="${getTeeBodyPath()}" fill="${color.hex}" stroke="${color.stroke}" stroke-width="2.5"/>
        <path d="M138,44 Q200,66 262,44" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="3" stroke-linecap="round"/>
        ${(view === 'front' || view === 'chest') ? '<path d="M140,42 Q200,92 260,42 Q200,56 140,42 Z" fill="rgba(0,0,0,0.35)"/>' : ''}
      </svg>`;

    const shirtImg = await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(shirtSvg));
    ctx.drawImage(shirtImg, shirtX, shirtY, shirtW, shirtH);

    if (placementId !== 'blank' && design && Array.isArray(design.layers) && design.layers.length > 0) {
      // Clip freely to the actual t-shirt fabric silhouette (no rectangular border)
      ctx.save();
      ctx.translate(shirtX, shirtY);
      ctx.scale(shirtW / 400, shirtH / 420);
      if (typeof window.Path2D === 'function') {
        ctx.clip(new window.Path2D(getTeeBodyPath(view)));
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      const artBoxW = shirtW * 0.44;
      for (const layer of design.layers) {
        let artImg = null;
        try {
          if (layer.type === 'upload' && layer.dataUrl) {
            artImg = await loadImg(layer.dataUrl);
          } else {
            const preset = D.PRESET_GRAPHICS.find(p => p.id === layer.presetId);
            if (preset && preset.svg) {
              artImg = await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(preset.svg));
            }
          }
        } catch { continue; }
        if (!artImg) continue;

        ctx.save();
        const cx = shirtX + shirtW / 2 + (layer.posX || 0) * (shirtW / 430);
        const cy = shirtY + shirtH / 2 + (layer.posY || 0) * (shirtH / 451.5);
        const scale = (layer.scale || 95) / 100;
        ctx.translate(cx, cy);
        ctx.scale(scale, scale);

        const ratio = artBoxW / artImg.width;
        const drawW = artImg.width * ratio;
        const drawH = artImg.height * ratio;
        ctx.drawImage(artImg, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      }
      ctx.restore();
    }

    if (showHeaderFooter) {
      ctx.fillStyle = '#d4ff00';
      ctx.font = `700 ${Math.round(22 * sx)}px ui-monospace, monospace`;
      ctx.textAlign = 'left';
      ctx.fillText('CYT_CLOTHING • CUSTOM DTF MOCKUP', 48 * sx, 52 * sy);

      ctx.fillStyle = '#a1a1aa';
      ctx.font = `600 ${Math.round(18 * sx)}px ui-monospace, monospace`;
      ctx.textAlign = 'right';
      const dim = view === 'back' ? `${sizeObj.backWidth} cm` : view === 'chest' ? 'Chest' : '10-28 cm';
      ctx.fillText(`${color.name} • Size ${sizeObj.label} • ${view.toUpperCase()} (${dim})`, width - 48 * sx, height - 34 * sy);
    }

    return canvas;
  }

  async function buildPreviewList(color, sizeObj, placement, designMap) {
    const hasFront = placement.zones.includes('front');
    const hasChest = placement.zones.includes('chest');
    const hasBack = placement.zones.includes('back');
    const shots = [];

    if (hasFront && hasChest) {
      // Combine Front + Chest together onto ONE front shirt image
      shots.push({
        view: 'front',
        label: 'Front + Chest',
        layers: getVisibleLayersForView('front', placement, designMap),
      });
    } else if (hasFront) {
      shots.push({ view: 'front', label: 'Front', layers: getVisibleLayersForView('front', placement, designMap) });
    } else if (hasChest) {
      shots.push({ view: 'chest', label: 'Chest', layers: getVisibleLayersForView('chest', placement, designMap) });
    }
    if (hasBack) {
      shots.push({ view: 'back', label: 'Back', layers: getVisibleLayersForView('back', placement, designMap) });
    }
    if (shots.length === 0) {
      shots.push({ view: 'front', label: 'Front', layers: [] });
    }

    const previews = [];
    for (const shot of shots) {
      try {
        const canvas = await renderZoneMockupCanvas({
          view: shot.view,
          color,
          sizeObj,
          placementId: placement.id,
          design: { layers: shot.layers },
          width: 400,
          height: 432,
          showHeaderFooter: false,
        });
        previews.push({
          zone: shot.view,
          label: shot.label,
          dataUrl: canvas.toDataURL('image/jpeg', 0.86),
        });
      } catch {
        // Skip failed preview without blocking add-to-cart
      }
    }
    return previews;
  }

  // ---- Download Live Mockup as PNG (Studio Toolbar) ----
  async function exportMockupPng() {
    const color = D.TEE_COLORS[state.colorIdx];
    const sizeObj = D.SIZES.find(s => s.label === state.size) || D.SIZES[2];
    const placement = D.getPlacement(state.placementId);
    const layers = getVisibleLayersForView(state.view, placement, state.designs);

    try {
      const canvas = await renderZoneMockupCanvas({
        view: state.view,
        color,
        sizeObj,
        placementId: placement.id,
        design: { layers },
        width: 1000,
        height: 1080,
        showHeaderFooter: true,
      });
      const link = document.createElement('a');
      link.download = `CYT-custom-${state.view}-${state.size}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      showToast('Mockup PNG downloaded!');
    } catch {
      showToast('Could not export mockup PNG.');
    }
  }

  // ---- Gallery Rendering ----
  function renderGallery() {
    const grid = document.getElementById('galleryGrid');
    if (!grid) return;

    grid.innerHTML = D.GALLERY_ITEMS.map(item => {
      const color = D.TEE_COLORS[item.colorIdx];
      const placement = D.getPlacement(item.placementId);
      const price = item.price != null ? item.price : D.getItemPrice(item.placementId);
      const preset = D.PRESET_GRAPHICS.find(p => p.id === item.presetId);
      const isFront = item.placementId === 'chest' || item.placementId === 'blank';
      const sideLabel = item.placementId === 'combo' ? 'F + B' : item.placementId === 'blank' ? 'Blank' : isFront ? 'Front' : 'Back';

      return `
        <article class="product-card">
          <div class="product-visual bg-grid">
            <div class="product-shirt-wrap">
              <svg viewBox="0 0 400 420" class="shirt-base" aria-hidden="true">
                <path d="${getTeeBodyPath(isFront ? 'front' : 'back')}" fill="${color.hex}" stroke="${color.stroke}" stroke-width="3"/>
                ${isFront ? '<path d="M140,42 Q200,92 260,42 Q200,56 140,42 Z" fill="rgba(0,0,0,0.35)"/>' : '<path d="M138,44 Q200,66 262,44" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="3"/>'}
              </svg>
              ${item.placementId !== 'blank' ? `
                <div class="product-art-overlay ${isFront ? 'is-front-chest' : ''}">
                  ${preset && preset.svg ? `<div class="product-art-graphic">${preset.svg}</div>` : ''}
                </div>
              ` : ''}
            </div>
            <span class="product-badge">${escapeHtml(item.category)}</span>
            <span class="product-side-badge">${escapeHtml(sideLabel)}</span>
          </div>
          <div class="product-body">
            <div class="product-head">
              <div>
                <h3 class="product-title">${escapeHtml(item.title)}</h3>
                <p class="product-meta">${escapeHtml(color.name)} • Size L • ${escapeHtml(placement.label)}</p>
              </div>
              <span class="product-price">${formatINR(price)}</span>
            </div>
            <div class="product-actions">
              <button type="button" class="btn-card-secondary" data-customize="${item.id}">Customize</button>
              <button type="button" class="btn-card-primary" data-quickadd="${item.id}">Quick Add</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('[data-customize]').forEach(btn => {
      btn.addEventListener('click', () => loadGalleryIntoStudio(btn.getAttribute('data-customize')));
    });
    grid.querySelectorAll('[data-quickadd]').forEach(btn => {
      btn.addEventListener('click', () => quickAddGallery(btn.getAttribute('data-quickadd')));
    });
  }

  function loadGalleryIntoStudio(id) {
    const item = D.GALLERY_ITEMS.find(g => g.id === id);
    if (!item) return;
    const placement = D.getPlacement(item.placementId);

    state.colorIdx = item.colorIdx;
    state.placementId = item.placementId;
    state.view = placement.view;

    // Hero carousel / Gallery load defaults
    if (item.placementId === 'combo') {
      state.designs.front = defaultSideDesign(
        item.frontPresetId && item.frontPresetId !== 'none'
          ? [createLayer({ type: 'preset', presetId: item.frontPresetId, scale: 88, posX: 0, posY: -10 })]
          : []
      );
      state.designs.back = defaultSideDesign(
        item.presetId && item.presetId !== 'none'
          ? [createLayer({ type: 'preset', presetId: item.presetId, scale: 95, posX: 0, posY: -10 })]
          : []
      );
    } else if (item.placementId !== 'blank') {
      const isChest = placement.view === 'chest';
      const isFrontSide = placement.view === 'front' || isChest;
      state.designs[placement.view] = defaultSideDesign(
        item.presetId && item.presetId !== 'none'
          ? [createLayer({ type: 'preset', presetId: item.presetId, scale: isChest ? 46 : isFrontSide ? 88 : 95, posX: isChest ? 48 : 0, posY: isChest ? -54 : -10 })]
          : []
      );
    }

    syncControlsToActiveView();
    renderColorSwatches();
    renderPlacementButtons();
    renderPresetGraphics();
    updateStudio();
    saveStudioDraft();

    document.getElementById('customize').scrollIntoView({ behavior: 'smooth' });
    showToast(`Loaded "${item.title}" into Studio`);
  }

  async function quickAddGallery(id) {
    const item = D.GALLERY_ITEMS.find(g => g.id === id);
    if (!item) return;
    const color = D.TEE_COLORS[item.colorIdx];
    const sizeObj = D.SIZES.find(s => s.label === 'L') || D.SIZES[2];
    const placement = D.getPlacement(item.placementId);
    const price = item.price != null ? item.price : D.getItemPrice(item.placementId);
    const preset = D.PRESET_GRAPHICS.find(p => p.id === item.presetId);

    const zones = [];
    const designMap = {};
    if (item.placementId === 'combo') {
      designMap.front = defaultSideDesign(
        item.frontPresetId && item.frontPresetId !== 'none'
          ? [createLayer({ type: 'preset', presetId: item.frontPresetId, scale: 88, posX: 0, posY: -10 })]
          : []
      );
      designMap.back = defaultSideDesign(
        item.presetId && item.presetId !== 'none'
          ? [createLayer({ type: 'preset', presetId: item.presetId, scale: 95, posX: 0, posY: -10 })]
          : []
      );
      zones.push({
        zone: 'Front',
        graphic: item.frontPresetId ? (D.PRESET_GRAPHICS.find(p => p.id === item.frontPresetId)?.name || 'None') : 'None',
        isUpload: false,
        scale: 88, posX: 0, posY: -10,
      });
      zones.push({
        zone: 'Back',
        graphic: preset && preset.id !== 'none' ? preset.name : 'None',
        isUpload: false,
        scale: 95, posX: 0, posY: -10,
      });
    } else if (item.placementId !== 'blank') {
      const isChest = placement.view === 'chest';
      const isFrontSide = placement.view === 'front' || isChest;
      designMap[placement.view] = defaultSideDesign(
        item.presetId && item.presetId !== 'none'
          ? [createLayer({ type: 'preset', presetId: item.presetId, scale: isChest ? 46 : isFrontSide ? 88 : 95, posX: isChest ? 48 : 0, posY: isChest ? -54 : -10 })]
          : []
      );
      zones.push({
        zone: isChest ? 'Chest' : isFrontSide ? 'Front' : 'Back',
        graphic: preset && preset.id !== 'none' ? preset.name : 'None',
        isUpload: false,
        scale: isChest ? 46 : isFrontSide ? 88 : 95, posX: isChest ? 48 : 0, posY: isChest ? -54 : -10,
      });
    }

    const previews = await buildPreviewList(color, sizeObj, placement, designMap);

    cart.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: item.title,
      color: color.name,
      colorHex: color.hex,
      size: 'L',
      placement: placement.label,
      zones,
      previews,
      price,
      qty: 1,
    });

    saveCart();
    updateCartUI();
    openCart();
    showToast(`${item.title} added with preview!`);
  }

  // ---- Cart Functions ----
  async function addCustomTeeToCart() {
    const color = D.TEE_COLORS[state.colorIdx];
    const sizeObj = D.SIZES.find(s => s.label === state.size) || D.SIZES[2];
    const placement = D.getPlacement(state.placementId);
    const price = D.getItemPrice(placement.id);
    const itemId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // Warn cleanly (without altering any price) if user uploaded layers on a side excluded by current placement
    const omittedUploadedSides = ['front', 'back', 'chest'].filter(z =>
      !placement.zones.includes(z) && state.designs[z].layers.some(l => l.type === 'upload')
    );

    const zones = placement.zones.map(z => {
      const label = z === 'front' ? 'Front' : z === 'chest' ? 'Chest' : `Back (${sizeObj.backWidth} cm)`;
      return sideSummaryObject(label, state.designs[z]);
    });

    // Save ALL raw uploaded artwork files across every zone in memory for checkout download/share
    const uploads = [];
    placement.zones.forEach(z => {
      const zoneLabel = z === 'front' ? 'Front' : z === 'chest' ? 'Chest' : 'Back';
      state.designs[z].layers
        .filter(l => l.type === 'upload' && l.dataUrl)
        .forEach(l => uploads.push({ zone: zoneLabel, name: l.name || `${z}-artwork.png`, dataUrl: l.dataUrl }));
    });
    if (uploads.length > 0) originalUploads.set(itemId, uploads);

    const previews = await buildPreviewList(color, sizeObj, placement, state.designs);

    cart.push({
      id: itemId,
      title: placement.id === 'blank' ? 'Blank Heavyweight T Shirt' : 'Custom DTF T Shirt',
      color: color.name,
      colorHex: color.hex,
      size: state.size,
      placement: placement.label,
      zones,
      previews,
      price,
      qty: 1,
    });

    saveCart();
    updateCartUI();
    openCart();
    if (omittedUploadedSides.length > 0) {
      showToast(`Note: Select a placement including ${omittedUploadedSides.join(' & ').toUpperCase()} to print those layers.`);
    } else {
      showToast('Added with customized preview!');
    }
  }

  function changeQty(id, delta) {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) {
      cart = cart.filter(i => i.id !== id);
    }
    saveCart();
    updateCartUI();
  }

  function removeItem(id) {
    originalUploads.delete(id);
    cart = cart.filter(i => i.id !== id);
    saveCart();
    updateCartUI();
  }

  function clearCart() {
    if (cart.length === 0) return;
    originalUploads.clear();
    cart = [];
    saveCart();
    updateCartUI();
    showToast('Cart cleared');
  }

  function getCartTotals() {
    const count = cart.reduce((sum, i) => sum + i.qty, 0);
    const subtotal = cart.reduce((sum, i) => sum + i.price * i.qty, 0);
    const shipping = getShippingCost(subtotal);
    const shippingLabel = getShippingLabel(subtotal);
    return { count, subtotal, shipping, shippingLabel, total: subtotal + shipping };
  }

  function updateCartUI() {
    const { count, subtotal, shippingLabel, total } = getCartTotals();

    document.getElementById('cartCountBadge').textContent = count;
    document.getElementById('cartDrawerSubtitle').textContent = `${count} ${count === 1 ? 'item' : 'items'}`;
    document.getElementById('cartSubtotal').textContent = formatINR(subtotal);
    document.getElementById('cartShipping').textContent = shippingLabel;
    document.getElementById('cartGrandTotal').textContent = formatINR(total);
    document.getElementById('checkoutBtn').disabled = cart.length === 0;
    document.getElementById('clearCartBtn').disabled = cart.length === 0;

    // Checkout totals
    document.getElementById('checkoutSubtotal').textContent = formatINR(subtotal);
    document.getElementById('checkoutShipping').textContent = shippingLabel;
    document.getElementById('checkoutTotal').textContent = formatINR(total);

    // Cart items (all user strings escaped via escapeHtml to prevent XSS)
    const container = document.getElementById('cartItemsContainer');
    if (cart.length === 0) {
      container.innerHTML = `
        <div class="cart-empty">
          ${window.renderIcon('shopping-bag', 'icon-xl')}
          <strong>Your cart is empty</strong>
          <p>Design a custom t shirt or pick a drop to get started.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = cart.map(item => {
      const zonesHtml = (item.zones || []).map(z => `
        <p class="cart-item-meta">
          <strong class="bright">${escapeHtml(z.zone)}:</strong> ${escapeHtml(z.graphic)}
          ${(z.scale !== 95 || z.posX !== 0 || z.posY !== 0) ? ` • ${z.scale}% [X:${z.posX}, Y:${z.posY}]` : ''}
        </p>
      `).join('');

      const thumbsHtml = (item.previews && item.previews.length > 0)
        ? `<div class="cart-item-thumbs">${item.previews.map(p => `
            <div class="cart-thumb-card" title="${escapeHtml(p.label)} preview">
              <img src="${p.dataUrl}" alt="${escapeHtml(item.title)} ${escapeHtml(p.label)} preview" />
              <span class="cart-thumb-tag">${escapeHtml(p.label.slice(0, 1))}</span>
            </div>`).join('')}</div>`
        : '';

      return `
        <div class="cart-item">
          <div class="cart-item-top">
            <div class="cart-item-left">
              ${thumbsHtml ? '' : `<span class="cart-swatch" style="background-color:${escapeHtml(item.colorHex)}"></span>`}
              <div style="min-width:0">
                <h4 class="cart-item-title">${escapeHtml(item.title)}</h4>
                <p class="cart-item-meta">${escapeHtml(item.color)} • Size ${escapeHtml(item.size)} • ${escapeHtml(item.placement)}</p>
                ${zonesHtml}
              </div>
            </div>
            <button type="button" class="cart-remove-btn" data-remove="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.title)}">
              ${window.renderIcon('trash-2', 'icon-sm')}
            </button>
          </div>
          ${thumbsHtml}
          <div class="cart-item-bottom">
            <div class="qty-stepper" aria-label="Quantity controls">
              <button type="button" data-qty-minus="${escapeHtml(item.id)}" aria-label="Decrease quantity">−</button>
              <span>${item.qty}</span>
              <button type="button" data-qty-plus="${escapeHtml(item.id)}" aria-label="Increase quantity">+</button>
            </div>
            <span class="font-mono text-accent" style="font-weight:700;font-size:0.9rem">${formatINR(item.price * item.qty)}</span>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', () => removeItem(btn.getAttribute('data-remove')));
    });
    container.querySelectorAll('[data-qty-minus]').forEach(btn => {
      btn.addEventListener('click', () => changeQty(btn.getAttribute('data-qty-minus'), -1));
    });
    container.querySelectorAll('[data-qty-plus]').forEach(btn => {
      btn.addEventListener('click', () => changeQty(btn.getAttribute('data-qty-plus'), 1));
    });
  }

  // ---- Accessible Drawer & Modal Management (Focus Trap + Escape) ----
  function getFocusableElements(container) {
    return Array.from(container.querySelectorAll(
      'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    )).filter(el => el.offsetParent !== null);
  }

  function openOverlay(overlayId, focusSelector) {
    lastTriggerEl = document.activeElement;
    activeModalId = overlayId;
    const el = document.getElementById(overlayId);
    if (!el) return;
    el.classList.remove('hidden');
    document.body.classList.add('no-scroll');
    const target = focusSelector ? el.querySelector(focusSelector) : getFocusableElements(el)[0];
    if (target) setTimeout(() => target.focus(), 20);
  }

  function closeOverlay(overlayId) {
    const el = document.getElementById(overlayId);
    if (!el) return;
    el.classList.add('hidden');
    if (activeModalId === overlayId) {
      activeModalId = overlayId === 'checkoutModal' || overlayId === 'policyModal'
        ? (document.getElementById('cartDrawerOverlay').classList.contains('hidden') ? null : 'cartDrawerOverlay')
        : null;
    }
    if (!activeModalId) document.body.classList.remove('no-scroll');
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus();
      lastTriggerEl = null;
    }
  }

  function openCart() { openOverlay('cartDrawerOverlay', '#closeCartBtn'); }
  function closeCart() { closeOverlay('cartDrawerOverlay'); }

  // ---- Order Sheet PNG Generator (ALL customized items + specs + totals) ----
  async function generateOrderSheet(customer = null, orderRef = '') {
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch { /* ignore */ }
    }
    const { subtotal, shippingLabel, total } = getCartTotals();
    const W = 1200;
    const pad = 48;
    const cardW = W - pad * 2;
    const headerH = customer ? 210 : 126;
    const cardH = 310;
    const cardGap = 24;
    const footerH = 140;
    const H = headerH + cart.length * cardH + Math.max(0, cart.length - 1) * cardGap + footerH + 40;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 60) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }

    // Accent Top Bar
    ctx.fillStyle = '#d4ff00';
    ctx.fillRect(0, 0, W, 8);

    // Header
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 38px Space Grotesk, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('CYT_clothing', pad, 68);

    ctx.fillStyle = '#d4ff00';
    ctx.font = '700 18px JetBrains Mono, ui-monospace, monospace';
    ctx.fillText('CUSTOM DTF ORDER SHEET', pad, 98);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#d4d4d8';
    ctx.font = '700 20px JetBrains Mono, ui-monospace, monospace';
    ctx.fillText(orderRef || 'PREVIEW', W - pad, 68);
    ctx.fillStyle = '#a1a1aa';
    ctx.font = '500 16px JetBrains Mono, ui-monospace, monospace';
    ctx.fillText(new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), W - pad, 98);

    let y = 126;
    if (customer) {
      drawRoundedRect(ctx, pad, y, cardW, 74, 14);
      ctx.fillStyle = '#18181b';
      ctx.fill();
      ctx.strokeStyle = '#27272a';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#d4ff00';
      ctx.font = '700 15px JetBrains Mono, ui-monospace, monospace';
      ctx.fillText('CUSTOMER', pad + 20, y + 26);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 18px Inter, system-ui, sans-serif';
      const custLine = `${customer.name}  •  ${customer.phone}`;
      ctx.fillText(custLine, pad + 20, y + 52);

      ctx.fillStyle = '#a1a1aa';
      ctx.font = '500 15px Inter, system-ui, sans-serif';
      ctx.textAlign = 'right';
      const addrShort = customer.address.length > 52 ? customer.address.slice(0, 50) + '…' : customer.address;
      ctx.fillText(addrShort, W - pad - 20, y + 52);
      y += 96;
    }

    // Item Cards with Customized Mockup Thumbnails
    for (let i = 0; i < cart.length; i++) {
      const item = cart[i];
      drawRoundedRect(ctx, pad, y, cardW, cardH, 20);
      ctx.fillStyle = '#121215';
      ctx.fill();
      ctx.strokeStyle = '#27272a';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Render up to 3 preview mockups side-by-side (Front / Back / Chest)
      const previews = (item.previews && item.previews.length > 0) ? item.previews : [];
      const maxThumbs = Math.min(3, Math.max(1, previews.length));
      const thumbW = maxThumbs === 3 ? 168 : maxThumbs === 2 ? 200 : 230;
      const thumbH = 248;
      const thumbGap = 14;
      const thumbAreaW = maxThumbs * thumbW + (maxThumbs - 1) * thumbGap;

      if (previews.length > 0) {
        for (let t = 0; t < maxThumbs; t++) {
          const tx = pad + 22 + t * (thumbW + thumbGap);
          const ty = y + (cardH - thumbH) / 2;
          drawRoundedRect(ctx, tx, ty, thumbW, thumbH, 12);
          ctx.fillStyle = '#09090b';
          ctx.fill();
          ctx.strokeStyle = '#3f3f46';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          try {
            const img = await loadImg(previews[t].dataUrl);
            ctx.save();
            drawRoundedRect(ctx, tx + 2, ty + 2, thumbW - 4, thumbH - 30, 10);
            ctx.clip();
            ctx.drawImage(img, tx + 2, ty + 2, thumbW - 4, thumbH - 30);
            ctx.restore();
          } catch { /* ignore */ }

          ctx.fillStyle = '#d4ff00';
          ctx.font = '700 13px JetBrains Mono, ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(previews[t].label.toUpperCase(), tx + thumbW / 2, ty + thumbH - 10);
        }
      } else {
        const tx = pad + 22;
        const ty = y + (cardH - thumbH) / 2;
        drawRoundedRect(ctx, tx, ty, 200, thumbH, 12);
        ctx.fillStyle = item.colorHex;
        ctx.fill();
        ctx.strokeStyle = '#3f3f46';
        ctx.stroke();
      }

      // Details Column
      const detailsX = pad + 22 + (previews.length > 0 ? thumbAreaW : 200) + 32;
      const detailsMaxW = W - pad - 28 - detailsX;
      ctx.textAlign = 'left';

      ctx.fillStyle = '#d4ff00';
      ctx.font = '700 15px JetBrains Mono, ui-monospace, monospace';
      ctx.fillText(`ITEM #${i + 1}`, detailsX, y + 48);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 26px Space Grotesk, system-ui, sans-serif';
      ctx.fillText(item.title, detailsX, y + 82);

      ctx.fillStyle = '#d4d4d8';
      ctx.font = '600 18px Inter, system-ui, sans-serif';
      ctx.fillText(`${item.color}  •  Size ${item.size}  •  ${item.placement}`, detailsX, y + 114);

      let lineY = y + 150;
      (item.zones || []).forEach(z => {
        let line = `${z.zone}: ${z.graphic}`;
        if (z.scale !== 95 || z.posX !== 0 || z.posY !== 0) {
          line += ` | ${z.scale}% [X:${z.posX}, Y:${z.posY}]`;
        }
        ctx.fillStyle = '#a1a1aa';
        ctx.font = '500 15px JetBrains Mono, ui-monospace, monospace';
        const wrapped = wrapCanvasText(ctx, line, detailsMaxW).slice(0, 2);
        wrapped.forEach(wLine => {
          if (lineY < y + cardH - 58) {
            ctx.fillText(wLine, detailsX, lineY);
            lineY += 22;
          }
        });
      });

      // Qty + Line Total
      ctx.fillStyle = '#71717a';
      ctx.fillRect(detailsX, y + cardH - 52, detailsMaxW, 1);

      ctx.fillStyle = '#d4d4d8';
      ctx.font = '600 18px JetBrains Mono, ui-monospace, monospace';
      ctx.fillText(`Qty: ${item.qty} × ${formatINR(item.price)}`, detailsX, y + cardH - 22);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#d4ff00';
      ctx.font = '700 24px JetBrains Mono, ui-monospace, monospace';
      ctx.fillText(formatINR(item.price * item.qty), W - pad - 28, y + cardH - 20);

      y += cardH + cardGap;
    }

    // Totals Footer
    const fy = H - footerH - 20;
    drawRoundedRect(ctx, pad, fy, cardW, footerH, 20);
    ctx.fillStyle = '#18181b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(212,255,0,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#a1a1aa';
    ctx.font = '500 18px Inter, system-ui, sans-serif';
    ctx.fillText('Subtotal', pad + 28, fy + 44);
    ctx.fillText('Shipping (India)', pad + 28, fy + 76);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px JetBrains Mono, ui-monospace, monospace';
    ctx.fillText(formatINR(subtotal), W - pad - 28, fy + 44);
    ctx.fillText(shippingLabel, W - pad - 28, fy + 76);

    ctx.fillStyle = '#27272a';
    ctx.fillRect(pad + 28, fy + 92, cardW - 56, 1.5);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 24px Space Grotesk, system-ui, sans-serif';
    ctx.fillText('Grand Total', pad + 28, fy + 124);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#d4ff00';
    ctx.font = '700 30px JetBrains Mono, ui-monospace, monospace';
    ctx.fillText(formatINR(total), W - pad - 28, fy + 124);

    const blob = await canvasToBlob(canvas, 'image/png');
    const dataUrl = canvas.toDataURL('image/png');
    const safeRef = (orderRef || 'PREVIEW').replace(/[^a-zA-Z0-9_-]/g, '');
    return { blob, dataUrl, filename: `CYT-order-${safeRef}.png` };
  }

  function downloadDataUrl(dataUrl, filename) {
    const link = document.createElement('a');
    link.download = filename;
    link.href = dataUrl;
    link.click();
  }

  async function copyBlobImageToClipboard(blob) {
    if (!blob || !navigator.clipboard || typeof window.ClipboardItem === 'undefined') return false;
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
      return true;
    } catch {
      return false;
    }
  }

  async function refreshCheckoutPreview() {
    const body = document.getElementById('orderSheetPreviewBody');
    const status = document.getElementById('orderSheetStatus');
    if (!body) return;
    body.innerHTML = '<div class="order-sheet-loading">Generating customized preview image…</div>';
    if (status) status.textContent = 'Building…';
    try {
      const sheet = await generateOrderSheet(null, 'PREVIEW');
      currentOrderSheet = { ...sheet, message: '', orderRef: '' };
      body.innerHTML = `<img src="${sheet.dataUrl}" alt="Order summary preview with customized t shirt images" class="order-sheet-img" />`;
      if (status) status.textContent = 'Ready to send';
    } catch {
      body.innerHTML = '<div class="order-sheet-loading">Could not build preview image.</div>';
      if (status) status.textContent = 'Error';
    }
  }

  function openCheckoutModal() {
    if (cart.length === 0) return;
    document.getElementById('checkoutFormView').classList.remove('hidden');
    document.getElementById('checkoutSuccessView').classList.add('hidden');
    const hasUploads = cart.some(i => (i.zones || []).some(z => z.isUpload));
    document.getElementById('checkoutUploadNotice').classList.toggle('hidden', !hasUploads);
    clearCheckoutErrors();
    openOverlay('checkoutModal', '#checkoutName');
    refreshCheckoutPreview();
  }

  function closeCheckoutModal() { closeOverlay('checkoutModal'); }

  function openPolicyModal(policyKey) {
    const policy = D.POLICIES[policyKey];
    if (!policy) return;
    document.getElementById('policyModalTitle').textContent = policy.title;
    document.getElementById('policyModalBody').innerHTML = policy.html;
    openOverlay('policyModal', '#closePolicyBtn');
  }

  function closePolicyModal() { closeOverlay('policyModal'); }

  // ---- Checkout Validation & Full Order Summary ----
  function clearCheckoutErrors() {
    ['checkoutName', 'checkoutPhone', 'checkoutAddress'].forEach(id => {
      document.getElementById(id).classList.remove('input-error');
      document.getElementById(`${id}Error`).textContent = '';
    });
  }

  function validateCheckoutForm() {
    clearCheckoutErrors();
    const nameEl = document.getElementById('checkoutName');
    const phoneEl = document.getElementById('checkoutPhone');
    const addrEl = document.getElementById('checkoutAddress');
    const name = nameEl.value.trim();
    const phone = phoneEl.value.trim();
    const address = addrEl.value.trim();
    const digits = phone.replace(/\D/g, '');
    let valid = true;

    if (name.length < 2) {
      nameEl.classList.add('input-error');
      document.getElementById('checkoutNameError').textContent = 'Please enter your full name.';
      valid = false;
    }
    if (digits.length < 10) {
      phoneEl.classList.add('input-error');
      document.getElementById('checkoutPhoneError').textContent = 'Enter a valid 10+ digit phone / WhatsApp number.';
      valid = false;
    }
    if (address.length < 10) {
      addrEl.classList.add('input-error');
      document.getElementById('checkoutAddressError').textContent = 'Enter your full street address, city & PIN code.';
      valid = false;
    }
    return valid ? { name, phone, address } : null;
  }

  function buildOrderMessage(customer, orderRef = '', mediaLinks = null) {
    const { subtotal, shippingLabel, total } = getCartTotals();
    let hasUploads = false;
    let msg = `Hi CYT_clothing! I would like to place an order${orderRef ? ` (${orderRef})` : ''}:\n\n`;

    cart.forEach((item, idx) => {
      msg += `${idx + 1}. ${item.title}\n`;
      msg += `   - Color: ${item.color} | Size: ${item.size}\n`;
      msg += `   - Placement: ${item.placement}\n`;
      (item.zones || []).forEach(z => {
        if (z.isUpload) hasUploads = true;
        msg += `   - ${z.zone}: ${z.graphic}`;
        if (z.scale !== 95 || z.posX !== 0 || z.posY !== 0) {
          msg += ` | Scale ${z.scale}%, X:${z.posX}px, Y:${z.posY}px`;
        }
        msg += `\n`;
      });
      msg += `   - Qty: ${item.qty} x ${formatINR(item.price)} = ${formatINR(item.price * item.qty)}\n\n`;
    });

    msg += `Subtotal: ${formatINR(subtotal)}\n`;
    msg += `Shipping: ${shippingLabel}\n`;
    msg += `Total: ${formatINR(total)}\n\n`;
    msg += `Customer Details:\nName: ${customer.name}\nPhone: ${customer.phone}\nAddress: ${customer.address}`;

    if (mediaLinks && mediaLinks.orderSheetUrl) {
      msg += `\n\nCustomized Order Image:\n${mediaLinks.orderSheetUrl}`;
      if (mediaLinks.artworkUrls && mediaLinks.artworkUrls.length > 0) {
        msg += `\n\nOriginal Uploaded Artwork:`;
        mediaLinks.artworkUrls.forEach(a => {
          msg += `\n- ${a.label}: ${a.url}`;
        });
      }
    } else {
      msg += `\n\nCustomized Order Image: Attached (${orderRef ? `CYT-order-${orderRef.replace('#', '')}.png` : 'Order Sheet PNG'})`;
      if (hasUploads) {
        msg += `\nNote: Original uploaded artwork file(s) will also be shared for crisp 300 DPI printing.`;
      }
    }
    return msg;
  }

  function isCloudUploadConfigured() {
    return Boolean((D.CLOUDINARY_CLOUD_NAME || '').trim() && (D.CLOUDINARY_UPLOAD_PRESET || '').trim());
  }

  async function uploadToCloudinary(fileOrBlob, filename) {
    const cloud = D.CLOUDINARY_CLOUD_NAME.trim();
    const preset = D.CLOUDINARY_UPLOAD_PRESET.trim();
    const formData = new FormData();
    formData.append('file', fileOrBlob, filename);
    formData.append('upload_preset', preset);
    formData.append('folder', 'cyt_orders');
    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image/upload`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) throw new Error('Image upload failed');
    const data = await res.json();
    if (!data || !data.secure_url) throw new Error('Missing uploaded image URL');
    return data.secure_url;
  }

  async function uploadOrderImages(sheet) {
    if (!isCloudUploadConfigured() || !sheet || !sheet.blob) return null;
    try {
      const orderSheetUrl = await uploadToCloudinary(sheet.blob, sheet.filename);
      const artworkUrls = [];
      for (const item of cart) {
        const files = originalUploads.get(item.id);
        if (!files) continue;
        for (const f of files) {
          try {
            const blobRes = await fetch(f.dataUrl);
            const artBlob = await blobRes.blob();
            const url = await uploadToCloudinary(artBlob, f.name);
            artworkUrls.push({ label: `${item.title} (${f.zone})`, url });
          } catch {
            // Continue even if an individual raw artwork upload fails
          }
        }
      }
      return { orderSheetUrl, artworkUrls };
    } catch {
      return null;
    }
  }

  function renderSuccessUploads() {
    const box = document.getElementById('successUploadDownloads');
    const list = document.getElementById('successUploadList');
    if (!box || !list) return;
    const allUploads = [];
    cart.forEach(item => {
      const files = originalUploads.get(item.id);
      if (files) {
        files.forEach(f => allUploads.push({ itemTitle: item.title, ...f }));
      }
    });
    if (allUploads.length === 0) {
      box.classList.add('hidden');
      list.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    list.innerHTML = allUploads.map(u => `
      <a class="upload-dl-link" href="${u.dataUrl}" download="${escapeHtml(u.name)}">
        <span class="upload-dl-name">${escapeHtml(u.zone)}: ${escapeHtml(u.name)}</span>
        ${window.renderIcon('download', 'icon-sm')}
      </a>
    `).join('');
  }

  function openWhatsAppChat() {
    const msg = 'Hi CYT_clothing, I want to customize a T Shirt!';
    safeOpenExternal(`https://wa.me/${D.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`);
  }

  async function shareOrderImageAndText() {
    if (!currentOrderSheet.blob) return false;
    try {
      const file = new File([currentOrderSheet.blob], currentOrderSheet.filename, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `CYT_clothing Order ${currentOrderSheet.orderRef || ''}`.trim(),
          text: currentOrderSheet.message,
        });
        return true;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return true; // user cancelled share sheet
    }
    return false;
  }

  function isWhatsAppApiConfigured() {
    return Boolean((D.WHATSAPP_API_ENDPOINT || '').trim());
  }

  async function sendOrderViaWhatsAppApi({ sheet, caption, orderRef }) {
    const endpoint = D.WHATSAPP_API_ENDPOINT.trim();
    const artworks = [];
    cart.forEach(item => {
      const files = originalUploads.get(item.id);
      if (files) {
        files.forEach(f => artworks.push({ label: `${item.title} (${f.zone})`, name: f.name, dataUrl: f.dataUrl }));
      }
    });
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderRef,
        filename: sheet.filename,
        caption,
        orderImageDataUrl: sheet.dataUrl,
        artworks,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'WhatsApp API request failed');
    }
    return data;
  }

  async function handleWhatsAppOrder(e) {
    if (e) e.preventDefault();
    if (cart.length === 0) {
      showToast('Your cart is empty');
      return;
    }
    const customer = validateCheckoutForm();
    if (!customer) return;

    const btn = document.getElementById('sendWhatsAppBtn');
    const btnLabel = document.getElementById('sendWhatsAppLabel');
    if (btn) btn.disabled = true;
    if (btnLabel) btnLabel.textContent = 'Preparing Order Image…';

    const orderRef = `#CYT-${Math.floor(1000 + Math.random() * 9000)}`;
    const sheet = await generateOrderSheet(customer, orderRef);

    // Priority 1: Automatic real WhatsApp image message via WhatsApp Business Cloud API backend
    if (isWhatsAppApiConfigured()) {
      if (btnLabel) btnLabel.textContent = 'Sending Actual Image to WhatsApp…';
      const apiMsg = buildOrderMessage(customer, orderRef, null);
      try {
        await sendOrderViaWhatsAppApi({ sheet, caption: apiMsg, orderRef });
        currentOrderSheet = { ...sheet, message: apiMsg, orderRef, mediaLinks: null };
        if (btn) btn.disabled = false;
        if (btnLabel) btnLabel.textContent = 'Send Order + Image on WhatsApp';
        document.getElementById('checkoutFormView').classList.add('hidden');
        document.getElementById('checkoutSuccessView').classList.remove('hidden');
        document.getElementById('successOrderPreview').innerHTML = `<img src="${sheet.dataUrl}" alt="Final order summary sheet with customized t shirt images" class="order-sheet-img" />`;
        renderSuccessUploads();
        document.getElementById('successHeading').textContent = 'Order + Image Sent on WhatsApp!';
        document.getElementById('successBody').textContent = `Your actual customized Order Image and details (${orderRef}) were sent straight to CYT_clothing on WhatsApp.`;
        return;
      } catch (err) {
        showToast('Auto-send failed — opening WhatsApp fallback.');
      }
    }

    // Priority 2: Cloudinary link hook (only if configured)
    let mediaLinks = null;
    if (isCloudUploadConfigured()) {
      if (btnLabel) btnLabel.textContent = 'Uploading Image for WhatsApp…';
      mediaLinks = await uploadOrderImages(sheet);
    }

    const msg = buildOrderMessage(customer, orderRef, mediaLinks);
    currentOrderSheet = { ...sheet, message: msg, orderRef, mediaLinks };

    if (btn) btn.disabled = false;
    if (btnLabel) btnLabel.textContent = 'Send Order + Image on WhatsApp';

    // Show confirmation screen with generated image
    document.getElementById('checkoutFormView').classList.add('hidden');
    document.getElementById('checkoutSuccessView').classList.remove('hidden');
    document.getElementById('successOrderPreview').innerHTML = `<img src="${sheet.dataUrl}" alt="Final order summary sheet with customized t shirt images" class="order-sheet-img" />`;
    renderSuccessUploads();

    if (mediaLinks && mediaLinks.orderSheetUrl) {
      safeOpenExternal(`https://wa.me/${D.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`);
      document.getElementById('successHeading').textContent = 'WhatsApp Opened With Image Link!';
      document.getElementById('successBody').textContent = 'Your customized Order Image (and any uploaded artwork) was uploaded automatically and linked directly inside the WhatsApp message. Just hit Send!';
      return;
    }

    // Priority 3: Mobile native share sheet (sends actual IMAGE + TEXT together directly into WhatsApp)
    const shared = await shareOrderImageAndText();
    if (shared) {
      document.getElementById('successHeading').textContent = 'Ready to Send in WhatsApp!';
      document.getElementById('successBody').textContent = 'Pick WhatsApp in your share menu to send both the customized Order Image PNG and full order details together.';
      return;
    }

    // 3. Desktop fallback: copy image + download PNG + open WhatsApp with full order text
    const copiedImg = await copyBlobImageToClipboard(sheet.blob);
    downloadDataUrl(sheet.dataUrl, sheet.filename);
    safeOpenExternal(`https://wa.me/${D.WHATSAPP_NUMBER}?text=${encodeURIComponent(msg)}`);

    document.getElementById('successHeading').textContent = 'WhatsApp Opened + Image Saved!';
    document.getElementById('successBody').textContent = copiedImg
      ? 'We copied your customized Order Image (press Ctrl+V in WhatsApp) AND saved it to Downloads. Send the message + image in WhatsApp to confirm!'
      : 'We saved your customized Order Image PNG to Downloads and opened WhatsApp with your full order text. Attach the downloaded PNG in WhatsApp to confirm!';
  }

  async function handleCopyOrderSummary() {
    if (cart.length === 0) {
      showToast('Your cart is empty');
      return;
    }
    const customer = validateCheckoutForm();
    if (!customer) return;

    const msg = buildOrderMessage(customer);
    try {
      await navigator.clipboard.writeText(msg);
      showToast('Order summary copied! Paste in IG DM or email.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = msg;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('Order summary copied!');
    }
  }

  // ---- Toast ----
  let toastTimer = null;
  function showToast(msg) {
    const toast = document.getElementById('toast');
    document.getElementById('toastMsg').textContent = msg;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 2800);
  }

  // ---- Event Binding ----
  function bindEvents() {
    // Mobile menu
    const mobileMenuBtn = document.getElementById('mobileMenuBtn');
    const mobileMenu = document.getElementById('mobileMenu');
    mobileMenuBtn.addEventListener('click', () => {
      const expanded = mobileMenu.classList.toggle('hidden') === false;
      mobileMenuBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    });
    mobileMenu.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        mobileMenu.classList.add('hidden');
        mobileMenuBtn.setAttribute('aria-expanded', 'false');
      });
    });

    // Hero carousel controls
    document.getElementById('heroPrevBtn').addEventListener('click', prevHeroSlide);
    document.getElementById('heroNextBtn').addEventListener('click', nextHeroSlide);
    document.getElementById('heroPauseBtn').addEventListener('click', () => {
      heroUserPaused = !heroUserPaused;
      updateCarouselPauseButton();
      if (heroUserPaused) clearInterval(heroTimer);
      else startHeroTimer();
    });
    document.getElementById('heroCustomizeBtn').addEventListener('click', () => {
      const item = featuredDrops[currentHeroSlide];
      if (item) loadGalleryIntoStudio(item.id);
    });
    const carouselCard = document.getElementById('heroCarouselCard');
    carouselCard.addEventListener('mouseenter', () => { heroHoverPaused = true; clearInterval(heroTimer); });
    carouselCard.addEventListener('mouseleave', () => { heroHoverPaused = false; startHeroTimer(); });
    carouselCard.addEventListener('focusin', () => { heroHoverPaused = true; clearInterval(heroTimer); });
    carouselCard.addEventListener('focusout', () => { heroHoverPaused = false; startHeroTimer(); });

    // Studio view tabs
    ['front', 'back', 'chest'].forEach(zone => {
      document.getElementById(`viewTab-${zone}`).addEventListener('click', () => setStudioView(zone));
    });

    document.getElementById('resetViewBtn').addEventListener('click', resetCurrentView);
    document.getElementById('exportMockupBtn').addEventListener('click', exportMockupPng);
    document.getElementById('addToCartBtn').addEventListener('click', addCustomTeeToCart);

    // Upload click & drag-and-drop (supports multiple images at once, keeps previous images!)
    const uploadInput = document.getElementById('imageUploadInput');
    const uploadZone = document.getElementById('uploadDropzone');
    uploadInput.addEventListener('change', e => handleArtworkFiles(e.target.files));
    uploadInput.addEventListener('cancel', () => { pendingWaSendAfterUpload = false; pendingSlotIndex = null; });
    uploadZone.addEventListener('dragover', e => { e.preventDefault(); uploadZone.classList.add('dragover'); });
    uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
    uploadZone.addEventListener('drop', e => {
      e.preventDefault();
      uploadZone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) handleArtworkFiles(e.dataTransfer.files);
    });

    // Scale, X-Axis & Y-Axis Sliders (control the currently selected layer)
    document.getElementById('scaleSlider').addEventListener('input', e => {
      const layer = getActiveLayer();
      if (!layer) return;
      const val = parseInt(e.target.value, 10);
      layer.scale = val;
      document.getElementById('scaleValue').textContent = `${val}%`;
      applyArtworkTransform();
      saveStudioDraft();
    });
    document.getElementById('posXSlider').addEventListener('input', e => {
      const layer = getActiveLayer();
      if (!layer) return;
      const val = parseInt(e.target.value, 10);
      layer.posX = val;
      document.getElementById('posXValue').textContent = `${val}px`;
      applyArtworkTransform();
      saveStudioDraft();
    });
    document.getElementById('posYSlider').addEventListener('input', e => {
      const layer = getActiveLayer();
      if (!layer) return;
      const val = parseInt(e.target.value, 10);
      layer.posY = val;
      document.getElementById('posYValue').textContent = `${val}px`;
      applyArtworkTransform();
      saveStudioDraft();
    });

    // Cart Drawer
    document.getElementById('openCartBtn').addEventListener('click', openCart);
    document.getElementById('closeCartBtn').addEventListener('click', closeCart);
    document.getElementById('cartBackdrop').addEventListener('click', closeCart);
    document.getElementById('clearCartBtn').addEventListener('click', clearCart);
    document.getElementById('checkoutBtn').addEventListener('click', openCheckoutModal);

    // Checkout Modal
    document.getElementById('closeCheckoutBtn').addEventListener('click', closeCheckoutModal);
    document.getElementById('checkoutBackdrop').addEventListener('click', closeCheckoutModal);
    document.getElementById('checkoutForm').addEventListener('submit', handleWhatsAppOrder);
    document.getElementById('copySummaryBtn').addEventListener('click', handleCopyOrderSummary);
    document.getElementById('downloadOrderImgBtn').addEventListener('click', () => {
      if (currentOrderSheet.dataUrl) {
        downloadDataUrl(currentOrderSheet.dataUrl, currentOrderSheet.filename);
        showToast('Order Image PNG downloaded!');
      }
    });
    document.getElementById('copyOrderImgBtn').addEventListener('click', async () => {
      const ok = await copyBlobImageToClipboard(currentOrderSheet.blob);
      showToast(ok ? 'Image copied! Paste (Ctrl+V) in WhatsApp.' : 'Copy unsupported — use Download Image.');
    });
    document.getElementById('successDownloadImgBtn').addEventListener('click', () => {
      if (currentOrderSheet.dataUrl) {
        downloadDataUrl(currentOrderSheet.dataUrl, currentOrderSheet.filename);
        showToast('Order Image PNG saved!');
      }
    });
    document.getElementById('successCopyImgBtn').addEventListener('click', async () => {
      const ok = await copyBlobImageToClipboard(currentOrderSheet.blob);
      showToast(ok ? 'Image copied! Paste (Ctrl+V) in WhatsApp.' : 'Copy unsupported — use Save Image PNG.');
    });
    document.getElementById('successShareBtn').addEventListener('click', async () => {
      const ok = await shareOrderImageAndText();
      if (!ok) showToast('Share sheet unavailable — use Save Image PNG + Open WhatsApp.');
    });
    document.getElementById('successOpenWaBtn').addEventListener('click', () => {
      if (currentOrderSheet.message) {
        safeOpenExternal(`https://wa.me/${D.WHATSAPP_NUMBER}?text=${encodeURIComponent(currentOrderSheet.message)}`);
      } else {
        openWhatsAppChat();
      }
    });
    document.getElementById('clearCartAfterOrderBtn').addEventListener('click', () => {
      clearCart();
      closeCheckoutModal();
      closeCart();
    });
    document.getElementById('keepCartBtn').addEventListener('click', closeCheckoutModal);

    // Policy Modal
    document.getElementById('closePolicyBtn').addEventListener('click', closePolicyModal);
    document.getElementById('policyBackdrop').addEventListener('click', closePolicyModal);
    document.querySelectorAll('[data-policy]').forEach(btn => {
      btn.addEventListener('click', () => openPolicyModal(btn.getAttribute('data-policy')));
    });

    // WhatsApp chat buttons & 4-slot upload modal button
    const sendImageWaBtn = document.getElementById('sendImageWaBtn');
    if (sendImageWaBtn) {
      sendImageWaBtn.addEventListener('click', openWaUploadModal);
    }
    document.getElementById('closeWaUploadBtn').addEventListener('click', closeWaUploadModal);
    document.getElementById('waUploadBackdrop').addEventListener('click', closeWaUploadModal);
    document.getElementById('waSlotFileInput').addEventListener('change', e => handleWaSlotFile(e.target.files[0]));
    document.getElementById('waSendAllSlotsBtn').addEventListener('click', sendUploadedImageOnWhatsApp);
    document.querySelectorAll('[data-wa-chat]').forEach(btn => {
      btn.addEventListener('click', openWhatsAppChat);
    });

    // Global Keyboard Accessibility (Escape + Focus Trap)
    document.addEventListener('keydown', e => {
      if (!activeModalId) return;
      if (e.key === 'Escape') {
        if (activeModalId === 'policyModal') closePolicyModal();
        else if (activeModalId === 'waUploadModal') closeWaUploadModal();
        else if (activeModalId === 'checkoutModal') closeCheckoutModal();
        else if (activeModalId === 'cartDrawerOverlay') closeCart();
        return;
      }
      if (e.key === 'Tab') {
        const container = document.getElementById(activeModalId);
        const focusable = getFocusableElements(container);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });
  }

  // ---- Init ----
  document.addEventListener('DOMContentLoaded', () => {
    loadPersistedState();
    hydrateIcons();
    renderHeroCarousel();
    renderColorSwatches();
    renderSizeButtons();
    renderPlacementButtons();
    renderPresetGraphics();
    renderGallery();
    syncControlsToActiveView();
    updateStudio();
    updateCartUI();
    bindEvents();
  });
})();
