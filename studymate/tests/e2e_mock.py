# StudyMate 브라우저 자동 테스트 — 실제 PDF + 가짜 AI 응답(지어낸 인용·중복 보기 포함)으로 전체 흐름을 검사한다.
# 준비: pip install playwright && playwright install chromium, tests 폴더에서 npm i pdfjs-dist@3.11.174
import asyncio, json, re, pathlib
from playwright.async_api import async_playwright
import sys
HERE = pathlib.Path(__file__).resolve().parent
APP = HERE.parent / 'index.html'
NM = HERE / 'node_modules/pdfjs-dist/build'   # tests 폴더에서: npm i pdfjs-dist@3.11.174
PDFS = sys.argv[1:3]   # 사용법: python tests/e2e_mock.py 강의1.pdf 강의2.pdf
log = {'calls': 0}; MODE = {'status': 200}

def fake_reply(prompt):
    pages = re.findall(r'\[p\.(\d+)\] (.+)', prompt)
    pages = [(int(n), t) for n, t in pages if len(t) > 60]
    if '요약하세요' in prompt:
        return json.dumps([{"point": f"{t[:40]}에 관한 내용", "page": n} for n, t in pages[:4]], ensure_ascii=False)
    qs = []
    for k, (n, t) in enumerate(pages[:4]):
        qs.append({"question": f"p.{n}에서 설명한 내용으로 옳은 것은?", "options": [f"보기{k}A", f"보기{k}B", f"보기{k}C", f"보기{k}D"],
                   "answer": k % 4, "explanation": "강의자료 내용입니다.", "page": n, "quote": t[10:50]})
    n0 = pages[0][0]
    qs.append({"question": "지어낸 근거 문제", "options": ["가", "나", "다", "라"], "answer": 0, "explanation": "", "page": n0, "quote": "이 문장은 강의자료 어디에도 없는 지어낸 내용입니다"})
    qs.append({"question": "보기 중복 문제", "options": ["가", "가", "다", "라"], "answer": 0, "explanation": "", "page": n0, "quote": pages[0][1][5:45]})
    return "```json\n" + json.dumps(qs, ensure_ascii=False) + "\n```"

async def main():
    async with async_playwright() as pw:
        b = await pw.chromium.launch(args=['--no-sandbox'])
        p = await b.new_page(viewport={'width': 1280, 'height': 860})
        errs = []; p.on('pageerror', lambda e: errs.append(str(e))); p.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        async def cdn(route): await route.fulfill(path=str(NM / route.request.url.rsplit('/', 1)[1]), content_type='application/javascript')
        async def ai(route):
            log['calls'] += 1
            if MODE['status'] != 200: return await route.fulfill(status=MODE['status'], json={})
            prompt = json.loads(route.request.post_data)['messages'][1]['content']
            await route.fulfill(json={"choices": [{"message": {"content": fake_reply(prompt)}}]})
        await p.route('https://cdnjs.cloudflare.com/**', cdn); await p.route('https://openrouter.ai/**', ai)
        await p.goto(APP.as_uri()); await p.wait_for_timeout(500)
        # 키 없이 요약 → 안내
        await p.set_input_files('#file', PDFS)
        await p.wait_for_function('document.querySelectorAll(".doc").length === 2', timeout=60000)
        print('1 upload:', await p.text_content('#upload-status'))
        await p.screenshot(path=str(HERE / 'shot_sm_library.png'))
        await p.locator('.doc button:has-text("학습하기")').first.click()
        await p.click('#make-summary'); await p.wait_for_timeout(300)
        print('2 no key:', await p.text_content('#summary-status'))
        # 설정
        await p.click('nav button[data-view=settings]'); await p.fill('#set-key', 'sk-or-v1-testkey9999'); await p.click('#save-settings')
        print('3 settings masked:', await p.input_value('#set-key'))
        # 요약
        await p.click('nav button[data-view=study]'); await p.click('#make-summary')
        await p.wait_for_selector('#summary-list li', timeout=20000)
        print('4 summary items:', await p.locator('#summary-list li').count(), '|', await p.text_content('#summary-status'))
        await p.locator('.pref').first.click(); await p.wait_for_timeout(200)
        print('5 page dialog:', (await p.text_content('#pd-title')), len(await p.text_content('#pd-text')), 'chars'); await p.click('#pd-close')
        # 퀴즈 생성 + 검증
        await p.click('#study-tabs button[data-tab=quiz]'); await p.select_option('#q-count', '5'); await p.click('#make-quiz')
        await p.wait_for_selector('.report', timeout=20000)
        print('6 verify:', await p.text_content('.report b'))
        await p.click('.report summary'); print('   rejected:', await p.locator('.report li').all_text_contents())
        await p.screenshot(path=str(HERE / 'shot_sm_quiz.png'), full_page=True)
        # 풀이: 첫 번째 보기 계속 선택
        await p.click('#start-quiz')
        n = int((await p.text_content('#p-progress')).split('/')[1])
        for i in range(n):
            await p.locator('.option').first.click()
            if i == 0: await p.screenshot(path=str(HERE / 'shot_sm_player.png'))
            await p.click('#p-next')
        print('7 result:', await p.text_content('#r-score'), '| wrong badge:', await p.text_content('#wrong-count'))
        # 오답 복습: 정답 클릭
        await p.click('nav button[data-view=wrong]'); w = await p.locator('.wrong-item').count()
        await p.click('#review-wrong')
        for i in range(w):
            ans = await p.evaluate('''() => { const t = document.querySelector('#p-question').textContent;
                for (const l of Object.values(SMStore.state.questions)) { const q = l.find(x => x.question === t); if (q) return q.answer; } }''')
            # 같은 질문 텍스트가 여러 강의에 있을 수 있어 보기 텍스트로 확인
            await p.locator('.option').nth(ans).click(); await p.click('#p-next')
        await p.click('nav button[data-view=wrong]')
        print('8 wrong before/after review:', w, '->', await p.locator('.wrong-item').count())
        # 다른 강의도 문제 만들고 모의고사
        await p.click('nav button[data-view=study]'); await p.select_option('#doc-select', index=1)
        await p.click('#study-tabs button[data-tab=quiz]'); await p.click('#make-quiz'); await p.wait_for_selector('.report', timeout=20000)
        await p.click('nav button[data-view=mock]'); await p.select_option('#mock-count', '10'); await p.click('#start-mock')
        m = int((await p.text_content('#p-progress')).split('/')[1])
        for i in range(m): await p.locator('.option').nth(1).click(); await p.click('#p-next')
        print('9 mock:', await p.text_content('#r-score'), '|', await p.locator('#r-detail .detail-row').all_text_contents())
        await p.click('nav button[data-view=stats]'); await p.screenshot(path=str(HERE / 'shot_sm_stats.png'), full_page=True)
        print('10 stats:', await p.locator('#stat-cards .stat').all_text_contents())
        # 429 처리
        MODE['status'] = 429; await p.click('nav button[data-view=study]'); await p.click('#study-tabs button[data-tab=summary]'); await p.click('#make-summary'); await p.wait_for_timeout(400)
        print('11 rate limit:', await p.text_content('#summary-status'))
        # 새로고침 후 유지
        await p.reload(); await p.wait_for_timeout(500)
        print('12 after reload docs:', await p.locator('.doc').count(), '| errors:', errs, '| AI calls:', log['calls'])
        await b.close()
asyncio.run(main())
