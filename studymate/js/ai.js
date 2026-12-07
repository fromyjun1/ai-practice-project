// StudyMate — PDF 텍스트 추출과 AI 호출 모듈
(function (root) {
  const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
  const CHUNK_CHARS = 12000;
  const SYSTEM = [
    '당신은 대학 강의자료로 복습 자료를 만드는 조교입니다.',
    '규칙 1. 반드시 제공된 강의자료 텍스트만 근거로 작성하고, 자료에 없는 내용은 절대 만들지 마세요.',
    '규칙 2. 모든 항목에 근거 쪽 번호(page)를 적으세요. 쪽 번호는 텍스트의 [p.N] 표시를 따릅니다.',
    '규칙 3. 지시한 JSON 형식으로만 답하고, 다른 설명은 쓰지 마세요.',
    '규칙 4. 한국어로 작성하세요.',
  ].join('\n');

  class AIError extends Error {}

  // ---------- PDF ----------
  async function extractPages(file, onProgress) {
    if (!root.pdfjsLib) throw new AIError('PDF 엔진을 불러오지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.');
    const pdf = await root.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      pages.push(content.items.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim());
      if (onProgress) onProgress(i, pdf.numPages);
    }
    return pages;
  }

  // 쪽 단위로 묶어서 한 번에 보낼 분량을 나눈다. 각 쪽 앞에 [p.N] 표시를 붙여 근거 쪽을 알 수 있게 한다.
  function chunkPages(pages, limit = CHUNK_CHARS) {
    const chunks = [];
    let cur = { text: '', from: 1, to: 1 };
    pages.forEach((t, i) => {
      if (!t) return;
      const piece = `[p.${i + 1}] ${t.slice(0, limit)}\n`;
      if (cur.text && cur.text.length + piece.length > limit) { chunks.push(cur); cur = { text: '', from: i + 1, to: i + 1 }; }
      if (!cur.text) cur.from = i + 1;
      cur.text += piece; cur.to = i + 1;
    });
    if (cur.text) chunks.push(cur);
    return chunks;
  }

  // ---------- API ----------
  function settings() { return root.SMStore.state.settings; }

  async function chat(userPrompt) {
    const { apiKey, model } = settings();
    if (!apiKey) throw new AIError('API 키가 없어요. [설정]에서 OpenRouter API 키를 입력해 주세요.');
    let res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'StudyMate' },
        body: JSON.stringify({ model, temperature: 0.3, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: userPrompt }] }),
      });
    } catch { throw new AIError('AI 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'); }
    if (res.status === 401) throw new AIError('API 키가 올바르지 않아요. [설정]에서 다시 확인해 주세요.');
    if (res.status === 402) throw new AIError('이 모델을 쓰려면 크레딧이 필요해요. [설정]에서 무료 모델(:free)로 바꿔 주세요.');
    if (res.status === 404) throw new AIError('모델을 찾을 수 없어요. 무료 제공이 끝난 모델일 수 있어요. [설정]의 모델 칸에 openrouter/free 를 넣어 보세요.');
    if (res.status === 429) throw new AIError('무료 모델 사용 한도를 넘었어요. 1분쯤 뒤에 다시 시도해 주세요.');
    if (!res.ok) throw new AIError(`AI 요청이 실패했어요. (오류 ${res.status})`);
    const data = await res.json().catch(() => null);
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) throw new AIError('AI가 빈 응답을 보냈어요. 다시 시도해 주세요.');
    return content;
  }

  function parseJSONArray(text) {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    const body = fenced ? fenced[1] : text;
    const s = body.indexOf('['), e = body.lastIndexOf(']');
    if (s === -1 || e <= s) throw new Error('no json array');
    const arr = JSON.parse(body.slice(s, e + 1));
    if (!Array.isArray(arr)) throw new Error('not array');
    return arr;
  }

  // JSON 형식을 어기면 한 번 더 요청한다
  async function chatJSON(prompt) {
    try { return parseJSONArray(await chat(prompt)); }
    catch (e) {
      if (e instanceof AIError) throw e;
      try { return parseJSONArray(await chat(prompt + '\n\n주의: 앞 응답이 JSON 형식이 아니었습니다. JSON 배열 하나만 출력하세요.')); }
      catch (e2) { if (e2 instanceof AIError) throw e2; throw new AIError('AI 응답 형식을 해석하지 못했어요. 다시 시도해 주세요.'); }
    }
  }

  // ---------- 요약 ----------
  async function summarize(pages, onProgress) {
    const chunks = chunkPages(pages);
    const per = chunks.length === 1 ? 8 : Math.max(3, Math.ceil(12 / chunks.length));
    const out = [];
    for (let i = 0; i < chunks.length; i++) {
      if (onProgress) onProgress(i + 1, chunks.length);
      const arr = await chatJSON(`아래 강의자료(p.${chunks[i].from}~p.${chunks[i].to})의 핵심 내용을 ${per}개 이내로 요약하세요.
형식: [{"point": "핵심 내용 한두 문장", "page": 근거 쪽 번호(숫자)}]

강의자료:
${chunks[i].text}`);
      arr.forEach(x => {
        const page = parseInt(x && x.page, 10);
        if (x && x.point && page >= 1 && page <= pages.length) out.push({ point: String(x.point), page });
      });
    }
    if (!out.length) throw new AIError('요약을 만들지 못했어요. 다시 시도해 주세요.');
    return out;
  }

  // ---------- 퀴즈 생성 + 근거 검증 ----------
  async function generateQuestions(pages, count, onProgress) {
    const chunks = chunkPages(pages);
    const per = Math.max(2, Math.ceil(count / chunks.length));
    const created = [];
    for (let i = 0; i < chunks.length && created.length < count * 1.5; i++) {
      if (onProgress) onProgress(i + 1, chunks.length);
      const arr = await chatJSON(`아래 강의자료로 복습용 4지선다 문제 ${per}개를 만드세요.
- 강의의 핵심 개념을 묻고, 정답이 강의자료에 분명히 나와 있어야 합니다.
- quote에는 정답의 근거가 되는 문장을 강의자료에서 **그대로 복사**하세요(20~80자, 바꾸어 쓰지 말 것).
- page에는 quote가 있는 쪽 번호를 적으세요.
- 오답 보기는 그럴듯하지만 강의자료 기준으로 분명히 틀린 내용이어야 합니다.
형식: [{"question": "문제", "options": ["보기1","보기2","보기3","보기4"], "answer": 정답 인덱스(0~3), "explanation": "해설", "page": 쪽 번호, "quote": "원문 인용"}]

강의자료:
${chunks[i].text}`);
      arr.forEach(x => created.push({
        id: root.SMStore.uid(),
        question: String((x && x.question) || ''),
        options: Array.isArray(x && x.options) ? x.options.map(String) : [],
        answer: Number.isInteger(x && x.answer) ? x.answer : parseInt(x && x.answer, 10),
        explanation: String((x && x.explanation) || ''),
        page: parseInt(x && x.page, 10),
        quote: String((x && x.quote) || ''),
      }));
    }
    const verified = [], rejected = [];
    created.forEach(q => {
      const v = root.SMVerify.verifyQuestion(q, pages);
      if (v && v.ok) { if (v.foundPage) q.page = v.foundPage; q.verify = v.method; verified.push(q); }
      else rejected.push({ ...q, reason: v ? v.reason : 'unknown' });
    });
    return { verified: verified.slice(0, count), created: created.length, rejected };
  }

  root.SMAI = { AIError, extractPages, chunkPages, summarize, generateQuestions, parseJSONArray };
})(window);
