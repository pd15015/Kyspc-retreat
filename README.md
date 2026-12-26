# KYSPC 수련회 갤러리 (Kyspc-retreat)

코이노스영생장로교회(KYSPC) **중고등부 겨울 수련회 포토·영상 갤러리** 웹앱입니다.
수련회의 사진과 영상을 **날짜(Day)와 세션(저녁 집회 · 본파이어 · 체육관 등)** 으로 나누어 감성 앨범처럼 보여 주고,
부모님·성도가 링크 하나로 열어 크게 보고, **원본을 받고(⬇️)**, **하트(❤️)** 와 **공유(📤)** 를 남길 수 있습니다.

- 앱 주소: <https://pd15015.github.io/Kyspc-retreat/> (GitHub Pages 활성화 후)
- 백엔드(Apps Script 웹앱, v3): `https://script.google.com/macros/s/AKfycbzFO53TtT-4Bvl54cgCEnG7RIol0O7zpfPyzk5x_S8qll1mVLcdkTiXbOjdWNyz1u7Lfw/exec`
- 구글 시트(`pd@kychurch.com`): `KYSPC 수련회 갤러리` — <https://docs.google.com/spreadsheets/d/1o3lT_RHHrC8d8T7O8k-RCVoPIV6TH-vp8fI_9UzpwfI/edit>
- 드라이브 폴더(`pd@kychurch.com`): `KYSPC_수련회갤러리` — <https://drive.google.com/drive/folders/1Y3EuphHvSfp_jh-4JtzyWIhsdQUFQxOj>
- Apps Script 프로젝트: <https://script.google.com/u/0/home/projects/1KxDccnVuZl20JuBGi59cZmI5eHw44GBZ3Nqcvgl6WGVRGVSaZSU6i6UN/edit>
- 관리자 PIN: 시트 `Settings` 탭의 `adminPin` 행 (`15015`). 공개 저장소의 `Code.gs` 기본값은 자리표시자(`ADMIN_PIN_HERE`)입니다.

## 화면 구성

- **히어로**: 남색 그라데이션(`#0f1f3d` → `#1b325c`) + 골드 포인트(`#c9a252`) + 크림 배경(`#faf6ef`).
  흰색 KYSPC 로고, `WINTER RETREAT 2026` 배지, 수련회 제목, 기간 칩, 장소 칩(`Pine Creek Retreat Center`),
  사진·영상·하트 통계, **`📤 공유하기`** (`navigator.share` 또는 링크 복사), **`관리자 올리기`** 버튼.
- **상단 공지**: `Settings.bannerNote` 가 있으면 히어로 아래 골드 안내 띠로 표시.
- **고정 필터 바**: 날짜 알약(`전체` · `Day 1 (12/27)` … 날짜·요일은 `retreatStart` 에서 자동 계산, 일요일은 `주일`),
  선택한 날의 세션 칩, `최신순/시간순` · `전체/사진/영상` 토글.
- **타임라인 피드**: `DAY 1 · 12/27 (주일)` / `저녁 집회 · 7:30 PM` + 개수 배지로 묶인 그룹.
  모바일 2열, 데스크톱 3~4열 사진 카드(둥근 모서리·재생 배지·하트 배지·캡션·올린 사람).
  첫 업로드 전에는 “곧 첫 수련회 사진이 올라옵니다” 빈 상태 카드.
- **라이트박스**: 전체 화면 사진/영상(YouTube·Vimeo·Drive 는 iframe 재생), 세션·시간·Day 배지, 캡션, 올린 사람·시각,
  이전/다음(+키보드 ←/→, 모바일 스와이프), **❤️ 하트**(낙관적 +1, `localStorage` 로 다시 눌림 방지),
  **⬇️ 원본 다운로드**(Drive 직링크), **📤 공유**(`#m=<id>` 딥링크), 관리자일 때 **🗑️ 삭제**.
- **부모님 공유 비밀번호**(선택): `Settings.parentPin` 이 비어 있으면 링크만으로 열림(기본). 값을 넣으면
  비밀번호 화면이 먼저 뜨고, 비밀번호 없이는 `list` 응답에 `sessions`·`media` 가 전혀 내려가지 않습니다.

## 관리자 패널 (PIN `15015`, `localStorage` 기억)

1. **📷 올리기** — 날짜·세션 선택(수련회 기간이면 오늘 날짜 Day 자동 선택), 시간 표시(비우면 세션 시간), 캡션, 올린 사람,
   **여러 장 파일 선택**. 사진은 브라우저에서 가로/세로 최대 2048px · JPEG 0.88 로 줄여 올립니다(약 400KB~1.2MB).
   동영상은 20MB까지 직접 업로드, 그보다 크면 “링크 탭에서 올려 주세요” 안내. `1/5 · 업로드 중…` 진행 표시.
2. **🔗 링크로 올리기** — YouTube · Google Drive · Vimeo 링크를 붙이면 자동 인식(썸네일 미리보기) 후 그대로 재생되는 항목으로 추가.
3. **🗂 관리** — 세션 추가/수정/삭제, 올린 사진·영상 목록에서 보기/삭제, `📂 드라이브 폴더 열기`, `🔄 드라이브 동기화`.
4. **⚙️ 설정** — 수련회 제목·기간 표시·장소·시작일/마지막 날·상단 공지, 부모님 공유 비밀번호 켜기/끄기, 관리자 잠금.

