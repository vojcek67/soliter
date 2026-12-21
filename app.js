/*
 * Solitér — Offline-first Klondike Solitaire (Slovak UI)
 * Rules: Draw 1, unlimited stock redeals, full Undo, identical across all 4 difficulties.
 */
(function () {
  'use strict';

  const DE = window.DealEngine;
  const STORAGE_KEY = 'soliter_pwa_v1';
  const MAX_HISTORY_SEEDS = 100;
  const MAX_UNDO_STEPS = 400;
  const DRAG_THRESHOLD_PX = 7;

  const DIFF_LABELS = {
    easy: 'Ľahká',
    medium: 'Stredná',
    hard: 'Ťažká',
    expert: 'Expert'
  };

  // Suit order matches dealEngine.js: 0=♠, 1=♥, 2=♣, 3=♦
  const SUIT_SYMBOLS = ['♠', '♥', '♣', '♦'];
  const SUIT_NAMES = ['pika', 'srdce', 'kríž', 'káro'];
  const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const COURT_SET = { 11: true, 12: true, 13: true };

  // Clean geometric Swiss SVG paths (24x24 viewBox)
  const SUIT_PATHS = [
    // 0: Spade ♠
    'M12 2.2C9.5 6.4 3.5 10.1 3.5 14.3c0 2.5 1.9 4.3 4.3 4.3 1.5 0 2.8-.7 3.5-1.9-.2 1.8-.9 3.6-2.2 5.1h5.8c-1.3-1.5-2-3.3-2.2-5.1.7 1.2 2 1.9 3.5 1.9 2.4 0 4.3-1.8 4.3-4.3 0-4.2-6-7.9-8.5-12.1z',
    // 1: Heart ♥
    'M12 21.3s-8.6-5.2-8.6-11.2c0-2.9 2.2-5.1 4.9-5.1 1.7 0 3.1.9 3.7 2.2.6-1.3 2-2.2 3.7-2.2 2.7 0 4.9 2.2 4.9 5.1 0 6-8.6 11.2-8.6 11.2z',
    // 2: Club ♣
    'M12 2.8a3.8 3.8 0 0 0-3.4 5.5A3.9 3.9 0 0 0 3.3 12a3.9 3.9 0 0 0 6.4 3c.5-.4 1-.9 1.4-1.5-.2 2.5-.9 5.2-2.3 7.7h6.4c-1.4-2.5-2.1-5.2-2.3-7.7.4.6.9 1.1 1.4 1.5a3.9 3.9 0 0 0 6.4-3 3.9 3.9 0 0 0-5.3-3.7A3.8 3.8 0 0 0 12 2.8z',
    // 3: Diamond ♦
    'M12 2.2 20.1 12 12 21.8 3.9 12z'
  ];

  // -------------------------------------------------------------------------
  // Persistent Storage (always try/catch wrapped)
  // -------------------------------------------------------------------------
  function defaultRecords() {
    const rec = {};
    DE.DIFFICULTIES.forEach(function (d) {
      rec[d] = { bestScore: null, bestTime: null, fewestMoves: null, wins: 0 };
    });
    return rec;
  }

  const MODE_META = {
    klondike: {
      label: 'Klasický',
      hint: '7 stĺpcov · 4 farby',
      diffHint: 'Rozloženie kariet · ťahanie po 1'
    },
    spider: {
      label: 'Pavúk (1 farba)',
      hint: '10 stĺpcov · všetky ♠',
      diffHint: 'Rozloženie kariet · na všetkých 10 stĺpcov'
    }
  };

  function defaultStore() {
    return {
      mode: 'klondike',
      difficulty: 'medium',
      records: defaultRecords(),
      spiderRecords: defaultRecords(),
      dailyDone: {},         // key: "YYYY-MM-DD:diff" or "YYYY-MM-DD:spider:diff"
      recentSeeds: [],       // rolling last 100 Klondike random deal IDs
      recentSpiderSeeds: [], // rolling last 100 Spider random deal IDs
      currentGame: null      // saved unfinished game snapshot
    };
  }

  function normalizeRecords(src) {
    const out = defaultRecords();
    if (src && typeof src === 'object') {
      DE.DIFFICULTIES.forEach(function (d) {
        const r = src[d];
        if (r && typeof r === 'object') {
          out[d] = {
            bestScore: typeof r.bestScore === 'number' ? r.bestScore : null,
            bestTime: typeof r.bestTime === 'number' ? r.bestTime : null,
            fewestMoves: typeof r.fewestMoves === 'number' ? r.fewestMoves : null,
            wins: typeof r.wins === 'number' ? r.wins : 0
          };
        }
      });
    }
    return out;
  }

  function loadStore() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultStore();
      const parsed = JSON.parse(raw);
      const base = defaultStore();
      if (parsed.mode === 'klondike' || parsed.mode === 'spider') {
        base.mode = parsed.mode;
      }
      if (DE.DIFFICULTIES.indexOf(parsed.difficulty) !== -1) {
        base.difficulty = parsed.difficulty;
      }
      base.records = normalizeRecords(parsed.records);
      base.spiderRecords = normalizeRecords(parsed.spiderRecords);
      if (parsed.dailyDone && typeof parsed.dailyDone === 'object') {
        base.dailyDone = parsed.dailyDone;
      }
      if (Array.isArray(parsed.recentSeeds)) {
        base.recentSeeds = parsed.recentSeeds.slice(-MAX_HISTORY_SEEDS);
      }
      if (Array.isArray(parsed.recentSpiderSeeds)) {
        base.recentSpiderSeeds = parsed.recentSpiderSeeds.slice(-MAX_HISTORY_SEEDS);
      }
      if (parsed.currentGame && typeof parsed.currentGame === 'object') {
        base.currentGame = parsed.currentGame;
      }
      return base;
    } catch (_) {
      return defaultStore();
    }
  }

  function saveStore() {
    try {
      store.currentGame = state && !state.won ? serializeGameState() : null;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (_) {
      // Ignore quota / privacy mode failures cleanly
    }
  }

  const store = loadStore();

  // -------------------------------------------------------------------------
  // Runtime State
  // -------------------------------------------------------------------------
  let state = null;
  let undoStack = [];
  let timerHandle = null;
  let autoFinishHandle = null;
  let autoFinishing = false;
  let prefetchBuffer = null; // { mode, difficulty, deal }
  let prefetchHandle = null;
  let prefetchBusy = false;
  let activeDrag = null;
  let hintCycleIdx = 0;
  let hintTimer = null;
  let reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let layoutMetrics = { cardW: 48, cardH: 67, stepDown: 11, stepUp: 21 };

  // DOM refs
  const el = {
    app: document.getElementById('app'),
    hud: document.getElementById('hud'),
    board: document.getElementById('board'),
    topRowKlondike: document.getElementById('top-row-klondike'),
    topRowSpider: document.getElementById('top-row-spider'),
    score: document.getElementById('stat-score'),
    time: document.getElementById('stat-time'),
    moves: document.getElementById('stat-moves'),
    btnHint: document.getElementById('btn-hint'),
    btnUndo: document.getElementById('btn-undo'),
    btnMenu: document.getElementById('btn-menu'),
    hintToast: document.getElementById('hint-toast'),
    btnAutofinish: document.getElementById('btn-autofinish'),
    stock: document.getElementById('stock-slot'),
    waste: document.getElementById('waste-slot'),
    spiderStock: document.getElementById('spider-stock-slot'),
    spiderRuns: [0, 1, 2, 3, 4, 5, 6, 7].map(function (i) {
      return document.getElementById('spider-run-' + i);
    }),
    foundations: [
      document.getElementById('foundation-0'),
      document.getElementById('foundation-1'),
      document.getElementById('foundation-2'),
      document.getElementById('foundation-3')
    ],
    tableaus: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (i) {
      return document.getElementById('tableau-' + i);
    }),
    dragLayer: document.getElementById('drag-layer'),
    menuModal: document.getElementById('menu-modal'),
    btnMenuClose: document.getElementById('btn-menu-close'),
    btnResumeGame: document.getElementById('btn-resume-game'),
    seedBadge: document.getElementById('seed-badge'),
    btnNewGame: document.getElementById('btn-new-game'),
    btnDailyGame: document.getElementById('btn-daily-game'),
    dailyDoneBadge: document.getElementById('daily-done-badge'),
    modeHintLabel: document.getElementById('mode-hint-label'),
    modeButtons: Array.prototype.slice.call(document.querySelectorAll('.mode-btn')),
    diffHintLabel: document.getElementById('diff-hint-label'),
    diffButtons: Array.prototype.slice.call(document.querySelectorAll('.diff-btn')),
    recordsDiffLabel: document.getElementById('records-diff-label'),
    recScore: document.getElementById('rec-score'),
    recTime: document.getElementById('rec-time'),
    recMoves: document.getElementById('rec-moves'),
    recWins: document.getElementById('rec-wins'),
    offlineStatus: document.getElementById('offline-status'),
    btnResetStats: document.getElementById('btn-reset-stats'),
    resetConfirm: document.getElementById('reset-confirm'),
    btnResetYes: document.getElementById('btn-reset-yes'),
    btnResetNo: document.getElementById('btn-reset-no'),
    winModal: document.getElementById('win-modal'),
    winTitle: document.getElementById('win-title'),
    winSubtitle: document.getElementById('win-subtitle'),
    winScore: document.getElementById('win-score'),
    winTime: document.getElementById('win-time'),
    winMoves: document.getElementById('win-moves'),
    winRecScore: document.getElementById('win-rec-score'),
    winRecTime: document.getElementById('win-rec-time'),
    winRecMoves: document.getElementById('win-rec-moves'),
    btnWinNew: document.getElementById('btn-win-new'),
    btnWinMenu: document.getElementById('btn-win-menu')
  };

  // Inject shared inline SVG gradients once (berry-crimson & plum-charcoal)
  function injectSvgDefs() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    svg.style.pointerEvents = 'none';
    svg.innerHTML =
      '<defs>' +
      '<linearGradient id="sg-red" x1="0" y1="0" x2="0.4" y2="1">' +
      '<stop offset="0%" stop-color="#cf386d"/>' +
      '<stop offset="100%" stop-color="#a82454"/>' +
      '</linearGradient>' +
      '<linearGradient id="sg-black" x1="0" y1="0" x2="0.3" y2="1">' +
      '<stop offset="0%" stop-color="#3d1c4f"/>' +
      '<stop offset="100%" stop-color="#220d2e"/>' +
      '</linearGradient>' +
      '</defs>';
    document.body.insertBefore(svg, document.body.firstChild);
  }

  // -------------------------------------------------------------------------
  // Card helpers & serialization
  // -------------------------------------------------------------------------
  function cloneCard(c) {
    return { id: c.id, suit: c.suit, rank: c.rank, color: c.color, faceUp: !!c.faceUp };
  }

  function isSpiderMode() {
    return state ? state.mode === 'spider' : store.mode === 'spider';
  }

  function activeRecords(mode) {
    return mode === 'spider' ? store.spiderRecords : store.records;
  }

  function activeRecentSeeds(mode) {
    return mode === 'spider' ? store.recentSpiderSeeds : store.recentSeeds;
  }

  function dailyRecordKey(dateStr, mode, diff) {
    return mode === 'spider' ? (dateStr + ':spider:' + diff) : (dateStr + ':' + diff);
  }

  function cloneState(s) {
    if (s.mode === 'spider') {
      return {
        mode: 'spider',
        seedId: s.seedId,
        difficulty: s.difficulty,
        isDaily: s.isDaily,
        dateStr: s.dateStr || null,
        tableau: s.tableau.map(function (col) { return col.map(cloneCard); }),
        stock: s.stock.map(cloneCard),
        completedRuns: s.completedRuns || 0,
        score: s.score,
        moves: s.moves,
        elapsedSec: s.elapsedSec,
        started: s.started,
        won: s.won
      };
    }
    return {
      mode: 'klondike',
      seedId: s.seedId,
      difficulty: s.difficulty,
      isDaily: s.isDaily,
      dateStr: s.dateStr || null,
      tableau: s.tableau.map(function (col) { return col.map(cloneCard); }),
      foundations: s.foundations.map(function (pile) { return pile.map(cloneCard); }),
      stock: s.stock.map(cloneCard),
      waste: s.waste.map(cloneCard),
      score: s.score,
      moves: s.moves,
      elapsedSec: s.elapsedSec,
      started: s.started,
      won: s.won,
      foundationDebt: Object.assign({}, s.foundationDebt || {})
    };
  }

  function serializeGameState() {
    return cloneState(state);
  }

  function isValidGameSnapshot(snap) {
    if (!snap || !Array.isArray(snap.tableau) || !Array.isArray(snap.stock)) return false;
    if (snap.mode === 'spider') {
      if (snap.tableau.length !== 10) return false;
      const runs = typeof snap.completedRuns === 'number' ? snap.completedRuns : 0;
      if (runs < 0 || runs > 8) return false;
      let total = snap.stock.length + runs * 13;
      for (let c = 0; c < 10; c++) {
        if (!Array.isArray(snap.tableau[c])) return false;
        total += snap.tableau[c].length;
      }
      return total === 104;
    }
    // Classic Klondike (backwards-compatible with older snapshots lacking mode)
    if (snap.tableau.length !== 7) return false;
    if (!Array.isArray(snap.foundations) || snap.foundations.length !== 4) return false;
    if (!Array.isArray(snap.waste)) return false;
    let total = snap.stock.length + snap.waste.length;
    for (let c = 0; c < 7; c++) {
      if (!Array.isArray(snap.tableau[c])) return false;
      total += snap.tableau[c].length;
    }
    for (let f = 0; f < 4; f++) {
      if (!Array.isArray(snap.foundations[f])) return false;
      total += snap.foundations[f].length;
    }
    return total === 52;
  }

  function initStateFromDeal(deal) {
    if (deal.mode === 'spider') {
      return {
        mode: 'spider',
        seedId: deal.seedId,
        difficulty: deal.difficulty,
        isDaily: !!deal.isDaily,
        dateStr: deal.dateStr || null,
        tableau: deal.tableau.map(function (col) { return col.map(cloneCard); }),
        stock: deal.stock.map(cloneCard),
        completedRuns: 0,
        score: 500,
        moves: 0,
        elapsedSec: 0,
        started: false,
        won: false
      };
    }
    return {
      mode: 'klondike',
      seedId: deal.seedId,
      difficulty: deal.difficulty,
      isDaily: !!deal.isDaily,
      dateStr: deal.dateStr || null,
      tableau: deal.tableau.map(function (col) { return col.map(cloneCard); }),
      foundations: [[], [], [], []],
      stock: deal.stock.map(cloneCard),
      waste: [],
      score: 0,
      moves: 0,
      elapsedSec: 0,
      started: false,
      won: false,
      foundationDebt: {}
    };
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return String(m).padStart(2, '0') + ':' + String(rem).padStart(2, '0');
  }

  function totalFoundationCount() {
    if (state.mode === 'spider') return (state.completedRuns || 0) * 13;
    return state.foundations[0].length + state.foundations[1].length +
      state.foundations[2].length + state.foundations[3].length;
  }

  function totalFaceDownCount() {
    let n = 0;
    for (let c = 0; c < state.tableau.length; c++) {
      const col = state.tableau[c];
      for (let i = 0; i < col.length; i++) {
        if (!col[i].faceUp) n++;
      }
    }
    return n;
  }

  function totalSpiderTableauCards() {
    let n = 0;
    for (let c = 0; c < state.tableau.length; c++) n += state.tableau[c].length;
    return n;
  }

  function getSpiderMovableStart(colCards) {
    if (!colCards || colCards.length === 0) return -1;
    let start = colCards.length - 1;
    if (!colCards[start].faceUp) return -1;
    while (start > 0 && colCards[start - 1].faceUp && colCards[start - 1].rank === colCards[start].rank + 1) {
      start--;
    }
    return start;
  }

  // -------------------------------------------------------------------------
  // Responsive card sizing (fits 7 or 10 columns cleanly from 360px phones to PC)
  // -------------------------------------------------------------------------
  function updateLayoutMetrics() {
    const appRect = el.app.getBoundingClientRect();
    const vw = appRect.width || window.innerWidth;
    const vh = appRect.height || window.innerHeight;
    const isSpider = isSpiderMode();
    const cols = isSpider ? 10 : 7;

    el.app.classList.toggle('mode-spider', isSpider);

    const colGap = isSpider
      ? (vw >= 720 ? 8 : (vw >= 480 ? 4 : 2))
      : (vw >= 720 ? 10 : (vw >= 480 ? 7 : 4));
    const padX = isSpider
      ? (vw >= 720 ? 14 : (vw >= 480 ? 8 : 4))
      : (vw >= 720 ? 16 : (vw >= 480 ? 10 : 6));
    const hudH = vw >= 520 ? 52 : 46;
    const rowGap = Math.max(8, Math.min(14, Math.round(vh * 0.015)));

    const maxBoardW = Math.min(vw, 960);
    const availW = maxBoardW - padX * 2 - colGap * (cols - 1);
    const maxWFromWidth = Math.floor(availW / cols);

    // Reserve HUD + board padding + row gap + breathing room for stacked tableau cards
    const availH = vh - hudH - 20 - rowGap;
    const maxHFromHeight = Math.floor(availH / 3.2);
    const maxWFromHeight = Math.floor(maxHFromHeight / 1.4);

    // On portrait phones width dominates; on short landscape windows height dominates
    const minW = isSpider ? 31 : 38;
    const maxW = isSpider ? 84 : 104;
    const cardW = Math.max(minW, Math.min(maxW, maxWFromWidth, vw > vh * 1.15 ? maxWFromHeight : maxWFromWidth));
    const cardH = Math.round(cardW * 1.4);
    const cardR = Math.max(4, Math.min(10, Math.round(cardW * 0.115)));
    const stepDown = isSpider
      ? Math.max(6, Math.min(14, Math.round(cardH * 0.14)))
      : Math.max(8, Math.min(15, Math.round(cardH * 0.16)));
    const stepUp = isSpider
      ? Math.max(16, Math.min(28, Math.round(cardH * 0.31)))
      : Math.max(19, Math.min(31, Math.round(cardH * 0.30)));

    layoutMetrics = { cardW, cardH, stepDown, stepUp, colGap, padX, hudH, cols };

    const root = document.documentElement.style;
    root.setProperty('--cols', String(cols));
    root.setProperty('--board-pad-x', padX + 'px');
    root.setProperty('--col-gap', colGap + 'px');
    root.setProperty('--card-w', cardW + 'px');
    root.setProperty('--card-h', cardH + 'px');
    root.setProperty('--card-r', cardR + 'px');
    root.setProperty('--step-down', stepDown + 'px');
    root.setProperty('--step-up', stepUp + 'px');
    root.setProperty('--hud-h', hudH + 'px');
  }

  // -------------------------------------------------------------------------
  // Card DOM builders (pure CSS + inline SVG)
  // -------------------------------------------------------------------------
  function suitSvg(suit, className) {
    const gradId = (suit & 1) === 1 ? 'sg-red' : 'sg-black';
    return '<svg class="' + className + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="' + SUIT_PATHS[suit] + '" fill="url(#' + gradId + ')"/>' +
      '</svg>';
  }

  function createCardElement(card, sourceInfo) {
    const div = document.createElement('div');
    div.dataset.cardId = String(card.id);

    if (!card.faceUp) {
      div.className = 'card card-back';
      div.innerHTML = '<div class="card-back-inner"></div>';
      return div;
    }

    const isRed = (card.suit & 1) === 1;
    div.className = 'card card-face ' + (isRed ? 'card-red' : 'card-black');
    const rankStr = RANK_LABELS[card.rank];

    let centerHtml;
    if (COURT_SET[card.rank]) {
      centerHtml =
        '<div class="card-court-badge">' +
        '<span class="card-court-letter">' + rankStr + '</span>' +
        suitSvg(card.suit, 'card-court-suit') +
        '</div>';
    } else {
      centerHtml = suitSvg(card.suit, 'card-center-suit');
    }

    div.innerHTML =
      '<div class="card-top">' +
      '<span class="card-rank">' + rankStr + '</span>' +
      suitSvg(card.suit, 'card-mini-suit') +
      '</div>' +
      '<div class="card-center">' + centerHtml + '</div>' +
      '<span class="card-accent-bar" aria-hidden="true"></span>';

    div.setAttribute('aria-label', rankStr + ' ' + SUIT_NAMES[card.suit]);

    if (sourceInfo) {
      div.dataset.srcType = sourceInfo.type;
      if (sourceInfo.col !== undefined) div.dataset.srcCol = String(sourceInfo.col);
      if (sourceInfo.idx !== undefined) div.dataset.srcIdx = String(sourceInfo.idx);
      if (sourceInfo.foundation !== undefined) div.dataset.srcFound = String(sourceInfo.foundation);
      div.addEventListener('pointerdown', onCardPointerDown);
    }

    return div;
  }

  function computeColumnOffsets(colCards, maxAvailH) {
    const offsets = new Array(colCards.length);
    if (colCards.length === 0) return offsets;

    let downCount = 0;
    let upCount = 0;
    for (let i = 0; i < colCards.length - 1; i++) {
      if (colCards[i].faceUp) upCount++;
      else downCount++;
    }

    let stepD = layoutMetrics.stepDown;
    let stepU = layoutMetrics.stepUp;
    const rawSpan = downCount * stepD + upCount * stepU;
    const maxSpan = Math.max(40, maxAvailH - layoutMetrics.cardH - 8);

    if (rawSpan > maxSpan && rawSpan > 0) {
      const ratio = maxSpan / rawSpan;
      stepD = Math.max(5, Math.floor(stepD * ratio));
      stepU = Math.max(14, Math.floor(stepU * ratio));
      // If still overflowing with very long face-up stack, tighten proportionally
      const newSpan = downCount * stepD + upCount * stepU;
      if (newSpan > maxSpan) {
        const upBudget = Math.max(12 * upCount, maxSpan - downCount * 4);
        stepD = downCount > 0 ? Math.max(3, Math.floor((maxSpan - Math.min(newSpan, upBudget)) / downCount)) : 0;
        stepU = upCount > 0 ? Math.max(11, Math.floor(Math.max(0, maxSpan - downCount * stepD) / upCount)) : 0;
      }
    }

    let y = 0;
    for (let i = 0; i < colCards.length; i++) {
      offsets[i] = y;
      if (i < colCards.length - 1) {
        y += colCards[i].faceUp ? stepU : stepD;
      }
    }
    return offsets;
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------
  function renderHud() {
    el.score.textContent = String(state.score);
    el.time.textContent = formatTime(state.elapsedSec);
    el.moves.textContent = String(state.moves);
    el.btnHint.disabled = autoFinishing || state.won;
    el.btnUndo.disabled = undoStack.length === 0 || autoFinishing || state.won;
  }

  function renderAutofinish() {
    const canFinish = state.mode !== 'spider' && !state.won && !autoFinishing &&
      totalFaceDownCount() === 0 && totalFoundationCount() < 52;
    el.btnAutofinish.hidden = !canFinish;
  }

  function renderBoard(animateItems) {
    const isSpider = state.mode === 'spider';
    const colCount = isSpider ? 10 : 7;

    el.topRowKlondike.hidden = isSpider;
    el.topRowSpider.hidden = !isSpider;
    for (let c = 7; c < 10; c++) {
      el.tableaus[c].hidden = !isSpider;
    }

    if (isSpider) {
      // Completed 13-card K -> A runs (8 slots)
      const done = state.completedRuns || 0;
      for (let f = 0; f < 8; f++) {
        const slot = el.spiderRuns[f];
        slot.innerHTML = '';
        if (f < done) {
          slot.classList.add('filled');
          const kingNode = createCardElement({ id: -100 - f, suit: 0, rank: 13, color: 0, faceUp: true }, null);
          kingNode.style.pointerEvents = 'none';
          kingNode.dataset.baseZ = '1';
          kingNode.style.zIndex = '1';
          slot.appendChild(kingNode);
        } else {
          slot.classList.remove('filled');
          const ph = document.createElement('span');
          ph.className = 'foundation-placeholder';
          ph.textContent = 'K';
          slot.appendChild(ph);
        }
      }

      // Spider stock (deals 10 cards across all 10 columns)
      el.spiderStock.innerHTML = '';
      const dealsLeft = Math.floor(state.stock.length / 10);
      if (dealsLeft > 0) {
        const layers = Math.min(2, dealsLeft - 1);
        for (let l = layers; l >= 1; l--) {
          const edge = document.createElement('div');
          edge.className = 'spider-stock-edge';
          edge.style.transform = 'translate3d(' + (-l * 2) + 'px, 0, 0)';
          edge.style.zIndex = String(1 - l);
          el.spiderStock.appendChild(edge);
        }
        const back = createCardElement({ id: -1, faceUp: false }, null);
        back.style.pointerEvents = 'none';
        back.style.zIndex = '3';
        el.spiderStock.appendChild(back);
        const pill = document.createElement('span');
        pill.className = 'stock-count-pill';
        pill.style.zIndex = '4';
        pill.textContent = dealsLeft + '×';
        el.spiderStock.appendChild(pill);
        el.spiderStock.setAttribute('aria-label', 'Rozdať 10 nových kariet (zostáva ' + dealsLeft + ' rozdaní)');
      } else {
        el.spiderStock.setAttribute('aria-label', 'Balíček je prázdny');
      }
    } else {
      // Klondike Stock
      el.stock.innerHTML = '';
      if (state.stock.length > 0) {
        const back = createCardElement({ id: -1, faceUp: false }, null);
        back.style.pointerEvents = 'none';
        el.stock.appendChild(back);
        const pill = document.createElement('span');
        pill.className = 'stock-count-pill';
        pill.textContent = String(state.stock.length);
        el.stock.appendChild(pill);
        el.stock.setAttribute('aria-label', 'Ťahať kartu z balíčka (' + state.stock.length + ')');
      } else if (state.waste.length > 0) {
        el.stock.innerHTML =
          '<div class="stock-empty-glyph" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24">' +
          '<path d="M17.5 8A6.5 6.5 0 1 0 18 14.5M17.5 3.5V8H13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter"/>' +
          '</svg></div>';
        el.stock.setAttribute('aria-label', 'Otočiť odkladací balíček');
      } else {
        el.stock.setAttribute('aria-label', 'Balíček je prázdny');
      }

      // Klondike Waste (render top 2 visually)
      el.waste.innerHTML = '';
      const wStart = Math.max(0, state.waste.length - 2);
      for (let i = wStart; i < state.waste.length; i++) {
        const card = state.waste[i];
        const isTop = i === state.waste.length - 1;
        const node = createCardElement(card, isTop ? { type: 'waste', idx: i } : null);
        const baseZ = String(i + 1);
        node.dataset.baseZ = baseZ;
        node.style.zIndex = baseZ;
        if (!isTop) {
          node.style.pointerEvents = 'none';
        }
        el.waste.appendChild(node);
      }

      // Klondike Foundations
      for (let f = 0; f < 4; f++) {
        const slot = el.foundations[f];
        slot.innerHTML = '';
        const pile = state.foundations[f];
        if (pile.length === 0) {
          const ph = document.createElement('span');
          ph.className = 'foundation-placeholder';
          ph.textContent = 'A';
          slot.appendChild(ph);
        } else {
          const top = pile[pile.length - 1];
          const node = createCardElement(top, { type: 'foundation', foundation: f, idx: pile.length - 1 });
          node.dataset.baseZ = '1';
          node.style.zIndex = '1';
          slot.appendChild(node);
        }
      }
    }

    // Tableau (7 columns Klondike, 10 columns Spider)
    const tableauRect = el.tableaus[0].getBoundingClientRect();
    const maxAvailH = tableauRect.height || (window.innerHeight - 180);

    for (let c = 0; c < colCount; c++) {
      const colEl = el.tableaus[c];
      colEl.innerHTML = '';
      const base = document.createElement('div');
      base.className = 'tableau-empty-base';
      colEl.appendChild(base);

      const colCards = state.tableau[c];
      const offsets = computeColumnOffsets(colCards, maxAvailH);
      const movableStart = isSpider ? getSpiderMovableStart(colCards) : 0;

      for (let i = 0; i < colCards.length; i++) {
        const card = colCards[i];
        const src = card.faceUp ? { type: 'tableau', col: c, idx: i } : null;
        const node = createCardElement(card, src);
        if (isSpider && card.faceUp && i < movableStart) {
          node.classList.add('card-blocked');
        }
        const baseZ = String(i + 1);
        node.style.setProperty('--card-y', offsets[i] + 'px');
        node.style.transform = 'translate3d(0, ' + offsets[i] + 'px, 0)';
        node.dataset.baseZ = baseZ;
        node.style.zIndex = baseZ;
        colEl.appendChild(node);
      }
    }

    renderHud();
    renderAutofinish();

    // Optional lightweight FLIP glide for tap-to-move / Spider stock deals
    if (!reducedMotion && Array.isArray(animateItems) && animateItems.length > 0) {
      const animEntries = [];
      for (let k = 0; k < animateItems.length; k++) {
        const item = animateItems[k];
        if (!item || !item.rect) continue;
        const movedEl = el.board.querySelector('[data-card-id="' + item.id + '"]');
        if (!movedEl) continue;
        const toRect = movedEl.getBoundingClientRect();
        const dx = item.rect.left - toRect.left;
        const dy = item.rect.top - toRect.top;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
          animEntries.push({
            el: movedEl,
            dx,
            dy,
            targetY: movedEl.style.getPropertyValue('--card-y') || '0px',
            tempZ: String(600 + k)
          });
        }
      }

      if (animEntries.length > 0) {
        for (let k = 0; k < animEntries.length; k++) {
          const entry = animEntries[k];
          entry.el.style.zIndex = entry.tempZ;
          entry.el.style.transition = 'none';
          entry.el.style.transform = 'translate3d(' + entry.dx + 'px, calc(' + entry.targetY + ' + ' + entry.dy + 'px), 0)';
        }
        animEntries[0].el.getBoundingClientRect();
        for (let k = 0; k < animEntries.length; k++) {
          const entry = animEntries[k];
          entry.el.style.transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
          entry.el.style.transform = 'translate3d(0, ' + entry.targetY + ', 0)';
        }
        setTimeout(function () {
          for (let k = 0; k < animEntries.length; k++) {
            const movedEl = animEntries[k].el;
            if (movedEl.isConnected) {
              movedEl.style.transition = '';
              movedEl.style.zIndex = movedEl.dataset.baseZ || '';
            }
          }
        }, 185);
      }
    }
  }

  function updateSeedAndMenuUI() {
    const m = store.mode;
    const d = store.difficulty;
    const diffLabel = DIFF_LABELS[d] || d;
    const modeMeta = MODE_META[m] || MODE_META.klondike;
    const stateModeLabel = state.mode === 'spider' ? 'Pavúk' : 'Klasický';

    if (state.isDaily && state.dateStr) {
      el.seedBadge.textContent = 'Denná výzva · ' + stateModeLabel + ' · ' + state.dateStr + ' · ' + DIFF_LABELS[state.difficulty];
    } else {
      el.seedBadge.textContent = stateModeLabel + ' · #' + state.seedId + ' · ' + DIFF_LABELS[state.difficulty];
    }

    el.modeHintLabel.textContent = modeMeta.hint;
    el.diffHintLabel.textContent = modeMeta.diffHint;
    el.modeButtons.forEach(function (btn) {
      const active = btn.dataset.mode === m;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    el.diffButtons.forEach(function (btn) {
      const active = btn.dataset.diff === d;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    el.recordsDiffLabel.textContent = modeMeta.label + ' · ' + diffLabel;
    const rec = activeRecords(m)[d];
    el.recScore.textContent = rec.bestScore !== null ? String(rec.bestScore) : '—';
    el.recTime.textContent = rec.bestTime !== null ? formatTime(rec.bestTime) : '—';
    el.recMoves.textContent = rec.fewestMoves !== null ? String(rec.fewestMoves) : '—';
    el.recWins.textContent = String(rec.wins || 0);

    const todayKey = dailyRecordKey(DE.getLocalDateStr(), m, d);
    el.dailyDoneBadge.hidden = !store.dailyDone[todayKey];
    el.btnResumeGame.hidden = !(state && state.moves > 0 && !state.won);
  }

  // -------------------------------------------------------------------------
  // Timer (starts on first move; pauses on Menu, Win, or hidden tab)
  // -------------------------------------------------------------------------
  function isModalOpen() {
    return !el.menuModal.hidden || !el.winModal.hidden;
  }

  function startTimerIfNeeded() {
    if (timerHandle) return;
    timerHandle = setInterval(function () {
      if (!state || !state.started || state.won || isModalOpen() || document.hidden) return;
      state.elapsedSec++;
      el.time.textContent = formatTime(state.elapsedSec);
    }, 1000);
  }

  function ensureGameStarted() {
    if (!state.started) {
      state.started = true;
      startTimerIfNeeded();
    }
  }

  // -------------------------------------------------------------------------
  // Klondike Rules & Scoring
  // -------------------------------------------------------------------------
  function pushUndoSnapshot() {
    undoStack.push(cloneState(state));
    if (undoStack.length > MAX_UNDO_STEPS) {
      undoStack.shift();
    }
  }

  function adjustScore(delta) {
    const next = state.score + delta;
    const clamped = Math.max(0, next);
    const actualDelta = clamped - state.score;
    state.score = clamped;
    return actualDelta;
  }

  function canPlaceOnFoundation(card, foundIdx) {
    const pile = state.foundations[foundIdx];
    if (pile.length === 0) return card.rank === 1;
    const top = pile[pile.length - 1];
    return top.suit === card.suit && card.rank === top.rank + 1;
  }

  function findLegalFoundation(card) {
    // Prefer matching pile first, otherwise first empty pile for Ace
    if (card.rank === 1) {
      for (let f = 0; f < 4; f++) {
        if (state.foundations[f].length === 0) return f;
      }
      return -1;
    }
    for (let f = 0; f < 4; f++) {
      if (canPlaceOnFoundation(card, f)) return f;
    }
    return -1;
  }

  function canPlaceOnTableau(card, colIdx) {
    const col = state.tableau[colIdx];
    if (state.mode === 'spider') {
      if (col.length === 0) return true; // Any card or run allowed on empty Spider column
      const top = col[col.length - 1];
      return top.faceUp && top.rank === card.rank + 1;
    }
    if (col.length === 0) return card.rank === 13;
    const top = col[col.length - 1];
    return top.faceUp && top.color !== card.color && top.rank === card.rank + 1;
  }

  function isMovableTableauRun(colIdx, startIdx) {
    const col = state.tableau[colIdx];
    if (startIdx < 0 || startIdx >= col.length || !col[startIdx].faceUp) return false;
    if (state.mode === 'spider') {
      const movableStart = getSpiderMovableStart(col);
      return movableStart !== -1 && startIdx >= movableStart;
    }
    for (let i = startIdx; i < col.length - 1; i++) {
      const a = col[i];
      const b = col[i + 1];
      if (!b.faceUp || a.color === b.color || a.rank !== b.rank + 1) return false;
    }
    return true;
  }

  function revealTopIfNeeded(colIdx) {
    const col = state.tableau[colIdx];
    if (col.length > 0 && !col[col.length - 1].faceUp) {
      col[col.length - 1].faceUp = true;
      if (state.mode !== 'spider') adjustScore(5);
      return true;
    }
    return false;
  }

  function sweepSpiderCompletedRuns() {
    let sweptAny = false;
    let found = true;
    while (found) {
      found = false;
      for (let c = 0; c < 10; c++) {
        const col = state.tableau[c];
        if (col.length < 13) continue;
        let ok = true;
        const base = col.length - 13;
        for (let k = 0; k < 13; k++) {
          const card = col[base + k];
          if (!card.faceUp || card.rank !== 13 - k) {
            ok = false;
            break;
          }
        }
        if (ok) {
          col.splice(base);
          state.completedRuns = (state.completedRuns || 0) + 1;
          adjustScore(100);
          revealTopIfNeeded(c);
          sweptAny = true;
          found = true;
        }
      }
    }
    return sweptAny;
  }

  function scoreFoundationPromotion(cardId) {
    const debt = state.foundationDebt[cardId] || 0;
    if (debt > 0) {
      const paid = Math.min(10, debt);
      state.foundationDebt[cardId] = debt - paid;
      const leftover = 10 - paid;
      if (leftover > 0) adjustScore(leftover);
    } else {
      adjustScore(10);
    }
  }

  function scoreFoundationDemotion(cardId) {
    const actual = adjustScore(-15); // negative or 0
    const unpaid = 15 + actual;
    if (unpaid > 0) {
      state.foundationDebt[cardId] = (state.foundationDebt[cardId] || 0) + unpaid;
    }
  }

  function executeSpiderStockDeal() {
    if (state.mode !== 'spider' || state.won || autoFinishing || isModalOpen()) return;
    if (state.stock.length < 10) return;

    // Classic Spider rule: fill empty columns first when enough cards exist
    if (totalSpiderTableauCards() >= 10) {
      const empties = [];
      for (let c = 0; c < 10; c++) {
        if (state.tableau[c].length === 0) empties.push(c);
      }
      if (empties.length > 0) {
        clearHint(false);
        for (let i = 0; i < empties.length; i++) {
          const emptyEl = el.tableaus[empties[i]].querySelector('.tableau-empty-base') || el.tableaus[empties[i]];
          emptyEl.classList.add('hint-target');
        }
        showHintToast('Najprv zaplň prázdny stĺpec pred rozdaním');
        hintTimer = setTimeout(function () { clearHint(false); }, 2500);
        return;
      }
    }

    clearHint(true);
    ensureGameStarted();
    pushUndoSnapshot();

    const stockRect = el.spiderStock.getBoundingClientRect();
    const animateItems = [];
    for (let c = 0; c < 10; c++) {
      const card = state.stock.pop();
      card.faceUp = true;
      state.tableau[c].push(card);
      animateItems.push({ id: card.id, rect: stockRect });
    }

    adjustScore(-1);
    state.moves++;
    sweepSpiderCompletedRuns();
    renderBoard(animateItems);

    if ((state.completedRuns || 0) >= 8) {
      handleWin();
    } else {
      saveStore();
    }
  }

  function executeStockClick() {
    if (state.mode === 'spider') {
      executeSpiderStockDeal();
      return;
    }
    if (state.won || autoFinishing || isModalOpen()) return;
    if (state.stock.length === 0 && state.waste.length === 0) return;

    clearHint(true);
    ensureGameStarted();
    pushUndoSnapshot();

    if (state.stock.length > 0) {
      const card = state.stock.pop();
      card.faceUp = true;
      state.waste.push(card);
    } else {
      // Exact waste reversal so earliest-drawn card comes out first again
      state.stock = state.waste.slice().reverse().map(function (c) {
        c.faceUp = false;
        return c;
      });
      state.waste = [];
    }

    state.moves++;
    renderBoard();
    saveStore();
  }

  function executeMove(source, target, animateItems) {
    if (state.won || isModalOpen()) return false;
    const isSpider = state.mode === 'spider';

    let movingCards;
    let leadCard;
    if (source.type === 'waste' && !isSpider) {
      if (state.waste.length === 0) return false;
      leadCard = state.waste[state.waste.length - 1];
      movingCards = [leadCard];
    } else if (source.type === 'foundation' && !isSpider) {
      const pile = state.foundations[source.foundation];
      if (!pile || pile.length === 0) return false;
      leadCard = pile[pile.length - 1];
      movingCards = [leadCard];
    } else if (source.type === 'tableau') {
      if (!isMovableTableauRun(source.col, source.idx)) return false;
      movingCards = state.tableau[source.col].slice(source.idx);
      leadCard = movingCards[0];
    } else {
      return false;
    }

    // Validate destination
    if (target.type === 'foundation' && !isSpider) {
      if (movingCards.length !== 1) return false;
      if (!canPlaceOnFoundation(leadCard, target.foundation)) return false;
      if (source.type === 'foundation' && source.foundation === target.foundation) return false;
    } else if (target.type === 'tableau') {
      if (source.type === 'tableau' && source.col === target.col) return false;
      if (!canPlaceOnTableau(leadCard, target.col)) return false;
    } else {
      return false;
    }

    clearHint(true);
    ensureGameStarted();
    pushUndoSnapshot();

    // Remove from source
    if (source.type === 'waste') {
      state.waste.pop();
    } else if (source.type === 'foundation') {
      state.foundations[source.foundation].pop();
    } else if (source.type === 'tableau') {
      state.tableau[source.col].splice(source.idx);
    }

    // Place on target & score
    if (isSpider) {
      for (let i = 0; i < movingCards.length; i++) {
        movingCards[i].faceUp = true;
        state.tableau[target.col].push(movingCards[i]);
      }
      revealTopIfNeeded(source.col);
      adjustScore(-1);
      state.moves++;
      sweepSpiderCompletedRuns();
      renderBoard(animateItems);
      if ((state.completedRuns || 0) >= 8) {
        handleWin();
      } else {
        saveStore();
      }
      return true;
    }

    if (target.type === 'foundation') {
      leadCard.faceUp = true;
      state.foundations[target.foundation].push(leadCard);
      if (source.type !== 'foundation') {
        scoreFoundationPromotion(leadCard.id);
      }
      if (source.type === 'tableau') {
        revealTopIfNeeded(source.col);
      }
    } else if (target.type === 'tableau') {
      for (let i = 0; i < movingCards.length; i++) {
        movingCards[i].faceUp = true;
        state.tableau[target.col].push(movingCards[i]);
      }
      if (source.type === 'waste') {
        adjustScore(5);
      } else if (source.type === 'foundation') {
        scoreFoundationDemotion(leadCard.id);
      } else if (source.type === 'tableau') {
        revealTopIfNeeded(source.col);
      }
    }

    state.moves++;
    renderBoard(animateItems);

    if (totalFoundationCount() === 52) {
      handleWin();
    } else {
      saveStore();
    }
    return true;
  }

  function findBestTapTarget(source) {
    if (state.mode === 'spider') {
      if (source.type !== 'tableau') return null;
      const col = state.tableau[source.col];
      if (!isMovableTableauRun(source.col, source.idx)) return null;
      const leadCard = col[source.idx];

      // Pick rank+1 column with the longest existing descending run
      let bestCol = -1;
      let bestRunLen = -1;
      let emptyCol = -1;
      for (let c = 0; c < 10; c++) {
        if (c === source.col) continue;
        const dst = state.tableau[c];
        if (dst.length === 0) {
          if (emptyCol === -1) emptyCol = c;
          continue;
        }
        if (canPlaceOnTableau(leadCard, c)) {
          const runLen = dst.length - getSpiderMovableStart(dst);
          if (runLen > bestRunLen) {
            bestRunLen = runLen;
            bestCol = c;
          }
        }
      }
      if (bestCol !== -1) return { type: 'tableau', col: bestCol };
      if (emptyCol !== -1 && source.idx > 0) return { type: 'tableau', col: emptyCol };
      return null;
    }

    let leadCard;
    let isSingle = false;
    if (source.type === 'waste') {
      if (!state.waste.length) return null;
      leadCard = state.waste[state.waste.length - 1];
      isSingle = true;
    } else if (source.type === 'foundation') {
      const pile = state.foundations[source.foundation];
      if (!pile.length) return null;
      leadCard = pile[pile.length - 1];
      isSingle = true;
    } else if (source.type === 'tableau') {
      const col = state.tableau[source.col];
      if (!isMovableTableauRun(source.col, source.idx)) return null;
      leadCard = col[source.idx];
      isSingle = source.idx === col.length - 1;
    } else {
      return null;
    }

    // 1. Foundation first (for single cards not already on foundation)
    if (isSingle && source.type !== 'foundation') {
      const fIdx = findLegalFoundation(leadCard);
      if (fIdx !== -1) {
        return { type: 'foundation', foundation: fIdx };
      }
    }

    // 2. Non-empty legal tableau columns
    let emptyCol = -1;
    for (let c = 0; c < 7; c++) {
      if (source.type === 'tableau' && c === source.col) continue;
      if (state.tableau[c].length === 0) {
        if (emptyCol === -1) emptyCol = c;
        continue;
      }
      if (canPlaceOnTableau(leadCard, c)) {
        return { type: 'tableau', col: c };
      }
    }

    // 3. Empty tableau column for Kings (skip moving a base King from one empty column to another)
    if (leadCard.rank === 13 && emptyCol !== -1) {
      if (source.type === 'tableau' && source.idx === 0) return null;
      return { type: 'tableau', col: emptyCol };
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // Smart Hint Engine (ranked, non-oscillating, cycles on repeat taps)
  // -------------------------------------------------------------------------
  function clearHint(resetCycle) {
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    const prevSources = el.app.querySelectorAll('.hint-source');
    for (let i = 0; i < prevSources.length; i++) prevSources[i].classList.remove('hint-source');
    const prevTargets = el.app.querySelectorAll('.hint-target');
    for (let i = 0; i < prevTargets.length; i++) prevTargets[i].classList.remove('hint-target');
    el.hintToast.hidden = true;
    if (resetCycle) hintCycleIdx = 0;
  }

  function cardLabel(card) {
    return RANK_LABELS[card.rank] + ' ' + SUIT_SYMBOLS[card.suit];
  }

  function isSafeFoundationMove(card) {
    if (card.rank <= 2) return true;
    const oppColor = card.color ^ 1;
    let minOpp = 13;
    let foundOppCount = 0;
    for (let f = 0; f < 4; f++) {
      const pile = state.foundations[f];
      if (!pile.length) continue;
      if (pile[0].color === oppColor) {
        foundOppCount++;
        const topRank = pile[pile.length - 1].rank;
        if (topRank < minOpp) minOpp = topRank;
      }
    }
    // Both opposite-color suits must be started on foundations before safe rank > 2
    if (foundOppCount < 2) minOpp = 0;
    return card.rank <= minOpp + 1;
  }

  function showHintToast(text) {
    el.hintToast.textContent = text;
    el.hintToast.classList.toggle('above-autofinish', !el.btnAutofinish.hidden);
    el.hintToast.hidden = false;
  }

  function findSpiderHints() {
    const hints = [];

    function tableauTargetEl(colIdx) {
      const col = state.tableau[colIdx];
      if (col.length === 0) {
        return el.tableaus[colIdx].querySelector('.tableau-empty-base') || el.tableaus[colIdx];
      }
      const lastCard = col[col.length - 1];
      return el.tableaus[colIdx].querySelector('[data-card-id="' + lastCard.id + '"]') || el.tableaus[colIdx];
    }

    for (let c = 0; c < 10; c++) {
      const col = state.tableau[c];
      if (!col.length) continue;
      const movableStart = getSpiderMovableStart(col);
      if (movableStart === -1) continue;
      const colNodes = el.tableaus[c].querySelectorAll('.card');
      const lead = col[movableStart];
      const srcRunLen = col.length - movableStart;
      const uncoversDown = movableStart > 0 && !col[movableStart - 1].faceUp;
      const unblocksFaceUp = movableStart > 0 && col[movableStart - 1].faceUp && col[movableStart - 1].rank !== lead.rank + 1;
      const freesCol = movableStart === 0;

      let usedEmpty = false;
      for (let dst = 0; dst < 10; dst++) {
        if (dst === c) continue;
        const dstCol = state.tableau[dst];
        if (dstCol.length === 0) {
          if (freesCol || usedEmpty) continue;
          if (!uncoversDown && !unblocksFaceUp) continue;
          usedEmpty = true;
          const srcEls = [];
          for (let k = movableStart; k < colNodes.length; k++) srcEls.push(colNodes[k]);
          hints.push({
            prio: uncoversDown ? 68 : 65,
            sourceEls: srcEls,
            targetEl: tableauTargetEl(dst),
            text: cardLabel(lead) + ' → Prázdny stĺpec'
          });
          continue;
        }

        const dstTop = dstCol[dstCol.length - 1];
        if (!dstTop.faceUp || dstTop.rank !== lead.rank + 1) continue;
        const dstStart = getSpiderMovableStart(dstCol);
        const dstRunLen = dstCol.length - dstStart;
        const completesRun = dstRunLen + srcRunLen >= 13;

        let prio = -1;
        if (completesRun) prio = 130;
        else if (uncoversDown) prio = 100 + movableStart;
        else if (unblocksFaceUp) prio = 92 + dstRunLen;
        else if (freesCol) prio = 84 + dstRunLen;
        else if (dstRunLen > srcRunLen) prio = 72;

        if (prio === -1) continue;
        const srcEls = [];
        for (let k = movableStart; k < colNodes.length; k++) srcEls.push(colNodes[k]);
        hints.push({
          prio,
          sourceEls: srcEls,
          targetEl: tableauTargetEl(dst),
          text: cardLabel(lead) + ' → ' + cardLabel(dstTop)
        });
      }

      // Also catch partial sequence splits ONLY if it directly completes a 13-card K->A run
      for (let sIdx = movableStart + 1; sIdx < col.length; sIdx++) {
        const subLead = col[sIdx];
        const subLen = col.length - sIdx;
        for (let dst = 0; dst < 10; dst++) {
          if (dst === c) continue;
          const dstCol = state.tableau[dst];
          if (!dstCol.length) continue;
          const dstTop = dstCol[dstCol.length - 1];
          if (!dstTop.faceUp || dstTop.rank !== subLead.rank + 1) continue;
          const dstStart = getSpiderMovableStart(dstCol);
          const dstRunLen = dstCol.length - dstStart;
          if (dstRunLen + subLen >= 13) {
            const srcEls = [];
            for (let k = sIdx; k < colNodes.length; k++) srcEls.push(colNodes[k]);
            hints.push({
              prio: 128,
              sourceEls: srcEls,
              targetEl: tableauTargetEl(dst),
              text: cardLabel(subLead) + ' → ' + cardLabel(dstTop)
            });
          }
        }
      }
    }

    hints.sort(function (a, b) { return b.prio - a.prio; });
    return hints;
  }

  function findSmartHints() {
    if (state.mode === 'spider') return findSpiderHints();
    const hints = [];

    // Helper: check if any King sits above face-down cards or is on waste top
    let hasKingWaiting = state.waste.length > 0 && state.waste[state.waste.length - 1].rank === 13;
    if (!hasKingWaiting) {
      for (let c = 0; c < 7; c++) {
        const col = state.tableau[c];
        for (let i = 1; i < col.length; i++) {
          if (col[i].faceUp && col[i].rank === 13 && !col[i - 1].faceUp) {
            hasKingWaiting = true;
            break;
          }
        }
        if (hasKingWaiting) break;
      }
    }

    // Helper: get DOM target element for a tableau column
    function tableauTargetEl(colIdx) {
      const col = state.tableau[colIdx];
      if (col.length === 0) {
        return el.tableaus[colIdx].querySelector('.tableau-empty-base') || el.tableaus[colIdx];
      }
      const lastCard = col[col.length - 1];
      return el.tableaus[colIdx].querySelector('[data-card-id="' + lastCard.id + '"]') || el.tableaus[colIdx];
    }

    // 1. Safe & non-safe Foundation moves from Tableau
    for (let c = 0; c < 7; c++) {
      const col = state.tableau[c];
      if (!col.length) continue;
      const top = col[col.length - 1];
      const fIdx = findLegalFoundation(top);
      if (fIdx === -1) continue;
      const srcEl = el.tableaus[c].querySelector('[data-card-id="' + top.id + '"]');
      if (!srcEl) continue;
      const uncoversDown = col.length >= 2 && !col[col.length - 2].faceUp;
      const prio = isSafeFoundationMove(top)
        ? (100 + (uncoversDown ? 15 : 0))
        : 52;
      hints.push({
        prio,
        sourceEls: [srcEl],
        targetEl: el.foundations[fIdx],
        text: cardLabel(top) + ' → Domáca kôpka'
      });
    }

    // Foundation moves from Waste
    if (state.waste.length) {
      const wTop = state.waste[state.waste.length - 1];
      const fIdx = findLegalFoundation(wTop);
      if (fIdx !== -1) {
        const srcEl = el.waste.querySelector('[data-card-id="' + wTop.id + '"]');
        if (srcEl) {
          hints.push({
            prio: isSafeFoundationMove(wTop) ? 96 : 50,
            sourceEls: [srcEl],
            targetEl: el.foundations[fIdx],
            text: cardLabel(wTop) + ' → Domáca kôpka'
          });
        }
      }
    }

    // 2, 3, 4. Tableau -> Tableau moves
    for (let c = 0; c < 7; c++) {
      const col = state.tableau[c];
      if (!col.length) continue;
      let firstFaceUpIdx = -1;
      for (let i = 0; i < col.length; i++) {
        if (col[i].faceUp) { firstFaceUpIdx = i; break; }
      }
      if (firstFaceUpIdx === -1) continue;

      const colCardNodes = el.tableaus[c].querySelectorAll('.card');

      for (let startIdx = firstFaceUpIdx; startIdx < col.length; startIdx++) {
        const lead = col[startIdx];
        const isFirstUp = startIdx === firstFaceUpIdx;
        const uncoversDown = isFirstUp && firstFaceUpIdx > 0;
        const freesCol = isFirstUp && firstFaceUpIdx === 0;
        const unlocksFoundation = !isFirstUp && findLegalFoundation(col[startIdx - 1]) !== -1;

        if (!uncoversDown && !freesCol && !unlocksFoundation) continue;

        let usedEmpty = false;
        for (let dst = 0; dst < 7; dst++) {
          if (dst === c) continue;
          if (!canPlaceOnTableau(lead, dst)) continue;
          const dstEmpty = state.tableau[dst].length === 0;
          if (dstEmpty) {
            if (freesCol && lead.rank === 13) continue; // anti-useless King bounce
            if (usedEmpty) continue;
            usedEmpty = true;
          }

          const srcEls = [];
          for (let k = startIdx; k < colCardNodes.length; k++) srcEls.push(colCardNodes[k]);
          if (!srcEls.length) continue;

          let prio;
          if (uncoversDown) prio = 88 + firstFaceUpIdx;
          else if (unlocksFoundation) prio = 74;
          else prio = hasKingWaiting ? 78 : 56;

          const dstText = dstEmpty
            ? 'Prázdny stĺpec'
            : cardLabel(state.tableau[dst][state.tableau[dst].length - 1]);

          hints.push({
            prio,
            sourceEls: srcEls,
            targetEl: tableauTargetEl(dst),
            text: cardLabel(lead) + ' → ' + dstText
          });
        }
      }
    }

    // 5. Waste -> Tableau
    if (state.waste.length) {
      const wTop = state.waste[state.waste.length - 1];
      const srcEl = el.waste.querySelector('[data-card-id="' + wTop.id + '"]');
      if (srcEl) {
        let usedEmpty = false;
        for (let dst = 0; dst < 7; dst++) {
          if (!canPlaceOnTableau(wTop, dst)) continue;
          const dstEmpty = state.tableau[dst].length === 0;
          if (dstEmpty) {
            if (usedEmpty) continue;
            usedEmpty = true;
          }
          const dstText = dstEmpty
            ? 'Prázdny stĺpec'
            : cardLabel(state.tableau[dst][state.tableau[dst].length - 1]);
          hints.push({
            prio: dstEmpty ? 62 : 66,
            sourceEls: [srcEl],
            targetEl: tableauTargetEl(dst),
            text: cardLabel(wTop) + ' → ' + dstText
          });
        }
      }
    }

    hints.sort(function (a, b) { return b.prio - a.prio; });
    return hints;
  }

  function hasPlayableCycleCard() {
    const pool = state.stock.concat(state.waste);
    for (let i = 0; i < pool.length; i++) {
      const card = pool[i];
      if (findLegalFoundation(card) !== -1) return true;
      for (let c = 0; c < 7; c++) {
        if (canPlaceOnTableau(card, c)) return true;
      }
    }
    return false;
  }

  function handleHint() {
    if (!state || state.won || autoFinishing || isModalOpen()) return;
    clearHint(false);

    const hints = findSmartHints();
    if (hints.length > 0) {
      const h = hints[hintCycleIdx % hints.length];
      hintCycleIdx++;
      for (let i = 0; i < h.sourceEls.length; i++) {
        h.sourceEls[i].classList.add('hint-source');
      }
      if (h.targetEl) h.targetEl.classList.add('hint-target');
      showHintToast(h.text);
    } else if (state.mode === 'spider') {
      if (state.stock.length >= 10) {
        let emptyIdx = -1;
        for (let c = 0; c < 10; c++) {
          if (state.tableau[c].length === 0) { emptyIdx = c; break; }
        }
        if (emptyIdx !== -1 && totalSpiderTableauCards() >= 10) {
          let srcEl = null;
          let srcCard = null;
          for (let c = 0; c < 10; c++) {
            const col = state.tableau[c];
            if (col.length >= 2) {
              const start = getSpiderMovableStart(col);
              srcCard = col[start];
              srcEl = el.tableaus[c].querySelector('[data-card-id="' + srcCard.id + '"]');
              break;
            }
          }
          const emptyEl = el.tableaus[emptyIdx].querySelector('.tableau-empty-base') || el.tableaus[emptyIdx];
          if (srcEl) srcEl.classList.add('hint-source');
          emptyEl.classList.add('hint-target');
          showHintToast(srcCard ? (cardLabel(srcCard) + ' → Prázdny stĺpec') : 'Najprv zaplň prázdny stĺpec pred rozdaním');
        } else {
          el.spiderStock.classList.add('hint-source');
          showHintToast('Rozdaj nové karty na všetkých 10 stĺpcov');
        }
      } else {
        if (!el.btnUndo.disabled) el.btnUndo.classList.add('hint-source');
        showHintToast('Žiadny ďalší ťah — skús Späť alebo Novú hru');
      }
    } else if (state.stock.length + state.waste.length > 0 && hasPlayableCycleCard()) {
      el.stock.classList.add('hint-source');
      showHintToast(state.stock.length > 0 ? 'Ťahaj kartu z balíčka' : 'Otoč odkladací balíček');
    } else {
      if (!el.btnUndo.disabled) el.btnUndo.classList.add('hint-source');
      showHintToast('Žiadny ďalší ťah — skús Späť alebo Novú hru');
    }

    hintTimer = setTimeout(function () {
      clearHint(false);
    }, 2500);
  }

  function handleUndo() {
    if (undoStack.length === 0 || autoFinishing || state.won) return;
    clearHint(true);
    const prev = undoStack.pop();
    // Preserve active elapsed timer so undo never rewinds the clock backward unfairly
    const curElapsed = state.elapsedSec;
    const curStarted = state.started;
    state = prev;
    state.elapsedSec = curElapsed;
    state.started = curStarted;
    renderBoard();
    saveStore();
  }

  // -------------------------------------------------------------------------
  // Auto-finish
  // -------------------------------------------------------------------------
  function stepAutoFinish() {
    if (!state || state.won) {
      stopAutoFinish();
      return;
    }

    // Find lowest playable card across tableau tops first, then waste/stock
    for (let c = 0; c < 7; c++) {
      const col = state.tableau[c];
      if (!col.length) continue;
      const top = col[col.length - 1];
      const fIdx = findLegalFoundation(top);
      if (fIdx !== -1) {
        col.pop();
        state.foundations[fIdx].push(top);
        scoreFoundationPromotion(top.id);
        state.moves++;
        renderBoard();
        if (totalFoundationCount() === 52) {
          stopAutoFinish();
          handleWin();
          return;
        }
        autoFinishHandle = setTimeout(stepAutoFinish, reducedMotion ? 10 : 42);
        return;
      }
    }

    if (state.waste.length) {
      const top = state.waste[state.waste.length - 1];
      const fIdx = findLegalFoundation(top);
      if (fIdx !== -1) {
        state.waste.pop();
        state.foundations[fIdx].push(top);
        scoreFoundationPromotion(top.id);
        state.moves++;
        renderBoard();
        if (totalFoundationCount() === 52) {
          stopAutoFinish();
          handleWin();
          return;
        }
        autoFinishHandle = setTimeout(stepAutoFinish, reducedMotion ? 10 : 42);
        return;
      }
    }

    // Cycle stock/waste one step until next foundation card surfaces
    if (state.stock.length > 0) {
      const c = state.stock.pop();
      c.faceUp = true;
      state.waste.push(c);
    } else if (state.waste.length > 0) {
      state.stock = state.waste.slice().reverse().map(function (c) {
        c.faceUp = false;
        return c;
      });
      state.waste = [];
    } else {
      stopAutoFinish();
      return;
    }
    state.moves++;
    renderBoard();
    autoFinishHandle = setTimeout(stepAutoFinish, reducedMotion ? 8 : 28);
  }

  function startAutoFinish() {
    if (autoFinishing || state.won || totalFaceDownCount() > 0) return;
    clearHint(true);
    autoFinishing = true;
    ensureGameStarted();
    el.btnAutofinish.hidden = true;
    el.btnHint.disabled = true;
    el.btnUndo.disabled = true;
    stepAutoFinish();
  }

  function stopAutoFinish() {
    autoFinishing = false;
    if (autoFinishHandle) {
      clearTimeout(autoFinishHandle);
      autoFinishHandle = null;
    }
  }

  // -------------------------------------------------------------------------
  // Win Handling & Records
  // -------------------------------------------------------------------------
  function handleWin() {
    state.won = true;
    stopAutoFinish();
    el.btnAutofinish.hidden = true;
    el.btnUndo.disabled = true;

    const m = state.mode === 'spider' ? 'spider' : 'klondike';
    const mLabel = m === 'spider' ? 'Pavúk' : 'Klasický';
    const d = state.difficulty;
    const rec = activeRecords(m)[d];
    const isNewScore = rec.bestScore === null || state.score > rec.bestScore;
    const isNewTime = rec.bestTime === null || state.elapsedSec < rec.bestTime;
    const isNewMoves = rec.fewestMoves === null || state.moves < rec.fewestMoves;

    if (isNewScore) rec.bestScore = state.score;
    if (isNewTime) rec.bestTime = state.elapsedSec;
    if (isNewMoves) rec.fewestMoves = state.moves;
    rec.wins = (rec.wins || 0) + 1;

    if (state.isDaily && state.dateStr) {
      const key = dailyRecordKey(state.dateStr, m, d);
      const prev = store.dailyDone[key];
      if (!prev || state.score > prev.score) {
        store.dailyDone[key] = {
          score: state.score,
          time: state.elapsedSec,
          moves: state.moves
        };
      }
      el.winTitle.textContent = 'Denná výzva splnená!';
      el.winSubtitle.textContent = mLabel + ' · ' + state.dateStr + ' · ' + DIFF_LABELS[d];
    } else {
      el.winTitle.textContent = 'Výhra!';
      el.winSubtitle.textContent = mLabel + ' · ' + DIFF_LABELS[d] + ' · #' + state.seedId;
    }

    el.winScore.textContent = String(state.score);
    el.winTime.textContent = formatTime(state.elapsedSec);
    el.winMoves.textContent = String(state.moves);
    el.winRecScore.hidden = !isNewScore;
    el.winRecTime.hidden = !isNewTime;
    el.winRecMoves.hidden = !isNewMoves;

    store.currentGame = null;
    saveStore();
    updateSeedAndMenuUI();
    el.winModal.hidden = false;
    schedulePrefetch();
  }

  // -------------------------------------------------------------------------
  // Deal Lifecycle & Idle Prefetch Buffer
  // -------------------------------------------------------------------------
  function recordRecentSeed(seedId, mode) {
    if (!seedId) return;
    const list = activeRecentSeeds(mode);
    if (list.indexOf(seedId) === -1) {
      list.push(seedId);
      if (list.length > MAX_HISTORY_SEEDS) {
        if (mode === 'spider') store.recentSpiderSeeds = list.slice(-MAX_HISTORY_SEEDS);
        else store.recentSeeds = list.slice(-MAX_HISTORY_SEEDS);
      }
    }
  }

  function cancelPrefetch() {
    if (prefetchHandle !== null) {
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(prefetchHandle);
      } else {
        clearTimeout(prefetchHandle);
      }
      prefetchHandle = null;
    }
  }

  function schedulePrefetch() {
    const targetMode = store.mode;
    const targetDiff = store.difficulty;
    if (prefetchBuffer && prefetchBuffer.mode === targetMode && prefetchBuffer.difficulty === targetDiff) return;
    if (prefetchBusy) return;
    cancelPrefetch();

    const run = function () {
      prefetchHandle = null;
      if (prefetchBuffer && prefetchBuffer.mode === store.mode && prefetchBuffer.difficulty === store.difficulty) return;
      prefetchBusy = true;
      const mode = store.mode;
      const diff = store.difficulty;
      const deal = mode === 'spider'
        ? DE.generateRandomSpiderDeal(diff, store.recentSpiderSeeds)
        : DE.generateRandomDeal(diff, store.recentSeeds);
      prefetchBusy = false;
      // Store only if user didn't switch mode or difficulty while generating
      if (mode === store.mode && diff === store.difficulty) {
        prefetchBuffer = { mode, difficulty: diff, deal };
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      prefetchHandle = window.requestIdleCallback(run, { timeout: 600 });
    } else {
      prefetchHandle = setTimeout(run, 180);
    }
  }

  function applyDeal(deal) {
    stopAutoFinish();
    clearHint(true);
    undoStack = [];
    state = initStateFromDeal(deal);
    if (!deal.isDaily) {
      recordRecentSeed(deal.seedId, state.mode);
    }
    el.winModal.hidden = true;
    el.menuModal.hidden = true;
    hideResetConfirm();
    updateLayoutMetrics();
    renderBoard();
    updateSeedAndMenuUI();
    saveStore();
    schedulePrefetch();
  }

  function startNewRandomGame() {
    const mode = store.mode;
    const diff = store.difficulty;
    if (prefetchBuffer && prefetchBuffer.mode === mode && prefetchBuffer.difficulty === diff) {
      const deal = prefetchBuffer.deal;
      prefetchBuffer = null;
      applyDeal(deal);
      return;
    }

    // Subtle "Miešam…" state only when click catches generation unbuffered
    el.btnNewGame.textContent = 'Miešam…';
    el.btnNewGame.disabled = true;
    setTimeout(function () {
      const deal = mode === 'spider'
        ? DE.generateRandomSpiderDeal(diff, store.recentSpiderSeeds)
        : DE.generateRandomDeal(diff, store.recentSeeds);
      el.btnNewGame.textContent = 'Nová hra';
      el.btnNewGame.disabled = false;
      applyDeal(deal);
    }, 16);
  }

  function startDailyGame() {
    const mode = store.mode;
    const diff = store.difficulty;
    const today = DE.getLocalDateStr();
    // NEVER use the random prefetch buffer for Denná výzva
    el.btnDailyGame.disabled = true;
    setTimeout(function () {
      const deal = mode === 'spider'
        ? DE.generateDailySpiderDeal(today, diff)
        : DE.generateDailyDeal(today, diff);
      el.btnDailyGame.disabled = false;
      applyDeal(deal);
    }, 16);
  }

  // -------------------------------------------------------------------------
  // Pointer Events: Dual Input (Tap-to-move + Drag-and-drop)
  // -------------------------------------------------------------------------
  function clearDropHighlights() {
    const highlighted = el.board.querySelectorAll('.drop-highlight');
    for (let i = 0; i < highlighted.length; i++) {
      highlighted[i].classList.remove('drop-highlight');
    }
  }

  function shakeCardById(cardId) {
    const node = el.board.querySelector('[data-card-id="' + cardId + '"]');
    if (!node) return;
    node.classList.remove('card-shake');
    node.offsetWidth; // trigger reflow to restart short shake
    node.classList.add('card-shake');
    setTimeout(function () {
      node.classList.remove('card-shake');
    }, 170);
  }

  function rectOverlapArea(a, b) {
    const xOverlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const yOverlap = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return xOverlap * yOverlap;
  }

  function findBestDropTarget(dragRect, source, movingCards) {
    const isSpider = state.mode === 'spider';
    const colCount = isSpider ? 10 : 7;
    const leadCard = movingCards[0];
    let bestTarget = null;
    let bestArea = 0;
    const minArea = layoutMetrics.cardW * layoutMetrics.cardH * 0.14;

    // Check foundations (Klondike single cards only)
    if (!isSpider && movingCards.length === 1 && source.type !== 'foundation') {
      for (let f = 0; f < 4; f++) {
        if (!canPlaceOnFoundation(leadCard, f)) continue;
        const r = el.foundations[f].getBoundingClientRect();
        const area = rectOverlapArea(dragRect, r);
        if (area > minArea && area > bestArea) {
          bestArea = area;
          bestTarget = { type: 'foundation', foundation: f, el: el.foundations[f] };
        }
      }
    }

    // Check tableau columns (7 Klondike, 10 Spider)
    for (let c = 0; c < colCount; c++) {
      if (source.type === 'tableau' && c === source.col) continue;
      if (!canPlaceOnTableau(leadCard, c)) continue;
      const col = state.tableau[c];
      let targetRect;
      let highlightEl;
      if (col.length === 0) {
        highlightEl = el.tableaus[c].querySelector('.tableau-empty-base') || el.tableaus[c];
        targetRect = highlightEl.getBoundingClientRect();
      } else {
        const lastCard = col[col.length - 1];
        let firstFaceUpCard = lastCard;
        for (let i = 0; i < col.length; i++) {
          if (col[i].faceUp) { firstFaceUpCard = col[i]; break; }
        }
        highlightEl = el.tableaus[c].querySelector('[data-card-id="' + lastCard.id + '"]') || el.tableaus[c];
        const firstFaceUpEl = el.tableaus[c].querySelector('[data-card-id="' + firstFaceUpCard.id + '"]') || highlightEl;
        const lastRect = highlightEl.getBoundingClientRect();
        const firstFaceUpRect = firstFaceUpEl.getBoundingClientRect();
        // Expand target rect upward across the face-up cascade and slightly downward for effortless drops
        targetRect = {
          left: lastRect.left - 4,
          right: lastRect.right + 4,
          top: Math.min(firstFaceUpRect.top, lastRect.top) - 10,
          bottom: lastRect.bottom + 28
        };
      }
      const area = rectOverlapArea(dragRect, targetRect);
      if (area > minArea && area > bestArea) {
        bestArea = area;
        bestTarget = { type: 'tableau', col: c, el: highlightEl };
      }
    }

    return bestTarget;
  }

  function onCardPointerDown(ev) {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    if (state.won || autoFinishing || isModalOpen()) return;
    if (activeDrag) return;
    clearHint(true);

    const cardEl = ev.currentTarget;
    const srcType = cardEl.dataset.srcType;
    let source;
    let movingCards;
    let sourceEls = [];

    if (srcType === 'waste' && state.mode !== 'spider') {
      if (!state.waste.length) return;
      source = { type: 'waste' };
      movingCards = [state.waste[state.waste.length - 1]];
      sourceEls = [cardEl];
    } else if (srcType === 'foundation' && state.mode !== 'spider') {
      const fIdx = Number(cardEl.dataset.srcFound);
      const pile = state.foundations[fIdx];
      if (!pile || !pile.length) return;
      source = { type: 'foundation', foundation: fIdx };
      movingCards = [pile[pile.length - 1]];
      sourceEls = [cardEl];
    } else if (srcType === 'tableau') {
      const col = Number(cardEl.dataset.srcCol);
      const idx = Number(cardEl.dataset.srcIdx);
      if (!isMovableTableauRun(col, idx)) {
        if (state.mode === 'spider' && state.tableau[col] && state.tableau[col][idx] && state.tableau[col][idx].faceUp) {
          shakeCardById(state.tableau[col][idx].id);
          showHintToast('Najprv uvoľni karty navrchu postupky');
          hintTimer = setTimeout(function () { clearHint(false); }, 1900);
        }
        return;
      }
      source = { type: 'tableau', col, idx };
      movingCards = state.tableau[col].slice(idx);
      const colNodes = el.tableaus[col].querySelectorAll('.card');
      for (let i = idx; i < colNodes.length; i++) sourceEls.push(colNodes[i]);
    } else {
      return;
    }

    ev.preventDefault();
    const startRect = cardEl.getBoundingClientRect();
    activeDrag = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      startRect,
      offsetX: ev.clientX - startRect.left,
      offsetY: ev.clientY - startRect.top,
      source,
      movingCards,
      sourceEls,
      dragging: false,
      stackEl: null
    };

    try { cardEl.setPointerCapture(ev.pointerId); } catch (_) {}
    window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
  }

  function startDragVisual(drag) {
    drag.dragging = true;
    const stack = document.createElement('div');
    stack.className = 'drag-stack';
    const step = layoutMetrics.stepUp;
    for (let i = 0; i < drag.movingCards.length; i++) {
      const node = createCardElement(drag.movingCards[i], null);
      node.style.transform = 'translate3d(0, ' + (i * step) + 'px, 0)';
      node.style.zIndex = String(i + 1);
      stack.appendChild(node);
    }
    stack.style.height = (layoutMetrics.cardH + (drag.movingCards.length - 1) * step) + 'px';
    el.dragLayer.appendChild(stack);
    drag.stackEl = stack;

    drag.sourceEls.forEach(function (n) {
      n.classList.add('card-hidden-during-drag');
    });
  }

  function onWindowPointerMove(ev) {
    if (!activeDrag || ev.pointerId !== activeDrag.pointerId) return;
    const dx = ev.clientX - activeDrag.startX;
    const dy = ev.clientY - activeDrag.startY;

    if (!activeDrag.dragging && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      startDragVisual(activeDrag);
    }

    if (activeDrag.dragging) {
      ev.preventDefault();
      const x = ev.clientX - activeDrag.offsetX;
      const y = ev.clientY - activeDrag.offsetY;
      activeDrag.stackEl.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';

      clearDropHighlights();
      const dragRect = {
        left: x,
        top: y,
        right: x + layoutMetrics.cardW,
        bottom: y + layoutMetrics.cardH
      };
      const best = findBestDropTarget(dragRect, activeDrag.source, activeDrag.movingCards);
      if (best && best.el) {
        best.el.classList.add('drop-highlight');
      }
    }
  }

  function cleanupDragListeners() {
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerUp);
  }

  function finishSnapBack(drag) {
    if (!drag.stackEl) return;
    if (reducedMotion) {
      el.dragLayer.innerHTML = '';
      drag.sourceEls.forEach(function (n) { n.classList.remove('card-hidden-during-drag'); });
      return;
    }
    const stack = drag.stackEl;
    stack.style.transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
    stack.style.transform = 'translate3d(' + drag.startRect.left + 'px, ' + drag.startRect.top + 'px, 0)';
    setTimeout(function () {
      if (stack.parentNode) stack.parentNode.removeChild(stack);
      drag.sourceEls.forEach(function (n) { n.classList.remove('card-hidden-during-drag'); });
    }, 170);
  }

  function onWindowPointerUp(ev) {
    if (!activeDrag || ev.pointerId !== activeDrag.pointerId) return;
    const drag = activeDrag;
    activeDrag = null;
    cleanupDragListeners();
    clearDropHighlights();

    if (!drag.dragging) {
      // Tap-to-move
      const target = findBestTapTarget(drag.source);
      if (target) {
        const animateItems = drag.movingCards.map(function (c, k) {
          const elNode = drag.sourceEls[k] || drag.sourceEls[0];
          return { id: c.id, rect: elNode ? elNode.getBoundingClientRect() : drag.startRect };
        });
        executeMove(drag.source, target, animateItems);
      } else {
        shakeCardById(drag.movingCards[0].id);
      }
      return;
    }

    const x = ev.clientX - drag.offsetX;
    const y = ev.clientY - drag.offsetY;
    const dragRect = {
      left: x,
      top: y,
      right: x + layoutMetrics.cardW,
      bottom: y + layoutMetrics.cardH
    };
    const best = findBestDropTarget(dragRect, drag.source, drag.movingCards);

    if (best) {
      el.dragLayer.innerHTML = '';
      executeMove(drag.source, best, null);
    } else {
      finishSnapBack(drag);
    }
  }

  // -------------------------------------------------------------------------
  // Menu Modal & Inline Reset Confirmation
  // -------------------------------------------------------------------------
  function openMenu() {
    clearHint(true);
    hideResetConfirm();
    updateSeedAndMenuUI();
    el.menuModal.hidden = false;
  }

  function closeMenu() {
    hideResetConfirm();
    if (state && !state.started && state.moves === 0 && !state.isDaily &&
        (state.mode !== store.mode || state.difficulty !== store.difficulty)) {
      startNewRandomGame();
      return;
    }
    el.menuModal.hidden = true;
  }

  function hideResetConfirm() {
    el.resetConfirm.hidden = true;
    el.btnResetStats.hidden = false;
  }

  function bindEvents() {
    el.stock.addEventListener('click', executeStockClick);
    el.stock.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        executeStockClick();
      }
    });

    el.spiderStock.addEventListener('click', executeSpiderStockDeal);
    el.spiderStock.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        executeSpiderStockDeal();
      }
    });

    el.btnHint.addEventListener('click', handleHint);
    el.btnUndo.addEventListener('click', handleUndo);
    el.btnMenu.addEventListener('click', openMenu);
    el.btnMenuClose.addEventListener('click', closeMenu);
    el.btnResumeGame.addEventListener('click', closeMenu);
    el.btnAutofinish.addEventListener('click', startAutoFinish);

    el.menuModal.addEventListener('click', function (ev) {
      if (ev.target === el.menuModal) closeMenu();
    });

    el.btnNewGame.addEventListener('click', startNewRandomGame);
    el.btnDailyGame.addEventListener('click', startDailyGame);
    el.btnWinNew.addEventListener('click', startNewRandomGame);
    el.btnWinMenu.addEventListener('click', function () {
      el.winModal.hidden = true;
      openMenu();
    });

    el.modeButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextMode = btn.dataset.mode;
        if (nextMode !== 'klondike' && nextMode !== 'spider') return;
        if (store.mode === nextMode) return;
        store.mode = nextMode;
        prefetchBuffer = null;
        saveStore();
        updateSeedAndMenuUI();
        schedulePrefetch();
      });
    });

    el.diffButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nextDiff = btn.dataset.diff;
        if (DE.DIFFICULTIES.indexOf(nextDiff) === -1) return;
        if (store.difficulty === nextDiff) return;
        store.difficulty = nextDiff;
        prefetchBuffer = null;
        saveStore();
        updateSeedAndMenuUI();
        schedulePrefetch();
      });
    });

    el.btnResetStats.addEventListener('click', function () {
      el.btnResetStats.hidden = true;
      el.resetConfirm.hidden = false;
    });
    el.btnResetNo.addEventListener('click', hideResetConfirm);
    el.btnResetYes.addEventListener('click', function () {
      store.records = defaultRecords();
      store.spiderRecords = defaultRecords();
      store.dailyDone = {};
      hideResetConfirm();
      saveStore();
      updateSeedAndMenuUI();
    });

    window.addEventListener('resize', function () {
      updateLayoutMetrics();
      if (state) renderBoard();
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveStore();
    });

    window.addEventListener('pagehide', function () {
      saveStore();
    });

    window.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (!el.menuModal.hidden) closeMenu();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        if (!isModalOpen()) {
          ev.preventDefault();
          handleUndo();
        }
      } else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.toLowerCase() === 'h') {
        if (!isModalOpen()) {
          ev.preventDefault();
          handleHint();
        }
      }
    });
  }

  // -------------------------------------------------------------------------
  // Service Worker Registration (strictly relative ./ path)
  // -------------------------------------------------------------------------
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const proto = window.location.protocol;
    if (proto !== 'https:' && proto !== 'http:') return;

    const hadController = !!navigator.serviceWorker.controller;
    let swReloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || swReloaded) return;
      if (!state || (!state.started && state.moves === 0)) {
        swReloaded = true;
        window.location.reload();
      }
    });

    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then(function (reg) {
        if (reg && typeof reg.update === 'function') {
          reg.update().catch(function () {});
        }
        return navigator.serviceWorker.ready;
      })
      .then(function (reg) {
        if (reg && reg.active) {
          el.offlineStatus.hidden = false;
        }
      })
      .catch(function () {
        // Offline registration optional if blocked by browser context
      });
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  function init() {
    injectSvgDefs();
    bindEvents();

    if (isValidGameSnapshot(store.currentGame)) {
      state = store.currentGame;
      if (!state.mode) state.mode = 'klondike';
      if (state.started && !state.won) startTimerIfNeeded();
      updateLayoutMetrics();
      renderBoard();
      updateSeedAndMenuUI();
      schedulePrefetch();
    } else {
      updateLayoutMetrics();
      const initialDeal = store.mode === 'spider'
        ? DE.generateRandomSpiderDeal(store.difficulty, store.recentSpiderSeeds)
        : DE.generateRandomDeal(store.difficulty, store.recentSeeds);
      applyDeal(initialDeal);
    }

    // Always pop up Menu first on launch
    openMenu();
    registerServiceWorker();
  }

  init();
})();
