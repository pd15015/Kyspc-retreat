/**
 * KYSPC 수련회 포토·영상 갤러리 — Google Sheets + Google Drive + Apps Script 웹앱
 *
 * 시트 (컨테이너 바인딩: 'KYSPC 수련회 갤러리')
 *  - Media    : id | day | session | timeLabel | type | caption | uploader | driveFileId |
 *               thumbUrl | viewUrl | downloadUrl | externalUrl | hearts | createdAt | hidden
 *  - Sessions : id | day | order | label | timeLabel
 *  - Settings : key | value
 *               (retreatTitle, retreatDates, retreatLocation, parentPin, bannerNote,
 *                retreatStart, retreatEnd, adminPin — adminPin 은 시트에만 두고 API 로 내보내지 않음)
 * 드라이브 폴더: KYSPC_수련회갤러리 (링크가 있는 사람은 보기 가능)
 *
 * API (GET · POST 모두 지원, GET 에 callback=함수명 을 주면 JSONP)
 *  - ?api=list[&ppin=<부모님 비밀번호>][&pin=<관리자 PIN>]  → settings · sessions · media
 *  - POST { action:'heart', id }                         → 하트 +1 (공개)
 *  - POST { action:'upload', pin, day, session, timeLabel, caption, uploader,
 *           filename, mimeType, dataBase64, type }       → 파일 업로드 (관리자 PIN)
 *  - POST { action:'add_link', pin, day, session, timeLabel, caption, uploader, externalUrl }
 *  - POST { action:'delete', pin, id, purge? }           → 숨김(기본) / 완전 삭제(purge)
 *  - POST { action:'save_session' | 'delete_session', pin, ... }
 *  - POST { action:'save_settings', pin, ... }
 *  - POST { action:'verify_pin', pin }
 *  - GET  ?api=sync_drive&pin=<PIN>                      → 드라이브 폴더에 바로 넣은 파일 추가
 */

var TZ = 'America/New_York';
var MEDIA_SHEET = 'Media';
var SESSIONS_SHEET = 'Sessions';
var SETTINGS_SHEET = 'Settings';
var FOLDER_NAME = 'KYSPC_수련회갤러리';

var DEFAULT_ADMIN_PIN = 'ADMIN_PIN_HERE';   // 라이브 배포본은 실제 PIN 으로 교체되어 있습니다.

var MEDIA_HEADERS = [
  'id', 'day', 'session', 'timeLabel', 'type', 'caption', 'uploader', 'driveFileId',
  'thumbUrl', 'viewUrl', 'downloadUrl', 'externalUrl', 'hearts', 'createdAt', 'hidden'
];
var SESSION_HEADERS = ['id', 'day', 'order', 'label', 'timeLabel'];
var SETTINGS_HEADERS = ['key', 'value'];

var DEFAULT_SETTINGS = {
  retreatTitle: '2026 KYSPC 중고등부 겨울 수련회',
  retreatDates: '2026.12.27 (주일) – 12.30 (수)',
  retreatLocation: 'Pine Creek Retreat Center',
  parentPin: '',
  bannerNote: '',
  retreatStart: '2026-12-27',
  retreatEnd: '2026-12-30'
};

var DEFAULT_SESSIONS = [
  { day: 1, order: 1, label: '출발·도착',      timeLabel: '3:00 PM' },
  { day: 1, order: 2, label: '저녁 집회',        timeLabel: '7:30 PM' },
  { day: 1, order: 3, label: '조별 나눔·친교',   timeLabel: '9:00 PM' },
  { day: 2, order: 1, label: '아침 QT·찬양',     timeLabel: '7:30 AM' },
  { day: 2, order: 2, label: '오전 말씀·특강',   timeLabel: '10:00 AM' },
  { day: 2, order: 3, label: '오후 액티비티',    timeLabel: '2:00 PM' },
  { day: 2, order: 4, label: '저녁 집회',        timeLabel: '7:30 PM' },
  { day: 3, order: 1, label: '아침 QT·찬양',     timeLabel: '7:30 AM' },
  { day: 3, order: 2, label: '체육관(Gym)·활동', timeLabel: '10:00 AM' },
  { day: 3, order: 3, label: '본파이어',          timeLabel: '7:00 PM' },
  { day: 3, order: 4, label: '저녁 집회',        timeLabel: '8:30 PM' },
  { day: 4, order: 1, label: '마지막 예배·파송',  timeLabel: '9:00 AM' },
  { day: 4, order: 2, label: '귀가',             timeLabel: '11:00 AM' }
];

