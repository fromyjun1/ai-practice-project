// StudyMate — 근거 검증 모듈
// AI가 낸 문제의 '원문 인용(quote)'이 해당 쪽 PDF 텍스트에 실제로 있는지 코드로 확인한다.
(function (root) {
  const MIN_QUOTE = 8;          // 정규화 후 최소 글자 수 (너무 짧은 인용은 근거로 인정하지 않음)
  const PARTIAL_MIN = 15;       // 부분 일치로 인정할 최소 연속 글자 수
  const PARTIAL_RATIO = 0.6;    // 인용문 길이 대비 연속 일치 비율

  // 공백·문장부호·따옴표를 없애고 소문자로 통일 (한글·영문·숫자만 남김)
  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFC')
      .replace(/[^0-9a-zㄱ-ㆎ가-힣]/g, '');
  }

  // 두 문자열의 가장 긴 공통 연속 부분의 길이 (동적 계획법, 1차원 배열)
  function longestCommonRun(a, b) {
    if (!a || !b) return 0;
    let best = 0;
    let prev = new Uint16Array(b.length + 1);
    let cur = new Uint16Array(b.length + 1);
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        cur[j] = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? prev[j - 1] + 1 : 0;
        if (cur[j] > best) best = cur[j];
      }
      [prev, cur] = [cur, prev];
      cur.fill(0);
    }
    return best;
  }

  // 한 쪽의 텍스트에서 인용문을 찾는다
  function matchOnPage(quote, pageText) {
    const q = normalize(quote);
    const p = normalize(pageText);
    if (q.length < MIN_QUOTE) return { ok: false, reason: 'too-short' };
    if (p.includes(q)) return { ok: true, method: 'exact', score: 1 };
    const run = longestCommonRun(q.slice(0, 300), p);
    const need = Math.max(PARTIAL_MIN, Math.ceil(q.length * PARTIAL_RATIO));
    if (run >= Math.min(need, q.length)) return { ok: true, method: 'partial', score: run / q.length };
    return { ok: false, reason: 'not-found', score: run / q.length };
  }

  // 지정한 쪽 → 앞뒤 1쪽 순서로 확인 (PDF 추출 시 문장이 쪽 경계에서 나뉘는 경우 대비)
  function verifyQuote(quote, pages, page) {
    const idx = Number(page) - 1;
    const order = [idx, idx - 1, idx + 1].filter(i => Number.isInteger(i) && i >= 0 && i < pages.length);
    if (!order.length) return { ok: false, reason: 'bad-page' };
    let last = null;
    for (const i of order) {
      const r = matchOnPage(quote, pages[i]);
      if (r.ok) return { ...r, foundPage: i + 1, shifted: i !== idx };
      last = r;
    }
    return last;
  }

  // 문제 형식과 근거를 모두 검사한다
  function verifyQuestion(q, pages) {
    if (!q || typeof q.question !== 'string' || !q.question.trim()) return { ok: false, reason: 'no-question' };
    if (!Array.isArray(q.options) || q.options.length !== 4) return { ok: false, reason: 'options' };
    const opts = q.options.map(o => normalize(o));
    if (new Set(opts).size !== 4 || opts.some(o => !o)) return { ok: false, reason: 'duplicate-options' };
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) return { ok: false, reason: 'answer-index' };
    return verifyQuote(q.quote, pages, q.page);
  }

  const api = { normalize, longestCommonRun, matchOnPage, verifyQuote, verifyQuestion };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SMVerify = api;
})(typeof window !== 'undefined' ? window : globalThis);
