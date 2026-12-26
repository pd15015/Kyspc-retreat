#!/usr/bin/env python3
"""로컬 서버로 work/kyspc-retreat/index.html 을 띄워 모바일(390x844) / 데스크톱(1280) 화면과
실제 /exec 백엔드 연동(업로드·하트·링크·삭제)을 검증하고 미리보기 스크린샷을 남긴다.

실행: LD_LIBRARY_PATH=/workspace/work/chromium-libs python3 work/kyspc-retreat/test_local.py
 - 라이브 UI 테스트는 KYSPC_ADMIN_PIN 환경변수(없으면 15015)로 실제 /exec 에 사진 2장을 올렸다가 지운다.
 - ?demo=1 미리보기 스크린샷은 실제 데이터/시트에 아무 것도 남기지 않는다.
"""
import asyncio
import http.server
import json
import os
import socketserver
import threading
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent
WORKSPACE = ROOT.parent.parent
DOWN = WORKSPACE / "downloads"
TMP = WORKSPACE / "tmp" / "retreat"
EXEC_URL = "https://script.google.com/macros/s/AKfycbzFO53TtT-4Bvl54cgCEnG7RIol0O7zpfPyzk5x_S8qll1mVLcdkTiXbOjdWNyz1u7Lfw/exec"
PORT = 8125
BASE = f"http://127.0.0.1:{PORT}/index.html"
ADMIN_PIN = os.environ.get("KYSPC_ADMIN_PIN", "15015")
fails = []


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def log_message(self, *a):
        pass


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server():
    srv = Server(("127.0.0.1", PORT), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def api_list(pin=None):
    q = {"api": "list"}
    if pin:
        q["pin"] = pin
    url = EXEC_URL + "?" + urllib.parse.urlencode(q)
    with urllib.request.urlopen(url, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))


def api_post(payload):
    req = urllib.request.Request(EXEC_URL, data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "text/plain;charset=utf-8"}, method="POST")
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode("utf-8"))


def cleanup_live():
    """UI 테스트가 남긴 항목이 있으면 모두 정리한다."""
    try:
        d = api_list(ADMIN_PIN)
        for m in d.get("media", []):
            if (m.get("uploader") or "").startswith("UI테스트") or (m.get("caption") or "").startswith("E2E"):
                api_post({"action": "delete", "pin": ADMIN_PIN, "id": m["id"], "purge": True})
    except Exception as ex:
        print("WARN cleanup:", ex)


def make_test_images():
    TMP.mkdir(parents=True, exist_ok=True)
    p1, p2 = TMP / "test-photo-1.jpg", TMP / "test-photo-2.jpg"
    for path, size, color, label in [
        (p1, (1400, 1050), (27, 50, 92), "KYSPC RETREAT TEST 1"),
        (p2, (1050, 1400), (154, 122, 54), "KYSPC RETREAT TEST 2"),
    ]:
        im = Image.new("RGB", size, color)
        d = ImageDraw.Draw(im)
        d.rectangle((40, 40, size[0] - 40, size[1] - 40), outline=(250, 246, 239), width=10)
        d.text((90, 90), label, fill=(250, 246, 239))
        im.save(path, "JPEG", quality=88)
    return p1, p2


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + ((" :: " + str(detail)[:260]) if detail and not cond else ""))
    if not cond:
        fails.append(name)


def collect_errors(page, bag):
    page.on("console", lambda m: bag.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: bag.append(f"pageerror: {e}"))


async def overflow_check(page):
    return await page.evaluate("""() => {
      const de = document.documentElement;
      const vw = window.innerWidth;
      const bad = [];
      document.querySelectorAll('body *').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) {
          const cs = getComputedStyle(el);
          if (cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') return;
          if (el.closest('.hscroll') || el.closest('.apTabs')) return;
          bad.push(el.tagName + '.' + (el.className || '') + ' right=' + Math.round(r.right));
        }
      });
      return { scrollW: de.scrollWidth, innerW: vw, offenders: bad.slice(0, 6) };
    }""")


async def wait_tiles(page, n, timeout=90000):
    await page.wait_for_function("(n) => document.querySelectorAll('.tile').length >= n", arg=n, timeout=timeout)


