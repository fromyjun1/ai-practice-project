// StudyMate — 화면과 사용자 흐름
(function () {
  const Store = window.SMStore, AI = window.SMAI;
  const $ = s => document.querySelector(s);
  const S = () => Store.state;
  let currentDoc = null;     // 학습 중인 자료 id
  let session = null;        // 문제 풀이 세션

  // 안전한 DOM 생성 도우미 (사용자·AI 텍스트는 모두 textContent로 넣는다)
  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    children.flat().forEach(c => el.append(c instanceof Node ? c : document.createTextNode(String(c))));
    return el;
  }
  const docName = id => (Store.getDoc(id) || {}).name || '(삭제된 자료)';
  function setStatus(el, msg, isError) { el.textContent = msg || ''; el.classList.toggle('error', !!isError); }
  function errMsg(e) { return e instanceof AI.AIError || e instanceof Store.StorageFullError ? e.message : '예상하지 못한 오류가 발생했어요. 새로고침 후 다시 시도해 주세요.'; }
  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // ---------- 화면 전환 ----------
  function show(view) {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
    document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    ({ library: renderLibrary, study: renderStudy, wrong: renderWrong, stats: renderStats, mock: renderMock, settings: renderSettings })[view]?.();
    window.scrollTo(0, 0);
  }
  function updateWrongBadge() {
    const n = S().wrong.length;
    $('#wrong-count').hidden = !n; $('#wrong-count').textContent = n;
  }

  // ---------- 샘플 자료 (API 키 없이 체험·시연) ----------
  function loadSample() {
    const sm = window.SM_SAMPLE, st = $('#upload-status');
    const exist = S().docs.find(d => d.name === sm.name);
    if (exist) { currentDoc = exist.id; setStatus(st, '샘플 자료가 이미 있어요. [학습하기]를 눌러 보세요.'); return; }
    try {
      const id = Store.addDoc(sm.name, sm.pages);
      Store.setSummary(id, sm.summary);
      // 미리 만든 문제도 불러올 때 원문과 다시 대조한다
      const qs = sm.questions.map(q => ({ ...q, id: Store.uid(), docId: id }))
        .filter(q => { const v = window.SMVerify.verifyQuestion(q, sm.pages); if (v.ok) q.verify = v.method; return v.ok; });
      Store.addQuestions(id, qs);
      currentDoc = id;
      setStatus(st, `🧪 샘플 자료를 불러왔어요. 요약 ${sm.summary.length}개, 근거 검증을 통과한 문제 ${qs.length}개가 준비되어 있어요.`);
    } catch (e) { setStatus(st, '😥 ' + errMsg(e), true); }
    renderLibrary();
  }

  // ---------- 자료함 ----------
  async function handleFiles(files) {
    const st = $('#upload-status');
    const pdfs = [...files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!pdfs.length) return setStatus(st, 'PDF 파일만 올릴 수 있어요.', true);
    let added = 0;
    for (const f of pdfs) {
      try {
        const pages = await AI.extractPages(f, (i, n) => setStatus(st, `${f.name} 읽는 중… ${i}/${n}쪽`));
        const chars = pages.reduce((s, p) => s + p.length, 0);
        if (chars < 100) { setStatus(st, `${f.name}: 텍스트를 거의 찾지 못했어요. 스캔한 이미지 PDF일 수 있어요.`, true); continue; }
        const name = f.name.replace(/\.pdf$/i, '');
        if (S().docs.some(d => d.name === name) && !confirm(`'${name}'이(가) 이미 있어요. 하나 더 추가할까요?`)) continue;
        currentDoc = Store.addDoc(name, pages);
        added++;
      } catch (e) {
        setStatus(st, `${f.name}: ${e instanceof Store.StorageFullError || e instanceof AI.AIError ? e.message : 'PDF를 읽지 못했어요(암호가 걸렸거나 손상된 파일).'}`, true);
        renderLibrary(); return;
      }
    }
    if (added) setStatus(st, `✅ 자료 ${added}개를 추가했어요. [학습하기]를 눌러 시작하세요.`);
    renderLibrary();
  }

  function renderLibrary() {
    const box = $('#doc-list'); box.innerHTML = '';
    if (!S().docs.length) { box.append(h('p', { class: 'empty' }, '아직 올린 강의자료가 없어요.')); return; }
    S().docs.forEach(d => {
      const qs = (S().questions[d.id] || []).length;
      box.append(h('div', { class: 'doc' },
        h('b', {}, '📄 ' + d.name),
        h('span', { class: 'meta' }, `${d.pageCount}쪽 · ${d.chars.toLocaleString()}자 · 요약 ${S().summaries[d.id] ? '✅' : '—'} · 문제 ${qs}개`),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: () => { currentDoc = d.id; show('study'); } }, '학습하기'),
          h('button', { class: 'btn danger', onclick: () => { if (confirm(`'${d.name}'과 관련된 요약·문제·기록을 모두 삭제할까요?`)) { Store.removeDoc(d.id); if (currentDoc === d.id) currentDoc = null; renderLibrary(); updateWrongBadge(); } } }, '삭제'))));
    });
  }

  // ---------- 학습: 요약 ----------
  function renderStudy() {
    const sel = $('#doc-select'); sel.innerHTML = '';
    const has = S().docs.length > 0;
    $('#study-empty').hidden = has;
    $('#tab-summary').hidden = !has || activeTab !== 'summary';
    $('#tab-quiz').hidden = !has || activeTab !== 'quiz';
    if (!has) return;
    if (!Store.getDoc(currentDoc)) currentDoc = S().docs[0].id;
    S().docs.forEach(d => sel.append(h('option', { value: d.id, selected: d.id === currentDoc }, d.name)));
    renderSummary(); renderQuizTab();
  }
  let activeTab = 'summary';

  function openPage(docId, page, quote) {
    const pages = Store.getPages(docId);
    $('#pd-title').textContent = `${docName(docId)} — ${page}쪽 원문`;
    const text = pages[page - 1] || '(이 쪽에는 텍스트가 없어요)';
    const box = $('#pd-text'); box.innerHTML = '';
    const i = quote ? text.indexOf(quote) : -1;
    if (i >= 0) box.append(text.slice(0, i), h('mark', {}, text.slice(i, i + quote.length)), text.slice(i + quote.length));
    else box.textContent = text;
    $('#page-dialog').showModal();
  }

  function renderSummary() {
    const list = $('#summary-list'); list.innerHTML = '';
    const sum = S().summaries[currentDoc];
    $('#make-summary').textContent = sum ? '다시 만들기' : '요약 만들기';
    if (!sum) { list.append(h('p', { class: 'muted' }, '[요약 만들기]를 누르면 쪽 번호가 붙은 핵심 요약을 만들어요.')); return; }
    sum.points.forEach(p => list.append(h('li', {}, p.point, h('button', { class: 'pref', title: '원문 보기', onclick: () => openPage(currentDoc, p.page) }, `p.${p.page}`))));
  }

  async function makeSummary() {
    const btn = $('#make-summary'), st = $('#summary-status');
    btn.disabled = true;
    try {
      const pts = await AI.summarize(Store.getPages(currentDoc), (i, n) => setStatus(st, `요약 중… (${i}/${n}) 무료 모델은 10~40초 걸릴 수 있어요.`));
      Store.setSummary(currentDoc, pts);
      setStatus(st, `✅ 요약 ${pts.length}개 항목을 만들었어요. [p.N]을 누르면 원문을 확인할 수 있어요.`);
      renderSummary();
    } catch (e) { setStatus(st, '😥 ' + errMsg(e), true); }
    finally { btn.disabled = false; }
  }

  // ---------- 학습: 퀴즈 ----------
  const REASONS = { 'not-found': '인용문이 원문에 없음', 'too-short': '인용문이 너무 짧음', 'bad-page': '잘못된 쪽 번호', options: '보기가 4개가 아님', 'duplicate-options': '보기 중복', 'answer-index': '정답 번호 오류', 'no-question': '문제 없음' };

  function renderQuizTab() {
    const n = (S().questions[currentDoc] || []).length;
    $('#bank-info').textContent = `이 강의의 검증된 문제: ${n}개`;
    $('#start-quiz').disabled = !n;
  }

  async function makeQuiz() {
    const btn = $('#make-quiz'), st = $('#quiz-status'), rep = $('#verify-report');
    btn.disabled = true; rep.innerHTML = '';
    try {
      const count = Number($('#q-count').value);
      const r = await AI.generateQuestions(Store.getPages(currentDoc), count, (i, n) => setStatus(st, `문제 만드는 중… (${i}/${n}) 이후 근거를 원문과 대조합니다.`));
      r.verified.forEach(q => { q.docId = currentDoc; });
      Store.addQuestions(currentDoc, r.verified);
      setStatus(st, r.verified.length ? '✅ 문제를 저장했어요. [저장된 문제 풀기]로 풀어 보세요.' : '검증을 통과한 문제가 없어요. 다시 만들어 보세요.', !r.verified.length);
      rep.append(h('div', { class: 'report' },
        h('b', {}, `🔎 근거 검증 결과: 생성 ${r.created}개 → 통과 ${r.verified.length}개 · 제외 ${r.rejected.length}개`),
        r.rejected.length ? h('details', {}, h('summary', {}, '제외된 문제 보기'),
          h('ul', {}, r.rejected.map(q => h('li', {}, `${q.question || '(빈 문제)'} — ${REASONS[q.reason] || q.reason}${q.page ? ` (p.${q.page})` : ''}`)))) : ''));
      renderQuizTab();
    } catch (e) { setStatus(st, '😥 ' + errMsg(e), true); }
    finally { btn.disabled = false; }
  }

  // ---------- 문제 풀이 (공용) ----------
  function startSession(title, questions, mode) {
    if (!questions.length) { alert('풀 수 있는 문제가 없어요.'); return; }
    session = { title, mode, questions, index: 0, correct: 0, results: [] };
    show('player'); renderQuestion();
  }

  function renderQuestion() {
    const q = session.questions[session.index];
    $('#p-title').textContent = session.title;
    $('#p-progress').textContent = `${session.index + 1} / ${session.questions.length}`;
    $('#p-bar').style.width = `${session.index / session.questions.length * 100}%`;
    $('#p-doc').textContent = `${docName(q.docId)} · p.${q.page}`;
    $('#p-question').textContent = q.question;
    const box = $('#p-options'); box.innerHTML = '';
    q.options.forEach((o, i) => box.append(h('button', { class: 'option', onclick: () => answer(i) }, h('span', {}, 'ABCD'[i]), o)));
    $('#p-feedback').hidden = true; $('#p-next').hidden = true;
  }

  function answer(choice) {
    const q = session.questions[session.index];
    const ok = choice === q.answer;
    if (ok) session.correct++;
    session.results.push({ docId: q.docId, ok });
    Store.recordAttempt(q, ok, session.mode);
    updateWrongBadge();
    document.querySelectorAll('.option').forEach((b, i) => { b.disabled = true; if (i === q.answer) b.classList.add('correct'); else if (i === choice) b.classList.add('wrong'); });
    const fb = $('#p-feedback'); fb.innerHTML = ''; fb.hidden = false;
    fb.className = 'feedback ' + (ok ? 'ok' : 'no');
    fb.append(h('b', {}, ok ? '🎉 정답이에요!' : `❌ 오답이에요. 정답: ${'ABCD'[q.answer]}. ${q.options[q.answer]}`),
      q.explanation ? h('p', {}, q.explanation) : '',
      h('div', { class: 'quote' }, h('b', {}, '✅ 원문 확인됨 '), `“${q.quote}” `,
        h('button', { class: 'pref', onclick: () => openPage(q.docId, q.page, q.quote) }, `p.${q.page} 원문 보기`)));
    const last = session.index === session.questions.length - 1;
    $('#p-next').textContent = last ? '결과 보기' : '다음 →';
    $('#p-next').hidden = false; $('#p-next').focus();
  }

  function next() {
    if (session.index < session.questions.length - 1) { session.index++; renderQuestion(); return; }
    const n = session.results.length, rate = Math.round(session.correct / n * 100);
    $('#r-title').textContent = session.title + ' 결과';
    $('#r-score').textContent = `${session.correct} / ${n}`;
    $('#r-msg').textContent = rate >= 90 ? '완벽에 가까워요! 🏆' : rate >= 70 ? '잘하고 있어요! 틀린 문제만 한 번 더 볼까요?' : '오답 노트로 약한 부분을 다시 확인해 보세요. 💪';
    const by = {};
    session.results.forEach(r => { by[r.docId] = by[r.docId] || { ok: 0, n: 0 }; by[r.docId].n++; if (r.ok) by[r.docId].ok++; });
    const det = $('#r-detail'); det.innerHTML = '';
    Object.entries(by).forEach(([id, v]) => det.append(h('div', { class: 'detail-row' }, h('span', {}, docName(id)), h('span', {}, `${v.ok}/${v.n} (${Math.round(v.ok / v.n * 100)}%)`))));
    show('result');
  }

  // ---------- 오답 노트 ----------
  function renderWrong() {
    const box = $('#wrong-list'); box.innerHTML = '';
    const items = S().wrong.map(Store.findQuestion).filter(Boolean);
    $('#review-wrong').disabled = !items.length;
    if (!items.length) { box.append(h('p', { class: 'empty' }, '오답이 없어요. 👏')); return; }
    items.forEach(q => box.append(h('div', { class: 'wrong-item' },
      h('div', {}, h('b', {}, q.question), h('p', {}, `${docName(q.docId)} · p.${q.page} · 정답: ${q.options[q.answer]}`)),
      h('button', { class: 'btn ghost', onclick: () => { Store.removeWrong(q.id); updateWrongBadge(); renderWrong(); } }, '노트에서 빼기'))));
  }

  // ---------- 통계 ----------
  function renderStats() {
    const at = S().attempts;
    const ok = at.filter(a => a.correct).length;
    const qTotal = Object.values(S().questions).reduce((s, l) => s + l.length, 0);
    $('#stat-cards').innerHTML = '';
    [['총 풀이', at.length + '문제'], ['전체 정답률', at.length ? Math.round(ok / at.length * 100) + '%' : '-'], ['검증된 문제', qTotal + '개'], ['오답 노트', S().wrong.length + '개']]
      .forEach(([k, v]) => $('#stat-cards').append(h('div', { class: 'stat' }, h('b', {}, v), h('span', {}, k))));
    const rows = S().docs.map(d => {
      const l = at.filter(a => a.docId === d.id);
      return { d, n: l.length, rate: l.length ? Math.round(l.filter(a => a.correct).length / l.length * 100) : null };
    });
    const tried = rows.filter(r => r.n);
    const weakest = tried.length ? tried.reduce((a, b) => (b.rate < a.rate ? b : a)) : null;
    const box = $('#stat-bars'); box.innerHTML = '';
    if (!tried.length) { box.append(h('p', { class: 'muted' }, '아직 푼 문제가 없어요.')); return; }
    if (weakest) box.append(h('p', { class: 'muted' }, `가장 보완이 필요한 강의: `, h('b', {}, weakest.d.name), ` (${weakest.rate}%)`));
    rows.forEach(r => box.append(h('div', { class: 'sbar' + (weakest && r.d.id === weakest.d.id ? ' weak' : '') },
      h('div', { class: 'row' }, h('span', {}, r.d.name), h('span', {}, r.n ? `${r.rate}% · ${r.n}문제` : '풀이 기록 없음')),
      h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${r.rate || 0}%` })))));
  }

  // ---------- 모의고사 ----------
  function renderMock() {
    const box = $('#mock-docs'); box.innerHTML = '';
    const docs = S().docs.filter(d => (S().questions[d.id] || []).length);
    $('#start-mock').disabled = !docs.length;
    if (!docs.length) { box.append(h('p', { class: 'muted' }, '먼저 [학습] → [퀴즈]에서 문제를 만들어 주세요.')); return; }
    docs.forEach(d => box.append(h('label', {}, h('input', { type: 'checkbox', value: d.id, checked: true }), `${d.name} (${S().questions[d.id].length}문제)`)));
  }
  function startMock() {
    const ids = [...document.querySelectorAll('#mock-docs input:checked')].map(i => i.value);
    if (!ids.length) { alert('강의를 하나 이상 골라 주세요.'); return; }
    const pool = shuffle(ids.flatMap(id => S().questions[id].map(q => ({ ...q, docId: id }))));
    const picked = pool.slice(0, Number($('#mock-count').value));
    startSession(`모의고사 (${picked.length}문항${picked.length < Number($('#mock-count').value) ? ' · 저장된 문제 전부' : ''})`, picked, 'mock');
  }

  // ---------- 설정 ----------
  function renderSettings() {
    $('#set-key').value = S().settings.apiKey ? '••••••••' + S().settings.apiKey.slice(-4) : '';
    $('#set-model').value = S().settings.model;
    $('#usage').textContent = `StudyMate가 사용 중인 저장 공간: 약 ${Store.usageKB().toLocaleString()}KB (브라우저 한도는 보통 5MB 안팎)`;
  }
  function saveSettings() {
    const key = $('#set-key').value.trim(), model = $('#set-model').value.trim();
    const patch = {};
    if (key && !key.startsWith('••')) patch.apiKey = key;
    if (model) patch.model = model;
    Store.setSettings(patch);
    setStatus($('#settings-status'), '✅ 저장했어요.');
    renderSettings();
  }

  // ---------- 이벤트 연결 ----------
  document.querySelectorAll('#nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => show(b.dataset.go)));
  $('#load-sample').addEventListener('click', loadSample);
  $('#file').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => handleFiles(e.dataTransfer.files));
  $('#doc-select').addEventListener('change', e => { currentDoc = e.target.value; setStatus($('#summary-status'), ''); setStatus($('#quiz-status'), ''); $('#verify-report').innerHTML = ''; renderSummary(); renderQuizTab(); });
  $('#study-tabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    activeTab = b.dataset.tab;
    document.querySelectorAll('#study-tabs button').forEach(x => x.classList.toggle('active', x === b));
    renderStudy();
  });
  $('#make-summary').addEventListener('click', makeSummary);
  $('#make-quiz').addEventListener('click', makeQuiz);
  $('#start-quiz').addEventListener('click', () => startSession(docName(currentDoc), shuffle((S().questions[currentDoc] || []).map(q => ({ ...q, docId: currentDoc }))), 'quiz'));
  $('#review-wrong').addEventListener('click', () => startSession('오답 복습', shuffle(S().wrong.map(Store.findQuestion).filter(Boolean)), 'review'));
  $('#start-mock').addEventListener('click', startMock);
  $('#p-next').addEventListener('click', next);
  $('#p-quit').addEventListener('click', () => { if (confirm('풀이를 그만할까요? 지금까지 푼 기록은 저장돼요.')) show('study'); });
  $('#pd-close').addEventListener('click', () => $('#page-dialog').close());
  $('#save-settings').addEventListener('click', saveSettings);
  $('#reset-all').addEventListener('click', () => { if (confirm('모든 자료·요약·문제·기록을 지울까요? API 키 설정은 유지됩니다.')) { Store.resetAll(); currentDoc = null; updateWrongBadge(); renderSettings(); } });

  updateWrongBadge();
  renderLibrary();
  if (!S().settings.apiKey) setStatus($('#upload-status'), '💡 처음이라면 [⚙️ 설정]에서 OpenRouter API 키를 먼저 입력해 주세요.');
})();
