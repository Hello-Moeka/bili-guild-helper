(() => {
  'use strict';

  const Settings = window.GAHSettings;
  if (!Settings) return;

  const CHIP_KEYS = [
    'toolkitTitle',
    'toolkitArea',
    'toolkitGuard',
    'toolkitEnter',
    'toolkitSignStatus',
    'toolkitGuildInfo'
  ];

  const TOGGLE_IDS = {
    watermarkKill: 'toggle-watermarkKill',
    stealthEnabled: 'toggle-stealthEnabled',
    toolkitEnabled: 'toggle-toolkitEnabled',
    toolkitAutoScan: 'toggle-toolkitAutoScan',
    toolkitOrderPanel: 'toggle-toolkitOrderPanel',
    updateAutoCheck: 'toggle-updateAutoCheck'
  };

  let currentSettings = { ...Settings.DEFAULT_SETTINGS };
  let currentUpdateState = null;
  let activeTab = null;
  let initialStealthState = false;

  const els = {
    versionPill: document.getElementById('ext-version-pill'),
    tabBadge: document.getElementById('tab-context-badge'),
    openBtn: document.getElementById('open-btn'),
    updateBanner: document.getElementById('update-banner'),
    updateBannerVer: document.getElementById('update-banner-ver'),
    updateBannerChangelog: document.getElementById('update-banner-changelog'),
    updateDownloadBtn: document.getElementById('update-download-btn'),
    updateOpenExtBtn: document.getElementById('update-open-ext-btn'),
    checkUpdateBtn: document.getElementById('check-update-btn'),
    updateSummary: document.getElementById('update-summary-text'),
    updateDetails: document.getElementById('update-details'),
    updateManifestUrl: document.getElementById('input-updateManifestUrl'),
    saveUpdateUrlBtn: document.getElementById('save-update-url-btn'),
    clearUpdateUrlBtn: document.getElementById('clear-update-url-btn'),
    stealthPill: document.getElementById('stealth-status-pill'),
    reloadBanner: document.getElementById('stealth-reload-banner'),
    reloadTabBtn: document.getElementById('reload-tab-btn'),
    toolkitBody: document.getElementById('toolkit-body'),
    chipsWrap: document.getElementById('toolkit-chips'),
    cacheServer: document.getElementById('input-cacheServer'),
    cacheToken: document.getElementById('input-cacheToken'),
    toggleTokenVis: document.getElementById('toggle-token-vis'),
    saveCacheBtn: document.getElementById('save-cache-btn'),
    resetCacheBtn: document.getElementById('reset-cache-btn'),
    resetAllBtn: document.getElementById('reset-all-btn'),
    status: document.getElementById('popup-status')
  };

  function setStatus(msg, tone = '') {
    if (!els.status) return;
    els.status.textContent = msg;
    els.status.className = 'status-text' + (tone ? ' ' + tone : '');
  }

  function isLiveNonGalaxyUrl(urlStr) {
    if (!urlStr) return false;
    try {
      const u = new URL(urlStr);
      return u.hostname === 'live.bilibili.com' && !/^\/galaxy(\/|$)/.test(u.pathname);
    } catch (_e) {
      return false;
    }
  }

  function renderTabContext() {
    if (!els.tabBadge) return;
    const urlStr = activeTab?.url || '';
    try {
      const u = new URL(urlStr);
      if (u.hostname === 'live.bilibili.com') {
        if (/^\/galaxy(\/|$)/.test(u.pathname)) {
          els.tabBadge.textContent = '当前：公会后台';
          els.tabBadge.className = 'ctx-pill is-galaxy';
          return;
        }
        const m = u.pathname.match(/^\/(\d+)\/?$/);
        els.tabBadge.textContent = m ? `直播间 ${m[1]}` : '当前：B站直播';
        els.tabBadge.className = 'ctx-pill is-live';
        return;
      }
    } catch (_e) {}
    els.tabBadge.textContent = '非B站直播页';
    els.tabBadge.className = 'ctx-pill';
  }

  function renderUI() {
    for (const [key, id] of Object.entries(TOGGLE_IDS)) {
      const input = document.getElementById(id);
      if (input) input.checked = Boolean(currentSettings[key]);
    }

    if (els.stealthPill) {
      const on = Boolean(currentSettings.stealthEnabled);
      els.stealthPill.textContent = on ? '隐身中' : '已关闭';
      els.stealthPill.className = `badge ${on ? 'badge-stealth-on' : 'badge-stealth-off'}`;
    }

    if (els.reloadBanner) {
      const stealthDirty = currentSettings.stealthEnabled !== initialStealthState;
      const isLiveTab = isLiveNonGalaxyUrl(activeTab?.url);
      els.reloadBanner.classList.toggle('hidden', !stealthDirty);
      if (els.reloadTabBtn) {
        els.reloadTabBtn.classList.toggle('hidden', !(stealthDirty && isLiveTab));
      }
    }

    if (els.toolkitBody) {
      const disabled = !currentSettings.toolkitEnabled;
      els.toolkitBody.classList.toggle('is-disabled', disabled);
      els.toolkitBody.querySelectorAll('input, button').forEach((node) => {
        node.disabled = disabled;
      });
    }

    if (els.chipsWrap) {
      for (const key of CHIP_KEYS) {
        const btn = els.chipsWrap.querySelector(`[data-setting-key="${key}"]`);
        if (btn) btn.classList.toggle('active', Boolean(currentSettings[key]));
      }
    }

    if (els.cacheServer) els.cacheServer.value = currentSettings.cacheServer || '';
    if (els.cacheToken) els.cacheToken.value = currentSettings.cacheToken || '';
    if (els.updateManifestUrl) {
      els.updateManifestUrl.value = currentSettings.updateManifestUrl || '';
    }
    renderUpdateUI();
  }

  function getExtVersion() {
    return (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.()?.version) || '2.0.5';
  }

  function formatCheckTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function renderUpdateUI() {
    const curVer = getExtVersion();
    if (els.versionPill) {
      els.versionPill.textContent = `v${curVer}`;
    }

    const st = currentUpdateState;
    const hasUpdate = Boolean(st && st.hasUpdate && st.latestVersion);

    if (els.updateBanner) {
      els.updateBanner.classList.toggle('hidden', !hasUpdate);
      if (hasUpdate && els.updateBannerVer) {
        els.updateBannerVer.textContent = `v${curVer} → v${st.latestVersion}`;
      }
      if (hasUpdate && els.updateBannerChangelog) {
        const logText = String(st.changelog || '').trim();
        els.updateBannerChangelog.textContent = logText;
        els.updateBannerChangelog.classList.toggle('hidden', !logText);
      }
      if (hasUpdate && els.updateDownloadBtn) {
        const target = st.pageUrl || st.downloadUrl;
        els.updateDownloadBtn.disabled = !target;
        els.updateDownloadBtn.textContent = target
          ? st.pageUrl
            ? '前往下载新版'
            : '下载新版 ZIP'
          : '暂无下载链接';
      }
    }

    if (els.updateSummary) {
      let msg = `当前 v${curVer}`;
      let cls = 'update-summary';
      const hasUrl = Boolean(String(currentSettings.updateManifestUrl || '').trim());
      if (!hasUrl) {
        msg += ' · 未配置更新源（可展开下方填入 latest.json）';
      } else if (hasUpdate) {
        cls += ' has-update';
        msg += ` · 发现新版 v${st.latestVersion}（${formatCheckTime(st.checkedAt)}）`;
      } else if (st && st.status === 'latest') {
        msg += ` · 已是最新版本（${formatCheckTime(st.checkedAt)}检查）`;
      } else if (st && st.status === 'error') {
        cls += ' is-err';
        msg += ` · 检查失败：${st.error || '未知错误'}`;
      } else {
        msg += ' · 已配置更新源，点击右侧检查更新';
      }
      els.updateSummary.className = cls;
      els.updateSummary.textContent = msg;
    }
  }

  async function triggerUpdateCheck() {
    if (!String(currentSettings.updateManifestUrl || '').trim()) {
      if (els.updateDetails) els.updateDetails.open = true;
      setStatus('请先配置更新清单地址（latest.json）', 'err');
      return;
    }
    if (els.checkUpdateBtn) {
      els.checkUpdateBtn.disabled = true;
      els.checkUpdateBtn.textContent = '检查中...';
    }
    try {
      const resp = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'GAH_CHECK_UPDATE' }, (r) => resolve(r));
      });
      if (resp && resp.ok && resp.state) {
        currentUpdateState = resp.state;
        renderUpdateUI();
        if (resp.state.hasUpdate) {
          setStatus(`发现新版本 v${resp.state.latestVersion}`, 'ok');
        } else if (resp.state.status === 'error') {
          setStatus(`检查失败：${resp.state.error || '网络异常'}`, 'err');
        } else {
          setStatus('当前已是最新版本', 'ok');
        }
      } else {
        setStatus(resp?.error || '检查更新失败', 'err');
      }
    } catch (err) {
      setStatus(err?.message || '检查更新失败', 'err');
    } finally {
      if (els.checkUpdateBtn) {
        els.checkUpdateBtn.disabled = false;
        els.checkUpdateBtn.textContent = '检查更新';
      }
    }
  }

  async function applyPatch(patch, label = '已保存设置') {
    try {
      currentSettings = await Settings.saveSettings(patch);
      if ('stealthEnabled' in patch && chrome?.runtime?.sendMessage) {
        await new Promise((resolve) => {
          chrome.runtime.sendMessage(
            { type: 'GAH_SYNC_STEALTH', enabled: currentSettings.stealthEnabled },
            () => resolve()
          );
        });
      }
      renderUI();
      setStatus(label, 'ok');
    } catch (err) {
      setStatus(err?.message || '保存失败', 'err');
    }
  }

  async function ensureCustomOriginPermission(urlStr) {
    const trimmed = String(urlStr || '').trim();
    if (!trimmed) return true;
    let originPattern = '';
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        throw new Error('地址必须以 http:// 或 https:// 开头');
      }
      originPattern = `${u.origin}/*`;
    } catch (err) {
      throw new Error(err?.message === '地址必须以 http:// 或 https:// 开头' ? err.message : '缓存服务器 URL 格式无效');
    }

    if (!chrome?.permissions?.contains) return true;
    const has = await chrome.permissions.contains({ origins: [originPattern] }).catch(() => false);
    if (has) return true;
    return chrome.permissions.request({ origins: [originPattern] }).catch(() => false);
  }

  function bindEvents() {
    if (els.openBtn) {
      els.openBtn.addEventListener('click', async () => {
        const targetUrl =
          'https://live.bilibili.com/galaxy/center/data/anchor?tab=list&gah_page=anchor-summary';
        const tabs = await chrome.tabs.query({ url: 'https://live.bilibili.com/galaxy/*' });
        if (tabs && tabs.length > 0) {
          const tab = tabs[0];
          await chrome.tabs.update(tab.id, { active: true });
          await chrome.tabs.sendMessage(tab.id, { type: 'GAH_OPEN_SUMMARY' }).catch(async () => {
            await chrome.tabs.update(tab.id, { url: targetUrl });
          });
        } else {
          await chrome.tabs.create({ url: targetUrl });
        }
        window.close();
      });
    }

    for (const [key, id] of Object.entries(TOGGLE_IDS)) {
      const input = document.getElementById(id);
      if (!input) continue;
      input.addEventListener('change', () => {
        const statusMsg =
          key === 'stealthEnabled'
            ? input.checked
              ? '已开启隐身观看（刷新直播间生效）'
              : '已关闭隐身观看（刷新直播间生效）'
            : '设置已生效';
        applyPatch({ [key]: input.checked }, statusMsg);
      });
    }

    if (els.reloadTabBtn) {
      els.reloadTabBtn.addEventListener('click', async () => {
        if (!activeTab?.id) return;
        await chrome.tabs.reload(activeTab.id);
        window.close();
      });
    }

    if (els.chipsWrap) {
      els.chipsWrap.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-setting-key]');
        if (!btn || !currentSettings.toolkitEnabled) return;
        const key = btn.dataset.settingKey;
        if (!CHIP_KEYS.includes(key)) return;
        applyPatch({ [key]: !currentSettings[key] }, `已切换「${btn.textContent}」`);
      });
    }

    if (els.toggleTokenVis && els.cacheToken) {
      els.toggleTokenVis.addEventListener('click', () => {
        const isPwd = els.cacheToken.type === 'password';
        els.cacheToken.type = isPwd ? 'text' : 'password';
        els.toggleTokenVis.textContent = isPwd ? '隐藏' : '显示';
      });
    }

    if (els.saveCacheBtn) {
      els.saveCacheBtn.addEventListener('click', async () => {
        const cacheServer = (els.cacheServer?.value || '').trim();
        const cacheToken = (els.cacheToken?.value || '').trim();
        try {
          const granted = await ensureCustomOriginPermission(cacheServer);
          if (!granted) {
            setStatus('未授予新服务器域名权限，已取消保存', 'err');
            return;
          }
          await applyPatch({ cacheServer, cacheToken }, '缓存服务器配置已保存');
        } catch (err) {
          setStatus(err?.message || '缓存配置无效', 'err');
        }
      });
    }

    if (els.resetCacheBtn) {
      els.resetCacheBtn.addEventListener('click', () => {
        applyPatch(
          {
            cacheServer: Settings.DEFAULT_SETTINGS.cacheServer,
            cacheToken: Settings.DEFAULT_SETTINGS.cacheToken
          },
          '已恢复默认缓存配置'
        );
      });
    }

    if (els.resetAllBtn) {
      els.resetAllBtn.addEventListener('click', async () => {
        try {
          currentSettings = await Settings.resetSettings();
          currentUpdateState = null;
          await Settings.saveUpdateState(null);
          if (chrome?.runtime?.sendMessage) {
            await new Promise((resolve) => {
              chrome.runtime.sendMessage(
                { type: 'GAH_SYNC_STEALTH', enabled: currentSettings.stealthEnabled },
                () => resolve()
              );
            });
          }
          renderUI();
          setStatus('已恢复全部默认设置', 'ok');
        } catch (err) {
          setStatus(err?.message || '重置失败', 'err');
        }
      });
    }

    if (els.checkUpdateBtn) {
      els.checkUpdateBtn.addEventListener('click', () => {
        triggerUpdateCheck();
      });
    }

    if (els.updateDownloadBtn) {
      els.updateDownloadBtn.addEventListener('click', async () => {
        const target = currentUpdateState?.pageUrl || currentUpdateState?.downloadUrl;
        if (!target) return;
        await chrome.tabs.create({ url: target });
      });
    }

    if (els.updateOpenExtBtn) {
      els.updateOpenExtBtn.addEventListener('click', async () => {
        await chrome.tabs.create({ url: 'chrome://extensions/' });
      });
    }

    if (els.saveUpdateUrlBtn) {
      els.saveUpdateUrlBtn.addEventListener('click', async () => {
        const url = (els.updateManifestUrl?.value || '').trim();
        try {
          const granted = await ensureCustomOriginPermission(url);
          if (!granted) {
            setStatus('未授予更新源域名权限，已取消保存', 'err');
            return;
          }
          await applyPatch({ updateManifestUrl: url }, url ? '更新源已保存，正在检查...' : '已清空更新源');
          if (url) {
            await triggerUpdateCheck();
          } else {
            currentUpdateState = null;
            await Settings.saveUpdateState(null);
            renderUpdateUI();
          }
        } catch (err) {
          setStatus(err?.message || '更新源地址无效', 'err');
        }
      });
    }

    if (els.clearUpdateUrlBtn) {
      els.clearUpdateUrlBtn.addEventListener('click', async () => {
        currentUpdateState = null;
        await Settings.saveUpdateState(null);
        await applyPatch({ updateManifestUrl: '' }, '已清空更新源');
      });
    }
  }

  async function init() {
    const [tabs, settings, updateState] = await Promise.all([
      chrome?.tabs?.query ? chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []) : Promise.resolve([]),
      Settings.loadSettings(),
      Settings.loadUpdateState()
    ]);
    activeTab = Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null;
    currentSettings = settings;
    currentUpdateState = updateState;
    initialStealthState = Boolean(settings.stealthEnabled);
    renderTabContext();
    renderUI();
    bindEvents();
  }

  init();
})();
