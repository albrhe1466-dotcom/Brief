/* Brief v2.7.5 — Interactive Practice Exam Engine (Chat-Only · Web-Researched · Full RTL Arabic & English) */
(function () {
  'use strict';

  var ARABIC_RE = /[\u0600-\u06FF]/;
  var EXAM_TAG_RE = /<brief_exam\b/i;

  function hasExamTag(text) {
    return EXAM_TAG_RE.test(String(text || ''));
  }

  function escapeLatexForJson(raw) {
    // Only repair single backslashes that are NOT valid JSON escapes (\", \\, \/, \b, \f, \n, \r, \t, \uXXXX)
    return String(raw || '').replace(/\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})/g, '\\\\');
  }

  function repairJsonString(raw) {
    var s = String(raw || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    var firstBrace = s.indexOf('{');
    var lastBrace = s.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      s = s.slice(firstBrace, lastBrace + 1);
    }
    s = s.replace(/,\s*([}\]])/g, '$1');
    return s;
  }

  function safeParseExamJson(rawBody) {
    var attempts = [
      String(rawBody || '').trim(),
      repairJsonString(rawBody),
      escapeLatexForJson(repairJsonString(rawBody))
    ];
    for (var i = 0; i < attempts.length; i++) {
      if (!attempts[i]) continue;
      try {
        var obj = JSON.parse(attempts[i]);
        if (obj && typeof obj === 'object') return obj;
      } catch (_) {}
    }
    // Secondary repair: handle unescaped control characters inside strings
    try {
      var cleaned = escapeLatexForJson(repairJsonString(rawBody))
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
      var parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch (_) {}
    return null;
  }

  function detectRtl(examObj, attrLang) {
    if (examObj && examObj.rtl === true) return true;
    var lang = String((examObj && examObj.lang) || attrLang || '').toLowerCase();
    if (/^(?:ar|he|ur|fa)\b/.test(lang)) return true;
    var sample = String((examObj && examObj.title) || '') + ' ' +
      String((examObj && examObj.questions && examObj.questions[0] && examObj.questions[0].prompt) || '');
    return ARABIC_RE.test(sample);
  }

  function normalizeExamObject(rawObj, attrs) {
    if (!rawObj || typeof rawObj !== 'object') return null;
    var titleM = /title=["']([^"']+)["']/i.exec(attrs || '');
    var langM = /lang=["']([^"']+)["']/i.exec(attrs || '');
    var subjM = /subject=["']([^"']+)["']/i.exec(attrs || '');

    var title = String(rawObj.title || (titleM && titleM[1]) || 'Practice Exam').trim();
    var lang = String(rawObj.lang || (langM && langM[1]) || '').trim();
    var subject = String(rawObj.subject || (subjM && subjM[1]) || '').trim();
    var rtl = detectRtl(rawObj, lang);

    var rawQs = Array.isArray(rawObj.questions) ? rawObj.questions : [];
    var labels = ['A', 'B', 'C', 'D', 'E', 'F'];
    var questions = [];
    for (var i = 0; i < rawQs.length; i++) {
      var q = rawQs[i];
      if (!q || typeof q !== 'object') continue;
      var qPrompt = String(q.prompt || q.question || '').trim();
      if (!qPrompt) continue;
      var rawChoices = Array.isArray(q.choices || q.options) ? (q.choices || q.options) : [];
      var choices = rawChoices.map(function (ch, idx) {
        if (typeof ch === 'string') {
          return { label: labels[idx] || String(idx + 1), text: ch.trim(), explanation: '' };
        }
        return {
          label: String((ch && ch.label) || labels[idx] || (idx + 1)).replace(/[.)]+$/, '').trim(),
          text: String((ch && (ch.text || ch.value)) || '').trim(),
          explanation: String((ch && (ch.explanation || ch.rationale || ch.reason)) || '').trim()
        };
      }).filter(function (c) { return c.text; });
      if (choices.length < 2) continue;
      var ci = Number(q.correctIndex);
      if (!Number.isFinite(ci) || ci < 0 || ci >= choices.length) ci = 0;
      questions.push({
        id: q.id || (i + 1),
        topic: String(q.topic || q.skill || subject || title).trim(),
        prompt: qPrompt,
        choices: choices,
        correctIndex: ci,
        hint: String(q.hint || '').trim()
      });
    }
    if (!questions.length) return null;

    var rawCards = Array.isArray(rawObj.flashcards) ? rawObj.flashcards : [];
    var flashcards = rawCards
      .filter(function (fc) { return fc && (fc.front || fc.term) && (fc.back || fc.definition); })
      .map(function (fc) {
        return { front: String(fc.front || fc.term).trim(), back: String(fc.back || fc.definition).trim() };
      });
    if (!flashcards.length) {
      flashcards = questions.slice(0, 12).map(function (q) {
        var right = q.choices[q.correctIndex] || q.choices[0];
        return {
          front: q.prompt,
          back: (right ? (right.label + '. ' + right.text + (right.explanation ? '\n' + right.explanation : '')) : '')
        };
      });
    }

    var sg = rawObj.studyGuide && typeof rawObj.studyGuide === 'object' ? rawObj.studyGuide : null;
    var studyGuide = {
      overview: sg && sg.overview ? String(sg.overview).trim() : (rtl ? 'دليل مراجعة شامل مبني على موضوعات الاختبار التدريبي.' : 'Comprehensive review guide built from the key concepts covered in this practice exam.'),
      sections: (sg && Array.isArray(sg.sections) && sg.sections.length)
        ? sg.sections.map(function (sec) {
            return {
              heading: String((sec && sec.heading) || (sec && sec.title) || 'Key Concept').trim(),
              points: Array.isArray(sec && sec.points) ? sec.points.map(String) : [],
              formula: String((sec && sec.formula) || '').trim()
            };
          })
        : questions.slice(0, 8).map(function (q) {
            var right = q.choices[q.correctIndex] || q.choices[0];
            return {
              heading: q.topic || ('Q' + q.id),
              points: [q.prompt, (right ? ((rtl ? 'الإجابة الصحيحة: ' : 'Correct answer: ') + right.text) : ''), (right && right.explanation) || ''].filter(Boolean),
              formula: ''
            };
          })
    };

    return {
      title: title,
      subtitle: String(rawObj.subtitle || (rtl ? 'اختبار تدريبي تفاعلي' : 'Interactive Practice Exam')).trim(),
      lang: lang || (rtl ? 'ar' : 'en'),
      rtl: rtl,
      subject: subject,
      difficulty: String(rawObj.difficulty || 'medium').trim(),
      questions: questions,
      flashcards: flashcards,
      studyGuide: studyGuide,
      complete: true
    };
  }

  function extractExamsFromText(rawText) {
    var raw = String(rawText || '');
    if (!EXAM_TAG_RE.test(raw)) return { cleanChatText: raw, exams: [] };

    var exams = [];
    var clean = '';
    var last = 0;
    var completeRe = /<brief_exam(?:\s+([^>]*))?>([\s\S]*?)<\/brief_exam>/gi;
    var m;
    var guard = 0;
    while ((m = completeRe.exec(raw)) && guard++ < 8) {
      clean += raw.slice(last, m.index);
      var attrs = m[1] || '';
      var body = m[2] || '';
      var parsed = safeParseExamJson(body);
      var normalized = normalizeExamObject(parsed, attrs);
      if (normalized) {
        exams.push(normalized);
      } else {
        var titleM = /title=["']([^"']+)["']/i.exec(attrs);
        var langM = /lang=["']([^"']+)["']/i.exec(attrs);
        var fallbackTitle = (titleM && titleM[1]) ? titleM[1].trim() : 'Practice Exam';
        exams.push({
          title: fallbackTitle,
          lang: (langM && langM[1]) || '',
          rtl: ARABIC_RE.test(fallbackTitle) || /^ar/i.test((langM && langM[1]) || ''),
          questions: [],
          complete: false,
          parseFailed: true
        });
      }
      last = m.index + m[0].length;
    }

    var tail = raw.slice(last);
    var openIdx = tail.search(/<brief_exam\b/i);
    if (openIdx >= 0) {
      clean += tail.slice(0, openIdx);
      var afterOpen = tail.slice(openIdx);
      var gtIdx = afterOpen.indexOf('>');
      var attrsOpen = gtIdx >= 0 ? afterOpen.slice(0, gtIdx) : afterOpen;
      var bodyOpen = gtIdx >= 0 ? afterOpen.slice(gtIdx + 1) : '';
      var tM = /title=["']([^"']+)["']/i.exec(attrsOpen);
      var lM = /lang=["']([^"']+)["']/i.exec(attrsOpen);
      var qCount = (bodyOpen.match(/"prompt"\s*:/g) || []).length;
      var tStr = (tM && tM[1]) ? tM[1].trim() : 'Practice Exam';
      exams.push({
        title: tStr,
        lang: (lM && lM[1]) || '',
        rtl: ARABIC_RE.test(tStr) || /^ar/i.test((lM && lM[1]) || ''),
        partialQuestionCount: qCount,
        questions: [],
        complete: false
      });
      tail = '';
    }
    clean += tail;
    return { cleanChatText: clean.replace(/^\s*\n+|\n+\s*$/g, '').trim(), exams: exams };
  }

  function renderRich(el, txt, opts) {
    if (!el) return;
    if (opts && typeof opts.renderMarkdownInto === 'function') {
      try {
        opts.renderMarkdownInto(el, String(txt || ''));
        return;
      } catch (_) {}
    }
    el.textContent = String(txt || '');
  }

  function formatExamTimestamp(iso) {
    try {
      var d = iso ? new Date(iso) : new Date();
      return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  function getExamSourceBadge(msg) {
    if (!msg || !Array.isArray(msg.webSearches) || !msg.webSearches.length) return '';
    var all = [];
    for (var i = 0; i < msg.webSearches.length; i++) {
      var ws = msg.webSearches[i];
      if (ws && Array.isArray(ws.sources)) {
        for (var j = 0; j < ws.sources.length; j++) {
          if (ws.sources[j] && ws.sources[j].domain) all.push(ws.sources[j].domain);
        }
      }
    }
    if (!all.length) return '';
    var first = all[0].replace(/^www\./i, '');
    return all.length > 1 ? (first + ' +' + (all.length - 1)) : first;
  }

  function buildChatExamCard(examObj, msg, opts) {
    var card = document.createElement('div');
    var isRtl = !!(examObj && examObj.rtl);
    card.className = 'brief-exam-chat-card' + (!examObj.complete ? ' brief-exam-generating-card' : '');
    if (isRtl) card.setAttribute('dir', 'rtl');

    var icon = document.createElement('div');
    icon.className = 'brief-exam-card-icon';
    icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="3"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="13" y2="16"/></svg>';
    card.appendChild(icon);

    var body = document.createElement('div');
    body.className = 'brief-exam-card-body';

    var titleEl = document.createElement('div');
    titleEl.className = 'brief-exam-card-title';
    titleEl.textContent = examObj.title || (isRtl ? 'اختبار تدريبي' : 'Practice Exam');
    body.appendChild(titleEl);

    var meta = document.createElement('div');
    meta.className = 'brief-exam-card-meta';
    if (!examObj.complete) {
      var statusSpan = document.createElement('span');
      statusSpan.textContent = examObj.parseFailed
        ? (isRtl ? 'تعذّر قراءة الاختبار بالكامل — أعد المحاولة.' : 'Could not finish parsing exam — try regenerating.')
        : (isRtl
            ? ('جارٍ إعداد الاختبار التدريبي لك…' + (examObj.partialQuestionCount ? ' (' + examObj.partialQuestionCount + ' سؤال)' : ''))
            : ('Generating your practice exam…' + (examObj.partialQuestionCount ? ' (' + examObj.partialQuestionCount + ' Qs)' : '')));
      meta.appendChild(statusSpan);
    } else {
      var timeSpan = document.createElement('span');
      timeSpan.textContent = formatExamTimestamp(msg && msg.createdAt) + ' · ' + examObj.questions.length + (isRtl ? ' أسئلة' : ' Qs');
      meta.appendChild(timeSpan);
      var srcTxt = getExamSourceBadge(msg);
      if (srcTxt) {
        var srcPill = document.createElement('span');
        srcPill.className = 'brief-exam-source-pill';
        srcPill.textContent = srcTxt;
        meta.appendChild(srcPill);
      }
      var prog = msg && msg.examProgress;
      if (prog && prog.completed && typeof prog.correct === 'number') {
        var sc = document.createElement('span');
        sc.className = 'brief-exam-score-pill';
        sc.textContent = prog.correct + '/' + examObj.questions.length + (isRtl ? ' صحيح' : ' Correct');
        meta.appendChild(sc);
      }
    }
    body.appendChild(meta);
    card.appendChild(body);

    if (examObj.complete) {
      var openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'brief-exam-open-btn';
      openBtn.textContent = isRtl ? 'فتح' : 'Open';
      openBtn.addEventListener('click', function () {
        openExamModal(examObj, Object.assign({ initialProgress: msg && msg.examProgress }, opts || {}));
      });
      card.appendChild(openBtn);
    }

    return card;
  }

  function ensureOverlayEl() {
    var existing = document.getElementById('brief-exam-overlay');
    if (existing) return existing;
    var ov = document.createElement('div');
    ov.id = 'brief-exam-overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.innerHTML = '<div class="bex-sheet" id="brief-exam-sheet">' +
      '<div class="bex-header">' +
        '<button type="button" class="bex-icon-btn" id="bex-back-view-btn" title="Back" style="display:none;">←</button>' +
        '<div class="bex-header-title" id="bex-title">Practice Exam</div>' +
        '<button type="button" class="bex-icon-btn" id="bex-close-btn" title="Close" aria-label="Close">✕</button>' +
      '</div>' +
      '<div class="bex-progress-row" id="bex-progress-row"></div>' +
      '<div class="bex-body" id="brief-exam-body"></div>' +
      '<div class="bex-footer" id="bex-footer"></div>' +
    '</div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', function (e) {
      if (e.target === ov) closeExamModal();
    });
    ov.querySelector('#bex-close-btn').addEventListener('click', closeExamModal);
    return ov;
  }

  function closeExamModal() {
    var ov = document.getElementById('brief-exam-overlay');
    if (!ov) return;
    ov.classList.remove('open');
  }

  function openExamModal(examObj, opts) {
    if (!examObj || !Array.isArray(examObj.questions) || !examObj.questions.length) return;
    opts = opts || {};
    var isRtl = !!examObj.rtl;
    var qs = examObj.questions;
    var ov = ensureOverlayEl();
    var sheet = ov.querySelector('#brief-exam-sheet');
    var backViewBtn = ov.querySelector('#bex-back-view-btn');
    var titleEl = ov.querySelector('#bex-title');
    var progRow = ov.querySelector('#bex-progress-row');
    var body = ov.querySelector('#brief-exam-body');
    var footer = ov.querySelector('#bex-footer');

    sheet.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
    titleEl.textContent = examObj.title;

    var initProg = opts.initialProgress || {};
    var state = {
      view: initProg.completed ? 'results' : 'quiz', // 'quiz' | 'results' | 'flashcards' | 'guide'
      index: 0,
      answers: Object.assign({}, initProg.answers || {}),
      showHint: false,
      reviewMode: false,
      fcIndex: 0,
      fcFlipped: false
    };

    function computeStats() {
      var correct = 0;
      var wrong = 0;
      var skipped = 0;
      var strengths = [];
      var focus = [];
      for (var i = 0; i < qs.length; i++) {
        var ans = state.answers[i];
        var q = qs[i];
        if (ans === undefined || ans === null) {
          skipped++;
        } else if (ans === q.correctIndex) {
          correct++;
          if (q.topic) strengths.push({ topic: q.topic, prompt: q.prompt, explanation: (q.choices[q.correctIndex] || {}).explanation || '' });
        } else {
          wrong++;
          focus.push({ topic: q.topic || ('Q' + (i + 1)), prompt: q.prompt, explanation: (q.choices[q.correctIndex] || {}).explanation || '' });
        }
      }
      return { correct: correct, wrong: wrong, skipped: skipped, strengths: strengths, focus: focus };
    }

    function persistProgress(completedFlag) {
      if (typeof opts.onProgressChange !== 'function') return;
      var st = computeStats();
      opts.onProgressChange({
        answers: Object.assign({}, state.answers),
        correct: st.correct,
        wrong: st.wrong,
        skipped: st.skipped,
        total: qs.length,
        completed: !!completedFlag
      });
    }

    function render() {
      if (state.view === 'quiz') {
        backViewBtn.style.display = 'none';
        progRow.style.display = 'flex';
        renderQuiz();
      } else if (state.view === 'results') {
        backViewBtn.style.display = 'none';
        progRow.style.display = 'none';
        renderResults();
      } else if (state.view === 'flashcards') {
        backViewBtn.style.display = 'grid';
        backViewBtn.textContent = isRtl ? '→' : '←';
        backViewBtn.onclick = function () { state.view = 'results'; render(); };
        progRow.style.display = 'none';
        renderFlashcards();
      } else if (state.view === 'guide') {
        backViewBtn.style.display = 'grid';
        backViewBtn.textContent = isRtl ? '→' : '←';
        backViewBtn.onclick = function () { state.view = 'results'; render(); };
        progRow.style.display = 'none';
        renderStudyGuide();
      }
      body.scrollTop = 0;
    }

    function renderQuiz() {
      var st = computeStats();
      var q = qs[state.index];
      var picked = state.answers[state.index];
      var hasPicked = picked !== undefined && picked !== null;

      progRow.innerHTML = '';
      var segs = document.createElement('div');
      segs.className = 'bex-segs';
      for (var i = 0; i < qs.length; i++) {
        var seg = document.createElement('div');
        seg.className = 'bex-seg';
        var a = state.answers[i];
        if (i === state.index) seg.classList.add('is-current');
        if (a !== undefined && a !== null) seg.classList.add(a === qs[i].correctIndex ? 'is-correct' : 'is-wrong');
        else if (state.reviewMode) seg.classList.add('is-skipped');
        segs.appendChild(seg);
      }
      progRow.appendChild(segs);

      var cnt = document.createElement('span');
      cnt.className = 'bex-counter';
      cnt.textContent = (state.index + 1) + ' / ' + qs.length;
      progRow.appendChild(cnt);

      var badW = document.createElement('span');
      badW.className = 'bex-badge is-wrong';
      badW.textContent = '✕ ' + st.wrong;
      progRow.appendChild(badW);

      var badC = document.createElement('span');
      badC.className = 'bex-badge is-correct';
      badC.textContent = '✓ ' + st.correct;
      progRow.appendChild(badC);

      body.innerHTML = '';
      var lbl = document.createElement('div');
      lbl.className = 'bex-q-label';
      lbl.textContent = (isRtl ? 'السؤال ' : 'Question ') + (state.index + 1) + (q.topic ? ' · ' + q.topic : '');
      body.appendChild(lbl);

      var pr = document.createElement('div');
      pr.className = 'bex-q-prompt';
      renderRich(pr, q.prompt, opts);
      body.appendChild(pr);

      var choicesWrap = document.createElement('div');
      choicesWrap.className = 'bex-choices';
      q.choices.forEach(function (ch, cIdx) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bex-choice';
        var isRight = cIdx === q.correctIndex;
        var isUserPick = hasPicked && picked === cIdx;
        if (hasPicked || state.reviewMode) {
          btn.disabled = true;
          if (isRight) btn.classList.add('is-right');
          else if (isUserPick) btn.classList.add('is-picked-wrong');
        }

        var top = document.createElement('div');
        top.className = 'bex-choice-top';

        var main = document.createElement('div');
        main.className = 'bex-choice-main';
        var lt = document.createElement('span');
        lt.className = 'bex-choice-letter';
        lt.textContent = ch.label + '.';
        var tx = document.createElement('div');
        tx.className = 'bex-choice-text';
        renderRich(tx, ch.text, opts);
        main.appendChild(lt);
        main.appendChild(tx);
        top.appendChild(main);

        if ((hasPicked || state.reviewMode) && (isRight || isUserPick)) {
          var flag = document.createElement('span');
          flag.className = 'bex-choice-flag';
          flag.textContent = isRight ? (isRtl ? 'إجابة صحيحة ✓' : 'Right answer ✓') : (isRtl ? 'خطأ ✕' : 'Incorrect ✕');
          top.appendChild(flag);
        }
        btn.appendChild(top);

        if (isUserPick) {
          var yours = document.createElement('div');
          yours.className = 'bex-choice-your';
          yours.textContent = isRtl ? '(إجابتك)' : '(Your answer)';
          btn.appendChild(yours);
        }
        if ((hasPicked || state.reviewMode) && (isRight || isUserPick) && ch.explanation) {
          var exp = document.createElement('div');
          exp.className = 'bex-choice-exp';
          renderRich(exp, ch.explanation, opts);
          btn.appendChild(exp);
        }

        btn.addEventListener('click', function () {
          if (hasPicked || state.reviewMode) return;
          state.answers[state.index] = cIdx;
          persistProgress(false);
          renderQuiz();
        });
        choicesWrap.appendChild(btn);
      });
      body.appendChild(choicesWrap);

      if (q.hint && !hasPicked && !state.reviewMode) {
        var hWrap = document.createElement('div');
        hWrap.className = 'bex-hint-wrap';
        var hBtn = document.createElement('button');
        hBtn.type = 'button';
        hBtn.className = 'bex-hint-btn';
        hBtn.textContent = state.showHint ? (isRtl ? 'إخفاء التلميح' : 'Hide hint') : (isRtl ? 'إظهار تلميح' : 'Show hint');
        hBtn.addEventListener('click', function () {
          state.showHint = !state.showHint;
          renderQuiz();
        });
        hWrap.appendChild(hBtn);
        if (state.showHint) {
          var hBody = document.createElement('div');
          hBody.className = 'bex-hint-body';
          renderRich(hBody, q.hint, opts);
          hWrap.appendChild(hBody);
        }
        body.appendChild(hWrap);
      }

      footer.innerHTML = '';
      var backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'bex-btn-ghost';
      backBtn.textContent = isRtl ? 'السابق' : 'Back';
      backBtn.disabled = state.index === 0;
      backBtn.addEventListener('click', function () {
        if (state.index > 0) {
          state.index--;
          state.showHint = false;
          render();
        }
      });
      footer.appendChild(backBtn);

      var nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'bex-btn-primary';
      var isLast = state.index >= qs.length - 1;
      nextBtn.textContent = isLast ? (isRtl ? 'عرض النتيجة' : 'Finish') : (isRtl ? 'التالي' : 'Next');
      nextBtn.addEventListener('click', function () {
        if (!isLast) {
          state.index++;
          state.showHint = false;
          render();
        } else {
          state.view = 'results';
          state.reviewMode = false;
          persistProgress(true);
          render();
        }
      });
      footer.appendChild(nextBtn);
    }

    function buildGaugeSvg(correct, wrong, skipped, total) {
      var n = Math.max(1, total);
      var r = 96;
      var cx = 120;
      var cy = 126;
      var halfCirc = Math.PI * r;
      var gap = 4;
      var cLen = Math.max(0, (correct / n) * halfCirc - (correct > 0 ? gap : 0));
      var wLen = Math.max(0, (wrong / n) * halfCirc - (wrong > 0 ? gap : 0));
      var sLen = Math.max(0, (skipped / n) * halfCirc - (skipped > 0 ? gap : 0));
      var offW = cLen + (correct > 0 ? gap : 0);
      var offS = offW + wLen + (wrong > 0 ? gap : 0);
      return '<svg viewBox="0 0 240 138" width="240" height="138" aria-hidden="true">' +
        '<path d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy + '" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="11" stroke-linecap="round"/>' +
        (correct > 0 ? '<path d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy + '" fill="none" stroke="#86efac" stroke-width="11" stroke-linecap="round" stroke-dasharray="' + cLen.toFixed(1) + ' ' + (halfCirc * 2).toFixed(1) + '" stroke-dashoffset="0"/>' : '') +
        (wrong > 0 ? '<path d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy + '" fill="none" stroke="#fda4af" stroke-width="11" stroke-linecap="round" stroke-dasharray="' + wLen.toFixed(1) + ' ' + (halfCirc * 2).toFixed(1) + '" stroke-dashoffset="-' + offW.toFixed(1) + '"/>' : '') +
        (skipped > 0 ? '<path d="M ' + (cx - r) + ' ' + cy + ' A ' + r + ' ' + r + ' 0 0 1 ' + (cx + r) + ' ' + cy + '" fill="none" stroke="#93c5fd" stroke-width="11" stroke-linecap="round" stroke-dasharray="' + sLen.toFixed(1) + ' ' + (halfCirc * 2).toFixed(1) + '" stroke-dashoffset="-' + offS.toFixed(1) + '"/>' : '') +
      '</svg>';
    }

    function renderResults() {
      var st = computeStats();
      var pct = st.correct / Math.max(1, qs.length);
      var headline = pct >= 0.85
        ? (isRtl ? 'عمل رائع! أتقنت الموضوع.' : 'Excellent work! You mastered this.')
        : (pct >= 0.5
            ? (isRtl ? 'تقدم جيد! راجع النقاط المتبقية.' : 'Nice progress! Review the focus areas.')
            : (isRtl ? 'بداية جيدة! استمر بالتدريب.' : 'Good start! Keep practicing.'));

      body.innerHTML = '';
      var hero = document.createElement('div');
      hero.className = 'bex-results-hero';
      var gauge = document.createElement('div');
      gauge.className = 'bex-gauge-wrap';
      gauge.innerHTML = buildGaugeSvg(st.correct, st.wrong, st.skipped, qs.length) +
        '<div class="bex-gauge-center">' +
          '<div class="bex-gauge-score">' + st.correct + '/' + qs.length + '</div>' +
          '<div class="bex-gauge-label">' + (isRtl ? 'صحيح' : 'Correct') + '</div>' +
        '</div>';
      hero.appendChild(gauge);

      var sub = document.createElement('div');
      sub.className = 'bex-results-sub';
      sub.textContent = isRtl
        ? (st.wrong + ' خطأ · ' + st.skipped + ' تم تخطيه')
        : (st.wrong + ' incorrect · ' + st.skipped + ' skipped');
      hero.appendChild(sub);

      var hl = document.createElement('div');
      hl.className = 'bex-results-headline';
      hl.textContent = headline;
      hero.appendChild(hl);
      body.appendChild(hero);

      var secStr = document.createElement('div');
      secStr.className = 'bex-section';
      var strT = document.createElement('div');
      strT.className = 'bex-section-title';
      strT.textContent = isRtl ? 'نقاط القوة' : 'Strengths';
      secStr.appendChild(strT);
      var strUl = document.createElement('ul');
      strUl.className = 'bex-analysis-list';
      if (st.strengths.length) {
        st.strengths.slice(0, 5).forEach(function (it) {
          var li = document.createElement('li');
          renderRich(li, '**' + it.topic + ':** ' + (it.explanation || it.prompt), opts);
          strUl.appendChild(li);
        });
      } else {
        var liNone = document.createElement('li');
        liNone.textContent = isRtl ? 'أجب عن المزيد من الأسئلة لعرض نقاط قوتك بدقة.' : 'Answer more questions correctly to highlight your strongest topics here.';
        strUl.appendChild(liNone);
      }
      secStr.appendChild(strUl);
      body.appendChild(secStr);

      if (st.focus.length) {
        var secFoc = document.createElement('div');
        secFoc.className = 'bex-section';
        var focT = document.createElement('div');
        focT.className = 'bex-section-title';
        focT.textContent = isRtl ? 'مجالات تحتاج للتركيز' : 'Focus areas';
        secFoc.appendChild(focT);
        var focUl = document.createElement('ul');
        focUl.className = 'bex-analysis-list';
        st.focus.slice(0, 6).forEach(function (it) {
          var li = document.createElement('li');
          renderRich(li, '**' + it.topic + ':** ' + (it.explanation || it.prompt), opts);
          focUl.appendChild(li);
        });
        secFoc.appendChild(focUl);
        body.appendChild(secFoc);
      }

      var secKeep = document.createElement('div');
      secKeep.className = 'bex-section';
      var keepT = document.createElement('div');
      keepT.className = 'bex-section-title';
      keepT.textContent = isRtl ? 'واصل التعلم' : 'Keep Learning';
      secKeep.appendChild(keepT);
      var grid = document.createElement('div');
      grid.className = 'bex-keep-grid';

      var fcCard = document.createElement('button');
      fcCard.type = 'button';
      fcCard.className = 'bex-keep-card';
      fcCard.innerHTML = '<div class="bex-keep-card-title">' + (isRtl ? 'مراجعة' : 'Revise') + '</div>' +
        '<div class="bex-keep-card-tag">' + (isRtl ? 'بطاقات تعليمية' : 'Flashcards') + '</div>' +
        '<div class="bex-keep-card-desc">' + (isRtl ? 'مجموعة كاملة من البطاقات من مادة الاختبار للمراجعة السريعة وإتقان المفاهيم الأساسية.' : 'Create a complete set of flashcards from all your quiz material. Good for quick review and mastering key concepts.') + '</div>';
      fcCard.addEventListener('click', function () {
        state.view = 'flashcards';
        state.fcIndex = 0;
        state.fcFlipped = false;
        render();
      });
      grid.appendChild(fcCard);

      var sgCard = document.createElement('button');
      sgCard.type = 'button';
      sgCard.className = 'bex-keep-card';
      sgCard.innerHTML = '<div class="bex-keep-card-title">' + (isRtl ? 'تعلّم' : 'Learn') + '</div>' +
        '<div class="bex-keep-card-tag">' + (isRtl ? 'دليل دراسة' : 'Study guide') + '</div>' +
        '<div class="bex-keep-card-desc">' + (isRtl ? 'دليل دراسة شامل مبني على النقاط التي تتدرب عليها للمراجعة المتعمقة.' : 'Generate a comprehensive study guide based on the materials you are studying. Good for in-depth review.') + '</div>';
      sgCard.addEventListener('click', function () {
        state.view = 'guide';
        render();
      });
      grid.appendChild(sgCard);

      secKeep.appendChild(grid);
      body.appendChild(secKeep);

      footer.innerHTML = '';
      footer.style.flexDirection = 'column';
      footer.style.gap = '10px';

      var revBtn = document.createElement('button');
      revBtn.type = 'button';
      revBtn.className = 'bex-btn-ghost';
      revBtn.style.width = '100%';
      revBtn.textContent = isRtl ? 'مراجعة الإجابات' : 'Review';
      revBtn.addEventListener('click', function () {
        state.view = 'quiz';
        state.index = 0;
        state.reviewMode = true;
        footer.style.flexDirection = 'row';
        render();
      });
      footer.appendChild(revBtn);

      var anotherBtn = document.createElement('button');
      anotherBtn.type = 'button';
      anotherBtn.className = 'bex-btn-primary is-full';
      anotherBtn.textContent = isRtl ? 'اختبار جديد' : 'Take another quiz';
      anotherBtn.addEventListener('click', function () {
        closeExamModal();
        if (typeof opts.onTakeAnother === 'function') {
          opts.onTakeAnother(examObj, st);
        }
      });
      footer.appendChild(anotherBtn);
    }

    function renderFlashcards() {
      footer.style.flexDirection = 'row';
      var cards = examObj.flashcards || [];
      if (!cards.length) return;
      var cur = cards[state.fcIndex % cards.length];
      body.innerHTML = '';
      var stage = document.createElement('div');
      stage.className = 'bex-fc-stage';

      var cnt = document.createElement('div');
      cnt.className = 'bex-counter';
      cnt.textContent = (state.fcIndex + 1) + ' / ' + cards.length;
      stage.appendChild(cnt);

      var card = document.createElement('div');
      card.className = 'bex-fc-card' + (state.fcFlipped ? ' is-flipped' : '');
      var front = document.createElement('div');
      front.className = 'bex-fc-face';
      front.innerHTML = '<div class="bex-fc-label">' + (isRtl ? 'المفهوم' : 'Question / Term') + '</div>';
      var ft = document.createElement('div');
      ft.className = 'bex-fc-text';
      renderRich(ft, cur.front, opts);
      front.appendChild(ft);

      var back = document.createElement('div');
      back.className = 'bex-fc-face is-back';
      back.innerHTML = '<div class="bex-fc-label">' + (isRtl ? 'الإجابة' : 'Answer') + '</div>';
      var bt = document.createElement('div');
      bt.className = 'bex-fc-text';
      renderRich(bt, cur.back, opts);
      back.appendChild(bt);

      card.appendChild(front);
      card.appendChild(back);
      card.addEventListener('click', function () {
        state.fcFlipped = !state.fcFlipped;
        card.classList.toggle('is-flipped', state.fcFlipped);
      });
      stage.appendChild(card);

      var hint = document.createElement('div');
      hint.className = 'bex-fc-hint';
      hint.textContent = isRtl ? 'اضغط على البطاقة لقلبها' : 'Tap card to flip';
      stage.appendChild(hint);
      body.appendChild(stage);

      footer.innerHTML = '';
      var prev = document.createElement('button');
      prev.type = 'button';
      prev.className = 'bex-btn-ghost';
      prev.textContent = isRtl ? 'السابق' : 'Prev';
      prev.disabled = state.fcIndex === 0;
      prev.onclick = function () {
        if (state.fcIndex > 0) { state.fcIndex--; state.fcFlipped = false; renderFlashcards(); }
      };
      var flipBtn = document.createElement('button');
      flipBtn.type = 'button';
      flipBtn.className = 'bex-btn-ghost';
      flipBtn.textContent = isRtl ? 'قلب البطاقة' : 'Flip';
      flipBtn.onclick = function () {
        state.fcFlipped = !state.fcFlipped;
        card.classList.toggle('is-flipped', state.fcFlipped);
      };
      var next = document.createElement('button');
      next.type = 'button';
      next.className = 'bex-btn-primary';
      next.textContent = isRtl ? 'التالي' : 'Next';
      next.disabled = state.fcIndex >= cards.length - 1;
      next.onclick = function () {
        if (state.fcIndex < cards.length - 1) { state.fcIndex++; state.fcFlipped = false; renderFlashcards(); }
      };
      footer.appendChild(prev);
      footer.appendChild(flipBtn);
      footer.appendChild(next);
    }

    function renderStudyGuide() {
      footer.style.flexDirection = 'row';
      var guide = examObj.studyGuide || { overview: '', sections: [] };
      body.innerHTML = '';
      if (guide.overview) {
        var ovEl = document.createElement('div');
        ovEl.className = 'bex-guide-overview';
        renderRich(ovEl, guide.overview, opts);
        body.appendChild(ovEl);
      }
      (guide.sections || []).forEach(function (sec) {
        var box = document.createElement('div');
        box.className = 'bex-guide-sec';
        var h4 = document.createElement('h4');
        h4.textContent = sec.heading || '';
        box.appendChild(h4);
        if (Array.isArray(sec.points) && sec.points.length) {
          var ul = document.createElement('ul');
          sec.points.forEach(function (pt) {
            var li = document.createElement('li');
            renderRich(li, pt, opts);
            ul.appendChild(li);
          });
          box.appendChild(ul);
        }
        if (sec.formula) {
          var fm = document.createElement('div');
          fm.className = 'bex-guide-formula';
          renderRich(fm, sec.formula, opts);
          box.appendChild(fm);
        }
        body.appendChild(box);
      });

      footer.innerHTML = '';
      var backRes = document.createElement('button');
      backRes.type = 'button';
      backRes.className = 'bex-btn-ghost';
      backRes.textContent = isRtl ? 'العودة للنتيجة' : 'Back to results';
      backRes.onclick = function () { state.view = 'results'; render(); };
      footer.appendChild(backRes);

      var retake = document.createElement('button');
      retake.type = 'button';
      retake.className = 'bex-btn-primary';
      retake.textContent = isRtl ? 'إعادة الاختبار' : 'Retake quiz';
      retake.onclick = function () {
        state.answers = {};
        state.index = 0;
        state.view = 'quiz';
        state.reviewMode = false;
        state.showHint = false;
        render();
      };
      footer.appendChild(retake);
    }

    footer.style.flexDirection = 'row';
    render();
    requestAnimationFrame(function () {
      ov.classList.add('open');
    });
  }

  window.BriefPracticeExam = {
    hasExamTag: hasExamTag,
    extractExamsFromText: extractExamsFromText,
    buildChatExamCard: buildChatExamCard,
    openExamModal: openExamModal,
    closeExamModal: closeExamModal
  };
})();
