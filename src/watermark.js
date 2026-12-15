(() => {
  'use strict';

  const STYLE_ID = 'bili-guild-wm-kill';
  // 水印特征：body 下空 div，style 含 z-index:10001 + svg 背景
  // 不删除节点，避免白屏；站点重建节点时选择器仍生效
  const CSS = `
body > div:not(#__app):not([class]):empty[style*="10001"],
body > div:not(#__app):empty[style*="data:image/svg+xml"][style*="10001"] {
  background: transparent !important;
  background-image: none !important;
  opacity: 0 !important;
  visibility: hidden !important;
  width: 0 !important;
  height: 0 !important;
  max-width: 0 !important;
  max-height: 0 !important;
  overflow: hidden !important;
  clip-path: inset(100%) !important;
  pointer-events: none !important;
}
`;

  let enabled = true;
  let guardTimer = null;

  function injectStyle() {
    if (!enabled) return;
    const target = document.documentElement || document.head;
    if (!target) return;
    let st = document.getElementById(STYLE_ID);
    if (!st) {
      st = document.createElement('style');
      st.id = STYLE_ID;
      target.appendChild(st);
    }
    if (st.textContent !== CSS) st.textContent = CSS;
  }

  function removeStyle() {
    const st = document.getElementById(STYLE_ID);
    if (st) st.remove();
  }

  function applyEnabled(next) {
    enabled = Boolean(next);
    if (enabled) {
      injectStyle();
      if (!guardTimer) {
        guardTimer = setInterval(injectStyle, 2000);
      }
    } else {
      if (guardTimer) {
        clearInterval(guardTimer);
        guardTimer = null;
      }
      removeStyle();
    }
  }

  // 默认开启：先立即注入避免首帧闪现水印，再按存储配置校正
  applyEnabled(true);

  const Settings = window.GAHSettings;
  if (Settings && Settings.loadSettings) {
    Settings.loadSettings().then((s) => {
      applyEnabled(s.watermarkKill);
    });
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged && Settings) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[Settings.STORAGE_KEY]) return;
      const next = Settings.normalizeSettings(changes[Settings.STORAGE_KEY].newValue);
      applyEnabled(next.watermarkKill);
    });
  }
})();