var SETTING_LIMITS = {
  retreatTitle: 80,
  retreatDates: 60,
  retreatLocation: 60,
  parentPin: 8,
  bannerNote: 240,
  retreatStart: 10,
  retreatEnd: 10
};
var MAX_CAPTION = 400;
var MAX_UPLOADER = 40;
var MAX_LABEL = 40;
var MAX_TIME = 24;
var MAX_UPLOAD_BYTES = 24 * 1024 * 1024;   // 원본 약 24MB (base64 약 32MB)

/* ─────────────────────────  웹앱 진입점  ───────────────────────── */

function doGet(e) {
  return respond_(e, true);
}

function doPost(e) {
  return respond_(e, false);
}

function respond_(e, isGet) {
  var params = {};
  var p = (e && e.parameter) ? e.parameter : {};
  for (var k in p) {
    if (p[k] !== '' && p[k] !== null && p[k] !== undefined) params[k] = p[k];
  }
  if (!isGet && e && e.postData && e.postData.contents) {
    var body = null;
    try { body = JSON.parse(e.postData.contents); } catch (err) { body = null; }
    if (body && typeof body === 'object') {
      for (var b in body) params[b] = body[b];
    }
  }

  var out;
  try {
    out = route_(params);
  } catch (err) {
    out = { ok: false, error: '서버 오류: ' + errText_(err) };
  }

  var json = JSON.stringify(out);
  var cb = String(params.callback || '').trim();
  if (cb && /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function route_(params) {
  var api = String(params.api || params.action || 'list').trim().toLowerCase();
  if (!api || api === 'list') return list_(params);
  if (api === 'heart') return heart_(params);
  if (api === 'upload') return upload_(params);
  if (api === 'add_link' || api === 'addlink') return addLink_(params);
  if (api === 'delete') return delete_(params);
  if (api === 'save_session' || api === 'savesession') return saveSession_(params);
  if (api === 'delete_session' || api === 'deletesession') return deleteSession_(params);
  if (api === 'save_settings' || api === 'savesettings') return saveSettings_(params);
  if (api === 'verify_pin' || api === 'verifypin') return verifyPin_(params);
  if (api === 'sync_drive' || api === 'syncdrive') return syncDrive_(params);
  return { ok: false, error: '알 수 없는 요청입니다: ' + api };
}

function errText_(err) {
  try { return String((err && err.message) ? err.message : err); } catch (e) { return 'unknown'; }
}

/* ─────────────────────────  설정·시트  ───────────────────────── */

function getSs_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    if (id) ss = SpreadsheetApp.openById(id);
  }
  if (!ss) throw new Error('스프레드시트에 바인딩되어 있지 않습니다.');
  return ss;
}

function getSheet_(name, headers) {
  var ss = getSs_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  } else if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readObjects_(name, headers) {
  var sh = getSheet_(name, headers);
  var lastRow = sh.getLastRow();
  var lastCol = Math.max(headers.length, sh.getLastColumn());
  if (lastRow < 2) return [];
  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var sheetHeaders = values[0].map(function (h) { return String(h).trim(); });
  var idx = {};
  for (var c = 0; c < sheetHeaders.length; c++) {
    if (sheetHeaders[c]) idx[sheetHeaders[c]] = c;
  }
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var obj = { _row: r + 1 };
    var empty = true;
    for (var h = 0; h < headers.length; h++) {
      var key = headers[h];
      var ci = idx[key];
      var v = (ci === undefined) ? '' : row[ci];
      if (v !== '' && v !== null && v !== undefined) empty = false;
      obj[key] = v;
    }
    if (!empty) out.push(obj);
  }
  return out;
}

function appendObject_(name, headers, obj) {
  var sh = getSheet_(name, headers);
  var row = headers.map(function (h) {
    var v = obj[h];
    return (v === undefined || v === null) ? '' : v;
  });
  sh.appendRow(row);
  return sh.getLastRow();
}

function readSettings_() {
  var out = {};
  for (var k in DEFAULT_SETTINGS) out[k] = DEFAULT_SETTINGS[k];
  var rows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    var key = String(rows[i].key || '').trim();
    if (!key) continue;
    var val = rows[i].value;
    if (val instanceof Date) {
      // 시트가 날짜로 자동 변환한 값(예: retreatStart)은 YYYY-MM-DD 로 돌려준다.
      out[key] = Utilities.formatDate(val, TZ, 'yyyy-MM-dd');
    } else {
      out[key] = String(val === undefined || val === null ? '' : val);
    }
  }
  return out;
}

function writeSetting_(key, value) {
  var sh = getSheet_(SETTINGS_SHEET, SETTINGS_HEADERS);
  var rows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].key).trim() === key) {
      sh.getRange(rows[i]._row, 2).setValue(String(value));
      return;
    }
  }
  sh.appendRow([key, String(value)]);
}

