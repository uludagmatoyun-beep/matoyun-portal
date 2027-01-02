/* ==========================================================================
   MATOYUN AKADEMİ — FIREBASE CANLI VERİTABANI, GOOGLE GİRİŞ VE VİTRİN
   ========================================================================== */
(function (global) {
  'use strict';

  const { ZipGameEngine, COVER_SVGS } = global.MatOyunData;

  /* ------------------------------------------------------------------------
     FIREBASE YAPILANDIRMASI VE YETKİLİ YÖNETİCİ E-POSTALARI
     ------------------------------------------------------------------------ */
  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyCS3dXq7fBB5PuO_A_t0XnuigNyRyqwhSk",
    authDomain: "matoyun-akademi.firebaseapp.com",
    databaseURL: "https://matoyun-akademi-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "matoyun-akademi",
    storageBucket: "matoyun-akademi.firebasestorage.app",
    messagingSenderId: "310922822721",
    appId: "1:310922822721:web:6910dbd0e331c5a80572c0",
    measurementId: "G-FZQ2XQD4CF"
  };

  // Menekşe Hoca'nın e-posta adresini ileride bu diziye virgülle ekleyebilirsin:
  const ADMIN_EMAILS = [
    'uludagmatoyun@gmail.com'
  ];

  firebase.initializeApp(FIREBASE_CONFIG);
  const auth = firebase.auth();
  const db = firebase.database();
  const googleProvider = new firebase.auth.GoogleAuthProvider();

  const THEME_KEY = 'matoyun_portal_theme_v1';
  const LIKED_GAMES_KEY = 'matoyun_liked_games_v1'; 
  const HERO_ROTATE_MS = 6000;
  const MAX_PACKAGE_BYTES = 7 * 1024 * 1024; // 7 MB
  const AUDIT_REPORT_BASE = 'https://matoyun-rapor.uludagmatoyun.workers.dev/?id='; 

  const state = {
    games: [],
    loadingGames: true,
    currentUser: null,
    isAdmin: false,
    activeView: 'showcase',
    editingGameId: null, 
    searchQuery: '',
    selectedGrade: 'all',
    selectedTerm: 'all',
    selectedTopic: 'all',
    sortBy: 'newest',     
    adminStatusFilter: 'pending',
    submitSourceMode: 'package',
    draftCoverDataUrl: '',
    draftPackageKind: '',
    draftZipBuffer: null,
    draftZipFiles: [],
    draftHtmlContent: '',
    draftPackageFileName: '',
    activePlayerGame: null,
    activeGuideGame: null,
    reports: [],
    activeReportGame: null, 
    handledInitialDeepLink: false,
    heroIndex: 0,
    heroTimerId: null,
    scoreA: 0,
    scoreB: 0,
    timerPresetSec: 120,
    timerRemainingSec: 120,
    timerIntervalId: null
  };

  /* ------------------------------------------------------------------------
     YARDIMCI FONKSİYONLAR
     ------------------------------------------------------------------------ */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function arrayBufferToBase64(buffer) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || '');
        const idx = str.indexOf(',');
        resolve(idx >= 0 ? str.slice(idx + 1) : str);
      };
      reader.onerror = () => reject(reader.error || new Error('Dosya kodlanamadı.'));
      reader.readAsDataURL(new Blob([buffer]));
    });
  }

  function base64ToArrayBuffer(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function showToast(message) {
    const stack = document.getElementById('toastStack');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
        <circle cx="12" cy="12" r="10"></circle>
        <line x1="12" y1="16" x2="12" y2="12"></line>
        <line x1="12" y1="8" x2="12.01" y2="8"></line>
      </svg>
      <span>${escapeHtml(message)}</span>`;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3600);
  }

  function recordGamePlay(game) {
    if (!game || !game.id) return;
    const id = String(game.id);
    if (id.startsWith('draft-') || id.startsWith('admin-inspect-')) return;
    if (game.status && game.status !== 'approved') return;

    const sessionKey = `matoyun_played_${id}`;
    try {
      if (sessionStorage.getItem(sessionKey)) return;
      sessionStorage.setItem(sessionKey, '1');
    } catch (e) {}

    db.ref(`games/${id}/plays`).transaction(cur => (Number(cur) || 0) + 1).catch(() => {});
  } 

  function getLikedGamesMap() {
    try {
      return JSON.parse(localStorage.getItem(LIKED_GAMES_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function isGameLiked(gameId) {
    return Boolean(getLikedGamesMap()[gameId]);
  }

  function toggleGameLike(gameId) {
    if (!gameId) return;
    const map = getLikedGamesMap();
    const willLike = !map[gameId];
    if (willLike) map[gameId] = true;
    else delete map[gameId];

    try {
      localStorage.setItem(LIKED_GAMES_KEY, JSON.stringify(map));
    } catch (e) {}

    db.ref(`games/${gameId}/likes`).transaction(cur => {
      const next = (Number(cur) || 0) + (willLike ? 1 : -1);
      return next < 0 ? 0 : next;
    }).catch(() => showToast('Beğeni kaydedilemedi.'));
  } 
   
  function showCustomDialog({
    title = 'İşlem Onayı',
    message = '',
    mode = 'confirm',
    placeholder = '',
    confirmText = 'Onayla',
    cancelText = 'Vazgeç',
    danger = false
  }) {
    return new Promise(resolve => {
      const modal = document.getElementById('customDialogModal');
      const titleEl = document.getElementById('customDialogTitle');
      const msgEl = document.getElementById('customDialogMessage');
      const inputWrap = document.getElementById('customDialogInputWrap');
      const inputEl = document.getElementById('customDialogInput');
      const confirmBtn = document.getElementById('customDialogConfirm');
      const cancelBtn = document.getElementById('customDialogCancel');
      const closeBtn = document.getElementById('customDialogClose');

      titleEl.textContent = title;
      msgEl.textContent = message;
      confirmBtn.textContent = confirmText;
      cancelBtn.textContent = cancelText;
      confirmBtn.classList.toggle('btn-danger-solid', Boolean(danger));

      if (mode === 'prompt') {
        inputWrap.classList.remove('hidden');
        inputEl.value = '';
        inputEl.placeholder = placeholder || 'Notunuzu yazın...';
      } else {
        inputWrap.classList.add('hidden');
      }

      modal.classList.remove('hidden');
      if (mode === 'prompt') setTimeout(() => inputEl.focus(), 50);

      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          cleanup(mode === 'prompt' ? null : false);
        }
      };

      const cleanup = (result) => {
        modal.classList.add('hidden');
        document.removeEventListener('keydown', onKeyDown);
        confirmBtn.onclick = null;
        cancelBtn.onclick = null;
        closeBtn.onclick = null;
        modal.onclick = null;
        resolve(result);
      };

      document.addEventListener('keydown', onKeyDown);
      confirmBtn.onclick = () => cleanup(mode === 'prompt' ? inputEl.value.trim() : true);
      cancelBtn.onclick = () => cleanup(mode === 'prompt' ? null : false);
      closeBtn.onclick = () => cleanup(mode === 'prompt' ? null : false);
      modal.onclick = (e) => {
        if (e.target === modal) cleanup(mode === 'prompt' ? null : false);
      };
    });
  } 
   
  function renderCoverMarkup(game) {
    const fallbackSvg = COVER_SVGS[game.fallbackSvgKey] || COVER_SVGS.generic;
    if (game.coverUrl && game.coverUrl.trim()) {
      return `
        <img
          src="${escapeHtml(game.coverUrl)}"
          alt="${escapeHtml(game.title)}"
          loading="lazy"
          onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.classList.remove('hidden');"
        />
        <div class="cover-fallback hidden">${fallbackSvg}</div>`;
    }
    return `<div class="cover-fallback">${fallbackSvg}</div>`;
  }

  function getSourceLabel(game) {
    if (game.sourceType === 'zip') return 'ZIP Paketi';
    if (game.sourceType === 'path') return 'Yerel HTML5';
    if (game.sourceType === 'file') return 'Yüklü HTML5';
    return 'Web HTML5';
  }

  function getApprovedGames() {
    return state.games.filter(g => g.status === 'approved');
  }

  /* ------------------------------------------------------------------------
     GOOGLE AUTH (YÖNETİCİ ROL TANIMA)
     ------------------------------------------------------------------------ */
  async function handleGoogleLogin() {
    try {
      await auth.signInWithPopup(googleProvider);
    } catch (err) {
      if (err && err.code === 'auth/popup-closed-by-user') return;
      showToast('Giriş yapılamadı: ' + (err.message || 'Bilinmeyen hata'));
    }
  }

  async function handleGoogleLogout() {
    try {
      await auth.signOut();
      showToast('Oturum kapatıldı.');
    } catch (err) {
      showToast('Çıkış yapılırken hata oluştu.');
    }
  }

  function updateAuthUI() {
    const loginBtn = document.getElementById('googleLoginBtn');
    const userWrap = document.getElementById('userMenuWrap');
    const emailLabel = document.getElementById('userEmailLabel');
    const adminTab = document.getElementById('adminNavTab');
    const myGamesTab = document.getElementById('myGamesNavTab');
    const submitAuthNotice = document.getElementById('submitAuthNotice');

    if (state.currentUser) {
      loginBtn.classList.add('hidden');
      userWrap.classList.remove('hidden');
      emailLabel.textContent = state.currentUser.email || state.currentUser.displayName || 'Kullanıcı';
      emailLabel.title = state.currentUser.email || '';
    } else {
      loginBtn.classList.remove('hidden');
      userWrap.classList.add('hidden');
      emailLabel.textContent = '';
    }

    if (myGamesTab) myGamesTab.classList.toggle('hidden', !state.currentUser);
    if (submitAuthNotice) submitAuthNotice.classList.toggle('hidden', Boolean(state.currentUser));

    adminTab.classList.toggle('hidden', !state.isAdmin);
    if (!state.isAdmin && state.activeView === 'admin') {
      setActiveView('showcase');
    }
    if (!state.currentUser && state.activeView === 'mygames') {
      setActiveView('showcase');
    }
    if (state.activeView === 'admin') renderAdminPanel();
    if (state.activeView === 'mygames') renderMyGamesPanel();
  }

  /* ------------------------------------------------------------------------
     ÖNE ÇIKANLAR DÖNGÜSÜ (CAROUSEL)
     ------------------------------------------------------------------------ */
  function stopHeroAutoplay() {
    if (state.heroTimerId) {
      clearInterval(state.heroTimerId);
      state.heroTimerId = null;
    }
  }

  function startHeroAutoplay() {
    stopHeroAutoplay();
    const approved = getApprovedGames();
    if (approved.length <= 1) return;
    state.heroTimerId = setInterval(() => {
      if (state.activeView !== 'showcase') return;
      const list = getApprovedGames();
      if (list.length <= 1) {
        stopHeroAutoplay();
        return;
      }
      state.heroIndex = (state.heroIndex + 1) % list.length;
      renderHero(true);
    }, HERO_ROTATE_MS);
  }

  function renderHero(keepTimer) {
    const container = document.getElementById('heroContainer');
    const approved = getApprovedGames();

    if (approved.length === 0) {
      stopHeroAutoplay();
      container.innerHTML = '';
      return;
    }

    const ordered = [...approved].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0));
    if (state.heroIndex >= ordered.length) state.heroIndex = 0;
    const current = ordered[state.heroIndex];
    const hasMultiple = ordered.length > 1;

    const buildContentHtml = (item) => `
      <div class="hero-kicker">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
        </svg>
        <span>Öne Çıkan Bölüm Oyunu • ${escapeHtml(item.term || '2026-2027 Güz')}</span>
      </div>
      <h1 class="hero-title">${escapeHtml(item.title)}</h1>
      <p class="hero-desc">${escapeHtml(item.description)}</p>
      <div class="hero-meta">
        <span class="hero-pill">${escapeHtml(item.grade)}. Sınıf</span>
        <span class="hero-pill">${escapeHtml(item.topic)}</span>
        ${item.outcome ? `<span class="hero-pill" style="font-family:var(--font-mono);">${escapeHtml(item.outcome)}</span>` : ''}
        <span class="hero-pill">Yapımcı: ${escapeHtml(item.creator)}</span>
      </div>
      <div class="hero-actions">
        <button class="btn btn-hero-play" data-play-id="${escapeHtml(item.id)}">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>
          <span>Hemen Oyna</span>
        </button>
        <button class="btn btn-hero-ghost" data-guide-id="${escapeHtml(item.id)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
          </svg>
          <span>Öğretmen Kılavuzu</span>
        </button>
      </div>`;

    const existingCard = document.getElementById('heroCardEl');
    const canUpdateInPlace = existingCard && Number(existingCard.dataset.heroCount) === ordered.length;

    if (canUpdateInPlace) {
      const mediaEl = document.getElementById('heroMediaEl');
      const contentEl = document.getElementById('heroContentEl');

      mediaEl.innerHTML = renderCoverMarkup(current);
      contentEl.innerHTML = buildContentHtml(current);

      // Görsel ve metin geçiş animasyonunu yumuşakça tetikle
      mediaEl.classList.remove('hero-anim');
      contentEl.classList.remove('hero-anim');
      void mediaEl.offsetWidth;
      mediaEl.classList.add('hero-anim');
      contentEl.classList.add('hero-anim');

      // Noktaları silmeden sadece aktif sınıfını kaydır
      existingCard.querySelectorAll('.hero-dot').forEach((dot, i) => {
        dot.classList.toggle('active', i === state.heroIndex);
      });
    } else {
      container.innerHTML = `
        <article class="hero-card" id="heroCardEl" data-hero-count="${ordered.length}">
          <div class="hero-media hero-anim" id="heroMediaEl">${renderCoverMarkup(current)}</div>
          <div class="hero-body">
            <div class="hero-content hero-anim" id="heroContentEl" style="display:flex; flex-direction:column; gap:inherit;">
              ${buildContentHtml(current)}
            </div>
            ${hasMultiple ? `
              <div class="hero-carousel-nav">
                <button type="button" class="hero-nav-btn" id="heroPrevBtn" aria-label="Önceki oyun">‹</button>
                <div class="hero-dots">
                  ${ordered.map((g, i) => `
                    <button type="button" class="hero-dot ${i === state.heroIndex ? 'active' : ''}" data-hero-idx="${i}" aria-label="${escapeHtml(g.title)}"></button>
                  `).join('')}
                </div>
                <button type="button" class="hero-nav-btn" id="heroNextBtn" aria-label="Sonraki oyun">›</button>
              </div>` : ''}
          </div>
        </article>`;

      if (hasMultiple) {
        const heroCardEl = document.getElementById('heroCardEl');
        heroCardEl.addEventListener('mouseenter', stopHeroAutoplay);
        heroCardEl.addEventListener('mouseleave', startHeroAutoplay);

        document.getElementById('heroPrevBtn').addEventListener('click', () => {
          const len = getApprovedGames().length;
          if (len <= 1) return;
          state.heroIndex = (state.heroIndex - 1 + len) % len;
          renderHero(false);
        });
        document.getElementById('heroNextBtn').addEventListener('click', () => {
          const len = getApprovedGames().length;
          if (len <= 1) return;
          state.heroIndex = (state.heroIndex + 1) % len;
          renderHero(false);
        });
        container.querySelectorAll('[data-hero-idx]').forEach(dot => {
          dot.addEventListener('click', () => {
            state.heroIndex = Number(dot.dataset.heroIdx);
            renderHero(false);
          });
        });
      }
    }

    const playBtn = container.querySelector('[data-play-id]');
    if (playBtn) playBtn.addEventListener('click', () => openGameById(current.id));
    const guideBtn = container.querySelector('[data-guide-id]');
    if (guideBtn) guideBtn.addEventListener('click', () => openGuideById(current.id));

    if (!keepTimer) startHeroAutoplay();
  }

  /* ------------------------------------------------------------------------
     FİLTRELER VE KART IZGARASI
     ------------------------------------------------------------------------ */
  function renderFilters() {
    const approved = getApprovedGames();

    const termSelect = document.getElementById('termFilterSelect');
    const terms = Array.from(new Set(approved.map(g => g.term || '2026-2027 Güz'))).sort().reverse();
    if (state.selectedTerm !== 'all' && !terms.includes(state.selectedTerm)) state.selectedTerm = 'all';
    termSelect.innerHTML = `<option value="all">Tüm Dönemler (${approved.length})</option>` +
      terms.map(t => {
        const c = approved.filter(g => (g.term || '2026-2027 Güz') === t).length;
        return `<option value="${escapeHtml(t)}" ${state.selectedTerm === t ? 'selected' : ''}>${escapeHtml(t)} (${c})</option>`;
      }).join('');

    const grades = ['all', '5', '6', '7', '8', '5-6', '7-8', '5-8'];
    const gradeContainer = document.getElementById('gradeFilterContainer');
    const termScoped = state.selectedTerm === 'all'
      ? approved
      : approved.filter(g => (g.term || '2026-2027 Güz') === state.selectedTerm);

    gradeContainer.innerHTML = grades
      .map(gr => ({
        gr,
        count: gr === 'all' ? termScoped.length : termScoped.filter(g => g.grade === gr).length
      }))
      .filter(item => item.gr === 'all' || item.count > 0 || state.selectedGrade === item.gr)
      .map(({ gr, count }) => {
        const label = gr === 'all' ? 'Tümü' : (gr === '5-8' ? 'Tüm Sınıflar (5–8)' : `${gr}. Sınıf`);
        const active = state.selectedGrade === gr ? 'active' : '';
        return `
          <button class="filter-pill ${active}" data-grade="${gr}">
            <span>${label}</span>
            <span class="pill-count">${count}</span>
          </button>`;
      }).join('');

    gradeContainer.querySelectorAll('[data-grade]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedGrade = btn.dataset.grade;
        renderFilters();
        renderGamesGrid();
      });
    });

    const topics = Array.from(new Set(approved.map(g => g.topic).filter(Boolean)));
    const topicContainer = document.getElementById('topicFilterContainer');
    topicContainer.innerHTML = `
      <span class="topic-label">Konu / Kazanım:</span>
      <button class="topic-chip ${state.selectedTopic === 'all' ? 'active' : ''}" data-topic="all">Tüm Konular</button>
      ${topics.map(t => `
        <button class="topic-chip ${state.selectedTopic === t ? 'active' : ''}" data-topic="${escapeHtml(t)}">${escapeHtml(t)}</button>
      `).join('')}`;

    topicContainer.querySelectorAll('[data-topic]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedTopic = btn.dataset.topic;
        renderFilters();
        renderGamesGrid();
      });
    });
  }

  function buildGameCardHtml(game, isPreview, isPopular = false) {
    const liked = !isPreview && isGameLiked(game.id); 
    return `
      <article class="game-card" ${isPreview ? '' : `data-card-game-id="${escapeHtml(game.id)}"`}>
        <div class="card-cover">
          ${renderCoverMarkup(game)}
          <div class="card-badges">
            <span class="grade-badge">${escapeHtml(game.grade)}. Sınıf</span>
          </div>
          ${isPopular ? `
            <span class="popular-badge">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
              </svg>
              <span>Popüler</span>
            </span>` : ''}
        </div>
        <div class="card-body">
          <div class="card-tags">
            <span class="tag-topic">${escapeHtml(game.topic || 'Matematik')}</span>
            ${game.outcome ? `<span class="tag-code">${escapeHtml(game.outcome)}</span>` : ''}
            ${game.term ? `<span class="tag-term">${escapeHtml(game.term)}</span>` : ''}
          </div>
          <h3 class="card-title">${escapeHtml(game.title || 'Adsız Oyun')}</h3>
          <p class="card-desc">${escapeHtml(game.description || 'Oyun açıklaması burada görünecek.')}</p>
          <div class="card-footer">
            <div class="creator-info" title="${escapeHtml(game.creator)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                <circle cx="12" cy="7" r="4"></circle>
              </svg>
              <span>${escapeHtml(game.creator || 'Öğrenci Yapımı')}</span>
            </div>
            <div class="card-actions">
              <button class="icon-btn icon-btn-sm like-btn ${liked ? 'is-liked' : ''}" ${isPreview ? 'type="button" disabled' : `data-like-id="${escapeHtml(game.id)}"`} title="Faydalı Buldum / Beğen" aria-label="Beğen">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="${liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
                </svg>
                <span>${Number(game.likes || 0)}</span>
              </button>
              <button class="icon-btn icon-btn-sm" ${isPreview ? 'type="button" disabled' : `data-guide-id="${escapeHtml(game.id)}"`} title="Öğretmen Kılavuzu" aria-label="Öğretmen Kılavuzu">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
                </svg>
              </button>
              <button class="icon-btn icon-btn-sm" ${isPreview ? 'type="button" disabled' : `data-share-id="${escapeHtml(game.id)}"`} title="Link ve QR Kod" aria-label="Link ve QR Kod">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="3" width="7" height="7"></rect>
                  <rect x="14" y="3" width="7" height="7"></rect>
                  <rect x="3" y="14" width="7" height="7"></rect>
                  <path d="M14 14h3v3h-3zM20 14v3h-3M14 20h6"></path>
                </svg>
              </button>
              <button class="btn btn-primary btn-sm" ${isPreview ? 'type="button" disabled' : `data-play-id="${escapeHtml(game.id)}"`}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>
                <span>Oyna</span>
              </button>
            </div>
          </div>
        </div>
      </article>`;
  }

  function renderGamesGrid() {
    const grid = document.getElementById('gamesGrid');
    const countEl = document.getElementById('resultsCount');
    const q = state.searchQuery.trim().toLowerCase();

    if (state.loadingGames) {
      countEl.textContent = 'Yükleniyor...';
      grid.innerHTML = `<div class="empty-state"><h3>Arşiv yükleniyor...</h3><p>Ortak veritabanına bağlanılıyor.</p></div>`;
      return;
    }

    const approved = getApprovedGames();
    if (approved.length === 0) {
      countEl.textContent = '0 materyal listeleniyor';
      grid.innerHTML = `
        <div class="empty-state">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="color:var(--text-muted);">
            <rect x="3" y="3" width="18" height="18" rx="3"></rect>
            <line x1="12" y1="8" x2="12" y2="16"></line>
            <line x1="8" y1="12" x2="16" y2="12"></line>
          </svg>
          <h3>Bölüm arşivinde henüz yayınlanmış oyun yok</h3>
          <p>Öğrenciler "Oyun Gönder" sekmesinden oyun yükleyip hoca onayı aldığında materyaller burada listelenecektir.</p>
          <button class="btn btn-primary btn-sm" id="emptyGoSubmitBtn">Oyun Gönder</button>
        </div>`;
      document.getElementById('emptyGoSubmitBtn').addEventListener('click', () => setActiveView('submit'));
      return;
    }

        const topPlayedIds = new Set(
      [...approved]
        .filter(g => Number(g.plays || 0) >= 5)
        .sort((a, b) => Number(b.plays || 0) - Number(a.plays || 0))
        .slice(0, 3)
        .map(g => g.id)
    );

    const sorted = [...approved].sort((a, b) => {
      if (state.sortBy === 'popular') {
        const diff = Number(b.plays || 0) - Number(a.plays || 0);
        if (diff !== 0) return diff;
        return (b.createdAt || 0) - (a.createdAt || 0);
      }
      return (b.featured ? 1 : 0) - (a.featured ? 1 : 0);
    });

    const filtered = sorted.filter(g => {
      if (state.selectedTerm !== 'all' && (g.term || '2026-2027 Güz') !== state.selectedTerm) return false;
      if (state.selectedGrade !== 'all' && g.grade !== state.selectedGrade) return false;
      if (state.selectedTopic !== 'all' && g.topic !== state.selectedTopic) return false;
      if (q) {
        const hay = `${g.title} ${g.creator} ${g.topic} ${g.outcome} ${g.term} ${g.description} ${g.misconception || ''} ${g.grade}. sınıf`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    countEl.textContent = `${filtered.length} materyal listeleniyor`;

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>Seçili filtrelere uygun materyal bulunamadı</h3>
          <p>Arama metnini değiştirebilir veya filtreleri sıfırlayabilirsiniz.</p>
          <button class="btn btn-secondary btn-sm" id="clearAllFiltersBtn">Filtreleri Sıfırla</button>
        </div>`;
      document.getElementById('clearAllFiltersBtn').addEventListener('click', () => {
        state.searchQuery = '';
        state.selectedGrade = 'all';
        state.selectedTerm = 'all';
        state.selectedTopic = 'all';
        document.getElementById('searchInput').value = '';
        document.getElementById('searchClearBtn').classList.add('hidden');
        renderFilters();
        renderGamesGrid();
      });
      return;
    }

    grid.innerHTML = filtered.map(g => buildGameCardHtml(g, false, topPlayedIds.has(g.id))).join('');
    grid.querySelectorAll('[data-play-id]').forEach(btn => {
      btn.addEventListener('click', () => openGameById(btn.dataset.playId));
    });
    grid.querySelectorAll('[data-guide-id]').forEach(btn => {
      btn.addEventListener('click', () => openGuideById(btn.dataset.guideId));
    });
    grid.querySelectorAll('[data-share-id]').forEach(btn => {
      btn.addEventListener('click', () => openShareById(btn.dataset.shareId));
    });
    grid.querySelectorAll('[data-like-id]').forEach(btn => {
      btn.addEventListener('click', () => toggleGameLike(btn.dataset.likeId));
    }); 
    bindCardPreviewEvents(grid); 
  }

  /* ------------------------------------------------------------------------
     ÖĞRETMEN KILAVUZU, PAYLAŞIM, YÜKLEME REHBERİ VE SINIF ARAÇLARI
     ------------------------------------------------------------------------ */
  function openGuideById(id) {
    const game = state.games.find(g => g.id === id);
    if (game) openGuideModal(game);
  }

  function openGuideModal(game) {
    state.activeGuideGame = game;
    const modal = document.getElementById('guideModal');

    document.getElementById('guideTitle').textContent = game.title;
    document.getElementById('guideSubtitle').textContent =
      `Geliştirici: ${game.creator} • Arşiv Dönemi: ${game.term || '2026-2027 Güz'}`;

    document.getElementById('guideBadges').innerHTML = `
      <span class="tag-topic">${escapeHtml(game.grade)}. Sınıf</span>
      <span class="tag-topic">${escapeHtml(game.topic)}</span>
      ${game.outcome ? `<span class="tag-code">MEB Kazanım: ${escapeHtml(game.outcome)}</span>` : ''}
      <span class="tag-term">${escapeHtml(getSourceLabel(game))}</span>
      ${game.hasBuiltInScoring ? `<span class="tag-code">Yerleşik Skor / Düello Sistemi Mevcut</span>` : ''}`;

    const misconceptionText = game.misconception && game.misconception.trim()
      ? game.misconception : 'Bu materyal için özel kavram yanılgısı notu henüz girilmemiştir.';
    const teacherNoteText = game.teacherNote && game.teacherNote.trim()
      ? game.teacherNote : 'Oyun akıllı tahtada tam ekran açılarak sınıfça veya bireysel pekiştirme aşamasında uygulanabilir.';

    document.getElementById('guideBody').innerHTML = `
      <div class="guide-meta-grid">
        <div class="guide-meta-item"><span>Ders Aşaması</span><strong>${escapeHtml(game.stage || 'Konu Pekiştirme')}</strong></div>
        <div class="guide-meta-item"><span>Uygulama Biçimi</span><strong>${escapeHtml(game.playMode || 'Bireysel / Akıllı Tahta')}</strong></div>
        <div class="guide-meta-item"><span>Önerilen Süre</span><strong>${escapeHtml(game.duration || '10-15 dk')}</strong></div>
        <div class="guide-meta-item"><span>Oynanma Sayısı</span><strong>${Number(game.plays || 0)} kez</strong></div>        
      </div>
      <div class="guide-block"><div class="guide-block-label">Materyal Özeti</div><p class="guide-block-text">${escapeHtml(game.description)}</p></div>
      <div class="guide-block highlight"><div class="guide-block-label">Hedeflenen Kavram Yanılgısı</div><p class="guide-block-text">${escapeHtml(misconceptionText)}</p></div>
      <div class="guide-block"><div class="guide-block-label">Öğretmen Uygulama Notu</div><p class="guide-block-text">${escapeHtml(teacherNoteText)}</p></div>`;

    const isAlreadyPlayingThis = state.activePlayerGame && state.activePlayerGame.id === game.id &&
      !document.getElementById('playerModal').classList.contains('hidden');
    document.getElementById('guidePlayBtn').classList.toggle('hidden', Boolean(isAlreadyPlayingThis));
    modal.classList.remove('hidden');
  }

  function closeGuideModal() {
    document.getElementById('guideModal').classList.add('hidden');
    state.activeGuideGame = null;
  }

  function getGameShareUrl(game) {
    return `${window.location.origin}${window.location.pathname}?oyun=${encodeURIComponent(game.id)}`;
  }

  function getAuditReportUrl(gameId) {
    return `${AUDIT_REPORT_BASE}${encodeURIComponent(gameId)}`;
  }

  async function copyAuditReportLink(game) {
    if (!game || !game.id) return;
    const url = getAuditReportUrl(game.id);
    window.open(url, '_blank', 'noopener,noreferrer');
    try {
      await navigator.clipboard.writeText(url);
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast('YZ Denetim Raporu yeni sekmede açıldı ve linki panoya kopyalandı.');
  }

  function sanitizeSourceForAudit(html) {
    let clean = String(html || '')
      // 1. Büyük base64 görsel/ses verilerini temizle
      .replace(/data:[a-z0-9+/.-]+;base64,[A-Za-z0-9+/=]{100,}/gi, '[GÖRSEL_VEYA_SES_TEMİZLENDİ]')
      // 2. MatOyun'un enjekte ettiği ASSET_MAP yardımcı script'ini çıkar
      .replace(/<script>\s*\(function\(\)\s*\{\s*function makeMemStorage[\s\S]*?<\/script>/gi, '')
      // 3. CSS tasarım bloklarını çıkar (görsel çakışmaları zaten Layout Audit yakalıyor)
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '<!-- [CSS_STİLLERİ_TEMİZLENDİ] -->')
      // 4. HTML yorumlarını ve fazla boşlukları temizle
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const MAX_LEN = 400000;
    if (clean.length > MAX_LEN) {
      clean = clean.slice(0, MAX_LEN) + '\n\n/* ... Kod çok uzun olduğu için devamı kısaltıldı ... */';
    }
    return clean;
  }

  function injectAuditTelemetry(html, gameId) {
    const script = `<script>
(function(){
  if (window.__matoyunAuditLoaded) return;
  window.__matoyunAuditLoaded = true;
  var gameId = ${JSON.stringify(gameId)};
  var jsErrors = [], layoutIssues = [], interactions = [];
  var sendTimer = null;
  function pushUnique(arr, val, limit) {
    if (!val || arr.indexOf(val) !== -1) return;
    if (arr.length >= limit) arr.shift();
    arr.push(val);
    scheduleSend();
  }
  function scheduleSend() {
    clearTimeout(sendTimer);
    sendTimer = setTimeout(function(){
      try {
        window.parent.postMessage({
          type: 'MATOYUN_AUDIT',
          gameId: gameId,
          jsErrors: jsErrors,
          layoutIssues: layoutIssues,
          interactions: interactions
        }, '*');
      } catch(e) {}
    }, 1200);
  }
  window.addEventListener('error', function(ev){
    pushUnique(jsErrors, (ev.message || 'JS Hatası') + (ev.lineno ? ' (Satır ' + ev.lineno + ')' : ''), 15);
  });
  window.addEventListener('unhandledrejection', function(ev){
    pushUnique(jsErrors, 'Promise Hatası: ' + String(ev.reason || ''), 15);
  });
  var origErr = console.error;
  console.error = function(){
    try { pushUnique(jsErrors, Array.from(arguments).join(' ').slice(0, 180), 15); } catch(e){}
    if (origErr) origErr.apply(console, arguments);
  };
  document.addEventListener('click', function(e){
    var el = e.target && e.target.closest ? e.target.closest('button, a, [role="button"], input[type="submit"]') : e.target;
    if (!el) return;
    var label = (el.innerText || el.value || el.getAttribute('aria-label') || el.id || el.tagName || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
    if (label) pushUnique(interactions, label, 25);
    setTimeout(runLayoutAudit, 400);
  }, true);
  function runLayoutAudit() {
    var vw = window.innerWidth, vh = window.innerHeight;
    if (!vw || !vh) return;
    var nodes = Array.from(document.querySelectorAll('button, input, select, .card, [role="button"]')).filter(function(el){
      var st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      var r = el.getBoundingClientRect();
      return r.width > 8 && r.height > 8;
    }).slice(0, 40);
    var rects = nodes.map(function(el){
      return {
        name: (el.innerText || el.placeholder || el.id || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 28),
        r: el.getBoundingClientRect()
      };
    });
    for (var i = 0; i < rects.length; i++) {
      var a = rects[i];
      if (a.r.right > vw + 4 || a.r.left < -4) {
        pushUnique(layoutIssues, 'Yatay taşma: "' + a.name + '" ekran dışına taşıyor.', 15);
      }
      for (var j = i + 1; j < rects.length; j++) {
        var b = rects[j];
        var ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        var oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ox > 8 && oy > 8) {
          pushUnique(layoutIssues, 'Çakışma (üst üste binme): "' + a.name + '" ile "' + b.name + '" üst üste geliyor.', 15);
        }
      }
    }
  }
  window.addEventListener('load', function(){ setTimeout(runLayoutAudit, 800); });
  setTimeout(runLayoutAudit, 1500);
})();
</script>`;
    return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, script + '</body>') : (html + script);
  }

  function saveCleanSourceForAudit(gameId, rawHtml) {
    if (!gameId || String(gameId).startsWith('draft-') || String(gameId).startsWith('admin-inspect-')) return;
    const cleanSource = sanitizeSourceForAudit(rawHtml);
    db.ref(`audits/${gameId}`).update({
      cleanSource,
      sourceUpdatedAt: Date.now()
    }).catch(() => {});
  } 
   
  function openShareById(id) {
    const game = state.games.find(g => g.id === id);
    if (game) openShareModal(game);
  }

  function openShareModal(game) {
    const shareUrl = getGameShareUrl(game);
    document.getElementById('shareTitle').textContent = game.title || 'Oyun Paylaş';
    document.getElementById('shareSubtitle').textContent = `${game.grade}. Sınıf • ${game.topic || 'Matematik'}`;
    document.getElementById('shareLinkInput').value = shareUrl;
    document.getElementById('shareQrImg').src =
      `https://api.qrserver.com/v1/create-qr-code/?size=280x280&margin=10&data=${encodeURIComponent(shareUrl)}`;
    document.getElementById('shareModal').classList.remove('hidden');
  }

  function closeShareModal() {
    document.getElementById('shareModal').classList.add('hidden');
  }

  function formatReportDate(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleString('tr-TR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  function openReportModal(game) {
    if (!game || !game.id) return;
    state.activeReportGame = game;
    document.getElementById('reportModalSub').textContent =
      `${game.title || 'Adsız Oyun'} • ${game.grade || ''}. Sınıf`;
    document.getElementById('reportCategorySelect').selectedIndex = 0;
    document.getElementById('reportDetailInput').value = '';
    document.getElementById('reportIssueModal').classList.remove('hidden');
  }

  function closeReportModal() {
    document.getElementById('reportIssueModal').classList.add('hidden');
    state.activeReportGame = null;
  }

  async function submitIssueReport(e) {
    e.preventDefault();
    const game = state.activeReportGame;
    if (!game || !game.id) return;

    const cooldownKey = `matoyun_report_cd_${game.id}`;
    try {
      const lastTs = Number(sessionStorage.getItem(cooldownKey) || 0);
      if (Date.now() - lastTs < 30000) {
        showToast('Bu oyun için az önce bildirim gönderdiniz. Lütfen kısa bir süre bekleyin.');
        return;
      }
    } catch (err) {}

    const category = document.getElementById('reportCategorySelect').value;
    const detail = document.getElementById('reportDetailInput').value.trim();
    const submitBtn = document.getElementById('reportSubmitBtn');
    submitBtn.disabled = true;

    try {
      await db.ref('reports').push({
        gameId: game.id,
        gameTitle: game.title || 'Adsız Oyun',
        gameGrade: game.grade || '',
        category,
        detail,
        reporterEmail: state.currentUser ? (state.currentUser.email || '') : '',
        createdAt: Date.now()
      });
      try { sessionStorage.setItem(cooldownKey, String(Date.now())); } catch (err) {}
      closeReportModal();
      showToast('Sorun bildiriminiz Hoca Onay Paneli\'ne iletildi. Teşekkürler!');
    } catch (err) {
      showToast('Bildirim gönderilemedi: ' + (err.message || 'Bağlantı hatası'));
    } finally {
      submitBtn.disabled = false;
    }
  } 
   
  function validateExternalGameUrl(url) {
    const val = String(url || '').trim();
    if (!val) return null;
    if (/^https?:\/\/(www\.)?github\.com\//i.test(val)) {
      return 'Bu bir GitHub depo (kod) linki! Ayarlar → Pages kısmındaki "...github.io" canlı site linkini yapıştırın.';
    }
    if (/itch\.io\//i.test(val)) {
      if (/itch\.io\/embed\//i.test(val)) {
        return 'Bu sadece tanıtım kartı linki! Hemen altındaki "Embed game" başlığından "embed-upload" linkini kopyalayın.';
      }
      if (!/itch\.io\/embed-upload\//i.test(val)) {
        return 'itch.io normal oyun sayfasını engeller! Dashboard → Distribute → Embed game içindeki "embed-upload" linkini yapıştırın.';
      }
    }
    return null;
  }

  function openUploadGuideModal() {
    document.getElementById('uploadGuideIframe').src = './rehber-animasyon.html?v=2';
    document.getElementById('uploadGuideModal').classList.remove('hidden');
  }

  function closeUploadGuideModal() {
    document.getElementById('uploadGuideModal').classList.add('hidden');
    document.getElementById('uploadGuideIframe').src = 'about:blank';
  }

  function formatTime(sec) {
    const safe = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
  }

  function playTimerEndBeep() {
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.56);
    } catch (e) {}
  }

  function updateScoresUI() {
    document.getElementById('teamAScore').textContent = state.scoreA;
    document.getElementById('teamBScore').textContent = state.scoreB;
  }

  function updateTimerUI() {
    const disp = document.getElementById('timerDisplay');
    const btn = document.getElementById('timerStartPauseBtn');
    disp.textContent = formatTime(state.timerRemainingSec);
    disp.classList.toggle('ended', state.timerRemainingSec === 0);
    btn.textContent = state.timerIntervalId ? 'Duraklat' : (state.timerRemainingSec === 0 ? 'Tekrar' : 'Başlat');
  }

  function stopTimerInterval() {
    if (state.timerIntervalId) {
      clearInterval(state.timerIntervalId);
      state.timerIntervalId = null;
    }
  }

  function setTimerPreset(seconds) {
    stopTimerInterval();
    state.timerPresetSec = seconds;
    state.timerRemainingSec = seconds;
    document.querySelectorAll('[data-timer-preset]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.timerPreset) === seconds);
    });
    updateTimerUI();
  }

  function toggleTimerStartPause() {
    if (state.timerIntervalId) {
      stopTimerInterval();
      updateTimerUI();
      return;
    }
    if (state.timerRemainingSec <= 0) state.timerRemainingSec = state.timerPresetSec;
    state.timerIntervalId = setInterval(() => {
      state.timerRemainingSec = Math.max(0, state.timerRemainingSec - 1);
      updateTimerUI();
      if (state.timerRemainingSec === 0) {
        stopTimerInterval();
        updateTimerUI();
        playTimerEndBeep();
        showToast('Sınıf sayacı süresi doldu.');
      }
    }, 1000);
    updateTimerUI();
  }

  /* ------------------------------------------------------------------------
     OYUN GÖNDERME FORMU (FIREBASE'E KAYIT)
     ------------------------------------------------------------------------ */
  function getDraftGameFromForm() {
    const title = document.getElementById('subTitle').value.trim();
    const creator = document.getElementById('subCreator').value.trim();
    const grade = document.getElementById('subGrade').value;
    const term = document.getElementById('subTerm').value;
    const topic = document.getElementById('subTopic').value.trim();
    const outcome = document.getElementById('subOutcome').value.trim();
    const stage = document.getElementById('subStage').value;
    const playMode = document.getElementById('subPlayMode').value;
    const duration = document.getElementById('subDuration').value.trim();
    const fallbackSvgKey = document.getElementById('subFallbackTheme').value;
    const description = document.getElementById('subDesc').value.trim();
    const misconception = document.getElementById('subMisconception').value.trim();
    const teacherNote = document.getElementById('subTeacherNote').value.trim();
    const hasBuiltInScoring = document.getElementById('subHasBuiltInScoring').checked;
    const coverUrlInput = document.getElementById('subCoverUrl').value.trim();
    const gameUrlInput = document.getElementById('subGameUrl').value.trim();

    const isPackageMode = state.submitSourceMode === 'package';
    let sourceType = 'url';
    if (isPackageMode) {
      sourceType = state.draftPackageKind === 'zip' ? 'zip' : 'file';
    } else if (/\.zip(\?|#|$)/i.test(gameUrlInput)) {
      sourceType = 'zip';
    } else if (gameUrlInput.startsWith('./') || gameUrlInput.startsWith('/')) {
      sourceType = 'path';
    }

    return {
      id: 'draft-preview',
      title: title || 'Yeni Matematik Oyunu',
      creator: creator || 'Öğrenci Adı',
      grade,
      term,
      topic: topic || 'Konu Etiketi',
      outcome,
      stage,
      playMode,
      duration: duration || '10-15 dk',
      description: description || 'Oyununuzun kısa açıklaması ve hedeflediği matematik kazanımı burada görünecektir.',
      misconception,
      teacherNote,
      hasBuiltInScoring,
      coverUrl: state.draftCoverDataUrl || coverUrlInput,
      fallbackSvgKey,
      sourceType,
      gameUrl: isPackageMode ? `arsiv://${state.draftPackageFileName || 'oyun.zip'}` : gameUrlInput,
      packageFiles: [...state.draftZipFiles],
      _tempHtmlContent: isPackageMode && state.draftPackageKind === 'html' ? state.draftHtmlContent : '',
      _tempZipBuffer: isPackageMode && state.draftPackageKind === 'zip' ? state.draftZipBuffer : null,
      status: 'pending',
      featured: false,
      createdAt: Date.now()
    };
  }

  function renderLivePreview() {
    document.getElementById('livePreviewCard').innerHTML = buildGameCardHtml(getDraftGameFromForm(), true);
  }

  function renderZipManifestChips(files) {
    const box = document.getElementById('zipManifestPreview');
    if (!files || files.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    const visible = files.slice(0, 8);
    const extra = files.length - visible.length;
    box.innerHTML = visible.map(f => `<span class="zip-chip">${escapeHtml(f)}</span>`).join('') +
      (extra > 0 ? `<span class="zip-chip">+${extra} dosya daha</span>` : '');
  }

  function resetSubmissionForm() {
    document.getElementById('submitGameForm').reset();
    state.editingGameId = null;
    state.draftCoverDataUrl = '';
    state.draftPackageKind = '';
    state.draftZipBuffer = null;
    state.draftZipFiles = [];
    state.draftHtmlContent = '';
    state.draftPackageFileName = '';
    document.getElementById('coverFileLabel').textContent = 'Görsel seçilmezse yukarıdaki özel SVG kapak kullanılır.';
    document.getElementById('packageFileLabel').textContent = 'Henüz .zip veya .html dosyası seçilmedi';
    document.getElementById('editingGameBanner').classList.add('hidden');
    document.querySelector('#submitGameBtn span').textContent = 'Hoca Onayına Gönder';
    renderZipManifestChips([]);
    setSubmitSourceMode('package');
    renderLivePreview();
  }

  function startEditingGame(game) {
    resetSubmissionForm();
    state.editingGameId = game.id;

    document.getElementById('subTitle').value = game.title || '';
    document.getElementById('subCreator').value = game.creator || '';
    document.getElementById('subGrade').value = game.grade || '8';
    document.getElementById('subTerm').value = game.term || '2026-2027 Güz';
    document.getElementById('subTopic').value = game.topic || '';
    document.getElementById('subOutcome').value = game.outcome || '';
    document.getElementById('subStage').value = game.stage || 'Konu Pekiştirme';
    document.getElementById('subPlayMode').value = game.playMode || 'Bireysel Çalışma';
    document.getElementById('subDuration').value = game.duration || '10-15 dk';
    document.getElementById('subFallbackTheme').value = game.fallbackSvgKey || 'generic';
    document.getElementById('subDesc').value = game.description || '';
    document.getElementById('subMisconception').value = game.misconception || '';
    document.getElementById('subTeacherNote').value = game.teacherNote || '';
    document.getElementById('subHasBuiltInScoring').checked = Boolean(game.hasBuiltInScoring);

    if (game.coverUrl && game.coverUrl.startsWith('data:')) {
      state.draftCoverDataUrl = game.coverUrl;
      document.getElementById('coverFileLabel').textContent = 'Mevcut kapak görseli korunacak (değiştirmek için yenisini seçin).';
    } else {
      document.getElementById('subCoverUrl').value = game.coverUrl || '';
    }

    if (game.sourceType === 'url' || game.sourceType === 'path') {
      setSubmitSourceMode('url');
      document.getElementById('subGameUrl').value = game.gameUrl || '';
    } else {
      setSubmitSourceMode('package');
      document.getElementById('packageFileLabel').textContent =
        'Mevcut oyun paketi korunacak (yeni sürüm için yeni .zip veya .html seçin)';
    }

    document.getElementById('editingGameBannerText').innerHTML =
      `<strong>Güncelleme Modu:</strong> "${escapeHtml(game.title)}" oyununu düzenliyorsunuz. Kaydettiğinizde tekrar hoca onayına gider.`;
    document.getElementById('editingGameBanner').classList.remove('hidden');
    document.querySelector('#submitGameBtn span').textContent = 'Güncellemeyi Onaya Gönder';

    setActiveView('submit');
    renderLivePreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderMyGamesPanel() {
    const listEl = document.getElementById('myGamesList');
    if (!state.currentUser) {
      listEl.innerHTML = '';
      return;
    }

    const uid = state.currentUser.uid;
    const email = (state.currentUser.email || '').toLowerCase();
    const myGames = state.games.filter(g =>
      (g.ownerUid && g.ownerUid === uid) ||
      (g.ownerEmail && g.ownerEmail.toLowerCase() === email)
    );

    if (myGames.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <h3>Bu hesapla gönderilmiş oyun henüz yok</h3>
          <p>Giriş yapmış durumdayken "Oyun Gönder" sekmesinden yüklediğiniz oyunlar burada listelenir.</p>
        </div>`;
      return;
    }

    const statusLabels = { approved: 'Yayında', pending: 'Onay Bekliyor', hidden: 'Gizli', rejected: 'Düzeltme / Reddedildi' };

    listEl.innerHTML = myGames.map(g => `
      <div class="admin-row">
        <div class="admin-thumb">${renderCoverMarkup(g)}</div>
        <div style="min-width:0;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
            <span class="status-pill status-${g.status}">${statusLabels[g.status] || g.status}</span>
            <span class="tag-topic">${escapeHtml(g.grade)}. Sınıf • ${escapeHtml(g.topic)}</span>
            <span class="tag-term">${escapeHtml(g.term || '2026-2027 Güz')}</span>
            <span class="tag-code">${Number(g.plays || 0)} oynanma</span>            
          </div>
          <h3 style="margin:0 0 4px; font-size:1.02rem;">${escapeHtml(g.title)}</h3>
          <p style="margin:0; font-size:0.86rem; color:var(--text-secondary);">${escapeHtml(g.description)}</p>
          ${g.feedback ? `
            <div style="margin-top:8px; padding:8px 12px; border-radius:8px; background:rgba(239,68,68,0.08); border:1px solid rgba(239,68,68,0.28); font-size:0.84rem;">
              <strong>Hoca Geri Dönütü:</strong> ${escapeHtml(g.feedback)}
            </div>` : ''}
        </div>
        <div class="admin-actions">
          <button class="btn btn-secondary btn-sm" data-my-action="preview" data-id="${escapeHtml(g.id)}">Ön İzle</button>
          <button class="btn btn-outline btn-sm" data-my-action="audit" data-id="${escapeHtml(g.id)}">YZ Raporu</button>
          <button class="btn btn-primary btn-sm" data-my-action="edit" data-id="${escapeHtml(g.id)}">Güncelle / Yeni Sürüm</button>
        </div>
      </div>`).join('');

    listEl.querySelectorAll('[data-my-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = myGames.find(x => x.id === btn.dataset.id);
        if (!target) return;
        if (btn.dataset.myAction === 'preview') openGamePlayer(target);
        if (btn.dataset.myAction === 'edit') startEditingGame(target);
        if (btn.dataset.myAction === 'audit') copyAuditReportLink(target); 
      });
    });
  }

  function setSubmitSourceMode(mode) {
    state.submitSourceMode = mode;
    document.querySelectorAll('[data-source-mode]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.sourceMode === mode);
    });
    document.getElementById('subSourcePackageGroup').classList.toggle('hidden', mode !== 'package');
    document.getElementById('subSourceUrlGroup').classList.toggle('hidden', mode !== 'url');
    renderLivePreview();
  }

  /* ------------------------------------------------------------------------
     HOCA ONAY PANELİ (FIREBASE GÜNCELLEMELERİ)
     ------------------------------------------------------------------------ */
  function updatePendingBadge() {
    const pendingCount = state.games.filter(g => g.status === 'pending').length;
    const reportCount = state.reports.length;
    const total = pendingCount + reportCount;
    const badge = document.getElementById('pendingNavBadge');
    badge.textContent = total;
    badge.classList.toggle('hidden', total === 0);
  }

  function exportCatalogAsJson() {
    const exported = {
      platform: 'MatOyun Akademi — Bölüm Oyun Arşivi',
      exportedAt: new Date().toISOString(),
      totalCount: state.games.length,
      approvedCount: getApprovedGames().length,
      games: state.games
    };
    const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `matoyun-katalog-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Katalog indirildi (${exported.totalCount} kayıt).`);
  }

  function renderAdminPanel() {
    const loginCard = document.getElementById('adminLoginCard');
    const dash = document.getElementById('adminDashboard');
    loginCard.classList.toggle('hidden', state.isAdmin);
    dash.classList.toggle('hidden', !state.isAdmin);
    if (!state.isAdmin) return;

    const counts = {
      pending: state.games.filter(g => g.status === 'pending').length,
      approved: state.games.filter(g => g.status === 'approved').length,
      hidden: state.games.filter(g => g.status === 'hidden').length,
      rejected: state.games.filter(g => g.status === 'rejected').length
    };

    document.getElementById('adminStatsGrid').innerHTML = `
      <div class="stat-card"><div class="stat-label">Onay Bekleyen</div><div class="stat-value" style="color:var(--warning);">${counts.pending}</div></div>
      <div class="stat-card"><div class="stat-label">Arşivde Yayında</div><div class="stat-value" style="color:var(--success);">${counts.approved}</div></div>
      <div class="stat-card"><div class="stat-label">Gizlenen</div><div class="stat-value" style="color:var(--text-muted);">${counts.hidden}</div></div>
      <div class="stat-card"><div class="stat-label">Reddedilen</div><div class="stat-value" style="color:var(--danger);">${counts.rejected}</div></div>`;

    const filterDefs = [
      { key: 'pending', label: 'Onay Bekleyenler', count: counts.pending },
      { key: 'approved', label: 'Yayındakiler', count: counts.approved },
      { key: 'hidden', label: 'Gizlenenler', count: counts.hidden },
      { key: 'rejected', label: 'Reddedilenler', count: counts.rejected },
      { key: 'reports', label: 'Sorun Bildirimleri', count: state.reports.length },
      { key: 'all', label: 'Tümü', count: state.games.length }
    ];

    const filterEl = document.getElementById('adminStatusFilters');
    filterEl.innerHTML = filterDefs.map(f => `
      <button class="filter-pill ${state.adminStatusFilter === f.key ? 'active' : ''}" data-admin-filter="${f.key}">
        <span>${f.label}</span>
        <span class="pill-count">${f.count}</span>
      </button>`).join('');

    filterEl.querySelectorAll('[data-admin-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.adminStatusFilter = btn.dataset.adminFilter;
        renderAdminPanel();
      });
    });

    const listEl = document.getElementById('adminGamesList');
    if (state.adminStatusFilter === 'reports') {
      if (state.reports.length === 0) {
        listEl.innerHTML = `
          <div class="empty-state">
            <h3>Açık sorun bildirimi yok</h3>
            <p>Oyun içindeki "Sorun Bildir" butonundan gönderilen hata bildirimleri burada listelenir.</p>
          </div>`;
        return;
      }

      listEl.innerHTML = state.reports.map(r => {
        const linkedGame = state.games.find(x => x.id === r.gameId);
        return `
          <div class="report-card">
            <div class="report-card-main">
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
                <span class="status-pill status-rejected">${escapeHtml(r.category || 'Sorun')}</span>
                ${r.gameGrade ? `<span class="tag-topic">${escapeHtml(r.gameGrade)}. Sınıf</span>` : ''}
                <span class="tag-term">${escapeHtml(formatReportDate(r.createdAt))}</span>
              </div>
              <h3 style="margin:0 0 4px; font-size:1.02rem;">${escapeHtml(r.gameTitle || 'Silinmiş Oyun')}</h3>
              <div style="font-size:0.82rem; color:var(--text-muted);">
                Bildiren: <strong>${escapeHtml(r.reporterEmail || 'Ziyaretçi')}</strong>
              </div>
              ${r.detail ? `<div class="report-detail-box">${escapeHtml(r.detail)}</div>` : ''}
            </div>
            <div class="admin-actions">
              ${linkedGame ? `<button class="btn btn-secondary btn-sm" data-report-action="preview" data-game-id="${escapeHtml(linkedGame.id)}">Oyunu Ön İzle</button>` : ''}
              <button class="btn btn-success btn-sm" data-report-action="resolve" data-report-id="${escapeHtml(r.id)}">Çözüldü / Kaldır</button>
            </div>
          </div>`;
      }).join('');

      listEl.querySelectorAll('[data-report-action]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const action = btn.dataset.reportAction;
          if (action === 'preview') {
            const target = state.games.find(x => x.id === btn.dataset.gameId);
            if (target) openGamePlayer(target);
            return;
          }
          if (action === 'resolve') {
            const ok = await showCustomDialog({
              title: 'Bildirimi Kapat',
              message: 'Bu sorun bildirimini çözüldü olarak işaretleyip listeden kaldırmak istiyor musunuz?',
              mode: 'confirm',
              confirmText: 'Çözüldü / Kaldır'
            });
            if (!ok) return;
            try {
              await db.ref(`reports/${btn.dataset.reportId}`).remove();
              showToast('Sorun bildirimi kapatıldı.');
            } catch (err) {
              showToast('Bildirim silinemedi: ' + (err.message || ''));
            }
          }
        });
      });
      return;
    } 
    const items = state.adminStatusFilter === 'all'
      ? state.games
      : state.games.filter(g => g.status === state.adminStatusFilter);

    if (items.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <h3>Bu kategoride oyun kaydı yok</h3>
          <p>Öğrenciler "Oyun Gönder" sekmesinden yeni bir oyun yolladığında burada anında listelenecektir.</p>
        </div>`;
      return;
    }

    const statusLabels = { approved: 'Yayında', pending: 'Onay Bekliyor', hidden: 'Gizli', rejected: 'Reddedildi' };

    listEl.innerHTML = items.map(g => `
      <div class="admin-row">
        <div class="admin-thumb">${renderCoverMarkup(g)}</div>
        <div style="min-width:0;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
            <span class="status-pill status-${g.status}">${statusLabels[g.status] || g.status}</span>
            <span class="tag-topic">${escapeHtml(g.grade)}. Sınıf • ${escapeHtml(g.topic)}</span>
            <span class="tag-term">${escapeHtml(g.term || '2026-2027 Güz')}</span>
            <span class="tag-code">${escapeHtml(getSourceLabel(g))}</span>
            ${g.featured ? `<span class="tag-code" style="color:var(--accent); font-weight:700;">ÖNE ÇIKAN</span>` : ''}
          </div>
          <h3 style="margin:0 0 4px; font-size:1.02rem;">${escapeHtml(g.title)}</h3>
          <div style="font-size:0.84rem; color:var(--text-muted); margin-bottom:6px;">
            Yapımcı: <strong>${escapeHtml(g.creator)}</strong> • Oynanma: <strong>${Number(g.plays || 0)}</strong> • Kaynak: <span style="font-family:var(--font-mono);">${escapeHtml(g.gameUrl || 'ZIP / HTML')}</span>
          </div>
          <p style="margin:0; font-size:0.86rem; color:var(--text-secondary);">${escapeHtml(g.description)}</p>
        </div>
        <div class="admin-actions">
          <button class="btn btn-outline btn-sm" data-admin-action="guide" data-id="${escapeHtml(g.id)}">Kılavuz</button>
          <button class="btn btn-secondary btn-sm" data-admin-action="preview" data-id="${escapeHtml(g.id)}">Ön İzle</button>
          <button class="btn btn-outline btn-sm" data-admin-action="audit" data-id="${escapeHtml(g.id)}">YZ Raporu</button>
          ${g.status !== 'approved' ? `<button class="btn btn-success btn-sm" data-admin-action="approve" data-id="${escapeHtml(g.id)}">Onayla</button>` : ''}
          ${g.status === 'approved' && !g.featured ? `<button class="btn btn-outline btn-sm" data-admin-action="feature" data-id="${escapeHtml(g.id)}">Öne Çıkar</button>` : ''}
          ${g.status !== 'hidden' ? `<button class="btn btn-outline btn-sm" data-admin-action="hide" data-id="${escapeHtml(g.id)}">Gizle</button>` : ''}
          ${g.status !== 'rejected' ? `<button class="btn btn-danger btn-sm" data-admin-action="reject" data-id="${escapeHtml(g.id)}">Reddet</button>` : ''}
          <button class="btn btn-outline btn-sm" data-admin-action="delete" data-id="${escapeHtml(g.id)}">Sil</button>
        </div>
      </div>`).join('');

    listEl.querySelectorAll('[data-admin-action]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const action = btn.dataset.adminAction;
        const target = state.games.find(x => x.id === id);
        if (!target) return;

        if (action === 'guide') { openGuideModal(target); return; }
        if (action === 'preview') { openGamePlayer(target); return; }
        if (action === 'audit') { copyAuditReportLink(target); return; } 

        try {
          if (action === 'approve') {
            await db.ref(`games/${id}`).update({ status: 'approved' });
            showToast(`"${target.title}" onaylandı ve tüm cihazlarda yayına alındı.`);
          } else if (action === 'hide') {
            await db.ref(`games/${id}`).update({ status: 'hidden', featured: false });
            showToast(`"${target.title}" vitrinden gizlendi.`);
          } else if (action === 'reject') {
            const note = await showCustomDialog({
              title: 'Oyunu Reddet / Düzeltme İste',
              message: 'Öğrenciye geri dönüt veya düzeltme notu yazabilirsiniz (isteğe bağlı):',
              mode: 'prompt',
              placeholder: 'Örn: Kazanım kodu eksik veya 2. seviyede buton çakışması var...',
              confirmText: 'Reddet',
              danger: true
            });
            if (note === null) return;
            await db.ref(`games/${id}`).update({ status: 'rejected', featured: false, feedback: note.trim() });
            showToast(`"${target.title}" reddedildi ve geri dönüt kaydedildi.`);
          } else if (action === 'feature') {
            const updates = {};
            state.games.forEach(x => { updates[`games/${x.id}/featured`] = (x.id === id); });
            await db.ref().update(updates);
            state.heroIndex = 0;
            showToast(`"${target.title}" öne çıkan oyun olarak ayarlandı.`);
          } else if (action === 'delete') {
            const ok = await showCustomDialog({
              title: 'Oyunu Kalıcı Olarak Sil',
              message: 'Bu oyunu arşivden tamamen silmek istediğinize emin misiniz? Bu işlem geri alınamaz.',
              mode: 'confirm',
              confirmText: 'Kalıcı Olarak Sil',
              danger: true
            });
            if (!ok) return;
            await db.ref(`games/${id}`).remove();
            await db.ref(`packages/${id}`).remove();
            await db.ref(`audits/${id}`).remove();
            const relatedReports = state.reports.filter(r => r.gameId === id);
            await Promise.all(relatedReports.map(r => db.ref(`reports/${r.id}`).remove())); 
            showToast(`"${target.title}" arşivden silindi.`);
          }
        } catch (err) {
          showToast('İşlem sırasında veritabanı hatası oluştu: ' + (err.message || ''));
        }
      });
    });
  }

  /* ------------------------------------------------------------------------
     GÖMÜLÜ OYNATICI (FIREBASE'DEN ZIP/HTML ÇEKME DESTEKLİ)
     ------------------------------------------------------------------------ */
  function setIframeHtml(html) {
    const iframe = document.getElementById('gameIframe');
    const active = state.activePlayerGame;
    const isReal = Boolean(active && active.id && !String(active.id).startsWith('draft-') && !String(active.id).startsWith('admin-inspect-'));
    let finalHtml = html;
    if (isReal) {
      saveCleanSourceForAudit(active.id, html);
      finalHtml = injectAuditTelemetry(html, active.id);
    }
    iframe.removeAttribute('srcdoc');
    iframe.src = 'about:blank';
    requestAnimationFrame(() => { iframe.srcdoc = finalHtml; });
  }

  function setIframeUrl(url) {
    const iframe = document.getElementById('gameIframe');
    iframe.removeAttribute('srcdoc');
    iframe.src = 'about:blank';
    requestAnimationFrame(() => { iframe.src = url; });
  }

  async function loadIntoIframe(payload) {
    const addr = document.getElementById('playerAddressText');
    try {
      if (payload.mode === 'zipBuffer') {
        addr.textContent = 'ZIP arşivi ve görseller hazırlanıyor...';
        const built = await ZipGameEngine.buildPlayableHtmlFromZip(payload.buffer);
        setIframeHtml(built.html);
        addr.textContent = `${payload.displayUrl} (${built.fileNames.length} dosya)`;
        return;
      }
      if (payload.mode === 'url' && /\.zip(\?|#|$)/i.test(payload.url)) {
        addr.textContent = 'ZIP paketi indiriliyor...';
        const res = await fetch(payload.url);
        if (!res.ok) throw new Error(`ZIP dosyası indirilemedi (HTTP ${res.status})`);
        const buf = await res.arrayBuffer();
        const built = await ZipGameEngine.buildPlayableHtmlFromZip(buf);
        setIframeHtml(built.html);
        addr.textContent = `${payload.displayUrl} (${built.fileNames.length} dosya)`;
        return;
      }
      if (payload.mode === 'html') {
        setIframeHtml(payload.html);
        addr.textContent = payload.displayUrl;
      } else {
        setIframeUrl(payload.url);
        addr.textContent = payload.displayUrl;
      }
    } catch (err) {
      const errHtml = `<!DOCTYPE html><html lang="tr"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b1120;color:#f8fafc;font-family:system-ui,sans-serif;padding:24px;text-align:center;"><div style="max-width:520px;background:#111827;border:1px solid #ef4444;border-radius:14px;padding:24px;"><h2 style="margin:0 0 10px;color:#fca5a5;">Oyun Paketi Açılamadı</h2><p style="margin:0;color:#cbd5e1;line-height:1.6;">${escapeHtml(err.message || 'Bilinmeyen hata')}</p></div></body></html>`;
      setIframeHtml(errHtml);
      addr.textContent = 'Hata — Paket yüklenemedi';
      showToast(err.message || 'Oyun paketi açılırken hata oluştu.');
    }
  }

  async function resolveGamePayload(game) {
    if (game.sourceType === 'zip') {
      if (game._tempZipBuffer) {
        return { mode: 'zipBuffer', buffer: game._tempZipBuffer, displayUrl: `matoyun.com.tr / zip / ${game.title}` };
      }
      if (game.hasCloudPackage) {
        document.getElementById('playerAddressText').textContent = 'Oyun paketi sunucudan indiriliyor...';
        const snap = await db.ref(`packages/${game.id}`).once('value');
        const pkg = snap.val();
        if (!pkg || !pkg.data) throw new Error('Oyun paketi veritabanında bulunamadı.');
        const buf = base64ToArrayBuffer(pkg.data);
        return { mode: 'zipBuffer', buffer: buf, displayUrl: `matoyun.com.tr / zip / ${game.title}` };
      }
      if (game.gameUrl && !game.gameUrl.startsWith('arsiv://')) {
        return { mode: 'url', url: game.gameUrl, displayUrl: `matoyun.com.tr / ${game.gameUrl.replace(/^\.\//, '')}` };
      }
    }

    if (game.sourceType === 'file') {
      if (game._tempHtmlContent) {
        return { mode: 'html', html: game._tempHtmlContent, displayUrl: `matoyun.com.tr / html / ${game.title}` };
      }
      if (game.hasCloudPackage) {
        document.getElementById('playerAddressText').textContent = 'Oyun sunucudan indiriliyor...';
        const snap = await db.ref(`packages/${game.id}`).once('value');
        const pkg = snap.val();
        if (!pkg || !pkg.data) throw new Error('Oyun dosyası veritabanında bulunamadı.');
        return { mode: 'html', html: pkg.data, displayUrl: `matoyun.com.tr / html / ${game.title}` };
      }
    }

    return {
      mode: 'url',
      url: game.gameUrl,
      displayUrl: game.gameUrl.startsWith('./') ? `matoyun.com.tr / ${game.gameUrl.slice(2)}` : game.gameUrl
    };
  }

  function openGameById(id) {
    const game = state.games.find(g => g.id === id);
    if (game) openGamePlayer(game, { countPlay: true });
  }

  async function openGamePlayer(game, options = {}) {
    state.activePlayerGame = game;
    if (options.countPlay) recordGamePlay(game);

    const modal = document.getElementById('playerModal');
    const drawer = document.getElementById('classroomToolsDrawer');
    const toolsBtn = document.getElementById('playerToolsToggleBtn');
    const notice = document.getElementById('builtInScoringNotice');

    drawer.classList.add('hidden');
    toolsBtn.classList.remove('active-toggle');
    notice.classList.toggle('hidden', !Boolean(game && game.hasBuiltInScoring));
    stopTimerInterval();
    setPlayerMinimalMode(false);
    setScratchpadOpen(false, true);
    renderPlayerSwitcher(game); 
    updateTimerUI();

    const isRealGame = Boolean(game && game.id && !String(game.id).startsWith('draft-') && !String(game.id).startsWith('admin-inspect-'));
    const shareBtn = document.getElementById('playerShareBtn');
    const auditBtn = document.getElementById('playerAuditBtn');
    if (auditBtn) auditBtn.classList.toggle('hidden', !isRealGame);
    if (shareBtn) shareBtn.classList.toggle('hidden', !isRealGame);
    const reportBtn = document.getElementById('playerReportBtn');
    if (reportBtn) reportBtn.classList.toggle('hidden', !isRealGame); 
    if (isRealGame) {
      history.replaceState(null, '', `?oyun=${encodeURIComponent(game.id)}`);
    }

    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden'; 
    document.documentElement.style.overflow = 'hidden'; 

    try {
      const payload = await resolveGamePayload(game);
      await loadIntoIframe(payload);
    } catch (err) {
      showToast(err.message || 'Oyun yüklenemedi.');
    }
  }

  function closePlayerSwitcherMenu() {
    const menu = document.getElementById('playerSwitcherMenu');
    const btn = document.getElementById('playerSwitcherBtn');
    if (menu) menu.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function renderPlayerSwitcher(currentGame) {
    const wrap = document.getElementById('playerSwitcherWrap');
    const listEl = document.getElementById('playerSwitcherList');
    if (!wrap || !listEl) return;

    closePlayerSwitcherMenu();

    const isRealGame = Boolean(
      currentGame && currentGame.id &&
      !String(currentGame.id).startsWith('draft-') &&
      !String(currentGame.id).startsWith('admin-inspect-')
    );

    const others = isRealGame
      ? getApprovedGames().filter(g => g.id !== currentGame.id)
      : [];

    if (others.length === 0) {
      wrap.classList.add('hidden');
      listEl.innerHTML = '';
      return;
    }

    const sameGrade = others.filter(g => g.grade === currentGame.grade);
    const otherGrades = others.filter(g => g.grade !== currentGame.grade);

    const renderRow = (g) => `
      <button type="button" class="switcher-item" data-switch-game-id="${escapeHtml(g.id)}" role="menuitem">
        <div class="switcher-thumb">${renderCoverMarkup(g)}</div>
        <div class="switcher-meta">
          <div class="switcher-title">${escapeHtml(g.title)}</div>
          <div class="switcher-sub">${escapeHtml(g.grade)}. Sınıf • ${escapeHtml(g.topic || 'Matematik')}</div>
        </div>
      </button>`;

    let html = '';
    if (sameGrade.length > 0) {
      html += `<div class="switcher-group-label">${escapeHtml(currentGame.grade)}. Sınıf — Diğer Oyunlar</div>`;
      html += sameGrade.map(renderRow).join('');
    }
    if (otherGrades.length > 0) {
      html += `<div class="switcher-group-label">Diğer Sınıflar</div>`;
      html += otherGrades.map(renderRow).join('');
    }

    listEl.innerHTML = html;
    wrap.classList.remove('hidden');

    listEl.querySelectorAll('[data-switch-game-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextGame = state.games.find(x => x.id === btn.dataset.switchGameId);
        closePlayerSwitcherMenu();
        if (nextGame) openGamePlayer(nextGame, { countPlay: true });
      });
    });
  } 
   
  function setPlayerMinimalMode(enabled) {
    const modal = document.getElementById('playerModal');
    const restoreBtn = document.getElementById('playerRestoreBarBtn');
    const toggleBtn = document.getElementById('playerMinimalToggleBtn');
    const isMinimal = Boolean(enabled);

    if (modal) modal.classList.toggle('is-minimal', isMinimal);
    if (restoreBtn) restoreBtn.classList.toggle('hidden', !isMinimal);
    if (toggleBtn) toggleBtn.classList.toggle('active-toggle', isMinimal);
  } 

  /* ------------------------------------------------------------------------
     OYUN ÜSTÜ KARALAMA TAHTASI
     ------------------------------------------------------------------------ */
  const scratchpad = {
    open: false,
    drawing: false,
    eraser: false,
    color: '#facc15',
    lineWidth: 4,
    eraserWidth: 24,
    lastX: 0,
    lastY: 0
  };

  function resizeScratchpadCanvas(preserve) {
    const canvas = document.getElementById('scratchpadCanvas');
    const stage = canvas ? canvas.parentElement : null;
    if (!canvas || !stage) return;

    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (!w || !h) return;
    if (canvas.width === w && canvas.height === h) return;

    let snapshot = null;
    if (preserve && canvas.width > 0 && canvas.height > 0) {
      snapshot = document.createElement('canvas');
      snapshot.width = canvas.width;
      snapshot.height = canvas.height;
      snapshot.getContext('2d').drawImage(canvas, 0, 0);
    }

    canvas.width = w;
    canvas.height = h;

    if (snapshot) {
      canvas.getContext('2d').drawImage(snapshot, 0, 0);
    }
  }

  function clearScratchpad() {
    const canvas = document.getElementById('scratchpadCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function setScratchpadOpen(enabled, shouldClear) {
    const canvas = document.getElementById('scratchpadCanvas');
    const toolbar = document.getElementById('scratchpadToolbar');
    const toggleBtn = document.getElementById('playerScratchpadBtn');
    scratchpad.open = Boolean(enabled);

    if (canvas) canvas.classList.toggle('hidden', !scratchpad.open);
    if (toolbar) toolbar.classList.toggle('hidden', !scratchpad.open);
    if (toggleBtn) toggleBtn.classList.toggle('active-toggle', scratchpad.open);

    if (shouldClear) clearScratchpad();
    if (scratchpad.open) {
      requestAnimationFrame(() => resizeScratchpadCanvas(true));
    }
  }

  function initScratchpadEvents() {
    const canvas = document.getElementById('scratchpadCanvas');
    const toggleBtn = document.getElementById('playerScratchpadBtn');
    const eraserBtn = document.getElementById('spEraserBtn');
    const clearBtn = document.getElementById('spClearBtn');
    const closeBtn = document.getElementById('spCloseBtn');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');

    const getPos = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (!scratchpad.open) return;
      canvas.setPointerCapture(e.pointerId);
      const pos = getPos(e);
      scratchpad.drawing = true;
      scratchpad.lastX = pos.x;
      scratchpad.lastY = pos.y;

      ctx.save();
      ctx.globalCompositeOperation = scratchpad.eraser ? 'destination-out' : 'source-over';
      ctx.fillStyle = scratchpad.color;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, (scratchpad.eraser ? scratchpad.eraserWidth : scratchpad.lineWidth) / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!scratchpad.drawing) return;
      const pos = getPos(e);
      ctx.save();
      ctx.globalCompositeOperation = scratchpad.eraser ? 'destination-out' : 'source-over';
      ctx.strokeStyle = scratchpad.color;
      ctx.lineWidth = scratchpad.eraser ? scratchpad.eraserWidth : scratchpad.lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(scratchpad.lastX, scratchpad.lastY);
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
      ctx.restore();
      scratchpad.lastX = pos.x;
      scratchpad.lastY = pos.y;
    });

    const stopDraw = () => { scratchpad.drawing = false; };
    canvas.addEventListener('pointerup', stopDraw);
    canvas.addEventListener('pointercancel', stopDraw);

    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => setScratchpadOpen(!scratchpad.open, false));
    }

    document.querySelectorAll('[data-sp-color]').forEach(btn => {
      btn.addEventListener('click', () => {
        scratchpad.color = btn.dataset.spColor;
        scratchpad.eraser = false;
        if (eraserBtn) eraserBtn.classList.remove('active');
        document.querySelectorAll('[data-sp-color]').forEach(b => b.classList.toggle('active', b === btn));
      });
    });

    if (eraserBtn) {
      eraserBtn.addEventListener('click', () => {
        scratchpad.eraser = !scratchpad.eraser;
        eraserBtn.classList.toggle('active', scratchpad.eraser);
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', clearScratchpad);
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', () => setScratchpadOpen(false, false));
    }

    window.addEventListener('resize', () => {
      if (scratchpad.open) resizeScratchpadCanvas(true);
    });
  } 
   
  function closeGamePlayer() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    stopTimerInterval();
    setPlayerMinimalMode(false);
    setScratchpadOpen(false, true);
    closePlayerSwitcherMenu(); 
    updateTimerUI();
    document.getElementById('playerModal').classList.add('hidden');
    document.body.style.overflow = '';
    document.documentElement.style.overflow = '';
    const moreMenu = document.getElementById('playerMoreMenu');
    const moreBtn = document.getElementById('playerMoreBtn');
    if (moreMenu) moreMenu.classList.add('hidden');
    if (moreBtn) moreBtn.setAttribute('aria-expanded', 'false'); 
    document.documentElement.style.overflow = ''; 
    const iframe = document.getElementById('gameIframe');
    iframe.removeAttribute('srcdoc');
    iframe.src = 'about:blank';
    state.activePlayerGame = null;
    if (window.location.search.includes('oyun=')) {
      history.replaceState(null, '', window.location.pathname);
    }
  }

  async function restartActiveGame() {
    if (!state.activePlayerGame) return;
    const payload = await resolveGamePayload(state.activePlayerGame);
    await loadIntoIframe(payload);
    showToast('Oyun yeniden başlatıldı.');
  }

  /* ------------------------------------------------------------------------
     GÖRÜNÜM GEÇİŞİ, TEMA VE OLAY DİNLEYİCİLERİ
     ------------------------------------------------------------------------ */
  function setActiveView(viewName) {
    state.activeView = viewName;
    ['showcase', 'submit', 'mygames', 'admin'].forEach(v => {
      document.getElementById(`view-${v}`).classList.toggle('hidden', v !== viewName);
    });
    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.view === viewName);
    });
    if (viewName === 'showcase') startHeroAutoplay();
    else stopHeroAutoplay();
    if (viewName === 'submit') renderLivePreview();
    if (viewName === 'mygames') renderMyGamesPanel();
    if (viewName === 'admin') renderAdminPanel();
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    document.getElementById('themeIconMoon').classList.toggle('hidden', theme === 'dark');
    document.getElementById('themeIconSun').classList.toggle('hidden', theme !== 'dark');
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
  }

  function refreshAllViews() {
    updatePendingBadge();
    renderHero(false);
    renderFilters();
    renderGamesGrid();
    if (state.activeView === 'mygames') renderMyGamesPanel();
    if (state.activeView === 'admin') renderAdminPanel();
  }

  function bindEvents() {
    document.getElementById('googleLoginBtn').addEventListener('click', handleGoogleLogin);
    document.getElementById('adminGoogleLoginBtn').addEventListener('click', handleGoogleLogin);
    document.getElementById('googleLogoutBtn').addEventListener('click', handleGoogleLogout);

    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.addEventListener('click', () => setActiveView(tab.dataset.view));
    });
    document.getElementById('brandHomeBtn').addEventListener('click', e => {
      e.preventDefault();
      setActiveView('showcase');
    });
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    const searchInput = document.getElementById('searchInput');
    const searchClear = document.getElementById('searchClearBtn');
    searchInput.addEventListener('input', () => {
      state.searchQuery = searchInput.value;
      searchClear.classList.toggle('hidden', !state.searchQuery);
      renderGamesGrid();
    });
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      state.searchQuery = '';
      searchClear.classList.add('hidden');
      renderGamesGrid();
    });

    document.getElementById('termFilterSelect').addEventListener('change', e => {
      state.selectedTerm = e.target.value;
      renderFilters();
      renderGamesGrid();
    });

    const sortSelect = document.getElementById('sortFilterSelect');
    if (sortSelect) {
      sortSelect.addEventListener('change', e => {
        state.sortBy = e.target.value;
        renderGamesGrid();
      });
    }

    [
      'subTitle', 'subCreator', 'subGrade', 'subTerm', 'subTopic', 'subOutcome',
      'subStage', 'subPlayMode', 'subDuration', 'subFallbackTheme', 'subDesc',
      'subMisconception', 'subTeacherNote', 'subHasBuiltInScoring', 'subCoverUrl', 'subGameUrl'
    ].forEach(id => {
      const el = document.getElementById(id);
      el.addEventListener('input', renderLivePreview);
      el.addEventListener('change', renderLivePreview);
    });

    document.querySelectorAll('[data-source-mode]').forEach(btn => {
      btn.addEventListener('click', () => setSubmitSourceMode(btn.dataset.sourceMode));
    });

    document.getElementById('subCoverFile').addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Lütfen geçerli bir görsel dosyası (PNG, JPG, WebP) seçin.');
        e.target.value = '';
        return;
      }

      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        const MAX_W = 800;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > MAX_W) {
          h = Math.round((h * MAX_W) / w);
          w = MAX_W;
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        const kb = Math.round((dataUrl.length * 3) / 4 / 1024);

        state.draftCoverDataUrl = dataUrl;
        document.getElementById('coverFileLabel').textContent = `Hazır: ${file.name} (otomatik optimize edildi, ~${kb} KB)`;
        renderLivePreview();
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        showToast('Görsel işlenemedi, lütfen başka bir dosya deneyin.');
        e.target.value = '';
      };
      img.src = objUrl;
    });

    document.getElementById('subPackageFile').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > MAX_PACKAGE_BYTES) {
        showToast('Dosya boyutu 7 MB sınırını aşıyor. Daha büyük oyunlar için URL / Klasör Yolu seçeneğini kullanın.');
        e.target.value = '';
        return;
      }
      const isZip = /\.zip$/i.test(file.name);
      try {
        if (isZip) {
          const buffer = await file.arrayBuffer();
          const entries = await ZipGameEngine.parseZipEntries(buffer);
          const hasHtml = entries.some(ent => /\.html?$/i.test(ent.path));
          if (!hasHtml) throw new Error('Bu ZIP dosyasının içinde index.html bulunamadı.');

          state.draftPackageKind = 'zip';
          state.draftZipBuffer = buffer;
          state.draftZipFiles = entries.map(ent => ent.path);
          state.draftHtmlContent = '';
          state.draftPackageFileName = file.name;

          document.getElementById('packageFileLabel').textContent =
            `Hazır ZIP: ${file.name} (${entries.length} dosya, ${(file.size / 1024).toFixed(0)} KB)`;
          renderZipManifestChips(state.draftZipFiles);
          showToast(`ZIP paketi doğrulandı: ${entries.length} dosya bulundu.`);
        } else {
          const text = await file.text();
          state.draftPackageKind = 'html';
          state.draftZipBuffer = null;
          state.draftZipFiles = [file.name];
          state.draftHtmlContent = text;
          state.draftPackageFileName = file.name;

          document.getElementById('packageFileLabel').textContent =
            `Hazır HTML5: ${file.name} (${Math.round(file.size / 1024)} KB)`;
          renderZipManifestChips([file.name]);
        }
        renderLivePreview();
      } catch (err) {
        showToast(err.message || 'Dosya okunamadı.');
        e.target.value = '';
      }
    });

    document.getElementById('previewDraftBtn').addEventListener('click', () => {
      const draft = getDraftGameFromForm();
      if (state.submitSourceMode === 'url') {
        const urlVal = document.getElementById('subGameUrl').value.trim();
        if (!urlVal) {
          showToast('Ön izlemek için önce geçerli bir oyun yolu veya URL girin.');
          return;
        }
        const urlErr = validateExternalGameUrl(urlVal);
        if (urlErr) {
          showToast(urlErr);
          return;
        }
      }
      if (state.submitSourceMode === 'package' && !state.draftPackageKind) {
        showToast('Ön izlemek için önce bir .zip veya .html dosyası seçin.');
        return;
      }
      openGamePlayer(draft);
    });

    document.getElementById('resetFormBtn').addEventListener('click', resetSubmissionForm);

    document.getElementById('submitInlineLoginBtn').addEventListener('click', handleGoogleLogin);
    document.getElementById('cancelEditGameBtn').addEventListener('click', resetSubmissionForm);
    document.getElementById('myGamesNewBtn').addEventListener('click', () => {
      resetSubmissionForm();
      setActiveView('submit');
    });

    document.getElementById('submitGameForm').addEventListener('submit', async e => {
      e.preventDefault();
      const existingGame = state.editingGameId
        ? state.games.find(g => g.id === state.editingGameId)
        : null;

      const urlVal = document.getElementById('subGameUrl').value.trim();
      if (state.submitSourceMode === 'url') {
        if (!urlVal) {
          showToast('Lütfen oyunun klasör yolunu veya web bağlantısını girin.');
          return;
        }
        const urlErr = validateExternalGameUrl(urlVal);
        if (urlErr) {
          showToast(urlErr);
          return;
        }
      }
      if (state.submitSourceMode === 'package' && !state.draftPackageKind && !(existingGame && existingGame.hasCloudPackage)) {
        showToast('Lütfen bir .zip paketi veya .html dosyası seçin.');
        return;
      }

      const submitBtn = document.getElementById('submitGameBtn');
      submitBtn.disabled = true;

      try {
        const draft = getDraftGameFromForm();
        const gameId = existingGame ? existingGame.id : ('oyun-' + Date.now());
        let hasCloudPackage = existingGame ? Boolean(existingGame.hasCloudPackage) : false;
        let finalSourceType = draft.sourceType;
        let finalGameUrl = draft.gameUrl;
        let finalPackageFiles = draft.packageFiles;

        if (state.submitSourceMode === 'package' && state.draftPackageKind) {
          if (draft.sourceType === 'zip' && draft._tempZipBuffer) {
            showToast('Oyun paketi buluta yükleniyor...');
            const b64 = await arrayBufferToBase64(draft._tempZipBuffer);
            await db.ref(`packages/${gameId}`).set({ kind: 'zip', data: b64 });
            hasCloudPackage = true;
          } else if (draft.sourceType === 'file' && draft._tempHtmlContent) {
            showToast('Oyun dosyası buluta yükleniyor...');
            await db.ref(`packages/${gameId}`).set({ kind: 'html', data: draft._tempHtmlContent });
            hasCloudPackage = true;
          }
        } else if (state.submitSourceMode === 'package' && existingGame) {
          finalSourceType = existingGame.sourceType;
          finalGameUrl = existingGame.gameUrl;
          finalPackageFiles = existingGame.packageFiles || [];
        } else if (state.submitSourceMode === 'url') {
          hasCloudPackage = false;
        }

        const record = {
          id: gameId,
          title: draft.title,
          creator: draft.creator,
          grade: draft.grade,
          term: draft.term,
          topic: draft.topic,
          outcome: draft.outcome,
          stage: draft.stage,
          playMode: draft.playMode,
          duration: draft.duration,
          description: draft.description,
          misconception: draft.misconception,
          teacherNote: draft.teacherNote,
          hasBuiltInScoring: draft.hasBuiltInScoring,
          coverUrl: draft.coverUrl,
          fallbackSvgKey: draft.fallbackSvgKey,
          sourceType: finalSourceType,
          gameUrl: finalGameUrl,
          packageFiles: finalPackageFiles,
          hasCloudPackage,
          ownerUid: existingGame && existingGame.ownerUid ? existingGame.ownerUid : (state.currentUser ? state.currentUser.uid : ''),
          ownerEmail: existingGame && existingGame.ownerEmail ? existingGame.ownerEmail : (state.currentUser ? (state.currentUser.email || '').toLowerCase() : ''),
          feedback: '',
          status: 'pending',
          featured: existingGame ? Boolean(existingGame.featured) : false,
          plays: existingGame ? Number(existingGame.plays || 0) : 0,
          likes: existingGame ? Number(existingGame.likes || 0) : 0, 
          createdAt: existingGame ? (existingGame.createdAt || Date.now()) : Date.now(),
          updatedAt: Date.now()
        };

        await db.ref(`games/${gameId}`).set(record);
        resetSubmissionForm();
        showToast(existingGame
          ? `"${record.title}" güncellendi ve tekrar hoca onayına gönderildi.`
          : `"${record.title}" hoca onay kuyruğuna gönderildi.`
        );
        if (existingGame) setActiveView('mygames');
      } catch (err) {
        showToast('Gönderim başarısız: ' + (err.message || 'Bağlantı hatası'));
      } finally {
        submitBtn.disabled = false;
      }
    });

    document.getElementById('exportCatalogBtn').addEventListener('click', exportCatalogAsJson);

    document.getElementById('adminQuickZipInput').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      const isZip = /\.zip$/i.test(file.name);
      try {
        const tempGame = {
          id: 'admin-inspect-' + Date.now(),
          title: file.name,
          creator: 'Hoca Hızlı İnceleme',
          grade: '8',
          term: '2026-2027 Güz',
          topic: 'Ön İzleme',
          description: 'Yönetici panelinden doğrudan açılan yerel oyun paketi.',
          hasBuiltInScoring: false,
          sourceType: isZip ? 'zip' : 'file',
          gameUrl: `inceleme://${file.name}`,
          _tempHtmlContent: isZip ? '' : await file.text(),
          _tempZipBuffer: isZip ? await file.arrayBuffer() : null
        };
        openGamePlayer(tempGame);
      } catch (err) {
        showToast(err.message || 'Dosya açılamadı.');
      }
      e.target.value = '';
    });

    document.getElementById('playerBackBtn').addEventListener('click', closeGamePlayer);
    document.getElementById('playerRestartBtn').addEventListener('click', restartActiveGame);
    document.getElementById('playerGuideBtn').addEventListener('click', () => {
      if (state.activePlayerGame) openGuideModal(state.activePlayerGame);
    });
    document.getElementById('playerToolsToggleBtn').addEventListener('click', () => {
      const drawer = document.getElementById('classroomToolsDrawer');
      const btn = document.getElementById('playerToolsToggleBtn');
      const willOpen = drawer.classList.contains('hidden');
      drawer.classList.toggle('hidden', !willOpen);
      btn.classList.toggle('active-toggle', willOpen);
    });
    document.getElementById('playerFullscreenBtn').addEventListener('click', () => {
      const target = document.getElementById('gameIframe');
      if (!document.fullscreenElement) {
        target.requestFullscreen().catch(() => showToast('Tarayıcı tam ekran iznini engelledi.'));
      } else {
        document.exitFullscreen().catch(() => {});
      }
    });
    const minimalToggleBtn = document.getElementById('playerMinimalToggleBtn');
    if (minimalToggleBtn) {
      minimalToggleBtn.addEventListener('click', () => {
        const isMinimal = document.getElementById('playerModal').classList.contains('is-minimal');
        setPlayerMinimalMode(!isMinimal);
      });
    }
    const restoreBarBtn = document.getElementById('playerRestoreBarBtn');
    if (restoreBarBtn) {
      restoreBarBtn.addEventListener('click', () => setPlayerMinimalMode(false));
    }
    initScratchpadEvents();
    const playerMoreBtn = document.getElementById('playerMoreBtn');
    const playerMoreMenu = document.getElementById('playerMoreMenu');
    if (playerMoreBtn && playerMoreMenu) {
      const closeMoreMenu = () => {
        playerMoreMenu.classList.add('hidden');
        playerMoreBtn.setAttribute('aria-expanded', 'false');
      };

      playerMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closePlayerSwitcherMenu(); 
        const willOpen = playerMoreMenu.classList.contains('hidden');
        playerMoreMenu.classList.toggle('hidden', !willOpen);
        playerMoreBtn.setAttribute('aria-expanded', String(willOpen));
      });

      playerMoreMenu.addEventListener('click', () => closeMoreMenu());
      document.addEventListener('click', (e) => {
        if (!playerMoreMenu.classList.contains('hidden') &&
            !playerMoreMenu.contains(e.target) &&
            !playerMoreBtn.contains(e.target)) {
          closeMoreMenu();
        }
      });
    }
    const switcherBtn = document.getElementById('playerSwitcherBtn');
    const switcherMenu = document.getElementById('playerSwitcherMenu');
    if (switcherBtn && switcherMenu) {
      switcherBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (playerMoreMenu) {
          playerMoreMenu.classList.add('hidden');
          if (playerMoreBtn) playerMoreBtn.setAttribute('aria-expanded', 'false');
        }
        const willOpen = switcherMenu.classList.contains('hidden');
        switcherMenu.classList.toggle('hidden', !willOpen);
        switcherBtn.setAttribute('aria-expanded', String(willOpen));
      });

      document.addEventListener('click', (e) => {
        if (!switcherMenu.classList.contains('hidden') &&
            !switcherMenu.contains(e.target) &&
            !switcherBtn.contains(e.target)) {
          closePlayerSwitcherMenu();
        }
      });
    } 
    document.addEventListener('fullscreenchange', () => {
      document.getElementById('fullscreenBtnLabel').textContent =
        document.fullscreenElement ? 'Tam Ekrandan Çık' : 'Tam Ekran';
    });

    document.querySelectorAll('[data-score-team]').forEach(btn => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.delta || 0);
        if (btn.dataset.scoreTeam === 'A') state.scoreA = Math.max(0, state.scoreA + delta);
        else state.scoreB = Math.max(0, state.scoreB + delta);
        updateScoresUI();
      });
    });
    document.getElementById('resetScoresBtn').addEventListener('click', () => {
      state.scoreA = 0;
      state.scoreB = 0;
      updateScoresUI();
      showToast('Takım puanları sıfırlandı.');
    });
    document.querySelectorAll('[data-timer-preset]').forEach(btn => {
      btn.addEventListener('click', () => setTimerPreset(Number(btn.dataset.timerPreset)));
    });
    document.getElementById('timerStartPauseBtn').addEventListener('click', toggleTimerStartPause);
    document.getElementById('timerResetBtn').addEventListener('click', () => {
      stopTimerInterval();
      state.timerRemainingSec = state.timerPresetSec;
      updateTimerUI();
    });

    document.getElementById('guideCloseBtn').addEventListener('click', closeGuideModal);
    document.getElementById('guideDismissBtn').addEventListener('click', closeGuideModal);
    document.getElementById('guideModal').addEventListener('click', e => {
      if (e.target.id === 'guideModal') closeGuideModal();
    });
    document.getElementById('guidePlayBtn').addEventListener('click', () => {
      const game = state.activeGuideGame;
      closeGuideModal();
      if (game) openGamePlayer(game, { countPlay: true });
    });

    document.getElementById('playerShareBtn').addEventListener('click', () => {
      if (state.activePlayerGame) openShareModal(state.activePlayerGame);
    });
    document.getElementById('playerAuditBtn').addEventListener('click', () => {
      if (state.activePlayerGame) copyAuditReportLink(state.activePlayerGame);
    });
    const playerReportBtn = document.getElementById('playerReportBtn');
    if (playerReportBtn) {
      playerReportBtn.addEventListener('click', () => {
        if (state.activePlayerGame) openReportModal(state.activePlayerGame);
      });
    }
    const reportCloseBtn = document.getElementById('reportCloseBtn');
    const reportCancelBtn = document.getElementById('reportCancelBtn');
    const reportModal = document.getElementById('reportIssueModal');
    const reportForm = document.getElementById('reportIssueForm');
    if (reportCloseBtn) reportCloseBtn.addEventListener('click', closeReportModal);
    if (reportCancelBtn) reportCancelBtn.addEventListener('click', closeReportModal);
    if (reportModal) {
      reportModal.addEventListener('click', e => {
        if (e.target.id === 'reportIssueModal') closeReportModal();
      });
    }
    if (reportForm) reportForm.addEventListener('submit', submitIssueReport); 

    window.addEventListener('message', ev => {
      const d = ev.data;
      if (!d || d.type !== 'MATOYUN_AUDIT' || !d.gameId) return;
      db.ref(`audits/${d.gameId}`).update({
        jsErrors: Array.isArray(d.jsErrors) ? d.jsErrors : [],
        layoutIssues: Array.isArray(d.layoutIssues) ? d.layoutIssues : [],
        interactions: Array.isArray(d.interactions) ? d.interactions : [],
        telemetryUpdatedAt: Date.now()
      }).catch(() => {});
    }); 
    document.getElementById('shareCloseBtn').addEventListener('click', closeShareModal);
    document.getElementById('shareDismissBtn').addEventListener('click', closeShareModal);
    document.getElementById('shareModal').addEventListener('click', e => {
      if (e.target.id === 'shareModal') closeShareModal();
    });
    document.getElementById('shareCopyBtn').addEventListener('click', async () => {
      const input = document.getElementById('shareLinkInput');
      try {
        await navigator.clipboard.writeText(input.value);
      } catch (err) {
        input.select();
        document.execCommand('copy');
      }
      showToast('Oyun bağlantısı panoya kopyalandı.');
    });

    document.getElementById('openUploadGuideBtn').addEventListener('click', openUploadGuideModal);
    document.getElementById('uploadGuideCloseBtn').addEventListener('click', closeUploadGuideModal);
    const guideFsBtn = document.getElementById('uploadGuideFullscreenBtn');
    if (guideFsBtn) {
      guideFsBtn.addEventListener('click', () => {
        const box = document.getElementById('uploadGuideDialog');
        if (!document.fullscreenElement) {
          if (box && box.requestFullscreen) {
            box.requestFullscreen().catch(() => window.open('./rehber-animasyon.html', '_blank', 'noopener'));
          } else {
            window.open('./rehber-animasyon.html', '_blank', 'noopener');
          }
        } else {
          document.exitFullscreen().catch(() => {});
        }
      });
    }

    document.getElementById('uploadGuideModal').addEventListener('click', e => {
      if (e.target.id === 'uploadGuideModal') closeUploadGuideModal();
    });

    document.getElementById('subGameUrl').addEventListener('change', e => {
      const warn = validateExternalGameUrl(e.target.value);
      if (warn) showToast(warn);
    });

    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!document.getElementById('customDialogModal').classList.contains('hidden')) return;
      if (!document.getElementById('reportIssueModal').classList.contains('hidden')) closeReportModal();
      else if (!document.getElementById('uploadGuideModal').classList.contains('hidden')) closeUploadGuideModal();
      else if (!document.getElementById('shareModal').classList.contains('hidden')) closeShareModal();
      else if (!document.getElementById('guideModal').classList.contains('hidden')) closeGuideModal();
      else if (!document.getElementById('playerModal').classList.contains('hidden')) {
        if (scratchpad.open) {
          setScratchpadOpen(false, false);
        } else if (document.getElementById('playerModal').classList.contains('is-minimal')) {
          setPlayerMinimalMode(false);
        } else if (!document.fullscreenElement) {
          closeGamePlayer();
        }
      }
    });
  }

  function hidePagePreloader() {
    const loader = document.getElementById('pagePreloader');
    if (!loader || loader.classList.contains('is-hidden')) return;
    loader.classList.add('is-hidden');
    setTimeout(() => loader.remove(), 400);
  }

    /* ------------------------------------------------------------------------
     KART ÖNİZLEME (HOVER + DOKUNMATİK YEDEK)
     ------------------------------------------------------------------------ */
  const cardPreview = {
    el: null,
    backdrop: null,
    showTimer: null,
    hideTimer: null,
    activeGameId: null,
    isModal: false
  };

  function ensureCardPreviewElements() {
    if (cardPreview.el) return;

    const backdrop = document.createElement('div');
    backdrop.className = 'game-preview-backdrop hidden';
    backdrop.addEventListener('click', () => hideCardPreview(true));

    const pop = document.createElement('div');
    pop.className = 'game-preview-popover hidden';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Oyun Detay Önizlemesi');

    pop.addEventListener('mouseenter', () => {
      clearTimeout(cardPreview.hideTimer);
    });
    pop.addEventListener('mouseleave', () => {
      if (!cardPreview.isModal) scheduleHideCardPreview();
    });

    document.body.appendChild(backdrop);
    document.body.appendChild(pop);
    cardPreview.backdrop = backdrop;
    cardPreview.el = pop;

    window.addEventListener('scroll', () => {
      if (!cardPreview.isModal) hideCardPreview(true);
    }, { passive: true });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && cardPreview.activeGameId) hideCardPreview(true);
    });
  }

  function hideCardPreview(immediate) {
    clearTimeout(cardPreview.showTimer);
    clearTimeout(cardPreview.hideTimer);
    if (!cardPreview.el) return;
    cardPreview.el.classList.remove('is-visible');
    cardPreview.backdrop.classList.add('hidden');
    cardPreview.activeGameId = null;
    cardPreview.isModal = false;
    const closeNow = () => {
      if (!cardPreview.activeGameId && cardPreview.el) {
        cardPreview.el.classList.add('hidden');
        cardPreview.el.classList.remove('is-modal');
      }
    };
    if (immediate) closeNow();
    else setTimeout(closeNow, 160);
  }

  function scheduleHideCardPreview() {
    clearTimeout(cardPreview.showTimer);
    clearTimeout(cardPreview.hideTimer);
    cardPreview.hideTimer = setTimeout(() => hideCardPreview(false), 180);
  }

  function showCardPreview(game, anchorEl, asModal) {
    if (!game) return;
    ensureCardPreviewElements();
    clearTimeout(cardPreview.hideTimer);

    const pop = cardPreview.el;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const headerOffset = 82;

    // Masaüstü hover modunda kartın en az %65'i ekranda görünmüyorsa açma (yukarı fırlamayı önler)
    if (!asModal && anchorEl) {
      const r = anchorEl.getBoundingClientRect();
      const visTop = Math.max(r.top, headerOffset);
      const visBot = Math.min(r.bottom, vh);
      const visibleRatio = r.height > 0 ? Math.max(0, visBot - visTop) / r.height : 0;
      if (visibleRatio < 0.65) return;
    }

    cardPreview.activeGameId = game.id;
    cardPreview.isModal = Boolean(asModal);

    pop.innerHTML = `
      <div class="gp-inner">
        <div class="gp-header-strip">
          <span>Hızlı Önizleme • ${escapeHtml(game.grade)}. Sınıf</span>
          <span>${Number(game.plays || 0)} oynanma</span>
        </div>
        <div class="gp-cover">
          ${renderCoverMarkup(game)}
          <button type="button" class="gp-close-btn" data-gp-close aria-label="Kapat">✕</button>
        </div>
        <div class="gp-body">
          <h3 class="gp-title">${escapeHtml(game.title || 'Adsız Oyun')}</h3>
          <div class="gp-tags">
            <span class="gp-tag">${escapeHtml(game.topic || 'Matematik')}</span>
            ${game.outcome ? `<span class="gp-tag code">${escapeHtml(game.outcome)}</span>` : ''}
          </div>
          <p class="gp-desc">${escapeHtml(game.description || '')}</p>
          <div class="gp-specs">
            <div class="gp-spec-item">
              <span>Ders Aşaması</span>
              <strong>${escapeHtml(game.stage || 'Konu Pekiştirme')}</strong>
            </div>
            <div class="gp-spec-item">
              <span>Önerilen Süre</span>
              <strong>${escapeHtml(game.duration || '10-15 dk')}</strong>
            </div>
            <div class="gp-spec-item">
              <span>Uygulama</span>
              <strong>${escapeHtml(game.playMode || 'Bireysel / Tahta')}</strong>
            </div>
            <div class="gp-spec-item">
              <span>Yapımcı</span>
              <strong>${escapeHtml(game.creator || 'Öğrenci Yapımı')}</strong>
            </div>
          </div>
          <div class="gp-actions">
            <button type="button" class="btn btn-outline btn-sm" data-gp-guide="${escapeHtml(game.id)}">Öğretmen Kılavuzu</button>
            <button type="button" class="btn btn-primary btn-sm" data-gp-play="${escapeHtml(game.id)}">▶ Oyna</button>
          </div>
        </div>
      </div>`;

    pop.querySelector('[data-gp-close]').addEventListener('click', () => hideCardPreview(true));
    pop.querySelector('[data-gp-guide]').addEventListener('click', () => {
      hideCardPreview(true);
      openGuideById(game.id);
    });
    pop.querySelector('[data-gp-play]').addEventListener('click', () => {
      hideCardPreview(true);
      openGameById(game.id);
    });

    pop.classList.remove('hidden', 'is-left', 'is-right');
    pop.classList.toggle('is-modal', cardPreview.isModal);
    cardPreview.backdrop.classList.toggle('hidden', !cardPreview.isModal);

    if (!cardPreview.isModal && anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      const popW = pop.offsetWidth || 360;
      const popH = pop.offsetHeight || 420;
      const gap = 14;

      let left = rect.right + gap;
      let side = 'is-right';
      if (left + popW > vw - 12) {
        left = rect.left - popW - gap;
        side = 'is-left';
      }
      if (left < 12) {
        left = Math.max(12, Math.min(vw - popW - 12, rect.left));
      }

      // Kartla hizalı kalsın, üst menünün altına veya ekran dibine taşmasın
      let top = rect.top;
      if (top + popH > vh - 12) {
        top = Math.max(headerOffset, vh - popH - 12);
      }
      if (top < headerOffset) {
        top = headerOffset;
      }

      // Okun ucunu kartın dikey ortasına hizala
      const cardMidY = rect.top + rect.height / 2;
      const arrowTop = Math.max(28, Math.min(popH - 28, cardMidY - top));
      pop.style.setProperty('--arrow-top', `${Math.round(arrowTop)}px`);

      pop.classList.add(side);
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    requestAnimationFrame(() => pop.classList.add('is-visible'));
  }

  function bindCardPreviewEvents(grid) {
    const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    grid.querySelectorAll('[data-card-game-id]').forEach(card => {
      const gameId = card.dataset.cardGameId;
      const game = state.games.find(g => g.id === gameId);
      if (!game) return;

      if (canHover) {
        card.addEventListener('mouseenter', () => {
          clearTimeout(cardPreview.hideTimer);
          clearTimeout(cardPreview.showTimer);
          cardPreview.showTimer = setTimeout(() => {
            showCardPreview(game, card, false);
          }, 320);
        });

        card.addEventListener('mouseleave', () => {
          scheduleHideCardPreview();
        });
      }

      card.addEventListener('click', (e) => {
        if (e.target.closest('button, a, input')) return;
        if (!canHover) {
          showCardPreview(game, card, true);
        }
      });
    });
  }
 
  function init() {
    const savedTheme = (() => {
      try { return localStorage.getItem(THEME_KEY) || 'light'; } catch (e) { return 'light'; }
    })();
    applyTheme(savedTheme);
    updateScoresUI();
    updateTimerUI();
    bindEvents();

    // İnternet çok yavaşsa ekranın takılı kalmaması için güvenlik sınırı
    setTimeout(hidePagePreloader, 5000);

    // Oturum durumunu canlı dinle
    auth.onAuthStateChanged(user => {
      state.currentUser = user;
      const email = user && user.email ? user.email.toLowerCase() : '';
      state.isAdmin = Boolean(email && ADMIN_EMAILS.includes(email));
      updateAuthUI();
    });

    // Firebase veritabanını canlı dinle
    db.ref('games').on('value', snapshot => {
      const val = snapshot.val() || {};
      state.games = Object.values(val).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      state.loadingGames = false;
      refreshAllViews();
      hidePagePreloader();

      if (!state.handledInitialDeepLink) {
        state.handledInitialDeepLink = true;
        const targetId = new URLSearchParams(window.location.search).get('oyun');
        if (targetId) {
          const found = state.games.find(g => g.id === targetId && g.status === 'approved');
          if (found) openGamePlayer(found, { countPlay: true });
          else showToast('Bağlantıdaki oyun bulunamadı veya henüz yayında değil.');
        }
      }
    }, err => {
      state.loadingGames = false;
      refreshAllViews();
      hidePagePreloader();
      showToast('Veritabanı okunamadı: ' + (err.message || ''));
    });

    db.ref('reports').on('value', snapshot => {
      const val = snapshot.val() || {};
      state.reports = Object.entries(val)
        .map(([id, item]) => ({ id, ...item }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      updatePendingBadge();
      if (state.activeView === 'admin') renderAdminPanel();
    }, () => {});
  }

  init();
})(window);
