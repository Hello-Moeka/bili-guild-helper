(() => {
  'use strict';

  const MENU_ITEM_ID = 'gah-sidebar-menu-item';
  const PAGE_ROOT_ID = 'gah-page-root';
  const BREADCRUMB_ATTR = 'data-gah-breadcrumb';
  const QUERY_KEY = 'gah_page';
  const QUERY_VAL = 'anchor-summary';

  let isActive = false;
  let pageController = null;
  let ensureScheduled = false;
  let lastKnownPathname = window.location.pathname;

  function findSidebarMenu() {
    return document.querySelector('.el-aside.sidebar-container .el-menu, aside .el-menu');
  }

  function findDataCenterSubmenu(rootMenu) {
    if (!rootMenu) return null;
    const submenus = rootMenu.querySelectorAll(':scope > li.el-submenu');
    for (const sub of submenus) {
      const titleEl = sub.querySelector(':scope > .el-submenu__title');
      if (titleEl && titleEl.textContent.includes('数据中心')) {
        return sub;
      }
    }
    return null;
  }

  function findMainContainer() {
    return (
      document.querySelector('section.el-container.is-vertical > .container-wrapper') ||
      document.querySelector('.container-wrapper') ||
      document.querySelector('main.el-main') ||
      document.querySelector('.el-main') ||
      document.querySelector('main')
    );
  }

  function syncBreadcrumb(active) {
    const bc = document.querySelector('.container-header .el-breadcrumb, .el-breadcrumb');
    if (!bc) return;

    const existingCustom = bc.querySelectorAll(`[${BREADCRUMB_ATTR}="1"]`);
    if (!active) {
      existingCustom.forEach((el) => el.remove());
      Array.from(bc.children).forEach((el) => {
        el.classList.remove('gah-host-hidden');
      });
      return;
    }

    Array.from(bc.children).forEach((el) => {
      if (!el.hasAttribute(BREADCRUMB_ATTR)) {
        el.classList.add('gah-host-hidden');
      }
    });

    if (existingCustom.length === 0) {
      const makeItem = (text, isLast) => {
        const span = document.createElement('span');
        span.className = 'el-breadcrumb__item';
        span.setAttribute(BREADCRUMB_ATTR, '1');
        if (isLast) span.setAttribute('aria-current', 'page');
        span.innerHTML = `<span role="link" class="el-breadcrumb__inner"><span class="no-redirect${
          isLast ? ' light' : ''
        }">${text}</span></span>${
          isLast ? '' : '<span role="presentation" class="el-breadcrumb__separator">/</span>'
        }`;
        return span;
      };
      bc.appendChild(makeItem('数据中心', false));
      bc.appendChild(makeItem('主播常用信息', true));
    }
  }

  function setUrlFlag(enable) {
    try {
      const url = new URL(window.location.href);
      if (enable) {
        if (url.searchParams.get(QUERY_KEY) === QUERY_VAL) return;
        url.searchParams.set(QUERY_KEY, QUERY_VAL);
      } else {
        if (!url.searchParams.has(QUERY_KEY)) return;
        url.searchParams.delete(QUERY_KEY);
      }
      window.history.replaceState(window.history.state, '', url.toString());
    } catch (_err) {
      // ignore URL error
    }
  }

  function shouldAutoOpenFromUrl() {
    try {
      const url = new URL(window.location.href);
      return url.searchParams.get(QUERY_KEY) === QUERY_VAL;
    } catch (_err) {
      return false;
    }
  }

  function syncMenuActiveStyle() {
    const rootMenu = findSidebarMenu();
    const item = document.getElementById(MENU_ITEM_ID);
    if (rootMenu) {
      rootMenu.classList.toggle('gah-nav-active', isActive);
    }
    if (item) {
      item.classList.toggle('gah-active', isActive);
    }
  }

  function openSummaryPage() {
    const main = findMainContainer();
    if (!main) return false;

    isActive = true;
    lastKnownPathname = window.location.pathname;
    setUrlFlag(true);
    syncMenuActiveStyle();
    syncBreadcrumb(true);

    let root = document.getElementById(PAGE_ROOT_ID);
    if (!root) {
      root = document.createElement('div');
      root.id = PAGE_ROOT_ID;
      main.appendChild(root);
    }

    for (const child of Array.from(main.children)) {
      if (child !== root) {
        child.classList.add('gah-host-hidden');
      }
    }
    root.style.display = 'block';

    if (!pageController && window.GalaxyAnchorHelperUI?.AnchorSummaryPage) {
      pageController = new window.GalaxyAnchorHelperUI.AnchorSummaryPage(root, {
        onBack: () => closeSummaryPage()
      });
    }
    return true;
  }

  function closeSummaryPage() {
    if (!isActive) return;
    isActive = false;
    setUrlFlag(false);
    syncMenuActiveStyle();
    syncBreadcrumb(false);

    const main = findMainContainer();
    const root = document.getElementById(PAGE_ROOT_ID);
    if (main) {
      for (const child of Array.from(main.children)) {
        if (child !== root) {
          child.classList.remove('gah-host-hidden');
        }
      }
    }
    if (root) {
      root.style.display = 'none';
    }
  }

  function injectSidebarItem() {
    const rootMenu = findSidebarMenu();
    if (!rootMenu) return false;

    if (document.getElementById(MENU_ITEM_ID)) {
      syncMenuActiveStyle();
      return true;
    }

    const li = document.createElement('li');
    li.id = MENU_ITEM_ID;
    li.className = 'el-menu-item gah-sidebar-item';
    li.setAttribute('role', 'menuitem');
    li.setAttribute('tabindex', '-1');
    li.textContent = '主播常用信息';

    li.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSummaryPage();
    });

    const dataSub = findDataCenterSubmenu(rootMenu);
    const subList = dataSub?.querySelector(':scope > ul.el-menu');
    if (subList) {
      const firstChild = subList.querySelector(':scope > li.el-menu-item');
      if (firstChild && firstChild.nextSibling) {
        subList.insertBefore(li, firstChild.nextSibling);
      } else {
        subList.appendChild(li);
      }
    } else {
      rootMenu.appendChild(li);
    }

    if (!rootMenu.dataset.gahDelegated) {
      rootMenu.dataset.gahDelegated = '1';
      rootMenu.addEventListener('click', (e) => {
        const clickedItem = e.target.closest('.el-menu-item');
        if (clickedItem && clickedItem.id !== MENU_ITEM_ID) {
          closeSummaryPage();
        }
      });
    }

    syncMenuActiveStyle();
    return true;
  }

  function ensureMounted() {
    ensureScheduled = false;
    if (isActive && window.location.pathname !== lastKnownPathname) {
      lastKnownPathname = window.location.pathname;
      if (!shouldAutoOpenFromUrl()) {
        closeSummaryPage();
      }
    }
    const injected = injectSidebarItem();
    if (injected && (isActive || shouldAutoOpenFromUrl())) {
      openSummaryPage();
    }
  }

  function scheduleEnsure() {
    if (ensureScheduled) return;
    ensureScheduled = true;
    requestAnimationFrame(ensureMounted);
  }

  const observer = new MutationObserver(() => {
    if (isActive && window.location.pathname !== lastKnownPathname) {
      scheduleEnsure();
      return;
    }
    const hasMenu = Boolean(findSidebarMenu());
    const hasItem = Boolean(document.getElementById(MENU_ITEM_ID));
    const hasMain = Boolean(findMainContainer());
    if (hasMenu && (!hasItem || (isActive && hasMain && !document.getElementById(PAGE_ROOT_ID)))) {
      scheduleEnsure();
    }
  });

  observer.observe(document.documentElement || document.body, {
    childList: true,
    subtree: true
  });

  window.addEventListener('popstate', () => {
    lastKnownPathname = window.location.pathname;
    if (shouldAutoOpenFromUrl()) {
      openSummaryPage();
    } else {
      closeSummaryPage();
    }
  });

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'GAH_OPEN_SUMMARY') {
        openSummaryPage();
      }
    });
  }

  function handleSupportJumpClearDate() {
    try {
      if (!window.location.pathname.includes('/galaxy/center/anchoradmin/support')) return;
      const url = new URL(window.location.href);
      if (url.searchParams.get('gah_clear_date') !== '1') return;

      let pollCount = 0;
      let clearTries = 0;
      const cleanupUrl = () => {
        try {
          const nextUrl = new URL(window.location.href);
          if (nextUrl.searchParams.has('gah_clear_date')) {
            nextUrl.searchParams.delete('gah_clear_date');
            window.history.replaceState(window.history.state, '', nextUrl.toString());
          }
        } catch (_err) {}
      };

      const timer = setInterval(() => {
        pollCount += 1;
        const formItems = Array.from(document.querySelectorAll('.el-form-item'));
        const dateItem = formItems.find((fi) => fi.textContent && fi.textContent.includes('入会时间'));
        const editor = dateItem?.querySelector('.el-range-editor');
        const inputs = editor ? Array.from(editor.querySelectorAll('.el-range-input')) : [];
        const hasDateValue = inputs.some((inp) => inp.value && inp.value.trim() !== '');

        if (editor && hasDateValue) {
          clearTries += 1;
          editor.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
          setTimeout(() => {
            const closeIcon = editor.querySelector('.el-range__close-icon');
            if (closeIcon) closeIcon.click();
            setTimeout(() => {
              const stillHasValue = inputs.some((inp) => inp.value && inp.value.trim() !== '');
              if (!stillHasValue || clearTries >= 3) {
                clearInterval(timer);
                cleanupUrl();
              }
            }, 150);
          }, 60);
          return;
        }

        if (pollCount >= 30) {
          clearInterval(timer);
          cleanupUrl();
        }
      }, 250);
    } catch (_err) {}
  }

  handleSupportJumpClearDate();
  ensureMounted();
  let retries = 0;
  const bootTimer = setInterval(() => {
    retries += 1;
    ensureMounted();
    if (document.getElementById(MENU_ITEM_ID) || retries >= 20) {
      clearInterval(bootTimer);
    }
  }, 500);
})();