function publicSettings_(settings) {
  return {
    retreatTitle: settings.retreatTitle || DEFAULT_SETTINGS.retreatTitle,
    retreatDates: settings.retreatDates || DEFAULT_SETTINGS.retreatDates,
    retreatLocation: settings.retreatLocation || DEFAULT_SETTINGS.retreatLocation,
    bannerNote: settings.bannerNote || '',
    retreatStart: settings.retreatStart || DEFAULT_SETTINGS.retreatStart,
    retreatEnd: settings.retreatEnd || DEFAULT_SETTINGS.retreatEnd,
    parentPinOn: !!(settings.parentPin && String(settings.parentPin).length > 0)
  };
}

function getAdminPin_() {
  try {
    var prop = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
    if (prop) return prop;
  } catch (e) {}
  try {
    var rows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].key).trim() === 'adminPin') {
        var v = String(rows[i].value === undefined || rows[i].value === null ? '' : rows[i].value).trim();
        if (v && v !== 'ADMIN_PIN_HERE') return v;
      }
    }
  } catch (e2) {}
  return DEFAULT_ADMIN_PIN;
}

function isAdminPin_(pin) {
  var p = String(pin === undefined || pin === null ? '' : pin).trim();
  if (!p) return false;
  var want = getAdminPin_();
  if (!want || want === 'ADMIN_PIN_HERE') return false;
  return p === want;
}

function pinError_() {
  return { ok: false, error: '관리자 PIN이 맞지 않습니다.', code: 'bad_pin' };
}

/* ─────────────────────────  최초 세팅  ───────────────────────── */

function setup() {
  var r = ensureSetup_();
  Logger.log(JSON.stringify(r));
  return r;
}

function ensureSetup_() {
  var ss = getSs_();
  var created = [];

  if (!ss.getSheetByName(SETTINGS_SHEET)) {
    getSheet_(SETTINGS_SHEET, SETTINGS_HEADERS);
    for (var k in DEFAULT_SETTINGS) writeSetting_(k, DEFAULT_SETTINGS[k]);
    created.push(SETTINGS_SHEET);
  } else {
    getSheet_(SETTINGS_SHEET, SETTINGS_HEADERS);
    var haveKeys = {};
    var settingRows = readObjects_(SETTINGS_SHEET, SETTINGS_HEADERS);
    for (var r = 0; r < settingRows.length; r++) haveKeys[String(settingRows[r].key || '').trim()] = true;
    for (var k2 in DEFAULT_SETTINGS) {
      if (!haveKeys[k2]) writeSetting_(k2, DEFAULT_SETTINGS[k2]);
    }
  }

  if (!ss.getSheetByName(SESSIONS_SHEET)) {
    getSheet_(SESSIONS_SHEET, SESSION_HEADERS);
    var n = 0;
    for (var i = 0; i < DEFAULT_SESSIONS.length; i++) {
      var s = DEFAULT_SESSIONS[i];
      n++;
      appendObject_(SESSIONS_SHEET, SESSION_HEADERS, {
        id: 's' + ('00' + n).slice(-3),
        day: s.day,
        order: s.order,
        label: s.label,
        timeLabel: s.timeLabel
      });
    }
    created.push(SESSIONS_SHEET);
  }

  if (!ss.getSheetByName(MEDIA_SHEET)) {
    getSheet_(MEDIA_SHEET, MEDIA_HEADERS);
    created.push(MEDIA_SHEET);
  }

  // 기본으로 생긴 빈 Sheet1 정리
  var dflt = ss.getSheetByName('Sheet1');
  if (dflt && dflt.getLastRow() <= 1 && ss.getSheets().length > 1) {
    try { ss.deleteSheet(dflt); } catch (e) {}
  }

  var folder = ensureFolder_();
  return {
    ok: true,
    created: created,
    folderId: folder.getId(),
    folderUrl: folder.getUrl(),
    sheetUrl: ss.getUrl(),
    settings: publicSettings_(readSettings_()),
    sessions: readSessions_().length
  };
}

function ensureFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FOLDER_ID');
  if (id) {
    try {
      var f0 = DriveApp.getFolderById(id);
      if (f0 && !f0.isTrashed()) return f0;
    } catch (e) {}
  }
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  var folder = null;
  if (it.hasNext()) folder = it.next();
  else folder = DriveApp.createFolder(FOLDER_NAME);

  try {
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
  try { props.setProperty('FOLDER_ID', folder.getId()); } catch (e2) {}
  return folder;
}

