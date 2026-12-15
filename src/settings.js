(() => {
  'use strict';

  const STORAGE_KEY = 'gah_settings';
  const UPDATE_STATE_KEY = 'gah_update_state';
  const LEGACY_UPDATE_MANIFEST_RE = /^https?:\/\/biliext\.srelm\.cn\/latest\.json\/?(?:\?.*)?$/i;

  const DEFAULT_SETTINGS = Object.freeze({
    watermarkKill: true,
    stealthEnabled: false,
    toolkitEnabled: true,
    toolkitTitle: true,
    toolkitArea: true,
    toolkitGuard: true,
    toolkitEnter: true,
    toolkitSignStatus: true,
    toolkitGuildInfo: true,
    toolkitAutoScan: true,
    toolkitOrderPanel: false,
    cacheServer: 'https://bilimcncache.srelm.cn/',
    cacheToken: '3add93fdec4fbe55d8a5df0b90de8993',
    updateAutoCheck: true,
    updateManifestUrl: 'https://update.srelm.cn/v1/apps/bili-guild-helper/latest.json'
  });

  const BOOLEAN_KEYS = [
    'watermarkKill',
    'stealthEnabled',
    'toolkitEnabled',
    'toolkitTitle',
    'toolkitArea',
    'toolkitGuard',
    'toolkitEnter',
    'toolkitSignStatus',
    'toolkitGuildInfo',
    'toolkitAutoScan',
    'toolkitOrderPanel',
    'updateAutoCheck'
  ];

  function migrateUpdateManifestUrl(url) {
    const trimmed = String(url || '').trim();
    if (LEGACY_UPDATE_MANIFEST_RE.test(trimmed)) {
      return DEFAULT_SETTINGS.updateManifestUrl;
    }
    return trimmed;
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = { ...DEFAULT_SETTINGS };
    for (const key of BOOLEAN_KEYS) {
      if (src[key] !== undefined) {
        out[key] = Boolean(src[key]);
      }
    }
    if (typeof src.cacheServer === 'string') {
      out.cacheServer = src.cacheServer.trim();
    }
    if (typeof src.cacheToken === 'string') {
      out.cacheToken = src.cacheToken.trim();
    }
    if (typeof src.updateManifestUrl === 'string') {
      out.updateManifestUrl = migrateUpdateManifestUrl(src.updateManifestUrl);
    }
    return out;
  }

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage && chrome.storage.local);
  }

  function loadSettings() {
    if (!hasChromeStorage()) {
      return Promise.resolve({ ...DEFAULT_SETTINGS });
    }
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(STORAGE_KEY, (res) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({ ...DEFAULT_SETTINGS });
            return;
          }
          resolve(normalizeSettings(res && res[STORAGE_KEY]));
        });
      } catch (_err) {
        resolve({ ...DEFAULT_SETTINGS });
      }
    });
  }

  async function saveSettings(patch) {
    const current = await loadSettings();
    const next = normalizeSettings({ ...current, ...(patch || {}) });
    if (!hasChromeStorage()) return next;
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.set({ [STORAGE_KEY]: next }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message || '保存设置失败'));
            return;
          }
          resolve(next);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  async function resetSettings() {
    const next = { ...DEFAULT_SETTINGS };
    if (!hasChromeStorage()) return next;
    return new Promise((resolve, reject) => {
      try {
        chrome.storage.local.set({ [STORAGE_KEY]: next }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message || '重置设置失败'));
            return;
          }
          resolve(next);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  function loadUpdateState() {
    if (!hasChromeStorage()) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(UPDATE_STATE_KEY, (res) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          const st = res && res[UPDATE_STATE_KEY];
          resolve(st && typeof st === 'object' ? st : null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  function saveUpdateState(state) {
    const next = state && typeof state === 'object' ? { ...state } : null;
    if (!hasChromeStorage()) return Promise.resolve(next);
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [UPDATE_STATE_KEY]: next }, () => {
          resolve(next);
        });
      } catch (_err) {
        resolve(next);
      }
    });
  }

  globalThis.GAHSettings = {
    STORAGE_KEY,
    UPDATE_STATE_KEY,
    DEFAULT_SETTINGS,
    normalizeSettings,
    loadSettings,
    saveSettings,
    resetSettings,
    loadUpdateState,
    saveUpdateState
  };
})();
