// 근거 검증 로직 단위 테스트 — 실행: node tests/verify.test.js
const assert = require('assert');
const V = require('../js/verify.js');

const pages = [
  '1장 소개 바이브 코딩은 AI와 대화를 주고받으며 프로그램을 구현하는 새로운 개발 패러다임이다.',
  'API 키는 .env 파일에 저장하고, .gitignore에 등록해 깃허브에 올라가지 않도록 한다.',
  'MCP(Model Context Protocol)는 AI 모델이 외부 데이터, 도구, 서비스와 연결될 때 사용하는 표준화된 통신 규약이다.',
];
const base = { question: 'Q', options: ['가', '나', '다', '라'], answer: 1 };
let passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('  ✅', name); } catch (e) { console.log('  ❌', name, '-', e.message); process.exitCode = 1; } }

console.log('verify.js');
t('정확히 일치하면 통과', () => assert.strictEqual(V.verifyQuote('AI와 대화를 주고받으며 프로그램을 구현하는', pages, 1).method, 'exact'));
t('띄어쓰기·문장부호가 달라도 통과', () => assert.ok(V.verifyQuote('API키는 .env파일에 저장하고 , .gitignore에 등록해', pages, 2).ok));
t('대소문자 차이 무시', () => assert.ok(V.verifyQuote('mcp(model context protocol)는 ai 모델이', pages, 3).ok));
t('원문에 없는 문장은 실패', () => assert.strictEqual(V.verifyQuote('MCP는 2019년 구글이 발표한 데이터베이스 엔진이다', pages, 3).ok, false));
t('조금 바꿔 쓴 긴 인용은 부분 일치로 통과', () => {
  const r = V.verifyQuote('AI 모델이 외부 데이터, 도구, 서비스와 연결될 때 쓰는 표준화된 통신 규약', pages, 3);
  assert.ok(r.ok); assert.strictEqual(r.method, 'partial');
});
t('쪽 번호가 1쪽 어긋나면 옆 쪽에서 찾고 실제 쪽을 알려 줌', () => {
  const r = V.verifyQuote('.gitignore에 등록해 깃허브에 올라가지 않도록', pages, 3);
  assert.ok(r.ok); assert.strictEqual(r.foundPage, 2); assert.strictEqual(r.shifted, true);
});
t('2쪽 이상 떨어진 쪽은 찾지 않음', () => assert.strictEqual(V.verifyQuote('바이브 코딩은 AI와 대화를 주고받으며', pages, 3).ok, false));
t('너무 짧은 인용은 실패', () => assert.strictEqual(V.verifyQuote('AI', pages, 1).reason, 'too-short'));
t('존재하지 않는 쪽 번호는 실패', () => assert.strictEqual(V.verifyQuote('바이브 코딩은 AI와 대화를', pages, 9).reason, 'bad-page'));
t('보기가 4개가 아니면 실패', () => assert.strictEqual(V.verifyQuestion({ ...base, options: ['a', 'b', 'c'], page: 1, quote: '바이브 코딩은 AI와 대화를' }, pages).reason, 'options'));
t('보기가 중복되면 실패', () => assert.strictEqual(V.verifyQuestion({ ...base, options: ['a', 'b', 'b ', 'c'], page: 1, quote: '바이브 코딩은 AI와 대화를' }, pages).reason, 'duplicate-options'));
t('정답 번호가 범위를 벗어나면 실패', () => assert.strictEqual(V.verifyQuestion({ ...base, answer: 4, page: 1, quote: '바이브 코딩은 AI와 대화를' }, pages).reason, 'answer-index'));
t('형식과 근거가 모두 맞으면 통과', () => assert.ok(V.verifyQuestion({ ...base, page: 2, quote: 'API 키는 .env 파일에 저장하고' }, pages).ok));
console.log(`\n${passed}개 통과`);