/* ─────────────────────────  목록  ───────────────────────── */

function fmtTime_(v) {
  if (v instanceof Date) {
    try {
      // 시트가 시간으로 자동 변환한 값(1899-12-30 기준)은 'h:mm a' 로 돌려준다.
      return Utilities.formatDate(v, TZ, 'h:mm a');
    } catch (e) {}
  }
  return String(v === undefined || v === null ? '' : v);
}

function readSessions_() {
  var rows = readObjects_(SESSIONS_SHEET, SESSION_HEADERS);
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var id = String(r.id || '').trim();
    if (!id) continue;
    out.push({
      id: id,
      day: String(Number(r.day) || 1),
      order: Number(r.order) || (i + 1),
      label: String(r.label || ''),
      timeLabel: fmtTime_(r.timeLabel)
    });
  }
  out.sort(function (a, b) {
    if (a.day !== b.day) return Number(a.day) - Number(b.day);
    if (a.order !== b.order) return a.order - b.order;
    return a.id < b.id ? -1 : 1;
  });
  return out;
}

function readMedia_(includeHidden) {
  var rows = readObjects_(MEDIA_SHEET, MEDIA_HEADERS);
  var sessions = readSessions_();
  var sMap = {};
  for (var s = 0; s < sessions.length; s++) sMap[sessions[s].id] = sessions[s];
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var id = String(r.id || '').trim();
    if (!id) continue;
    var hidden = (r.hidden === true) || String(r.hidden).toUpperCase() === 'TRUE';
    if (hidden && !includeHidden) continue;
    var sr = sMap[String(r.session || '')];
    var item = {
      id: id,
      day: String(Number(r.day) || 1),
      session: String(r.session || ''),
      timeLabel: fmtTime_(r.timeLabel),
      type: String(r.type || 'photo'),
      caption: String(r.caption || ''),
      uploader: String(r.uploader || ''),
      driveFileId: String(r.driveFileId || ''),
      thumbUrl: String(r.thumbUrl || ''),
      viewUrl: String(r.viewUrl || ''),
      downloadUrl: String(r.downloadUrl || ''),
      externalUrl: String(r.externalUrl || ''),
      hearts: Number(r.hearts) || 0,
      createdAt: toIso_(r.createdAt),
      hidden: hidden
    };
    item._order = sr ? sr.order : 999;
    item._sessionLabel = sr ? sr.label : '';
    out.push(item);
  }
  out.sort(function (a, b) {
    if (Number(a.day) !== Number(b.day)) return Number(a.day) - Number(b.day);
    if (a._order !== b._order) return a._order - b._order;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  });
  for (var j = 0; j < out.length; j++) { delete out[j]._order; delete out[j]._sessionLabel; }
  return out;
}

function toIso_(v) {
  if (!v) return '';
  if (v instanceof Date) {
    try { return v.toISOString(); } catch (e) { return ''; }
  }
  var s = String(v);
  var d = new Date(s);
  if (!isNaN(d.getTime())) { try { return d.toISOString(); } catch (e2) {} }
  return s;
}

function meta_() {
  var folderId = '';
  var folderUrl = '';
  try {
    var props = PropertiesService.getScriptProperties();
    folderId = props.getProperty('FOLDER_ID') || '';
    if (folderId) folderUrl = 'https://drive.google.com/drive/folders/' + folderId;
    if (!folderUrl) {
      var f = ensureFolder_();
      folderId = f.getId();
      folderUrl = f.getUrl();
    }
  } catch (e) {}
  var sheetUrl = '';
  try { sheetUrl = getSs_().getUrl(); } catch (e2) {}
  return {
    folderId: folderId,
    folderUrl: folderUrl,
    sheetUrl: sheetUrl,
    folderName: FOLDER_NAME,
    serverTime: new Date().toISOString(),
    today: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd')
  };
}

function list_(params) {
  ensureSetup_();
  var settings = readSettings_();
  var admin = isAdminPin_(params.pin);
  var ppin = String(params.ppin === undefined || params.ppin === null ? '' : params.ppin).trim();
  var needPin = !!(settings.parentPin && String(settings.parentPin).length > 0);

  if (needPin && !admin && ppin !== String(settings.parentPin)) {
    return {
      ok: true,
      needsParentPin: true,
      hasParentPin: true,
      settings: {
        retreatTitle: settings.retreatTitle || DEFAULT_SETTINGS.retreatTitle,
        retreatDates: settings.retreatDates || DEFAULT_SETTINGS.retreatDates,
        retreatLocation: settings.retreatLocation || DEFAULT_SETTINGS.retreatLocation
      }
    };
  }

  var m = meta_();
  var pub = publicSettings_(settings);
  if (admin) pub.parentPin = String(settings.parentPin === undefined || settings.parentPin === null ? '' : settings.parentPin);
  return {
    ok: true,
    needsParentPin: false,
    hasParentPin: needPin,
    isAdmin: admin,
    settings: pub,
    sessions: readSessions_(),
    media: readMedia_(false),
    meta: m
  };
}

