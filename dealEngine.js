/*
 * Deterministic Klondike Solitaire deal engine (Draw 1, unlimited redeals).
 * Uses Mulberry32 PRNG, 5 structural layout metrics, a fast greedy bot,
 * and a bounded DFS/best-first solver to separate 4 difficulties by layout ONLY.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DealEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'];

  // Compact integer encoding for ultra-fast solver simulation:
  // id = suit * 13 + (rank - 1)   where suit: 0=♠, 1=♥, 2=♣, 3=♦, rank: 1..13
  // color = suit & 1              (0=black, 1=red)
  function cardSuit(id) { return (id / 13) | 0; }
  function cardRank(id) { return (id % 13) + 1; }
  function cardColor(id) { return ((id / 13) | 0) & 1; }

  // 32-bit FNV-1a + Murmur3 finalizer for strong seed avalanche
  function hashSeed(str) {
    let h = 2166136261 >>> 0;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }

  // Mulberry32 deterministic PRNG
  function createPRNG(seedNum) {
    let a = seedNum >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomHexId(len) {
    const hex = '0123456789ABCDEF';
    let out = '';
    const n = len || 6;
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint8Array(n);
      crypto.getRandomValues(buf);
      for (let i = 0; i < n; i++) out += hex[buf[i] & 15];
      return out;
    }
    for (let i = 0; i < n; i++) out += hex[(Math.random() * 16) | 0];
    return out;
  }

  function shuffleIds(seedStr) {
    const rng = createPRNG(hashSeed(seedStr));
    const deck = new Array(52);
    for (let i = 0; i < 52; i++) deck[i] = i;
    for (let i = 51; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  // Build standard Klondike layout from 52 shuffled card ids.
  // stock[stock.length - 1] is the FIRST card drawn via stock.pop().
  function buildRawDeal(deckIds) {
    const tableau = new Array(7);
    let idx = 0;
    for (let c = 0; c < 7; c++) {
      const col = new Array(c + 1);
      for (let r = 0; r <= c; r++) {
        col[r] = deckIds[idx++];
      }
      tableau[c] = col;
    }
    const stock = deckIds.slice(idx); // 24 cards
    return { tableau, stock };
  }

  // ---------------------------------------------------------------------------
  // Structural metrics (no solver cost — runs in microseconds per candidate)
  // ---------------------------------------------------------------------------
  function analyzeLayout(raw) {
    const tab = raw.tableau;
    const stock = raw.stock; // last element = drawOrder 0
    const sLen = stock.length;

    let aceBurialSum = 0;
    let lowBurialScore = 0;
    let blockingScore = 0;
    let deepLowCount = 0;

    // Record exposed face-up top cards at turn 0
    const exposed = new Array(7);
    const exposedAces = [false, false, false, false];
    for (let c = 0; c < 7; c++) {
      const topId = tab[c][c];
      exposed[c] = topId;
      if (cardRank(topId) === 1) exposedAces[cardSuit(topId)] = true;
    }

    // 1 & 3: Tableau low-card burial & blocking / entanglement
    for (let c = 0; c < 7; c++) {
      const col = tab[c];
      const len = col.length;
      for (let r = 0; r < len; r++) {
        const id = col[r];
        const rank = cardRank(id);
        const suit = cardSuit(id);
        const color = suit & 1;
        const depth = len - 1 - r; // 0 for exposed top card

        if (rank === 1) {
          aceBurialSum += depth;
        }
        if (rank <= 3 && depth > 0) {
          const colWeight = c >= 3 ? 1.65 : 1.0;
          lowBurialScore += depth * (4 - rank) * colWeight;
          if (c >= 3 && depth >= 2) deepLowCount++;
        }

        // Trapped Kings
        if (rank === 13) {
          if (depth > 0 && c >= 3) blockingScore += 2.6;
          else if (depth > 0) blockingScore += 1.2;
          else if (c > 0) blockingScore += 1.4; // Exposed K sitting on face-down cards
        }

        // Inversions with cards above this card (j > r)
        for (let j = r + 1; j < len; j++) {
          const above = col[j];
          const aRank = cardRank(above);
          const aSuit = cardSuit(above);
          const aColor = aSuit & 1;

          // Low card (A-5) buried under high card (8-K)
          if (rank <= 5 && aRank >= 8 && depth > 0) {
            blockingScore += 1.9;
            if (aColor === color) blockingScore += 2.2;
            if (aSuit === suit) blockingScore += 2.6;
          }
          // Direct same-suit inversion anywhere in column
          if (aSuit === suit && aRank > rank) {
            blockingScore += 2.8;
          }
        }
      }
    }

    // Cross-column mutual blocks among top / near-top mid-rank cards (4..9)
    for (let i = 0; i < 7; i++) {
      for (let j = i + 1; j < 7; j++) {
        const a = tab[i][i];
        const b = tab[j][j];
        const ra = cardRank(a);
        const rb = cardRank(b);
        if (i >= 1 && j >= 1) {
          const underA = tab[i][i - 1];
          const underB = tab[j][j - 1];
          if (ra >= 4 && ra <= 9 && rb >= 4 && rb <= 9) {
            const aNeedsB = (cardColor(underA) !== cardColor(b)) && (cardRank(underA) === rb - 1);
            const bNeedsA = (cardColor(underB) !== cardColor(a)) && (cardRank(underB) === ra - 1);
            if (aNeedsB && bNeedsA) blockingScore += 4.5;
            else if (aNeedsB || bNeedsA) blockingScore += 1.2;
          }
        }
        // Same-rank same-color exposed pairs competing for the same target
        if (ra === rb && cardColor(a) === cardColor(b) && ra >= 2 && ra <= 12) {
          blockingScore += 0.9;
        }
      }
    }

    // Stock low-card depth & early stock accessibility (first 10 draws)
    let earlyStockPlayable = 0;
    const earlyAces = [exposedAces[0], exposedAces[1], exposedAces[2], exposedAces[3]];
    for (let drawOrder = 0; drawOrder < sLen; drawOrder++) {
      const id = stock[sLen - 1 - drawOrder];
      const rank = cardRank(id);
      const suit = cardSuit(id);
      const color = suit & 1;

      if (rank === 1) {
        aceBurialSum += (drawOrder / 5.5);
      }
      if (rank <= 3 && drawOrder >= 12) {
        lowBurialScore += ((drawOrder - 9) / 3.0) * (4 - rank) * 0.9;
      }

      if (drawOrder < 10) {
        let playable = false;
        if (rank === 1) {
          playable = true;
          earlyAces[suit] = true;
        } else if (rank === 2 && earlyAces[suit]) {
          playable = true;
        } else if (rank <= 12) {
          for (let c = 0; c < 7; c++) {
            const t = exposed[c];
            if (cardColor(t) !== color && cardRank(t) === rank + 1) {
              playable = true;
              break;
            }
          }
        }
        if (playable) earlyStockPlayable++;
      }
    }

    // 2: Opening mobility (turn-0 legal moves before touching stock)
    let openingMobility = 0;
    for (let c = 0; c < 7; c++) {
      const id = exposed[c];
      const rank = cardRank(id);
      const suit = cardSuit(id);
      const color = suit & 1;

      if (rank === 1) {
        openingMobility++;
      } else if (rank === 2 && exposedAces[suit]) {
        openingMobility++;
      }

      if (rank < 13) {
        for (let t = 0; t < 7; t++) {
          if (t === c) continue;
          const target = exposed[t];
          if (cardColor(target) !== color && cardRank(target) === rank + 1) {
            openingMobility++;
            break; // Count each movable card once (distinct playable sources)
          }
        }
      }
    }

    return {
      aceBurialDepth: +(aceBurialSum / 4).toFixed(2),
      lowBurialScore: +lowBurialScore.toFixed(1),
      openingMobility,
      blockingScore: +blockingScore.toFixed(1),
      earlyStockPlayable,
      deepLowCount
    };
  }

  // ---------------------------------------------------------------------------
  // Fast internal solver state (zero allocations of card objects)
  // ---------------------------------------------------------------------------
  function makeSolverState(raw) {
    const col = new Array(7);
    const down = new Int8Array(7);
    for (let c = 0; c < 7; c++) {
      col[c] = raw.tableau[c].slice();
      down[c] = c; // cards 0..down[c]-1 are face-down
    }
    return {
      col,
      down,
      found: new Int8Array(4), // highest rank placed per suit (0..13)
      stock: raw.stock.slice(),
      waste: []
    };
  }

  function cloneState(st) {
    const col = new Array(7);
    for (let c = 0; c < 7; c++) col[c] = st.col[c].slice();
    return {
      col,
      down: st.down.slice(),
      found: st.found.slice(),
      stock: st.stock.slice(),
      waste: st.waste.slice()
    };
  }

  function foundTotal(st) {
    return st.found[0] + st.found[1] + st.found[2] + st.found[3];
  }

  function faceDownTotal(st) {
    return st.down[0] + st.down[1] + st.down[2] + st.down[3] +
      st.down[4] + st.down[5] + st.down[6];
  }

  function isSafeForFoundation(st, id) {
    const rank = cardRank(id);
    if (rank <= 2) return true;
    const oppColor = cardColor(id) ^ 1;
    const minOpp = oppColor === 0
      ? (st.found[0] < st.found[2] ? st.found[0] : st.found[2])
      : (st.found[1] < st.found[3] ? st.found[1] : st.found[3]);
    return rank <= minOpp + 1;
  }

  function canDropOnTableau(st, id, dstCol) {
    const dst = st.col[dstCol];
    const rank = cardRank(id);
    if (dst.length === 0) return rank === 13;
    const top = dst[dst.length - 1];
    return cardColor(top) !== cardColor(id) && cardRank(top) === rank + 1;
  }

  function flipIfNeeded(st, c) {
    const len = st.col[c].length;
    if (len > 0 && st.down[c] >= len) {
      st.down[c] = len - 1;
      return true;
    }
    return false;
  }

  // Fast naive greedy bot (Draw 1, unlimited redeals)
  function runGreedyBot(raw, maxSteps) {
    const limit = maxSteps || 260;
    const st = makeSolverState(raw);
    let steps = 0;
    let emptyPassCards = 0;

    while (steps < limit) {
      if (foundTotal(st) === 52) {
        return { won: true, foundationCount: 52, faceDownLeft: 0, steps };
      }

      let moved = false;

      // 1. Safe foundation moves from tableau
      for (let c = 0; c < 7; c++) {
        const arr = st.col[c];
        if (!arr.length) continue;
        const id = arr[arr.length - 1];
        const s = cardSuit(id);
        const r = cardRank(id);
        if (st.found[s] === r - 1 && isSafeForFoundation(st, id)) {
          arr.pop();
          st.found[s] = r;
          flipIfNeeded(st, c);
          moved = true;
          break;
        }
      }
      if (moved) { steps++; emptyPassCards = 0; continue; }

      // 2. Safe foundation move from waste
      if (st.waste.length) {
        const id = st.waste[st.waste.length - 1];
        const s = cardSuit(id);
        const r = cardRank(id);
        if (st.found[s] === r - 1 && isSafeForFoundation(st, id)) {
          st.waste.pop();
          st.found[s] = r;
          moved = true;
          steps++; emptyPassCards = 0; continue;
        }
      }

      // 3. Tableau move that uncovers a face-down card (or frees a column with King on down cards)
      for (let c = 0; c < 7; c++) {
        const arr = st.col[c];
        if (!arr.length) continue;
        const start = st.down[c];
        if (start >= arr.length) continue;
        const id = arr[start];
        const r = cardRank(id);
        // Moving entire face-up run is only useful if it uncovers a down card
        if (start === 0 && r === 13) continue;

        for (let dst = 0; dst < 7; dst++) {
          if (dst === c) continue;
          if (!canDropOnTableau(st, id, dst)) continue;
          if (st.col[dst].length === 0 && start === 0) continue;
          const tail = arr.splice(start);
          Array.prototype.push.apply(st.col[dst], tail);
          flipIfNeeded(st, c);
          moved = true;
          break;
        }
        if (moved) break;
      }
      if (moved) { steps++; emptyPassCards = 0; continue; }

      // 4. Play top waste card to tableau
      if (st.waste.length) {
        const id = st.waste[st.waste.length - 1];
        for (let dst = 0; dst < 7; dst++) {
          if (canDropOnTableau(st, id, dst)) {
            st.waste.pop();
            st.col[dst].push(id);
            moved = true;
            break;
          }
        }
        if (moved) { steps++; emptyPassCards = 0; continue; }
      }

      // 5. Any direct (non-safe-heuristic) foundation move from tableau or waste
      for (let c = 0; c < 7; c++) {
        const arr = st.col[c];
        if (!arr.length) continue;
        const id = arr[arr.length - 1];
        const s = cardSuit(id);
        const r = cardRank(id);
        if (st.found[s] === r - 1) {
          arr.pop();
          st.found[s] = r;
          flipIfNeeded(st, c);
          moved = true;
          break;
        }
      }
      if (moved) { steps++; emptyPassCards = 0; continue; }

      if (st.waste.length) {
        const id = st.waste[st.waste.length - 1];
        const s = cardSuit(id);
        const r = cardRank(id);
        if (st.found[s] === r - 1) {
          st.waste.pop();
          st.found[s] = r;
          moved = true;
          steps++; emptyPassCards = 0; continue;
        }
      }

      // 6. Cycle stock (Draw 1, unlimited redeals)
      const totalCycle = st.stock.length + st.waste.length;
      if (totalCycle === 0 || emptyPassCards > totalCycle) {
        break;
      }
      if (st.stock.length === 0) {
        st.stock = st.waste.slice().reverse();
        st.waste.length = 0;
      } else {
        st.waste.push(st.stock.pop());
      }
      emptyPassCards++;
      steps++;
    }

    return {
      won: foundTotal(st) === 52,
      foundationCount: foundTotal(st),
      faceDownLeft: faceDownTotal(st),
      steps
    };
  }

  // Fast state hash for bounded lookahead solver
  function stateKey(st) {
    let k = st.found[0] + ',' + st.found[1] + ',' + st.found[2] + ',' + st.found[3] + '|';
    for (let c = 0; c < 7; c++) {
      const a = st.col[c];
      k += st.down[c] + ':';
      for (let i = st.down[c]; i < a.length; i++) k += a[i] + '.';
      k += '/';
    }
    k += '|' + st.stock.length + ':' + (st.waste.length ? st.waste[st.waste.length - 1] : -1);
    return k;
  }

  // Auto-apply forced safe foundation promotions to cut branching factor cleanly
  function autoPromoteSafe(st) {
    let changed = true;
    while (changed) {
      changed = false;
      for (let c = 0; c < 7; c++) {
        const arr = st.col[c];
        if (!arr.length) continue;
        const id = arr[arr.length - 1];
        const s = cardSuit(id);
        const r = cardRank(id);
        if (st.found[s] === r - 1 && isSafeForFoundation(st, id)) {
          arr.pop();
          st.found[s] = r;
          flipIfNeeded(st, c);
          changed = true;
        }
      }
      if (st.waste.length) {
        const id = st.waste[st.waste.length - 1];
        const s = cardSuit(id);
        const r = cardRank(id);
        if (st.found[s] === r - 1 && isSafeForFoundation(st, id)) {
          st.waste.pop();
          st.found[s] = r;
          changed = true;
        }
      }
    }
  }

  // Bounded lookahead solver (best-first DFS over branching moves)
  function runSmartSolver(raw, maxNodes) {
    const limit = maxNodes || 240;
    const init = makeSolverState(raw);
    autoPromoteSafe(init);

    let nodes = 0;
    let bestFound = foundTotal(init);
    let bestDown = faceDownTotal(init);
    let won = bestFound === 52;
    const visited = new Set();

    function evalMoves(st) {
      const moves = [];

      // Tableau -> Tableau (uncover down cards, move K to empty, partial run to reveal foundation card)
      for (let c = 0; c < 7; c++) {
        const arr = st.col[c];
        if (!arr.length) continue;
        const downIdx = st.down[c];
        for (let start = downIdx; start < arr.length; start++) {
          const id = arr[start];
          const r = cardRank(id);
          const isTopRun = start === downIdx;
          const revealsDown = isTopRun && downIdx > 0;
          const freesCol = isTopRun && downIdx === 0;
          const exposesFoundCard = start > downIdx &&
            st.found[cardSuit(arr[start - 1])] === cardRank(arr[start - 1]) - 1;

          if (!revealsDown && !freesCol && !exposesFoundCard) continue;
          if (freesCol && r === 13) continue; // King on empty -> empty pointless

          let usedEmpty = false;
          for (let dst = 0; dst < 7; dst++) {
            if (dst === c) continue;
            if (!canDropOnTableau(st, id, dst)) continue;
            const isEmpty = st.col[dst].length === 0;
            if (isEmpty) {
              if (freesCol || usedEmpty) continue;
              usedEmpty = true;
            }
            // Avoid splitting a run onto same-rank-parent needlessly
            if (!isTopRun && !exposesFoundCard) continue;
            const prio = (revealsDown ? 30 + downIdx * 4 : 0) +
              (exposesFoundCard ? 20 : 0) + (freesCol ? 12 : 0) + (isEmpty ? -3 : 0);
            moves.push({ type: 'tt', src: c, start, dst, prio });
          }
        }
      }

      // Direct foundation promotion from tableau
      for (let c = 0; c < 7; c++) {
        const arr = st.col[c];
        if (!arr.length) continue;
        const id = arr[arr.length - 1];
        if (st.found[cardSuit(id)] === cardRank(id) - 1) {
          moves.push({ type: 'tf', src: c, prio: 18 + (st.down[c] === arr.length - 1 && st.down[c] > 0 ? 15 : 0) });
        }
      }

      // Waste -> Foundation
      if (st.waste.length) {
        const id = st.waste[st.waste.length - 1];
        if (st.found[cardSuit(id)] === cardRank(id) - 1) {
          moves.push({ type: 'wf', prio: 22 });
        }
      }

      // Waste -> Tableau
      if (st.waste.length) {
        const id = st.waste[st.waste.length - 1];
        let usedEmpty = false;
        for (let dst = 0; dst < 7; dst++) {
          if (!canDropOnTableau(st, id, dst)) continue;
          const isEmpty = st.col[dst].length === 0;
          if (isEmpty) {
            if (usedEmpty) continue;
            usedEmpty = true;
          }
          // Prefer placing waste cards that unlock lower cards or leave room
          moves.push({ type: 'wt', dst, prio: isEmpty ? 8 : 11 });
        }
      }

      // Also scan reachable stock cards directly (models smart Draw-1 planning without burning DFS depth on draws)
      const cycleCards = [];
      for (let i = st.stock.length - 1; i >= 0; i--) cycleCards.push({ from: 'stock', idx: i, id: st.stock[i] });
      for (let i = st.waste.length - 1; i >= 0; i--) cycleCards.push({ from: 'waste', idx: i, id: st.waste[i] });

      for (let k = 0; k < cycleCards.length; k++) {
        const cc = cycleCards[k];
        if (cc.from === 'waste' && cc.idx === st.waste.length - 1) continue; // already added above
        const id = cc.id;
        if (st.found[cardSuit(id)] === cardRank(id) - 1) {
          moves.push({ type: 'cf', from: cc.from, idx: cc.idx, prio: 16 - k * 0.1 });
        }
        let usedEmpty = false;
        for (let dst = 0; dst < 7; dst++) {
          if (!canDropOnTableau(st, id, dst)) continue;
          const isEmpty = st.col[dst].length === 0;
          if (isEmpty) {
            if (usedEmpty) continue;
            usedEmpty = true;
          }
          moves.push({ type: 'ct', from: cc.from, idx: cc.idx, dst, prio: (isEmpty ? 6 : 9) - k * 0.1 });
        }
      }

      moves.sort(function (a, b) { return b.prio - a.prio; });
      return moves;
    }

    function applyCyclePlay(st, from, idx) {
      // Simulate cycling Draw-1 stock/waste until card (from, idx) sits at waste top, then pop it.
      if (from === 'stock') {
        // Move stock[idx+1 .. end] to waste (reversed), then leave stock[0..idx-1] in stock.
        const moved = st.stock.splice(idx);
        const card = moved[0];
        for (let i = moved.length - 1; i >= 1; i--) st.waste.push(moved[i]);
        return card;
      } else {
        // Redeem waste up to idx: dump remaining stock onto waste, then flip waste to stock, draw down to card.
        while (st.stock.length) st.waste.push(st.stock.pop());
        const newStock = st.waste.slice().reverse();
        // Original waste[idx] is now at newStock[newStock.length - 1 - idx]
        const sIdx = newStock.length - 1 - idx;
        const moved = newStock.splice(sIdx);
        const card = moved[0];
        const newWaste = [];
        for (let i = moved.length - 1; i >= 1; i--) newWaste.push(moved[i]);
        st.stock = newStock;
        st.waste = newWaste;
        return card;
      }
    }

    function dfs(st, depth) {
      if (won || nodes >= limit || depth > 72) return;
      nodes++;

      const ft = foundTotal(st);
      const fd = faceDownTotal(st);
      if (ft > bestFound) bestFound = ft;
      if (fd < bestDown) bestDown = fd;
      if (ft === 52) {
        won = true;
        return;
      }
      // Instant win shortcut: all tableau cards face-up and no impossible stock ordering
      if (fd === 0 && ft >= 28 && st.stock.length + st.waste.length <= 12) {
        bestFound = Math.max(bestFound, 44);
      }

      const key = stateKey(st);
      if (visited.has(key)) return;
      visited.add(key);

      const moves = evalMoves(st);
      const branchCap = depth < 6 ? 4 : (depth < 18 ? 3 : 2);
      for (let i = 0; i < moves.length && i < branchCap; i++) {
        const m = moves[i];
        const next = cloneState(st);
        if (m.type === 'tt') {
          const tail = next.col[m.src].splice(m.start);
          Array.prototype.push.apply(next.col[m.dst], tail);
          flipIfNeeded(next, m.src);
        } else if (m.type === 'tf') {
          const id = next.col[m.src].pop();
          next.found[cardSuit(id)] = cardRank(id);
          flipIfNeeded(next, m.src);
        } else if (m.type === 'wf') {
          const id = next.waste.pop();
          next.found[cardSuit(id)] = cardRank(id);
        } else if (m.type === 'wt') {
          const id = next.waste.pop();
          next.col[m.dst].push(id);
        } else if (m.type === 'cf') {
          const id = applyCyclePlay(next, m.from, m.idx);
          next.found[cardSuit(id)] = cardRank(id);
        } else if (m.type === 'ct') {
          const id = applyCyclePlay(next, m.from, m.idx);
          next.col[m.dst].push(id);
        }
        autoPromoteSafe(next);
        dfs(next, depth + 1);
        if (won || nodes >= limit) return;
      }
    }

    dfs(init, 0);
    return {
      won,
      foundationCount: bestFound,
      faceDownLeft: bestDown,
      nodes
    };
  }

  // ---------------------------------------------------------------------------
  // Difficulty matching & closeness penalties
  // ---------------------------------------------------------------------------
  function scoreCandidateForDifficulty(difficulty, metrics, greedy, smart) {
    let penalty = 0;
    let exact = false;

    if (difficulty === 'easy') {
      if (metrics.openingMobility < 3) penalty += (3 - metrics.openingMobility) * 20;
      if (metrics.aceBurialDepth > 1.65) penalty += (metrics.aceBurialDepth - 1.65) * 22;
      if (metrics.blockingScore > 36) penalty += (metrics.blockingScore - 36) * 1.4;
      if (metrics.earlyStockPlayable < 3) penalty += (3 - metrics.earlyStockPlayable) * 10;
      if (!greedy.won) penalty += 130 + (52 - greedy.foundationCount) * 2.5;
      exact = greedy.won &&
        metrics.openingMobility >= 3 &&
        metrics.aceBurialDepth <= 1.65 &&
        metrics.blockingScore <= 36 &&
        metrics.earlyStockPlayable >= 3;
    } else if (difficulty === 'medium') {
      if (metrics.openingMobility < 1) penalty += 28;
      else if (metrics.openingMobility > 2) penalty += (metrics.openingMobility - 2) * 18;
      if (metrics.aceBurialDepth < 1.75) penalty += (1.75 - metrics.aceBurialDepth) * 22;
      else if (metrics.aceBurialDepth > 2.75) penalty += (metrics.aceBurialDepth - 2.75) * 20;
      if (metrics.blockingScore < 36) penalty += (36 - metrics.blockingScore) * 1.4;
      else if (metrics.blockingScore > 58) penalty += (metrics.blockingScore - 58) * 1.3;

      const solvable = greedy.won || (smart && (smart.won || smart.foundationCount >= 40));
      if (!solvable) penalty += 85 + (52 - (smart ? smart.foundationCount : greedy.foundationCount)) * 1.8;
      exact = metrics.openingMobility >= 1 &&
        metrics.openingMobility <= 2 &&
        metrics.aceBurialDepth >= 1.75 &&
        metrics.aceBurialDepth <= 2.75 &&
        metrics.blockingScore >= 36 &&
        metrics.blockingScore <= 58 &&
        solvable;
    } else if (difficulty === 'hard') {
      if (metrics.openingMobility > 1) penalty += (metrics.openingMobility - 1) * 28;
      if (metrics.aceBurialDepth < 2.55) penalty += (2.55 - metrics.aceBurialDepth) * 22;
      else if (metrics.aceBurialDepth > 3.55) penalty += (metrics.aceBurialDepth - 3.55) * 10;
      if (metrics.blockingScore < 58) penalty += (58 - metrics.blockingScore) * 1.5;
      else if (metrics.blockingScore > 88) penalty += (metrics.blockingScore - 88) * 0.6;
      if (metrics.earlyStockPlayable > 3) penalty += (metrics.earlyStockPlayable - 3) * 8;
      if (greedy.won) penalty += 105;
      if (greedy.foundationCount > 22) penalty += (greedy.foundationCount - 22) * 2.0;
      if (smart) {
        if (!smart.won && smart.foundationCount < 32) {
          penalty += (32 - smart.foundationCount) * 2.5;
        }
        if (smart.won) penalty -= 8;
      }
      exact = metrics.openingMobility <= 1 &&
        metrics.aceBurialDepth >= 2.55 &&
        metrics.blockingScore >= 58 &&
        metrics.blockingScore <= 92 &&
        metrics.earlyStockPlayable <= 3 &&
        !greedy.won &&
        greedy.foundationCount <= 22 &&
        smart && (smart.won || (smart.foundationCount >= 32 && smart.faceDownLeft <= 4));
    } else {
      // expert
      if (metrics.openingMobility > 0) penalty += metrics.openingMobility * 38;
      if (metrics.aceBurialDepth < 3.0) penalty += (3.0 - metrics.aceBurialDepth) * 24;
      if (metrics.blockingScore < 78) penalty += (78 - metrics.blockingScore) * 1.4;
      if (metrics.lowBurialScore < 74) penalty += (74 - metrics.lowBurialScore) * 1.2;
      if (metrics.deepLowCount < 3) penalty += (3 - metrics.deepLowCount) * 12;
      if (metrics.earlyStockPlayable > 2) penalty += (metrics.earlyStockPlayable - 2) * 18;
      if (greedy.won) penalty += 160;
      if (greedy.foundationCount > 10) penalty += (greedy.foundationCount - 10) * 3.0;
      if (smart) {
        if (smart.won) penalty -= 20;
        else if (smart.foundationCount < 26) penalty += (26 - smart.foundationCount) * 2.8;
      } else {
        penalty += 30;
      }
      exact = metrics.openingMobility === 0 &&
        metrics.aceBurialDepth >= 3.0 &&
        metrics.blockingScore >= 78 &&
        metrics.lowBurialScore >= 74 &&
        metrics.deepLowCount >= 3 &&
        metrics.earlyStockPlayable <= 2 &&
        !greedy.won &&
        greedy.foundationCount <= 10 &&
        smart && (smart.won || smart.foundationCount >= 26);
    }

    return { penalty, exact };
  }

  function convertToCardObjects(raw) {
    const tableau = new Array(7);
    for (let c = 0; c < 7; c++) {
      const col = raw.tableau[c];
      tableau[c] = col.map(function (id, r) {
        const suit = cardSuit(id);
        return {
          id,
          suit,
          rank: cardRank(id),
          color: suit & 1,
          faceUp: r === col.length - 1
        };
      });
    }
    const stock = raw.stock.map(function (id) {
      const suit = cardSuit(id);
      return {
        id,
        suit,
        rank: cardRank(id),
        color: suit & 1,
        faceUp: false
      };
    });
    return { tableau, stock };
  }

  // Deterministic deal search.
  // For daily deals (isDaily=true), ZERO wall-clock cutoff is used so every device gets
  // the exact same layout for a given "YYYY-MM-DD:<difficulty>" seed.
  function generateDeal(baseSeed, difficulty, opts) {
    const diff = DIFFICULTIES.indexOf(difficulty) !== -1 ? difficulty : 'medium';
    const isDaily = !!(opts && opts.isDaily);
    const maxCandidates = (opts && opts.maxCandidates) || (diff === 'expert' ? 360 : 220);
    const maxMs = isDaily ? Infinity : ((opts && opts.maxMs) || 180);

    const startTime = (typeof performance !== 'undefined' && performance.now)
      ? performance.now()
      : Date.now();
    const nowFn = (typeof performance !== 'undefined' && performance.now)
      ? function () { return performance.now(); }
      : function () { return Date.now(); };

    let best = null;
    let smartChecks = 0;
    const maxSmartChecks = diff === 'easy' ? 0 : (diff === 'medium' ? 10 : (diff === 'expert' ? 28 : 18));

    for (let attempt = 0; attempt < maxCandidates; attempt++) {
      if (!isDaily && attempt > 15 && (nowFn() - startTime) >= maxMs) {
        break;
      }

      const candidateSeed = baseSeed + '#' + attempt;
      const deck = shuffleIds(candidateSeed);
      const raw = buildRawDeal(deck);
      const metrics = analyzeLayout(raw);

      // Cheap structural pre-filter so we only run solvers on promising deals
      let runGreedy = true;
      if (diff === 'easy' && (metrics.openingMobility < 3 || metrics.aceBurialDepth > 1.9 || metrics.blockingScore > 46)) {
        runGreedy = best === null;
      } else if (diff === 'medium' && (metrics.openingMobility > 3 || metrics.openingMobility === 0 || metrics.blockingScore < 28 || metrics.blockingScore > 68)) {
        runGreedy = best === null;
      } else if (diff === 'hard' && (metrics.openingMobility > 1 || metrics.blockingScore < 50 || metrics.aceBurialDepth < 2.2)) {
        runGreedy = best === null;
      } else if (diff === 'expert' && (metrics.openingMobility > 0 || metrics.blockingScore < 64 || metrics.aceBurialDepth < 2.6 || metrics.earlyStockPlayable > 3)) {
        runGreedy = best === null;
      }

      if (!runGreedy) continue;

      const greedy = runGreedyBot(raw, 260);
      let smart = null;

      const wantSmart = smartChecks < maxSmartChecks && (
        (diff === 'medium' && !greedy.won && metrics.openingMobility >= 1 && metrics.openingMobility <= 2 && metrics.aceBurialDepth >= 1.6 && metrics.aceBurialDepth <= 2.9 && metrics.blockingScore >= 34) ||
        (diff === 'hard' && !greedy.won && greedy.foundationCount <= 26 && metrics.openingMobility <= 1 && metrics.aceBurialDepth >= 2.4 && metrics.blockingScore >= 54) ||
        (diff === 'expert' && !greedy.won && greedy.foundationCount <= 16 && metrics.openingMobility === 0 && metrics.aceBurialDepth >= 2.7 && metrics.blockingScore >= 68 && metrics.earlyStockPlayable <= 2)
      );

      if (wantSmart) {
        smartChecks++;
        smart = runSmartSolver(raw, diff === 'expert' ? 280 : 220);
      }

      const scored = scoreCandidateForDifficulty(diff, metrics, greedy, smart);
      if (!best || scored.penalty < best.penalty) {
        best = {
          attempt,
          candidateSeed,
          raw,
          metrics,
          greedy,
          smart,
          penalty: scored.penalty,
          exact: scored.exact
        };
      }
      if (scored.exact) {
        break;
      }
    }

    // Fallback safety if pre-filter skipped everything (never happens in practice)
    if (!best) {
      const deck = shuffleIds(baseSeed + '#0');
      const raw = buildRawDeal(deck);
      best = {
        attempt: 0,
        candidateSeed: baseSeed + '#0',
        raw,
        metrics: analyzeLayout(raw),
        greedy: runGreedyBot(raw, 260),
        smart: null,
        penalty: 999,
        exact: false
      };
    }

    const cards = convertToCardObjects(best.raw);
    return {
      seedId: baseSeed,
      difficulty: diff,
      isDaily,
      attempt: best.attempt,
      exact: best.exact,
      penalty: +best.penalty.toFixed(1),
      genMs: +(nowFn() - startTime).toFixed(2),
      metrics: best.metrics,
      greedy: best.greedy,
      smart: best.smart,
      tableau: cards.tableau,
      stock: cards.stock
    };
  }

  function generateRandomDeal(difficulty, recentSeeds) {
    const used = new Set(Array.isArray(recentSeeds) ? recentSeeds : []);
    let id = '';
    for (let i = 0; i < 12; i++) {
      id = randomHexId(6);
      if (!used.has(id)) break;
    }
    return generateDeal(id, difficulty, { isDaily: false });
  }

  function generateDailyDeal(dateStr, difficulty) {
    const diff = DIFFICULTIES.indexOf(difficulty) !== -1 ? difficulty : 'medium';
    const seedKey = dateStr + ':' + diff;
    const deal = generateDeal(seedKey, diff, { isDaily: true, maxCandidates: diff === 'expert' ? 360 : 220 });
    deal.dateStr = dateStr;
    return deal;
  }

  function getLocalDateStr(dateObj) {
    const d = dateObj || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  // ---------------------------------------------------------------------------
  // 1-Suit Spider Solitaire Engine (104 Spades, id: 0..103, 10 columns, 5x10 deals)
  // ---------------------------------------------------------------------------
  function spiderRank(id) { return (id % 13) + 1; } // 1=A .. 13=K

  function shuffleSpiderIds(seedStr) {
    const rng = createPRNG(hashSeed(seedStr));
    const deck = new Array(104);
    for (let i = 0; i < 104; i++) deck[i] = i;
    for (let i = 103; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    return deck;
  }

  function buildRawSpiderDeal(deckIds) {
    const tableau = new Array(10);
    let idx = 0;
    for (let c = 0; c < 10; c++) {
      const len = c < 4 ? 6 : 5;
      const col = new Array(len);
      for (let r = 0; r < len; r++) col[r] = deckIds[idx++];
      tableau[c] = col;
    }
    const stock = deckIds.slice(idx); // 50 cards (5 deals of 10)
    return { tableau, stock };
  }

  function analyzeSpiderLayout(raw) {
    const tab = raw.tableau;
    const stock = raw.stock;
    const exposedRanks = new Int8Array(10);
    for (let c = 0; c < 10; c++) {
      const col = tab[c];
      exposedRanks[c] = spiderRank(col[col.length - 1]);
    }

    let openingMobility = 0;
    for (let i = 0; i < 10; i++) {
      const r = exposedRanks[i];
      if (r === 13) continue;
      for (let j = 0; j < 10; j++) {
        if (i !== j && exposedRanks[j] === r + 1) {
          openingMobility++;
          break;
        }
      }
    }

    let naturalPairs = 0;
    let blockingScore = 0;
    for (let c = 0; c < 10; c++) {
      const col = tab[c];
      const len = col.length;
      for (let r = 0; r < len - 1; r++) {
        const rk = spiderRank(col[r]);
        const nextRk = spiderRank(col[r + 1]);
        const depth = len - 1 - r;
        if (rk === nextRk + 1 || rk === nextRk - 1) naturalPairs++;
        if (rk === 13 && depth >= 3) blockingScore += 2.2;
        if (rk >= 10 && nextRk <= 3) blockingScore += 1.6;
        if (rk <= 3 && spiderRank(col[len - 1]) >= 10) blockingScore += 0.9;
      }
    }

    // First stock wave (last 10 popped = indices 40..49)
    for (let i = stock.length - 10; i < stock.length; i++) {
      const rk = spiderRank(stock[i]);
      if (rk <= 2) blockingScore += 1.1;
      for (let c = 0; c < 10; c++) {
        if (exposedRanks[c] === rk + 1) {
          naturalPairs += 0.5;
          break;
        }
      }
    }

    return {
      openingMobility,
      naturalPairs: +naturalPairs.toFixed(1),
      blockingScore: +blockingScore.toFixed(1)
    };
  }

  function runSpiderGreedyBot(raw, maxSteps) {
    const limit = maxSteps || 200;
    const cols = raw.tableau.map(function (c) { return c.slice(); });
    const down = new Int8Array(10);
    for (let c = 0; c < 10; c++) down[c] = cols[c].length - 1;
    const stock = raw.stock.slice();
    let completedRuns = 0;
    let steps = 0;
    let lastMovedSig = '';

    function movableStart(c) {
      const arr = cols[c];
      if (!arr.length) return -1;
      let start = arr.length - 1;
      while (start > down[c] && spiderRank(arr[start - 1]) === spiderRank(arr[start]) + 1) {
        start--;
      }
      return start;
    }

    function sweepRuns() {
      let swept = true;
      while (swept) {
        swept = false;
        for (let c = 0; c < 10; c++) {
          const arr = cols[c];
          if (arr.length - down[c] < 13) continue;
          let ok = true;
          for (let k = 0; k < 13; k++) {
            if (spiderRank(arr[arr.length - 13 + k]) !== 13 - k) {
              ok = false;
              break;
            }
          }
          if (ok) {
            arr.splice(arr.length - 13);
            completedRuns++;
            if (arr.length > 0 && down[c] >= arr.length) down[c] = arr.length - 1;
            swept = true;
          }
        }
      }
    }

    while (steps < limit && completedRuns < 8) {
      let bestMove = null;
      let bestScore = -1;

      for (let src = 0; src < 10; src++) {
        const arr = cols[src];
        if (!arr.length) continue;
        const start = movableStart(src);
        const leadRank = spiderRank(arr[start]);
        const srcRunLen = arr.length - start;
        const uncoversDown = start === down[src] && down[src] > 0;
        const freesCol = start === 0;
        const breaksMismatch = start > down[src]; // always true if not at down[src]

        for (let dst = 0; dst < 10; dst++) {
          if (dst === src) continue;
          const dArr = cols[dst];
          let score = -1;
          if (dArr.length === 0) {
            if (freesCol) continue;
            if (uncoversDown) score = 20 + down[src];
            else if (breaksMismatch) score = 14;
          } else {
            const topRank = spiderRank(dArr[dArr.length - 1]);
            if (topRank !== leadRank + 1) continue;
            const dStart = movableStart(dst);
            const dstRunLen = dArr.length - dStart;
            const sig = src + ':' + start + ':' + dst;
            if (sig === lastMovedSig) continue;

            if (uncoversDown) score = 60 + dstRunLen * 2 + down[src];
            else if (breaksMismatch) score = 50 + dstRunLen * 2;
            else if (freesCol) score = 45 + dstRunLen * 2;
            else if (dstRunLen + srcRunLen >= 13) score = 100;
            else continue;
          }
          if (score > bestScore) {
            bestScore = score;
            bestMove = { src, start, dst };
          }
        }
      }

      if (bestMove) {
        const tail = cols[bestMove.src].splice(bestMove.start);
        Array.prototype.push.apply(cols[bestMove.dst], tail);
        if (cols[bestMove.src].length > 0 && down[bestMove.src] >= cols[bestMove.src].length) {
          down[bestMove.src] = cols[bestMove.src].length - 1;
        }
        lastMovedSig = bestMove.dst + ':' + (cols[bestMove.dst].length - tail.length) + ':' + bestMove.src;
        sweepRuns();
        steps++;
        continue;
      }

      // Deal 10 cards from stock across all 10 columns
      if (stock.length >= 10) {
        for (let c = 0; c < 10; c++) cols[c].push(stock.pop());
        lastMovedSig = '';
        sweepRuns();
        steps++;
        continue;
      }
      break;
    }

    let faceDownLeft = 0;
    for (let c = 0; c < 10; c++) faceDownLeft += down[c];
    return { completedRuns, faceDownLeft, steps };
  }

  function scoreSpiderCandidate(difficulty, metrics, greedy) {
    let penalty = 0;
    let exact = false;

    if (difficulty === 'easy') {
      if (metrics.openingMobility < 4) penalty += (4 - metrics.openingMobility) * 18;
      if (metrics.blockingScore > 16) penalty += (metrics.blockingScore - 16) * 2.2;
      if (greedy.completedRuns < 4) penalty += (4 - greedy.completedRuns) * 24;
      exact = metrics.openingMobility >= 4 && metrics.blockingScore <= 16 && greedy.completedRuns >= 4;
    } else if (difficulty === 'medium') {
      if (metrics.openingMobility < 2) penalty += (2 - metrics.openingMobility) * 18;
      else if (metrics.openingMobility > 4) penalty += (metrics.openingMobility - 4) * 14;
      if (metrics.blockingScore < 12) penalty += (12 - metrics.blockingScore) * 1.8;
      else if (metrics.blockingScore > 24) penalty += (metrics.blockingScore - 24) * 1.8;
      if (greedy.completedRuns < 2) penalty += (2 - greedy.completedRuns) * 20;
      exact = metrics.openingMobility >= 2 && metrics.openingMobility <= 4 &&
        metrics.blockingScore >= 12 && metrics.blockingScore <= 24 && greedy.completedRuns >= 2;
    } else if (difficulty === 'hard') {
      if (metrics.openingMobility < 1) penalty += 16;
      else if (metrics.openingMobility > 2) penalty += (metrics.openingMobility - 2) * 24;
      if (metrics.blockingScore < 18) penalty += (18 - metrics.blockingScore) * 2.0;
      if (greedy.completedRuns > 2) penalty += (greedy.completedRuns - 2) * 24;
      exact = metrics.openingMobility >= 1 && metrics.openingMobility <= 2 &&
        metrics.blockingScore >= 18 && greedy.completedRuns <= 2;
    } else {
      // expert
      if (metrics.openingMobility > 1) penalty += (metrics.openingMobility - 1) * 28;
      else if (metrics.openingMobility === 1) penalty += 10;
      if (metrics.blockingScore < 22) penalty += (22 - metrics.blockingScore) * 2.2;
      if (greedy.completedRuns > 1) penalty += (greedy.completedRuns - 1) * 32;
      exact = metrics.openingMobility === 0 && metrics.blockingScore >= 22 && greedy.completedRuns <= 1;
    }

    return { penalty, exact };
  }

  function convertSpiderCards(raw) {
    const tableau = raw.tableau.map(function (col) {
      return col.map(function (id, r) {
        return { id, suit: 0, rank: spiderRank(id), color: 0, faceUp: r === col.length - 1 };
      });
    });
    const stock = raw.stock.map(function (id) {
      return { id, suit: 0, rank: spiderRank(id), color: 0, faceUp: false };
    });
    return { tableau, stock };
  }

  function generateSpiderDeal(baseSeed, difficulty, opts) {
    const diff = DIFFICULTIES.indexOf(difficulty) !== -1 ? difficulty : 'medium';
    const isDaily = !!(opts && opts.isDaily);
    const maxCandidates = (opts && opts.maxCandidates) || 140;
    const maxMs = isDaily ? Infinity : ((opts && opts.maxMs) || 180);

    const nowFn = (typeof performance !== 'undefined' && performance.now)
      ? function () { return performance.now(); }
      : function () { return Date.now(); };
    const startTime = nowFn();

    let best = null;
    for (let attempt = 0; attempt < maxCandidates; attempt++) {
      if (!isDaily && attempt > 10 && (nowFn() - startTime) >= maxMs) break;
      const deck = shuffleSpiderIds(baseSeed + ':sp#' + attempt);
      const raw = buildRawSpiderDeal(deck);
      const metrics = analyzeSpiderLayout(raw);
      const greedy = runSpiderGreedyBot(raw, 200);
      const scored = scoreSpiderCandidate(diff, metrics, greedy);
      if (!best || scored.penalty < best.penalty) {
        best = { attempt, raw, metrics, greedy, penalty: scored.penalty, exact: scored.exact };
      }
      if (scored.exact) break;
    }

    const cards = convertSpiderCards(best.raw);
    return {
      mode: 'spider',
      seedId: baseSeed,
      difficulty: diff,
      isDaily,
      attempt: best.attempt,
      exact: best.exact,
      genMs: +(nowFn() - startTime).toFixed(2),
      metrics: best.metrics,
      greedy: best.greedy,
      tableau: cards.tableau,
      stock: cards.stock
    };
  }

  function generateRandomSpiderDeal(difficulty, recentSeeds) {
    const used = new Set(Array.isArray(recentSeeds) ? recentSeeds : []);
    let id = '';
    for (let i = 0; i < 12; i++) {
      id = randomHexId(6);
      if (!used.has(id)) break;
    }
    return generateSpiderDeal(id, difficulty, { isDaily: false });
  }

  function generateDailySpiderDeal(dateStr, difficulty) {
    const diff = DIFFICULTIES.indexOf(difficulty) !== -1 ? difficulty : 'medium';
    const seedKey = dateStr + ':spider:' + diff;
    const deal = generateSpiderDeal(seedKey, diff, { isDaily: true, maxCandidates: 140 });
    deal.dateStr = dateStr;
    return deal;
  }

  return {
    DIFFICULTIES,
    hashSeed,
    createPRNG,
    analyzeLayout,
    runGreedyBot,
    runSmartSolver,
    generateDeal,
    generateRandomDeal,
    generateDailyDeal,
    analyzeSpiderLayout,
    runSpiderGreedyBot,
    generateSpiderDeal,
    generateRandomSpiderDeal,
    generateDailySpiderDeal,
    getLocalDateStr
  };
});