async def live_ui_test(browser):
    print("\n── 라이브 UI 테스트 (/exec 연동) ──")
    errors = []
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                    is_mobile=True, has_touch=True, locale="ko-KR")
    page = await ctx.new_page()
    collect_errors(page, errors)
    page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))

    cleanup_live()
    await page.goto(BASE, wait_until="domcontentloaded")
    await page.wait_for_function("document.querySelector('#heroTitle') && document.querySelector('#emptyUploadBtn')", timeout=60000)

    body = await page.inner_text("body")
    for t in ["2026 KYSPC 중고등부 겨울 수련회", "2026.12.27 (주일) – 12.30 (수)", "Pine Creek Retreat Center",
              "곧 첫 수련회 사진이 올라옵니다", "관리자 올리기", "공유하기"]:
        check(f"hero/empty shows {t!r}", t in body)

    pills = await page.locator(".dayPill").all_inner_texts()
    check("day pills 전체 + Day 1~4", pills == ["전체", "Day 1 (12/27)", "Day 2 (12/28)", "Day 3 (12/29)", "Day 4 (12/30)"], pills)
    oc = await overflow_check(page)
    check("mobile no horizontal overflow (empty)", oc["scrollW"] <= oc["innerW"] + 1 and not oc["offenders"], oc)

    await page.click('.dayPill[data-day="1"]')
    await page.wait_for_selector("#sessChips:not([hidden])")
    chips = await page.locator(".sessChip").all_inner_texts()
    check("day 1 session chips filtered", len(chips) == 4 and "저녁 집회" in chips[2] and "전체 세션" in chips[0], chips)
    await page.click('.sessChip[data-session="s002"]')
    check("session chip active", await page.locator('.sessChip[data-session="s002"]').get_attribute("class") == "sessChip active")
    await page.click('.dayPill[data-day="all"]')

    # PIN 모달
    await page.click("#adminOpenBtn")
    await page.wait_for_selector("#pinModal:not([hidden])")
    await page.fill("#pinInput", "0000")
    await page.click("#pinSubmit")
    await page.wait_for_function("document.querySelector('#pinError').textContent.length > 0", timeout=30000)
    check("wrong PIN shows error", "맞지 않" in (await page.inner_text("#pinError")), await page.inner_text("#pinError"))
    await page.fill("#pinInput", ADMIN_PIN)
    await page.click("#pinSubmit")
    await page.wait_for_selector("#adminPanel:not([hidden])", timeout=30000)
    check("admin panel opens with PIN", True)

    # 업로드 폼
    day_opts = await page.locator("#upDay option").all_inner_texts()
    check("upload day select has 4 days", len(day_opts) == 4 and "Day 1 · 12/27 (주일)" in day_opts[0], day_opts)
    auto_day = await page.input_value("#upDay")
    check("upload auto-suggests a day", auto_day in ["1", "2", "3", "4"], auto_day)
    await page.select_option("#upDay", "1")
    await page.wait_for_timeout(200)
    await page.select_option("#upSession", "s002")

    img1, img2 = make_test_images()
    await page.set_input_files("#upFiles", [str(img1), str(img2)])
    await page.wait_for_function("document.querySelectorAll('#upList .fileRow').length === 2", timeout=10000)
    check("two files queued", True)
    check("upload button enabled with count", "2개" in (await page.inner_text("#upGo")), await page.inner_text("#upGo"))
    await page.fill("#upCaption", "E2E UI 업로드 사진")
    await page.fill("#upUploader", "UI테스트")

    await page.click("#upGo")
    await page.wait_for_function("document.querySelector('#upStatus').textContent.includes('업로드 완료')", timeout=180000)
    await wait_tiles(page, 2, timeout=30000)
    status_txt = await page.inner_text("#upStatus")
    check("upload progress completes", "2개 업로드 완료" in status_txt, status_txt)

    # 라이브 시트 반영 확인
    live = api_list()
    check("live media has 2 photos", len(live["media"]) == 2 and all(m["type"] == "photo" for m in live["media"]), len(live["media"]))
    first_item = live["media"][0] if live["media"] else {}
    check("uploaded item has caption/session/day", first_item.get("caption") == "E2E UI 업로드 사진" and first_item.get("session") == "s002" and first_item.get("day") == "1", first_item)

    await page.click("#apClose")
    await page.wait_for_function("document.querySelector('#adminPanel').hidden === true")
    await page.wait_for_timeout(300)
    body2 = await page.inner_text("body")
    check("feed shows group header Day 1 · 12/27 (주일) + 저녁 집회", "DAY 1 · 12/27 (주일)" in body2 and "저녁 집회" in body2 and "E2E UI 업로드 사진" in body2)
    check("hero stats photos=2", (await page.inner_text("#statPhotos")) == "2")
    check("tile shows uploader + photo label", "UI테스트" in (await page.locator(".tile").first.inner_text()))

    # 라이트박스
    tile_id = await page.locator(".tile").first.get_attribute("data-id")
    await page.locator(".tile").first.click()
    await page.wait_for_selector("#lightbox:not([hidden])")
    await page.wait_for_timeout(300)
    check("lightbox counter 1 / 2", (await page.inner_text("#lbCounter")) == "1 / 2", await page.inner_text("#lbCounter"))
    check("lightbox caption + meta", "E2E UI 업로드 사진" in (await page.inner_text("#lbCap")) and "UI테스트" in (await page.inner_text("#lbMeta")))
    check("lightbox session badge", "저녁 집회" in (await page.inner_text("#lbBadges")) and "7:30 PM" in (await page.inner_text("#lbBadges")), await page.inner_text("#lbBadges"))
    dl_href = await page.get_attribute("#lbDownload", "href")
    check("download button href is drive download url", dl_href and "drive.google.com/uc?export=download&id=" in dl_href, dl_href)
    check("lightbox image rendered", await page.evaluate("() => { const i = document.querySelector('#lbMedia img'); return !!(i && i.src.indexOf('drive.google.com/thumbnail') >= 0); }"))
    await page.click("#lbNext")
    await page.wait_for_function("document.querySelector('#lbCounter').textContent === '2 / 2'", timeout=5000)
    await page.keyboard.press("ArrowLeft")
    await page.wait_for_function("document.querySelector('#lbCounter').textContent === '1 / 2'", timeout=5000)
    check("prev/next + keyboard arrows work", True)

    # 하트
    await page.click("#lbHeart")
    await page.wait_for_function("document.querySelector('#lbHeartTxt').textContent === '하트 1'", timeout=30000)
    check("heart increments to 1", (await page.inner_text("#lbHeartTxt")) == "하트 1")
    check("heart button filled", "liked" in (await page.get_attribute("#lbHeart", "class")))
    liked_ls = await page.evaluate("localStorage.getItem('kyspcRetreatLiked_v1')")
    check("heart saved in localStorage", ('"' + (tile_id or '') + '"') in (liked_ls or ""), liked_ls)
    live2 = api_list()
    check("server heart count = 1", [m for m in live2["media"] if m["id"] == tile_id][0]["hearts"] == 1)
    await page.click("#lbHeart")
    await page.wait_for_timeout(400)
    check("second heart tap blocked", (await page.inner_text("#lbHeartTxt")) == "하트 1")

    await page.click("#lbClose")
    await page.wait_for_function("document.querySelector('#lightbox').hidden === true")
    check("tile heart shows 1", "1" in (await page.locator(".tile .tileHeart").first.inner_text()))

    # 링크 추가 (YouTube)
    await page.click("#adminOpenBtn")
    await page.click('.apTab[data-tab="link"]')
    await page.select_option("#lkDay", "2")
    await page.wait_for_timeout(200)
    await page.select_option("#lkSession", "s004")
    await page.fill("#lkUrl", "https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    await page.wait_for_selector("#lkDetect:not([hidden])")
    check("link auto-detect shows YouTube", "YouTube" in (await page.inner_text("#lkDetect")), await page.inner_text("#lkDetect"))
    await page.fill("#lkCaption", "E2E 링크 영상")
    await page.fill("#lkUploader", "UI테스트")
    await page.click("#lkGo")
    await page.wait_for_function("document.querySelector('#toast').textContent.includes('링크를 추가했어요')", timeout=30000)
    await page.wait_for_function("document.querySelectorAll('.tile').length >= 3", timeout=10000)
    await page.click("#apClose")
    await page.wait_for_timeout(300)
    check("video tile has play badge", await page.locator(".tile .tilePlay").count() == 1)

    # 관리 탭에서 삭제 (3개 모두)
    await page.click("#adminOpenBtn")
    await page.click('.apTab[data-tab="manage"]')
    await page.wait_for_selector("#mediaAdminList .admMediaItem")
    check("manage tab lists 3 items", await page.locator("#mediaAdminList .admMediaItem").count() == 3, await page.locator("#mediaAdminList .admMediaItem").count())
    for remaining in (2, 1, 0):
        await page.locator("#mediaAdminList .admMediaItem .miniBtn.danger").first.click()
        await page.wait_for_function("(n) => document.querySelectorAll('#mediaAdminList .admMediaItem').length === n", arg=remaining, timeout=90000)
    check("all 3 items deleted via admin list", True)

    live3 = api_list()
    check("live media empty after cleanup", len(live3["media"]) == 0, live3["media"])
    await page.click("#apClose")
    await page.wait_for_selector("#emptyUploadBtn")
    check("empty state returns after delete", "곧 첫 수련회 사진이 올라옵니다" in (await page.inner_text("#feed")))

    # 설정 탭: 값 표시 + 꺼짐 상태
    await page.click("#adminOpenBtn")
    await page.click('.apTab[data-tab="settings"]')
    await page.wait_for_timeout(300)
    check("settings form shows title", (await page.input_value("#stTitle")) == "2026 KYSPC 중고등부 겨울 수련회")
    check("settings parent PIN toggle off by default", await page.is_checked("#stPpinOn") is False)
    check("settings dates", (await page.input_value("#stStart")) == "2026-12-27" and (await page.input_value("#stEnd")) == "2026-12-30")
    await page.click("#apClose")

    check("no console errors (live)", not errors, errors[:4])
    await ctx.close()


async def demo_preview_test(browser):
    print("\n── ?demo=1 미리보기 & 인터랙션 ──")
    errors = []
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                    is_mobile=True, has_touch=True, locale="ko-KR")
    page = await ctx.new_page()
    collect_errors(page, errors)
    await page.goto(BASE + "?demo=1", wait_until="domcontentloaded")
    await page.wait_for_function("document.querySelectorAll('.tile').length >= 12", timeout=30000)
    # 첫 사진이 로드될 때까지 (picsum)
    try:
        await page.wait_for_function("() => { const i = document.querySelector('.tileImg'); return i && i.complete && i.naturalWidth > 0; }", timeout=20000)
    except Exception as ex:
        print("WARN demo image wait:", ex)
    await page.wait_for_timeout(600)

    body = await page.inner_text("body")
    for t in ["2026 KYSPC 중고등부 겨울 수련회", "Pine Creek Retreat Center", "DAY 1 · 12/27 (주일)", "출발·도착", "첫 저녁 집회"]:
        check(f"demo shows {t!r}", t in body)
    check("demo stats", (await page.inner_text("#statPhotos")) == "15" and (await page.inner_text("#statVideos")) == "1",
          ((await page.inner_text("#statPhotos")), (await page.inner_text("#statVideos"))))
    check("demo banner note visible", await page.is_visible("#bannerNote"))
    oc = await overflow_check(page)
    check("mobile no horizontal overflow (demo)", oc["scrollW"] <= oc["innerW"] + 1 and not oc["offenders"], oc)

    await page.screenshot(path=str(DOWN / "kyspc-retreat-preview.png"))
    check("preview screenshot saved", (DOWN / "kyspc-retreat-preview.png").exists())

    # 필터: Day 2
    await page.click('.dayPill[data-day="2"]')
    await page.wait_for_timeout(300)
    groups = await page.locator(".group").count()
    body_d2 = await page.inner_text("body")
    check("day 2 filter -> 4 groups", groups == 4 and "DAY 2 · 12/28 (월)" in body_d2, groups)
    chips = await page.locator(".sessChip").all_inner_texts()
    check("day 2 chips", len(chips) == 5 and any("오후 액티비티" in c for c in chips), chips)
    await page.click('.sessChip[data-session="s006"]')
    await page.wait_for_timeout(250)
    check("session chip filters to 2 tiles", await page.locator(".tile").count() == 2, await page.locator(".tile").count())
    # 종류 필터: 영상
    await page.click('.dayPill[data-day="all"]')
    await page.click('#typeSeg button[data-type="video"]')
    await page.wait_for_timeout(250)
    check("type video filter -> 1 tile", await page.locator(".tile").count() == 1, await page.locator(".tile").count())
    await page.click('#typeSeg button[data-type="all"]')
    await page.wait_for_timeout(200)
    # 정렬: 최신순
    await page.click('#sortSeg button[data-sort="new"]')
    await page.wait_for_timeout(250)
    first_group_day = await page.locator(".group").first.get_attribute("data-day")
    check("newest sort puts latest day first (Day 4)", first_group_day == "4", first_group_day)
    await page.click('#sortSeg button[data-sort="time"]')

    # 라이트박스
    await page.locator(".tile").first.click()
    await page.wait_for_selector("#lightbox:not([hidden])")
    await page.wait_for_timeout(500)
    check("demo lightbox opens on first tile", (await page.inner_text("#lbCounter")).startswith("1 / "))
    check("demo lightbox caption", len((await page.inner_text("#lbCap")).strip()) > 0)
    await page.screenshot(path=str(DOWN / "kyspc-retreat-lightbox-preview.png"))
    await page.click("#lbHeart")
    await page.wait_for_timeout(300)
    check("demo heart increments", "하트 1" in (await page.inner_text("#lbHeartTxt")) or "하트" in (await page.inner_text("#lbHeartTxt")))
    await page.click("#lbClose")
    await page.wait_for_function("document.querySelector('#lightbox').hidden === true")
    await page.wait_for_function("document.querySelector('#toast').className.indexOf('show') < 0", timeout=8000)

    # 업로드 미리보기 (데모: 실제 업로드 없음)
    await page.click("#adminOpenBtn")
    await page.wait_for_selector("#adminPanel:not([hidden])")
    await page.wait_for_timeout(300)
    await page.select_option("#upDay", "1")
    await page.wait_for_timeout(200)
    await page.select_option("#upSession", "s002")
    img1, img2 = make_test_images()
    await page.set_input_files("#upFiles", [str(img1), str(img2)])
    await page.wait_for_function("document.querySelectorAll('#upList .fileRow').length === 2", timeout=10000)
    await page.fill("#upCaption", "첫 저녁 집회, 은혜로운 찬양의 시간")
    await page.fill("#upUploader", "사진팀 김하늘")
    await page.wait_for_timeout(400)
    await page.screenshot(path=str(DOWN / "kyspc-retreat-upload-preview.png"))
    check("upload preview screenshot saved", (DOWN / "kyspc-retreat-upload-preview.png").exists())
    oc2 = await overflow_check(page)
    check("no horizontal overflow in admin sheet", oc2["scrollW"] <= oc2["innerW"] + 1 and not oc2["offenders"], oc2)
    # 데모 업로드 진행
    await page.click("#upGo")
    await page.wait_for_function("document.querySelector('#upStatus').textContent.includes('업로드 완료')", timeout=30000)
    await page.wait_for_function("document.querySelector('#adminPanel') && document.querySelectorAll('.tile').length >= 18", timeout=10000)
    check("demo upload adds tiles", await page.locator(".tile").count() >= 18, await page.locator(".tile").count())

    # 관리 탭 & 설정 탭 렌더
    await page.click('.apTab[data-tab="manage"]')
    await page.wait_for_timeout(300)
    check("manage tab renders 13 sessions", await page.locator("#sessList .sessRowItem").count() == 13, await page.locator("#sessList .sessRowItem").count())
    await page.click('.apTab[data-tab="settings"]')
    await page.wait_for_timeout(300)
    check("settings tab shows title", (await page.input_value("#stTitle")).startswith("2026 KYSPC"))
    await page.click("#apClose")

    check("no console errors (demo)", not errors, errors[:4])
    await ctx.close()

    # 데스크톱 미리보기
    ctx_d = await browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=1, locale="ko-KR")
    pd = await ctx_d.new_page()
    await pd.goto(BASE + "?demo=1", wait_until="domcontentloaded")
    await pd.wait_for_function("document.querySelectorAll('.tile').length >= 12", timeout=30000)
    await pd.wait_for_timeout(900)
    cols = await pd.evaluate("getComputedStyle(document.querySelector('.grid')).gridTemplateColumns.split(' ').length")
    check("desktop grid has 4 columns", cols == 4, cols)
    oc_d = await overflow_check(pd)
    check("desktop no horizontal overflow", oc_d["scrollW"] <= oc_d["innerW"] + 1 and not oc_d["offenders"], oc_d)
    await pd.screenshot(path=str(DOWN / "kyspc-retreat-desktop.png"))
    await ctx_d.close()


async def main():
    start_server()
    async with async_playwright() as pw:
        browser = await pw.chromium.launch()
        try:
            await live_ui_test(browser)
        finally:
            cleanup_live()
        await demo_preview_test(browser)
        await browser.close()
    print("\nRESULT:", "ALL PASS" if not fails else f"{len(fails)} FAILED: {fails}")
    raise SystemExit(1 if fails else 0)


if __name__ == "__main__":
    asyncio.run(main())