/* ─────────────────────────  하트  ───────────────────────── */

function heart_(params) {
  var id = String(params.id || '').trim();
  if (!id) return { ok: false, error: '항목 id가 없습니다.' };
  var sh = getSheet_(MEDIA_SHEET, MEDIA_HEADERS);
  var rows = readObjects_(MEDIA_SHEET, MEDIA_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === id) {
      var hidden = (rows[i].hidden === true) || String(rows[i].hidden).toUpperCase() === 'TRUE';
      if (hidden) return { ok: false, error: '항목을 찾을 수 없습니다.' };
      var col = MEDIA_HEADERS.indexOf('hearts') + 1;
      var n = (Number(rows[i].hearts) || 0) + 1;
      if (n > 99999) n = 99999;
      sh.getRange(rows[i]._row, col).setValue(n);
      return { ok: true, id: id, hearts: n };
    }
  }
  return { ok: false, error: '항목을 찾을 수 없습니다.' };
}

/* ─────────────────────────  업로드  ───────────────────────── */

function typeOf_(mime, want) {
  var m = String(mime || '').toLowerCase();
  var t = String(want || '').toLowerCase();
  if (t === 'photo' || t === 'video' || t === 'link') return t;
  if (m.indexOf('video/') === 0) return 'video';
  return 'photo';
}

function cleanText_(v, max) {
  var s = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (max && s.length > max) s = s.slice(0, max);
  return s;
}

function cleanDay_(v) {
  var n = parseInt(String(v === undefined || v === null ? '' : v).replace(/[^0-9]/g, ''), 10);
  if (!n || n < 1) n = 1;
  if (n > 30) n = 30;
  return String(n);
}

function normalizeSession_(v) {
  var raw = cleanText_(v, MAX_LABEL);
  if (!raw) return '';
  var sessions = readSessions_();
  for (var i = 0; i < sessions.length; i++) if (sessions[i].id === raw) return raw;
  for (var j = 0; j < sessions.length; j++) if (sessions[j].label === raw) return sessions[j].id;
  return raw;
}

function sessionTime_(sessionId) {
  var sessions = readSessions_();
  for (var i = 0; i < sessions.length; i++) if (sessions[i].id === sessionId) return sessions[i].timeLabel || '';
  return '';
}