## API (`Code.gs`, GET · POST 모두 지원, GET 에 `callback=함수명` 이면 JSONP)

| 요청 | 설명 |
| --- | --- |
| `GET ?api=list[&ppin=…][&pin=…]` | `{ ok, needsParentPin, hasParentPin, isAdmin, settings, sessions, media, meta }` — 숨긴 항목 제외, 날짜·세션·시각 순. 부모님 비밀번호가 켜져 있으면 `ppin`(또는 관리자 `pin`) 없이는 `{ ok, needsParentPin:true, settings:{retreatTitle, retreatDates, retreatLocation} }` 만 응답 |
| `POST { action:'heart', id }` | 하트 +1 (공개) → `{ ok, id, hearts }` |
| `POST { action:'upload', pin, day, session, timeLabel, caption, uploader, filename, mimeType, dataBase64, type }` | Drive 폴더에 파일 저장(링크 있는 사람 보기) + `Media` 행 추가. 24MB 초과 시 `code:'too_big'` |
| `POST { action:'add_link', pin, day, session, timeLabel, caption, uploader, externalUrl }` | YouTube/Vimeo/Drive/일반 링크 추가 (플랫폼 자동 감지) |
| `POST { action:'delete', pin, id[, purge:true] }` | 기본은 `hidden=TRUE`(숨김), `purge` 면 행 삭제. Drive 파일은 휴지통으로(이미 없어도 OK) |
| `POST { action:'save_session' \| 'delete_session', pin, … }` | 세션 추가/수정/삭제 → 최신 `sessions` 반환 |
| `POST { action:'save_settings', pin, … }` | `retreatTitle`, `retreatDates`, `retreatLocation`, `bannerNote`, `retreatStart`, `retreatEnd`, `parentPin`(4~8자리 또는 빈 값) |
| `POST { action:'verify_pin', pin }` | PIN 확인 |
| `GET ?api=sync_drive&pin=<PIN>[&day=N]` | 드라이브 폴더에 바로 넣어 둔 사진·영상을 찾아 `Media` 에 추가 |

POST 는 `Content-Type: text/plain` 으로 JSON 본문을 보내 CORS 프리플라이트를 피합니다. 브라우저는 fetch GET(20초 타임아웃) →
JSONP 폴백 → 1회 재시도를 씁니다.

## 시트 탭

| 시트 탭 | 내용 |
| --- | --- |
| `Media` | `id`, `day`, `session`(세션 id), `timeLabel`, `type`(`photo`·`video`·`link`), `caption`, `uploader`, `driveFileId`, `thumbUrl`, `viewUrl`, `downloadUrl`, `externalUrl`, `hearts`, `createdAt`, `hidden` |
| `Sessions` | `id`, `day`, `order`, `label`, `timeLabel` — 13개 세션 시드(출발·도착 / 저녁 집회 / 조별 나눔·친교 / 아침 QT·찬양 / … / 마지막 예배·파송 / 귀가) |
| `Settings` | `key`, `value` — `retreatTitle`, `retreatDates`, `retreatLocation`, `parentPin`, `bannerNote`, `retreatStart`, `retreatEnd`, `adminPin`(`adminPin` 은 API 응답에 내보내지 않음) |

## 파일

- `index.html` — 단일 파일 프론트엔드(빌드 없음). `?demo=1` 은 로컬 미리보기용 가짜 데이터(실제 시트·드라이브에 아무것도 남기지 않음).
- `Code.gs` — Apps Script 백엔드 (`setup()` 최초 1회 실행으로 시트 3탭·드라이브 폴더 생성, 시트에 컨테이너 바인딩).
- `manifest.webmanifest`, `assets/icons/*`, `make_icons.py`, `assets/kyspc-logo.png`(흰색 로고)
- `test_local.py` — Playwright(390×844 모바일 / 1280 데스크톱)로 라이브 `/exec` 연동(업로드→하트→링크→삭제 정리)과
  `?demo=1` 미리보기·필터·라이트박스·관리자 패널을 검증하고 스크린샷을 남깁니다.

```bash
LD_LIBRARY_PATH=/workspace/work/chromium-libs python3 work/kyspc-retreat/test_local.py
```

## 운영 메모

- **사진 표시**: Drive 썸네일은 `Referer` 가 있으면 429 를 주는 경우가 있어 `<meta name="referrer" content="no-referrer">` 를 넣었습니다.
  Drive 폴더(`KYSPC_수련회갤러리`)와 업로드 파일은 모두 “링크가 있는 사람 보기”로 공유됩니다.
- **시트 자동 변환**: `retreatStart`/`retreatEnd` 는 시트가 날짜로, 세션 `timeLabel` 은 시간으로 바꿔 저장하므로
  `readSettings_`/`fmtTime_` 에서 각각 `YYYY-MM-DD`, `h:mm a` 로 되돌려 줍니다.
- **재배포**: 배포 관리 → 수정 → 새 버전으로 올리면 `/exec` 주소가 그대로 유지됩니다.
- **연도 바꿔 재사용**: 관리자 → 설정에서 제목·기간·시작일/마지막 날을 바꾸고, 관리 → 세션을 고치면 다음 수련회에도 그대로 씁니다.
