(() => {
  'use strict';

  const API_BASE = 'https://api.live.bilibili.com';
  const BAR_ID = 'gah-replay-export-bar';
  const REPLAY_PATH_PART = '/galaxy/center/data/anchor/replay';
  const MAX_SCROLL_PAGES = 500;
  const MAX_PROMPTER_PAGES = 50;

  const TAB_DEFS = [
    { id: 1, key: 'gift', label: '礼物记录', sheetName: '礼物记录', dataKey: 'gift_income_details', kind: 'scroll' },
    { id: 2, key: 'danmu', label: '弹幕记录', sheetName: '弹幕记录', dataKey: 'danmu_details', kind: 'scroll' },
    { id: 3, key: 'pk', label: 'PK记录', sheetName: 'PK记录', dataKey: 'pk_details', kind: 'normal' },
    { id: 4, key: 'violation', label: '违规记录', sheetName: '违规记录', dataKey: 'violation_details', kind: 'normal' },
    { id: 5, key: 'note', label: '复盘笔记', sheetName: '复盘笔记', dataKey: 'notes', kind: 'note' },
    { id: 6, key: 'prompter', label: '提词记录', sheetName: '提词记录', dataKey: 'prompter_records', kind: 'prompter' }
  ];

  const TAB_BY_ID = new Map(TAB_DEFS.map((t) => [t.id, t]));

  function normalizeUnixSec(ts) {
    if (ts === null || ts === undefined || ts === '') return 0;
    const num = Number(ts);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
  }

  function formatShanghaiDateTime(ts) {
    if (ts === null || ts === undefined || ts === '') return '';
    if (typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(ts.trim())) {
      return ts.trim();
    }
    const sec = normalizeUnixSec(ts);
    if (!sec) return '';
    const d = new Date(sec * 1000 + 8 * 3600 * 1000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
  }

  function formatShanghaiCompactDate(date = new Date()) {
    const d = new Date(date.getTime() + 8 * 3600 * 1000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mi = String(d.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}${mm}${dd}_${hh}${mi}`;
  }

  function formatRelativeOffset(ts, startSec) {
    const t = normalizeUnixSec(ts);
    const s = normalizeUnixSec(startSec);
    if (!t || !s) return '';
    const diff = Math.max(0, t - s);
    const hours = Math.floor(diff / 3600);
    const mins = Math.floor((diff % 3600) / 60);
    const secs = diff % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatDurationHMS(sec) {
    const total = Number(sec);
    if (!Number.isFinite(total) || total < 0) return '';
    const s = Math.floor(total);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const parts = [];
    if (h > 0) parts.push(`${h}小时`);
    if (m > 0 || h > 0) parts.push(`${m}分`);
    parts.push(`${r}秒`);
    return parts.join('');
  }

  function formatGuardLevel(level) {
    const n = Number(level);
    if (n === 1) return '总督';
    if (n === 2) return '提督';
    if (n === 3) return '舰长';
    return '';
  }

  function sanitizeFilename(name) {
    return String(name ?? '')
      .replace(/[\\/:*?"<>|\r\n]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function csvCell(val) {
    const str = String(val ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  }

  function stripInvalidXmlChars(str) {
    // XML 1.0 valid chars: #x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD]
    return String(str ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  }

  function escapeXml(str) {
    return stripInvalidXmlChars(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function toFiniteNumberOrNull(val) {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }

  // ==================== 零依赖标准 OOXML (.xlsx) 生成器 ====================

  const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function getDosDateTime(date = new Date()) {
    const d = new Date(date.getTime() + 8 * 3600 * 1000);
    const year = Math.max(1980, d.getUTCFullYear());
    const dosTime = ((d.getUTCHours() & 0x1F) << 11) | ((d.getUTCMinutes() & 0x3F) << 5) | ((d.getUTCSeconds() >> 1) & 0x1F);
    const dosDate = (((year - 1980) & 0x7F) << 9) | (((d.getUTCMonth() + 1) & 0x0F) << 5) | (d.getUTCDate() & 0x1F);
    return { dosTime, dosDate };
  }

  function createZipStoreBytes(entries) {
    const encoder = new TextEncoder();
    const { dosTime, dosDate } = getDosDateTime();
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const dataBytes = entry.data instanceof Uint8Array ? entry.data : encoder.encode(String(entry.data));
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      // Local File Header (30 bytes + name)
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034B50, true);
      lv.setUint16(4, 20, true); // version needed
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true); // compression: STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      localChunks.push(localHeader, dataBytes);

      // Central Directory Header (46 bytes + name)
      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014B50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      centralChunks.push(centralHeader);
      offset += localHeader.length + dataBytes.length;
    }

    let centralSize = 0;
    for (const c of centralChunks) centralSize += c.length;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalSize = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalSize);
    let pos = 0;
    for (const chunk of localChunks) {
      out.set(chunk, pos);
      pos += chunk.length;
    }
    for (const chunk of centralChunks) {
      out.set(chunk, pos);
      pos += chunk.length;
    }
    out.set(eocd, pos);
    return out;
  }

  function colIndexToLetter(colIndex) {
    let n = colIndex + 1;
    let res = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      res = String.fromCharCode(65 + rem) + res;
      n = Math.floor((n - 1) / 26);
    }
    return res;
  }

  function sanitizeSheetName(name, usedNames) {
    let clean = stripInvalidXmlChars(name || 'Sheet')
      .replace(/[\\/*?:[\]]+/g, '_')
      .replace(/^'+|'+$/g, '')
      .trim();
    if (!clean) clean = 'Sheet';
    clean = clean.slice(0, 31);
    let candidate = clean;
    let idx = 2;
    while (usedNames.has(candidate)) {
      const suffix = `_${idx++}`;
      candidate = clean.slice(0, Math.max(1, 31 - suffix.length)) + suffix;
    }
    usedNames.add(candidate);
    return candidate;
  }

  function buildWorksheetXml(sheet) {
    const headers = Array.isArray(sheet.headers) ? sheet.headers : [];
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    const widths = Array.isArray(sheet.widths) ? sheet.widths : [];
    const colCount = Math.max(headers.length, rows.reduce((m, r) => Math.max(m, r.length), 0), 1);

    const parts = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
      '<cols>'
    ];

    for (let c = 0; c < colCount; c++) {
      const w = Number(widths[c]) > 0 ? Number(widths[c]) : 16;
      parts.push(`<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`);
    }
    parts.push('</cols><sheetData>');

    let rowNum = 1;
    if (headers.length > 0) {
      parts.push(`<row r="${rowNum}" ht="22" customHeight="1">`);
      for (let c = 0; c < headers.length; c++) {
        const ref = `${colIndexToLetter(c)}${rowNum}`;
        parts.push(`<c r="${ref}" s="1" t="inlineStr"><is><t xml:space="preserve">${escapeXml(headers[c])}</t></is></c>`);
      }
      parts.push('</row>');
      rowNum++;
    }

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      parts.push(`<row r="${rowNum}">`);
      for (let c = 0; c < row.length; c++) {
        const val = row[c];
        if (val === null || val === undefined || val === '') continue;
        const ref = `${colIndexToLetter(c)}${rowNum}`;
        if (typeof val === 'number' && Number.isFinite(val)) {
          parts.push(`<c r="${ref}" s="0" t="n"><v>${val}</v></c>`);
        } else {
          parts.push(`<c r="${ref}" s="0" t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(val))}</t></is></c>`);
        }
      }
      parts.push('</row>');
      rowNum++;
    }

    parts.push('</sheetData></worksheet>');
    return parts.join('');
  }

  function buildXlsxUint8Array(sheets) {
    const usedNames = new Set();
    const safeSheets = (Array.isArray(sheets) && sheets.length ? sheets : [{ name: 'Sheet1', headers: [], rows: [] }]).map(
      (s, i) => ({
        name: sanitizeSheetName(s.name || `Sheet${i + 1}`, usedNames),
        headers: s.headers || [],
        rows: s.rows || [],
        widths: s.widths || []
      })
    );

    const contentTypes = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    ];
    for (let i = 0; i < safeSheets.length; i++) {
      contentTypes.push(
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      );
    }
    contentTypes.push('</Types>');

    const rootRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
      '</Relationships>'
    ].join('');

    const workbookXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      '<sheets>'
    ];
    const workbookRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    ];
    for (let i = 0; i < safeSheets.length; i++) {
      const sheetId = i + 1;
      workbookXml.push(
        `<sheet name="${escapeXml(safeSheets[i].name)}" sheetId="${sheetId}" r:id="rId${sheetId}"/>`
      );
      workbookRels.push(
        `<Relationship Id="rId${sheetId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetId}.xml"/>`
      );
    }
    workbookXml.push('</sheets></workbook>');
    workbookRels.push(
      `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
      '</Relationships>'
    );

    const stylesXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<fonts count="2">',
      '<font><sz val="11"/><name val="Microsoft YaHei"/><color rgb="FF1F2742"/></font>',
      '<font><b/><sz val="11"/><name val="Microsoft YaHei"/><color rgb="FF1F2742"/></font>',
      '</fonts>',
      '<fills count="3">',
      '<fill><patternFill patternType="none"/></fill>',
      '<fill><patternFill patternType="gray125"/></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF4FF"/><bgColor indexed="64"/></patternFill></fill>',
      '</fills>',
      '<borders count="2">',
      '<border><left/><right/><top/><bottom/><diagonal/></border>',
      '<border><left style="thin"><color rgb="FFD8E2F3"/></left><right style="thin"><color rgb="FFD8E2F3"/></right><top style="thin"><color rgb="FFD8E2F3"/></top><bottom style="thin"><color rgb="FFB7C9EB"/></bottom><diagonal/></border>',
      '</borders>',
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
      '<cellXfs count="2">',
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
      '</cellXfs>',
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
      '</styleSheet>'
    ].join('');

    const entries = [
      { name: '[Content_Types].xml', data: contentTypes.join('') },
      { name: '_rels/.rels', data: rootRels },
      { name: 'xl/workbook.xml', data: workbookXml.join('') },
      { name: 'xl/_rels/workbook.xml.rels', data: workbookRels.join('') },
      { name: 'xl/styles.xml', data: stylesXml }
    ];

    for (let i = 0; i < safeSheets.length; i++) {
      entries.push({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        data: buildWorksheetXml(safeSheets[i])
      });
    }

    return createZipStoreBytes(entries);
  }

  function buildXlsxBlob(sheets) {
    const bytes = buildXlsxUint8Array(sheets);
    return new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  // ==================== 数据拉取层 ====================

  function getReplayContext() {
    if (typeof window === 'undefined') {
      return { liveKey: '', uid: '', startTime: '', endTime: '', domNickname: '' };
    }
    const sp = new URLSearchParams(window.location.search || '');
    const liveKey = String(sp.get('live_key') || '').trim();
    const uid = String(sp.get('uid') || '').trim();
    const startTime = String(sp.get('start_time') || '').trim();
    const endTime = String(sp.get('end_time') || '').trim();

    let domNickname = '';
    if (typeof document !== 'undefined') {
      const nameEl = document.querySelector('.anchor-info .name, .anchor-name, .user-name');
      if (nameEl && nameEl.textContent) {
        domNickname = nameEl.textContent.trim();
      }
    }
    return { liveKey, uid, startTime, endTime, domNickname };
  }

  async function apiGetJson(url, signal) {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      signal
    });
    if (!resp.ok) {
      const err = new Error(`HTTP ${resp.status}`);
      err.httpStatus = resp.status;
      throw err;
    }
    const json = await resp.json();
    if (!json || typeof json.code !== 'number') {
      throw new Error('接口返回格式异常');
    }
    if (json.code !== 0) {
      const err = new Error(json.message || `接口错误 (${json.code})`);
      err.code = json.code;
      throw err;
    }
    return json.data || {};
  }

  function buildBaseQuery(ctx) {
    const qs = new URLSearchParams();
    qs.set('live_key', String(ctx.liveKey || ''));
    qs.set('uid', String(ctx.uid || ''));
    qs.set('start_time', String(ctx.startTime || ''));
    qs.set('end_time', String(ctx.endTime || ''));
    return qs;
  }

  async function fetchBaseInfo(ctx, signal, fetchFn = apiGetJson) {
    const qs = buildBaseQuery(ctx);
    qs.set('tab', '');
    qs.set('violation_time', '0');
    return fetchFn(`${API_BASE}/xlive/mcn-interface/v1/anchorLiveData/GetLiveBaseInfo?${qs.toString()}`, signal);
  }

  async function fetchScrollRecords(ctx, tabCfg, onProgress, signal, fetchFn = apiGetJson) {
    let pageSize = 100;
    let index = 0;
    let logDate = '';
    const items = [];
    const seenCursors = new Set();
    let page = 0;

    while (page < MAX_SCROLL_PAGES) {
      if (signal?.aborted) {
        const abortErr = new Error('已取消导出');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const cursorKey = `${index}|${logDate}`;
      if (seenCursors.has(cursorKey)) {
        break;
      }
      seenCursors.add(cursorKey);
      page += 1;

      const qs = buildBaseQuery(ctx);
      qs.set('type', String(tabCfg.id));
      qs.set('index', String(index));
      qs.set('log_date', String(logDate));
      qs.set('page_size', String(pageSize));

      const url = `${API_BASE}/xlive/mcn-interface/v1/anchorLiveData/GetLiveRecordInfos?${qs.toString()}`;
      let data;
      try {
        data = await fetchFn(url, signal);
      } catch (err) {
        if (err && err.code === -400 && pageSize > 50 && page === 1 && index === 0 && !logDate) {
          // 实测弹幕记录 type=2 在更大 page_size 时可能返回 -400，首次请求自动降级 50 重试
          pageSize = 50;
          seenCursors.delete(cursorKey);
          page = 0;
          continue;
        }
        throw err;
      }

      const list = Array.isArray(data?.[tabCfg.dataKey]) ? data[tabCfg.dataKey] : [];
      items.push(...list);

      if (typeof onProgress === 'function') {
        onProgress(`正在拉取 ${tabCfg.label}（第 ${page} 页 / 已获取 ${items.length} 条）...`, {
          tabId: tabCfg.id,
          page,
          count: items.length
        });
      }

      const nextIndex = data?.next_index ?? -1;
      const nextLogDate = data?.log_date || '';
      if (nextIndex === -1 && !nextLogDate) {
        break;
      }
      if (nextIndex === -1 && nextLogDate) {
        index = 0;
        logDate = nextLogDate;
      } else {
        index = nextIndex;
        logDate = nextLogDate;
      }
    }

    return items;
  }

  async function fetchPrompterRecords(ctx, tabCfg, onProgress, signal, fetchFn = apiGetJson) {
    const items = [];
    const pageSize = 200;
    for (let page = 1; page <= MAX_PROMPTER_PAGES; page++) {
      if (signal?.aborted) {
        const abortErr = new Error('已取消导出');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const qs = new URLSearchParams();
      qs.set('anchor_uid', String(ctx.uid || ''));
      qs.set('live_id', String(ctx.liveKey || ''));
      qs.set('page', String(page));
      qs.set('page_size', String(pageSize));
      const url = `${API_BASE}/xlive/mcn-interface/v1/prompter/GetPrompterRecords?${qs.toString()}`;
      const data = await fetchFn(url, signal);
      const list = Array.isArray(data?.list) ? data.list : [];
      items.push(...list);
      if (typeof onProgress === 'function') {
        onProgress(`正在拉取 ${tabCfg.label}（第 ${page} 页 / 已获取 ${items.length} 条）...`, {
          tabId: tabCfg.id,
          page,
          count: items.length
        });
      }
      const total = Number(data?.total || 0);
      if (list.length < pageSize || (total > 0 && items.length >= total)) {
        break;
      }
    }
    return items;
  }

  async function fetchTabRecords(ctx, tabId, onProgress, signal, fetchFn = apiGetJson) {
    const tabCfg = TAB_BY_ID.get(Number(tabId));
    if (!tabCfg) {
      throw new Error(`未知记录类型: ${tabId}`);
    }
    if (signal?.aborted) {
      const abortErr = new Error('已取消导出');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    if (tabCfg.kind === 'scroll') {
      return fetchScrollRecords(ctx, tabCfg, onProgress, signal, fetchFn);
    }

    if (tabCfg.kind === 'normal') {
      if (typeof onProgress === 'function') {
        onProgress(`正在拉取 ${tabCfg.label}...`, { tabId: tabCfg.id, page: 1, count: 0 });
      }
      const qs = buildBaseQuery(ctx);
      qs.set('type', String(tabCfg.id));
      const data = await fetchFn(
        `${API_BASE}/xlive/mcn-interface/v1/anchorLiveData/GetLiveRecordInfos?${qs.toString()}`,
        signal
      );
      const list = Array.isArray(data?.[tabCfg.dataKey]) ? data[tabCfg.dataKey] : [];
      if (typeof onProgress === 'function') {
        onProgress(`已拉取 ${tabCfg.label}（共 ${list.length} 条）`, {
          tabId: tabCfg.id,
          page: 1,
          count: list.length
        });
      }
      return list;
    }

    if (tabCfg.kind === 'note') {
      if (typeof onProgress === 'function') {
        onProgress(`正在拉取 ${tabCfg.label}...`, { tabId: tabCfg.id, page: 1, count: 0 });
      }
      const qs = new URLSearchParams();
      qs.set('live_key', String(ctx.liveKey || ''));
      qs.set('uid', String(ctx.uid || ''));
      const data = await fetchFn(
        `${API_BASE}/xlive/mcn-interface/v1/mcn_mng/GetReplayNote?${qs.toString()}`,
        signal
      );
      const list = Array.isArray(data?.notes) ? data.notes : [];
      if (typeof onProgress === 'function') {
        onProgress(`已拉取 ${tabCfg.label}（共 ${list.length} 条）`, {
          tabId: tabCfg.id,
          page: 1,
          count: list.length
        });
      }
      return list;
    }

    if (tabCfg.kind === 'prompter') {
      return fetchPrompterRecords(ctx, tabCfg, onProgress, signal, fetchFn);
    }

    return [];
  }

  async function fetchAllRecords(ctx, onProgress, signal, fetchFn = apiGetJson) {
    if (typeof onProgress === 'function') {
      onProgress('正在拉取场次概览...');
    }
    let baseInfo = null;
    let baseInfoError = '';
    try {
      baseInfo = await fetchBaseInfo(ctx, signal, fetchFn);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      baseInfoError = err?.message || '获取场次概览失败';
    }

    const results = {};
    const statusMap = {};

    for (const tab of TAB_DEFS) {
      if (signal?.aborted) {
        const abortErr = new Error('已取消导出');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      try {
        const items = await fetchTabRecords(ctx, tab.id, onProgress, signal, fetchFn);
        results[tab.key] = items;
        statusMap[tab.key] = { ok: true, count: items.length, error: '' };
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        results[tab.key] = [];
        statusMap[tab.key] = { ok: false, count: 0, error: err?.message || '拉取失败' };
      }
    }

    return {
      ctx,
      baseInfo,
      baseInfoError,
      records: results,
      statusMap
    };
  }

  // ==================== 表格映射与导出构建 ====================

  function resolveSessionStartSec(ctx, baseInfo) {
    const s1 = normalizeUnixSec(ctx?.startTime);
    if (s1 > 0) return s1;
    if (baseInfo?.start_time) {
      const iso = String(baseInfo.start_time).trim().replace(' ', 'T') + '+08:00';
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) return Math.floor(ms / 1000);
    }
    return 0;
  }

  function buildMetaSummary(ctx, baseInfo, statusMap = {}, baseInfoError = '') {
    const b = baseInfo || {};
    const startSec = resolveSessionStartSec(ctx, baseInfo);
    const endSec = normalizeUnixSec(ctx?.endTime);
    const nickname = b.nickname || ctx?.domNickname || '';
    const startText = b.start_time || formatShanghaiDateTime(startSec);
    const endText = b.end_time || formatShanghaiDateTime(endSec);
    const durationSec = toFiniteNumberOrNull(b.duration) ?? (endSec > startSec ? endSec - startSec : null);

    return {
      nickname,
      uid: String(ctx?.uid || ''),
      live_key: String(ctx?.liveKey || ''),
      title: b.title || '',
      agent_name: b.agent_name || '',
      recruit_staff_uname: b.recruit_staff_uname || '',
      start_time: startText,
      end_time: endText,
      start_timestamp: startSec,
      end_timestamp: endSec,
      duration_sec: durationSec,
      duration_text: durationSec !== null ? formatDurationHMS(durationSec) : '',
      is_auth: b.is_auth !== undefined ? Boolean(b.is_auth) : null,
      income: toFiniteNumberOrNull(b.income),
      revenue: toFiniteNumberOrNull(b.revenue),
      pay_rate: toFiniteNumberOrNull(b.pay_rate),
      pay_count: toFiniteNumberOrNull(b.pay_count),
      enter_count: toFiniteNumberOrNull(b.enter_count),
      enter_pv: toFiniteNumberOrNull(b.enter_pv),
      danmu_count: toFiniteNumberOrNull(b.danmu_count),
      danmu_num: toFiniteNumberOrNull(b.danmu_num),
      one_min_enter_watch_count: toFiniteNumberOrNull(b.one_min_enter_watch_count),
      new_fans_count: toFiniteNumberOrNull(b.new_fans_count),
      home_recommend_show_pv: toFiniteNumberOrNull(b.home_recommend?.show_pv),
      home_recommend_click_pv: toFiniteNumberOrNull(b.home_recommend?.click_pv),
      home_recommend_ctr: b.home_recommend?.ctr !== undefined && b.home_recommend?.ctr !== null ? String(b.home_recommend.ctr) : '',
      exported_at: formatShanghaiDateTime(Math.floor(Date.now() / 1000)),
      base_info_error: baseInfoError || '',
      counts: Object.fromEntries(TAB_DEFS.map((t) => [t.key, statusMap[t.key]?.count ?? 0])),
      status: statusMap
    };
  }

  function buildOverviewSheet(meta) {
    const rows = [
      ['主播昵称', meta.nickname, '本场基本身份信息'],
      ['主播 UID', String(meta.uid || ''), '以文本保存避免精度截断'],
      ['场次 live_key', String(meta.live_key || ''), '以文本保存避免精度截断'],
      ['直播间标题', meta.title, ''],
      ['运营经纪人', meta.agent_name, ''],
      ['招募经纪人', meta.recruit_staff_uname, ''],
      ['开播时间', meta.start_time, '北京时间 (UTC+8)'],
      ['下播时间', meta.end_time, '北京时间 (UTC+8)'],
      ['直播时长', meta.duration_text, meta.duration_sec !== null ? `${meta.duration_sec} 秒` : ''],
      ['主播授权状态', meta.is_auth === null ? '' : (meta.is_auth ? '已授权' : '未授权'), ''],
      ['本场流水(元)', meta.income ?? '', ''],
      ['本场收益(元)', meta.revenue ?? '', ''],
      ['付费率(%)', meta.pay_rate ?? '', ''],
      ['付费人数', meta.pay_count ?? '', ''],
      ['进房人数(UV)', meta.enter_count ?? '', ''],
      ['进房人次(PV)', meta.enter_pv ?? '', ''],
      ['弹幕人数', meta.danmu_count ?? '', ''],
      ['弹幕条数', meta.danmu_num ?? '', ''],
      ['1分钟进房观看人数', meta.one_min_enter_watch_count ?? '', ''],
      ['净增粉丝', meta.new_fans_count ?? '', ''],
      ['首页推荐曝光次数', meta.home_recommend_show_pv ?? '', ''],
      ['首页推荐点击次数', meta.home_recommend_click_pv ?? '', ''],
      ['首页推荐CTR(%)', meta.home_recommend_ctr, ''],
      ['导出时间', meta.exported_at, meta.base_info_error ? `概览拉取异常: ${meta.base_info_error}` : '']
    ];

    for (const tab of TAB_DEFS) {
      const st = meta.status?.[tab.key];
      const count = st ? st.count : 0;
      const note = st && !st.ok ? `拉取失败: ${st.error}` : '拉取成功';
      rows.push([`${tab.label}条数`, count, note]);
    }

    return {
      name: '场次概览',
      headers: ['指标项', '指标值', '说明'],
      widths: [24, 34, 34],
      rows
    };
  }

  function buildTabTable(tabId, items, startSec) {
    const list = Array.isArray(items) ? items : [];
    switch (Number(tabId)) {
      case 1:
        return {
          name: '礼物记录',
          headers: [
            '序号', '时间', '回放进度', '用户昵称', '礼物名称', '数量',
            '价值(电池)', '折合流水(元)', '财富等级', '粉丝牌名称', '粉丝牌等级',
            '大航海身份', '时间戳(秒)'
          ],
          widths: [8, 20, 12, 22, 18, 8, 12, 14, 10, 16, 12, 12, 14],
          rows: list.map((item, idx) => {
            const ts = normalizeUnixSec(item?.send_gift_time);
            const giftValue = toFiniteNumberOrNull(item?.gift_value);
            const rmb = giftValue !== null ? Math.round((giftValue / 10) * 100) / 100 : '';
            return [
              idx + 1,
              formatShanghaiDateTime(ts),
              formatRelativeOffset(ts, startSec),
              String(item?.nickname ?? ''),
              String(item?.gift_name ?? ''),
              toFiniteNumberOrNull(item?.gift_count) ?? '',
              giftValue ?? '',
              rmb,
              toFiniteNumberOrNull(item?.wealth?.level) ?? '',
              String(item?.medal?.name ?? ''),
              toFiniteNumberOrNull(item?.medal?.level) ?? '',
              formatGuardLevel(item?.medal?.guard_level),
              ts ? String(ts) : ''
            ];
          })
        };

      case 2:
        return {
          name: '弹幕记录',
          headers: [
            '序号', '时间', '回放进度', '用户昵称', '弹幕内容', '弹幕类型',
            '财富等级', '粉丝牌名称', '粉丝牌等级', '大航海身份', '时间戳(秒)'
          ],
          widths: [8, 20, 12, 22, 48, 14, 10, 16, 12, 12, 14],
          rows: list.map((item, idx) => {
            const ts = normalizeUnixSec(item?.danmu_time);
            return [
              idx + 1,
              formatShanghaiDateTime(ts),
              formatRelativeOffset(ts, startSec),
              String(item?.nickname ?? ''),
              String(item?.content ?? ''),
              String(item?.danmu_type ?? ''),
              toFiniteNumberOrNull(item?.wealth?.level) ?? '',
              String(item?.medal?.name ?? ''),
              toFiniteNumberOrNull(item?.medal?.level) ?? '',
              formatGuardLevel(item?.medal?.guard_level),
              ts ? String(ts) : ''
            ];
          })
        };

      case 3:
        return {
          name: 'PK记录',
          headers: [
            '序号', 'PK开始时间', 'PK结束时间', '相对开播进度', 'PK时长(秒)',
            'PK流水(元)', 'PK付费人数', '开始时间戳', '结束时间戳'
          ],
          widths: [8, 20, 20, 14, 12, 14, 14, 14, 14],
          rows: list.map((item, idx) => {
            const st = normalizeUnixSec(item?.pk_start_time);
            const et = normalizeUnixSec(item?.pk_end_time);
            const dur = st && et && et >= st ? et - st : '';
            return [
              idx + 1,
              formatShanghaiDateTime(st),
              formatShanghaiDateTime(et),
              formatRelativeOffset(st, startSec),
              dur,
              toFiniteNumberOrNull(item?.pk_income) ?? '',
              toFiniteNumberOrNull(item?.pk_pay_count) ?? '',
              st ? String(st) : '',
              et ? String(et) : ''
            ];
          })
        };

      case 4:
        return {
          name: '违规记录',
          headers: ['序号', '违规处罚时间', '回放进度', '违规原因', '违规处罚', '时间戳(秒)'],
          widths: [8, 20, 12, 36, 36, 14],
          rows: list.map((item, idx) => {
            const ts = normalizeUnixSec(item?.violation_time);
            return [
              idx + 1,
              formatShanghaiDateTime(ts),
              formatRelativeOffset(ts, startSec),
              String(item?.violation_reason ?? ''),
              String(item?.violation_punishment ?? ''),
              ts ? String(ts) : ''
            ];
          })
        };

      case 5:
        return {
          name: '复盘笔记',
          headers: ['序号', '笔记时间', '回放进度', '笔记内容', '笔记ID', '时间戳(秒)'],
          widths: [8, 20, 12, 52, 16, 14],
          rows: list.map((item, idx) => {
            const ts = normalizeUnixSec(item?.time);
            return [
              idx + 1,
              formatShanghaiDateTime(ts),
              formatRelativeOffset(ts, startSec),
              String(item?.note ?? ''),
              item?.id !== undefined && item?.id !== null ? String(item.id) : '',
              ts ? String(ts) : ''
            ];
          })
        };

      case 6:
        return {
          name: '提词记录',
          headers: ['序号', '发送时间', '回放进度', '发送人', '提词内容', '时间戳(秒)'],
          widths: [8, 20, 12, 20, 52, 14],
          rows: list.map((item, idx) => {
            const ts = normalizeUnixSec(item?.send_time);
            return [
              idx + 1,
              formatShanghaiDateTime(ts),
              formatRelativeOffset(ts, startSec),
              String(item?.staff_name ?? ''),
              String(item?.content ?? ''),
              ts ? String(ts) : ''
            ];
          })
        };

      default:
        throw new Error(`未知标签页 ID: ${tabId}`);
    }
  }

  function buildCsvText(table) {
    const lines = [table.headers.map(csvCell).join(',')];
    for (const row of table.rows) {
      lines.push(row.map(csvCell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  function buildFilenamePrefix(ctx, baseInfo) {
    const nickname = sanitizeFilename(baseInfo?.nickname || ctx?.domNickname || ctx?.uid || '主播');
    let dateTag = '';
    const startSec = resolveSessionStartSec(ctx, baseInfo);
    if (startSec) {
      const dt = formatShanghaiDateTime(startSec);
      dateTag = dt.slice(0, 10).replace(/-/g, '') + '_' + dt.slice(11, 16).replace(':', '');
    } else {
      dateTag = formatShanghaiCompactDate();
    }
    const liveKeyPart = sanitizeFilename(ctx?.liveKey || '');
    return [nickname, dateTag, liveKeyPart ? `场次${liveKeyPart}` : '场次记录'].filter(Boolean).join('_');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // ==================== UI 挂载与交互 ====================

  let activeAbortController = null;
  let lastSessionKey = '';
  let lastKnownHref = '';
  let ensureScheduled = false;
  let tabSyncScheduled = false;
  let tabObserver = null;
  let observedSelectBtnsEl = null;

  function isReplayPage() {
    return typeof window !== 'undefined' && window.location.pathname.includes(REPLAY_PATH_PART);
  }

  function disconnectTabObserver() {
    if (tabObserver) {
      tabObserver.disconnect();
      tabObserver = null;
    }
    observedSelectBtnsEl = null;
  }

  function detectActiveTabId(sessionRecordEl) {
    const root = sessionRecordEl || document.querySelector('.session-record');
    if (!root) return 1;

    const checkedInput = root.querySelector('.select-btns .el-radio.is-checked input.el-radio__original');
    if (checkedInput && checkedInput.value) {
      const num = Number(checkedInput.value);
      if (TAB_BY_ID.has(num)) return num;
    }

    const checkedLabel = root.querySelector('.select-btns .el-radio.is-checked .h16, .select-btns .el-radio.is-checked .el-radio__label');
    if (checkedLabel && checkedLabel.textContent) {
      const txt = checkedLabel.textContent.trim();
      const hit = TAB_DEFS.find((t) => txt.includes(t.label));
      if (hit) return hit.id;
    }

    return 1;
  }

  function updateToolbarTabLabel(bar) {
    if (!bar) return;
    const sr = typeof bar.closest === 'function' ? bar.closest('.session-record') : null;
    const tabId = detectActiveTabId(sr);
    const tab = TAB_BY_ID.get(tabId) || TAB_DEFS[0];
    const csvBtn = bar.querySelector('[data-gah-action="csv"]');
    if (csvBtn) {
      const nextText = `导出${tab.label} CSV`;
      const nextId = String(tab.id);
      if (csvBtn.textContent !== nextText) {
        csvBtn.textContent = nextText;
      }
      if (csvBtn.dataset && csvBtn.dataset.tabId !== nextId) {
        csvBtn.dataset.tabId = nextId;
      }
    }
  }

  function scheduleTabSync() {
    if (tabSyncScheduled) return;
    tabSyncScheduled = true;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
    raf(() => {
      tabSyncScheduled = false;
      const bar = typeof document !== 'undefined' ? document.getElementById(BAR_ID) : null;
      if (bar) {
        updateToolbarTabLabel(bar);
      }
    });
  }

  function setToolbarBusy(bar, busy, statusText = '', isError = false) {
    if (!bar) return;
    const nextBusy = busy ? '1' : '0';
    if (bar.dataset.busy !== nextBusy) {
      bar.dataset.busy = nextBusy;
    }
    const actionBtns = bar.querySelectorAll('button[data-gah-action]');
    for (const btn of actionBtns) {
      const act = btn.getAttribute('data-gah-action');
      if (act === 'cancel') {
        const nextDisplay = busy ? 'inline-flex' : 'none';
        if (btn.style.display !== nextDisplay) {
          btn.style.display = nextDisplay;
        }
      } else if (btn.disabled !== Boolean(busy)) {
        btn.disabled = Boolean(busy);
      }
    }
    const statusEl = bar.querySelector('.gah-re-status');
    if (statusEl && statusText !== undefined) {
      if (statusEl.textContent !== statusText) {
        statusEl.textContent = statusText;
      }
      const nextErr = Boolean(isError);
      const nextBusyCls = Boolean(busy);
      if (statusEl.classList.contains('is-error') !== nextErr) {
        statusEl.classList.toggle('is-error', nextErr);
      }
      if (statusEl.classList.contains('is-busy') !== nextBusyCls) {
        statusEl.classList.toggle('is-busy', nextBusyCls);
      }
    }
  }

  async function handleExportAction(bar, action) {
    if (bar.dataset.busy === '1') return;

    const ctx = getReplayContext();
    if (!ctx.liveKey || !ctx.uid) {
      setToolbarBusy(bar, false, '缺少 live_key 或 uid 参数，无法拉取记录', true);
      return;
    }

    if (activeAbortController) {
      activeAbortController.abort();
    }
    const controller = new AbortController();
    activeAbortController = controller;
    const { signal } = controller;

    setToolbarBusy(bar, true, '正在准备导出...');

    const onProgress = (msg) => {
      if (!signal.aborted) {
        setToolbarBusy(bar, true, msg);
      }
    };

    try {
      if (action === 'csv') {
        const tabId = detectActiveTabId(bar.closest('.session-record'));
        const tab = TAB_BY_ID.get(tabId) || TAB_DEFS[0];

        onProgress('正在获取场次基础信息...');
        let baseInfo = null;
        try {
          baseInfo = await fetchBaseInfo(ctx, signal);
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
        }

        const items = await fetchTabRecords(ctx, tab.id, onProgress, signal);
        const startSec = resolveSessionStartSec(ctx, baseInfo);
        const table = buildTabTable(tab.id, items, startSec);
        const csv = buildCsvText(table);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const prefix = buildFilenamePrefix(ctx, baseInfo);
        triggerDownload(blob, `${prefix}_${tab.label}.csv`);
        setToolbarBusy(bar, false, `已导出 ${tab.label} CSV（共 ${items.length} 条）`);
        return;
      }

      if (action === 'xlsx' || action === 'json') {
        const bundle = await fetchAllRecords(ctx, onProgress, signal);
        const meta = buildMetaSummary(ctx, bundle.baseInfo, bundle.statusMap, bundle.baseInfoError);
        const prefix = buildFilenamePrefix(ctx, bundle.baseInfo);
        const startSec = resolveSessionStartSec(ctx, bundle.baseInfo);

        if (action === 'xlsx') {
          onProgress('正在生成 Excel (.xlsx) 文件...');
          const sheets = [buildOverviewSheet(meta)];
          for (const tab of TAB_DEFS) {
            sheets.push(buildTabTable(tab.id, bundle.records[tab.key], startSec));
          }
          const blob = buildXlsxBlob(sheets);
          triggerDownload(blob, `${prefix}_场次完整记录.xlsx`);
          const totalRows = TAB_DEFS.reduce((sum, t) => sum + (bundle.records[t.key]?.length || 0), 0);
          const failedTabs = TAB_DEFS.filter((t) => bundle.statusMap[t.key] && !bundle.statusMap[t.key].ok).map((t) => t.label);
          const warnPart = failedTabs.length ? `（${failedTabs.join('、')}拉取失败）` : '';
          setToolbarBusy(
            bar,
            false,
            `已导出全部 Excel（7 个工作表，明细 ${totalRows} 条）${warnPart}`,
            failedTabs.length > 0
          );
          return;
        }

        if (action === 'json') {
          onProgress('正在生成 JSON 文件...');
          const payload = {
            meta,
            gift_income_details: bundle.records.gift || [],
            danmu_details: bundle.records.danmu || [],
            pk_details: bundle.records.pk || [],
            violation_details: bundle.records.violation || [],
            notes: bundle.records.note || [],
            prompter_records: bundle.records.prompter || []
          };
          const blob = new Blob([JSON.stringify(payload, null, 2)], {
            type: 'application/json;charset=utf-8;'
          });
          triggerDownload(blob, `${prefix}_场次完整记录.json`);
          const totalRows = TAB_DEFS.reduce((sum, t) => sum + (bundle.records[t.key]?.length || 0), 0);
          setToolbarBusy(bar, false, `已导出全部 JSON（明细共 ${totalRows} 条）`);
          return;
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        setToolbarBusy(bar, false, '已取消导出');
      } else {
        setToolbarBusy(bar, false, `导出失败：${err?.message || '未知错误'}`, true);
      }
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
    }
  }

  function createExportBar() {
    const bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'gah-re-bar';
    bar.dataset.busy = '0';
    bar.innerHTML = `
      <div class="gah-re-left">
        <span class="gah-re-badge">全量导出</span>
        <span class="gah-re-status">自动翻页拉取完整场次明细（不受页面滚动懒加载限制）</span>
      </div>
      <div class="gah-re-actions">
        <button type="button" class="gah-re-btn gah-re-btn-outline" data-gah-action="csv">导出礼物记录 CSV</button>
        <button type="button" class="gah-re-btn gah-re-btn-primary" data-gah-action="xlsx">导出全部 Excel</button>
        <button type="button" class="gah-re-btn gah-re-btn-ghost" data-gah-action="json">导出全部 JSON</button>
        <button type="button" class="gah-re-btn gah-re-btn-danger" data-gah-action="cancel" style="display:none;">取消</button>
      </div>
    `;

    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-gah-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-gah-action');
      if (action === 'cancel') {
        if (activeAbortController) {
          activeAbortController.abort();
        }
        return;
      }
      handleExportAction(bar, action);
    });

    return bar;
  }

  function bindTabControls(sessionRecord) {
    const selectBtns = sessionRecord.querySelector('.select-btns');
    if (!selectBtns) {
      disconnectTabObserver();
      return;
    }

    if (selectBtns.dataset.gahReplayTabBound !== '1') {
      selectBtns.dataset.gahReplayTabBound = '1';
      selectBtns.addEventListener('click', scheduleTabSync);
      selectBtns.addEventListener('change', scheduleTabSync);
    }

    if (observedSelectBtnsEl !== selectBtns && typeof MutationObserver !== 'undefined') {
      disconnectTabObserver();
      observedSelectBtnsEl = selectBtns;
      tabObserver = new MutationObserver(() => {
        scheduleTabSync();
      });
      tabObserver.observe(selectBtns, {
        attributes: true,
        subtree: true,
        attributeFilter: ['class', 'aria-checked']
      });
    }
  }

  function mountExportBar() {
    ensureScheduled = false;
    if (typeof window !== 'undefined') {
      lastKnownHref = window.location.href;
    }

    if (!isReplayPage()) {
      disconnectTabObserver();
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }
      lastSessionKey = '';
      return;
    }

    const ctx = getReplayContext();
    const curSessionKey = `${ctx.liveKey}|${ctx.uid}|${ctx.startTime}|${ctx.endTime}`;
    if (lastSessionKey && lastSessionKey !== curSessionKey) {
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }
      const existingBar = document.getElementById(BAR_ID);
      if (existingBar) {
        setToolbarBusy(existingBar, false, '自动翻页拉取完整场次明细（不受页面滚动懒加载限制）');
      }
    }
    lastSessionKey = curSessionKey;

    const sessionRecord = document.querySelector('.session-record');
    if (!sessionRecord) {
      disconnectTabObserver();
      return;
    }

    let bar = document.getElementById(BAR_ID);
    if (!bar || !sessionRecord.contains(bar)) {
      if (bar) bar.remove();
      bar = createExportBar();
      const header = sessionRecord.querySelector(':scope > .header');
      if (header && header.nextSibling) {
        sessionRecord.insertBefore(bar, header.nextSibling);
      } else {
        sessionRecord.prepend(bar);
      }
    }

    bindTabControls(sessionRecord);
    updateToolbarTabLabel(bar);
  }

  function scheduleMount() {
    if (ensureScheduled) return;
    ensureScheduled = true;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
    raf(mountExportBar);
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const docObserver = new MutationObserver(() => {
      // 回调内仅做只读判断，严禁直接修改 DOM，避免微任务死循环
      if (!isReplayPage()) {
        if (lastKnownHref && window.location.href !== lastKnownHref) {
          scheduleMount();
        }
        return;
      }
      if (window.location.href !== lastKnownHref) {
        scheduleMount();
        return;
      }
      const sr = document.querySelector('.session-record');
      const bar = document.getElementById(BAR_ID);
      if (sr && (!bar || !sr.contains(bar))) {
        scheduleMount();
      }
    });

    const target = document.documentElement || document.body;
    if (target) {
      docObserver.observe(target, { childList: true, subtree: true });
    }

    window.addEventListener('popstate', scheduleMount);
    mountExportBar();
    let retries = 0;
    const bootTimer = setInterval(() => {
      retries += 1;
      mountExportBar();
      if ((isReplayPage() && document.getElementById(BAR_ID)) || retries >= 20) {
        clearInterval(bootTimer);
      }
    }, 500);
  }

  const exportedApi = {
    TAB_DEFS,
    normalizeUnixSec,
    formatShanghaiDateTime,
    formatRelativeOffset,
    formatDurationHMS,
    formatGuardLevel,
    sanitizeFilename,
    csvCell,
    stripInvalidXmlChars,
    escapeXml,
    crc32,
    buildXlsxUint8Array,
    buildXlsxBlob,
    getReplayContext,
    fetchBaseInfo,
    fetchScrollRecords,
    fetchPrompterRecords,
    fetchTabRecords,
    fetchAllRecords,
    buildMetaSummary,
    buildOverviewSheet,
    buildTabTable,
    buildCsvText,
    buildFilenamePrefix,
    detectActiveTabId,
    updateToolbarTabLabel,
    setToolbarBusy,
    mountExportBar
  };

  if (typeof window !== 'undefined') {
    window.GalaxyReplayExporter = exportedApi;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportedApi;
  }
})();