function sanitizeFilename_(name, mime) {
  var s = String(name || '').trim().replace(/^.*[\\\/]/, '');
  s = s.replace(/[\\\/:*?"<>|\u0000-\u001F]/g, '_');
  if (!s) s = 'file';
  var hasExt = /\.[A-Za-z0-9]{2,5}$/.test(s);
  if (!hasExt) {
    var m = String(mime || '').toLowerCase();
    var ext = 'bin';
    if (m === 'image/jpeg' || m === 'image/jpg') ext = 'jpg';
    else if (m === 'image/png') ext = 'png';
    else if (m === 'image/webp') ext = 'webp';
    else if (m === 'image/heic' || m === 'image/heif') ext = 'heic';
    else if (m === 'video/mp4') ext = 'mp4';
    else if (m === 'video/quicktime') ext = 'mov';
    else if (m === 'video/webm') ext = 'webm';
    s = s + '.' + ext;
  }
  if (s.length > 100) {
    var dot = s.lastIndexOf('.');
    s = dot > 0 ? s.slice(0, 90) + s.slice(dot) : s.slice(0, 100);
  }
  return s;
}

function makeId_(prefix) {
  var t = Date.now().toString(36);
  var r = Math.floor(Math.random() * 1679616).toString(36);
  while (r.length < 4) r = '0' + r;
  return prefix + t + r;
}

function driveUrls_(fileId) {
  return {
    thumbUrl: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1200',
    viewUrl: 'https://drive.google.com/file/d/' + fileId + '/view',
    downloadUrl: 'https://drive.google.com/uc?export=download&id=' + fileId
  };
}

function shareAnyone_(file) {
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e) {}
}

function parseDataUrl_(data) {
  var s = String(data || '');
  var mime = '';
  if (s.indexOf('data:') === 0) {
    var comma = s.indexOf(',');
    if (comma < 0) return { error: '파일 데이터 형식이 올바르지 않습니다.' };
    var head = s.slice(5, comma);
    var semi = head.indexOf(';');
    mime = semi >= 0 ? head.slice(0, semi) : head;
    s = s.slice(comma + 1);
  }
  s = s.replace(/\s+/g, '');
  if (!s) return { error: '파일 데이터가 비어 있습니다.' };
  return { mime: mime, b64: s };
}

function upload_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  ensureSetup_();

  var parsed = parseDataUrl_(params.dataBase64);
  if (parsed.error) return { ok: false, error: parsed.error };

  var mime = cleanText_(params.mimeType || parsed.mime || 'application/octet-stream', 80).toLowerCase();
  if (!mime) mime = 'application/octet-stream';
  var wantType = cleanText_(params.type, 10).toLowerCase();
  var type = typeOf_(mime, wantType);
  if (type === 'link') type = 'photo';

  var bytes;
  try {
    bytes = Utilities.base64Decode(parsed.b64);
  } catch (e) {
    return { ok: false, error: '파일을 해독하지 못했습니다: ' + errText_(e) };
  }
  if (bytes.length > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      code: 'too_big',
      error: '파일이 너무 큽니다(약 ' + Math.round(bytes.length / 1048576) + 'MB). 20MB가 넘는 영상은 링크로 올려 주세요.',
      bytes: bytes.length
    };
  }

  var filename = sanitizeFilename_(params.filename, mime);
  var folder = ensureFolder_();
  var blob = Utilities.newBlob(bytes, mime, filename);
  var file = folder.createFile(blob);
  shareAnyone_(file);

  var fid = file.getId();
  var urls = driveUrls_(fid);
  var day = cleanDay_(params.day);
  var session = normalizeSession_(params.session);
  var timeLabel = cleanText_(params.timeLabel, MAX_TIME) || sessionTime_(session);
  var nowIso = new Date().toISOString();

  var item = {
    id: makeId_('m'),
    day: day,
    session: session,
    timeLabel: timeLabel,
    type: type,
    caption: cleanText_(params.caption, MAX_CAPTION),
    uploader: cleanText_(params.uploader, MAX_UPLOADER),
    driveFileId: fid,
    thumbUrl: urls.thumbUrl,
    viewUrl: urls.viewUrl,
    downloadUrl: urls.downloadUrl,
    externalUrl: '',
    hearts: 0,
    createdAt: nowIso,
    hidden: false
  };
  appendObject_(MEDIA_SHEET, MEDIA_HEADERS, item);
  return {
    ok: true,
    item: item,
    fileUrl: file.getUrl(),
    bytes: bytes.length
  };
}

/* ─────────────────────────  링크 추가  ───────────────────────── */

function parseLink_(url) {
  var u = String(url || '').trim();
  var out = {
    platform: 'link', type: 'link', driveFileId: '', thumbUrl: '',
    viewUrl: u, embedUrl: '', downloadUrl: '', externalUrl: u
  };
  if (!/^https?:\/\//i.test(u)) return null;

  // YouTube
  var yt = null;
  var m;
  if ((m = /youtu\.be\/([A-Za-z0-9_-]{11})/.exec(u)) ||
      (m = /youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/.exec(u)) ||
      (m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(u))) {
    yt = m[1];
  }
  if (yt) {
    out.platform = 'youtube';
    out.type = 'video';
    out.thumbUrl = 'https://img.youtube.com/vi/' + yt + '/hqdefault.jpg';
    out.embedUrl = 'https://www.youtube.com/embed/' + yt;
    out.viewUrl = out.embedUrl;
    return out;
  }

  // Vimeo
  if ((m = /vimeo\.com\/(?:video\/)?(\d{6,})/.exec(u))) {
    out.platform = 'vimeo';
    out.type = 'video';
    out.thumbUrl = 'https://vumbnail.com/' + m[1] + '.jpg';
    out.embedUrl = 'https://player.vimeo.com/video/' + m[1];
    out.viewUrl = out.embedUrl;
    return out;
  }

  // Google Drive
  var md = /drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(u);
  if (!md) md = /drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})/.exec(u);
  if (!md && /drive\.google\.com/.test(u)) md = /[?&]id=([A-Za-z0-9_-]{10,})/.exec(u);
  var did = md ? md[1] : null;
  if (did) {
    var dType = 'video';
    var dThumb = 'https://drive.google.com/thumbnail?id=' + did + '&sz=w1200';
    try {
      var f = DriveApp.getFileById(did);
      var fm = f.getMimeType() || '';
      if (fm.indexOf('image/') === 0) dType = 'photo';
      else if (fm.indexOf('video/') === 0) dType = 'video';
      else dType = 'link';
      try {
        var me = Session.getActiveUser().getEmail();
        var owner = '';
        try { owner = f.getOwner().getEmail(); } catch (eOwner) {}
        if (me && owner && me.toLowerCase() === owner.toLowerCase()) {
          // 내가 소유한 파일이면(드라이브 폴더에 바로 넣은 영상 등) 공유 설정을 보장
          f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        }
      } catch (eShare) {}
    } catch (eFile) {}
    out.platform = 'drive';
    out.type = dType;
    out.thumbUrl = dType === 'link' ? '' : dThumb;
    out.embedUrl = 'https://drive.google.com/file/d/' + did + '/preview';
    out.viewUrl = out.embedUrl;
    out.downloadUrl = 'https://drive.google.com/uc?export=download&id=' + did;
    out._driveId = did;
    return out;
  }

  return out;
}

