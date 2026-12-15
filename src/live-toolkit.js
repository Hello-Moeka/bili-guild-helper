(() => {
  'use strict';

  if (/^\/galaxy(\/|$)/.test(window.location.pathname || '')) return;

  const Settings = window.GAHSettings;
  if (!Settings) return;

  const CARD_SELECTOR =
    'a[class~="group"][class~="block"][href*="live.bilibili.com/"],a.Item_card-item_vf59q,[class*="index_item"] a[href*="live.bilibili.com/"]';
  const RIGHT_BOX_SELECTOR = '#aside-area-vm,.aside-area,.right-dynamic-modules';
  const STYLE_ID = 'gah-live-toolkit-style';
  const API = {
    searchAnchor: 'https://api.live.bilibili.com/xlive/mcn-interface/v1/mcn_mng/SearchAnchor',
    createOrder: 'https://api.live.bilibili.com/xlive/mcn-interface/v1/union/createUnionOrder',
    roomInit: 'https://api.live.bilibili.com/room/v1/Room/room_init',
    roomInfo: 'https://workers.vrp.moe/bilibili/room-info',
    guildPage: 'https://laplace.live/stats'
  };

  let currentSettings = { ...Settings.DEFAULT_SETTINGS };
  let styleInjected = false;

  const STYLE_CSS = `
    .anchor-status-container {
      display: block;
      margin-top: 3px;
      line-height: 1;
    }
    .anchor-status {
      display: inline-block;
      margin-right: 5px;
      padding: 2px 6px;
      border-radius: 3px;
      font-size: 12px;
      font-weight: bold;
      color: #fff;
    }
    .status-signed { background: #4CAF50; }
    .status-unsigned { background: #FF5722; }
    .status-star { background: #FFD700; color: #333; }
    .status-normal { background: #757575; }
    .anchor-cache-info { background: #E0E0E0; color: #666; font-weight: normal; font-size: 11px; }
    .header-room-info {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      justify-content: center;
      gap: 2px;
      min-width: 0;
      height: 36px;
      padding: 0;
      overflow: hidden;
      white-space: nowrap;
      color: inherit;
      font-size: 12px;
      line-height: 16px;
      font-variant-numeric: tabular-nums;
    }
    .header-room-info__line {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
      height: 16px;
      overflow: hidden;
    }
    .header-room-info__item {
      display: inline-flex;
      align-items: center;
      min-width: 0;
      flex: 0 0 auto;
    }
    .header-room-info__item-title {
      flex: 1 1 auto;
      min-width: 80px;
      overflow: hidden;
    }
    .header-room-info__item-area {
      flex: 1 1 auto;
      min-width: 80px;
    }
    .header-room-info__meta {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
      max-width: 100%;
      margin-left: auto;
      flex: 0 1 auto;
    }
    .header-room-info__item-guild {
      flex: 0 1 auto;
      max-width: 180px;
    }
    .header-room-info__label {
      margin-right: 4px;
      opacity: .52;
      font-size: 12px;
    }
    .header-room-info__value,
    .header-room-info__title-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      opacity: .88;
    }
    .header-room-info__title-text {
      flex: 1 1 auto;
      opacity: .78;
    }
    .header-room-info__badges {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .header-room-info__badge {
      padding: 0;
      border: 0;
      font-size: 12px;
      font-weight: 500;
      line-height: 16px;
    }
    .header-room-info__badge.is-signed { color: #9bd8a7; }
    .header-room-info__badge.is-unsigned { color: #ffae97; }
    .header-room-info__badge.is-star { color: #f4d46b; }
    .header-room-info__badge.is-normal { color: rgba(255, 255, 255, .66); }
    .header-room-info__cache { font-size: 11px; opacity: .48; }
  `;

  function ensureStyle() {
    if (styleInjected && document.getElementById(STYLE_ID)) return;
    const target = document.head || document.documentElement;
    if (!target) return;
    let st = document.getElementById(STYLE_ID);
    if (!st) {
      st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = STYLE_CSS;
      target.appendChild(st);
    }
    styleInjected = true;
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function getRoomIdFromUrl(url) {
    const m = String(url || '').match(/live\.bilibili\.com\/(\d+)/);
    return m ? m[1] : null;
  }

  function getPageRoomId() {
    const m = location.pathname.match(/\/(\d+)\/?$/);
    return m ? m[1] : null;
  }

  function isMainLivePage() {
    return /^\/\d+\/?$/.test(location.pathname);
  }

  function bgFetch(options) {
    return new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
        reject(new Error('扩展上下文不可用'));
        return;
      }
      chrome.runtime.sendMessage({ type: 'GAH_BG_FETCH', ...options }, (resp) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!resp || !resp.ok) {
          reject(new Error(resp?.error || '请求失败'));
          return;
        }
        resolve(resp.data);
      });
    });
  }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4000) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const resp = await fetch(url, {
        ...options,
        signal: controller ? controller.signal : undefined
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  //=====================【签约繁星】=====================
  function formatCacheDays(ts) {
    if (!ts) return '今天';
    const d = Math.floor((Date.now() / 1000 - ts) / 86400);
    return d <= 0 ? '今天' : `${d}天前`;
  }

  function authHeaders() {
    const tk = String(currentSettings.cacheToken || '').trim();
    return tk ? { Authorization: 'Bearer ' + tk } : {};
  }

  const inflightFetches = new Map();
  async function fetchAnchor(rid) {
    if (inflightFetches.has(rid)) {
      return inflightFetches.get(rid);
    }
    const p = _doFetchAnchor(rid).finally(() => {
      inflightFetches.delete(rid);
    });
    inflightFetches.set(rid, p);
    return p;
  }

  async function _doFetchAnchor(rid) {
    const cs = String(currentSettings.cacheServer || '')
      .trim()
      .replace(/\/+$/, '');
    if (cs) {
      try {
        const cr = await bgFetch({
          url: `${cs}/api/anchor?rid=${encodeURIComponent(rid)}`,
          method: 'GET',
          headers: authHeaders(),
          responseType: 'json',
          timeoutMs: 3000
        });
        if (cr && cr.code === 0 && cr.data) {
          if (typeof cr.data.signed === 'boolean' || typeof cr.data.signed === 'number') {
            return { ...cr.data, cachedDays: formatCacheDays(cr.updated) };
          }
        }
      } catch (_e) {}
    }

    let info = { signed: null, star: null };
    try {
      const d = await fetchJsonWithTimeout(
        `${API.searchAnchor}?search_type=3&search=${encodeURIComponent(rid)}`,
        { method: 'GET', credentials: 'include' },
        3500
      );
      if (d && d.code === 0 && d.data && Array.isArray(d.data.items) && d.data.items.length > 0) {
        const item = d.data.items[0];
        info = { signed: !!item.is_signed, star: item.is_star_anchor === 1 };
      }
    } catch (_e) {
      info = { signed: null, star: null };
    }

    if (info.signed !== null && cs) {
      bgFetch({
        url: `${cs}/api/anchor`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          room_id: Number(rid),
          signed: info.signed ? 1 : 0,
          star: info.star ? 1 : 0
        }),
        responseType: 'text',
        timeoutMs: 3000
      }).catch(() => {});
    }
    return info;
  }

  //==================列表卡片标签==================
  const processed = new Set();
  const retryMap = new Map();
  const domPending = new Map();

  function cooldownOf(map, rid, base, cap) {
    const r = map.get(rid);
    if (!r) return 0;
    return Math.min(base * 2 ** r.count, cap);
  }

  function bumpCooldown(map, rid) {
    const r = map.get(rid) || { count: 0, lastAt: 0 };
    r.count++;
    r.lastAt = Date.now();
    map.set(rid, r);
  }

  function maybeRetry(map, rid, base, cap) {
    const cd = cooldownOf(map, rid, base, cap);
    if (Date.now() - (map.get(rid)?.lastAt || 0) > cd) {
      processed.delete(rid);
      bumpCooldown(map, rid);
    }
  }

  function addProcessed(rid) {
    if (processed.size >= 500) {
      processed.clear();
      retryMap.clear();
      domPending.clear();
    }
    processed.add(rid);
  }

  function findCardMount(card) {
    const detail = Array.from(card.children || []).find((child) =>
      child.querySelector?.('span.truncate.text-14px.text-text-normal')
    );
    if (detail) return detail;

    const nameDom = card.querySelector(
      '[class*="nickName"],[class*="nickname"],[class*="user-name"],.Item_nickName_KO2QE,.user-name,.name'
    );
    let target = nameDom?.parentElement;
    if (target?.parentElement) target = target.parentElement;
    return target || (card.tagName === 'A' ? card : null);
  }

  async function handleCard(card) {
    if (!currentSettings.toolkitEnabled || !currentSettings.toolkitAutoScan) return;
    const a = card.querySelector('a[href*="live.bilibili.com/"]') || (card.tagName === 'A' ? card : null);
    if (!a || !a.href) return;
    const rid = getRoomIdFromUrl(a.href);
    if (!rid) return;
    if (card.querySelector('.anchor-status-container')) {
      addProcessed(rid);
      return;
    }
    if (processed.has(rid)) return;
    processed.add(rid);

    const info = await fetchAnchor(rid);
    if (!currentSettings.toolkitEnabled || !currentSettings.toolkitAutoScan) {
      processed.delete(rid);
      return;
    }
    if (info.signed === null) {
      maybeRetry(retryMap, rid, 1000, 30000);
      return;
    }
    retryMap.delete(rid);

    const insertTarget = findCardMount(card);
    if (!insertTarget) {
      maybeRetry(domPending, rid, 500, 15000);
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'anchor-status-container';

    const tag1 = document.createElement('span');
    tag1.className = `anchor-status ${info.signed ? 'status-signed' : 'status-unsigned'}`;
    tag1.textContent = info.signed ? '已签约' : '未签约';

    const tag2 = document.createElement('span');
    tag2.className = `anchor-status ${info.star ? 'status-star' : 'status-normal'}`;
    tag2.textContent = info.star ? '繁星' : '普通';

    if (info.cachedDays !== undefined) {
      const tag3 = document.createElement('span');
      tag3.className = 'anchor-status anchor-cache-info';
      tag3.textContent = '缓存 ' + info.cachedDays;
      wrap.append(tag3);
    }
    wrap.append(tag1, tag2);
    insertTarget.appendChild(wrap);
  }

  let scanning = false;
  async function scanAllCard() {
    if (!currentSettings.toolkitEnabled || !currentSettings.toolkitAutoScan) return;
    if (scanning) return;
    scanning = true;
    try {
      ensureStyle();
      const cards = document.querySelectorAll(CARD_SELECTOR);
      for (const card of cards) {
        if (!currentSettings.toolkitEnabled || !currentSettings.toolkitAutoScan) break;
        await handleCard(card);
        await new Promise((r) => setTimeout(r, 1 + Math.random() * 2));
      }
    } finally {
      scanning = false;
    }
  }

  //==================直播间右侧与顶部信息==================
  function unescapeJsonStr(s) {
    if (s == null || s === '') return s;
    try {
      return JSON.parse(`"${s}"`);
    } catch (_e) {
      return String(s)
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\\//g, '/')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
    }
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getLivePageInfo(roomId) {
    const scripts = Array.from(document.querySelectorAll('script'));
    const rid = String(roomId || '').match(/\d+/)?.[0];
    if (rid) {
      const roomPattern = new RegExp(`"room_id"\\s*:\\s*"?${rid}"?(?:\\D|$)`);
      scripts.sort(
        (a, b) => Number(roomPattern.test(b.textContent || '')) - Number(roomPattern.test(a.textContent || ''))
      );
    }
    let area;
    let pArea;
    let title;
    let guard;
    let enter;
    for (const s of scripts) {
      const t = s.textContent || '';
      area ??= t.match(/"area_name"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1];
      pArea ??= t.match(/"parent_area_name"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1];
      title ??= t.match(/"title"\s*:\s*"((?:\\.|[^"\\])*)"/)?.[1];
      guard ??= t.match(/"guard_info"[\s\S]*?"count"\s*:\s*(\d+)/)?.[1];
      enter ??= t.match(/"watched_show"\s*:\s*\{[^}]*?"num"\s*:\s*(\d+)/)?.[1];
    }
    if (area && pArea && title) {
      return {
        area: unescapeJsonStr(area),
        pArea: unescapeJsonStr(pArea),
        title: unescapeJsonStr(title),
        guard,
        enter
      };
    }
    return null;
  }

  const inflightRoomInfo = new Map();
  function normalizeRoomInitData(data) {
    const uid = data?.data?.uid ?? data?.uid;
    return String(uid || '').match(/\d+/)?.[0] || null;
  }

  function normalizeRoomInfoData(data) {
    const uid = data?.data?.room_info?.uid ?? data?.room_info?.uid;
    return String(uid || '').match(/\d+/)?.[0] || null;
  }

  function fetchAnchorUid(roomId) {
    if (!roomId) return Promise.resolve(null);
    if (inflightRoomInfo.has(roomId)) return inflightRoomInfo.get(roomId);
    const p = (async () => {
      try {
        const official = await fetchJsonWithTimeout(
          `${API.roomInit}?id=${encodeURIComponent(roomId)}`,
          { method: 'GET', credentials: 'omit' },
          4000
        );
        const uid = normalizeRoomInitData(official);
        if (uid) return uid;
      } catch (_e) {}
      try {
        const fallback = await bgFetch({
          url: `${API.roomInfo}/${encodeURIComponent(roomId)}`,
          method: 'GET',
          responseType: 'json',
          timeoutMs: 5000
        });
        return normalizeRoomInfoData(fallback);
      } catch (_e) {
        return null;
      }
    })().finally(() => inflightRoomInfo.delete(roomId));
    inflightRoomInfo.set(roomId, p);
    return p;
  }

  const inflightGuilds = new Map();
  function normalizeGuildData(html) {
    const text = String(html || '');
    let name = null;
    for (const match of text.matchAll(/所属公会\s+([^"\\<\r\n]+)/g)) {
      const value = match[1].trim();
      if (value && !value.includes('{') && !value.includes('}')) {
        name = value;
        break;
      }
    }
    return { ok: true, name, updatedAt: null };
  }

  function fetchGuild(uid) {
    if (!uid) return Promise.resolve({ ok: false, name: null, updatedAt: null });
    if (inflightGuilds.has(uid)) return inflightGuilds.get(uid);
    const p = bgFetch({
      url: `${API.guildPage}/${encodeURIComponent(uid)}`,
      method: 'GET',
      responseType: 'text',
      timeoutMs: 5000
    })
      .then(normalizeGuildData)
      .catch(() => ({ ok: false, name: null, updatedAt: null }))
      .finally(() => inflightGuilds.delete(uid));
    inflightGuilds.set(uid, p);
    return p;
  }

  function getRightInsertBefore(box) {
    const chat = box.querySelector?.('.chat-history-panel');
    if (chat && chat.parentElement === box) return chat;
    return box.firstElementChild || null;
  }

  function getHeaderModule() {
    return document.querySelector('#head-info-vm .header-center');
  }

  function waitForModule(getter, timeout = 8000) {
    return new Promise((res, rej) => {
      const started = Date.now();
      const check = () => {
        const box = getter();
        if (box) {
          res(box);
          return true;
        }
        if (Date.now() - started >= timeout) {
          rej();
          return true;
        }
        return false;
      };
      if (check()) return;
      const t = setInterval(() => {
        if (check()) clearInterval(t);
      }, 400);
    });
  }

  function waitHeaderModule() {
    return waitForModule(getHeaderModule);
  }

  function waitRightModule() {
    return waitForModule(() => document.querySelector(RIGHT_BOX_SELECTOR));
  }

  function renderHeaderInfo(headerBox, rid, anchor, pageInfo, set, guild) {
    const existing = headerBox.querySelector('.header-room-info');
    if (existing) {
      if (existing.dataset.roomId === rid) return true;
      existing.remove();
    }

    const div = document.createElement('div');
    div.className = 'header-room-info';
    div.dataset.roomId = rid;

    const line1 = document.createElement('div');
    line1.className = 'header-room-info__line';
    const line2 = document.createElement('div');
    line2.className = 'header-room-info__line';

    const addItem = (line, label, value, className = '', parent = line) => {
      const item = document.createElement('span');
      item.className = `header-room-info__item header-room-info__stat ${className}`.trim();
      const labelEl = document.createElement('span');
      labelEl.className = 'header-room-info__label';
      labelEl.textContent = label;
      const valueEl = document.createElement('span');
      valueEl.className = className.includes('item-title')
        ? 'header-room-info__title-text'
        : 'header-room-info__value';
      valueEl.textContent = value;
      item.append(labelEl, valueEl);
      parent.appendChild(item);
      return item;
    };

    if (set.toolkitTitle && pageInfo.title) {
      const titleItem = addItem(line1, '标题', pageInfo.title, 'header-room-info__item-title');
      titleItem.title = pageInfo.title;
    }
    if (set.toolkitGuard) addItem(line1, '舰长数', pageInfo.guard || 0);
    if (set.toolkitEnter) addItem(line1, '进房量', pageInfo.enter || 0);
    if (set.toolkitArea) addItem(line2, '分区', `${pageInfo.pArea}-${pageInfo.area}`, 'header-room-info__item-area');

    const line2Meta = document.createElement('span');
    line2Meta.className = 'header-room-info__meta';
    if (set.toolkitGuildInfo) {
      addItem(
        line2,
        '公会',
        guild?.ok ? guild.name || '无记录' : '--',
        'header-room-info__item-guild',
        line2Meta
      );
    }

    if (set.toolkitSignStatus && (anchor.signed !== null || anchor.star !== null)) {
      const badges = document.createElement('span');
      badges.className = 'header-room-info__item header-room-info__badges';
      if (anchor.signed !== null) {
        const badge = document.createElement('span');
        badge.className = `header-room-info__badge ${anchor.signed ? 'is-signed' : 'is-unsigned'}`;
        badge.textContent = anchor.signed ? '已签约' : '未签约';
        badges.appendChild(badge);
      }
      if (anchor.star !== null) {
        const badge = document.createElement('span');
        badge.className = `header-room-info__badge ${anchor.star ? 'is-star' : 'is-normal'}`;
        badge.textContent = anchor.star ? '繁星' : '普通';
        badges.appendChild(badge);
      }
      if (anchor.cachedDays !== undefined) {
        const cache = document.createElement('span');
        cache.className = 'header-room-info__cache';
        cache.textContent = `缓存${anchor.cachedDays}`;
        badges.appendChild(cache);
      }
      line2Meta.appendChild(badges);
    }

    if (line1.children.length) div.appendChild(line1);
    if (line2Meta.children.length) line2.appendChild(line2Meta);
    if (line2.children.length) div.appendChild(line2);
    if (!div.children.length) return true;
    headerBox.insertBefore(div, headerBox.firstChild);
    return true;
  }

  function renderRightInfo(rightBox, rid, anchor, pageInfo, set) {
    const existing = rightBox.querySelector('.right-info-row');
    if (existing) {
      if (existing.dataset.roomId === rid) return true;
      existing.remove();
    }

    const div = document.createElement('div');
    div.className = 'right-info-row';
    div.dataset.roomId = rid;
    div.style.cssText =
      'display:flex;flex-direction:column;gap:4px;padding:6px 12px;font-size:12px;color:#808080;overflow:hidden;';

    let sTxt = '';
    let stTxt = '';
    if (anchor.signed !== null && set.toolkitSignStatus) {
      sTxt = `<span style="color:#808080;font-weight:bold">${anchor.signed ? '已签约' : '未签约'}</span>`;
    }
    if (anchor.star !== null && set.toolkitSignStatus) {
      stTxt = `<span style="color:#808080;font-weight:bold">${anchor.star ? '繁星' : '普通'}</span>`;
    }

    const line1 = [];
    const line2 = [];
    if (set.toolkitTitle && pageInfo.title) {
      line1.push(`<span style="color:#808080;font-weight:bold">标题</span>${escapeHtml(pageInfo.title)}`);
    }
    if (set.toolkitGuard) {
      line1.push(`<span style="color:#808080;font-weight:bold">舰长</span>${pageInfo.guard || 0}`);
    }
    if (set.toolkitEnter) {
      line1.push(`<span style="color:#808080;font-weight:bold">进房量</span>${pageInfo.enter || 0}`);
    }
    if (set.toolkitArea) {
      line2.push(
        `<span style="color:#808080;font-weight:bold">分区</span>${escapeHtml(pageInfo.pArea)}-${escapeHtml(
          pageInfo.area
        )}`
      );
    }
    if (sTxt) line2.push(sTxt);
    if (stTxt) line2.push(stTxt);
    if (set.toolkitSignStatus && anchor.cachedDays !== undefined) {
      line2.push(`<span style="color:#999;font-weight:normal">缓存${escapeHtml(anchor.cachedDays)}</span>`);
    }

    div.innerHTML = `
      ${
        line1.length
          ? `<div style="display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;">${line1.join(
              "<span style='color:#808080'>|</span>"
            )}</div>`
          : ''
      }
      ${
        line2.length
          ? `<div style="display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;">${line2.join(
              "<span style='color:#808080'>|</span>"
            )}</div>`
          : ''
      }
    `;
    if (!div.innerHTML.trim()) return true;
    rightBox.insertBefore(div, getRightInsertBefore(rightBox));
    return true;
  }

  let roomInitInFlight = false;
  let roomInfoRoom = null;
  let roomInitRetryAt = 0;

  async function initRoomInfo() {
    if (!currentSettings.toolkitEnabled) return;
    const rid = getPageRoomId();
    if (!rid || roomInitInFlight || roomInfoRoom === rid || Date.now() < roomInitRetryAt) return;
    const pageInfo = getLivePageInfo(rid);
    if (!pageInfo) {
      roomInitRetryAt = Date.now() + 3000;
      return;
    }
    roomInitInFlight = true;
    const attemptRoom = rid;
    try {
      ensureStyle();
      const set = currentSettings;
      const anchorPromise = set.toolkitSignStatus
        ? fetchAnchor(rid).catch(() => ({ signed: null, star: null }))
        : Promise.resolve({ signed: null, star: null });
      const guildPromise = set.toolkitGuildInfo
        ? fetchAnchorUid(rid).then(fetchGuild)
        : Promise.resolve({ ok: false, name: null, updatedAt: null });

      const renderWithAnchor = async (waitModule, render) => {
        const box = await waitModule().catch(() => null);
        if (!box) return false;
        const [anchor, guild] = await Promise.all([anchorPromise, guildPromise]);
        if (!currentSettings.toolkitEnabled || getPageRoomId() !== attemptRoom) return false;
        return render(box, rid, anchor, pageInfo, currentSettings, guild);
      };
      const results = await Promise.all([
        renderWithAnchor(waitHeaderModule, renderHeaderInfo).catch(() => false),
        renderWithAnchor(waitRightModule, renderRightInfo).catch(() => false)
      ]);
      if (results.some(Boolean)) roomInfoRoom = rid;
      else roomInitRetryAt = Date.now() + 3000;
    } finally {
      roomInitInFlight = false;
    }
  }

  //=====================【星光下单】=====================
  function getCsrf() {
    return document.cookie.match(/bili_jct=([^;]+)/)?.[1] || '';
  }

  function formatDate(date, sep) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
      date.getHours()
    )}:${pad(date.getMinutes())}`.replace('T', sep);
  }

  function formatBiliTime(date) {
    return formatDate(date, ' ').replace(/-/g, '/');
  }

  function formatLocalTime(date) {
    return formatDate(date, 'T');
  }

  function getDefaultTime() {
    const d = new Date();
    d.setMinutes(d.getMinutes() + 5);
    return formatLocalTime(d);
  }

  function createPanel() {
    if (document.getElementById('starToolWrap')) return;
    const wrap = document.createElement('div');
    wrap.id = 'starToolWrap';
    wrap.style.cssText =
      'position:fixed;bottom:20px;right:20px;width:160px;background:#fff;border-radius:12px;z-index:999999;font-size:12px;box-shadow:0 1px 3px rgba(0,0,0,0.08),0 6px 16px rgba(0,0,0,0.12);';
    wrap.innerHTML = `
      <div id="toolHeader" style="padding:6px 8px;cursor:move;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #E6E0E2;color:#1A1C1E;">
        <span style="font-weight:600;font-size:12px;">✨ 下单</span>
        <span id="foldText" style="cursor:pointer;font-size:11px;color:#44474E;">收起</span>
      </div>
      <div id="toolContent" style="padding:6px;">
        <div style="margin-bottom:6px;font-size:11px;color:#44474E;">房间ID <span style="color:#00668B;font-weight:600;">${
          getPageRoomId() || '获取失败'
        }</span></div>
        <div style="margin-bottom:6px;">
          <label style="display:block;font-size:10px;color:#44474E;margin-bottom:2px;">星光数量</label>
          <input type="number" id="star-coin" placeholder="20" value="20" min="10" style="width:100%;padding:4px 6px;border:1px solid #C6C7C7;border-radius:4px;font-size:11px;box-sizing:border-box;outline:none;">
        </div>
        <div style="margin-bottom:8px;">
          <label style="display:block;font-size:10px;color:#44474E;margin-bottom:2px;">开始时间</label>
          <input type="datetime-local" id="star-time" style="width:100%;padding:4px 6px;border:1px solid #C6C7C7;border-radius:4px;font-size:11px;box-sizing:border-box;outline:none;">
        </div>
        <button id="create-order" style="width:100%;height:28px;background:#00668B;color:#fff;border:none;border-radius:10px;cursor:pointer;font-size:12px;font-weight:500;">下单</button>
        <div id="result" style="margin-top:6px;max-height:80px;overflow-y:auto;white-space:pre-wrap;font-size:10px;background:#C6E7FF;border-radius:8px;padding:4px 6px;color:#001E31;line-height:1.4;"></div>
      </div>
    `;
    document.body.appendChild(wrap);
    document.getElementById('star-time').value = getDefaultTime();

    const sc = document.getElementById('star-coin');
    const st = document.getElementById('star-time');
    const focusIn = () => {
      sc.style.border = '2px solid #00668B';
      sc.style.padding = '3px 5px';
    };
    const focusOut = () => {
      sc.style.border = '1px solid #C6C7C7';
      sc.style.padding = '4px 6px';
    };
    sc.addEventListener('focus', focusIn);
    sc.addEventListener('blur', focusOut);
    const tFocusIn = () => {
      st.style.border = '2px solid #00668B';
      st.style.padding = '3px 5px';
    };
    const tFocusOut = () => {
      st.style.border = '1px solid #C6C7C7';
      st.style.padding = '4px 6px';
    };
    st.addEventListener('focus', tFocusIn);
    st.addEventListener('blur', tFocusOut);

    const orderBtn = document.getElementById('create-order');
    orderBtn.addEventListener('mouseover', () => {
      orderBtn.style.opacity = '0.85';
    });
    orderBtn.addEventListener('mouseout', () => {
      orderBtn.style.opacity = '1';
    });

    const header = document.getElementById('toolHeader');
    let dragStartX;
    let dragStartY;
    let startLeft;
    let startTop;
    let isDrag = false;
    let hasMove = false;
    header.onmousedown = (e) => {
      e.preventDefault();
      isDrag = true;
      hasMove = false;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      const rect = wrap.getBoundingClientRect();
      wrap.style.right = 'auto';
      wrap.style.bottom = 'auto';
      startLeft = rect.left;
      startTop = rect.top;
      wrap.style.left = startLeft + 'px';
      wrap.style.top = startTop + 'px';
      const onMove = (ev) => {
        if (!isDrag) return;
        hasMove = true;
        wrap.style.left = startLeft + ev.clientX - dragStartX + 'px';
        wrap.style.top = startTop + ev.clientY - dragStartY + 'px';
      };
      const onUp = () => {
        isDrag = false;
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    };

    const content = document.getElementById('toolContent');
    const foldTxt = document.getElementById('foldText');
    let fold = false;
    header.onclick = () => {
      if (hasMove) return;
      fold = !fold;
      content.style.display = fold ? 'none' : 'block';
      foldTxt.textContent = fold ? '展开' : '收起';
      wrap.style.width = fold ? '60px' : '160px';
    };

    orderBtn.onclick = createOrder;
  }

  function log(text) {
    const el = document.getElementById('result');
    if (el) el.textContent = text + '\n' + el.textContent;
  }

  async function createOrder() {
    const btn = document.getElementById('create-order');
    if (!btn || btn.dataset.processing) return;
    const rid = getPageRoomId();
    const coin = document.getElementById('star-coin').value.trim();
    const timeVal = document.getElementById('star-time').value;
    if (!rid) return log('❌ 获取房间号失败');
    if (!coin || isNaN(coin) || Number(coin) < 10) return log('❌ 星光数量无效，最少10');
    if (!timeVal) return log('❌ 请选择开始时间');
    const csrf = getCsrf();
    if (!csrf) return log('❌ 未登录，请先登录B站');

    const startTime = formatBiliTime(new Date(timeVal));
    btn.dataset.processing = '1';
    btn.textContent = '下单中...';
    btn.disabled = true;
    btn.style.opacity = '0.6';

    try {
      const body = new URLSearchParams({
        room_id: String(rid),
        coin: String(coin),
        start_time: startTime,
        csrf_token: csrf,
        csrf
      });
      const resp = await fetch(API.createOrder, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });
      const text = await resp.text();
      let json = null;
      try {
        json = JSON.parse(text.trim());
      } catch (_e) {
        log('❌ 服务器返回异常');
        return;
      }
      if (json.code === 0) {
        log('✅ 下单成功');
      } else if (
        String(json.message).includes('已有订单') ||
        String(json.message).includes('重复') ||
        String(json.message).includes('无法下单')
      ) {
        log('⚠️ 该房间已有进行中的订单');
      } else {
        log(`❌ ${json.message || '下单失败'}`);
      }
    } catch (_e) {
      log('❌ 网络异常，请重试');
    } finally {
      btn.dataset.processing = '';
      btn.textContent = '下单';
      btn.disabled = false;
      btn.style.opacity = '1';
    }
  }

  //=====================实时清理与配置变更响应=====================
  function removeOrderPanel() {
    const old = document.getElementById('starToolWrap');
    if (old) old.remove();
  }

  function removeRoomInfoEls() {
    document.querySelectorAll('.header-room-info, .right-info-row').forEach((el) => el.remove());
    roomInfoRoom = null;
    roomInitRetryAt = 0;
  }

  function removeCardBadges() {
    document.querySelectorAll('.anchor-status-container').forEach((el) => el.remove());
    processed.clear();
    retryMap.clear();
    domPending.clear();
  }

  function syncOrderPanel() {
    if (currentSettings.toolkitEnabled && currentSettings.toolkitOrderPanel && isMainLivePage()) {
      ensureStyle();
      createPanel();
    } else {
      removeOrderPanel();
    }
  }

  function initPage() {
    if (!currentSettings.toolkitEnabled) return;
    scanAllCard();
    syncOrderPanel();
    if (getPageRoomId()) initRoomInfo();
  }

  function applySettingsChange(prev, next) {
    currentSettings = next;
    if (!next.toolkitEnabled) {
      removeOrderPanel();
      removeRoomInfoEls();
      removeCardBadges();
      return;
    }

    ensureStyle();
    if (!prev.toolkitEnabled || prev.toolkitOrderPanel !== next.toolkitOrderPanel) {
      syncOrderPanel();
    }

    if (!prev.toolkitEnabled || prev.toolkitAutoScan !== next.toolkitAutoScan) {
      if (next.toolkitAutoScan) scanAllCard();
      else removeCardBadges();
    }

    const roomKeys = [
      'toolkitEnabled',
      'toolkitTitle',
      'toolkitArea',
      'toolkitGuard',
      'toolkitEnter',
      'toolkitSignStatus',
      'toolkitGuildInfo',
      'cacheServer',
      'cacheToken'
    ];
    if (roomKeys.some((k) => prev[k] !== next[k])) {
      removeRoomInfoEls();
      if (getPageRoomId()) initRoomInfo();
    }
  }

  let scanTimer;
  const obs = new MutationObserver(() => {
    if (!currentSettings.toolkitEnabled || !currentSettings.toolkitAutoScan) return;
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanAllCard, 500);
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[Settings.STORAGE_KEY]) return;
      const next = Settings.normalizeSettings(changes[Settings.STORAGE_KEY].newValue);
      applySettingsChange(currentSettings, next);
    });
  }

  let lastPath = location.pathname;
  Settings.loadSettings().then((s) => {
    currentSettings = s;
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
    setTimeout(initPage, 500);
    setInterval(() => {
      if (!currentSettings.toolkitEnabled) return;
      if (currentSettings.toolkitAutoScan) scanAllCard();
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        roomInfoRoom = null;
        roomInitRetryAt = 0;
        removeOrderPanel();
        initPage();
      } else {
        if (getPageRoomId()) initRoomInfo();
      }
    }, 3000);
  });
})();
