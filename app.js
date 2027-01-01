(function () {
  "use strict";

  const STORAGE_KEY = "toeic_10day_trainer_v1";
  const DEVICE_ID_KEY = "toeic_device_id_v1";
  const CLOUD_AUTH_KEY = "toeic_cloud_auth_v1";
  const GIST_FILENAME = "toeic-10day-progress.json";
  const DATA = window.TOEIC_DATA || { days: [], errata: [] };
  DATA.days.sort((a, b) => a.day - b.day);

  function getDeviceId() {
    try {
      let id = localStorage.getItem(DEVICE_ID_KEY);
      if (!id) {
        id = "dev_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        localStorage.setItem(DEVICE_ID_KEY, id);
      }
      return id;
    } catch (e) {
      return "dev_mem";
    }
  }
  const DEVICE_ID = getDeviceId();

  // Flattened lookup maps
  const ALL_WORDS = [];
  const WORD_MAP = {};
  const ALL_PART5 = [];
  const PART5_MAP = {};

  DATA.days.forEach((d) => {
    d.words.forEach((w) => {
      const item = Object.assign({}, w, { day: d.day, dayTitle: d.title });
      ALL_WORDS.push(item);
      WORD_MAP[w.id] = item;
    });
    d.part5.forEach((q) => {
      const item = Object.assign({}, q, { day: d.day, dayTitle: d.title });
      ALL_PART5.push(item);
      PART5_MAP[q.id] = item;
    });
  });

  function normalizeState(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    const mastered = s.mastered && typeof s.mastered === "object" ? Object.assign({}, s.mastered) : {};
    const masteredAt = s.masteredAt && typeof s.masteredAt === "object" ? Object.assign({}, s.masteredAt) : {};
    const unmasteredAt = s.unmasteredAt && typeof s.unmasteredAt === "object" ? Object.assign({}, s.unmasteredAt) : {};
    Object.keys(mastered).forEach((k) => {
      if (mastered[k] && !masteredAt[k]) masteredAt[k] = 1;
    });
    const known = s.known && typeof s.known === "object" ? Object.assign({}, s.known) : {};
    const knownAt = s.knownAt && typeof s.knownAt === "object" ? Object.assign({}, s.knownAt) : {};
    const unknownAt = s.unknownAt && typeof s.unknownAt === "object" ? Object.assign({}, s.unknownAt) : {};
    Object.keys(known).forEach((k) => {
      if (known[k] && !knownAt[k]) knownAt[k] = 1;
    });
    const mistakes = Array.isArray(s.mistakes)
      ? s.mistakes.map((m) => Object.assign({ updatedAt: 1, wrongCount: 1 }, m))
      : [];
    const clearedMistakesAt =
      s.clearedMistakesAt && typeof s.clearedMistakesAt === "object" ? Object.assign({}, s.clearedMistakesAt) : {};
    const dayModesDone =
      s.dayModesDone && typeof s.dayModesDone === "object" ? JSON.parse(JSON.stringify(s.dayModesDone)) : {};
    const deviceStats =
      s.deviceStats && typeof s.deviceStats === "object" ? JSON.parse(JSON.stringify(s.deviceStats)) : {};
    if (Object.keys(deviceStats).length === 0 && s.stats && (s.stats.answered || s.stats.correct)) {
      deviceStats[DEVICE_ID] = { answered: s.stats.answered || 0, correct: s.stats.correct || 0 };
    }
    const result = {
      mastered,
      masteredAt,
      unmasteredAt,
      known,
      knownAt,
      unknownAt,
      mistakes,
      clearedMistakesAt,
      deviceStats,
      stats: { answered: 0, correct: 0 },
      dayModesDone,
      updatedAt: s.updatedAt || 0
    };
    recomputeTotalStats(result);
    return result;
  }

  function recomputeTotalStats(st) {
    let ans = 0;
    let cor = 0;
    Object.keys(st.deviceStats || {}).forEach((dev) => {
      ans += st.deviceStats[dev].answered || 0;
      cor += st.deviceStats[dev].correct || 0;
    });
    st.stats = { answered: ans, correct: cor };
  }

  function recordAnswerStat(isCorrect) {
    state.deviceStats = state.deviceStats || {};
    state.deviceStats[DEVICE_ID] = state.deviceStats[DEVICE_ID] || { answered: 0, correct: 0 };
    state.deviceStats[DEVICE_ID].answered += 1;
    if (isCorrect) state.deviceStats[DEVICE_ID].correct += 1;
    recomputeTotalStats(state);
  }

  function setWordMastered(id, isMastered) {
    const now = Date.now();
    if (isMastered) {
      state.mastered[id] = true;
      state.masteredAt[id] = now;
    } else {
      delete state.mastered[id];
      state.unmasteredAt[id] = now;
    }
  }

  function setWordKnown(id, isKnown) {
    const now = Date.now();
    if (isKnown) {
      state.known[id] = true;
      state.knownAt[id] = now;
      state.mastered[id] = true;
      state.masteredAt[id] = now;
      const mKey = "word:" + id;
      const idx = state.mistakes.findIndex((m) => m.key === mKey);
      if (idx !== -1) {
        state.mistakes.splice(idx, 1);
        state.clearedMistakesAt[mKey] = now;
      }
    } else {
      delete state.known[id];
      state.unknownAt[id] = now;
    }
  }

  // Conflict-free bidirectional state merge (PC <-> Mobile)
  function mergeStates(localRaw, remoteRaw) {
    const a = normalizeState(localRaw);
    const b = normalizeState(remoteRaw);

    // 1. Merge mastered / unmastered by latest timestamp
    const allWordKeys = new Set([
      ...Object.keys(a.mastered),
      ...Object.keys(b.mastered),
      ...Object.keys(a.masteredAt),
      ...Object.keys(b.masteredAt),
      ...Object.keys(a.unmasteredAt),
      ...Object.keys(b.unmasteredAt)
    ]);
    const mastered = {};
    const masteredAt = {};
    const unmasteredAt = {};
    allWordKeys.forEach((k) => {
      const mAt = Math.max(a.masteredAt[k] || 0, b.masteredAt[k] || 0);
      const uAt = Math.max(a.unmasteredAt[k] || 0, b.unmasteredAt[k] || 0);
      if (mAt > 0) masteredAt[k] = mAt;
      if (uAt > 0) unmasteredAt[k] = uAt;
      if (mAt > uAt) mastered[k] = true;
    });

    // 1.5 Merge known / unknown words by latest timestamp
    const allKnownKeys = new Set([
      ...Object.keys(a.known),
      ...Object.keys(b.known),
      ...Object.keys(a.knownAt),
      ...Object.keys(b.knownAt),
      ...Object.keys(a.unknownAt),
      ...Object.keys(b.unknownAt)
    ]);
    const known = {};
    const knownAt = {};
    const unknownAt = {};
    allKnownKeys.forEach((k) => {
      const kAt = Math.max(a.knownAt[k] || 0, b.knownAt[k] || 0);
      const ukAt = Math.max(a.unknownAt[k] || 0, b.unknownAt[k] || 0);
      if (kAt > 0) knownAt[k] = kAt;
      if (ukAt > 0) unknownAt[k] = ukAt;
      if (kAt > ukAt) known[k] = true;
    });

    // 2. Merge mistakes & explicit removals by timestamp
    const clearedMistakesAt = Object.assign({}, a.clearedMistakesAt);
    Object.keys(b.clearedMistakesAt).forEach((k) => {
      clearedMistakesAt[k] = Math.max(clearedMistakesAt[k] || 0, b.clearedMistakesAt[k] || 0);
    });
    const mMap = {};
    a.mistakes.concat(b.mistakes).forEach((m) => {
      const prev = mMap[m.key];
      if (!prev) {
        mMap[m.key] = Object.assign({}, m);
      } else {
        mMap[m.key] = Object.assign({}, prev, m, {
          wrongCount: Math.max(prev.wrongCount || 1, m.wrongCount || 1),
          updatedAt: Math.max(prev.updatedAt || 1, m.updatedAt || 1)
        });
      }
    });
    const mistakes = Object.values(mMap)
      .filter((m) => (clearedMistakesAt[m.key] || 0) < (m.updatedAt || 1))
      .sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));

    // 3. Merge per-device stats without double counting
    const deviceStats = JSON.parse(JSON.stringify(a.deviceStats));
    Object.keys(b.deviceStats).forEach((dev) => {
      if (!deviceStats[dev]) {
        deviceStats[dev] = Object.assign({}, b.deviceStats[dev]);
      } else {
        deviceStats[dev] = {
          answered: Math.max(deviceStats[dev].answered || 0, b.deviceStats[dev].answered || 0),
          correct: Math.max(deviceStats[dev].correct || 0, b.deviceStats[dev].correct || 0)
        };
      }
    });

    // 4. Merge dayModesDone
    const dayModesDone = JSON.parse(JSON.stringify(a.dayModesDone));
    Object.keys(b.dayModesDone).forEach((d) => {
      dayModesDone[d] = Object.assign({}, dayModesDone[d] || {}, b.dayModesDone[d]);
    });

    const merged = {
      mastered,
      masteredAt,
      unmasteredAt,
      known,
      knownAt,
      unknownAt,
      mistakes,
      clearedMistakesAt,
      deviceStats,
      stats: { answered: 0, correct: 0 },
      dayModesDone,
      updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0)
    };
    recomputeTotalStats(merged);
    return merged;
  }

  // Persistent State
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return normalizeState({});
      return normalizeState(JSON.parse(raw));
    } catch (e) {
      return normalizeState({});
    }
  }

  let state = loadState();
  let lanSyncEnabled = false;
  let cloudAuth = loadCloudAuth();
  let syncTimer = null;

  function loadCloudAuth() {
    try {
      const raw = localStorage.getItem(CLOUD_AUTH_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveCloudAuth(auth) {
    cloudAuth = auth;
    try {
      if (auth) localStorage.setItem(CLOUD_AUTH_KEY, JSON.stringify(auth));
      else localStorage.removeItem(CLOUD_AUTH_KEY);
    } catch (e) {}
    renderSyncUi();
  }

  function setSyncIndicator(status, label) {
    const dot = $("#sync-dot");
    const txt = $("#sync-status-text");
    if (dot) {
      dot.className = "sync-dot" + (status ? " " + status : "");
    }
    if (txt && label) txt.textContent = label;
  }

  function saveState(skipRemotePush) {
    state.updatedAt = Date.now();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // ignore storage quota errors
    }
    updateTopStats();
    if (!skipRemotePush && (lanSyncEnabled || (cloudAuth && cloudAuth.token && cloudAuth.gistId))) {
      scheduleRemoteSync();
    }
  }

  // Runtime Quiz State
  let selectedMode = "mc_en2cn";
  let selectedCount = 15;
  let activeQuiz = null; // { questions, index, correct, wrong, wrongItems, mode, scope, isMistakeSession, answeredCurrent, hintLevel }
  let autoAdvanceTimer = null;

  function clearAutoAdvance() {
    if (autoAdvanceTimer) {
      clearTimeout(autoAdvanceTimer);
      autoAdvanceTimer = null;
    }
  }

  // DOM helpers
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function showToast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  // Speech Synthesis (US/UK Pronunciation & Dictation)
  function speak(text, customRate) {
    if (!("speechSynthesis" in window)) {
      showToast("当前浏览器不支持语音合成，请使用 Chrome / Edge");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const accent = ($("#voice-accent") && $("#voice-accent").value) || "en-US";
    const rate = customRate || parseFloat(($("#voice-rate") && $("#voice-rate").value) || "0.95");
    utter.lang = accent;
    utter.rate = rate;

    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) => v.lang === accent) || voices.find((v) => v.lang.startsWith("en"));
    if (match) utter.voice = match;

    window.speechSynthesis.speak(utter);
  }

  function speakOnceThen(text, onDone) {
    clearAutoAdvance();
    let finished = false;
    let fallbackTimer = null;

    function complete() {
      if (finished) return;
      finished = true;
      clearTimeout(fallbackTimer);
      clearAutoAdvance();
      onDone();
    }

    if (!("speechSynthesis" in window)) {
      autoAdvanceTimer = setTimeout(complete, 1600);
      return;
    }

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const accent = ($("#voice-accent") && $("#voice-accent").value) || "en-US";
    const rate = parseFloat(($("#voice-rate") && $("#voice-rate").value) || "0.95");
    utter.lang = accent;
    utter.rate = rate;

    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) => v.lang === accent) || voices.find((v) => v.lang.startsWith("en"));
    if (match) utter.voice = match;

    utter.onend = () => {
      if (finished) return;
      clearTimeout(fallbackTimer);
      autoAdvanceTimer = setTimeout(complete, 450);
    };
    utter.onerror = () => {
      if (finished) return;
      clearTimeout(fallbackTimer);
      autoAdvanceTimer = setTimeout(complete, 1200);
    };

    // Safety fallback in case a mobile WebView fails to fire onend
    const estMs = Math.min(5500, Math.max(2400, text.length * 160 + 1500));
    fallbackTimer = setTimeout(complete, estMs);

    try {
      window.speechSynthesis.speak(utter);
    } catch (e) {
      clearTimeout(fallbackTimer);
      autoAdvanceTimer = setTimeout(complete, 1500);
    }
  }

  // Navigation
  function switchView(viewName) {
    $$(".nav-tab, .bnav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    $$(".view").forEach((sec) => {
      sec.classList.toggle("active", sec.id === "view-" + viewName);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (viewName === "dashboard") renderDashboard();
    if (viewName === "study") renderStudyList();
    if (viewName === "mistakes") renderMistakes();
    if (viewName === "known") renderKnownList();
    if (viewName === "errata") renderErrata();
  }

  function updateTopStats() {
    const masteredCount = Object.keys(state.mastered).filter((k) => WORD_MAP[k]).length;
    const knownCount = Object.keys(state.known).filter((k) => WORD_MAP[k]).length;
    $("#stat-mastered").textContent = masteredCount;
    $("#stat-total").textContent = ALL_WORDS.length;
    $("#stat-mistakes").textContent = state.mistakes.length;
    $("#nav-mistake-badge").textContent = state.mistakes.length;
    const navKnown = $("#nav-known-badge");
    if (navKnown) navKnown.textContent = knownCount;
    const bBadge = $("#bnav-mistake-badge");
    if (bBadge) {
      bBadge.textContent = state.mistakes.length > 99 ? "99+" : state.mistakes.length;
      bBadge.classList.toggle("hidden", state.mistakes.length === 0);
    }
  }

  // Populate Day selectors
  function initSelectors() {
    const studySel = $("#study-day-select");
    const quizSel = $("#quiz-scope");
    studySel.innerHTML = "";
    quizSel.innerHTML = "";

    const allOpt = document.createElement("option");
    allOpt.value = "all";
    allOpt.textContent = `全 10 天综合题库（${ALL_WORDS.length} 词 / ${ALL_PART5.length} 道 Part 5）`;
    quizSel.appendChild(allOpt);

    DATA.days.forEach((d) => {
      const opt1 = document.createElement("option");
      opt1.value = String(d.day);
      opt1.textContent = `Day ${d.day} · ${d.title}（${d.words.length}词）`;
      studySel.appendChild(opt1);

      const opt2 = document.createElement("option");
      opt2.value = String(d.day);
      opt2.textContent = `Day ${d.day} · ${d.title}（${d.words.length}词 / ${d.part5.length}题）`;
      quizSel.appendChild(opt2);
    });
    quizSel.value = "1";
  }

  // VIEW 1: DASHBOARD
  function renderDashboard() {
    const masteredCount = Object.keys(state.mastered).filter((k) => WORD_MAP[k]).length;
    const totalWords = ALL_WORDS.length || 1;
    const pct = Math.round((masteredCount / totalWords) * 100);

    $("#overall-pct").textContent = pct + "%";
    const circumference = 2 * Math.PI * 56;
    const offset = circumference * (1 - pct / 100);
    $("#overall-ring").style.strokeDashoffset = offset.toFixed(1);

    let doneDays = 0;
    const grid = $("#days-grid");
    grid.innerHTML = "";

    DATA.days.forEach((d) => {
      const dayMastered = d.words.filter((w) => state.mastered[w.id]).length;
      const dayPct = Math.round((dayMastered / d.words.length) * 100);
      const modesDone = Object.keys(state.dayModesDone[d.day] || {}).length;
      if (dayPct >= 70 || modesDone >= 3) doneDays++;

      const card = document.createElement("div");
      card.className = "day-card";
      card.innerHTML = `
        <div class="day-card-top">
          <span class="day-num">Day ${d.day}</span>
          <span class="day-pages">${escapeHtml(d.pages)}</span>
        </div>
        <h4>${escapeHtml(d.title)}</h4>
        <p class="day-desc">${escapeHtml(d.focus)}</p>
        <div class="day-bar"><div class="day-bar-fill" style="width:${dayPct}%"></div></div>
        <div class="day-meta-row">
          <span>词汇掌握 ${dayMastered}/${d.words.length}（${dayPct}%）</span>
          <span>Part 5: ${d.part5.length}题</span>
        </div>
        <div class="day-card-actions">
          <button class="btn btn-ghost btn-sm" data-act="study" data-day="${d.day}">📖 看词表</button>
          <button class="btn btn-primary btn-sm" data-act="quiz" data-day="${d.day}">🎯 去刷题</button>
        </div>
      `;
      grid.appendChild(card);
    });

    $("#metric-done-days").textContent = `${doneDays}/10`;
    $("#metric-answered").textContent = state.stats.answered;
    const acc = state.stats.answered ? Math.round((state.stats.correct / state.stats.answered) * 100) : 0;
    $("#metric-accuracy").textContent = acc + "%";

    grid.querySelectorAll("button[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const day = btn.dataset.day;
        if (btn.dataset.act === "study") {
          $("#study-day-select").value = day;
          switchView("study");
        } else {
          $("#quiz-scope").value = day;
          showQuizSetup();
          switchView("quiz");
        }
      });
    });
  }

  // VIEW 2: STUDY WORD LIST
  function renderStudyList() {
    const dayNum = parseInt($("#study-day-select").value || "1", 10);
    const dayObj = DATA.days.find((d) => d.day === dayNum) || DATA.days[0];
    const keyword = ($("#study-search").value || "").trim().toLowerCase();
    const hideCn = $("#toggle-hide-cn").checked;
    const onlyUnmastered = $("#toggle-only-unmastered").checked;

    const masteredInDay = dayObj.words.filter((w) => state.mastered[w.id]).length;
    $("#study-day-banner").innerHTML = `
      <div>
        <strong>Day ${dayObj.day}：${escapeHtml(dayObj.title)}</strong>
        <span class="muted" style="margin-left:10px;">${escapeHtml(dayObj.pages)}</span>
        <div class="muted" style="margin-top:4px;">${escapeHtml(dayObj.focus)}</div>
      </div>
      <div style="font-weight:700;color:var(--primary);">已掌握 ${masteredInDay} / ${dayObj.words.length}</div>
    `;

    const filtered = dayObj.words.filter((w) => {
      if (onlyUnmastered && state.mastered[w.id]) return false;
      if (!keyword) return true;
      return (
        w.en.toLowerCase().includes(keyword) ||
        w.cn.toLowerCase().includes(keyword) ||
        (w.tip && w.tip.toLowerCase().includes(keyword))
      );
    });

    const container = $("#vocab-grid");
    if (!filtered.length) {
      container.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">没有匹配的词条（或本日词汇已全部掌握 🎉）</div>`;
      return;
    }

    container.innerHTML = "";
    filtered.forEach((w) => {
      const isDone = !!state.mastered[w.id];
      const card = document.createElement("div");
      card.className = "vocab-card" + (isDone ? " mastered" : "");
      card.innerHTML = `
        <div class="vocab-head">
          <div>
            <span class="vocab-word">${escapeHtml(w.en)}</span>
            <span class="vocab-pos">${escapeHtml(w.pos)}</span>
          </div>
          <div class="vocab-btns">
            <button class="icon-btn" data-speak="${escapeHtml(w.en)}" title="朗读发音">🔊</button>
            <button class="icon-btn ${isDone ? "done" : ""}" data-master="${w.id}" title="标记已掌握">
              ${isDone ? "✓ 已掌握" : "○ 未掌握"}
            </button>
          </div>
        </div>
        <div class="vocab-cn ${hideCn ? "blurred" : ""}" title="${hideCn ? "悬停查看释义" : ""}">${escapeHtml(w.cn)}</div>
        ${w.errata ? `<div><span class="errata-tag">⚠️ 勘误修正：${escapeHtml(w.errata)}</span></div>` : ""}
        <div class="vocab-tip">💡 ${escapeHtml(w.tip)}</div>
      `;
      container.appendChild(card);
    });

    container.querySelectorAll("[data-speak]").forEach((btn) => {
      btn.addEventListener("click", () => speak(btn.dataset.speak));
    });
    container.querySelectorAll(".vocab-cn.blurred").forEach((el) => {
      el.addEventListener("click", () => el.classList.toggle("revealed"));
    });
    container.querySelectorAll("[data-master]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.master;
        setWordMastered(id, !state.mastered[id]);
        saveState();
        renderStudyList();
      });
    });
  }

  // VIEW 3: QUIZ ENGINE
  function showQuizSetup() {
    clearAutoAdvance();
    $("#quiz-setup").classList.remove("hidden");
    $("#quiz-runner").classList.add("hidden");
    $("#quiz-summary").classList.add("hidden");
    activeQuiz = null;
  }

  function pickWordDistractors(targetWord, pool, field) {
    const sameDay = pool.filter((w) => w.id !== targetWord.id && w.day === targetWord.day);
    const others = ALL_WORDS.filter((w) => w.id !== targetWord.id && w.day !== targetWord.day);
    const candidates = shuffle(sameDay).concat(shuffle(others));
    const chosen = [];
    const seen = new Set([targetWord[field]]);
    for (const c of candidates) {
      if (!seen.has(c[field])) {
        seen.add(c[field]);
        chosen.push(c[field]);
        if (chosen.length === 3) break;
      }
    }
    return chosen;
  }

  function buildWordQuestion(word, mode, pool) {
    if (mode === "mc_en2cn") {
      const distractors = pickWordDistractors(word, pool, "cn");
      const options = shuffle([word.cn].concat(distractors));
      return {
        kind: "mc_en2cn",
        refKind: "word",
        refId: word.id,
        day: word.day,
        word,
        options,
        answerIndex: options.indexOf(word.cn)
      };
    }
    if (mode === "mc_cn2en") {
      const distractors = pickWordDistractors(word, pool, "en");
      const options = shuffle([word.en].concat(distractors));
      return {
        kind: "mc_cn2en",
        refKind: "word",
        refId: word.id,
        day: word.day,
        word,
        options,
        answerIndex: options.indexOf(word.en)
      };
    }
    // spelling or dictation
    return {
      kind: mode,
      refKind: "word",
      refId: word.id,
      day: word.day,
      word
    };
  }

  function buildPart5Question(p5) {
    const indexed = p5.options.map((text, idx) => ({ text, isCorrect: idx === p5.answer }));
    const shuffled = shuffle(indexed);
    return {
      kind: "part5",
      refKind: "part5",
      refId: p5.id,
      day: p5.day,
      p5,
      options: shuffled.map((o) => o.text),
      answerIndex: shuffled.findIndex((o) => o.isCorrect)
    };
  }

  function startQuiz(customQuestions, meta) {
    if (!customQuestions.length) {
      showToast("当前范围没有可刷的题目！");
      return;
    }
    activeQuiz = {
      questions: customQuestions,
      index: 0,
      correct: 0,
      wrong: 0,
      wrongItems: [],
      mode: meta.mode,
      scope: meta.scope,
      isMistakeSession: !!meta.isMistakeSession,
      mistakeMode: meta.mistakeMode || "mc_en2cn",
      answeredCurrent: false,
      hintLevel: 0
    };
    $("#quiz-setup").classList.add("hidden");
    $("#quiz-summary").classList.add("hidden");
    $("#quiz-runner").classList.remove("hidden");
    renderCurrentQuestion();
  }

  function launchConfiguredQuiz() {
    const scope = $("#quiz-scope").value;
    const rawWordPool = scope === "all" ? ALL_WORDS : ALL_WORDS.filter((w) => String(w.day) === scope);
    const wordPool = rawWordPool.filter((w) => !state.known[w.id]);
    const p5Pool = scope === "all" ? ALL_PART5 : ALL_PART5.filter((q) => String(q.day) === scope);
    const count = selectedCount;
    let questions = [];

    if (selectedMode !== "part5" && selectedMode !== "mixed" && wordPool.length === 0) {
      showToast("🎉 本范围词汇已全部加入熟词本！可在「熟词本」中移出后再刷。");
      return;
    }

    if (selectedMode === "part5") {
      const picked = shuffle(p5Pool).slice(0, Math.min(count, p5Pool.length));
      questions = picked.map((q) => buildPart5Question(q));
    } else if (selectedMode === "mixed") {
      const total = Math.min(count, wordPool.length + p5Pool.length);
      const p5Count = Math.min(p5Pool.length, Math.max(3, Math.round(total * 0.35)));
      const remain = Math.max(0, total - p5Count);
      const pickedP5 = shuffle(p5Pool).slice(0, p5Count).map((q) => buildPart5Question(q));
      const pickedWords = shuffle(wordPool).slice(0, remain);
      const modesCycle = ["mc_en2cn", "mc_cn2en", "spelling", "dictation"];
      const wordQs = pickedWords.map((w, i) => buildWordQuestion(w, modesCycle[i % modesCycle.length], rawWordPool));
      questions = shuffle(pickedP5.concat(wordQs));
    } else {
      const picked = shuffle(wordPool).slice(0, Math.min(count, wordPool.length));
      questions = picked.map((w) => buildWordQuestion(w, selectedMode, rawWordPool));
    }

    startQuiz(questions, { mode: selectedMode, scope, isMistakeSession: false });
  }

  function recordMistake(q) {
    const key = q.refKind + ":" + q.refId;
    const now = Date.now();
    const existing = state.mistakes.find((m) => m.key === key);
    if (existing) {
      existing.wrongCount += 1;
      existing.updatedAt = now;
    } else {
      state.mistakes.unshift({ key, kind: q.refKind, id: q.refId, day: q.day, wrongCount: 1, updatedAt: now });
    }
    saveState();
  }

  function clearMistakeIfPresent(q) {
    const key = q.refKind + ":" + q.refId;
    const idx = state.mistakes.findIndex((m) => m.key === key);
    if (idx !== -1) {
      state.mistakes.splice(idx, 1);
      state.clearedMistakesAt[key] = Date.now();
    }
  }

  function normalizeText(str) {
    return str
      .trim()
      .toLowerCase()
      .replace(/['’]/g, "'")
      .replace(/[-]+/g, " ")
      .replace(/\s+/g, " ");
  }

  function makeHintMask(target, level) {
    const chars = target.split("");
    let revealed = 0;
    return chars
      .map((ch, idx) => {
        if (ch === " " || ch === "-") return ch === " " ? " / " : "-";
        if (idx === 0 || (level >= 2 && idx === chars.length - 1) || (level >= 3 && idx % 2 === 0)) {
          revealed++;
          return ch;
        }
        return "_";
      })
      .join(" ");
  }

  function renderCurrentQuestion() {
    const q = activeQuiz.questions[activeQuiz.index];
    activeQuiz.answeredCurrent = false;
    activeQuiz.hintLevel = 0;

    const total = activeQuiz.questions.length;
    $("#quiz-counter").textContent = `${activeQuiz.index + 1} / ${total}`;
    $("#quiz-progress-fill").style.width = `${((activeQuiz.index) / total) * 100}%`;
    $("#live-correct").textContent = activeQuiz.correct;
    $("#live-wrong").textContent = activeQuiz.wrong;

    const card = $("#question-card");
    const keys = ["A", "B", "C", "D"];

    if (q.kind === "mc_en2cn") {
      card.innerHTML = `
        <div class="q-meta">
          <span class="q-type-tag">🔤 英译中单选 · Day ${q.day}</span>
          <div class="q-meta-actions">
            <button class="btn btn-known btn-sm" id="btn-mark-known" title="加入熟词本，下次刷题不再出现">✅ 熟词</button>
            <button class="btn btn-ghost btn-sm" id="btn-q-speak">🔊 朗读单词</button>
          </div>
        </div>
        <div class="q-prompt">${escapeHtml(q.word.en)} <span class="vocab-pos">${escapeHtml(q.word.pos)}</span></div>
        <div class="q-sub">请选择该词/短语在托业考试中最准确的中文释义（可用键盘 A–D 或 1–4 快捷选择）</div>
        <div class="options-list">
          ${q.options
            .map(
              (opt, idx) => `
            <button class="option-btn" data-idx="${idx}">
              <span class="opt-key">${keys[idx]}</span>
              <span>${escapeHtml(opt)}</span>
            </button>`
            )
            .join("")}
          <button class="btn-dont-know" id="btn-dont-know">🤷 不认识这个词（加入错题本并跳下一题）</button>
        </div>
        <div id="q-feedback"></div>
        <div class="q-footer">
          <span class="muted">快捷键：A/B/C/D 选择，X 或 5 不认识，Enter 下一题</span>
          <button class="btn btn-primary hidden" id="btn-next-q">下一题 →</button>
        </div>
      `;
      $("#btn-mark-known").addEventListener("click", () => handleMarkKnown(q));
      $("#btn-q-speak").addEventListener("click", () => speak(q.word.en));
      $("#btn-dont-know").addEventListener("click", () => handleDontKnow(q));
      bindOptionClicks(q);
    } else if (q.kind === "mc_cn2en") {
      card.innerHTML = `
        <div class="q-meta">
          <span class="q-type-tag">🔁 中译英单选 · Day ${q.day}</span>
          <div class="q-meta-actions">
            <button class="btn btn-known btn-sm" id="btn-mark-known" title="加入熟词本，下次刷题不再出现">✅ 熟词</button>
            <span class="muted">词性：${escapeHtml(q.word.pos)}</span>
          </div>
        </div>
        <div class="q-prompt">${escapeHtml(q.word.cn)}</div>
        <div class="q-sub">请选择对应的托业高频英文表达</div>
        <div class="options-list">
          ${q.options
            .map(
              (opt, idx) => `
            <button class="option-btn" data-idx="${idx}">
              <span class="opt-key">${keys[idx]}</span>
              <span>${escapeHtml(opt)}</span>
            </button>`
            )
            .join("")}
          <button class="btn-dont-know" id="btn-dont-know">🤷 不认识这个词（加入错题本并跳下一题）</button>
        </div>
        <div id="q-feedback"></div>
        <div class="q-footer">
          <span class="muted">快捷键：A/B/C/D 选择，X 或 5 不认识，Enter 下一题</span>
          <button class="btn btn-primary hidden" id="btn-next-q">下一题 →</button>
        </div>
      `;
      $("#btn-mark-known").addEventListener("click", () => handleMarkKnown(q));
      $("#btn-dont-know").addEventListener("click", () => handleDontKnow(q));
      bindOptionClicks(q);
    } else if (q.kind === "part5") {
      const sentenceHtml = escapeHtml(q.p5.sentence).replace(
        "_______",
        `<span class="blank-slot" id="blank-slot">_______</span>`
      );
      card.innerHTML = `
        <div class="q-meta">
          <span class="q-type-tag">💼 托业 Part 5 商务语境填空 · Day ${q.day}</span>
          <span class="errata-tag">考点：${escapeHtml(q.p5.tag)}</span>
        </div>
        <div class="q-sentence">${sentenceHtml}</div>
        <div class="options-list">
          ${q.options
            .map(
              (opt, idx) => `
            <button class="option-btn" data-idx="${idx}">
              <span class="opt-key">${keys[idx]}</span>
              <span>${escapeHtml(opt)}</span>
            </button>`
            )
            .join("")}
        </div>
        <div id="q-feedback"></div>
        <div class="q-footer">
          <button class="btn btn-ghost btn-sm hidden" id="btn-read-sentence">🔊 朗读完整例句</button>
          <button class="btn btn-primary hidden" id="btn-next-q">下一题 →</button>
        </div>
      `;
      bindOptionClicks(q);
    } else {
      // spelling or dictation
      const isDictation = q.kind === "dictation";
      const wordCount = q.word.en.trim().split(/\s+/).length;
      const lenTip = wordCount > 1 ? `${wordCount} 个词（共 ${q.word.en.length} 字符）` : `${q.word.en.length} 个字母`;
      card.innerHTML = `
        <div class="q-meta">
          <span class="q-type-tag">${isDictation ? "🎧 听写盲拼模式" : "⌨️ 拼写默写模式"} · Day ${q.day}</span>
          <div class="q-meta-actions">
            <button class="btn btn-known btn-sm" id="btn-mark-known" title="加入熟词本，下次刷题不再出现">✅ 熟词</button>
            <span class="muted">词性：${escapeHtml(q.word.pos)} · ${lenTip}</span>
          </div>
        </div>
        <div class="audio-hero">
          <button class="audio-play-big" id="btn-spell-play">🔊 播放发音</button>
          <button class="btn btn-ghost btn-sm" id="btn-spell-slow">🐢 0.75x 慢速</button>
          ${
            isDictation
              ? `<button class="btn btn-ghost btn-sm" id="btn-peek-cn">👁️ 偷看中文释义</button>`
              : ""
          }
          <span class="muted" id="dictation-cn-box" style="${isDictation ? "display:none;" : ""}font-weight:700;color:var(--text);font-size:17px;">
            ${escapeHtml(q.word.cn)}
          </span>
        </div>
        <div id="spell-hint-wrap"></div>
        <form class="spell-form" id="spell-form" autocomplete="off">
          <input type="text" class="spell-input" id="spell-input" placeholder="输入英文单词或短语..." autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="done" autofocus />
          <button type="submit" class="btn btn-primary" id="btn-spell-check">检查答案</button>
        </form>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-spell-hint">💡 字母提示</button>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-spell-reveal">🏳️ 不会，看答案</button>
        </div>
        <div id="q-feedback"></div>
        <div class="q-footer">
          <span class="muted">提示：连字符可用空格替代；Enter 提交 / 切下一题</span>
          <button class="btn btn-primary hidden" id="btn-next-q">下一题 →</button>
        </div>
      `;

      $("#btn-mark-known").addEventListener("click", () => handleMarkKnown(q));
      $("#btn-spell-play").addEventListener("click", () => speak(q.word.en));
      $("#btn-spell-slow").addEventListener("click", () => speak(q.word.en, 0.75));
      if (isDictation) {
        $("#btn-peek-cn").addEventListener("click", () => {
          $("#dictation-cn-box").style.display = "inline";
        });
        setTimeout(() => speak(q.word.en), 220);
      }

      $("#btn-spell-hint").addEventListener("click", () => {
        if (activeQuiz.answeredCurrent) return;
        activeQuiz.hintLevel = Math.min(3, activeQuiz.hintLevel + 1);
        $("#spell-hint-wrap").innerHTML = `<div class="hint-box">${escapeHtml(makeHintMask(q.word.en, activeQuiz.hintLevel))}</div>`;
        $("#spell-input").focus();
      });

      $("#btn-spell-reveal").addEventListener("click", () => {
        if (activeQuiz.answeredCurrent) return;
        handleSpellingSubmit(q, "", true);
      });

      $("#spell-form").addEventListener("submit", (e) => {
        e.preventDefault();
        if (activeQuiz.answeredCurrent) {
          goNextQuestion();
          return;
        }
        handleSpellingSubmit(q, $("#spell-input").value, false);
      });

      setTimeout(() => {
        const inp = $("#spell-input");
        if (inp) inp.focus();
      }, 60);
    }
  }

  function bindOptionClicks(q) {
    $$("#question-card .option-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (activeQuiz.answeredCurrent) return;
        handleMultipleChoiceAnswer(q, parseInt(btn.dataset.idx, 10));
      });
    });
  }

  function handleMarkKnown(q) {
    if (!q || !q.word) return;
    setWordKnown(q.word.id, true);
    const wasAnswered = activeQuiz.answeredCurrent;
    if (!wasAnswered) {
      activeQuiz.answeredCurrent = true;
      recordAnswerStat(true);
      activeQuiz.correct += 1;
    }
    saveState();
    showToast(`✅ 已加入熟词本：${q.word.en}（下次刷题不再出现）`);
    if (!wasAnswered) {
      goNextQuestion();
    } else {
      const mkBtn = $("#btn-mark-known");
      if (mkBtn) {
        mkBtn.disabled = true;
        mkBtn.textContent = "✓ 已入熟词本";
      }
    }
  }

  function handleDontKnow(q) {
    if (activeQuiz.answeredCurrent) return;
    activeQuiz.answeredCurrent = true;
    recordAnswerStat(false);
    activeQuiz.wrong += 1;
    activeQuiz.wrongItems.push(q);
    recordMistake(q);
    saveState();

    const dkBtn = $("#btn-dont-know");
    if (dkBtn) dkBtn.disabled = true;

    $$("#question-card .option-btn").forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === q.answerIndex) btn.classList.add("correct");
    });

    $("#live-correct").textContent = activeQuiz.correct;
    $("#live-wrong").textContent = activeQuiz.wrong;

    $("#q-feedback").innerHTML = `
      <div class="feedback-box bad">
        <div class="feedback-title">📌 已加入错题本 · 正在朗读，读完自动跳下一题...</div>
        <div><strong>${escapeHtml(q.word.en)}</strong> (${escapeHtml(q.word.pos)}) — ${escapeHtml(q.word.cn)}</div>
        <div style="margin-top:5px;">💡 ${escapeHtml(q.word.tip)}</div>
        ${q.word.errata ? `<div style="margin-top:5px;">⚠️ 勘误提示：${escapeHtml(q.word.errata)}</div>` : ""}
      </div>
    `;

    const nextBtn = $("#btn-next-q");
    nextBtn.classList.remove("hidden");
    nextBtn.textContent = activeQuiz.index + 1 === activeQuiz.questions.length ? "立即看总结 →" : "立即下一题 →";
    nextBtn.onclick = goNextQuestion;

    const stepQuiz = activeQuiz;
    const stepIdx = activeQuiz.index;
    speakOnceThen(q.word.en, () => {
      if (activeQuiz === stepQuiz && activeQuiz.index === stepIdx) {
        goNextQuestion();
      }
    });
  }

  function handleMultipleChoiceAnswer(q, chosenIdx) {
    activeQuiz.answeredCurrent = true;
    const isCorrect = chosenIdx === q.answerIndex;
    recordAnswerStat(isCorrect);

    const dkBtn = $("#btn-dont-know");
    if (dkBtn) dkBtn.disabled = true;

    $$("#question-card .option-btn").forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === q.answerIndex) btn.classList.add("correct");
      else if (idx === chosenIdx && !isCorrect) btn.classList.add("wrong");
    });

    if (isCorrect) {
      activeQuiz.correct += 1;
      if (q.refKind === "word") setWordMastered(q.refId, true);
      if (activeQuiz.isMistakeSession) clearMistakeIfPresent(q);
    } else {
      activeQuiz.wrong += 1;
      activeQuiz.wrongItems.push(q);
      recordMistake(q);
    }
    saveState();

    $("#live-correct").textContent = activeQuiz.correct;
    $("#live-wrong").textContent = activeQuiz.wrong;

    const fb = $("#q-feedback");
    if (q.kind === "part5") {
      const rightText = q.options[q.answerIndex];
      const slot = $("#blank-slot");
      if (slot) slot.textContent = rightText;
      fb.innerHTML = `
        <div class="feedback-box ${isCorrect ? "ok" : "bad"}">
          <div class="feedback-title">${isCorrect ? "✅ 回答正确！" : "❌ 答错了，正确答案是：" + escapeHtml(rightText)}</div>
          <div><strong>解析：</strong>${escapeHtml(q.p5.explain)}</div>
          <div style="margin-top:6px;"><strong>译文：</strong>${escapeHtml(q.p5.translation)}</div>
        </div>
      `;
      const readBtn = $("#btn-read-sentence");
      if (readBtn) {
        readBtn.classList.remove("hidden");
        const fullSentence = q.p5.sentence.replace("_______", rightText);
        readBtn.addEventListener("click", () => speak(fullSentence));
      }
    } else {
      fb.innerHTML = `
        <div class="feedback-box ${isCorrect ? "ok" : "bad"}">
          <div class="feedback-title">${isCorrect ? "✅ 回答正确！" : "❌ 答错了！"}</div>
          <div><strong>${escapeHtml(q.word.en)}</strong> (${escapeHtml(q.word.pos)}) — ${escapeHtml(q.word.cn)}</div>
          <div style="margin-top:5px;">💡 ${escapeHtml(q.word.tip)}</div>
          ${q.word.errata ? `<div style="margin-top:5px;">⚠️ 勘误提示：${escapeHtml(q.word.errata)}</div>` : ""}
        </div>
      `;
      speak(q.word.en);
    }

    const nextBtn = $("#btn-next-q");
    nextBtn.classList.remove("hidden");
    nextBtn.textContent = activeQuiz.index + 1 === activeQuiz.questions.length ? "查看成绩总结 →" : "下一题 →";
    nextBtn.onclick = goNextQuestion;
  }

  function handleSpellingSubmit(q, rawInput, gaveUp) {
    activeQuiz.answeredCurrent = true;
    const isCorrect = !gaveUp && normalizeText(rawInput) === normalizeText(q.word.en);
    const inp = $("#spell-input");
    inp.disabled = true;
    $("#btn-spell-check").disabled = true;
    $("#dictation-cn-box").style.display = "inline";

    recordAnswerStat(isCorrect);
    if (isCorrect) {
      inp.classList.add("is-correct");
      activeQuiz.correct += 1;
      setWordMastered(q.refId, true);
      if (activeQuiz.isMistakeSession) clearMistakeIfPresent(q);
    } else {
      inp.classList.add("is-wrong");
      activeQuiz.wrong += 1;
      activeQuiz.wrongItems.push(q);
      recordMistake(q);
    }
    saveState();

    $("#live-correct").textContent = activeQuiz.correct;
    $("#live-wrong").textContent = activeQuiz.wrong;

    $("#q-feedback").innerHTML = `
      <div class="feedback-box ${isCorrect ? "ok" : "bad"}">
        <div class="feedback-title">${
          isCorrect ? "✅ 拼写完全正确！" : `❌ 正确拼写：${escapeHtml(q.word.en)}`
        }</div>
        <div><strong>释义：</strong>(${escapeHtml(q.word.pos)}) ${escapeHtml(q.word.cn)}</div>
        <div style="margin-top:5px;">💡 ${escapeHtml(q.word.tip)}</div>
        ${q.word.errata ? `<div style="margin-top:5px;">⚠️ 勘误提示：${escapeHtml(q.word.errata)}</div>` : ""}
      </div>
    `;
    speak(q.word.en);

    const nextBtn = $("#btn-next-q");
    nextBtn.classList.remove("hidden");
    nextBtn.textContent = activeQuiz.index + 1 === activeQuiz.questions.length ? "查看成绩总结 →" : "下一题 →";
    nextBtn.onclick = goNextQuestion;
  }

  function goNextQuestion() {
    clearAutoAdvance();
    if (!activeQuiz) return;
    if (activeQuiz.index + 1 < activeQuiz.questions.length) {
      activeQuiz.index += 1;
      renderCurrentQuestion();
    } else {
      finishQuiz();
    }
  }

  function finishQuiz() {
    const total = activeQuiz.questions.length;
    const acc = Math.round((activeQuiz.correct / total) * 100);

    if (activeQuiz.scope !== "all" && !activeQuiz.isMistakeSession) {
      state.dayModesDone[activeQuiz.scope] = state.dayModesDone[activeQuiz.scope] || {};
      state.dayModesDone[activeQuiz.scope][activeQuiz.mode] = true;
      saveState();
    }

    $("#quiz-runner").classList.add("hidden");
    const sum = $("#quiz-summary");
    sum.classList.remove("hidden");

    const wrongHtml = activeQuiz.wrongItems.length
      ? `
        <h4 style="text-align:left;margin-top:20px;">本轮错题（已自动加入错题本）：</h4>
        <div class="summary-wrong-list">
          ${activeQuiz.wrongItems
            .map((q) => {
              if (q.refKind === "part5") {
                const ans = q.options[q.answerIndex];
                return `<div class="summary-wrong-item">
                  <strong>[Part 5 · Day ${q.day}]</strong> ${escapeHtml(q.p5.sentence.replace("_______", `[${ans}]`))}
                  <div class="muted" style="margin-top:4px;">${escapeHtml(q.p5.explain)}</div>
                </div>`;
              }
              return `<div class="summary-wrong-item">
                <strong>[词汇 · Day ${q.day}] ${escapeHtml(q.word.en)}</strong> (${escapeHtml(q.word.pos)}) — ${escapeHtml(q.word.cn)}
                <div class="muted" style="margin-top:4px;">${escapeHtml(q.word.tip)}</div>
              </div>`;
            })
            .join("")}
        </div>
      `
      : `<div class="feedback-box ok" style="margin:20px 0;">🎉 全对通关！太稳了！</div>`;

    sum.innerHTML = `
      <span class="tag-pill" style="background:var(--primary-soft);color:var(--primary);">本轮训练完成</span>
      <div class="summary-score">${acc}%</div>
      <p class="muted">共 ${total} 题 · 答对 <strong style="color:var(--green)">${activeQuiz.correct}</strong> 题 · 答错 <strong style="color:var(--red)">${activeQuiz.wrong}</strong> 题</p>
      ${wrongHtml}
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:22px;">
        <button class="btn btn-primary" id="btn-retry-quiz">再来一轮</button>
        ${
          activeQuiz.wrongItems.length
            ? `<button class="btn btn-outline" id="btn-retry-wrong">马上重刷本轮错题</button>`
            : ""
        }
        <button class="btn btn-ghost" id="btn-back-setup">切换题型 / 天数</button>
      </div>
    `;

    $("#btn-retry-quiz").addEventListener("click", () => {
      if (activeQuiz.isMistakeSession) launchMistakeQuiz(activeQuiz.mistakeMode || "mc_en2cn");
      else launchConfiguredQuiz();
    });
    const retryWrong = $("#btn-retry-wrong");
    if (retryWrong) {
      retryWrong.addEventListener("click", () => {
        const items = activeQuiz.wrongItems.slice();
        startQuiz(shuffle(items), {
          mode: activeQuiz.mode,
          scope: activeQuiz.scope,
          isMistakeSession: true,
          mistakeMode: activeQuiz.mistakeMode
        });
      });
    }
    $("#btn-back-setup").addEventListener("click", showQuizSetup);
  }

  // VIEW 4: MISTAKES
  function renderMistakes() {
    const list = $("#mistakes-list");
    if (!state.mistakes.length) {
      list.innerHTML = `<div class="empty-state">🎉 错题本目前是空的！去刷题测试一下自己的真实掌握度吧。</div>`;
      return;
    }
    list.innerHTML = "";
    state.mistakes.forEach((m) => {
      const card = document.createElement("div");
      card.className = "mistake-card";
      if (m.kind === "word" && WORD_MAP[m.id]) {
        const w = WORD_MAP[m.id];
        card.innerHTML = `
          <div>
            <div><strong>${escapeHtml(w.en)}</strong> <span class="vocab-pos">${escapeHtml(w.pos)}</span> <span class="muted">· Day ${w.day} · 错 ${m.wrongCount} 次</span></div>
            <div style="margin-top:4px;">${escapeHtml(w.cn)}</div>
            <div class="muted" style="margin-top:2px;">💡 ${escapeHtml(w.tip)}</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn btn-ghost btn-sm" data-speak="${escapeHtml(w.en)}">🔊 发音</button>
            <button class="btn btn-ghost btn-sm" data-remove="${m.key}">移除</button>
          </div>
        `;
      } else if (m.kind === "part5" && PART5_MAP[m.id]) {
        const p5 = PART5_MAP[m.id];
        const ans = p5.options[p5.answer];
        card.innerHTML = `
          <div style="flex:1;">
            <div><span class="q-type-tag">Part 5 · Day ${p5.day}</span> <span class="muted">错 ${m.wrongCount} 次</span></div>
            <div style="margin-top:6px;font-weight:600;">${escapeHtml(p5.sentence.replace("_______", `[ ${ans} ]`))}</div>
            <div class="muted" style="margin-top:4px;">解析：${escapeHtml(p5.explain)}</div>
          </div>
          <div>
            <button class="btn btn-ghost btn-sm" data-remove="${m.key}">移除</button>
          </div>
        `;
      }
      list.appendChild(card);
    });

    list.querySelectorAll("[data-speak]").forEach((btn) => {
      btn.addEventListener("click", () => speak(btn.dataset.speak));
    });
    list.querySelectorAll("[data-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.remove;
        state.mistakes = state.mistakes.filter((m) => m.key !== key);
        state.clearedMistakesAt[key] = Date.now();
        saveState();
        renderMistakes();
      });
    });
  }

  function launchMistakeQuiz(reviewMode) {
    const mode = reviewMode === "mc_cn2en" ? "mc_cn2en" : "mc_en2cn";
    const wordMistakes = state.mistakes.filter((m) => m.kind === "word" && WORD_MAP[m.id]);
    if (!wordMistakes.length) {
      showToast(state.mistakes.length ? "错题本中暂无词汇错题（仅有 Part 5 句型题）" : "错题本为空，太棒了！");
      return;
    }
    const questions = wordMistakes.map((m) => buildWordQuestion(WORD_MAP[m.id], mode, ALL_WORDS));
    switchView("quiz");
    startQuiz(shuffle(questions), { mode: "mistakes", scope: "all", isMistakeSession: true, mistakeMode: mode });
  }

  // VIEW 4.5: KNOWN WORDS BOOK
  function renderKnownList() {
    const list = $("#known-list");
    if (!list) return;
    const keyword = ($("#known-search") && $("#known-search").value ? $("#known-search").value : "").trim().toLowerCase();
    const knownWords = Object.keys(state.known)
      .filter((id) => state.known[id] && WORD_MAP[id])
      .map((id) => WORD_MAP[id])
      .sort((a, b) => (state.knownAt[b.id] || 0) - (state.knownAt[a.id] || 0))
      .filter((w) => {
        if (!keyword) return true;
        return w.en.toLowerCase().includes(keyword) || w.cn.toLowerCase().includes(keyword);
      });

    if (!knownWords.length) {
      list.innerHTML = `<div class="empty-state">${
        keyword ? "没有找到匹配的熟词。" : "熟词本还是空的。刷词时点击右上角「✅ 熟词」，即可把完全掌握的词收入这里，下次刷题不再出现。"
      }</div>`;
      return;
    }

    list.innerHTML = "";
    knownWords.forEach((w) => {
      const card = document.createElement("div");
      card.className = "known-card";
      card.innerHTML = `
        <div>
          <div><strong>${escapeHtml(w.en)}</strong> <span class="vocab-pos">${escapeHtml(w.pos)}</span> <span class="muted">· Day ${w.day}</span></div>
          <div style="margin-top:4px;">${escapeHtml(w.cn)}</div>
          <div class="muted" style="margin-top:2px;">💡 ${escapeHtml(w.tip)}</div>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-ghost btn-sm" data-speak="${escapeHtml(w.en)}">🔊 发音</button>
          <button class="btn btn-ghost btn-sm" data-unknow="${w.id}">移出熟词本</button>
        </div>
      `;
      list.appendChild(card);
    });

    list.querySelectorAll("[data-speak]").forEach((btn) => {
      btn.addEventListener("click", () => speak(btn.dataset.speak));
    });
    list.querySelectorAll("[data-unknow]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.unknow;
        setWordKnown(id, false);
        saveState();
        renderKnownList();
        showToast("已移出熟词本，下次刷词会重新出现");
      });
    });
  }

  // VIEW 5: ERRATA
  function renderErrata() {
    const tbody = $("#errata-tbody");
    tbody.innerHTML = DATA.errata
      .map(
        (e) => `
      <tr>
        <td><strong>${escapeHtml(e.page)}</strong></td>
        <td><span class="err-wrong">${escapeHtml(e.wrong)}</span></td>
        <td><span class="err-right">${escapeHtml(e.right)}</span></td>
        <td>${escapeHtml(e.note)}</td>
      </tr>`
      )
      .join("");
  }

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (!activeQuiz || $("#quiz-runner").classList.contains("hidden")) return;
    const q = activeQuiz.questions[activeQuiz.index];
    const isInputFocused = document.activeElement && document.activeElement.tagName === "INPUT";

    if (e.key === "Enter" && activeQuiz.answeredCurrent) {
      e.preventDefault();
      goNextQuestion();
      return;
    }

    if (!isInputFocused && !activeQuiz.answeredCurrent && (q.kind === "mc_en2cn" || q.kind === "mc_cn2en" || q.kind === "part5")) {
      const k = e.key.toLowerCase();
      if ((k === "x" || k === "5") && (q.kind === "mc_en2cn" || q.kind === "mc_cn2en")) {
        e.preventDefault();
        handleDontKnow(q);
        return;
      }
      const map = { a: 0, b: 1, c: 2, d: 3, "1": 0, "2": 1, "3": 2, "4": 3 };
      const idx = map[k];
      if (idx !== undefined && idx < q.options.length) {
        e.preventDefault();
        handleMultipleChoiceAnswer(q, idx);
      }
    }
  });

  // Event Wiring
  function bindEvents() {
    $$(".nav-tab, .bnav-item").forEach((tab) => {
      tab.addEventListener("click", () => switchView(tab.dataset.view));
    });

    $("#study-day-select").addEventListener("change", renderStudyList);
    $("#study-search").addEventListener("input", renderStudyList);
    $("#toggle-hide-cn").addEventListener("change", renderStudyList);
    $("#toggle-only-unmastered").addEventListener("change", renderStudyList);
    $("#btn-start-day-quiz").addEventListener("click", () => {
      $("#quiz-scope").value = $("#study-day-select").value;
      showQuizSetup();
      switchView("quiz");
    });

    $$("#quiz-count-group .pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$("#quiz-count-group .pill-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        selectedCount = parseInt(btn.dataset.count, 10);
      });
    });

    $$("#quiz-mode-cards .mode-card").forEach((card) => {
      card.addEventListener("click", () => {
        $$("#quiz-mode-cards .mode-card").forEach((c) => c.classList.remove("active"));
        card.classList.add("active");
        selectedMode = card.dataset.mode;
      });
    });

    $("#btn-launch-quiz").addEventListener("click", launchConfiguredQuiz);
    $("#btn-exit-quiz").addEventListener("click", showQuizSetup);
    $("#btn-mistakes-en2cn").addEventListener("click", () => launchMistakeQuiz("mc_en2cn"));
    $("#btn-mistakes-cn2en").addEventListener("click", () => launchMistakeQuiz("mc_cn2en"));
    $("#btn-quick-mistake-quiz").addEventListener("click", () => switchView("mistakes"));

    $("#btn-clear-mistakes").addEventListener("click", () => {
      if (!state.mistakes.length) return;
      if (confirm("确定清空所有错题记录吗？")) {
        const now = Date.now();
        state.mistakes.forEach((m) => {
          state.clearedMistakesAt[m.key] = now;
        });
        state.mistakes = [];
        saveState();
        renderMistakes();
        showToast("已清空错题本");
      }
    });

    const knownSearch = $("#known-search");
    if (knownSearch) knownSearch.addEventListener("input", renderKnownList);
    const clearKnownBtn = $("#btn-clear-known");
    if (clearKnownBtn) {
      clearKnownBtn.addEventListener("click", () => {
        const ids = Object.keys(state.known).filter((id) => state.known[id]);
        if (!ids.length) return;
        if (confirm(`确定清空熟词本里的全部 ${ids.length} 个词吗？清空后刷题时会重新出现这些词。`)) {
          ids.forEach((id) => setWordKnown(id, false));
          saveState();
          renderKnownList();
          showToast("已清空熟词本");
        }
      });
    }

    $("#btn-continue-plan").addEventListener("click", () => {
      // Find first day with < 70% mastered
      const nextDay =
        DATA.days.find((d) => {
          const m = d.words.filter((w) => state.mastered[w.id]).length;
          return m / d.words.length < 0.7;
        }) || DATA.days[0];
      $("#study-day-select").value = String(nextDay.day);
      switchView("study");
    });

    // Export / Import
    $("#btn-export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "toeic-10day-progress.json";
      a.click();
      URL.revokeObjectURL(url);
      showToast("进度已导出为 JSON 文件");
    });

    $("#input-import").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          state = mergeStates(state, parsed);
          saveState();
          renderDashboard();
          showToast("学习进度已合并导入！");
        } catch (err) {
          showToast("导入失败：JSON 格式无效");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });
  }

  // ===================== SYNC ENGINE (LAN + PERSONAL GITHUB GIST) =====================
  function scheduleRemoteSync() {
    clearTimeout(syncTimer);
    setSyncIndicator("busy", "同步中...");
    syncTimer = setTimeout(() => {
      syncAll(false);
    }, 900);
  }

  function refreshActiveView() {
    updateTopStats();
    const activeSec = document.querySelector(".view.active");
    if (!activeSec) return;
    if (activeSec.id === "view-dashboard") renderDashboard();
    else if (activeSec.id === "view-study") renderStudyList();
    else if (activeSec.id === "view-mistakes") renderMistakes();
    else if (activeSec.id === "view-known") renderKnownList();
  }

  async function detectAndPullLan() {
    if (location.protocol !== "http:" && location.protocol !== "https:") return false;
    try {
      const resp = await fetch("/api/progress", { cache: "no-store" });
      if (!resp.ok) return false;
      const remote = await resp.json();
      lanSyncEnabled = true;
      if (remote && Object.keys(remote).length > 0) {
        state = mergeStates(state, remote);
        saveState(true);
        refreshActiveView();
      }
      await pushLan();
      return true;
    } catch (e) {
      return false;
    }
  }

  async function pushLan() {
    if (!lanSyncEnabled) return;
    try {
      await fetch("/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state)
      });
    } catch (e) {
      // ignore offline drop
    }
  }

  async function pullCloudGist() {
    if (!cloudAuth || !cloudAuth.token || !cloudAuth.gistId) return false;
    const resp = await fetch(`https://api.github.com/gists/${encodeURIComponent(cloudAuth.gistId)}`, {
      headers: {
        Authorization: `token ${cloudAuth.token}`,
        Accept: "application/vnd.github.v3+json"
      },
      cache: "no-store"
    });
    if (!resp.ok) throw new Error("拉取云端存档失败 (" + resp.status + ")");
    const gist = await resp.json();
    const file = gist.files && gist.files[GIST_FILENAME];
    if (file && file.content) {
      const remote = JSON.parse(file.content);
      state = mergeStates(state, remote);
      saveState(true);
      refreshActiveView();
    }
    return true;
  }

  async function pushCloudGist() {
    if (!cloudAuth || !cloudAuth.token || !cloudAuth.gistId) return false;
    const resp = await fetch(`https://api.github.com/gists/${encodeURIComponent(cloudAuth.gistId)}`, {
      method: "PATCH",
      headers: {
        Authorization: `token ${cloudAuth.token}`,
        Accept: "application/vnd.github.v3+json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: { content: JSON.stringify(state, null, 2) }
        }
      })
    });
    if (!resp.ok) throw new Error("保存云端存档失败 (" + resp.status + ")");
    cloudAuth.lastSyncAt = new Date().toLocaleTimeString();
    saveCloudAuth(cloudAuth);
    return true;
  }

  async function syncAll(showNotice) {
    const hasCloud = !!(cloudAuth && cloudAuth.token && cloudAuth.gistId);
    if (!lanSyncEnabled && !hasCloud) {
      setSyncIndicator("", "云同步");
      return;
    }
    setSyncIndicator("busy", "同步中...");
    let okAny = false;
    let errMsg = "";
    try {
      if (lanSyncEnabled) {
        const resp = await fetch("/api/progress", { cache: "no-store" });
        if (resp.ok) {
          const remote = await resp.json();
          if (remote && Object.keys(remote).length > 0) {
            state = mergeStates(state, remote);
            saveState(true);
          }
          await pushLan();
          okAny = true;
        }
      }
    } catch (e) {
      errMsg = "局域网连接中断";
    }

    if (hasCloud) {
      try {
        await pullCloudGist();
        await pushCloudGist();
        okAny = true;
      } catch (e) {
        errMsg = e.message || "云端同步失败";
      }
    }

    refreshActiveView();
    if (okAny && !errMsg) {
      const label = hasCloud ? "云端已同步" : "Wi-Fi已同步";
      setSyncIndicator("ok", label);
      if (showNotice) showToast("✅ 进度双向同步完成！");
    } else if (errMsg) {
      setSyncIndicator("err", "同步异常");
      if (showNotice) showToast("⚠️ " + errMsg);
    }
    renderSyncUi();
  }

  async function connectCloudAccount(token, optionalGistId) {
    const cleanToken = (token || "").trim();
    let gistId = (optionalGistId || "").trim();
    if (!cleanToken) {
      showToast("请先粘贴 GitHub Token");
      return;
    }
    setSyncIndicator("busy", "登录中...");
    try {
      const userResp = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: `token ${cleanToken}`,
          Accept: "application/vnd.github.v3+json"
        }
      });
      if (!userResp.ok) throw new Error("Token 无效或已过期，请检查是否勾选了 gist 权限");
      const user = await userResp.json();

      // Auto-discover existing TOEIC sync gist if no gistId provided
      if (!gistId) {
        const listResp = await fetch("https://api.github.com/gists?per_page=50", {
          headers: {
            Authorization: `token ${cleanToken}`,
            Accept: "application/vnd.github.v3+json"
          }
        });
        if (listResp.ok) {
          const gists = await listResp.json();
          const found = gists.find((g) => g.files && g.files[GIST_FILENAME]);
          if (found) gistId = found.id;
        }
      }

      // Still none -> create new private (secret) Gist
      if (!gistId) {
        const createResp = await fetch("https://api.github.com/gists", {
          method: "POST",
          headers: {
            Authorization: `token ${cleanToken}`,
            Accept: "application/vnd.github.v3+json",
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            description: "TOEIC 10-Day Personal Study Progress (Private Sync)",
            public: false,
            files: {
              [GIST_FILENAME]: { content: JSON.stringify(state, null, 2) }
            }
          })
        });
        if (!createResp.ok) throw new Error("创建私密云存档失败，请确认 Token 勾选了 gist 权限");
        const created = await createResp.json();
        gistId = created.id;
      }

      saveCloudAuth({
        token: cleanToken,
        gistId,
        login: user.login || "Personal",
        lastSyncAt: new Date().toLocaleTimeString()
      });

      await syncAll(true);
      $("#input-gh-token").value = "";
      $("#input-gh-gist").value = "";
    } catch (e) {
      setSyncIndicator("err", "登录失败");
      showToast("❌ " + (e.message || "连接云端失败"));
    }
  }

  function renderSyncUi() {
    const banner = $("#sync-modal-banner");
    const lanDesc = $("#lan-sync-desc");
    const loggedInBox = $("#cloud-logged-in");
    const loggedOutBox = $("#cloud-logged-out");
    if (!banner) return;

    const hasCloud = !!(cloudAuth && cloudAuth.token && cloudAuth.gistId);
    if (hasCloud && lanSyncEnabled) {
      banner.textContent = `🟢 已开启双重自动同步：个人云账号 (${cloudAuth.login}) + 同 Wi-Fi 局域网`;
    } else if (hasCloud) {
      banner.textContent = `🟢 已开启个人云端同步（账号：${cloudAuth.login}），手机/电脑跨网自动同步`;
    } else if (lanSyncEnabled) {
      banner.textContent = "🟢 已自动连接「同 Wi-Fi 同步」：电脑和手机共用本机进度文件";
    } else {
      banner.textContent = "⚪ 当前仅保存在本机浏览器。可在下方开启同 Wi-Fi 或个人云端同步。";
    }

    if (lanDesc) {
      lanDesc.innerHTML = lanSyncEnabled
        ? "✅ <strong>同 Wi-Fi 自动同步已激活！</strong> 电脑打开 <code>http://localhost:8088</code>、手机打开局域网地址即可实时共享进度。"
        : "当你通过 <code>手机同WiFi访问.bat</code> 启动服务，并在电脑打开 <code>http://localhost:8088</code>、手机打开局域网网址时，系统会自动开启双向同步，无需登录任何账号。";
    }

    if (hasCloud) {
      loggedInBox.classList.remove("hidden");
      loggedOutBox.classList.add("hidden");
      $("#cloud-gist-info").textContent = `个人账号：${cloudAuth.login} · 私密存档 ID：${cloudAuth.gistId.slice(0, 10)}...`;
      $("#cloud-last-sync").textContent = cloudAuth.lastSyncAt ? `最近同步时间：${cloudAuth.lastSyncAt}` : "";
    } else {
      loggedInBox.classList.add("hidden");
      loggedOutBox.classList.remove("hidden");
    }
  }

  function bindSyncEvents() {
    const modal = $("#sync-modal");
    if (!modal) return;

    $("#btn-open-sync").addEventListener("click", () => {
      renderSyncUi();
      modal.classList.remove("hidden");
    });
    $("#btn-close-sync").addEventListener("click", () => modal.classList.add("hidden"));
    modal.addEventListener("click", (e) => {
      if (e.target === modal) modal.classList.add("hidden");
    });

    $("#tab-first-device").addEventListener("click", () => {
      $("#tab-first-device").classList.add("active");
      $("#tab-second-device").classList.remove("active");
      $("#panel-first-device").classList.remove("hidden");
      $("#panel-second-device").classList.add("hidden");
    });
    $("#tab-second-device").addEventListener("click", () => {
      $("#tab-second-device").classList.add("active");
      $("#tab-first-device").classList.remove("active");
      $("#panel-second-device").classList.remove("hidden");
      $("#panel-first-device").classList.add("hidden");
    });

    $("#btn-cloud-connect").addEventListener("click", () => {
      connectCloudAccount($("#input-gh-token").value, $("#input-gh-gist").value);
    });

    $("#btn-apply-sync-code").addEventListener("click", () => {
      const raw = ($("#input-sync-code").value || "").trim();
      try {
        const decoded = JSON.parse(atob(raw));
        if (!decoded.t || !decoded.g) throw new Error("格式不正确");
        $("#input-sync-code").value = "";
        connectCloudAccount(decoded.t, decoded.g);
      } catch (e) {
        showToast("❌ 专属登录码格式无效，请完整复制电脑端生成的代码");
      }
    });

    $("#btn-copy-sync-code").addEventListener("click", async () => {
      if (!cloudAuth) return;
      const code = btoa(JSON.stringify({ t: cloudAuth.token, g: cloudAuth.gistId }));
      try {
        await navigator.clipboard.writeText(code);
        showToast("✅ 已复制专属登录码！发给手机端粘贴即可同步");
      } catch (e) {
        prompt("请全选复制你的专属登录码（仅发给自己使用）：", code);
      }
    });

    $("#btn-sync-now").addEventListener("click", () => syncAll(true));
    $("#btn-cloud-logout").addEventListener("click", () => {
      if (confirm("退出云同步不会删除本机已有进度，确定退出吗？")) {
        saveCloudAuth(null);
        setSyncIndicator(lanSyncEnabled ? "ok" : "", lanSyncEnabled ? "Wi-Fi已同步" : "云同步");
        showToast("已退出个人云同步账号");
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        syncAll(false);
      }
    });
  }

  // Boot
  if ("speechSynthesis" in window) {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.protocol === "http:")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  initSelectors();
  bindEvents();
  bindSyncEvents();
  updateTopStats();
  renderDashboard();
  renderErrata();
  renderSyncUi();
  detectAndPullLan().then((lanOk) => {
    if (cloudAuth && cloudAuth.token && cloudAuth.gistId) {
      syncAll(false);
    } else if (lanOk) {
      setSyncIndicator("ok", "Wi-Fi已同步");
      renderSyncUi();
    }
  });
})();