function addLink_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  ensureSetup_();

  var url = cleanText_(params.externalUrl || params.url, 600);
  var info = parseLink_(url);
  if (!info) return { ok: false, error: '올바른 http(s) 링크를 붙여 넣어 주세요.' };

  var day = cleanDay_(params.day);
  var session = normalizeSession_(params.session);
  var timeLabel = cleanText_(params.timeLabel, MAX_TIME) || sessionTime_(session);

  var item = {
    id: makeId_('m'),
    day: day,
    session: session,
    timeLabel: timeLabel,
    type: info.type,
    caption: cleanText_(params.caption, MAX_CAPTION),
    uploader: cleanText_(params.uploader, MAX_UPLOADER),
    driveFileId: '',
    thumbUrl: info.thumbUrl || '',
    viewUrl: info.viewUrl || url,
    downloadUrl: info.downloadUrl || '',
    externalUrl: url,
    hearts: 0,
    createdAt: new Date().toISOString(),
    hidden: false
  };
  appendObject_(MEDIA_SHEET, MEDIA_HEADERS, item);
  return { ok: true, item: item, platform: info.platform };
}

/* ─────────────────────────  삭제  ───────────────────────── */

function delete_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var id = String(params.id || '').trim();
  if (!id) return { ok: false, error: '항목 id가 없습니다.' };
  var sh = getSheet_(MEDIA_SHEET, MEDIA_HEADERS);
  var rows = readObjects_(MEDIA_SHEET, MEDIA_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) !== id) continue;
    var fid = String(rows[i].driveFileId || '').trim();
    if (fid) {
      try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) {}
    }
    var purge = (params.purge === true) || String(params.purge).toLowerCase() === 'true' || String(params.purge) === '1';
    if (purge) {
      sh.deleteRow(rows[i]._row);
      return { ok: true, id: id, purged: true };
    }
    var col = MEDIA_HEADERS.indexOf('hidden') + 1;
    sh.getRange(rows[i]._row, col).setValue(true);
    return { ok: true, id: id, hidden: true, purged: false };
  }
  return { ok: true, id: id, notFound: true, note: '이미 지워진 항목입니다.' };
}

/* ─────────────────────────  세션 관리  ───────────────────────── */

function saveSession_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var sh = getSheet_(SESSIONS_SHEET, SESSION_HEADERS);
  var id = String(params.id || '').trim();
  var label = cleanText_(params.label, MAX_LABEL);
  if (!label) return { ok: false, error: '세션 이름을 입력해 주세요.' };
  var day = cleanDay_(params.day);
  var timeLabel = cleanText_(params.timeLabel, MAX_TIME);
  var rows = readObjects_(SESSIONS_SHEET, SESSION_HEADERS);

  if (id) {
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) === id) {
        var order = parseInt(String(params.order === undefined || params.order === null ? '' : params.order), 10);
        if (!order || order < 1) order = Number(rows[i].order) || 1;
        sh.getRange(rows[i]._row, 1, 1, SESSION_HEADERS.length).setValues([[id, day, order, label, timeLabel]]);
        return { ok: true, session: { id: id, day: day, order: order, label: label, timeLabel: timeLabel }, sessions: readSessions_() };
      }
    }
    return { ok: false, error: '세션을 찾을 수 없습니다.' };
  }

  var maxOrder = 0;
  for (var j = 0; j < rows.length; j++) {
    if (String(Number(rows[j].day)) === day) maxOrder = Math.max(maxOrder, Number(rows[j].order) || 0);
  }
  var order2 = parseInt(String(params.order === undefined || params.order === null ? '' : params.order), 10);
  if (!order2 || order2 < 1) order2 = maxOrder + 1;

  var newId = 's' + Utilities.getUuid().replace(/-/g, '').slice(0, 6);
  var sess = { id: newId, day: day, order: order2, label: label, timeLabel: timeLabel };
  appendObject_(SESSIONS_SHEET, SESSION_HEADERS, sess);
  return { ok: true, session: sess, sessions: readSessions_() };
}

