// StudyMate — 저장소 모듈 (브라우저 localStorage)
// 자료 본문은 크기가 커서 자료별 키(sm.doc.<id>)에 따로 저장하고, 나머지는 sm.state 하나에 저장한다.
(function (root) {
  const STATE_KEY = 'sm.state';
  const DOC_PREFIX = 'sm.doc.';
  const empty = () => ({
    docs: [],            // [{ id, name, pageCount, chars, addedAt }]
    summaries: {},       // { docId: { points: [{ point, page }], createdAt } }
    questions: {},       // { docId: [{ id, question, options, answer, explanation, page, quote, verify }] }
    attempts: [],        // [{ qid, docId, correct, at, mode }]
    wrong: [],           // [qid] 오답 노트
    settings: { apiKey: '', model: 'openrouter/free' },
  });

  class StorageFullError extends Error {}

  function read(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch (e) {
      if (e && (e.name === 'QuotaExceededError' || e.code === 22)) throw new StorageFullError('브라우저 저장 공간이 가득 찼어요. 자료함에서 오래된 자료를 삭제해 주세요.');
      throw e;
    }
  }

  let state = Object.assign(empty(), read(STATE_KEY, {}));
  state.settings = Object.assign(empty().settings, state.settings);
  // 무료 제공이 끝난 예전 기본 모델은 자동으로 무료 모델 라우터로 바꾼다
  if (state.settings.model === 'deepseek/deepseek-chat-v3.1:free') state.settings.model = 'openrouter/free';
  const save = () => write(STATE_KEY, state);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const Store = {
    StorageFullError,
    get state() { return state; },
    save,
    uid,

    addDoc(name, pages) {
      const id = uid();
      write(DOC_PREFIX + id, pages);        // 본문 먼저 저장 (용량 초과 시 목록에 넣지 않음)
      state.docs.push({ id, name, pageCount: pages.length, chars: pages.reduce((s, p) => s + p.length, 0), addedAt: Date.now() });
      save();
      return id;
    },
    getPages(id) { return read(DOC_PREFIX + id, []); },
    getDoc(id) { return state.docs.find(d => d.id === id); },
    removeDoc(id) {
      const qids = new Set((state.questions[id] || []).map(q => q.id));
      state.docs = state.docs.filter(d => d.id !== id);
      delete state.summaries[id];
      delete state.questions[id];
      state.wrong = state.wrong.filter(q => !qids.has(q));
      state.attempts = state.attempts.filter(a => a.docId !== id);
      try { localStorage.removeItem(DOC_PREFIX + id); } catch {}
      save();
    },

    setSummary(docId, points) { state.summaries[docId] = { points, createdAt: Date.now() }; save(); },
    addQuestions(docId, list) { state.questions[docId] = (state.questions[docId] || []).concat(list); save(); },
    findQuestion(qid) {
      for (const [docId, list] of Object.entries(state.questions)) {
        const q = list.find(x => x.id === qid);
        if (q) return { ...q, docId };
      }
      return null;
    },

    recordAttempt(q, correct, mode) {
      state.attempts.push({ qid: q.id, docId: q.docId, correct, at: Date.now(), mode });
      if (!correct && !state.wrong.includes(q.id)) state.wrong.push(q.id);
      if (correct && mode === 'review') state.wrong = state.wrong.filter(id => id !== q.id);  // 오답 복습에서 맞히면 노트에서 제거
      save();
    },
    removeWrong(qid) { state.wrong = state.wrong.filter(id => id !== qid); save(); },

    setSettings(patch) { Object.assign(state.settings, patch); save(); },
    usageKB() {
      let total = 0;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('sm.')) total += (localStorage.getItem(k) || '').length * 2; } } catch {}
      return Math.round(total / 1024);
    },
    resetAll() {
      state.docs.forEach(d => { try { localStorage.removeItem(DOC_PREFIX + d.id); } catch {} });
      const keep = state.settings;
      state = empty(); state.settings = keep; save();
    },
  };
  root.SMStore = Store;
})(window);
