(() => {
  'use strict';

  const PRESET_STORAGE_KEY = 'gah_date_preset';
  const PAGE_SIZE = 20;
  const COL_COUNT = 14;

  const PRESETS = [
    { key: 'today', label: '今日', timeRange: 1 },
    { key: 'yesterday', label: '昨日', timeRange: 5 },
    { key: 'week', label: '本周', timeRange: 10 },
    { key: 'month', label: '本月', timeRange: 15 },
    { key: 'last30', label: '近30天', timeRange: 20 },
    { key: 'custom', label: '自定义', timeRange: 20 }
  ];

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    if (!url) return '';
    const trimmed = String(url).trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('//')) return 'https:' + trimmed;
    return '';
  }

  function formatNumber(val, decimals = null) {
    if (val === null || val === undefined || val === '' || val === '-') return '-';
    const num = Number(val);
    if (!Number.isFinite(num)) return String(val);
    if (decimals !== null) {
      return num.toLocaleString('zh-CN', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      });
    }
    return num.toLocaleString('zh-CN');
  }

  function formatMoney(val) {
    if (val === null || val === undefined || val === '' || val === '-') return '-';
    const num = Number(val);
    if (!Number.isFinite(num)) return String(val);
    return num.toLocaleString('zh-CN', {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
  }

  function formatDurationHM(sec) {
    const totalSec = Number(sec);
    if (!Number.isFinite(totalSec) || totalSec <= 0) return '-';
    const totalMin = Math.floor(totalSec / 60);
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hours > 0 && mins > 0) return `${hours}时${mins}分`;
    if (hours > 0) return `${hours}小时`;
    return `${mins}分`;
  }

  function csvCell(val) {
    const str = String(val ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  }

  class AnchorSummaryPage {
    constructor(mountEl, options = {}) {
      this.mountEl = mountEl;
      this.onBack = options.onBack || (() => {});
      this.api = window.GalaxyAnchorHelperApi;
      this.loadToken = 0;
      this.rows = [];
      this.totalCount = 0;
      this.totalAnchorNum = 0;
      this.timeRangeLabel = '';
      this.isLoading = false;
      this.isEnriching = false;
      this.staffOptions = [];
      this.areaOptions = [];
      this.guildId = '';
      this.myUid = '';
      this.supportMap = new Map();
      this.policy26Map = new Map();
      this.livingMap = new Map();
      this.policy26Month = '';
      this.allTotalCount = 0;
      this.quickFilter = 'all';
      this.quickFullRows = null;
      this.quickSourceIsMonthly = false;
      this.quickFullSynced = false;
      this.quickCounts = {};
      this.sumData = null;
      this.policyOkSummary = null;
      this._supportHideTimer = null;
      this._hoverShowTimer = null;
      this._mediaShowTimer = null;
      this._popoverPinned = false;
      this._activeHoverEl = null;
      this._popoverToken = 0;

      const savedPreset = localStorage.getItem(PRESET_STORAGE_KEY);
      const validPreset = PRESETS.some((p) => p.key === savedPreset) ? savedPreset : 'last30';

      this.state = {
        preset: validPreset,
        customStart: this.api.getOffsetYmdDash(-29),
        customEnd: this.api.getOffsetYmdDash(0),
        staffUid: '',
        areaId: '',
        isNew: '0',
        searchType: '2',
        search: '',
        orderBy: '',
        orderType: '',
        page: 1
      };

      this.renderShell();
      this.bindEvents();
      this.initMetadataAndLoad();
    }

    getTimeParams() {
      const { preset, customStart, customEnd } = this.state;
      if (preset === 'today') return { timeRange: 1, startDate: '', endDate: '' };
      if (preset === 'yesterday') return { timeRange: 5, startDate: '', endDate: '' };
      if (preset === 'week') return { timeRange: 10, startDate: '', endDate: '' };
      if (preset === 'month') return { timeRange: 15, startDate: '', endDate: '' };
      if (preset === 'last30') {
        return {
          timeRange: 20,
          startDate: this.api.getOffsetYmd(-29),
          endDate: this.api.getOffsetYmd(0)
        };
      }
      const s = (customStart || '').replace(/-/g, '');
      const e = (customEnd || '').replace(/-/g, '');
      return { timeRange: 20, startDate: s, endDate: e };
    }

    renderShell() {
      const presetButtons = PRESETS.map(
        (p) =>
          `<button type="button" class="gah-preset-btn ${
            this.state.preset === p.key ? 'active' : ''
          }" data-preset="${p.key}">${p.label}</button>`
      ).join('');

      this.mountEl.innerHTML = `
        <div class="gah-wrap">
          <div class="gah-card gah-header">
            <div class="gah-header-top">
              <div class="gah-title-group">
                <div class="gah-title-row">
                  <h2 class="gah-title">主播常用信息</h2>
                  <span class="gah-pill-tag">17项核心字段</span>
                </div>
                <div class="gah-subtitle" id="gah-subtitle">正在加载统计口径...</div>
              </div>
              <div class="gah-actions">
                <button type="button" class="gah-btn" id="gah-refresh-btn">刷新本页</button>
                <button type="button" class="gah-btn gah-btn-primary" id="gah-export-btn">导出本页 CSV</button>
                <button type="button" class="gah-btn gah-btn-ghost" id="gah-back-btn">返回主播数据</button>
              </div>
            </div>
            <div class="gah-kpi-strip" id="gah-kpi-strip">
              <div class="gah-kpi-item">
                <span class="gah-kpi-label" id="gah-kpi-coin-label">总流水</span>
                <span class="gah-kpi-val accent" id="gah-kpi-coin">-</span>
              </div>
              <div class="gah-kpi-item">
                <span class="gah-kpi-label" id="gah-kpi-living-label">当前直播中</span>
                <span class="gah-kpi-val" id="gah-kpi-living">-</span>
              </div>
              <div class="gah-kpi-item">
                <span class="gah-kpi-label" id="gah-kpi-policy-label">本月时长达标</span>
                <span class="gah-kpi-val" id="gah-kpi-policy">-</span>
              </div>
            </div>
          </div>

          <div class="gah-card gah-filters">
            <div class="gah-filter-row">
              <div class="gah-field">
                <span class="gah-field-label">统计时间</span>
                <div class="gah-date-presets" id="gah-presets">${presetButtons}</div>
              </div>
              <div class="gah-custom-dates ${this.state.preset === 'custom' ? '' : 'hidden'}" id="gah-custom-dates">
                <input type="date" class="gah-input" id="gah-start-date" value="${escapeHtml(this.state.customStart)}" />
                <span>至</span>
                <input type="date" class="gah-input" id="gah-end-date" value="${escapeHtml(this.state.customEnd)}" />
              </div>
            </div>

            <div class="gah-filter-row">
              <div class="gah-field">
                <span class="gah-field-label">运营经纪人</span>
                <select class="gah-select" id="gah-staff-select">
                  <option value="">全部经纪人</option>
                </select>
              </div>
              <div class="gah-field">
                <span class="gah-field-label">开播分区</span>
                <select class="gah-select" id="gah-area-select">
                  <option value="">全部分区</option>
                </select>
              </div>
              <div class="gah-field">
                <span class="gah-field-label">主播类型</span>
                <select class="gah-select" id="gah-isnew-select">
                  <option value="0">全部</option>
                  <option value="1">新主播</option>
                  <option value="2">老主播</option>
                </select>
              </div>
              <div class="gah-field">
                <select class="gah-select" id="gah-search-type">
                  <option value="2">主播昵称</option>
                  <option value="1">主播UID</option>
                  <option value="3">房间号</option>
                </select>
                <input type="text" class="gah-input gah-input-search" id="gah-search-input" placeholder="输入关键词回车查询" />
              </div>
              <button type="button" class="gah-btn gah-btn-primary" id="gah-query-btn">查询</button>
              <button type="button" class="gah-btn" id="gah-reset-btn">重置</button>
            </div>
          </div>

          <div class="gah-status-bar hidden" id="gah-status-bar">
            <span id="gah-status-text"></span>
            <div class="gah-progress-track" id="gah-progress-track">
              <div class="gah-progress-fill" id="gah-progress-fill"></div>
            </div>
          </div>

          <div class="gah-card gah-table-card">
            <div class="gah-quick-bar" id="gah-quick-bar"></div>
            <div class="gah-table-scroll">
              <table class="gah-table">
                <thead>
                  <tr>
                    <th class="gah-col-sticky">主播</th>
                    <th>封面</th>
                    <th class="gah-th-num">最近场次CTR</th>
                    <th>标题</th>
                    <th class="gah-th-num gah-sortable" data-sort="break_coin" title="含本月流水6k/2w差距提示">总流水<span class="gah-sort-icon">⇅</span></th>
                    <th class="gah-th-num gah-sortable" data-sort="valid_live_day">开播天数<span class="gah-sort-icon">⇅</span></th>
                    <th class="gah-th-num gah-sortable" data-sort="valid_live_time" title="含时长达标评估（老主播按自然月三档；新主播按新主播周期20天80h）">开播时长<span class="gah-sort-icon">⇅</span></th>
                    <th class="gah-th-num">大航海</th>
                    <th class="gah-th-num">粉丝数</th>
                    <th class="gah-th-num">最近场次流水</th>
                    <th class="gah-th-num">最近场次付费</th>
                    <th>常驻开播分区</th>
                    <th>运营经纪人</th>
                    <th title="含近3月扶持评级与26年新主播周期任务">新主播 / 扶持与任务</th>
                  </tr>
                </thead>
                <tbody id="gah-tbody">
                  <tr class="gah-empty-row"><td colspan="${COL_COUNT}">正在加载主播数据...</td></tr>
                </tbody>
              </table>
            </div>
            <div class="gah-pagination" id="gah-pagination"></div>
          </div>
        </div>

        <div class="gah-lightbox hidden" id="gah-lightbox">
          <div class="gah-lightbox-card">
            <img class="gah-lightbox-img" id="gah-lightbox-img" alt="封面预览" />
            <div class="gah-lightbox-footer">
              <div>
                <div class="gah-lightbox-title" id="gah-lightbox-title"></div>
                <div class="gah-subtext" id="gah-lightbox-sub"></div>
              </div>
              <button type="button" class="gah-btn" id="gah-lightbox-close">关闭</button>
            </div>
          </div>
        </div>

        <div class="gah-support-popover hidden" id="gah-support-popover"></div>

        <div class="gah-media-preview hidden" id="gah-media-preview"></div>

        <div class="gah-toast hidden" id="gah-toast"></div>
      `;

      this.els = {
        subtitle: this.mountEl.querySelector('#gah-subtitle'),
        kpiCoinLabel: this.mountEl.querySelector('#gah-kpi-coin-label'),
        kpiCoin: this.mountEl.querySelector('#gah-kpi-coin'),
        kpiLivingLabel: this.mountEl.querySelector('#gah-kpi-living-label'),
        kpiLiving: this.mountEl.querySelector('#gah-kpi-living'),
        kpiPolicyLabel: this.mountEl.querySelector('#gah-kpi-policy-label'),
        kpiPolicy: this.mountEl.querySelector('#gah-kpi-policy'),
        quickBar: this.mountEl.querySelector('#gah-quick-bar'),
        presets: this.mountEl.querySelector('#gah-presets'),
        customDates: this.mountEl.querySelector('#gah-custom-dates'),
        startDate: this.mountEl.querySelector('#gah-start-date'),
        endDate: this.mountEl.querySelector('#gah-end-date'),
        staffSelect: this.mountEl.querySelector('#gah-staff-select'),
        areaSelect: this.mountEl.querySelector('#gah-area-select'),
        isNewSelect: this.mountEl.querySelector('#gah-isnew-select'),
        searchType: this.mountEl.querySelector('#gah-search-type'),
        searchInput: this.mountEl.querySelector('#gah-search-input'),
        queryBtn: this.mountEl.querySelector('#gah-query-btn'),
        resetBtn: this.mountEl.querySelector('#gah-reset-btn'),
        refreshBtn: this.mountEl.querySelector('#gah-refresh-btn'),
        exportBtn: this.mountEl.querySelector('#gah-export-btn'),
        backBtn: this.mountEl.querySelector('#gah-back-btn'),
        statusBar: this.mountEl.querySelector('#gah-status-bar'),
        statusText: this.mountEl.querySelector('#gah-status-text'),
        progressTrack: this.mountEl.querySelector('#gah-progress-track'),
        progressFill: this.mountEl.querySelector('#gah-progress-fill'),
        tbody: this.mountEl.querySelector('#gah-tbody'),
        pagination: this.mountEl.querySelector('#gah-pagination'),
        lightbox: this.mountEl.querySelector('#gah-lightbox'),
        lightboxImg: this.mountEl.querySelector('#gah-lightbox-img'),
        lightboxTitle: this.mountEl.querySelector('#gah-lightbox-title'),
        lightboxSub: this.mountEl.querySelector('#gah-lightbox-sub'),
        lightboxClose: this.mountEl.querySelector('#gah-lightbox-close'),
        supportPopover: this.mountEl.querySelector('#gah-support-popover'),
        mediaPreview: this.mountEl.querySelector('#gah-media-preview'),
        toast: this.mountEl.querySelector('#gah-toast')
      };
    }

    bindEvents() {
      this.els.presets.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-preset]');
        if (!btn) return;
        const preset = btn.dataset.preset;
        this.state.preset = preset;
        localStorage.setItem(PRESET_STORAGE_KEY, preset);

        this.els.presets.querySelectorAll('.gah-preset-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.preset === preset);
        });
        this.els.customDates.classList.toggle('hidden', preset !== 'custom');

        if (preset !== 'custom') {
          this.state.page = 1;
          this.quickFilter = 'all';
          this.quickFullRows = null;
          this.quickFullSynced = false;
          this.quickCounts = {};
          this.sumData = null;
          this.policyOkSummary = null;
          this.loadData();
        }
      });

      const triggerAutoFilter = () => {
        this.syncFormToState();
        this.state.page = 1;
        this.quickFilter = 'all';
        this.quickFullRows = null;
        this.quickFullSynced = false;
        this.quickCounts = {};
        this.policyOkSummary = null;
        this.loadData();
      };
      this.els.staffSelect.addEventListener('change', triggerAutoFilter);
      this.els.areaSelect.addEventListener('change', triggerAutoFilter);
      this.els.isNewSelect.addEventListener('change', triggerAutoFilter);

      this.els.queryBtn.addEventListener('click', triggerAutoFilter);
      this.els.searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') triggerAutoFilter();
      });

      this.els.resetBtn.addEventListener('click', () => {
        this.state.preset = 'last30';
        localStorage.setItem(PRESET_STORAGE_KEY, 'last30');
        this.state.customStart = this.api.getOffsetYmdDash(-29);
        this.state.customEnd = this.api.getOffsetYmdDash(0);
        this.state.staffUid = '';
        this.state.areaId = '';
        this.state.isNew = '0';
        this.state.searchType = '2';
        this.state.search = '';
        this.state.orderBy = '';
        this.state.orderType = '';
        this.state.page = 1;

        this.els.presets.querySelectorAll('.gah-preset-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.preset === 'last30');
        });
        this.els.customDates.classList.add('hidden');
        this.els.startDate.value = this.state.customStart;
        this.els.endDate.value = this.state.customEnd;
        this.els.staffSelect.value = '';
        this.els.areaSelect.value = '';
        this.els.isNewSelect.value = '0';
        this.els.searchType.value = '2';
        this.els.searchInput.value = '';
        this.updateSortHeaders();
        this.quickFilter = 'all';
        this.quickFullRows = null;
        this.quickFullSynced = false;
        this.quickCounts = {};
        this.sumData = null;
        this.policyOkSummary = null;
        this.loadData();
      });

      this.els.quickBar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-qfilter]');
        if (!btn) return;
        const key = btn.dataset.qfilter || 'all';
        if (key === this.quickFilter && (key === 'all' || Array.isArray(this.quickFullRows))) return;
        this.quickFilter = key;
        this.state.page = 1;
        this.quickFullRows = null;
        this.quickFullSynced = false;
        this.renderQuickBar();
        if (key === 'all') {
          this.loadData();
        } else {
          this.loadQuickFilterPage(false);
        }
      });

      this.els.refreshBtn.addEventListener('click', () => {
        this.api.clearEnrichCache();
        this.quickCounts = {};
        this.sumData = null;
        this.policyOkSummary = null;
        if (this.quickFilter !== 'all') {
          this.quickFullRows = null;
          this.quickFullSynced = false;
          this.loadQuickFilterPage(true);
        } else {
          this.loadData(true);
        }
      });

      this.els.exportBtn.addEventListener('click', () => this.exportCurrentPageCsv());
      this.els.backBtn.addEventListener('click', () => this.onBack());

      this.mountEl.querySelectorAll('.gah-sortable').forEach((th) => {
        th.addEventListener('click', () => {
          const field = th.dataset.sort;
          if (this.state.orderBy !== field) {
            this.state.orderBy = field;
            this.state.orderType = 'desc';
          } else if (this.state.orderType === 'desc') {
            this.state.orderType = 'asc';
          } else {
            this.state.orderBy = '';
            this.state.orderType = '';
          }
          this.state.page = 1;
          this.updateSortHeaders();
          if (this.quickFilter !== 'all' && Array.isArray(this.quickFullRows)) {
            if (this.quickFullRows.some((r) => r._isLivingStub)) {
              this.quickFullRows = null;
              this.quickFullSynced = false;
            } else if (!(this.quickSourceIsMonthly && this.state.preset !== 'month' && !this.quickFullSynced)) {
              this.sortQuickFullRows();
            }
            this.loadQuickFilterPage(false);
          } else {
            this.loadData();
          }
        });
      });

      this.els.tbody.addEventListener('click', (e) => {
        const copyEl = e.target.closest('[data-copy-text]');
        if (copyEl) {
          e.preventDefault();
          e.stopPropagation();
          const val = copyEl.dataset.copyText;
          const label = copyEl.dataset.copyLabel || '内容';
          if (!val) return;
          navigator.clipboard?.writeText(val).then(
            () => this.showToast(`已复制${label}: ${val}`),
            () => this.showToast(`${label}: ${val}`)
          );
          return;
        }
        const coverEl = e.target.closest('[data-cover-preview]');
        if (coverEl) {
          this.openLightbox(
            coverEl.dataset.coverPreview,
            coverEl.dataset.coverTitle || '',
            coverEl.dataset.coverSub || ''
          );
          return;
        }
        const retryEl = e.target.closest('[data-retry-idx]');
        if (retryEl) {
          const idx = Number(retryEl.dataset.retryIdx);
          if (Number.isInteger(idx) && this.rows[idx]) {
            this.retrySingleRow(idx);
          }
          return;
        }
        if (e.target.closest('a, button')) return;
        const hoverEl = e.target.closest('[data-hover-type]');
        if (hoverEl) {
          clearTimeout(this._hoverShowTimer);
          this._popoverPinned = true;
          this.showDetailPopover(hoverEl.dataset.hoverType, Number(hoverEl.dataset.hoverIdx), hoverEl);
        }
      });

      this.els.pagination.addEventListener('click', (e) => {
        const pageBtn = e.target.closest('[data-page]');
        if (pageBtn && !pageBtn.disabled) {
          const next = Number(pageBtn.dataset.page);
          if (Number.isFinite(next) && next >= 1 && next !== this.state.page) {
            this.state.page = next;
            if (this.quickFilter !== 'all' && Array.isArray(this.quickFullRows)) {
              this.loadQuickFilterPage(false);
            } else {
              this.loadData();
            }
          }
          return;
        }
        if (e.target.id === 'gah-jump-btn') {
          const input = this.els.pagination.querySelector('#gah-jump-input');
          const totalPages = Math.max(1, Math.ceil(this.totalCount / PAGE_SIZE));
          const target = Math.min(totalPages, Math.max(1, Number(input?.value || 1)));
          if (Number.isFinite(target) && target !== this.state.page) {
            this.state.page = target;
            if (this.quickFilter !== 'all' && Array.isArray(this.quickFullRows)) {
              this.loadQuickFilterPage(false);
            } else {
              this.loadData();
            }
          }
        }
      });

      this.els.pagination.addEventListener('keydown', (e) => {
        if (e.target.id === 'gah-jump-input' && e.key === 'Enter') {
          const totalPages = Math.max(1, Math.ceil(this.totalCount / PAGE_SIZE));
          const target = Math.min(totalPages, Math.max(1, Number(e.target.value || 1)));
          if (Number.isFinite(target) && target !== this.state.page) {
            this.state.page = target;
            if (this.quickFilter !== 'all' && Array.isArray(this.quickFullRows)) {
              this.loadQuickFilterPage(false);
            } else {
              this.loadData();
            }
          }
        }
      });

      this.els.lightboxClose.addEventListener('click', () => this.closeLightbox());
      this.els.lightbox.addEventListener('click', (e) => {
        if (e.target === this.els.lightbox) this.closeLightbox();
      });

      this._onKeyDown = (e) => {
        if (e.key === 'Escape') {
          this.hideSupportPopover(true);
          this.hideMediaPreview();
          if (!this.els.lightbox.classList.contains('hidden')) {
            this.closeLightbox();
          }
        }
      };
      document.addEventListener('keydown', this._onKeyDown);

      this.els.tbody.addEventListener('mouseover', (e) => {
        const mediaEl = e.target.closest('[data-media-preview]');
        if (mediaEl) {
          if (e.relatedTarget && mediaEl.contains(e.relatedTarget)) return;
          clearTimeout(this._hoverShowTimer);
          clearTimeout(this._mediaShowTimer);
          this._mediaShowTimer = setTimeout(() => {
            this.showMediaPreview(mediaEl);
          }, 220);
          return;
        }
        const el = e.target.closest('[data-support-uid], [data-hover-type]');
        if (!el) return;
        if (e.relatedTarget && el.contains(e.relatedTarget)) return;
        if (this._popoverPinned) return;
        clearTimeout(this._supportHideTimer);
        clearTimeout(this._hoverShowTimer);
        this._hoverShowTimer = setTimeout(() => {
          if (this._popoverPinned) return;
          if (el.hasAttribute('data-support-uid')) {
            this.showSupportPopover(el.dataset.supportUid, el);
          } else {
            this.showDetailPopover(el.dataset.hoverType, Number(el.dataset.hoverIdx), el);
          }
        }, 350);
      });

      this.els.tbody.addEventListener('mouseout', (e) => {
        const mediaEl = e.target.closest('[data-media-preview]');
        if (mediaEl) {
          if (e.relatedTarget && mediaEl.contains(e.relatedTarget)) return;
          clearTimeout(this._mediaShowTimer);
          this.hideMediaPreview();
          return;
        }
        const el = e.target.closest('[data-support-uid], [data-hover-type]');
        if (!el) return;
        if (e.relatedTarget && el.contains(e.relatedTarget)) return;
        clearTimeout(this._hoverShowTimer);
        if (!this._popoverPinned) {
          this.hideSupportPopover(false, 480);
        }
      });

      this.els.tbody.addEventListener('mouseleave', () => {
        clearTimeout(this._hoverShowTimer);
        clearTimeout(this._mediaShowTimer);
        this.hideMediaPreview();
        if (!this._popoverPinned) {
          this.hideSupportPopover(false, 480);
        }
      });

      this.els.supportPopover.addEventListener('mouseenter', () => {
        clearTimeout(this._supportHideTimer);
      });

      this.els.supportPopover.addEventListener('mouseleave', () => {
        if (!this._popoverPinned) {
          this.hideSupportPopover(false, 240);
        }
      });

      this.els.supportPopover.addEventListener('click', (e) => {
        const closeBtn = e.target.closest('[data-pop-close]');
        if (closeBtn) {
          this.hideSupportPopover(true);
          return;
        }
        const pinBtn = e.target.closest('[data-pop-pin]');
        if (pinBtn) {
          this._popoverPinned = !this._popoverPinned;
          this.els.supportPopover.classList.toggle('is-pinned', this._popoverPinned);
          pinBtn.classList.toggle('active', this._popoverPinned);
          pinBtn.title = this._popoverPinned ? '取消固定（恢复自动隐藏）' : '固定窗口（方便移入查看或复制）';
        }
      });

      const scrollWrap = this.mountEl.querySelector('.gah-table-scroll');
      if (scrollWrap) {
        scrollWrap.addEventListener(
          'scroll',
          () => {
            clearTimeout(this._hoverShowTimer);
            clearTimeout(this._mediaShowTimer);
            this.hideMediaPreview();
            if (!this._popoverPinned) {
              this.hideSupportPopover(true);
            }
          },
          { passive: true }
        );
      }
      window.addEventListener(
        'scroll',
        () => {
          clearTimeout(this._hoverShowTimer);
          clearTimeout(this._mediaShowTimer);
          this.hideMediaPreview();
          if (!this._popoverPinned) {
            this.hideSupportPopover(true);
          }
        },
        { passive: true }
      );
    }

    syncFormToState() {
      this.state.customStart = this.els.startDate.value;
      this.state.customEnd = this.els.endDate.value;
      this.state.staffUid = this.els.staffSelect.value;
      this.state.areaId = this.els.areaSelect.value;
      this.state.isNew = this.els.isNewSelect.value;
      this.state.searchType = this.els.searchType.value;
      this.state.search = this.els.searchInput.value.trim();
    }

    updateSortHeaders() {
      this.mountEl.querySelectorAll('.gah-sortable').forEach((th) => {
        const field = th.dataset.sort;
        const icon = th.querySelector('.gah-sort-icon');
        th.classList.remove('sort-asc', 'sort-desc');
        if (this.state.orderBy === field) {
          th.classList.add(this.state.orderType === 'asc' ? 'sort-asc' : 'sort-desc');
          if (icon) icon.textContent = this.state.orderType === 'asc' ? '↑' : '↓';
        } else if (icon) {
          icon.textContent = '⇅';
        }
      });
    }

    hasTopFilters() {
      return Boolean(
        this.state.staffUid ||
          this.state.areaId ||
          String(this.state.isNew ?? '0') !== '0' ||
          this.state.search
      );
    }

    updateKpiStrip() {
      const hasTopFilter = this.hasTopFilters();
      let pageCoinSum = 0;
      let pageLivingCount = 0;
      let policyKnown = 0;
      let policyAchieved = 0;
      let pageNewOk = 0;
      let pageOldTier1 = 0;
      let tier2 = 0;
      let tier3 = 0;

      for (const r of this.rows) {
        const coin = Number(r.break_coin);
        if (Number.isFinite(coin)) pageCoinSum += coin;

        const isLiving = r._liveStatus != null ? r._liveStatus === 1 : Number(r.is_living) === 1;
        if (isLiving) pageLivingCount += 1;

        const mp = r._enriched?.monthlyPolicy;
        if (mp && mp.hasData) {
          policyKnown += 1;
          if (mp.achievedDurationTier >= 1) {
            policyAchieved += 1;
            if (mp.isNew) {
              pageNewOk += 1;
            } else {
              pageOldTier1 += 1;
              if (mp.achievedDurationTier >= 2) tier2 += 1;
              if (mp.achievedDurationTier >= 3) tier3 += 1;
            }
          }
        }
      }

      const fullGuildSumTitle =
        this.sumData && Number.isFinite(this.sumData.breakCoin)
          ? `同期全公会总流水 ${formatMoney(this.sumData.breakCoin)} 元（GetSumData 仅提供全公会口径）`
          : '';

      if (!hasTopFilter && this.quickFilter === 'all' && this.sumData && Number.isFinite(this.sumData.breakCoin)) {
        this.els.kpiCoinLabel.textContent = '全公会总流水';
        this.els.kpiCoin.textContent = `${formatMoney(this.sumData.breakCoin)} 元`;
        this.els.kpiCoin.title = `有效流水: ${formatMoney(this.sumData.totalCoin)} 元 ｜ 公会分成: ${formatMoney(
          this.sumData.totalIncome
        )} 元 ｜ 活跃开播: ${formatNumber(this.sumData.activityAnchor)} 人`;
      } else if (
        this.quickFilter !== 'all' &&
        Array.isArray(this.quickFullRows) &&
        !this.quickFullRows.some((r) => r._isLivingStub) &&
        (!this.quickSourceIsMonthly || this.state.preset === 'month')
      ) {
        let fullCoinSum = 0;
        for (const r of this.quickFullRows) {
          const c = Number(r.break_coin);
          if (Number.isFinite(c)) fullCoinSum += c;
        }
        this.els.kpiCoinLabel.textContent = '巡检命中总流水';
        this.els.kpiCoin.textContent = `${formatMoney(fullCoinSum)} 元`;
        this.els.kpiCoin.title = fullGuildSumTitle;
      } else if (this.rows.length > 0 && this.totalCount <= this.rows.length) {
        this.els.kpiCoinLabel.textContent = '筛选总流水合计';
        this.els.kpiCoin.textContent = `${formatMoney(pageCoinSum)} 元`;
        this.els.kpiCoin.title = fullGuildSumTitle;
      } else {
        this.els.kpiCoinLabel.textContent = '本页总流水合计';
        this.els.kpiCoin.textContent = this.rows.length ? `${formatMoney(pageCoinSum)} 元` : '-';
        this.els.kpiCoin.title = fullGuildSumTitle;
      }

      if (this.quickFilter === 'living') {
        this.els.kpiLivingLabel.textContent = hasTopFilter ? '筛选直播中' : '全公会直播中';
        this.els.kpiLiving.textContent = `${this.totalCount} 人`;
        this.els.kpiLiving.title = `全公会实时直播中 ${this.livingMap.size} 人（来源：GetLivingRoomList）`;
      } else if (!hasTopFilter && this.livingMap instanceof Map) {
        this.els.kpiLivingLabel.textContent = '全公会直播中';
        this.els.kpiLiving.textContent = `${this.livingMap.size} 人`;
        this.els.kpiLiving.title = `全公会 ${this.totalAnchorNum || '-'} 人中当前 ${this.livingMap.size} 人在播（本页 ${pageLivingCount} 人）`;
      } else if (this.quickCounts.living !== undefined) {
        this.els.kpiLivingLabel.textContent = '筛选直播中';
        this.els.kpiLiving.textContent = `${this.quickCounts.living} 人`;
        this.els.kpiLiving.title = `全公会共 ${this.livingMap.size} 人在播`;
      } else if (this.rows.length > 0 && this.totalCount <= this.rows.length) {
        this.els.kpiLivingLabel.textContent = '筛选直播中';
        this.els.kpiLiving.textContent = `${pageLivingCount} / ${this.rows.length} 人`;
        this.els.kpiLiving.title = `全公会共 ${this.livingMap.size} 人在播`;
      } else {
        this.els.kpiLivingLabel.textContent = '本页直播中';
        this.els.kpiLiving.textContent = this.rows.length
          ? `${pageLivingCount} / ${this.rows.length} 人`
          : '-';
        this.els.kpiLiving.title = `全公会共 ${this.livingMap.size} 人在播；点击下方“直播中”可查看筛选范围内全部在播`;
      }

      const isNewFilter = String(this.state.isNew ?? '0');
      if (this.policyOkSummary) {
        const s = this.policyOkSummary;
        this.els.kpiPolicyLabel.textContent = hasTopFilter ? '筛选时长达标' : '全公会时长达标';
        this.els.kpiPolicy.textContent = `${s.total} 人`;
        if (s.beforeDay20 && isNewFilter === '2') {
          this.els.kpiPolicy.title = '自然月尚未满20天，老主播基础时长要求(20天80h)暂不可达成';
        } else if (isNewFilter === '1') {
          this.els.kpiPolicy.title = `全量统计｜新主播按周期达标(20天80h): ${s.newOk ?? s.total}人`;
        } else if (isNewFilter === '2') {
          this.els.kpiPolicy.title = `全量统计｜老主播自然月 1档(20天80h): ${s.oldTier1 ?? s.tier1}人 ｜ 2档(22天100h): ${s.tier2}人 ｜ 3档(25天125h): ${s.tier3}人`;
        } else {
          this.els.kpiPolicy.title = `全量统计｜新主播(按周期20天80h): ${s.newOk ?? 0}人 ｜ 老主播(按自然月) 1档: ${s.oldTier1 ?? 0}人 / 2档: ${s.tier2}人 / 3档: ${s.tier3}人`;
        }
      } else {
        this.els.kpiPolicyLabel.textContent = '时长达标';
        this.els.kpiPolicy.textContent =
          policyKnown > 0 ? `${policyAchieved} / ${policyKnown} 人` : '计算中...';
        if (policyKnown > 0) {
          if (isNewFilter === '1') {
            this.els.kpiPolicy.title = `本页已补全｜新主播按周期达标(20天80h): ${pageNewOk}人`;
          } else if (isNewFilter === '2') {
            this.els.kpiPolicy.title = `本页已补全｜老主播自然月 1档(20天80h): ${pageOldTier1}人 ｜ 2档(22天100h): ${tier2}人 ｜ 3档(25天125h): ${tier3}人`;
          } else {
            this.els.kpiPolicy.title = `本页已补全｜新主播(按周期20天80h): ${pageNewOk}人 ｜ 老主播(按自然月) 1档: ${pageOldTier1}人 / 2档: ${tier2}人 / 3档: ${tier3}人`;
          }
        } else {
          this.els.kpiPolicy.title = '正在统计全量达标人数...';
        }
      }
    }

    async retrySingleRow(idx) {
      const token = this.loadToken;
      const baseRow = { ...this.rows[idx] };
      delete baseRow._enrichError;
      delete baseRow._enriched;
      this.rows[idx] = baseRow;
      this.updateSingleRow(idx, baseRow);
      try {
        const uidKey = String(baseRow.uid);
        const enrichedRow = await this.api.enrichAnchor(baseRow, true, {
          isMonthlyView: this.state.preset === 'month',
          policy26Record: this.policy26Map.get(uidKey) || null,
          supportRecord: this.supportMap.get(uidKey) || null
        });
        if (token !== this.loadToken) return;
        this.rows[idx] = enrichedRow;
        this.updateSingleRow(idx, enrichedRow);
        this.updateKpiStrip();
        this.renderQuickBar();
      } catch (err) {
        if (token !== this.loadToken) return;
        this.rows[idx] = { ...baseRow, _enrichError: err?.message || '重试失败' };
        this.updateSingleRow(idx, this.rows[idx]);
      }
    }

    async initMetadataAndLoad() {
      try {
        const userInfo = await this.api.fetchUserInfo().catch(() => null);
        this.guildId = userInfo?.guild_id || '';
        this.myUid = userInfo?.uid ? String(userInfo.uid) : '';
        const [staffList, areaList, supportMap, p26Res, livingMap] = await Promise.all([
          this.api.fetchStaffOptions(this.guildId).catch(() => []),
          this.api.fetchAreaList().catch(() => []),
          this.api.fetchNewAnchorSupportMap(this.guildId).catch(() => new Map()),
          this.api.fetchPolicy26NewAnchorMap
            ? this.api.fetchPolicy26NewAnchorMap().catch(() => ({ month: '', map: new Map() }))
            : Promise.resolve({ month: '', map: new Map() }),
          this.api.fetchLivingRoomList
            ? this.api.fetchLivingRoomList(this.myUid).catch(() => new Map())
            : Promise.resolve(new Map())
        ]);

        this.staffOptions = staffList;
        this.areaOptions = areaList;
        if (supportMap instanceof Map) {
          this.supportMap = supportMap;
        }
        if (p26Res && p26Res.map instanceof Map) {
          this.policy26Map = p26Res.map;
          this.policy26Month = p26Res.month || '';
        }
        if (livingMap instanceof Map) {
          this.livingMap = livingMap;
        }

        if (staffList.length > 0) {
          const opts = staffList
            .map((s) => {
              const indent = s.depth > 0 ? '\u00A0\u00A0'.repeat(s.depth) + '└ ' : '';
              const subSuffix = s.subCount > 0 ? ` (含${s.subCount}下级)` : '';
              return `<option value="${escapeHtml(s.uid)}">${escapeHtml(indent + s.label + subSuffix)}</option>`;
            })
            .join('');
          this.els.staffSelect.innerHTML = `<option value="">全部经纪人</option>${opts}`;
        }

        if (areaList.length > 0) {
          const areaOpts = areaList
            .map((a) => `<option value="${escapeHtml(a.area_id)}">${escapeHtml(a.area_name)}</option>`)
            .join('');
          this.els.areaSelect.innerHTML = `<option value="">全部分区</option>${areaOpts}`;
        }
      } catch (_err) {}

      await this.loadData();
    }

    setStatus(text, options = {}) {
      const { visible = true, error = false, progress = null } = options;
      this.els.statusBar.classList.toggle('hidden', !visible);
      this.els.statusBar.classList.toggle('error', error);
      this.els.statusText.textContent = text;
      if (progress === null) {
        this.els.progressTrack.style.display = 'none';
      } else {
        this.els.progressTrack.style.display = 'block';
        this.els.progressFill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
      }
    }

    getSelectedFilters() {
      const timeParams = this.getTimeParams();
      const selectedStaff = this.state.staffUid
        ? this.staffOptions.find((s) => String(s.uid) === String(this.state.staffUid))
        : null;
      const staffUids =
        selectedStaff && Array.isArray(selectedStaff.subtreeUids) && selectedStaff.subtreeUids.length > 0
          ? selectedStaff.subtreeUids
          : this.state.staffUid
            ? [this.state.staffUid]
            : [];
      return {
        search: this.state.search,
        searchType: this.state.searchType,
        orderBy: this.state.orderBy,
        orderType: this.state.orderType,
        isNew: this.state.isNew,
        timeRange: timeParams.timeRange,
        startDate: timeParams.startDate,
        endDate: timeParams.endDate,
        staffUids,
        areas: this.state.areaId ? [this.state.areaId] : []
      };
    }

    sortQuickFullRows() {
      if (!Array.isArray(this.quickFullRows) || !this.state.orderBy || !this.state.orderType) return;
      const dir = this.state.orderType === 'asc' ? 1 : -1;
      const field = this.state.orderBy;
      const valOf = (r) => {
        if (field === 'break_coin') return Number(r.break_coin || 0);
        if (field === 'valid_live_day') return this.api.parseLiveDays(r.valid_live_day);
        if (field === 'valid_live_time') return this.api.parseLiveHours(r.valid_live_time);
        return 0;
      };
      this.quickFullRows.sort((a, b) => (valOf(a) - valOf(b)) * dir);
    }

    refreshPolicyOkSummary(filters, forceRefresh, token) {
      if (!this.api.fetchFullQuickFilter) return;
      this.api
        .fetchFullQuickFilter('policy_ok', {
          filters,
          policy26Map: this.policy26Map,
          supportMap: this.supportMap,
          forceRefresh
        })
        .then((res) => {
          if (token !== this.loadToken) return;
          if (res && res.tierStats) {
            this.policyOkSummary = res.tierStats;
            this.quickCounts.policy_ok = res.tierStats.total;
          } else {
            const list = Array.isArray(res?.rows) ? res.rows : [];
            let newOk = 0;
            let oldTier1 = 0;
            let tier2 = 0;
            let tier3 = 0;
            for (const r of list) {
              if (Number(r.is_new) === 1) {
                newOk += 1;
              } else {
                oldTier1 += 1;
                const d = this.api.parseLiveDays(r.valid_live_day);
                const h = this.api.parseLiveHours(r.valid_live_time);
                if (d >= 22 && h >= 100) tier2 += 1;
                if (d >= 25 && h >= 125) tier3 += 1;
              }
            }
            this.policyOkSummary = {
              total: list.length,
              newOk,
              oldTier1,
              tier1: list.length,
              tier2,
              tier3,
              beforeDay20: false
            };
            this.quickCounts.policy_ok = list.length;
          }
          this.updateKpiStrip();
          this.renderQuickBar();
        })
        .catch(() => {});
    }

    async syncQuickFullRowsToCurrentRange(filters, token) {
      if (
        !this.quickSourceIsMonthly ||
        this.state.preset === 'month' ||
        this.quickFullSynced ||
        !Array.isArray(this.quickFullRows) ||
        this.quickFullRows.length === 0 ||
        !this.api.fetchAnchorsByUids
      ) {
        return;
      }
      this.setStatus(
        `正在同步 ${this.quickFullRows.length} 名命中主播的当前时间口径数据以精准排序...`,
        { progress: 55 }
      );
      const allUids = this.quickFullRows.map((r) => String(r.uid));
      const hydrated = await this.api.fetchAnchorsByUids(allUids, filters);
      if (token !== this.loadToken) return;
      const byUid = new Map(hydrated.map((h) => [String(h.uid), h]));
      this.quickFullRows = this.quickFullRows.map((orig) => byUid.get(String(orig.uid)) || orig);
      this.quickFullSynced = true;
      this.quickSourceIsMonthly = false;
    }

    async loadData(forceRefresh = false) {
      const token = ++this.loadToken;
      this.hideSupportPopover(true);
      const timeParams = this.getTimeParams();

      if (this.state.preset === 'custom') {
        if (!timeParams.startDate || !timeParams.endDate) {
          this.setStatus('请选择完整的自定义开始和结束日期。', { error: true });
          return;
        }
        if (timeParams.startDate > timeParams.endDate) {
          this.setStatus('开始日期不能晚于结束日期。', { error: true });
          return;
        }
        const diffDays =
          (Date.parse(this.state.customEnd) - Date.parse(this.state.customStart)) / 86400000;
        if (diffDays > 180) {
          this.setStatus('B站后台限制自定义查询间隔不能超过 180 天，请缩短日期范围。', {
            error: true
          });
          return;
        }
      }

      this.isLoading = true;
      this.els.queryBtn.disabled = true;
      this.els.refreshBtn.disabled = true;
      this.setStatus('正在拉取主播基础列表...', { progress: 10 });
      this.els.tbody.innerHTML = `<tr class="gah-empty-row"><td colspan="${COL_COUNT}">正在加载主播列表...</td></tr>`;

      try {
        const filters = this.getSelectedFilters();

        const supportPromise = forceRefresh
          ? this.api.fetchNewAnchorSupportMap(this.guildId, true).catch(() => this.supportMap)
          : Promise.resolve(this.supportMap);
        const policy26Promise =
          forceRefresh && this.api.fetchPolicy26NewAnchorMap
            ? this.api.fetchPolicy26NewAnchorMap(true).catch(() => ({
                month: this.policy26Month,
                map: this.policy26Map
              }))
            : Promise.resolve({ month: this.policy26Month, map: this.policy26Map });
        const livingPromise =
          forceRefresh && this.api.fetchLivingRoomList
            ? this.api.fetchLivingRoomList(this.myUid, true).catch(() => this.livingMap)
            : Promise.resolve(this.livingMap);
        const sumDataPromise = this.api.fetchSumData
          ? this.api.fetchSumData(timeParams, forceRefresh).catch(() => this.sumData)
          : Promise.resolve(this.sumData);

        const [listData, nextSupportMap, nextP26Res, nextLivingMap, nextSumData] = await Promise.all([
          this.api.fetchAnchorList({
            ...filters,
            page: this.state.page,
            pageSize: PAGE_SIZE
          }),
          supportPromise,
          policy26Promise,
          livingPromise,
          sumDataPromise
        ]);

        if (token !== this.loadToken) return;
        if (nextSupportMap instanceof Map) {
          this.supportMap = nextSupportMap;
        }
        if (nextP26Res && nextP26Res.map instanceof Map) {
          this.policy26Map = nextP26Res.map;
          this.policy26Month = nextP26Res.month || this.policy26Month;
        }
        if (nextLivingMap instanceof Map) {
          this.livingMap = nextLivingMap;
        }
        if (nextSumData) {
          this.sumData = nextSumData;
        }

        const items = Array.isArray(listData?.items) ? listData.items : [];
        this.rows = items;
        this.quickFilter = 'all';
        this.quickFullRows = null;
        this.quickFullSynced = false;
        this.allTotalCount = Number(listData?.count || 0);
        this.quickCounts.all = this.allTotalCount;
        this.totalCount = this.allTotalCount;
        this.totalAnchorNum = Number(listData?.anchor_num || 0);
        this.timeRangeLabel = listData?.time_range || '';

        this.els.subtitle.textContent = `统计时间：${this.timeRangeLabel || '-'} ｜ 符合筛选 ${this.totalCount} 人 / 全公会 ${this.totalAnchorNum} 人（20 条/页）`;

        this.renderRows();
        this.renderQuickBar();
        this.renderPagination();
        this.updateKpiStrip();
        this.refreshPolicyOkSummary(filters, forceRefresh, token);

        if (items.length === 0) {
          this.setStatus('', { visible: false });
          return;
        }

        this.isEnriching = true;
        const isMonthlyView = this.state.preset === 'month';
        this.setStatus(`正在补全本页场次指标、月度达标进度、封面及 CTR：0 / ${items.length}`, {
          progress: 0
        });

        await this.api.runWithConcurrency(
          items,
          4,
          (anchor) => {
            const uidKey = String(anchor.uid);
            return this.api.enrichAnchor(anchor, forceRefresh, {
              isMonthlyView,
              policy26Record: this.policy26Map.get(uidKey) || null,
              supportRecord: this.supportMap.get(uidKey) || null
            });
          },
          (done, total, enrichedRow, idx) => {
            if (token !== this.loadToken) return;
            this.rows[idx] = enrichedRow;
            this.updateSingleRow(idx, enrichedRow);
            this.updateKpiStrip();
            this.renderQuickBar();
            const pct = Math.round((done / total) * 100);
            if (done < total) {
              this.setStatus(`正在补全本页场次指标、月度达标进度、封面及 CTR：${done} / ${total}`, {
                progress: pct
              });
            } else {
              this.setStatus('', { visible: false });
            }
          }
        );
      } catch (err) {
        if (token !== this.loadToken) return;
        this.setStatus(`加载失败：${err?.message || '请确认已登录 B 站公会中心'}`, {
          error: true
        });
        this.els.tbody.innerHTML = `<tr class="gah-empty-row"><td colspan="${COL_COUNT}">加载失败：${escapeHtml(
          err?.message || '未知错误'
        )}</td></tr>`;
      } finally {
        if (token === this.loadToken) {
          this.isLoading = false;
          this.isEnriching = false;
          this.els.queryBtn.disabled = false;
          this.els.refreshBtn.disabled = false;
        }
      }
    }

    async loadQuickFilterPage(forceRefresh = false) {
      const token = ++this.loadToken;
      this.hideSupportPopover(true);
      const filterKey = this.quickFilter;
      const filters = this.getSelectedFilters();

      this.isLoading = true;
      this.els.queryBtn.disabled = true;
      this.els.refreshBtn.disabled = true;
      this.setStatus('正在执行全量巡检定位...', { progress: 15 });
      this.els.tbody.innerHTML = `<tr class="gah-empty-row"><td colspan="${COL_COUNT}">正在全量筛选匹配主播...</td></tr>`;

      try {
        if ((!this.sumData || forceRefresh) && this.api.fetchSumData) {
          this.api
            .fetchSumData(this.getTimeParams(), forceRefresh)
            .then((sd) => {
              if (token !== this.loadToken || !sd) return;
              this.sumData = sd;
              this.updateKpiStrip();
            })
            .catch(() => {});
        }
        if (forceRefresh || !Array.isArray(this.quickFullRows)) {
          if (forceRefresh) {
            const [nextSupport, nextP26, nextLiving] = await Promise.all([
              this.api.fetchNewAnchorSupportMap(this.guildId, true).catch(() => this.supportMap),
              this.api.fetchPolicy26NewAnchorMap
                ? this.api.fetchPolicy26NewAnchorMap(true).catch(() => ({
                    month: this.policy26Month,
                    map: this.policy26Map
                  }))
                : Promise.resolve({ month: this.policy26Month, map: this.policy26Map }),
              this.api.fetchLivingRoomList
                ? this.api.fetchLivingRoomList(this.myUid, true).catch(() => this.livingMap)
                : Promise.resolve(this.livingMap)
            ]);
            if (token !== this.loadToken) return;
            if (nextSupport instanceof Map) this.supportMap = nextSupport;
            if (nextP26 && nextP26.map instanceof Map) {
              this.policy26Map = nextP26.map;
              this.policy26Month = nextP26.month || this.policy26Month;
            }
            if (nextLiving instanceof Map) this.livingMap = nextLiving;
          }

          const res = await this.api.fetchFullQuickFilter(filterKey, {
            filters,
            myUid: this.myUid,
            guildId: this.guildId,
            supportMap: this.supportMap,
            policy26Map: this.policy26Map,
            forceRefresh,
            onProgress: (msg) => {
              if (token === this.loadToken) this.setStatus(msg, { progress: 35 });
            }
          });
          if (token !== this.loadToken) return;

          this.quickFullRows = Array.isArray(res?.rows) ? [...res.rows] : [];
          this.quickSourceIsMonthly = Boolean(res?.sourceIsMonthly);
          this.quickFullSynced = false;
          this.quickCounts[filterKey] = this.quickFullRows.length;
          if (filterKey === 'policy_ok' && res?.tierStats) {
            this.policyOkSummary = res.tierStats;
          }
        }

        if (
          this.state.orderBy &&
          this.state.orderType &&
          Array.isArray(this.quickFullRows) &&
          !this.quickFullRows.some((r) => r._isLivingStub)
        ) {
          if (this.quickSourceIsMonthly && this.state.preset !== 'month' && !this.quickFullSynced) {
            await this.syncQuickFullRowsToCurrentRange(filters, token);
            if (token !== this.loadToken) return;
          }
          this.sortQuickFullRows();
        }

        if (!this.policyOkSummary && filterKey !== 'policy_ok') {
          this.refreshPolicyOkSummary(filters, forceRefresh, token);
        }

        const totalMatched = this.quickFullRows.length;
        this.totalCount = totalMatched;
        const start = (this.state.page - 1) * PAGE_SIZE;
        let pageRows = this.quickFullRows.slice(start, start + PAGE_SIZE);

        const hasLazyStubs = pageRows.some((r) => r._isLivingStub);
        if (
          ((this.quickSourceIsMonthly && this.state.preset !== 'month') || hasLazyStubs) &&
          pageRows.length > 0 &&
          this.api.fetchAnchorsByUids
        ) {
          this.setStatus(
            hasLazyStubs ? '正在拉取本页直播中主播完整数据...' : '正在同步当前时间口径数据...',
            { progress: 65 }
          );
          const targetRows = hasLazyStubs ? pageRows.filter((r) => r._isLivingStub) : pageRows;
          const uids = targetRows.map((r) => String(r.uid));
          const hydrated = await this.api.fetchAnchorsByUids(uids, filters);
          if (token !== this.loadToken) return;
          const byUid = new Map(hydrated.map((h) => [String(h.uid), h]));
          pageRows = pageRows.map((orig, offset) => {
            const full = byUid.get(String(orig.uid));
            if (full) {
              if (hasLazyStubs) {
                this.quickFullRows[start + offset] = full;
              }
              return full;
            }
            return orig;
          });
        }

        this.rows = pageRows;
        const presetLabel = PRESETS.find((p) => p.key === this.state.preset)?.label || '';
        this.els.subtitle.textContent = `全量巡检（${presetLabel}）｜ 命中 ${totalMatched} 人 / 全公会 ${this.totalAnchorNum} 人（20 条/页）`;

        this.renderRows();
        this.renderQuickBar();
        this.renderPagination();
        this.updateKpiStrip();

        if (pageRows.length === 0) {
          this.setStatus('', { visible: false });
          return;
        }

        this.isEnriching = true;
        const isMonthlyView = this.state.preset === 'month';
        this.setStatus(`正在补全本页场次指标、月度达标进度、封面及 CTR：0 / ${pageRows.length}`, {
          progress: 0
        });

        await this.api.runWithConcurrency(
          pageRows,
          4,
          (anchor) => {
            const uidKey = String(anchor.uid);
            return this.api.enrichAnchor(anchor, forceRefresh, {
              isMonthlyView,
              policy26Record: this.policy26Map.get(uidKey) || null,
              supportRecord: this.supportMap.get(uidKey) || null
            });
          },
          (done, total, enrichedRow, idx) => {
            if (token !== this.loadToken) return;
            this.rows[idx] = enrichedRow;
            this.updateSingleRow(idx, enrichedRow);
            this.updateKpiStrip();
            this.renderQuickBar();
            const pct = Math.round((done / total) * 100);
            if (done < total) {
              this.setStatus(`正在补全本页场次指标、月度达标进度、封面及 CTR：${done} / ${total}`, {
                progress: pct
              });
            } else {
              this.setStatus('', { visible: false });
            }
          }
        );
      } catch (err) {
        if (token !== this.loadToken) return;
        this.setStatus(`全量巡检失败：${err?.message || '请稍后重试'}`, { error: true });
        this.els.tbody.innerHTML = `<tr class="gah-empty-row"><td colspan="${COL_COUNT}">全量巡检失败：${escapeHtml(
          err?.message || '未知错误'
        )}</td></tr>`;
      } finally {
        if (token === this.loadToken) {
          this.isLoading = false;
          this.isEnriching = false;
          this.els.queryBtn.disabled = false;
          this.els.refreshBtn.disabled = false;
        }
      }
    }

    buildRowHtml(row, idx) {
      const enriched = row._enriched;
      const isPendingEnrich = !enriched && !row._enrichError;

      const faceUrl = safeUrl(row.face_url);
      const isLiving = row._liveStatus != null ? row._liveStatus === 1 : Number(row.is_living) === 1;
      const detailUrl = `https://live.bilibili.com/galaxy/center/data/anchor/list/${encodeURIComponent(row.uid)}`;
      const roomUrl = `https://live.bilibili.com/${encodeURIComponent(row.room_id)}`;

      const areaText = row._areaText || (row.area && row.area.trim()) || (isPendingEnrich ? '加载中...' : '-');
      const areaSource = row._areaSource || '';

      const coverUrl = safeUrl(row._cover || '');
      const titleText = row._title || (isPendingEnrich ? '加载中...' : '-');
      const coverSource = row._coverSource || '';

      const hasInlineGuard = row.guard !== '-' && row.guard !== '' && row.guard != null;
      const guardDisplay = hasInlineGuard
        ? formatNumber(row.guard)
        : row._guardCount != null
          ? formatNumber(row._guardCount)
          : isPendingEnrich
            ? '...'
            : '-';

      let sessionIncomeHtml = '<span class="gah-loading-dots">加载中...</span>';
      let sessionPayHtml = '<span class="gah-loading-dots">加载中...</span>';
      let sessionCtrHtml = '<span class="gah-loading-dots">加载中...</span>';

      if (row._enrichError) {
        sessionIncomeHtml = `<button type="button" class="gah-btn gah-btn-xs" data-retry-idx="${idx}">重试</button>`;
        sessionPayHtml = '<span class="gah-subtext">-</span>';
        sessionCtrHtml = '<span class="gah-subtext">-</span>';
      } else if (enriched) {
        if (enriched.noRecentSession) {
          sessionIncomeHtml = `<span>-</span><div class="gah-subtext">近30天无开播</div>`;
          sessionPayHtml = `<span>-</span>`;
          sessionCtrHtml = `<span>-</span>`;
        } else if (enriched.noQualifiedSession) {
          sessionIncomeHtml = `<span>-</span><div class="gah-subtext">近30天无&gt;1h场次</div>`;
          sessionPayHtml = `<span>-</span>`;
          sessionCtrHtml = `<span>-</span>`;
        } else {
          const incomeStart = enriched.sessionIncomeStartTime || enriched.sessionStartTime || '';
          const incomeTimeSub =
            enriched.incomeSessionNote ||
            (incomeStart ? `${this.api.shortDateTime(incomeStart)}场` : '');
          sessionIncomeHtml = `
            <div class="gah-num">${
              enriched.sessionIncome != null ? `${formatMoney(enriched.sessionIncome)}元` : '-'
            }</div>
            ${incomeTimeSub ? `<div class="gah-subtext">${escapeHtml(incomeTimeSub)}</div>` : ''}
          `;

          const payStart = enriched.sessionPayStartTime || enriched.sessionStartTime || '';
          const payTimeSub =
            enriched.paySessionNote ||
            enriched.fallbackNote ||
            (payStart ? `${this.api.shortDateTime(payStart)}场` : '');
          if (enriched.sessionPayCount != null) {
            sessionPayHtml = `
              <div class="gah-num">${formatNumber(enriched.sessionPayCount)}</div>
              ${payTimeSub ? `<div class="gah-subtext">${escapeHtml(payTimeSub)}</div>` : ''}
            `;
          } else {
            sessionPayHtml = `
              <span class="gah-tag gah-tag-pending" title="昨日或当日场次付费人数需次日12点后产出">待更新</span>
              ${payTimeSub ? `<div class="gah-subtext">${escapeHtml(payTimeSub)}</div>` : ''}
            `;
          }

          if (enriched.sessionCtr != null && enriched.sessionCtr !== '') {
            const pvSub =
              enriched.sessionShowPv != null
                ? `曝${formatNumber(enriched.sessionShowPv)} / 点${formatNumber(enriched.sessionClickPv)}`
                : '';
            const ctrStart = enriched.sessionCtrStartTime || enriched.sessionStartTime || '';
            const ctrTitle =
              enriched.ctrSessionNote ||
              (ctrStart ? `${this.api.shortDateTime(ctrStart)}场` : '');
            sessionCtrHtml = `
              <div class="gah-num" title="${escapeHtml(ctrTitle ? `对应场次：${ctrTitle}` : '')}">${escapeHtml(enriched.sessionCtr)}%</div>
              ${pvSub ? `<div class="gah-subtext">${escapeHtml(pvSub)}</div>` : ''}
            `;
          } else {
            sessionCtrHtml = `<span>-</span>`;
          }
        }
      }

      const copyIconSvg =
        '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.4"/><path d="M10.5 3.5h-6A1.5 1.5 0 0 0 3 5v6"/></svg>';
      const spaceUrl = `https://space.bilibili.com/${encodeURIComponent(row.uid)}`;

      const coverHtml = coverUrl
        ? `<img class="gah-cover-thumb" src="${escapeHtml(coverUrl)}" alt="直播封面" title="点击查看大图" data-media-preview="${escapeHtml(
            coverUrl
          )}" data-media-kind="cover" data-media-caption="${escapeHtml(
            titleText
          )}" data-cover-preview="${escapeHtml(coverUrl)}" data-cover-title="${escapeHtml(
            `${row.uname || ''} - ${titleText}`
          )}" data-cover-sub="${escapeHtml(coverSource || `房间号 ${row.room_id}`)}" />`
        : `<div class="gah-cover-empty">${isPendingEnrich ? '...' : '无封面'}</div>`;

      const mp = enriched?.monthlyPolicy || null;
      const formatCompactGap = (gap) =>
        gap >= 10000 ? `${(gap / 10000).toFixed(2).replace(/\.?0+$/, '')}w` : formatMoney(gap);

      let revPolicySubHtml = '';
      let durPolicySubHtml = '';
      if (mp && (mp.hasRevenueData ?? mp.hasData)) {
        if (!mp.nextRevenueTier) {
          revPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ok">月满2w✓</span></div>`;
        } else if (mp.revenueTiers[0].achieved) {
          revPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill info">月过6k·差${escapeHtml(
            formatCompactGap(mp.nextRevenueTier.gap)
          )}→2w</span></div>`;
        } else {
          const gap = mp.nextRevenueTier.gap;
          revPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ${
            gap <= 2000 ? 'warn' : 'muted'
          }">月差${escapeHtml(formatCompactGap(gap))}→6k</span></div>`;
        }
      }

      if (mp && (mp.hasDurationData ?? mp.hasData)) {
        if (mp.isNew && mp.policyScope === 'new_cycle') {
          const cycleTitle = mp.cycleRangeShort
            ? `新主播周期(${mp.cycleRangeShort})要求：20天80h`
            : '新主播周期要求：20天80h';
          if (mp.cycleNotStarted) {
            durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill muted" title="${escapeHtml(
              cycleTitle
            )}">待开启周期</span></div>`;
          } else if (!mp.nextDurationTier) {
            durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ok" title="${escapeHtml(
              cycleTitle
            )}">周期达标✓</span></div>`;
          } else {
            const nt = mp.nextDurationTier;
            const parts = [];
            if (nt.needDays > 0) parts.push(`${nt.needDays}天`);
            if (nt.needHours > 0) parts.push(`${nt.needHours}h`);
            const gapText = parts.join('');
            if (nt.canAchieve) {
              durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ${
                nt.status === 'intense' ? 'warn' : 'info'
              }" title="${escapeHtml(cycleTitle)}">差${escapeHtml(gapText)}·${
                nt.status === 'intense' ? '周期冲刺' : '周期可达'
              }</span></div>`;
            } else {
              durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill danger" title="${escapeHtml(
                cycleTitle
              )}">周期不可达(差${escapeHtml(gapText)})</span></div>`;
            }
          }
        } else if (mp.isNew) {
          if (!mp.nextDurationTier) {
            durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ok" title="未匹配到26周期记录，按自然月20天80h兜底评估">月已达标✓</span></div>`;
          } else {
            const nt = mp.nextDurationTier;
            const parts = [];
            if (nt.needDays > 0) parts.push(`${nt.needDays}天`);
            if (nt.needHours > 0) parts.push(`${nt.needHours}h`);
            const gapText = parts.join('');
            if (nt.canAchieve) {
              durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ${
                nt.status === 'intense' ? 'warn' : 'info'
              }" title="未匹配到26周期记录，按自然月20天80h兜底评估">差${escapeHtml(gapText)}·${
                nt.status === 'intense' ? '月冲刺' : '月可达'
              }</span></div>`;
            } else {
              durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill danger" title="未匹配到26周期记录，按自然月20天80h兜底评估">月不可达(差${escapeHtml(
                gapText
              )})</span></div>`;
            }
          }
        } else if (!mp.nextDurationTier) {
          durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ok">月满3档✓</span></div>`;
        } else {
          const nt = mp.nextDurationTier;
          const parts = [];
          if (nt.needDays > 0) parts.push(`${nt.needDays}天`);
          if (nt.needHours > 0) parts.push(`${nt.needHours}h`);
          const gapText = parts.join('');
          if (mp.achievedDurationTier > 0) {
            durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ok">月${mp.achievedDurationTier}档·差${escapeHtml(
              gapText
            )}${nt.canAchieve ? '' : '(难)'}</span></div>`;
          } else if (nt.canAchieve) {
            durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill ${
              nt.status === 'intense' ? 'warn' : 'info'
            }">差${escapeHtml(gapText)}·${nt.status === 'intense' ? '冲1档' : '1档可达'}</span></div>`;
          } else {
            durPolicySubHtml = `<div class="gah-subtext"><span class="gah-mini-pill danger">1档不可达(差${escapeHtml(
              gapText
            )})</span></div>`;
          }
        }
      }

      return `
        <tr data-row-idx="${idx}">
          <td class="gah-col-sticky">
            <div class="gah-anchor-cell">
              <div class="gah-avatar-wrap">
                <img class="gah-avatar" src="${escapeHtml(faceUrl)}" alt="" ${
                  faceUrl
                    ? `data-media-preview="${escapeHtml(faceUrl)}" data-media-kind="avatar" data-media-caption="${escapeHtml(
                        row.uname || ''
                      )}"`
                    : ''
                } />
                ${isLiving ? '<span class="gah-live-dot" title="正在直播"></span>' : ''}
              </div>
              <div class="gah-anchor-meta gah-hoverable" data-hover-type="anchor" data-hover-idx="${idx}">
                <div class="gah-anchor-title-row">
                  <a class="gah-anchor-name" href="${escapeHtml(detailUrl)}" target="_blank" rel="noopener" title="${escapeHtml(
                    row.uname
                  )}">${escapeHtml(row.uname || '-')}</a>
                  ${isLiving ? '<span class="gah-live-badge">直播中</span>' : ''}
                </div>
                <div class="gah-id-line">
                  <span>UID:</span>
                  <a class="gah-mono gah-link" href="${escapeHtml(spaceUrl)}" target="_blank" rel="noopener" title="打开 B 站个人主页">${escapeHtml(
                    row.uid
                  )}</a>
                  <button type="button" class="gah-copy-btn" data-copy-text="${escapeHtml(
                    row.uid
                  )}" data-copy-label="UID" title="复制 UID">${copyIconSvg}</button>
                </div>
                <div class="gah-id-line">
                  <span>房号:</span>
                  <a class="gah-mono gah-link" href="${escapeHtml(roomUrl)}" target="_blank" rel="noopener" title="打开直播间">${escapeHtml(
                    row.room_id || '-'
                  )}</a>
                  ${
                    row.room_id
                      ? `<button type="button" class="gah-copy-btn" data-copy-text="${escapeHtml(
                          row.room_id
                        )}" data-copy-label="房间号" title="复制房间号">${copyIconSvg}</button>`
                      : ''
                  }
                </div>
              </div>
            </div>
          </td>
          <td>${coverHtml}</td>
          <td class="gah-td-num gah-hoverable" data-hover-type="session_ctr" data-hover-idx="${idx}">${sessionCtrHtml}</td>
          <td>
            <div class="gah-title-cell" title="${escapeHtml(titleText)}">${escapeHtml(titleText)}</div>
          </td>
          <td class="gah-td-num gah-hoverable" data-hover-type="coin" data-hover-idx="${idx}">
            <div class="gah-num gah-num-highlight">${formatMoney(row.break_coin)}元</div>
            ${revPolicySubHtml}
          </td>
          <td class="gah-td-num gah-num gah-hoverable" data-hover-type="live" data-hover-idx="${idx}">${escapeHtml(row.valid_live_day || '-')}</td>
          <td class="gah-td-num gah-hoverable" data-hover-type="live" data-hover-idx="${idx}">
            <div class="gah-num">${escapeHtml(row.valid_live_time || '-')}</div>
            ${durPolicySubHtml}
          </td>
          <td class="gah-td-num gah-num">${escapeHtml(guardDisplay)}</td>
          <td class="gah-td-num gah-num gah-hoverable" data-hover-type="fans" data-hover-idx="${idx}">${formatNumber(row.fans_num)}</td>
          <td class="gah-td-num gah-hoverable" data-hover-type="session_income" data-hover-idx="${idx}">${sessionIncomeHtml}</td>
          <td class="gah-td-num gah-hoverable" data-hover-type="session_pay" data-hover-idx="${idx}">${sessionPayHtml}</td>
          <td>
            <div title="${escapeHtml(areaSource)}">${escapeHtml(areaText)}</div>
            ${areaSource === '直播间分区(周期内未开播兜底)' ? '<div class="gah-subtext">直播间分区</div>' : ''}
          </td>
          <td class="gah-hoverable" data-hover-type="staff" data-hover-idx="${idx}">
            <div>${escapeHtml(row.staff_uname || '-')}</div>
            ${row.staff_uid ? `<div class="gah-subtext gah-mono">${escapeHtml(row.staff_uid)}</div>` : ''}
          </td>
          <td>
            ${this.renderSupportCell(row)}
          </td>
        </tr>
      `;
    }

    renderRows() {
      if (!this.rows.length) {
        this.els.tbody.innerHTML = `<tr class="gah-empty-row"><td colspan="${COL_COUNT}">当前筛选条件下暂无主播数据</td></tr>`;
        return;
      }
      this.els.tbody.innerHTML = this.rows.map((r, i) => this.buildRowHtml(r, i)).join('');
    }

    updateSingleRow(idx, row) {
      const tr = this.els.tbody.querySelector(`tr[data-row-idx="${idx}"]`);
      if (!tr) return;
      const tpl = document.createElement('template');
      tpl.innerHTML = this.buildRowHtml(row, idx).trim();
      const nextTr = tpl.content.firstElementChild;
      if (nextTr) tr.replaceWith(nextTr);
    }

    renderPagination() {
      const totalPages = Math.max(1, Math.ceil(this.totalCount / PAGE_SIZE));
      const cur = this.state.page;

      const pages = [];
      const addPage = (p) => {
        if (!pages.includes(p)) pages.push(p);
      };
      addPage(1);
      for (let p = Math.max(2, cur - 2); p <= Math.min(totalPages - 1, cur + 2); p++) {
        addPage(p);
      }
      if (totalPages > 1) addPage(totalPages);

      let btnHtml = `<button type="button" class="gah-page-btn" data-page="${cur - 1}" ${
        cur <= 1 ? 'disabled' : ''
      }>上一页</button>`;

      let prev = 0;
      for (const p of pages) {
        if (prev && p - prev > 1) {
          btnHtml += `<span class="gah-subtext">...</span>`;
        }
        btnHtml += `<button type="button" class="gah-page-btn ${
          p === cur ? 'active' : ''
        }" data-page="${p}">${p}</button>`;
        prev = p;
      }

      btnHtml += `<button type="button" class="gah-page-btn" data-page="${cur + 1}" ${
        cur >= totalPages ? 'disabled' : ''
      }>下一页</button>`;

      this.els.pagination.innerHTML = `
        <div class="gah-page-info">共 ${this.totalCount} 条（20条/页），第 ${cur} / ${totalPages} 页</div>
        <div class="gah-page-controls">
          ${btnHtml}
          <span class="gah-subtext">前往</span>
          <input type="number" min="1" max="${totalPages}" class="gah-jump-input" id="gah-jump-input" value="${cur}" />
          <button type="button" class="gah-page-btn" id="gah-jump-btn">跳转</button>
        </div>
      `;
    }

    exportCurrentPageCsv() {
      if (!this.rows.length) {
        this.showToast('当前页没有可导出的数据');
        return;
      }

      const headers = [
        '主播昵称',
        'UID',
        '房间号',
        '主播头像',
        '封面',
        '最近场次封面CTR(%)',
        '标题',
        '总流水(元)',
        '开播天数',
        '开播时长',
        '大航海人数',
        '粉丝数',
        '最近场次单场流水(元)',
        '最近场次单场付费人数',
        '常驻开播分区',
        '运营经纪人',
        '是否新主播',
        '新主播评级结果',
        '所处新主播周期',
        '本月流水(元)',
        '距6k差额(元)',
        '距2w差额(元)',
        '本月时长达标情况',
        '时长达标(20天80h)可行性',
        '26年新主播周期',
        '26年任务阶段',
        '26年周期数据',
        '最近场次备注'
      ];

      const lines = [headers.map(csvCell).join(',')];
      for (const row of this.rows) {
        const e = row._enriched || {};
        const mp = e.monthlyPolicy || null;
        const isNewAnchor = Number(row.is_new) === 1;
        const sup = isNewAnchor ? this.supportMap.get(String(row.uid)) || null : null;
        const rawP26 = isNewAnchor ? this.policy26Map.get(String(row.uid)) || null : null;
        const p26 = rawP26 && rawP26.status !== 'finished' ? rawP26 : null;
        const guardVal =
          row.guard !== '-' && row.guard !== '' && row.guard != null
            ? row.guard
            : row._guardCount != null
              ? row._guardCount
              : '';
        let sessionNote = '';
        if (e.noRecentSession) {
          sessionNote = '近30天无开播';
        } else if (e.noQualifiedSession) {
          sessionNote = '近30天无>1小时场次';
        } else {
          const incTime = e.sessionIncomeStartTime || e.sessionStartTime || '';
          const payTime = e.sessionPayStartTime || e.sessionStartTime || '';
          const ctrTime = e.sessionCtrStartTime || e.sessionStartTime || '';
          const nonEmpty = [incTime, payTime, ctrTime].filter(Boolean);
          const allSame = nonEmpty.length > 0 && nonEmpty.every((t) => t === nonEmpty[0]);
          if (allSame) {
            sessionNote = e.incomeSessionNote || `${nonEmpty[0]}场`;
          } else {
            const parts = [];
            if (incTime) parts.push(`流水:${this.api.shortDateTime(incTime)}`);
            parts.push(
              e.sessionPayCount != null && payTime
                ? `付费:${this.api.shortDateTime(payTime)}`
                : '付费:待更新'
            );
            if (ctrTime) parts.push(`CTR:${this.api.shortDateTime(ctrTime)}`);
            sessionNote = parts.join(' / ');
          }
        }

        const cells = [
          row.uname || '',
          row.uid || '',
          row.room_id || '',
          row.face_url || '',
          row._cover || '',
          e.sessionCtr ?? '',
          row._title || '',
          row.break_coin ?? '',
          row.valid_live_day || '',
          row.valid_live_time || '',
          guardVal,
          row.fans_num ?? '',
          e.sessionIncome ?? '',
          e.sessionPayCount ?? (e.noRecentSession || e.noQualifiedSession ? '' : '待更新'),
          row._areaText || row.area || '',
          row.staff_uname || '',
          Number(row.is_new) === 1 ? '是' : '否',
          sup ? sup.gradeResult : '',
          sup ? sup.periodText : '',
          mp && (mp.hasRevenueData ?? mp.hasData) ? mp.curCoin : '',
          mp && (mp.hasRevenueData ?? mp.hasData) ? mp.revenueTiers[0].gap : '',
          mp && (mp.hasRevenueData ?? mp.hasData) ? mp.revenueTiers[1].gap : '',
          mp && (mp.hasDurationData ?? mp.hasData)
            ? mp.isNew
              ? mp.policyScope === 'new_cycle'
                ? mp.cycleNotStarted
                  ? '新主播待开启周期 (0天0h)'
                  : `${mp.achievedDurationTier >= 1 ? '新主播周期已达标' : '新主播周期未达标'} (${mp.curDays}天${mp.curHours}h)`
                : `${mp.achievedDurationTier >= 1 ? '新主播自然月已达标' : '新主播自然月未达标'} (${mp.curDays}天${mp.curHours}h)`
              : `${mp.achievedDurationTier}档 (${mp.curDays}天${mp.curHours}h)`
            : '',
          mp && (mp.hasDurationData ?? mp.hasData)
            ? mp.cycleNotStarted
              ? '待首播开启30天周期'
              : mp.durationTiers[0].achieved
                ? mp.isNew
                  ? '已达标'
                  : '已达1档'
                : mp.durationTiers[0].canAchieve
                  ? `可实现(${mp.durationTiers[0].reason})`
                  : `不可实现(${mp.durationTiers[0].reason})`
            : '',
          p26 ? p26.periodLabel : '',
          p26 ? p26.stageLabel : '',
          p26 ? `${p26.validDays}天/${p26.validLiveHours}h/¥${p26.revenueCoin}` : '',
          sessionNote
        ];
        lines.push(cells.map(csvCell).join(','));
      }

      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
        type: 'text/csv;charset=utf-8;'
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `公会主播常用信息_第${this.state.page}页_${this.api.getOffsetYmd(0)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      this.showToast('已导出当前页 CSV');
    }

    matchesQuickFilter(row, filterKey = this.quickFilter) {
      if (!filterKey || filterKey === 'all') return true;
      const uid = String(row.uid);
      const isNewAnchor = Number(row.is_new) === 1;
      const mp = row._enriched?.monthlyPolicy;
      const sup = isNewAnchor ? this.supportMap.get(uid) : null;
      const rawP26 = isNewAnchor ? this.policy26Map.get(uid) : null;
      const p26 = rawP26 && rawP26.status !== 'finished' ? rawP26 : null;

      if (filterKey === 'living') {
        return row._liveStatus != null ? row._liveStatus === 1 : Number(row.is_living) === 1;
      }
      if (filterKey === 'policy_ok') {
        return Boolean(mp && (mp.hasDurationData ?? mp.hasData) && mp.achievedDurationTier >= 1);
      }
      if (filterKey === 'policy_impossible') {
        return Boolean(mp && (mp.hasDurationData ?? mp.hasData) && mp.durationTiers[0] && !mp.durationTiers[0].canAchieve);
      }
      if (filterKey === 'near_6k') {
        return Boolean(
          mp && (mp.hasRevenueData ?? mp.hasData) && !mp.revenueTiers[0].achieved && mp.revenueTiers[0].gap <= 2000
        );
      }
      if (filterKey === 'near_2w') {
        return Boolean(
          mp && (mp.hasRevenueData ?? mp.hasData) && !mp.revenueTiers[1].achieved && mp.revenueTiers[1].gap <= 5000
        );
      }
      if (filterKey === 'policy26') {
        return Boolean(isNewAnchor && p26);
      }
      if (filterKey === 'suggest_report') {
        return Boolean(isNewAnchor && sup?.reportSuggest === '建议提报');
      }
      return true;
    }

    renderQuickBar() {
      if (!this.els.quickBar) return;
      const defs = [
        { key: 'all', label: '全部' },
        { key: 'living', label: '直播中' },
        { key: 'policy_ok', label: '时长已达标' },
        { key: 'policy_impossible', label: '时长不可达' },
        { key: 'near_6k', label: '距6k差≤2k' },
        { key: 'near_2w', label: '距2w差≤5k' },
        { key: 'policy26', label: '26年新主播任务' },
        { key: 'suggest_report', label: '建议提报优质' }
      ];

      const hasTopFilter = Boolean(
        this.state.staffUid ||
          this.state.areaId ||
          String(this.state.isNew ?? '0') !== '0' ||
          this.state.search
      );
      const isOnlyOldFilter = String(this.state.isNew ?? '0') === '2';
      const now = new Date(Date.now() + new Date().getTimezoneOffset() * 60000 + 8 * 3600000);
      const dayOfMonth = now.getDate();
      const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const maxPossibleAddDays = daysInMonth - dayOfMonth + 1;
      const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      const remHours = Math.max(0, (endOfMonth.getTime() - now.getTime()) / 3600000);

      const getChipBadge = (key) => {
        if (this.quickCounts[key] !== undefined) return String(this.quickCounts[key]);
        if (key === 'all') return String(this.allTotalCount || this.totalCount || 0);
        if (key === 'living' && !hasTopFilter && this.livingMap instanceof Map) {
          return String(this.livingMap.size);
        }
        if (key === 'policy_ok' && isOnlyOldFilter && dayOfMonth < 20) return '0';
        if (key === 'policy_impossible' && isOnlyOldFilter && maxPossibleAddDays >= 20 && remHours >= 80) return '0';
        if (key === 'suggest_report' && !hasTopFilter && this.supportMap instanceof Map) {
          let cnt = 0;
          for (const sup of this.supportMap.values()) {
            if (sup && sup.reportSuggest === '建议提报') cnt += 1;
          }
          return String(cnt);
        }
        return '全量';
      };

      const chipsHtml = defs
        .map((d) => {
          const badge = getChipBadge(d.key);
          return `<button type="button" class="gah-qfilter-btn ${
            this.quickFilter === d.key ? 'active' : ''
          }" data-qfilter="${d.key}">${escapeHtml(d.label)}<span class="gah-qfilter-cnt">${escapeHtml(
            badge
          )}</span></button>`;
        })
        .join('');
      const p26Hint = this.policy26Month ? ` ｜ 26年任务口径 ${this.policy26Month}` : '';
      this.els.quickBar.innerHTML = `<span class="gah-qbar-label">全量巡检：</span><div class="gah-qbar-chips">${chipsHtml}</div><span class="gah-qbar-hint">支持跨页全量筛选，停顿0.35s或点击指标在右下角看明细${escapeHtml(
        p26Hint
      )}</span>`;
    }

    renderSupportCell(row) {
      if (Number(row.is_new) !== 1) {
        return '<span class="gah-tag gah-tag-old">老主播</span>';
      }

      const uidKey = String(row.uid);
      const sup = this.supportMap.get(uidKey) || null;
      const rawP26 = this.policy26Map.get(uidKey) || null;
      const p26 = rawP26 && rawP26.status !== 'finished' ? rawP26 : null;
      if (!sup && !p26) {
        return '<span class="gah-tag gah-tag-new">新主播</span>';
      }

      const badgeLabel = '新主播';
      const jumpUrl = sup
        ? `https://live.bilibili.com/galaxy/center/anchoradmin/support?search_by=uid&search_keyword=${encodeURIComponent(
            row.uid
          )}&gah_clear_date=1`
        : 'https://live.bilibili.com/galaxy/v3/center/task/task26';

      const gradeHtml = sup ? `<span class="gah-support-grade">${escapeHtml(sup.gradeResult)}</span>` : '';
      const stageShort = p26
        ? p26.stageLabel.replace('完成', '').replace('(高粉)', '高')
        : '';
      const stageCls = p26
        ? p26.stageCode > 0
          ? 'ok'
          : p26.status === 'ongoing'
            ? 'info'
            : 'muted'
        : 'muted';
      const stagePillHtml = p26
        ? `<span class="gah-mini-pill ${stageCls}">${escapeHtml(stageShort)}</span>`
        : '';
      const rebornHtml =
        p26 && p26.isReborn ? '<span class="gah-mini-pill warn">转生</span>' : '';

      const line2 = sup ? sup.periodText : p26.periodLabel;
      const line3 =
        p26 && p26.status === 'ongoing'
          ? `${p26.validDays}天 · ${p26.validLiveHours}h · ¥${p26.revenueCoin}`
          : p26 && p26.status === 'not_live'
            ? '26任务:暂未开播'
            : '';

      return `
        <div class="gah-support-cell" data-support-uid="${escapeHtml(row.uid)}">
          <a class="gah-support-link" href="${escapeHtml(jumpUrl)}" target="_blank" rel="noopener" title="${
            sup ? '点击跳转新主播扶持管理' : '点击跳转26年任务政策'
          }">
            <div class="gah-support-top">
              <span class="gah-tag gah-tag-new">${badgeLabel}</span>
              ${gradeHtml}
              ${stagePillHtml}
              ${rebornHtml}
            </div>
            <div class="gah-subtext gah-support-period">${escapeHtml(line2)}</div>
          </a>
          ${
            line3
              ? `<a class="gah-subtext gah-mono gah-task26-link" href="https://live.bilibili.com/galaxy/v3/center/task/task26" target="_blank" rel="noopener" title="点击跳转26年任务政策">${escapeHtml(
                  line3
                )} ↗</a>`
              : ''
          }
        </div>
      `;
    }

    renderPolicy26Section(p26) {
      if (!p26) return '';
      const statusPill = `<span class="gah-mini-pill ${
        p26.status === 'ongoing' ? 'info' : p26.status === 'finished' ? 'ok' : 'muted'
      }">${escapeHtml(p26.statusLabel)}</span>`;
      const kv = [
        ['当前周期', p26.periodLabel],
        ['任务阶段', p26.stageLabel],
        ['任务开始日', p26.taskStartDate],
        ['周期起止', p26.scheduleStartDate !== '-' ? `${p26.scheduleStartDate} ~ ${p26.scheduleEndDate}` : '-'],
        ['周期有效天', `${p26.validDays}天`],
        ['周期有效时长', `${p26.validLiveHours}小时`],
        ['周期流水', `${p26.revenueCoin}元`],
        ['背包 / 聊天室', `${p26.backpackCoin} / ${p26.chatCoin}元`],
        ['是否高粉新主播', p26.isHighFans ? `是 (${formatNumber(p26.fans)}粉)` : '否'],
        ['转生 / 申诉', p26.isReborn ? `是 (${p26.rebornStateLabel})` : '否']
      ];

      let schedHtml = '';
      if (Array.isArray(p26.finishedSchedules) && p26.finishedSchedules.length > 0) {
        schedHtml = `
          <div class="gah-sp-section-title">历史完成周期明细</div>
          <div class="gah-sp-mini-list">
            ${p26.finishedSchedules
              .map(
                (s) => `<div class="gah-sp-mini-item">
                  <span>第${s.schedule}周期</span>
                  <span>${escapeHtml(s.stageLabel)}</span>
                  <span>${s.validDays}天/${s.validLiveHours}h</span>
                  <span>¥${escapeHtml(s.revenueCoin)}</span>
                </div>`
              )
              .join('')}
          </div>
        `;
      }

      return `
        <div class="gah-trend-box">
          <div class="gah-trend-head">
            <span class="gah-trend-title">26年新主播周期任务（${escapeHtml(p26.monthLabel || p26.month)}）</span>
            ${statusPill}
          </div>
          <div class="gah-sp-grid">
            ${kv
              .map(
                ([k, v]) => `<div class="gah-sp-row">
                  <span class="gah-sp-k">${escapeHtml(k)}</span>
                  <span class="gah-sp-v">${escapeHtml(v)}</span>
                </div>`
              )
              .join('')}
          </div>
          ${schedHtml}
        </div>
      `;
    }

    showSupportPopover(uid, anchorEl) {
      const uidKey = String(uid);
      const sup = this.supportMap.get(uidKey) || null;
      const p26 = this.policy26Map.get(uidKey) || null;
      const pop = this.els.supportPopover;
      if ((!sup && !p26) || !pop || !anchorEl) {
        this.hideSupportPopover(true);
        return;
      }

      clearTimeout(this._supportHideTimer);
      const popToken = ++this._popoverToken;
      let supportHtml = '';
      let hasQualityModel = false;

      if (sup) {
        const levelText =
          sup.firstMonth !== '-' ? `${sup.levelStatus} (${sup.firstMonth})` : sup.levelStatus;
        const detailText =
          sup.supportDetailLines.length > 0 ? sup.supportDetailLines.join(' / ') : '-';

        const rows = [
          ['评级状态', sup.gradeStatus],
          ['评级策略', sup.gradeStrategy],
          ['评级诊断', sup.diagBand],
          ['首周期前7天最高', sup.firstPeriodMaxScore],
          ['优质申报建议', sup.reportSuggest],
          ['优质申报状态', sup.qualityReportStatus],
          ['优质申报结果', sup.qualityReportResult],
          ['流量策略', sup.flowStrategy],
          ['流量扶持', sup.supportStatus],
          ['新主播启航计划', levelText],
          ['入会时间', sup.entryTime]
        ];

        hasQualityModel =
          sup.gradeStrategy === '优质模型' || String(sup.gradeResult || '').endsWith('分');

        supportHtml = `
          <div class="gah-sp-grid">
            ${rows
              .map(
                ([k, v]) => `
                  <div class="gah-sp-row">
                    <span class="gah-sp-k">${escapeHtml(k)}</span>
                    <span class="gah-sp-v">${escapeHtml(v)}</span>
                  </div>
                `
              )
              .join('')}
            <div class="gah-sp-row gah-sp-row-full">
              <span class="gah-sp-k">扶持周期</span>
              <span class="gah-sp-v">${escapeHtml(detailText)}</span>
            </div>
          </div>
          ${
            hasQualityModel
              ? '<div id="gah-sp-qhist" class="gah-trend-box"><div class="gah-sp-mini-muted">正在加载近7天评级趋势...</div></div>'
              : ''
          }
        `;
      }

      const p26Html = this.renderPolicy26Section(p26);
      const footerNote =
        sup && p26
          ? '点击上方扶持/评级进扶持管理 · 点击26任务数据行进政策页'
          : sup
            ? '点击单元格跳转至新主播扶持管理 ↗'
            : '点击单元格跳转至26年任务政策 ↗';

      const rowObj = this.rows.find((r) => String(r.uid) === uidKey) || null;
      const streamerName = rowObj?.uname || '';
      pop.classList.toggle('gah-popover-wide', Boolean(hasQualityModel || p26));
      pop.classList.toggle('gah-popover-compact', Boolean(sup && p26));
      pop.innerHTML = `
        ${this.buildPopoverHeader(
          sup && p26 ? '新主播扶持与26年周期任务' : sup ? '近3月新主播扶持详情' : '26年新主播周期任务',
          sup ? sup.supportStatus : p26.statusLabel,
          streamerName
        )}
        ${supportHtml}
        ${p26Html}
        <div class="gah-sp-footer">${escapeHtml(footerNote)}</div>
      `;

      this.positionPopover(anchorEl, false);

      if (hasQualityModel && this.api.fetchQualityModelHistory) {
        this.api
          .fetchQualityModelHistory(uid, 7)
          .then((hist) => {
            if (popToken !== this._popoverToken || pop.classList.contains('hidden')) return;
            const box = pop.querySelector('#gah-sp-qhist');
            if (!box) return;
            box.innerHTML = this.renderQualityHistorySection(hist);
            this.positionPopover(anchorEl, false);
          })
          .catch(() => {
            if (popToken !== this._popoverToken || pop.classList.contains('hidden')) return;
            const box = pop.querySelector('#gah-sp-qhist');
            if (box) box.innerHTML = '<div class="gah-sp-mini-muted">近7天评级趋势暂不可用</div>';
          });
      }
    }

    setActiveHoverEl(el) {
      if (this._activeHoverEl && this._activeHoverEl !== el) {
        this._activeHoverEl.classList.remove('gah-hover-active');
      }
      this._activeHoverEl = el || null;
      if (this._activeHoverEl) {
        this._activeHoverEl.classList.add('gah-hover-active');
      }
    }

    buildPopoverHeader(title, badge, streamerName = '') {
      return `
        <div class="gah-sp-header">
          <div class="gah-sp-header-left">
            ${streamerName ? `<span class="gah-sp-streamer">${escapeHtml(streamerName)}</span>` : ''}
            <span>${escapeHtml(title)}</span>
          </div>
          <div class="gah-sp-header-right">
            ${badge ? `<span class="gah-sp-badge">${escapeHtml(badge)}</span>` : ''}
            <button type="button" class="gah-sp-icon-btn ${
              this._popoverPinned ? 'active' : ''
            }" data-pop-pin="1" title="${
              this._popoverPinned ? '取消固定（恢复自动隐藏）' : '固定窗口（方便移入查看或复制）'
            }">📌</button>
            <button type="button" class="gah-sp-icon-btn" data-pop-close="1" title="关闭 (Esc)">✕</button>
          </div>
        </div>
      `;
    }

    positionPopover(anchorEl, _preferRight = false) {
      const pop = this.els.supportPopover;
      if (!pop || !anchorEl) return;
      pop.style.left = '';
      pop.style.top = '';
      pop.style.visibility = '';
      pop.classList.toggle('is-pinned', this._popoverPinned);
      pop.classList.remove('hidden');
      this.setActiveHoverEl(anchorEl);
    }

    showDetailPopover(type, idx, anchorEl) {
      const row = Number.isInteger(idx) ? this.rows[idx] : null;
      const pop = this.els.supportPopover;
      if (!row || !pop || !anchorEl) {
        this.hideSupportPopover(true);
        return;
      }

      clearTimeout(this._supportHideTimer);
      this._popoverToken += 1;
      const e = row._enriched || null;
      let title = '';
      let badge = '';
      let kvRows = [];
      let fullRow = null;
      let extraHtml = '';
      let isWide = false;
      let preferRight = false;

      if (type === 'anchor') {
        preferRight = true;
        title = `${row.uname || '-'} · 主播档案`;
        badge = Number(row.is_stop_live) === 1 ? '已停播' : '活跃';
        const room = e?.roomInfo;
        kvRows = [
          ['入会时长', row.entry_duration || '-'],
          ['星级', row.top_star_level || '-'],
          ['直播间等级', room?.liveLevel != null ? `Lv.${room.liveLevel}` : '-'],
          ['停播状态', Number(row.is_stop_live) === 1 ? '停播' : '正常开播']
        ];
        if (room?.tags) {
          fullRow = ['直播间标签', room.tags];
        }
      } else if (type === 'coin') {
        isWide = true;
        title = '流水构成明细与月度目标';
        badge = `${formatMoney(row.break_coin)}元`;
        kvRows = [
          ['折前总流水', `${formatMoney(row.break_coin)}元`],
          ['有效流水', `${formatMoney(row.total_coin)}元`],
          ['主播分成收益', `${formatMoney(row.income)}元`],
          ['自提分成收益', `${formatMoney(row.self_withdraw_income)}元`],
          ['PK 场次', row.pk_count != null ? `${formatNumber(row.pk_count)}场` : '-'],
          ['PK 流水', `${formatMoney(row.pk_coin)}元`],
          ['星云流水', `${formatMoney(row.nebula_total_coin)}元`],
          ['语音连麦流水', `${formatMoney(row.multi_voice_guest_coin)}元`]
        ];
        if (e?.monthlyPolicy && (e.monthlyPolicy.hasRevenueData ?? e.monthlyPolicy.hasData)) {
          const mp = e.monthlyPolicy;
          const barsHtml = mp.revenueTiers
            .map((rt) => {
              const cls = rt.achieved ? 'ok' : rt.pct >= 70 ? 'warn' : '';
              const statusText = rt.achieved
                ? `已达标 ✓（${rt.pct}%）`
                : `差 ${formatMoney(rt.gap)}元（${rt.pct}%）`;
              return `
                <div class="gah-bar-row">
                  <div class="gah-bar-meta">
                    <span>${escapeHtml(rt.label)} 档位</span>
                    <span class="gah-mini-pill ${rt.achieved ? 'ok' : 'info'}">${escapeHtml(statusText)}</span>
                  </div>
                  <div class="gah-bar-track"><div class="gah-bar-fill ${cls}" style="width:${rt.pct}%"></div></div>
                </div>
              `;
            })
            .join('');
          extraHtml += `
            <div class="gah-trend-box">
              <div class="gah-trend-head">
                <span class="gah-trend-title">自然月（${escapeHtml(mp.monthLabel)}）流水达标进度</span>
                <span class="gah-sp-badge">本月 ¥${formatMoney(mp.curCoin)}</span>
              </div>
              <div class="gah-bar-list">${barsHtml}</div>
            </div>
          `;
        }
        if (e && Array.isArray(e.dailyTrends)) {
          const pts = e.dailyTrends.map((d) => ({ label: d.label, value: d.income }));
          const cur7 = pts.slice(-7).reduce((s, p) => s + p.value, 0);
          extraHtml += this.renderTrendChartHtml(pts, {
            title: '近14天每日收益趋势',
            unit: '元',
            color: '#1863ff',
            showWow: true,
            summaryText: `近7天合计 ${formatMoney(cur7)}元`
          });
        }
      } else if (type === 'live') {
        isWide = true;
        const isNewDuration = Boolean(e?.monthlyPolicy?.isNew ?? Number(row.is_new) === 1);
        title = isNewDuration ? '开播与互动明细及新主播时长要求' : '开播与互动明细及月度时长档';
        badge = row.valid_live_day || '-';
        kvRows = [
          ['有效开播时长', row.valid_live_time || '-'],
          ['总开播时长', row.live_time || '-'],
          ['最高在线 PCU', formatNumber(row.pcu)],
          ['平均在线 ACU', formatNumber(row.acu)],
          ['观看人次', formatNumber(row.watch_pv)],
          ['有效观看总时长', row.valid_watch_time || '-'],
          ['人均有效观看', row.avg_valid_watch_time || '-'],
          ['周期弹幕数', formatNumber(row.dm_num)],
          ['周期违规次数', row.penalty_count != null ? `${formatNumber(row.penalty_count)}次` : '-'],
          ['历史最高直播分', row.max_live_score || '-']
        ];
        if (e?.monthlyPolicy && (e.monthlyPolicy.hasDurationData ?? e.monthlyPolicy.hasData)) {
          const mp = e.monthlyPolicy;
          const tierRowsHtml = mp.durationTiers
            .map((dt) => {
              const pillCls =
                dt.status === 'achieved'
                  ? 'ok'
                  : dt.status === 'ok'
                    ? 'info'
                    : dt.status === 'intense'
                      ? 'warn'
                      : dt.status === 'not_started'
                        ? 'muted'
                        : 'danger';
              const gapParts = [];
              if (dt.needDays > 0) gapParts.push(`差${dt.needDays}天`);
              if (dt.needHours > 0) gapParts.push(`差${dt.needHours}h`);
              const gapLabel = dt.achieved
                ? '已达标 ✓'
                : dt.status === 'not_started'
                  ? '待首播'
                  : gapParts.join(' · ');
              const feasLabel = dt.achieved
                ? '已达成'
                : dt.status === 'not_started'
                  ? dt.reason
                  : dt.canAchieve
                    ? dt.status === 'intense'
                      ? `冲刺(${dt.reason})`
                      : `可实现(${dt.reason})`
                    : `不可实现(${dt.reason})`;
              return `
                <div class="gah-tier-row">
                  <span class="gah-tier-name">${escapeHtml(dt.label)}</span>
                  <span class="gah-tier-gap">${escapeHtml(gapLabel)}</span>
                  <span class="gah-mini-pill ${pillCls}">${escapeHtml(feasLabel)}</span>
                </div>
              `;
            })
            .join('');
          let durationSectionTitle = `自然月（${mp.monthLabel}）老主播三档达标评估 · 本月已播 ${mp.curDays}天/${mp.curHours}h`;
          let durationBadge = `最多可再播${mp.maxAddDays}天`;
          if (mp.isNew && mp.policyScope === 'new_cycle') {
            durationSectionTitle = mp.cycleNotStarted
              ? '新主播周期任务（暂未开播）· 要求 20天80h'
              : `新主播周期（${mp.periodLabel}${mp.cycleRangeShort ? ` · ${mp.cycleRangeShort}` : ''}）· 已播 ${mp.curDays}天/${mp.curHours}h`;
            durationBadge = mp.cycleNotStarted ? '首播起算30天' : `本周期可再播${mp.maxAddDays}天`;
          } else if (mp.isNew) {
            durationSectionTitle = `自然月（${mp.monthLabel}）新主播时长兜底(20天80h) · 本月已播 ${mp.curDays}天/${mp.curHours}h`;
          }
          extraHtml += `
            <div class="gah-trend-box">
              <div class="gah-trend-head">
                <span class="gah-trend-title">${escapeHtml(durationSectionTitle)}</span>
                <span class="gah-sp-badge">${escapeHtml(durationBadge)}</span>
              </div>
              <div class="gah-tier-list">${tierRowsHtml}</div>
            </div>
          `;
        }
        if (e && Array.isArray(e.dailyTrends)) {
          const pts = e.dailyTrends.map((d) => ({ label: d.label, value: d.liveHours }));
          const cur7H = pts.slice(-7).reduce((s, p) => s + p.value, 0);
          const cur7Dm = e.dailyTrends.slice(-7).reduce((s, d) => s + d.dmNum, 0);
          extraHtml += this.renderTrendChartHtml(pts, {
            title: '近14天每日开播时长趋势',
            unit: 'h',
            color: '#17c964',
            showWow: true,
            summaryText: `近7天 ${cur7H.toFixed(1)}h · 弹幕${formatNumber(cur7Dm)}`
          });
        }
      } else if (type === 'fans') {
        isWide = true;
        title = '粉丝与内容动态（当前统计周期）';
        badge = `${formatNumber(row.fans_num)} 粉`;
        kvRows = [
          ['周期涨粉数', formatNumber(row.new_follower)],
          ['动态发布数', formatNumber(row.moment_num)],
          ['投稿总数', formatNumber(row.post_num)],
          ['有效投稿数', formatNumber(row.valid_post_num)],
          ['有效播放量', row.valid_post_vv || '-'],
          ['月有效播放量', row.valid_post_vv_month || '-']
        ];
        if (e && Array.isArray(e.dailyTrends)) {
          const pts = e.dailyTrends.map((d) => ({ label: d.label, value: d.newFans }));
          const cur7Fans = pts.slice(-7).reduce((s, p) => s + p.value, 0);
          const cur7Fc = e.dailyTrends.slice(-7).reduce((s, d) => s + d.fcGroup, 0);
          extraHtml = this.renderTrendChartHtml(pts, {
            title: '近14天每日涨粉趋势（按日汇总）',
            unit: '粉',
            color: '#17c964',
            allowNegative: true,
            showWow: true,
            summaryText: `近7天净涨 ${cur7Fans >= 0 ? '+' : ''}${cur7Fans} · 粉丝团+${cur7Fc}`
          });
        }
      } else if (type === 'staff') {
        title = '经纪人归属明细';
        badge = row.staff_uname || '-';
        kvRows = [
          ['运营经纪人', row.staff_uname || '-'],
          ['运营经纪人 UID', row.staff_uid ? String(row.staff_uid) : '-'],
          ['招募经纪人', row.recruit_staff_uname || '-'],
          ['招募经纪人 UID', row.recruit_staff_uid ? String(row.recruit_staff_uid) : '-']
        ];
      } else if (type === 'session_income') {
        if (!e) {
          this.hideSupportPopover(true);
          return;
        }
        isWide = true;
        title = '最近合格场次(>1h) · 单场流水';
        const incomeSession = e.chosenIncomeSession || e.chosenSession || null;
        const incomeBase = e.chosenIncomeDetail?.base || e.chosenDetail?.base || null;
        const incomeDur = e.sessionIncomeDurationSec ?? e.sessionDurationSec ?? 0;
        const incomeStart = e.sessionIncomeStartTime || e.sessionStartTime || '';
        if (e.noRecentSession) {
          badge = '无开播';
          extraHtml = '<div class="gah-sp-mini-muted" style="padding:4px 0;">近30天内暂无开播记录</div>';
        } else {
          badge = incomeDur > 0 ? formatDurationHM(incomeDur) : e.noQualifiedSession ? '无>1h场次' : '-';
          if (incomeSession && incomeBase) {
            const incomeTimeText = incomeStart
              ? `${this.api.shortDateTime(incomeStart)}${!incomeSession.end_time ? '（直播中）' : ''}`
              : '-';
            kvRows = [
              ['场次开始时间', incomeTimeText],
              ['场次时长', formatDurationHM(incomeDur)],
              ['单场流水', incomeBase.income != null ? `${formatMoney(incomeBase.income)}元` : '-'],
              ['主播收益', incomeBase.revenue != null ? `${formatMoney(incomeBase.revenue)}元` : '-']
            ];
            if (
              e.latestBase &&
              e.latestQualifiedItem?.live_key !== incomeSession?.live_key &&
              typeof e.latestBase.income === 'number'
            ) {
              fullRow = [
                `最新>1h场(${this.api.shortDateTime(e.latestQualifiedItem?.start_time || '')})实时流水`,
                `${formatMoney(e.latestBase.income)}元（结算数据T+1更新）`
              ];
            }
          } else {
            extraHtml = '<div class="gah-sp-mini-muted" style="padding:4px 0;">近30天暂无大于1小时的开播场次</div>';
          }

          if (Array.isArray(e.qualifiedTrend) && e.qualifiedTrend.length >= 2) {
            const qPts = e.qualifiedTrend.map((s) => ({ label: s.label, value: s.income }));
            const maxInc = Math.max(...qPts.map((p) => p.value));
            extraHtml += this.renderTrendChartHtml(qPts, {
              title: `近${qPts.length}场合格场次(>1h)流水走势`,
              unit: '元',
              color: '#1863ff',
              showWow: false,
              summaryText: `峰值 ${formatMoney(maxInc)}元`
            });
          }

          if (Array.isArray(e.recentSessions) && e.recentSessions.length > 0) {
            const listHtml = e.recentSessions
              .map((s) => {
                const isShort = s.durationSec <= 3600;
                const timeText = `${this.api.shortDateTime(s.startTime)}${!s.endTime ? '·播中' : ''}`;
                const durText = `${formatDurationHM(s.durationSec)}${isShort ? '(≤1h)' : ''}`;
                const incText = s.totalIncome ? `${s.totalIncome}元` : '待出';
                return `<div class="gah-sp-mini-item cols-3 ${isShort ? 'gah-sp-mini-muted' : ''}">
                  <span>${escapeHtml(timeText)}</span>
                  <span>${escapeHtml(durText)}</span>
                  <span>${escapeHtml(incText)}</span>
                </div>`;
              })
              .join('');
            extraHtml += `
              <div class="gah-sp-section-title">近30天最近5场流水明细</div>
              <div class="gah-sp-mini-list">${listHtml}</div>
            `;
          }
        }
      } else if (type === 'session_pay' || type === 'session_ctr') {
        if (!e) {
          this.hideSupportPopover(true);
          return;
        }
        isWide = true;
        const isPay = type === 'session_pay';
        if (!isPay) preferRight = true;
        title = isPay ? '最近合格场次(>1h) · 付费与互动' : '最近合格场次(>1h) · 封面推荐CTR';
        const paySession = e.chosenPaySession || e.chosenSession || null;
        const payBase = e.chosenPayDetail?.base || e.chosenDetail?.base || null;
        const payIsReady = e.sessionPayIsReady ?? e.sessionIsReady;
        const ctrSession = e.chosenCtrSession || e.chosenSession || null;
        const ctrBase = e.chosenCtrDetail?.base || payBase;
        const hasTargetSession = isPay ? Boolean(paySession && payBase) : Boolean(ctrSession && ctrBase);
        if (e.noRecentSession) {
          badge = '无开播';
          extraHtml = '<div class="gah-sp-mini-muted" style="padding:4px 0;">近30天内暂无开播记录</div>';
        } else if (!hasTargetSession) {
          badge = '无>1h场次';
          extraHtml = '<div class="gah-sp-mini-muted" style="padding:4px 0;">近30天暂无大于1小时的开播场次</div>';
        } else if (isPay) {
          badge = e.sessionPayCount != null ? `${formatNumber(e.sessionPayCount)} 人付费` : '待更新';
          const arppu =
            e.sessionPayCount > 0 && payBase.income != null
              ? `${formatMoney(payBase.income / e.sessionPayCount)}元`
              : '-';
          const payStartTime = e.sessionPayStartTime || e.sessionStartTime || '';
          const payTimeText = payStartTime
            ? `${this.api.shortDateTime(payStartTime)}${paySession && !paySession.end_time ? '（直播中）' : ''}`
            : '-';
          kvRows = [
            ['单场付费人数', e.sessionPayCount != null ? formatNumber(e.sessionPayCount) : '待更新'],
            ['付费率', payIsReady && payBase.pay_rate != null ? `${payBase.pay_rate}%` : '-'],
            ['单场客单价', arppu],
            ['单场涨粉', payBase.new_fans_count != null ? formatNumber(payBase.new_fans_count) : '-'],
            ['进房人数 / 人次', `${formatNumber(payBase.enter_count)} / ${formatNumber(payBase.enter_pv)}`],
            ['1分有效观看', formatNumber(payBase.one_min_enter_watch_count)],
            ['弹幕人数 / 条数', `${formatNumber(payBase.danmu_count)} / ${formatNumber(payBase.danmu_num)}`],
            ['对应场次时间', payTimeText]
          ];
          if (Array.isArray(e.qualifiedSessionRefs) && e.qualifiedSessionRefs.length > 0) {
            extraHtml =
              '<div id="gah-sp-sess-hist" class="gah-trend-box"><div class="gah-sp-mini-muted">正在加载近5场合格场次付费趋势...</div></div>';
          }
        } else {
          badge = e.sessionCtr != null && e.sessionCtr !== '' ? `${e.sessionCtr}%` : '-';
          const ctrStartTime = e.sessionCtrStartTime || e.sessionStartTime || '';
          const ctrTimeText = ctrStartTime
            ? `${this.api.shortDateTime(ctrStartTime)}${ctrSession && !ctrSession.end_time ? '（直播中）' : ''}`
            : '-';
          kvRows = [
            ['首页推荐 CTR', e.sessionCtr != null && e.sessionCtr !== '' ? `${e.sessionCtr}%` : '-'],
            ['首页曝光 PV', e.sessionShowPv != null ? formatNumber(e.sessionShowPv) : '-'],
            ['首页点击 PV', e.sessionClickPv != null ? formatNumber(e.sessionClickPv) : '-'],
            ['对应场次时间', ctrTimeText]
          ];
          if (Array.isArray(e.qualifiedSessionRefs) && e.qualifiedSessionRefs.length > 0) {
            extraHtml =
              '<div id="gah-sp-sess-hist" class="gah-trend-box"><div class="gah-sp-mini-muted">正在加载近5场合格场次CTR趋势...</div></div>';
          }
        }
      } else {
        this.hideSupportPopover(true);
        return;
      }

      pop.classList.toggle('gah-popover-wide', isWide);
      pop.classList.remove('gah-popover-compact');
      const gridHtml =
        kvRows.length > 0 || fullRow
          ? `<div class="gah-sp-grid">
              ${kvRows
                .map(
                  ([k, v]) => `
                    <div class="gah-sp-row">
                      <span class="gah-sp-k">${escapeHtml(k)}</span>
                      <span class="gah-sp-v">${escapeHtml(v)}</span>
                    </div>
                  `
                )
                .join('')}
              ${
                fullRow
                  ? `<div class="gah-sp-row gah-sp-row-full">
                      <span class="gah-sp-k">${escapeHtml(fullRow[0])}</span>
                      <span class="gah-sp-v">${escapeHtml(fullRow[1])}</span>
                    </div>`
                  : ''
              }
            </div>`
          : '';

      pop.innerHTML = `
        ${this.buildPopoverHeader(title, badge, type === 'anchor' ? '' : row.uname || '')}
        ${gridHtml}
        ${extraHtml}
      `;

      this.positionPopover(anchorEl, preferRight);

      if (
        (type === 'session_pay' || type === 'session_ctr') &&
        e &&
        Array.isArray(e.qualifiedSessionRefs) &&
        e.qualifiedSessionRefs.length > 0 &&
        this.api.fetchQualifiedSessionHistory
      ) {
        const popToken = this._popoverToken;
        this.api
          .fetchQualifiedSessionHistory(row.uid, e.qualifiedSessionRefs)
          .then((hist) => {
            if (popToken !== this._popoverToken || pop.classList.contains('hidden')) return;
            const box = pop.querySelector('#gah-sp-sess-hist');
            if (!box) return;
            box.innerHTML =
              type === 'session_pay'
                ? this.renderSessionPayHistory(hist)
                : this.renderSessionCtrHistory(hist);
            this.positionPopover(anchorEl, preferRight);
          })
          .catch(() => {
            if (popToken !== this._popoverToken || pop.classList.contains('hidden')) return;
            const box = pop.querySelector('#gah-sp-sess-hist');
            if (box) box.innerHTML = '<div class="gah-sp-mini-muted">近期场次趋势暂不可用</div>';
          });
      }
    }

    renderSessionPayHistory(hist) {
      if (!Array.isArray(hist) || hist.length === 0) {
        return '<div class="gah-sp-mini-muted">暂无合格场次付费趋势</div>';
      }
      const readyItems = hist.filter((h) => h.payCount != null);
      const chartHtml =
        readyItems.length >= 2
          ? this.renderTrendChartHtml(
              readyItems.map((h) => ({ label: h.label, value: h.payCount })),
              {
                title: `近${readyItems.length}场已产出(>1h)付费人数走势`,
                unit: '人',
                color: '#17c964',
                showWow: false,
                summaryText: `最高 ${Math.max(...readyItems.map((h) => h.payCount))}人`
              }
            )
          : '';
      const listHtml = [...hist]
        .reverse()
        .map((h) => {
          const payText = h.payCount != null ? `${formatNumber(h.payCount)}人` : '待产出';
          const rateText = h.payRate != null ? `${h.payRate}%` : '-';
          const enterText = h.enterCount != null ? `进房${formatNumber(h.enterCount)}` : '-';
          return `<div class="gah-sp-mini-item ${h.payCount == null ? 'gah-sp-mini-muted' : ''}">
            <span>${escapeHtml(this.api.shortDateTime(h.startTime))}</span>
            <span>${escapeHtml(payText)}</span>
            <span>率 ${escapeHtml(rateText)}</span>
            <span>${escapeHtml(enterText)}</span>
          </div>`;
        })
        .join('');
      return `${chartHtml}<div class="gah-sp-section-title">近${hist.length}场合格场次付费明细</div><div class="gah-sp-mini-list">${listHtml}</div>`;
    }

    renderSessionCtrHistory(hist) {
      if (!Array.isArray(hist) || hist.length === 0) {
        return '<div class="gah-sp-mini-muted">暂无合格场次CTR趋势</div>';
      }
      const ctrItems = hist.filter((h) => h.ctr != null);
      const chartHtml =
        ctrItems.length >= 2
          ? this.renderTrendChartHtml(
              ctrItems.map((h) => ({ label: h.label, value: h.ctr })),
              {
                title: `近${ctrItems.length}场合格场次(>1h)CTR走势`,
                unit: '%',
                color: '#1863ff',
                showWow: false,
                summaryText: `峰值 ${Math.max(...ctrItems.map((h) => h.ctr)).toFixed(2)}%`
              }
            )
          : '';
      const listHtml = [...hist]
        .reverse()
        .map((h) => {
          const ctrText = h.ctr != null ? `${h.ctr}%` : '-';
          const showText = h.showPv != null ? `曝${formatNumber(h.showPv)}` : '-';
          const clickText = h.clickPv != null ? `点${formatNumber(h.clickPv)}` : '-';
          return `<div class="gah-sp-mini-item">
            <span>${escapeHtml(this.api.shortDateTime(h.startTime))}</span>
            <span>CTR ${escapeHtml(ctrText)}</span>
            <span>${escapeHtml(showText)}</span>
            <span>${escapeHtml(clickText)}</span>
          </div>`;
        })
        .join('');
      return `${chartHtml}<div class="gah-sp-section-title">近${hist.length}场合格场次推荐CTR明细</div><div class="gah-sp-mini-list">${listHtml}</div>`;
    }

    showMediaPreview(anchorEl) {
      const box = this.els.mediaPreview;
      if (!box || !anchorEl) return;
      const src = anchorEl.dataset.mediaPreview;
      const kind = anchorEl.dataset.mediaKind || 'cover';
      const caption = anchorEl.dataset.mediaCaption || '';
      if (!src) return;

      box.className = `gah-media-preview ${kind === 'avatar' ? 'is-avatar' : 'is-cover'}`;
      box.innerHTML = `<img src="${escapeHtml(src)}" alt="" />${
        caption ? `<div class="gah-media-caption">${escapeHtml(caption)}</div>` : ''
      }`;
      box.style.visibility = 'hidden';
      box.classList.remove('hidden');

      const rect = anchorEl.getBoundingClientRect();
      const boxRect = box.getBoundingClientRect();
      let left = rect.right + 12;
      if (left + boxRect.width > window.innerWidth - 8) {
        left = Math.max(8, rect.left - boxRect.width - 12);
      }
      let top = rect.top + rect.height / 2 - boxRect.height / 2;
      top = Math.min(Math.max(8, top), Math.max(8, window.innerHeight - boxRect.height - 8));

      box.style.left = `${Math.round(left)}px`;
      box.style.top = `${Math.round(top)}px`;
      box.style.visibility = '';
    }

    hideMediaPreview() {
      const box = this.els.mediaPreview;
      if (box) box.classList.add('hidden');
    }

    renderTrendChartHtml(points, options = {}) {
      const {
        title = '近期趋势',
        unit = '',
        color = '#1863ff',
        allowNegative = false,
        showWow = true,
        summaryText = ''
      } = options;

      if (!Array.isArray(points) || points.length === 0) {
        return `<div class="gah-trend-box"><div class="gah-sp-mini-muted">暂无趋势数据</div></div>`;
      }

      const values = points.map((p) => (Number.isFinite(Number(p.value)) ? Number(p.value) : 0));
      let deltaBadge = '';
      if (showWow && values.length >= 14) {
        const prev7 = values.slice(0, 7).reduce((a, b) => a + b, 0);
        const cur7 = values.slice(7, 14).reduce((a, b) => a + b, 0);
        if (prev7 > 0) {
          const pct = ((cur7 - prev7) / prev7) * 100;
          if (pct > 0.5) {
            deltaBadge = `<span class="gah-trend-delta up">7日环比 ▲+${pct.toFixed(1)}%</span>`;
          } else if (pct < -0.5) {
            deltaBadge = `<span class="gah-trend-delta down">7日环比 ▼${pct.toFixed(1)}%</span>`;
          } else {
            deltaBadge = `<span class="gah-trend-delta flat">7日环比 持平</span>`;
          }
        } else if (cur7 > 0) {
          deltaBadge = `<span class="gah-trend-delta up">近7天新增</span>`;
        } else {
          deltaBadge = `<span class="gah-trend-delta flat">近7天 0${escapeHtml(unit)}</span>`;
        }
      }

      const W = 320;
      const H = 62;
      const padX = 6;
      const padY = 7;
      const usableW = W - padX * 2;
      const usableH = H - padY * 2;
      const n = points.length;

      let svgBody = '';
      if (allowNegative) {
        const maxAbs = Math.max(1, ...values.map((v) => Math.abs(v)));
        const zeroY = padY + usableH / 2;
        const maxBarH = usableH / 2 - 2;
        const slotW = usableW / Math.max(1, n);
        const barW = Math.max(4, Math.min(18, Math.floor(slotW - 4)));

        svgBody = `<line x1="${padX}" y1="${zeroY}" x2="${W - padX}" y2="${zeroY}" stroke="#dcdfe6" stroke-width="1" stroke-dasharray="2 2" />`;
        svgBody += points
          .map((p, i) => {
            const v = values[i];
            const h = v === 0 ? 2 : Math.max(3, Math.round((Math.abs(v) / maxAbs) * maxBarH));
            const x = Math.round((padX + i * slotW + (slotW - barW) / 2) * 10) / 10;
            const y = v >= 0 ? zeroY - h : zeroY;
            const fill = v > 0 ? '#17c964' : v < 0 ? '#f31260' : '#dcdfe6';
            const tip = `${p.label}: ${v > 0 ? '+' : ''}${v}${unit}`;
            return `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="1.5" fill="${fill}"><title>${escapeHtml(
              tip
            )}</title></rect>`;
          })
          .join('');
      } else {
        const minVal = Math.min(...values);
        const maxVal = Math.max(...values);
        const minBase = minVal >= 4 && maxVal - minVal < maxVal * 0.6 ? Math.max(0, minVal - 1) : 0;
        const span = Math.max(0.0001, maxVal - minBase);

        const coords = values.map((v, i) => {
          const x = n === 1 ? W / 2 : padX + (i / (n - 1)) * usableW;
          const y = padY + usableH - ((v - minBase) / span) * usableH;
          return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
        });

        const baseLineY = padY + usableH;
        const polyPts = coords.map(([x, y]) => `${x},${y}`).join(' ');
        const areaPts = `${coords[0][0]},${baseLineY} ${polyPts} ${coords[coords.length - 1][0]},${baseLineY}`;

        svgBody = `
          <line x1="${padX}" y1="${baseLineY}" x2="${W - padX}" y2="${baseLineY}" stroke="#ebeef5" stroke-width="1" />
          <polygon points="${areaPts}" fill="${escapeHtml(color)}" fill-opacity="0.12" />
          <polyline fill="none" stroke="${escapeHtml(color)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${polyPts}" />
        `;
        svgBody += coords
          .map(([x, y], i) => {
            const v = values[i];
            if (v === 0 && i < n - 1 && n > 8) return '';
            const r = i === n - 1 ? 3 : 2;
            const tip = `${points[i].label}: ${v}${unit}`;
            return `<circle cx="${x}" cy="${y}" r="${r}" fill="#ffffff" stroke="${escapeHtml(
              color
            )}" stroke-width="1.5"><title>${escapeHtml(tip)}</title></circle>`;
          })
          .join('');
      }

      const firstLabel = points[0]?.label || '';
      const midLabel = points.length >= 3 ? points[Math.floor((points.length - 1) / 2)]?.label || '' : '';
      const lastLabel = points[points.length - 1]?.label || '';

      return `
        <div class="gah-trend-box">
          <div class="gah-trend-head">
            <span class="gah-trend-title">${escapeHtml(title)}</span>
            ${deltaBadge}
          </div>
          <svg class="gah-trend-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${svgBody}</svg>
          <div class="gah-trend-axis">
            <span>${escapeHtml(firstLabel)}</span>
            <span>${escapeHtml(midLabel)}</span>
            <span>${escapeHtml(lastLabel)}</span>
            ${summaryText ? `<span class="gah-trend-summary">${escapeHtml(summaryText)}</span>` : ''}
          </div>
        </div>
      `;
    }

    renderQualityHistorySection(data) {
      if (!data || !Array.isArray(data.trend) || data.trend.length === 0) {
        return '<div class="gah-sp-mini-muted">近7天暂无评级变化记录</div>';
      }

      const points = data.trend.map((t) => {
        const dStr = String(t.log_date || '');
        const label = /^\d{8}$/.test(dStr) ? `${dStr.slice(4, 6)}-${dStr.slice(6, 8)}` : dStr;
        return { label, value: Number(t.total_score ?? 0) };
      });

      const cur = data.current || data.trend[data.trend.length - 1] || {};
      const dimLabels = {
        cover_title_score: '封面标题',
        makeup_score: '妆造',
        scene_score: '场景',
        interaction_score: '互动',
        earning_score: '营收',
        image_quality_score: '画质'
      };
      const fields = Array.isArray(data.valid_fields) && data.valid_fields.length > 0
        ? data.valid_fields
        : Object.keys(dimLabels);

      const dimsHtml = fields
        .filter((f) => dimLabels[f])
        .map(
          (f) =>
            `<span class="gah-qdim-pill">${escapeHtml(dimLabels[f])} <b>${escapeHtml(
              cur[f] != null ? `${cur[f]}分` : '-'
            )}</b></span>`
        )
        .join('');

      const firstScore = points[0].value;
      const lastScore = points[points.length - 1].value;
      const diff = lastScore - firstScore;
      const diffText =
        points.length >= 2
          ? `最新 ${lastScore}分 (${diff > 0 ? `+${diff}` : diff === 0 ? '持平' : diff})`
          : `当前 ${lastScore}分`;

      const chartHtml = this.renderTrendChartHtml(points, {
        title: `近${data.days || 7}天优质模型总分走势`,
        unit: '分',
        color: '#1863ff',
        showWow: false,
        summaryText: diffText
      });

      return `${chartHtml}${dimsHtml ? `<div class="gah-qdim-grid">${dimsHtml}</div>` : ''}`;
    }

    hideSupportPopover(immediate = false, delayMs = 240) {
      clearTimeout(this._supportHideTimer);
      const pop = this.els.supportPopover;
      if (!pop) return;
      if (immediate) {
        clearTimeout(this._hoverShowTimer);
        this._popoverPinned = false;
        this._popoverToken += 1;
        pop.classList.remove('is-pinned');
        pop.classList.add('hidden');
        this.setActiveHoverEl(null);
        return;
      }
      const tokenSnapshot = this._popoverToken;
      this._supportHideTimer = setTimeout(() => {
        if (tokenSnapshot !== this._popoverToken || this._popoverPinned) return;
        this._popoverToken += 1;
        pop.classList.remove('is-pinned');
        pop.classList.add('hidden');
        this.setActiveHoverEl(null);
      }, delayMs);
    }

    openLightbox(src, title, sub) {
      if (!src) return;
      this.els.lightboxImg.src = src;
      this.els.lightboxTitle.textContent = title;
      this.els.lightboxSub.textContent = sub;
      this.els.lightbox.classList.remove('hidden');
    }

    closeLightbox() {
      this.els.lightbox.classList.add('hidden');
      this.els.lightboxImg.src = '';
    }

    showToast(msg) {
      this.els.toast.textContent = msg;
      this.els.toast.classList.remove('hidden');
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => {
        this.els.toast.classList.add('hidden');
      }, 2200);
    }
  }

  window.GalaxyAnchorHelperUI = {
    AnchorSummaryPage
  };
})();