function deleteSession_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var id = String(params.id || '').trim();
  if (!id) return { ok: false, error: '세션 id가 없습니다.' };
  var sh = getSheet_(SESSIONS_SHEET, SESSION_HEADERS);
  var rows = readObjects_(SESSIONS_SHEET, SESSION_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === id) {
      sh.deleteRow(rows[i]._row);
      return { ok: true, id: id, sessions: readSessions_() };
    }
  }
  return { ok: true, id: id, notFound: true, sessions: readSessions_() };
}

/* ─────────────────────────  설정 저장  ───────────────────────── */

function saveSettings_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  var saved = [];
  for (var key in SETTING_LIMITS) {
    if (!(key in params)) continue;
    var v = cleanText_(params[key], SETTING_LIMITS[key]);
    if (key === 'parentPin') {
      v = v.replace(/[^0-9]/g, '');
      if (v && (v.length < 4 || v.length > 8)) {
        return { ok: false, error: '부모님 비밀번호는 숫자 4~8자리로 정해 주세요.' };
      }
    }
    if (key === 'retreatStart' || key === 'retreatEnd') {
      if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        return { ok: false, error: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };
      }
    }
    writeSetting_(key, v);
    saved.push(key);
  }
  if (!saved.length) return { ok: false, error: '저장할 설정이 없습니다.' };
  return { ok: true, saved: saved, settings: publicSettings_(readSettings_()) };
}

function verifyPin_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  return { ok: true };
}

/* ─────────────────────────  드라이브 동기화  ───────────────────────── */

function suggestDay_(dateStr, settings) {
  var start = String(settings.retreatStart || DEFAULT_SETTINGS.retreatStart);
  var end = String(settings.retreatEnd || DEFAULT_SETTINGS.retreatEnd);
  var t = Date.parse(dateStr + 'T00:00:00Z');
  var s = Date.parse(start + 'T00:00:00Z');
  var e = Date.parse(end + 'T00:00:00Z');
  if (isNaN(t) || isNaN(s)) return '1';
  var d = Math.round((t - s) / 86400000) + 1;
  var maxDay = isNaN(e) ? 7 : Math.max(1, Math.round((e - s) / 86400000) + 1);
  var sessions = readSessions_();
  for (var i = 0; i < sessions.length; i++) maxDay = Math.max(maxDay, Number(sessions[i].day) || 1);
  if (d < 1) d = 1;
  if (d > maxDay) d = maxDay;
  return String(d);
}

function syncDrive_(params) {
  if (!isAdminPin_(params.pin)) return pinError_();
  ensureSetup_();
  var folder = ensureFolder_();
  var settings = readSettings_();
  var day = String(params.day || '').replace(/[^0-9]/g, '') || suggestDay_(Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), settings);

  var existing = {};
  var rows = readObjects_(MEDIA_SHEET, MEDIA_HEADERS);
  for (var i = 0; i < rows.length; i++) {
    var fid0 = String(rows[i].driveFileId || '').trim();
    if (fid0) existing[fid0] = true;
  }

  var files = folder.getFiles();
  var scanned = 0;
  var added = [];
  while (files.hasNext() && scanned < 500) {
    var f = files.next();
    scanned++;
    if (f.isTrashed()) continue;
    var fid = f.getId();
    if (existing[fid]) continue;
    var mime = String(f.getMimeType() || '');
    var type = mime.indexOf('video/') === 0 ? 'video' : (mime.indexOf('image/') === 0 ? 'photo' : '');
    if (!type) continue;
    shareAnyone_(f);
    var created = f.getDateCreated();
    var urls = driveUrls_(fid);
    var item = {
      id: makeId_('m'),
      day: day,
      session: '',
      timeLabel: Utilities.formatDate(created, TZ, 'h:mm a'),
      type: type,
      caption: f.getName().replace(/\.[A-Za-z0-9]{2,5}$/, ''),
      uploader: '드라이브',
      driveFileId: fid,
      thumbUrl: urls.thumbUrl,
      viewUrl: urls.viewUrl,
      downloadUrl: urls.downloadUrl,
      externalUrl: '',
      hearts: 0,
      createdAt: created.toISOString(),
      hidden: false
    };
    appendObject_(MEDIA_SHEET, MEDIA_HEADERS, item);
    existing[fid] = true;
    added.push(item);
  }

  return { ok: true, added: added.length, items: added, scanned: scanned, day: day };
}
