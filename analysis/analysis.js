(() => {
  "use strict";

  const INITIAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const PROFILES = {
    quick: { depth: 14, movetime: 1400, label: "Hızlı" },
    balanced: { depth: 20, movetime: 4500, label: "Dengeli" },
    deep: { depth: 26, movetime: 9500, label: "Derin" }
  };
  // Play Styles tune local analysis effort and candidate-line breadth.
  // They do not claim to change Stockfish's underlying chess personality.
  const STYLE_PRESETS = {
    balanced: {
      depthBonus: 0, timeMultiplier: 1, multiPv: 3,
      description: "Dengeli derinlik ve üç aday çizgiyle genel konum analizi."
    },
    aggressive: {
      depthBonus: 1, timeMultiplier: 1.12, multiPv: 3,
      description: "Atak fikirlerini incelemek için biraz daha fazla arama süresi; motor yine nesnel en iyi çizgileri sıralar."
    },
    defensive: {
      depthBonus: 2, timeMultiplier: 1.18, multiPv: 2,
      description: "Savunma kaynaklarını daha derin incelemek için daha uzun arama ve daha az aday çizgi."
    },
    tactical: {
      depthBonus: 2, timeMultiplier: 1.2, multiPv: 5,
      description: "Taktik ihtimalleri karşılaştırmak için daha geniş, beş çizgili aday taraması."
    },
    positional: {
      depthBonus: 4, timeMultiplier: 1.35, multiPv: 2,
      description: "Konumsal devam yollarını daha derin incelemek için uzun arama ve iki ana çizgi."
    },
    brilliant: {
      depthBonus: 6, timeMultiplier: 1.55, multiPv: 5,
      description: "Brilliant Deha: bu listedeki en yüksek arama bütçesi ve beş aday çizgi. Daha kapsamlı hesaplama sunar; ayrı bir Stockfish kişiliği veya garanti edilmiş doğru sonuç değildir."
    }
  };
  const PIECES = {
    K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
    k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟"
  };
  const $ = (id) => document.getElementById(id);

  const els = {
    engineStatus: $("engineStatus"),
    statusText: $("statusText"),
    chessBoard: $("chessBoard"),
    turnLabel: $("turnLabel"),
    fenInput: $("fenInput"),
    fenMessage: $("fenMessage"),
    loadFenBtn: $("loadFenBtn"),
    resetFenBtn: $("resetFenBtn"),
    copyFenBtn: $("copyFenBtn"),
    profileSelect: $("profileSelect"),
    multiPvSelect: $("multiPvSelect"),
    styleSelect: $("styleSelect"),
    styleDescription: $("styleDescription"),
    analyzeBtn: $("analyzeBtn"),
    stopBtn: $("stopBtn"),
    whiteFill: $("whiteFill"),
    whitePercent: $("whitePercent"),
    blackPercent: $("blackPercent"),
    evalScore: $("evalScore"),
    evalPerspective: $("evalPerspective"),
    evalExplainer: $("evalExplainer"),
    depthLabel: $("depthLabel"),
    metricDepth: $("metricDepth"),
    metricTime: $("metricTime"),
    metricNps: $("metricNps"),
    progressFill: $("progressFill"),
    analysisHint: $("analysisHint"),
    candidateList: $("candidateList"),
    lineCount: $("lineCount")
  };

  let worker = null;
  let ready = false;
  let running = false;
  let engineName = "Stockfish WASM";
  let supportedOptions = new Set();
  let currentPosition = null;
  let pendingSearch = null;
  let ignoreBestmove = 0;
  let searchTimer = null;
  let startupTimer = null;
  let progressTimer = null;
  let searchStartedAt = 0;
  let searchBudget = 0;
  let lineMap = new Map();
  let latestBestMove = null;

  function setStatus(message, state) {
    els.statusText.textContent = message;
    els.engineStatus.classList.remove("ready", "error");
    if (state === "ready") els.engineStatus.classList.add("ready");
    if (state === "error") els.engineStatus.classList.add("error");
  }

  function setFenMessage(message, state) {
    els.fenMessage.textContent = message;
    els.fenMessage.classList.remove("error", "success");
    if (state) els.fenMessage.classList.add(state);
  }

  function parseFen(fen) {
    const fields = String(fen || "").trim().split(/\s+/);
    if (fields.length !== 6) {
      throw new Error("FEN tam olarak 6 alan içermeli.");
    }

    const [placement, activeColor, castling, enPassant, halfmoveText, fullmoveText] = fields;
    const ranks = placement.split("/");
    if (ranks.length !== 8) throw new Error("Tahta yerleşimi 8 yatay sıradan oluşmalı.");

    const board = [];
    let whiteKings = 0;
    let blackKings = 0;
    let whiteKingSquare = null;
    let blackKingSquare = null;

    for (let rankIndex = 0; rankIndex < 8; rankIndex += 1) {
      const rank = ranks[rankIndex];
      let fileCount = 0;
      const row = [];
      for (const token of rank) {
        if (/^[1-8]$/.test(token)) {
          const emptyCount = Number(token);
          fileCount += emptyCount;
          for (let i = 0; i < emptyCount; i += 1) row.push(null);
        } else if (/^[prnbqkPRNBQK]$/.test(token)) {
          fileCount += 1;
          row.push(token);
          if (token === "K") whiteKings += 1;
          if (token === "k") blackKings += 1;
        } else {
          throw new Error("Tahta yerleşiminde geçersiz taş veya karakter var.");
        }
        if (fileCount > 8) throw new Error("Bir yatay sırada 8'den fazla kare var.");
      }
      if (fileCount !== 8) throw new Error("Her yatay sıra tam 8 kare olmalı.");
      if (row.includes("K")) whiteKingSquare = { rank: 8 - rankIndex, file: row.indexOf("K") };
      if (row.includes("k")) blackKingSquare = { rank: 8 - rankIndex, file: row.indexOf("k") };
      board.push(row);
    }

    if (activeColor !== "w" && activeColor !== "b") throw new Error("Sıra bilgisi 'w' veya 'b' olmalı.");
    if (whiteKings !== 1 || blackKings !== 1) throw new Error("Pozisyonda tam olarak bir beyaz ve bir siyah şah bulunmalı.");
    if (Math.abs(whiteKingSquare.rank - blackKingSquare.rank) <= 1 &&
        Math.abs(whiteKingSquare.file - blackKingSquare.file) <= 1) {
      throw new Error("Şahlar birbirine bitişik olamaz.");
    }
    if (board[0].some((piece) => piece === "P") || board[7].some((piece) => piece === "p")) {
      throw new Error("Piyonlar ilk veya son yatay sırada bulunamaz.");
    }

    if (castling !== "-") {
      if (!/^[KQkq]+$/.test(castling) || new Set(castling).size !== castling.length) {
        throw new Error("Rok alanı yalnızca K, Q, k, q veya '-' içerebilir.");
      }
      if (castling.includes("K") && !(board[7][4] === "K" && board[7][7] === "R")) throw new Error("Beyaz kısa rok hakkı taş yerleşimiyle uyuşmuyor.");
      if (castling.includes("Q") && !(board[7][4] === "K" && board[7][0] === "R")) throw new Error("Beyaz uzun rok hakkı taş yerleşimiyle uyuşmuyor.");
      if (castling.includes("k") && !(board[0][4] === "k" && board[0][7] === "r")) throw new Error("Siyah kısa rok hakkı taş yerleşimiyle uyuşmuyor.");
      if (castling.includes("q") && !(board[0][4] === "k" && board[0][0] === "r")) throw new Error("Siyah uzun rok hakkı taş yerleşimiyle uyuşmuyor.");
    }

    if (enPassant !== "-") {
      const expectedRank = activeColor === "w" ? "6" : "3";
      if (!/^[a-h][36]$/.test(enPassant) || enPassant[1] !== expectedRank) {
        throw new Error("Geçerken alma karesi, sıra bilgisiyle uyumlu değil.");
      }
      const targetFile = enPassant.charCodeAt(0) - 97;
      const targetRank = Number(enPassant[1]);
      if (board[8 - targetRank][targetFile] !== null) {
        throw new Error("Geçerken alma hedef karesi boş olmalı.");
      }
      if (activeColor === "w" && board[3][targetFile] !== "p") {
        throw new Error("Geçerken alma alanında siyah piyon bulunamadı.");
      }
      if (activeColor === "b" && board[4][targetFile] !== "P") {
        throw new Error("Geçerken alma alanında beyaz piyon bulunamadı.");
      }
    }

    if (!/^\d+$/.test(halfmoveText) || !/^\d+$/.test(fullmoveText)) {
      throw new Error("Yarım hamle ve tam hamle sayaçları tam sayı olmalı.");
    }
    if (Number(fullmoveText) < 1) throw new Error("Tam hamle sayısı en az 1 olmalı.");

    return {
      fields,
      board,
      activeColor,
      castling,
      enPassant,
      halfmove: Number(halfmoveText),
      fullmove: Number(fullmoveText)
    };
  }

  function renderBoard(position) {
    const board = position.board;
    const fragment = document.createDocumentFragment();
    els.chessBoard.replaceChildren();

    for (let rankIndex = 0; rankIndex < 8; rankIndex += 1) {
      for (let fileIndex = 0; fileIndex < 8; fileIndex += 1) {
        const piece = board[rankIndex][fileIndex];
        const square = document.createElement("div");
        const isLight = (rankIndex + fileIndex) % 2 === 0;
        square.className = "square " + (isLight ? "light" : "dark");
        square.setAttribute("role", "presentation");

        if (piece) {
          const pieceNode = document.createElement("span");
          pieceNode.className = "piece " + (piece === piece.toUpperCase() ? "white-piece" : "black-piece");
          pieceNode.textContent = PIECES[piece];
          pieceNode.setAttribute("aria-hidden", "true");
          square.appendChild(pieceNode);
        }

        if (fileIndex === 0 || rankIndex === 7) {
          const coordinate = document.createElement("span");
          coordinate.className = "square-coordinate";
          coordinate.textContent = fileIndex === 0 ? String(8 - rankIndex) : "abcdefgh"[fileIndex];
          square.appendChild(coordinate);
        }
        fragment.appendChild(square);
      }
    }

    els.chessBoard.appendChild(fragment);
    els.turnLabel.textContent = position.activeColor === "w" ? "BEYAZ SIRADA" : "SİYAH SIRADA";
  }

  function currentProfile() {
    return PROFILES[els.profileSelect.value] || PROFILES.balanced;
  }

  function currentMultiPv() {
    const value = Number(els.multiPvSelect.value);
    return Number.isInteger(value) && value >= 1 && value <= 5 ? value : 3;
  }

  function formatCompact(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    if (number >= 1000000) return (number / 1000000).toFixed(1) + "M";
    if (number >= 1000) return (number / 1000).toFixed(1) + "K";
    return String(Math.round(number));
  }

  function convertMove(move) {
    if (!move) return "Hamle bekleniyor";
    if (move === "(none)" || move === "0000") return "Yasal hamle yok";
    const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(move);
    if (!match) return move;
    return match[1] + " → " + match[2] + (match[3] ? "=" + match[3].toUpperCase() : "");
  }

  function convertPv(pv) {
    if (!pv) return "Varyasyon henüz gelmedi.";
    return pv.split(/\s+/).slice(0, 12).map(convertMove).join("  ·  ");
  }

  // Stockfish UCI scores are side-to-move relative; flip them for a consistent White POV.
  function scoreFromWhitePerspective(score) {
    const direction = currentPosition && currentPosition.activeColor === "b" ? -1 : 1;
    return score.value * direction;
  }

  function formatScore(score) {
    if (!score) return "—";
    const whiteValue = scoreFromWhitePerspective(score);
    let output;
    if (score.type === "mate") {
      const prefix = whiteValue > 0 ? "+" : whiteValue < 0 ? "−" : "";
      output = prefix + "M" + Math.abs(whiteValue);
    } else {
      const pawns = whiteValue / 100;
      output = (pawns > 0 ? "+" : "") + pawns.toFixed(2);
    }
    if (score.bound === "lowerbound") output = "≥ " + output;
    if (score.bound === "upperbound") output = "≤ " + output;
    return output;
  }

  function scoreToWhitePercent(score) {
    if (!score) return 50;
    const value = scoreFromWhitePerspective(score);
    if (score.type === "mate") {
      if (value > 0) return 99;
      if (value < 0) return 1;
      return 50;
    }
    const cp = Math.max(-1200, Math.min(1200, value));
    return 100 / (1 + Math.exp(-cp / 230));
  }

  function describeScore(score) {
    if (!score) return ["Eşit konum", "Analiz başladığında değerlendirme burada görünür."];
    const value = scoreFromWhitePerspective(score);
    if (score.type === "mate") {
      if (value > 0) return ["Beyaz mat ediyor", "Stockfish beyazın zorlayıcı bir mat dizisi bulduğunu bildiriyor."];
      if (value < 0) return ["Siyah mat ediyor", "Stockfish siyahın zorlayıcı bir mat dizisi bulduğunu bildiriyor."];
      return ["Mat konumu", "Motor mat uzaklığını sıfır olarak raporladı."];
    }
    const cp = value / 100;
    if (cp > 1.5) return ["Beyaz üstün", "Değerlendirme beyaz tarafın lehine."];
    if (cp > 0.35) return ["Beyaz hafif üstün", "Beyazın küçük bir konumsal veya maddi avantajı var."];
    if (cp < -1.5) return ["Siyah üstün", "Değerlendirme siyah tarafın lehine."];
    if (cp < -0.35) return ["Siyah hafif üstün", "Siyahın küçük bir konumsal veya maddi avantajı var."];
    return ["Dengeye yakın", "Motorun mevcut değerlendirmesi iki tarafın da yakın olduğunu gösteriyor."];
  }

  function renderEvaluation(score) {
    const percent = scoreToWhitePercent(score);
    const white = Math.round(percent);
    const black = 100 - white;
    els.whiteFill.style.height = white + "%";
    els.whitePercent.textContent = white + "%";
    els.blackPercent.textContent = black + "%";
    els.evalScore.textContent = formatScore(score);
    const description = describeScore(score);
    els.evalPerspective.textContent = description[0];
    els.evalExplainer.textContent = description[1];
  }

  function renderCandidates() {
    const candidates = Array.from(lineMap.entries()).sort((a, b) => a[0] - b[0]);
    els.lineCount.textContent = candidates.length + " / " + currentMultiPv();
    els.candidateList.replaceChildren();

    if (!candidates.length && !latestBestMove) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const icon = document.createElement("div");
      icon.className = "empty-icon";
      icon.textContent = "♟";
      const title = document.createElement("strong");
      title.textContent = "Varyasyon bekleniyor";
      const detail = document.createElement("span");
      detail.textContent = "Motor değerlendirme ürettikçe aday çizgiler burada listelenir.";
      empty.append(icon, title, detail);
      els.candidateList.appendChild(empty);
      return;
    }

    candidates.forEach(([index, item]) => {
      const card = document.createElement("article");
      card.className = "candidate-item";

      const top = document.createElement("div");
      top.className = "candidate-top";
      const rank = document.createElement("span");
      rank.className = "candidate-rank";
      rank.textContent = "ADAY " + index;
      const score = document.createElement("span");
      score.className = "candidate-score";
      score.textContent = formatScore(item.score);
      top.append(rank, score);

      const move = document.createElement("div");
      move.className = "candidate-move";
      const firstMove = item.pv && item.pv.length ? item.pv[0] : (index === 1 ? latestBestMove : null);
      move.textContent = convertMove(firstMove);

      const pv = document.createElement("div");
      pv.className = "candidate-pv";
      pv.textContent = convertPv(item.pv.join(" "));

      const depth = document.createElement("div");
      depth.className = "candidate-depth";
      depth.textContent = "DEPTH " + (item.depth || "—") + (item.seldepth ? "  ·  SELDEPTH " + item.seldepth : "");

      card.append(top, move, pv, depth);
      els.candidateList.appendChild(card);
    });

    if (!candidates.length && latestBestMove) {
      const fallback = document.createElement("article");
      fallback.className = "candidate-item";
      const top = document.createElement("div");
      top.className = "candidate-top";
      const rank = document.createElement("span");
      rank.className = "candidate-rank";
      rank.textContent = "EN İYİ HAMLE";
      const value = document.createElement("span");
      value.className = "candidate-score";
      value.textContent = "—";
      top.append(rank, value);
      const move = document.createElement("div");
      move.className = "candidate-move";
      move.textContent = convertMove(latestBestMove);
      fallback.append(top, move);
      els.candidateList.appendChild(fallback);
    }
  }

  function parseInfoLine(line) {
    if (!running || !line.startsWith("info ")) return;

    const depthMatch = /(?:^|\s)depth\s+(\d+)/.exec(line);
    const seldepthMatch = /(?:^|\s)seldepth\s+(\d+)/.exec(line);
    const multiPvMatch = /(?:^|\s)multipv\s+(\d+)/.exec(line);
    const scoreMatch = /(?:^|\s)score\s+(cp|mate)\s+(-?\d+)(?:\s+(lowerbound|upperbound))?/.exec(line);
    const pvMatch = /(?:^|\s)pv\s+(.+)$/.exec(line);
    const timeMatch = /(?:^|\s)time\s+(\d+)/.exec(line);
    const nodesMatch = /(?:^|\s)nodes\s+(\d+)/.exec(line);
    const npsMatch = /(?:^|\s)nps\s+(\d+)/.exec(line);

    if (depthMatch) {
      const depth = Number(depthMatch[1]);
      const seldepth = seldepthMatch ? Number(seldepthMatch[1]) : 0;
      const index = multiPvMatch ? Number(multiPvMatch[1]) : 1;
      const score = scoreMatch ? {
        type: scoreMatch[1],
        value: Number(scoreMatch[2]),
        bound: scoreMatch[3] || null
      } : null;
      const pv = pvMatch ? pvMatch[1].trim().split(/\s+/).filter(Boolean) : [];
      const previous = lineMap.get(index);
      if (!previous || depth >= previous.depth) {
        lineMap.set(index, { depth, seldepth, score: score || (previous && previous.score) || null, pv: pv.length ? pv : (previous ? previous.pv : []) });
      }

      if (index === 1 && score) {
        renderEvaluation(score);
        els.depthLabel.textContent = "DEPTH " + depth;
      }
      renderCandidates();
      els.metricDepth.textContent = String(depth);
      if (timeMatch) {
        const time = Number(timeMatch[1]);
        els.metricTime.textContent = (time / 1000).toFixed(1) + "s";
        const progress = Math.min(96, Math.round((time / searchBudget) * 96));
        els.progressFill.style.width = Math.max(4, progress) + "%";
      }
      if (npsMatch) els.metricNps.textContent = formatCompact(npsMatch[1]);
      else if (nodesMatch && timeMatch && Number(timeMatch[1]) > 0) {
        els.metricNps.textContent = formatCompact(Number(nodesMatch[1]) * 1000 / Number(timeMatch[1]));
      }
    }
  }

  function setOption(name, value) {
    if (worker && supportedOptions.has(name)) {
      worker.postMessage("setoption name " + name + " value " + value);
    }
  }

  function configureEngine() {
    setOption("Threads", 1);
    setOption("Hash", 16);
    setOption("UCI_LimitStrength", "false");
    setOption("Skill Level", 20);
    if (!supportedOptions.has("MultiPV")) {
      els.multiPvSelect.value = "1";
      els.multiPvSelect.disabled = true;
    }
  }

  function initEngine() {
    if (worker) return;
    setStatus("Stockfish başlatılıyor…", "loading");
    try {
      worker = new Worker(chrome.runtime.getURL("engine/stockfish.js"));
      worker.onmessage = function (event) {
        const line = event.data;
        if (typeof line !== "string") return;

        if (line.startsWith("id name ")) {
          engineName = line.slice(8).trim() || engineName;
          return;
        }
        if (line.startsWith("option name ")) {
          const optionMatch = /^option name (.+?) type /.exec(line);
          if (optionMatch) supportedOptions.add(optionMatch[1]);
          return;
        }
        if (line === "uciok") {
          clearTimeout(startupTimer);
          configureEngine();
          setStatus("Motor hazırlanıyor…", "loading");
          worker.postMessage("isready");
          return;
        }
        if (line === "readyok") {
          ready = true;
          setStatus(engineName + " hazır", "ready");
          els.analyzeBtn.disabled = false;
          if (pendingSearch) beginPendingSearch();
          return;
        }
        if (line.includes("CRITICAL ERROR")) {
          pendingSearch = null;
          running = false;
          clearTimeout(searchTimer);
          clearInterval(progressTimer);
          setStatus("Pozisyon motor tarafından reddedildi", "error");
          els.analyzeBtn.disabled = true;
          els.stopBtn.disabled = true;
          els.analysisHint.textContent = line;
          return;
        }
        if (line.startsWith("info ")) {
          parseInfoLine(line);
          return;
        }
        if (line.startsWith("bestmove ")) {
          if (ignoreBestmove > 0) {
            ignoreBestmove -= 1;
            return;
          }
          const match = /^bestmove\s+(\S+)/.exec(line);
          latestBestMove = match ? match[1] : null;
          running = false;
          clearTimeout(searchTimer);
          clearInterval(progressTimer);
          els.stopBtn.disabled = true;
          els.analyzeBtn.disabled = !ready;
          els.progressFill.style.width = "100%";
          if (latestBestMove === "(none)" || latestBestMove === "0000") {
            els.analysisHint.textContent = "Bu pozisyonda motor yasal hamle bulamadı; konum mat veya pat olabilir.";
          } else {
            els.analysisHint.textContent = "Analiz tamamlandı. En iyi hamle: " + convertMove(latestBestMove);
          }
          renderCandidates();
        }
      };

      worker.onerror = function (event) {
        clearTimeout(startupTimer);
        clearTimeout(searchTimer);
        clearInterval(progressTimer);
        ready = false;
        running = false;
        setStatus("Motor yüklenemedi", "error");
        els.analyzeBtn.disabled = true;
        els.stopBtn.disabled = true;
        els.analysisHint.textContent = "Stockfish Worker hatası. Uzantıyı yeniden yükleyip tekrar dene.";
        if (event && event.message) console.error("[Titan Chess Lab] Worker error:", event.message);
      };

      worker.postMessage("uci");
      startupTimer = setTimeout(function () {
        if (!ready) {
          setStatus("Motor yanıt vermiyor", "error");
          els.analysisHint.textContent = "Motor başlatma zaman aşımına uğradı. Tarayıcı uzantı izinlerini ve engine dosyalarını kontrol et.";
        }
      }, 20000);
    } catch (error) {
      setStatus("Motor başlatılamadı", "error");
      els.analysisHint.textContent = error && error.message ? error.message : "Stockfish Worker oluşturulamadı.";
      console.error("[Titan Chess Lab] Engine initialization failed:", error);
    }
  }

  function clearAnalysisDisplay() {
    lineMap = new Map();
    latestBestMove = null;
    renderEvaluation(null);
    renderCandidates();
    els.depthLabel.textContent = "DEPTH —";
    els.metricDepth.textContent = "—";
    els.metricTime.textContent = "—";
    els.metricNps.textContent = "—";
    els.progressFill.style.width = "0%";
  }

  function beginPendingSearch() {
    if (!pendingSearch || !ready || !worker) return;
    const request = pendingSearch;
    pendingSearch = null;
    currentPosition = request.position;
    lineMap.clear();
    latestBestMove = null;
    renderEvaluation(null);
    renderCandidates();
    running = true;
    searchStartedAt = Date.now();
    searchBudget = request.movetime;
    els.analyzeBtn.disabled = true;
    els.stopBtn.disabled = false;
    els.analysisHint.textContent = request.profileLabel + " analiz çalışıyor. Motor sonuçları geldikçe çizgiler güncellenir.";
    els.progressFill.style.width = "3%";
    worker.postMessage("position fen " + request.fen);
    worker.postMessage("go depth " + request.depth + " movetime " + request.movetime);

    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      if (!running) return;
      worker.postMessage("stop");
      ignoreBestmove += 1;
      running = false;
      els.stopBtn.disabled = true;
      els.analyzeBtn.disabled = !ready;
      els.analysisHint.textContent = "Güvenlik zaman aşımı: motor araması durduruldu.";
    }, request.movetime + 25000);

    clearInterval(progressTimer);
    progressTimer = setInterval(function () {
      if (!running) return;
      const elapsed = Date.now() - searchStartedAt;
      const width = Math.min(95, Math.max(3, Math.round((elapsed / searchBudget) * 95)));
      els.progressFill.style.width = width + "%";
    }, 180);
  }

  function requestAnalysis() {
    let position;
    try {
      position = parseFen(els.fenInput.value);
    } catch (error) {
      setFenMessage(error.message, "error");
      return;
    }

    currentPosition = position;
    renderBoard(position);
    setFenMessage("FEN biçimi ve temel taş yerleşimi doğru.", "success");
    savePreferences();

    if (!ready || !worker) {
      setFenMessage("Motor henüz hazır değil. Hazır olduğunda tekrar başlat.", "error");
      return;
    }

    if (running) {
      worker.postMessage("stop");
      ignoreBestmove += 1;
      running = false;
      clearTimeout(searchTimer);
      clearInterval(progressTimer);
    }

    clearAnalysisDisplay();
    const profile = currentProfile();
    const style = STYLE_PRESETS[els.styleSelect.value] || STYLE_PRESETS.balanced;
    const multiPv = currentMultiPv();
    if (supportedOptions.has("MultiPV")) setOption("MultiPV", multiPv);
    pendingSearch = {
      fen: els.fenInput.value.trim(),
      position,
      depth: Math.min(30, profile.depth + style.depthBonus),
      movetime: Math.round(profile.movetime * style.timeMultiplier),
      profileLabel: profile.label + " · " + els.styleSelect.options[els.styleSelect.selectedIndex].text
    };

    els.analyzeBtn.disabled = true;
    els.stopBtn.disabled = true;
    els.analysisHint.textContent = "Motor yeni analiz için hazırlanıyor…";
    worker.postMessage("isready");
  }

  function stopAnalysis() {
    pendingSearch = null;
    if (running && worker) {
      worker.postMessage("stop");
      ignoreBestmove += 1;
    }
    running = false;
    clearTimeout(searchTimer);
    clearInterval(progressTimer);
    els.stopBtn.disabled = true;
    els.analyzeBtn.disabled = !ready;
    els.analysisHint.textContent = "Analiz kullanıcı tarafından durduruldu.";
    els.progressFill.style.width = "0%";
  }

  function loadPosition() {
    try {
      const position = parseFen(els.fenInput.value);
      currentPosition = position;
      renderBoard(position);
      setFenMessage("FEN biçimi doğru · " + (position.activeColor === "w" ? "Beyaz" : "Siyah") + " oynayacak.", "success");
      savePreferences();
      return true;
    } catch (error) {
      setFenMessage(error.message, "error");
      return false;
    }
  }

  function copyFen() {
    const text = els.fenInput.value.trim();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        setFenMessage("FEN panoya kopyalandı.", "success");
      }).catch(function () {
        fallbackCopy(text);
      });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    const field = document.createElement("textarea");
    field.value = text;
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    try {
      const copied = document.execCommand("copy");
      setFenMessage(copied ? "FEN panoya kopyalandı." : "Kopyalama başarısız; FEN metnini seçip kopyala.", copied ? "success" : "error");
    } catch (error) {
      setFenMessage("Kopyalama başarısız; FEN metnini seçip kopyala.", "error");
    }
    field.remove();
  }

  function savePreferences() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
    try {
      chrome.storage.local.set({
        titanLabFen: els.fenInput.value.trim(),
        titanLabProfile: els.profileSelect.value,
        titanLabMultiPv: els.multiPvSelect.value,
        titanLabStyle: els.styleSelect.value
      });
    } catch (error) {
      console.warn("[Titan Chess Lab] Preferences could not be saved:", error);
    }
  }

  function loadPreferences() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
      loadPosition();
      return;
    }
    try {
      chrome.storage.local.get(["titanLabFen", "titanLabProfile", "titanLabMultiPv", "titanLabStyle"], function (result) {
        if (chrome.runtime && chrome.runtime.lastError) {
          loadPosition();
          return;
        }
        if (result.titanLabFen) els.fenInput.value = result.titanLabFen;
        if (result.titanLabProfile && PROFILES[result.titanLabProfile]) {
          els.profileSelect.value = result.titanLabProfile;
        }
        if (["1", "2", "3", "5"].includes(String(result.titanLabMultiPv))) {
          els.multiPvSelect.value = String(result.titanLabMultiPv);
        }
        if (result.titanLabStyle && STYLE_PRESETS[result.titanLabStyle]) {
          els.styleSelect.value = result.titanLabStyle;
        }
        updateStyleDescription();
        loadPosition();
      });
    } catch (error) {
      loadPosition();
    }
  }

  els.loadFenBtn.addEventListener("click", loadPosition);
  els.resetFenBtn.addEventListener("click", function () {
    els.fenInput.value = INITIAL_FEN;
    loadPosition();
  });
  els.copyFenBtn.addEventListener("click", copyFen);
  els.analyzeBtn.addEventListener("click", requestAnalysis);
  els.stopBtn.addEventListener("click", stopAnalysis);
  function updateStyleDescription() {
    const style = STYLE_PRESETS[els.styleSelect.value] || STYLE_PRESETS.balanced;
    els.styleDescription.textContent = style.description;
  }

  els.profileSelect.addEventListener("change", savePreferences);
  els.multiPvSelect.addEventListener("change", savePreferences);
  els.styleSelect.addEventListener("change", function () {
    const style = STYLE_PRESETS[els.styleSelect.value] || STYLE_PRESETS.balanced;
    els.multiPvSelect.value = String(style.multiPv);
    updateStyleDescription();
    savePreferences();
  });
  els.fenInput.addEventListener("keydown", function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      loadPosition();
    }
  });

  window.addEventListener("beforeunload", function () {
    clearTimeout(startupTimer);
    clearTimeout(searchTimer);
    clearInterval(progressTimer);
    if (worker) worker.terminate();
  });

  renderEvaluation(null);
  loadPreferences();
  initEngine();
})();