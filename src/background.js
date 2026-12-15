importScripts('settings.js');

(() => {
  'use strict';

  const STEALTH_SCRIPT_ID = 'gah-stealth-main';
  const UPDATE_ALARM_NAME = 'gah-update-check';
  const UPDATE_ALARM_PERIOD_MIN = 360;
  const STARTUP_CHECK_DEBOUNCE_MS = 60 * 60 * 1000;

  const {
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    normalizeSettings,
    loadSettings,
    loadUpdateState,
    saveUpdateState
  } = globalThis.GAHSettings;

  let syncChain = Promise.resolve();
  let updateCheckInFlight = null;

  async function refreshActionBadge(overrideStealth, overrideHasUpdate) {
    if (!chrome.action) return;
    let stealthOn = overrideStealth;
    let hasUpdate = overrideHasUpdate;
    if (stealthOn === undefined) {
      const s = await loadSettings().catch(() => DEFAULT_SETTINGS);
      stealthOn = Boolean(s?.stealthEnabled);
    }
    if (hasUpdate === undefined) {
      const u = await loadUpdateState().catch(() => null);
      hasUpdate = Boolean(u?.hasUpdate);
    }

    if (stealthOn) {
      await chrome.action.setBadgeText({ text: '隐' }).catch(() => {});
      await chrome.action.setBadgeBackgroundColor({ color: '#7C3AED' }).catch(() => {});
    } else if (hasUpdate) {
      await chrome.action.setBadgeText({ text: '新' }).catch(() => {});
      await chrome.action.setBadgeBackgroundColor({ color: '#FF5722' }).catch(() => {});
    } else {
      await chrome.action.setBadgeText({ text: '' }).catch(() => {});
    }
  }

  function syncStealthScript(enabled) {
    const targetEnabled = Boolean(enabled);
    syncChain = syncChain
      .catch(() => {})
      .then(async () => {
        if (chrome.scripting && chrome.scripting.getRegisteredContentScripts) {
          const existing = await chrome.scripting
            .getRegisteredContentScripts({ ids: [STEALTH_SCRIPT_ID] })
            .catch(() => []);
          const isRegistered = Array.isArray(existing) && existing.length > 0;

          if (targetEnabled && !isRegistered) {
            await chrome.scripting.registerContentScripts([
              {
                id: STEALTH_SCRIPT_ID,
                matches: ['https://live.bilibili.com/*', 'http://live.bilibili.com/*'],
                excludeMatches: ['https://live.bilibili.com/galaxy/*', 'http://live.bilibili.com/galaxy/*'],
                js: ['src/stealth-main.js'],
                runAt: 'document_start',
                world: 'MAIN',
                persistAcrossSessions: true
              }
            ]);
          } else if (!targetEnabled && isRegistered) {
            await chrome.scripting.unregisterContentScripts({ ids: [STEALTH_SCRIPT_ID] });
          }
        }
        await refreshActionBadge(targetEnabled, undefined);
        return targetEnabled;
      });
    return syncChain;
  }

  function compareVersions(a, b) {
    const clean = (v) =>
      String(v || '')
        .trim()
        .replace(/^[vV]/, '')
        .split('-')[0]
        .split('.')
        .map((n) => {
          const parsed = parseInt(n, 10);
          return Number.isFinite(parsed) ? parsed : 0;
        });
    const pa = clean(a);
    const pb = clean(b);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const va = pa[i] || 0;
      const vb = pb[i] || 0;
      if (va > vb) return 1;
      if (va < vb) return -1;
    }
    return 0;
  }

  function parseUpdateManifest(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('更新清单格式无效');
    }

    // 兼容 GitHub Releases API (/repos/<owner>/<repo>/releases/latest)
    if (typeof data.tag_name === 'string' && !data.version) {
      const assets = Array.isArray(data.assets) ? data.assets : [];
      const zipAsset =
        assets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.zip')) || assets[0];
      return {
        version: data.tag_name.replace(/^[vV]/, '').trim(),
        changelog: String(data.body || '').trim(),
        downloadUrl: String(zipAsset?.browser_download_url || data.html_url || '').trim(),
        pageUrl: String(data.html_url || '').trim(),
        publishedAt: String(data.published_at || '').trim()
      };
    }

    const version = String(data.version || '')
      .replace(/^[vV]/, '')
      .trim();
    if (!version) {
      throw new Error('更新清单缺少 version 字段');
    }
    const downloadUrl = String(data.downloadUrl || data.zipUrl || data.url || '').trim();
    const pageUrl = String(data.pageUrl || '').trim();
    return {
      version,
      changelog: String(data.changelog || '').trim(),
      downloadUrl,
      pageUrl,
      publishedAt: String(data.publishedAt || '').trim()
    };
  }

  async function syncUpdateAlarm(autoCheck) {
    if (!chrome.alarms) return;
    if (autoCheck) {
      const existing = await chrome.alarms.get(UPDATE_ALARM_NAME).catch(() => null);
      if (!existing) {
        chrome.alarms.create(UPDATE_ALARM_NAME, { periodInMinutes: UPDATE_ALARM_PERIOD_MIN });
      }
    } else {
      await chrome.alarms.clear(UPDATE_ALARM_NAME).catch(() => {});
    }
  }

  async function doCheckForUpdates(options = {}) {
    const settings = await loadSettings();
    const currentVersion = chrome.runtime.getManifest?.()?.version || '0.0.0';
    const manifestUrl = String(settings.updateManifestUrl || '').trim();

    if (!manifestUrl) {
      const state = {
        status: 'unconfigured',
        currentVersion,
        latestVersion: '',
        hasUpdate: false,
        changelog: '',
        downloadUrl: '',
        pageUrl: '',
        publishedAt: '',
        checkedAt: Date.now(),
        error: ''
      };
      await saveUpdateState(state);
      await refreshActionBadge(settings.stealthEnabled, false);
      return state;
    }

    if (!/^https?:\/\//i.test(manifestUrl)) {
      const state = {
        status: 'error',
        currentVersion,
        latestVersion: '',
        hasUpdate: false,
        changelog: '',
        downloadUrl: '',
        pageUrl: '',
        publishedAt: '',
        checkedAt: Date.now(),
        error: '更新清单地址必须以 http:// 或 https:// 开头'
      };
      await saveUpdateState(state);
      await refreshActionBadge(settings.stealthEnabled, false);
      return state;
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;

    try {
      const resp = await fetch(manifestUrl, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        signal: controller ? controller.signal : undefined
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const text = await resp.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch (_err) {
        throw new Error('更新清单不是有效 JSON');
      }
      const parsed = parseUpdateManifest(json);
      const hasUpdate = compareVersions(parsed.version, currentVersion) > 0;
      const state = {
        status: hasUpdate ? 'available' : 'latest',
        currentVersion,
        latestVersion: parsed.version,
        hasUpdate,
        changelog: parsed.changelog,
        downloadUrl: parsed.downloadUrl,
        pageUrl: parsed.pageUrl,
        publishedAt: parsed.publishedAt,
        checkedAt: Date.now(),
        error: ''
      };
      await saveUpdateState(state);
      await refreshActionBadge(settings.stealthEnabled, hasUpdate);
      return state;
    } catch (err) {
      const prev = options.manual ? null : await loadUpdateState().catch(() => null);
      const state = {
        status: 'error',
        currentVersion,
        latestVersion: prev?.latestVersion || '',
        hasUpdate: false,
        changelog: prev?.changelog || '',
        downloadUrl: prev?.downloadUrl || '',
        pageUrl: prev?.pageUrl || '',
        publishedAt: prev?.publishedAt || '',
        checkedAt: Date.now(),
        error: err?.name === 'AbortError' ? '检查更新超时' : err?.message || '检查更新失败'
      };
      await saveUpdateState(state);
      await refreshActionBadge(settings.stealthEnabled, false);
      return state;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function checkForUpdates(options = {}) {
    if (updateCheckInFlight) return updateCheckInFlight;
    updateCheckInFlight = doCheckForUpdates(options).finally(() => {
      updateCheckInFlight = null;
    });
    return updateCheckInFlight;
  }

  async function initBackgroundState() {
    try {
      const raw = await new Promise((resolve) => {
        chrome.storage.local.get(STORAGE_KEY, (res) => resolve(res && res[STORAGE_KEY]));
      });
      if (!raw || typeof raw !== 'object') {
        await new Promise((resolve) => {
          chrome.storage.local.set({ [STORAGE_KEY]: { ...DEFAULT_SETTINGS } }, () => resolve());
        });
      } else {
        const normalized = normalizeSettings(raw);
        if (
          typeof raw.updateManifestUrl === 'string' &&
          normalized.updateManifestUrl !== raw.updateManifestUrl.trim()
        ) {
          await new Promise((resolve) => {
            chrome.storage.local.set({ [STORAGE_KEY]: normalized }, () => resolve());
          });
        }
      }
      const settings = await loadSettings();
      await syncStealthScript(settings.stealthEnabled);
      await syncUpdateAlarm(settings.updateAutoCheck);
      if (settings.updateAutoCheck && settings.updateManifestUrl) {
        const lastState = await loadUpdateState().catch(() => null);
        if (!lastState || Date.now() - Number(lastState.checkedAt || 0) > STARTUP_CHECK_DEBOUNCE_MS) {
          checkForUpdates().catch(() => {});
        }
      }
    } catch (_err) {
      await syncStealthScript(false).catch(() => {});
    }
  }

  async function handleBgFetch(msg) {
    const url = String(msg?.url || '').trim();
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, status: 0, error: '无效请求地址' };
    }
    const timeoutMs = Number(msg?.timeoutMs) > 0 ? Number(msg.timeoutMs) : 5000;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const fetchOpts = {
        method: msg?.method || 'GET',
        headers: msg?.headers && typeof msg.headers === 'object' ? msg.headers : {},
        credentials: msg?.credentials || 'omit'
      };
      if (msg?.body !== undefined && msg?.body !== null) {
        fetchOpts.body = msg.body;
      }
      if (controller) {
        fetchOpts.signal = controller.signal;
      }

      const resp = await fetch(url, fetchOpts);
      if (!resp.ok) {
        return { ok: false, status: resp.status, error: `HTTP ${resp.status}` };
      }

      if (msg?.responseType === 'json') {
        const text = await resp.text();
        try {
          return { ok: true, status: resp.status, data: text ? JSON.parse(text) : null };
        } catch (_err) {
          return { ok: false, status: resp.status, error: 'JSON解析失败' };
        }
      }

      const data = await resp.text();
      return { ok: true, status: resp.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: err?.message || '请求失败' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime) {
    chrome.runtime.onInstalled?.addListener(() => {
      initBackgroundState();
    });
    chrome.runtime.onStartup?.addListener(() => {
      initBackgroundState();
    });
    chrome.alarms?.onAlarm?.addListener((alarm) => {
      if (alarm && alarm.name === UPDATE_ALARM_NAME) {
        loadSettings()
          .then((s) => {
            if (s.updateAutoCheck && s.updateManifestUrl) {
              return checkForUpdates();
            }
            return null;
          })
          .catch(() => {});
      }
    });
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORAGE_KEY]) return;
      const next = normalizeSettings(changes[STORAGE_KEY].newValue);
      syncStealthScript(next.stealthEnabled).catch(() => {});
      syncUpdateAlarm(next.updateAutoCheck).catch(() => {});
    });
    chrome.runtime.onMessage?.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== 'object') return false;
      if (msg.type === 'GAH_SYNC_STEALTH') {
        syncStealthScript(Boolean(msg.enabled))
          .then((active) => sendResponse({ ok: true, enabled: active }))
          .catch((err) => sendResponse({ ok: false, error: err?.message || '同步失败' }));
        return true;
      }
      if (msg.type === 'GAH_CHECK_UPDATE') {
        checkForUpdates({ manual: true })
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) => sendResponse({ ok: false, error: err?.message || '检查更新失败' }));
        return true;
      }
      if (msg.type === 'GAH_GET_UPDATE_STATE') {
        loadUpdateState()
          .then((state) => sendResponse({ ok: true, state }))
          .catch((err) => sendResponse({ ok: false, error: err?.message || '读取状态失败' }));
        return true;
      }
      if (msg.type === 'GAH_BG_FETCH') {
        handleBgFetch(msg)
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, status: 0, error: err?.message || '代理请求失败' }));
        return true;
      }
      return false;
    });
  }
})();
