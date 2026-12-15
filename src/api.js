(() => {
  'use strict';

  const API_BASE = 'https://api.live.bilibili.com';
  const CACHE_TTL_MS = 3 * 60 * 1000;
  const LIVING_CACHE_TTL_MS = 60 * 1000;
  const MIN_SESSION_DURATION_SEC = 3600;

  const metaCache = {
    userInfo: null,
    staffTree: null,
    areaList: null
  };

  const anchorDetailCache = new Map();
  const roomInfoCache = new Map();
  const qualityHistoryCache = new Map();
  const sessionHistoryCache = new Map();
  const monthlyMetricsCache = new Map();
  const quickFilterCache = new Map();
  const sumDataCache = new Map();
  const livingCache = {
    ts: 0,
    uid: '',
    map: null
  };
  const supportCache = {
    ts: 0,
    gid: '',
    map: null
  };
  const policy26Cache = {
    ts: 0,
    month: '',
    map: null
  };

  const DURATION_TIERS = [
    { tier: 1, label: '20天80h', days: 20, hours: 80 },
    { tier: 2, label: '22天100h', days: 22, hours: 100 },
    { tier: 3, label: '25天125h', days: 25, hours: 125 }
  ];

  const REVENUE_TIERS = [
    { tier: 1, label: '6,000元', short: '6k', target: 6000 },
    { tier: 2, label: '20,000元', short: '2w', target: 20000 }
  ];

  const NEW_ANCHOR_REVENUE_TIERS = {
    1: { tier: 1, label: '3,000元', short: '3k', target: 3000 },
    2: { tier: 2, label: '6,000元', short: '6k', target: 6000 },
    3: { tier: 3, label: '8,000元', short: '8k', target: 8000 }
  };

  const PERIOD26_MAP = {
    1: '首播1~30天',
    2: '首播31~60天',
    3: '首播61~90天',
    4: '(高粉)首播91~120天',
    5: '(高粉)首播121~150天',
    6: '(高粉)首播151~180天'
  };

  const STAGE26_MAP = {
    0: '未完成',
    1: '完成阶段1',
    2: '完成阶段2',
    3: '完成阶段3',
    4: '(高粉)完成阶段4',
    5: '(高粉)完成阶段5',
    6: '(高粉)完成阶段6'
  };

  const REBORN_MAP = {
    0: '-',
    1: '待申诉',
    2: '申诉中',
    3: '申诉失败',
    4: '申诉成功',
    5: '逾期未申诉',
    6: '不可申诉'
  };

  const GRADE_MAP = {
    0: '无',
    1: 'C级',
    2: 'B级',
    3: 'A级',
    4: 'S级',
    5: '待再评',
    10: 'Lv.0',
    11: 'Lv.1',
    12: 'Lv.2',
    13: 'Lv.3',
    14: 'Lv.4',
    15: 'Lv.5'
  };

  function getShanghaiDate(offsetDays = 0) {
    const now = new Date();
    const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    const shanghai = new Date(utcMs + 8 * 3600000 + offsetDays * 86400000);
    return shanghai;
  }

  function formatYmd(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }

  function formatYmdDash(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getOffsetYmd(offsetDays = 0) {
    return formatYmd(getShanghaiDate(offsetDays));
  }

  function getOffsetYmdDash(offsetDays = 0) {
    return formatYmdDash(getShanghaiDate(offsetDays));
  }

  function parseBiliDateTime(str) {
    if (!str) return 0;
    const iso = str.trim().replace(' ', 'T') + '+08:00';
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
  }

  function getSessionDurationSec(sessionItem) {
    if (!sessionItem) return 0;
    const st = parseBiliDateTime(sessionItem.start_time);
    if (!st) return 0;
    const isOngoing = !sessionItem.end_time;
    const et = isOngoing ? Math.floor(Date.now() / 1000) : parseBiliDateTime(sessionItem.end_time);
    return et > st ? et - st : 0;
  }

  function parseFormattedNum(val) {
    if (val === null || val === undefined || val === '') return 0;
    const cleaned = String(val).replace(/,/g, '').trim();
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : 0;
  }

  function buildDailyTrends(items, days = 14) {
    const buckets = [];
    const bucketMap = new Map();
    for (let offset = -(days - 1); offset <= 0; offset++) {
      const date = getOffsetYmdDash(offset);
      const row = {
        date,
        label: date.slice(5),
        income: 0,
        pkCoin: 0,
        liveHours: 0,
        dmNum: 0,
        newFans: 0,
        maxOnline: 0,
        fcGroup: 0,
        sessions: 0
      };
      buckets.push(row);
      bucketMap.set(date, row);
    }

    if (Array.isArray(items)) {
      for (const item of items) {
        const d = String(item?.start_time || '').slice(0, 10);
        const bucket = bucketMap.get(d);
        if (!bucket) continue;
        bucket.income += parseFormattedNum(item.total_income);
        bucket.pkCoin += parseFormattedNum(item.pk_coin);
        bucket.liveHours += getSessionDurationSec(item) / 3600;
        bucket.dmNum += parseFormattedNum(item.dm_num);
        bucket.newFans += parseFormattedNum(item.new_fans);
        bucket.maxOnline = Math.max(bucket.maxOnline, parseFormattedNum(item.max_online));
        bucket.fcGroup += parseFormattedNum(item.fc_group);
        bucket.sessions += 1;
      }
    }

    for (const b of buckets) {
      b.income = Math.round(b.income * 100) / 100;
      b.pkCoin = Math.round(b.pkCoin * 100) / 100;
      b.liveHours = Math.round(b.liveHours * 100) / 100;
    }
    return buckets;
  }

  function shortDateTime(str) {
    if (!str) return '';
    // "2026-11-30 21:18:52" -> "11-30 21:18"
    const m = str.match(/^\d{4}-(\d{2}-\d{2})\s+(\d{2}:\d{2})/);
    return m ? `${m[1]} ${m[2]}` : str;
  }

  function shortDate(str) {
    if (!str) return '';
    const m = str.match(/^\d{4}-(\d{2}-\d{2})/);
    return m ? m[1] : str;
  }

  function parseLiveDays(val) {
    if (val === null || val === undefined || val === '' || val === '-') return 0;
    if (typeof val === 'number') return Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
    const m = String(val).match(/(\d+)/);
    return m ? Number(m[1]) : 0;
  }

  function parseLiveHours(val) {
    if (val === null || val === undefined || val === '' || val === '-') return 0;
    if (typeof val === 'number') {
      return Number.isFinite(val) ? Math.round((val / 3600) * 100) / 100 : 0;
    }
    const str = String(val).trim();
    const hm = str.match(/(?:(\d+)时)?\s*(?:(\d+)分)?\s*(?:(\d+)秒)?/);
    if (hm && (hm[1] !== undefined || hm[2] !== undefined || hm[3] !== undefined)) {
      const h = Number(hm[1] || 0);
      const m = Number(hm[2] || 0);
      const s = Number(hm[3] || 0);
      if (str.includes('时') || str.includes('分') || str.includes('秒')) {
        return Math.round((h + m / 60 + s / 3600) * 100) / 100;
      }
    }
    const num = Number(str);
    return Number.isFinite(num) ? Math.round((num / 3600) * 100) / 100 : 0;
  }

  function parseDateYmdParts(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'number' && Number.isFinite(val) && val > 1000000000) {
      const ms = val > 1e12 ? val : val * 1000;
      const d = new Date(ms + 8 * 3600000);
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
    }
    const str = String(val).trim();
    if (!str || str === '-') return null;
    if (/^\d{10}$/.test(str)) {
      const d = new Date(Number(str) * 1000 + 8 * 3600000);
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
    }
    const mDash = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (mDash) {
      return { y: Number(mDash[1]), m: Number(mDash[2]), d: Number(mDash[3]) };
    }
    const mCompact = str.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (mCompact) {
      return { y: Number(mCompact[1]), m: Number(mCompact[2]), d: Number(mCompact[3]) };
    }
    return null;
  }

  function computeMonthlyPolicyProgress(monthlyRow, options = {}) {
    const now = options.now instanceof Date ? options.now : getShanghaiDate(0);
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const monthLabel = `${month}月`;
    const dayOfMonth = now.getDate();
    const daysInMonth = new Date(year, month, 0).getDate();
    const endOfMonth = new Date(year, month, 0, 23, 59, 59, 999);

    const remainingDaysInclTodayMonthly = Math.max(0, daysInMonth - dayOfMonth + 1);
    const remainingDaysAfterTodayMonthly = Math.max(0, daysInMonth - dayOfMonth);
    const hasTodayValidDay = Boolean(options.hasTodayValidDay);
    const remainingMonthHours = Math.max(0, (endOfMonth.getTime() - now.getTime()) / 3600000);

    const hasMonthlyRow = Boolean(monthlyRow);
    const isNew =
      options.isNew !== undefined
        ? Boolean(options.isNew)
        : Number(monthlyRow?.is_new) === 1;
    const policy26Record = options.policy26Record || null;
    const supportRecord = options.supportRecord || null;
    const activeTiers = isNew ? DURATION_TIERS.slice(0, 1) : DURATION_TIERS;

    const monthlyCoin = hasMonthlyRow ? Math.round(parseFormattedNum(monthlyRow.break_coin) * 100) / 100 : 0;
    const validCoin = hasMonthlyRow ? Math.round(parseFormattedNum(monthlyRow.total_coin) * 100) / 100 : 0;

    let policyScope = isNew ? 'monthly_fallback' : 'monthly';
    let revenuePolicyScope = isNew ? 'monthly_fallback' : 'monthly';
    let revenuePeriodNum = 0;
    let hasRevenueData = hasMonthlyRow;
    let curCoin = monthlyCoin;
    let activeRevenueTiers = REVENUE_TIERS;
    let cycleNotStarted = false;
    let periodLabel = monthLabel;
    let cycleRangeShort = '';
    let curDays = hasMonthlyRow ? parseLiveDays(monthlyRow.valid_live_day) : 0;
    let curHours = hasMonthlyRow ? parseLiveHours(monthlyRow.valid_live_time) : 0;
    let remainingDaysInclToday = remainingDaysInclTodayMonthly;
    let remainingDaysAfterToday = remainingDaysAfterTodayMonthly;
    let remainingPeriodHours = remainingMonthHours;

    if (isNew && policy26Record && policy26Record.status !== 'finished') {
      policyScope = 'new_cycle';
      revenuePolicyScope = 'new_cycle';
      hasRevenueData = true;
      if (policy26Record.status === 'not_live') {
        cycleNotStarted = true;
        periodLabel = policy26Record.periodLabel || '尚未开启周期';
        curDays = 0;
        curHours = 0;
        curCoin = 0;
        revenuePeriodNum = 1;
        activeRevenueTiers = [NEW_ANCHOR_REVENUE_TIERS[1]];
        remainingDaysInclToday = 30;
        remainingDaysAfterToday = 30;
        remainingPeriodHours = 720;
      } else {
        periodLabel = policy26Record.periodLabel || '新主播周期';
        curDays = Number(policy26Record.validDays ?? 0);
        curHours =
          policy26Record.validLiveSec > 0
            ? Math.round((policy26Record.validLiveSec / 3600) * 100) / 100
            : Number(policy26Record.validLiveHours ?? 0);
        const rawP = Number(policy26Record.periodCode || 1);
        revenuePeriodNum = rawP >= 1 ? rawP : 1;
        const tierKey = Math.min(3, Math.max(1, revenuePeriodNum));
        activeRevenueTiers = [NEW_ANCHOR_REVENUE_TIERS[tierKey]];
        curCoin = Math.round(parseFormattedNum(policy26Record.revenueCoin) * 100) / 100;

        const startParts = parseDateYmdParts(policy26Record.scheduleStartDate);
        let endParts = parseDateYmdParts(policy26Record.scheduleEndDate);
        if (!endParts && startParts) {
          const derivedEnd = new Date(startParts.y, startParts.m - 1, startParts.d + 29);
          endParts = {
            y: derivedEnd.getFullYear(),
            m: derivedEnd.getMonth() + 1,
            d: derivedEnd.getDate()
          };
        }

        const fmtShort = (p) =>
          p ? `${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : '';
        if (startParts && endParts) {
          cycleRangeShort = `${fmtShort(startParts)}~${fmtShort(endParts)}`;
        }

        if (endParts) {
          const todayStart = new Date(year, month - 1, dayOfMonth, 0, 0, 0, 0);
          const endDayStart = new Date(endParts.y, endParts.m - 1, endParts.d, 0, 0, 0, 0);
          const cycleEnd = new Date(endParts.y, endParts.m - 1, endParts.d, 23, 59, 59, 999);
          remainingDaysAfterToday = Math.max(
            0,
            Math.round((endDayStart.getTime() - todayStart.getTime()) / 86400000)
          );
          remainingDaysInclToday =
            endDayStart.getTime() >= todayStart.getTime() ? remainingDaysAfterToday + 1 : 0;
          remainingPeriodHours = Math.max(0, (cycleEnd.getTime() - now.getTime()) / 3600000);
        } else if (
          supportRecord &&
          supportRecord.periodVal >= 1 &&
          supportRecord.periodVal <= 3 &&
          supportRecord.periodDay > 0
        ) {
          remainingDaysAfterToday = Math.max(0, 30 - supportRecord.periodDay);
          remainingDaysInclToday = Math.max(0, 30 - supportRecord.periodDay + 1);
          const endOfToday = new Date(year, month - 1, dayOfMonth, 23, 59, 59, 999);
          remainingPeriodHours = Math.max(
            0,
            remainingDaysAfterToday * 24 + (endOfToday.getTime() - now.getTime()) / 3600000
          );
        }
      }
    }

    const maxAddDays = cycleNotStarted
      ? 30
      : hasTodayValidDay
        ? remainingDaysAfterToday
        : remainingDaysInclToday;
    const hasDurationData = hasMonthlyRow || policyScope === 'new_cycle';
    const hasData = hasRevenueData || hasDurationData;

    const durationTiers = activeTiers.map((t) => {
      if (cycleNotStarted) {
        return {
          ...t,
          achieved: false,
          needDays: t.days,
          needHours: t.hours,
          daysFeasible: true,
          hoursFeasible: true,
          canAchieve: true,
          avgHoursPerDay: Math.round((t.hours / 30) * 10) / 10,
          status: 'not_started',
          reason: '待首播开启30天周期'
        };
      }

      const achieved = hasDurationData && curDays >= t.days && curHours >= t.hours;
      const needDays = Math.max(0, t.days - curDays);
      const needHours = Math.max(0, Math.round((t.hours - curHours) * 10) / 10);
      const daysFeasible = needDays <= maxAddDays;
      const hoursFeasible = needHours <= remainingPeriodHours;
      const canAchieve = achieved || (daysFeasible && hoursFeasible);
      const avgHoursPerDay =
        needHours > 0 ? Math.round((needHours / Math.max(1, remainingDaysInclToday)) * 10) / 10 : 0;

      const scopePrefix = policyScope === 'new_cycle' ? '本周期' : '本月';
      let status = 'achieved';
      let reason = '已达标';
      if (!achieved) {
        if (!daysFeasible) {
          status = 'impossible';
          reason = `${scopePrefix}仅剩${maxAddDays}天可计有效天(差${needDays}天)`;
        } else if (!hoursFeasible) {
          status = 'impossible';
          reason = `${scopePrefix}仅剩${remainingPeriodHours.toFixed(1)}h(差${needHours}h)`;
        } else {
          status = avgHoursPerDay > 8 ? 'intense' : 'ok';
          reason =
            needHours > 0
              ? `剩余日均需${avgHoursPerDay.toFixed(1)}h`
              : `还需补播${needDays}个有效天`;
        }
      }

      return {
        ...t,
        achieved,
        needDays,
        needHours,
        daysFeasible,
        hoursFeasible,
        canAchieve,
        avgHoursPerDay,
        status,
        reason
      };
    });

    let achievedDurationTier = 0;
    for (const dt of durationTiers) {
      if (dt.achieved) achievedDurationTier = dt.tier;
    }
    const nextDurationTier = durationTiers.find((dt) => !dt.achieved) || null;

    const revenueTiers = activeRevenueTiers.map((t) => {
      const achieved = hasRevenueData && curCoin >= t.target;
      const gap = Math.max(0, Math.round((t.target - curCoin) * 100) / 100);
      const pct = Math.min(100, Math.round((curCoin / t.target) * 1000) / 10);
      return {
        ...t,
        achieved,
        gap,
        pct
      };
    });
    const nextRevenueTier = revenueTiers.find((rt) => !rt.achieved) || null;

    return {
      hasData,
      hasRevenueData,
      hasDurationData,
      policyScope,
      revenuePolicyScope,
      revenuePeriodNum,
      cycleNotStarted,
      periodLabel,
      cycleRangeShort,
      monthLabel,
      dayOfMonth,
      daysInMonth,
      remainingDaysInclToday,
      remainingDaysAfterToday,
      hasTodayValidDay,
      maxAddDays,
      remainingMonthHours: Math.round(remainingMonthHours * 10) / 10,
      remainingPeriodHours: Math.round(remainingPeriodHours * 10) / 10,
      curDays,
      curHours,
      curCoin,
      monthlyCoin,
      validCoin,
      isNew,
      maxDurationTier: activeTiers.length,
      achievedDurationTier,
      nextDurationTier,
      durationTiers,
      nextRevenueTier,
      revenueTiers
    };
  }

  function getBiliCsrf() {
    if (typeof document === 'undefined' || !document.cookie) return '';
    const m = document.cookie.match(/(?:^|;\s*)bili_jct=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function apiFetch(url) {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'include'
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = await resp.json();
    if (!json || typeof json.code !== 'number') {
      throw new Error('接口返回格式异常');
    }
    if (json.code !== 0) {
      throw new Error(json.message || `接口错误 (${json.code})`);
    }
    return json.data;
  }

  async function apiPostForm(url, params = {}) {
    const csrf = getBiliCsrf();
    const body = new URLSearchParams({ ...params, csrf_token: csrf, csrf });
    const resp = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = await resp.json();
    if (!json || typeof json.code !== 'number') {
      throw new Error('接口返回格式异常');
    }
    if (json.code !== 0) {
      throw new Error(json.message || `接口错误 (${json.code})`);
    }
    return json.data;
  }

  async function fetchUserInfo() {
    if (metaCache.userInfo) return metaCache.userInfo;
    const data = await apiFetch(`${API_BASE}/xlive/mcn-interface/v1/permissions/GetUserInfo`);
    metaCache.userInfo = data;
    return data;
  }

  function collectSubtreeUids(node, acc = new Set()) {
    if (!node) return acc;
    if (node.uid != null && node.uid !== '') {
      acc.add(String(node.uid));
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        collectSubtreeUids(child, acc);
      }
    }
    return acc;
  }

  function flattenStaffTree(nodes, depth = 0, out = []) {
    if (!Array.isArray(nodes)) return out;
    for (const node of nodes) {
      const label = node.staff_name || node.uname || String(node.uid);
      const subtreeUids = Array.from(collectSubtreeUids(node));
      out.push({
        uid: node.uid,
        label,
        uname: node.uname || '',
        roleName: node.role_name || '',
        depth,
        subtreeUids,
        subCount: Math.max(0, subtreeUids.length - 1)
      });
      if (Array.isArray(node.children) && node.children.length > 0) {
        flattenStaffTree(node.children, depth + 1, out);
      }
    }
    return out;
  }

  async function fetchStaffOptions(orgId) {
    if (metaCache.staffTree) return metaCache.staffTree;
    const data = await apiFetch(
      `${API_BASE}/xlive/mcn-interface/v1/auth/GetSubStructureV2?org_id=${encodeURIComponent(orgId || '')}&auth_id=`
    );
    const list = flattenStaffTree(data || []);
    metaCache.staffTree = list;
    return list;
  }

  async function fetchAreaList() {
    if (metaCache.areaList) return metaCache.areaList;
    const data = await apiFetch(`${API_BASE}/xlive/mcn-interface/v1/mcn_mng/GetAreaList`);
    const areas = (data && Array.isArray(data.areas) ? data.areas : []).map((a) => ({
      area_id: a.area_id,
      area_name: a.area_name
    }));
    metaCache.areaList = areas;
    return areas;
  }

  async function fetchAnchorList(filters) {
    const qs = new URLSearchParams();
    qs.set('search', filters.search || '');
    qs.set('search_type', String(filters.searchType || 2));
    qs.set('order_by', filters.orderBy || '');
    qs.set('order_type', filters.orderType || '');
    qs.set('is_new', String(filters.isNew ?? 0));
    qs.set('top_star_level', filters.topStarLevel || '');
    qs.set('time_range', String(filters.timeRange || 20));
    qs.set('start_date', filters.startDate || '');
    qs.set('end_date', filters.endDate || '');
    qs.set('all_data', '1');
    qs.set('page', String(filters.page || 1));
    qs.set('page_size', String(filters.pageSize || 20));

    if (Array.isArray(filters.staffUids)) {
      for (const uid of filters.staffUids) {
        if (uid) qs.append('staff_uids', String(uid));
      }
    }
    if (Array.isArray(filters.recruitStaffUids)) {
      for (const uid of filters.recruitStaffUids) {
        if (uid) qs.append('recruit_staff_uids', String(uid));
      }
    }
    if (Array.isArray(filters.areas)) {
      for (const areaId of filters.areas) {
        if (areaId && Number(areaId) !== 0) qs.append('areas', String(areaId));
      }
    }

    return apiFetch(`${API_BASE}/xlive/mcn-interface/v1/mcn_mng/GetAnchorList?${qs.toString()}`);
  }

  async function fetchSumData(timeParams = {}, forceRefresh = false) {
    const tr = String(timeParams.timeRange || 20);
    const sd = String(timeParams.startDate || '');
    const ed = String(timeParams.endDate || '');
    const cacheKey = `${tr}_${sd}_${ed}`;
    const cached = sumDataCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.value;
    }
    const qs = new URLSearchParams();
    qs.set('time_range', tr);
    qs.set('start_date', sd);
    qs.set('end_date', ed);
    qs.set('all_data', '1');
    qs.set('filter_type', '0');
    const data = await apiFetch(`${API_BASE}/xlive/mcn-interface/v1/mcn_mng/GetSumData?${qs.toString()}`);
    const val = {
      breakCoin: Number(data?.break_coin?.value ?? NaN),
      totalCoin: Number(data?.total_coin?.value ?? NaN),
      totalIncome: Number(data?.total_income?.value ?? NaN),
      activityAnchor: Number(data?.activity_anchor?.value ?? NaN),
      timeRange: data?.time_range || '',
      isDataReady: Boolean(data?.is_data_ready)
    };
    sumDataCache.set(cacheKey, { ts: Date.now(), value: val });
    return val;
  }

  async function fetchRoomInfo(roomId, forceRefresh = false) {
    if (!roomId) return null;
    const key = String(roomId);
    const cached = roomInfoCache.get(key);
    if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.value;
    }
    try {
      const data = await apiFetch(
        `${API_BASE}/xlive/web-room/v1/index/getInfoByRoom?room_id=${encodeURIComponent(key)}`
      );
      const roomInfo = data?.room_info || {};
      const guardInfo = data?.guard_info || {};
      const relationInfo = data?.anchor_info?.relation_info || {};
      const liveInfo = data?.anchor_info?.live_info || {};
      const value = {
        cover: String(roomInfo.cover || '').trim(),
        title: String(roomInfo.title || '').trim(),
        parentAreaName: roomInfo.parent_area_name || '',
        areaName: roomInfo.area_name || '',
        liveStatus: Number(roomInfo.live_status || 0),
        guardCount: typeof guardInfo.count === 'number' ? guardInfo.count : null,
        fansNum: typeof relationInfo.attention === 'number' ? relationInfo.attention : null,
        tags: roomInfo.tags || '',
        liveLevel: typeof liveInfo.level === 'number' ? liveInfo.level : null
      };
      roomInfoCache.set(key, { ts: Date.now(), value });
      return value;
    } catch (_err) {
      return null;
    }
  }

  async function fetchLiveSessionDetail(uid, sessionItem) {
    const st = parseBiliDateTime(sessionItem.start_time);
    const isOngoing = !sessionItem.end_time;
    const et = isOngoing ? Math.floor(Date.now() / 1000) : parseBiliDateTime(sessionItem.end_time);
    if (!st || !et || !sessionItem.live_key) {
      return { ready: false, base: null, isOngoing };
    }

    const [readyRes, baseRes] = await Promise.all([
      isOngoing
        ? Promise.resolve({ is_ready: false })
        : apiFetch(
            `${API_BASE}/xlive/mcn-interface/v1/anchorLiveData/IsLiveDataReady?end_time=${et}&uid=${encodeURIComponent(uid)}`
          ).catch(() => ({ is_ready: false })),
      apiFetch(
        `${API_BASE}/xlive/mcn-interface/v1/anchorLiveData/GetLiveBaseInfo?uid=${encodeURIComponent(
          uid
        )}&live_key=${encodeURIComponent(sessionItem.live_key)}&start_time=${st}&end_time=${et}&tab=&violation_time=0`
      ).catch(() => null)
    ]);

    return {
      ready: Boolean(readyRes?.is_ready),
      base: baseRes,
      isOngoing
    };
  }

  async function fetchMonthlyAnchorMetrics(uid, forceRefresh = false) {
    if (!uid) return null;
    const key = String(uid);
    const cached = monthlyMetricsCache.get(key);
    if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.value;
    }
    try {
      const data = await fetchAnchorList({
        search: key,
        searchType: 1,
        timeRange: 15,
        page: 1,
        pageSize: 1
      });
      const row = Array.isArray(data?.items)
        ? data.items.find((it) => String(it.uid) === key) || data.items[0] || null
        : null;
      monthlyMetricsCache.set(key, { ts: Date.now(), value: row });
      return row;
    } catch (_err) {
      return null;
    }
  }

  async function enrichAnchor(anchor, forceRefresh = false, options = {}) {
    const uidKey = String(anchor.uid);
    const isMonthlyView = Boolean(options.isMonthlyView);
    const isNewAnchor = Number(anchor.is_new) === 1;
    const policy26Record = options.policy26Record || null;
    const supportRecord = options.supportRecord || null;
    const cached = anchorDetailCache.get(uidKey);
    if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      const hasTodayValidDay = Boolean(cached.value.hasTodayValidDay);
      if (isMonthlyView) {
        cached.value.monthlyPolicy = computeMonthlyPolicyProgress(anchor, {
          hasTodayValidDay,
          isNew: isNewAnchor,
          policy26Record,
          supportRecord
        });
      } else if (
        isNewAnchor ||
        (cached.value.monthlyPolicy && cached.value.monthlyPolicy.isNew !== isNewAnchor)
      ) {
        const cachedMonthlyRow = monthlyMetricsCache.get(uidKey)?.value || null;
        cached.value.monthlyPolicy = computeMonthlyPolicyProgress(cachedMonthlyRow, {
          hasTodayValidDay,
          isNew: isNewAnchor,
          policy26Record,
          supportRecord
        });
      }
      return mergeAnchorWithEnrich(anchor, cached.value);
    }

    const startDate = getOffsetYmd(-29);
    const endDate = getOffsetYmd(0);

    const recPromise = apiFetch(
      `${API_BASE}/xlive/mcn-interface/v1/mcn_mng/GetPersonalRec?time_range=20&start_date=${startDate}&end_date=${endDate}&uid=${encodeURIComponent(
        uidKey
      )}&order_type=&order_by=`
    )
      .then((d) => (Array.isArray(d?.items) ? d.items : []))
      .catch(() => []);

    const monthlyPromise = isMonthlyView
      ? Promise.resolve(anchor)
      : fetchMonthlyAnchorMetrics(uidKey, forceRefresh);

    const [items, roomInfo, monthlyRow] = await Promise.all([
      recPromise,
      anchor.room_id ? fetchRoomInfo(anchor.room_id, forceRefresh) : Promise.resolve(null),
      monthlyPromise
    ]);

    const todayDash = getOffsetYmdDash(0);
    const hasTodayValidDay = items.some(
      (it) => String(it?.start_time || '').startsWith(todayDash) && getSessionDurationSec(it) >= 1800
    );
    const monthlyPolicy = computeMonthlyPolicyProgress(monthlyRow, {
      hasTodayValidDay,
      isNew: isNewAnchor,
      policy26Record,
      supportRecord
    });

    const latestItem = items[0] || null;

    let chosenIncomeSession = null;
    let chosenIncomeDetail = null;
    let incomeSessionNote = '';
    let chosenPaySession = null;
    let chosenPayDetail = null;
    let paySessionNote = '';
    let chosenCtrSession = null;
    let chosenCtrDetail = null;
    let ctrSessionNote = '';
    let latestQualifiedDetail = null;

    const hasIncomeValue = (baseObj) =>
      baseObj != null && typeof baseObj.income === 'number' && Number.isFinite(baseObj.income);

    const hasCtrValue = (baseObj) => {
      const raw = baseObj?.home_recommend?.ctr;
      return raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw));
    };

    const buildSessionNote = (candidate, latest, opts = {}) => {
      if (!candidate) return '';
      if (!candidate.end_time) {
        return opts.isPay
          ? '直播中(>1h,付费T+1)'
          : `${shortDateTime(candidate.start_time)}场(播中)`;
      }
      if (!latest || candidate === latest) {
        return `${shortDateTime(candidate.start_time)}场`;
      }
      const latestDate = shortDate(latest.start_time);
      const candDate = shortDate(candidate.start_time);
      const candLabel = candDate === latestDate ? shortDateTime(candidate.start_time) : candDate;
      if (getSessionDurationSec(latest) <= MIN_SESSION_DURATION_SEC) {
        return !latest.end_time
          ? `取${candLabel}场(最新场未满1h)`
          : `取${candLabel}场(已跳过≤1h场)`;
      }
      if (opts.isPay) {
        if (!latest.end_time) {
          return `取${candLabel}场(最新场直播中)`;
        }
        return candDate === latestDate
          ? `取${shortDateTime(candidate.start_time)}场(最新场待产出)`
          : `取${candDate}场(最新${latestDate}场待产出)`;
      }
      return `取${candLabel}场`;
    };

    const qualifiedItems = items.filter((item) => getSessionDurationSec(item) > MIN_SESSION_DURATION_SEC);
    const maxProbe = Math.min(qualifiedItems.length, 6);
    for (let i = 0; i < maxProbe; i++) {
      const candidate = qualifiedItems[i];
      const detail = await fetchLiveSessionDetail(uidKey, candidate);
      if (i === 0) latestQualifiedDetail = { item: candidate, detail };

      if (!chosenIncomeSession && hasIncomeValue(detail.base)) {
        chosenIncomeSession = candidate;
        chosenIncomeDetail = detail;
        incomeSessionNote = buildSessionNote(candidate, latestItem);
      }

      if (!chosenCtrSession && hasCtrValue(detail.base)) {
        chosenCtrSession = candidate;
        chosenCtrDetail = detail;
        ctrSessionNote = buildSessionNote(candidate, latestItem);
      }

      if (!chosenPaySession && detail.ready && detail.base) {
        chosenPaySession = candidate;
        chosenPayDetail = detail;
        paySessionNote = buildSessionNote(candidate, latestItem, { isPay: true });
      }

      if (chosenIncomeSession && chosenPaySession && chosenCtrSession) {
        break;
      }
    }

    if (!chosenIncomeSession && latestQualifiedDetail && latestQualifiedDetail.detail?.base) {
      chosenIncomeSession = latestQualifiedDetail.item;
      chosenIncomeDetail = latestQualifiedDetail.detail;
      incomeSessionNote = buildSessionNote(chosenIncomeSession, latestItem);
    }

    if (!chosenPaySession && latestQualifiedDetail && latestQualifiedDetail.detail?.base) {
      chosenPaySession = latestQualifiedDetail.item;
      chosenPayDetail = latestQualifiedDetail.detail;
      paySessionNote = !latestQualifiedDetail.item.end_time
        ? '直播中(>1h,付费T+1)'
        : `${shortDate(latestQualifiedDetail.item.start_time)}场(T+1待产出)`;
    }

    if (!chosenCtrSession) {
      chosenCtrSession = chosenIncomeSession || chosenPaySession || latestQualifiedDetail?.item || null;
      chosenCtrDetail = chosenIncomeDetail || chosenPayDetail || latestQualifiedDetail?.detail || null;
      ctrSessionNote = chosenCtrSession ? buildSessionNote(chosenCtrSession, latestItem) : '';
    }

    const incomeBase = chosenIncomeDetail?.base || null;
    const payBase = chosenPayDetail?.base || null;
    const ctrBase = chosenCtrDetail?.base || null;
    const latestBase = latestQualifiedDetail?.detail?.base || null;

    const cover =
      roomInfo?.cover ||
      latestItem?.user_cover ||
      latestBase?.cover ||
      incomeBase?.cover ||
      payBase?.cover ||
      '';
    const title =
      roomInfo?.title ||
      latestItem?.title ||
      latestBase?.title ||
      incomeBase?.title ||
      payBase?.title ||
      '';
    const coverSource = roomInfo?.cover
      ? '直播间实时封面'
      : latestItem?.user_cover || latestBase?.cover || incomeBase?.cover || payBase?.cover
        ? '最近开播封面(兜底)'
        : '';

    const enriched = {
      roomInfo,
      latestItem,
      latestQualifiedItem: latestQualifiedDetail?.item || null,
      latestBase,
      chosenSession: chosenPaySession,
      chosenDetail: chosenPayDetail,
      chosenIncomeSession,
      chosenIncomeDetail,
      chosenPaySession,
      chosenPayDetail,
      chosenCtrSession,
      chosenCtrDetail,
      cover,
      title,
      coverSource,
      fallbackNote: paySessionNote,
      incomeSessionNote,
      paySessionNote,
      ctrSessionNote,
      sessionIncome: hasIncomeValue(incomeBase) ? incomeBase.income : null,
      sessionPayCount: payBase && chosenPayDetail?.ready ? Number(payBase.pay_count ?? 0) : null,
      sessionCtr: ctrBase?.home_recommend?.ctr ?? null,
      sessionShowPv: ctrBase?.home_recommend?.show_pv ?? null,
      sessionClickPv: ctrBase?.home_recommend?.click_pv ?? null,
      sessionStartTime: chosenPaySession?.start_time || '',
      sessionEndTime: chosenPaySession?.end_time || '',
      sessionIncomeStartTime: chosenIncomeSession?.start_time || '',
      sessionIncomeEndTime: chosenIncomeSession?.end_time || '',
      sessionIncomeDurationSec: chosenIncomeSession ? getSessionDurationSec(chosenIncomeSession) : 0,
      sessionPayStartTime: chosenPaySession?.start_time || '',
      sessionPayEndTime: chosenPaySession?.end_time || '',
      sessionPayIsReady: Boolean(chosenPayDetail?.ready),
      sessionCtrStartTime: chosenCtrSession?.start_time || '',
      sessionCtrEndTime: chosenCtrSession?.end_time || '',
      sessionDurationSec: chosenIncomeSession ? getSessionDurationSec(chosenIncomeSession) : 0,
      sessionIsReady: Boolean(chosenPayDetail?.ready),
      noRecentSession: items.length === 0,
      noQualifiedSession: items.length > 0 && qualifiedItems.length === 0,
      recentSessions: items.slice(0, 5).map((it) => ({
        startTime: it.start_time || '',
        endTime: it.end_time || '',
        durationSec: getSessionDurationSec(it),
        totalIncome: it.total_income ?? '',
        dmNum: it.dm_num ?? '',
        pkCount: Number(it.pk_count || 0),
        pkCoin: it.pk_coin ?? ''
      })),
      dailyTrends: buildDailyTrends(items, 14),
      qualifiedTrend: qualifiedItems
        .slice(0, 8)
        .reverse()
        .map((it) => ({
          label: shortDate(it.start_time),
          income: Math.round(parseFormattedNum(it.total_income) * 100) / 100,
          dmNum: parseFormattedNum(it.dm_num),
          hours: Math.round((getSessionDurationSec(it) / 3600) * 10) / 10
        })),
      qualifiedSessionRefs: qualifiedItems.slice(0, 5).map((it) => ({
        live_key: it.live_key || '',
        start_time: it.start_time || '',
        end_time: it.end_time || '',
        durationSec: getSessionDurationSec(it)
      })),
      hasTodayValidDay,
      monthlyPolicy
    };

    anchorDetailCache.set(uidKey, { ts: Date.now(), value: enriched });
    return mergeAnchorWithEnrich(anchor, enriched);
  }

  function mergeAnchorWithEnrich(anchor, enriched) {
    const roomInfo = enriched.roomInfo;
    const hasPeriodArea = Boolean(anchor.area && anchor.area.trim());
    let areaText = anchor.area ? anchor.area.trim() : '';
    let areaSource = hasPeriodArea ? '周期开播分区' : '';

    if (!areaText && roomInfo) {
      if (roomInfo.parentAreaName && roomInfo.areaName && roomInfo.parentAreaName !== roomInfo.areaName) {
        areaText = `${roomInfo.parentAreaName} / ${roomInfo.areaName}`;
      } else {
        areaText = roomInfo.parentAreaName || roomInfo.areaName || '';
      }
      if (areaText) areaSource = '直播间分区(周期内未开播兜底)';
    }

    const hasPeriodGuard =
      anchor.guard !== '-' && anchor.guard !== '' && anchor.guard != null;
    const guardCount = hasPeriodGuard
      ? Number(anchor.guard)
      : roomInfo?.guardCount ?? null;

    return {
      ...anchor,
      _enriched: enriched,
      _areaText: areaText || '-',
      _areaSource: areaSource,
      _guardCount: guardCount,
      _cover: enriched.cover,
      _title: enriched.title || '-',
      _coverSource: enriched.coverSource,
      _liveStatus:
        roomInfo?.liveStatus != null
          ? roomInfo.liveStatus
          : anchor.is_living
            ? 1
            : 0
    };
  }

  async function runWithConcurrency(items, concurrency, worker, onProgress) {
    const results = new Array(items.length);
    let nextIndex = 0;
    let completed = 0;

    async function next() {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        try {
          results[idx] = await worker(items[idx], idx);
        } catch (err) {
          results[idx] = { ...items[idx], _enrichError: err?.message || '加载失败' };
        }
        completed += 1;
        if (typeof onProgress === 'function') {
          onProgress(completed, items.length, results[idx], idx);
        }
      }
    }

    const runners = [];
    const count = Math.min(concurrency, items.length);
    for (let i = 0; i < count; i++) {
      runners.push(next());
    }
    await Promise.all(runners);
    return results;
  }

  function normalizeModelScore(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'string' && raw.trim() === '') return null;
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  function formatSupportMonth(raw, anchorLevelStatus) {
    const num = Number(raw);
    if (!num || [-1, 4].includes(Number(anchorLevelStatus))) return '-';
    const s = String(raw).trim();
    if (/^\d{6}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}`;
    return s || '-';
  }

  function formatSupportRecord(item) {
    if (!item || item.uid == null) return null;
    const grade = Number(item.grade ?? 0);
    const hiddenGrade = grade >= 20 && grade < 30;
    const score = normalizeModelScore(item.model_total_score);

    const gradeResult = hiddenGrade
      ? '-'
      : grade === 30
        ? score === null
          ? '-'
          : `${score}分`
        : GRADE_MAP[grade] || '无';

    const periodVal = Number(item.new_anchor_period ?? 0);
    const periodDay = Number(item.new_anchor_day ?? 0);
    const periodLabel = { 1: '第一周期', 2: '第二周期', 3: '第三周期', 4: '已结束' }[periodVal];
    const periodText = hiddenGrade
      ? '-'
      : !periodLabel
        ? '-'
        : periodVal === 4
          ? periodLabel
          : periodDay > 0
            ? `${periodLabel} 第${periodDay}天`
            : '-';

    const gradeStrategy = hiddenGrade
      ? '-'
      : item.rating_strategy !== undefined
        ? item.rating_strategy || '-'
        : grade >= 1 && grade < 10
          ? '人工评级'
          : grade >= 10 && grade < 20
            ? 'AI评级'
            : grade === 30
              ? '优质模型'
              : '-';

    const gradeStatus = hiddenGrade ? '-' : Number(item.grade_status) === 1 ? '已评级' : '未评级';

    let diagBand = '-';
    if (grade === 30 && score !== null) {
      if (score < 6) diagBand = '优先优化';
      else if (score < 9) diagBand = '建议优化';
      else if (score < 11) diagBand = '优质潜力';
      else diagBand = '优秀';
    }

    const firstPeriodMaxScore = hiddenGrade
      ? '-'
      : item.first_period_max_score !== null &&
          item.first_period_max_score !== undefined &&
          Number(item.first_period_max_score) >= 0
        ? `${Number(item.first_period_max_score)}分`
        : '-';

    const reportSuggest =
      { 1: '已提报', 2: '建议提报', 3: '未达提报建议标准' }[Number(item.report_suggest_status)] || '-';

    const qualityReportStatus =
      { 1: '审核中', 2: '提报失败', 3: '审核通过', 4: '审核不通过' }[Number(item.quality_report_status)] ||
      '-';

    const qualityReportResult =
      item.quality_report_result && item.quality_report_result !== '-' ? item.quality_report_result : '-';

    const flowStrategy = item.flow_strategy || '-';
    const supportStatus = { 0: '未扶持', 1: '扶持中', 2: '已结束' }[Number(item.support_status)] || '-';
    const supportDetailLines = item.support_detail
      ? String(item.support_detail)
          .split(/[,，]/)
          .map((line) => line.trim())
          .filter((line) => line && !/^结束原因[:：]$/.test(line))
      : [];

    const levelStatus =
      { 0: '评估中', 1: '未入选', 2: '扶持中', 3: '已结束', 4: '不符合条件' }[
        Number(item.anchor_level_status)
      ] || '未申报';

    const firstMonth = formatSupportMonth(item.first_month, item.anchor_level_status);

    return {
      uid: String(item.uid),
      gradeResult,
      periodVal,
      periodDay,
      periodText,
      gradeStrategy,
      gradeStatus,
      diagBand,
      firstPeriodMaxScore,
      reportSuggest,
      qualityReportStatus,
      qualityReportResult,
      flowStrategy,
      supportStatus,
      supportDetailLines,
      levelStatus,
      firstMonth,
      entryTime: item.entry_time || '-',
      recruitStaffName: item.recruit_staff_uname || '-',
      levelPackage: item.anchor_level_package || 0,
      levelPercent: item.anchor_level_percent || 0
    };
  }

  async function fetchNewAnchorSupportMap(guildId, forceRefresh = false) {
    let gid = String(guildId || '').trim();
    if (!gid) {
      const userInfo = await fetchUserInfo().catch(() => null);
      gid = String(userInfo?.guild_id || '').trim();
    }
    if (!gid) return new Map();

    if (
      !forceRefresh &&
      supportCache.map &&
      supportCache.gid === gid &&
      Date.now() - supportCache.ts < CACHE_TTL_MS
    ) {
      return supportCache.map;
    }

    const startDate = getOffsetYmd(-90);
    const endDate = getOffsetYmd(0);
    const fetchSupportPage = (offset) => {
      const qs = new URLSearchParams({
        gid,
        commit_status: '-1',
        strategy: '0',
        flow_strategy: '0',
        model_score_range: '0',
        grade_status: '-1',
        report_suggest_status: '0',
        support_status: '-1',
        search_by: 'nickname',
        search_keyword: '',
        anchor_level_status: '-2',
        offset: String(offset),
        limit: '20',
        start_date: startDate,
        end_date: endDate
      });
      return apiFetch(`${API_BASE}/xlive/mcn-interface/v1/anchor_support/getAnchorList?${qs.toString()}`);
    };

    const firstPage = await fetchSupportPage(0);
    const allItems = Array.isArray(firstPage?.anchor_list) ? [...firstPage.anchor_list] : [];
    const totalCount = Number(firstPage?.total_count || allItems.length || 0);
    const cappedTotal = Math.min(totalCount, 2000);

    if (cappedTotal > 20) {
      const offsets = [];
      for (let off = 20; off < cappedTotal; off += 20) {
        offsets.push(off);
      }
      const extraPages = await runWithConcurrency(offsets, 4, (off) => fetchSupportPage(off));
      for (const pageData of extraPages) {
        if (pageData && Array.isArray(pageData.anchor_list)) {
          allItems.push(...pageData.anchor_list);
        }
      }
    }

    const map = new Map();
    for (const item of allItems) {
      const formatted = formatSupportRecord(item);
      if (formatted) {
        map.set(formatted.uid, formatted);
      }
    }

    supportCache.ts = Date.now();
    supportCache.gid = gid;
    supportCache.map = map;
    return map;
  }

  async function fetchQualityModelHistory(uid, days = 7, forceRefresh = false) {
    if (!uid) return null;
    const key = `${uid}:${days}`;
    const cached = qualityHistoryCache.get(key);
    if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.value;
    }
    const data = await apiFetch(
      `${API_BASE}/xlive/mcn-interface/v1/anchor_support/qualityModelHistory?uid=${encodeURIComponent(
        uid
      )}&days=${encodeURIComponent(days)}`
    );
    qualityHistoryCache.set(key, { ts: Date.now(), value: data || null });
    return data || null;
  }

  async function fetchQualifiedSessionHistory(uid, sessionRefs, forceRefresh = false) {
    if (!uid || !Array.isArray(sessionRefs) || sessionRefs.length === 0) return [];
    const refs = sessionRefs.slice(0, 5).filter((r) => r && r.live_key);
    if (refs.length === 0) return [];
    const key = `${uid}:${refs.map((r) => r.live_key).join(',')}`;
    const cached = sessionHistoryCache.get(key);
    if (!forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.value;
    }

    const details = await runWithConcurrency(refs, 4, (ref) => fetchLiveSessionDetail(uid, ref));
    const list = refs
      .map((ref, i) => {
        const d = details[i] || {};
        const base = d.base || null;
        const ctrRaw = base?.home_recommend?.ctr;
        const ctrNum =
          ctrRaw !== null && ctrRaw !== undefined && ctrRaw !== '' && Number.isFinite(Number(ctrRaw))
            ? Number(ctrRaw)
            : null;
        return {
          liveKey: ref.live_key,
          label: shortDate(ref.start_time),
          startTime: ref.start_time,
          isOngoing: !ref.end_time,
          durationSec: ref.durationSec || getSessionDurationSec(ref),
          ready: Boolean(d.ready),
          income: base && typeof base.income === 'number' ? base.income : null,
          payCount: base && d.ready ? Number(base.pay_count ?? 0) : null,
          payRate: base && d.ready && base.pay_rate != null ? Number(base.pay_rate) : null,
          enterCount: base && base.enter_count != null ? Number(base.enter_count) : null,
          ctr: ctrNum,
          showPv: base?.home_recommend?.show_pv ?? null,
          clickPv: base?.home_recommend?.click_pv ?? null
        };
      })
      .reverse();

    sessionHistoryCache.set(key, { ts: Date.now(), value: list });
    return list;
  }

  function formatPolicy26Record(item, status, monthStr) {
    if (!item || item.uid == null) return null;
    const monthLabel =
      /^\d{6}$/.test(String(monthStr || '')) ? `${monthStr.slice(0, 4)}-${monthStr.slice(4, 6)}` : String(monthStr || '');
    const periodCode = Number(item.new_anchor_period_now ?? 0);
    const stageCode = Number(item.task_stage_now ?? 0);
    const rebornState = Number(item.reborn_state ?? 0);
    const validLiveSec = Number(item.valid_live_time_period ?? 0);

    const finishedSchedules = Array.isArray(item.finished_schedules)
      ? item.finished_schedules.map((s) => ({
          schedule: Number(s.schedule || 0),
          periodLabel: PERIOD26_MAP[Number(s.schedule)] || `第${s.schedule}周期`,
          stageCode: Number(s.task_stage || 0),
          stageLabel: STAGE26_MAP[Number(s.task_stage)] || '-',
          startDate: s.schedule_start_date || '-',
          endDate: s.schedule_end_date || '-',
          validDays: Number(s.valid_days_period ?? 0),
          validLiveHours: Math.round((Number(s.valid_live_time_period ?? 0) / 3600) * 10) / 10,
          revenueCoin: s.revenue_coin_period || '0.00',
          newPercent: Number(s.new_percent ?? 0)
        }))
      : [];

    const latestFin = finishedSchedules.length > 0 ? finishedSchedules[finishedSchedules.length - 1] : null;
    const statusLabel =
      status === 'ongoing' ? '进行中' : status === 'finished' ? '已完成周期' : '暂未开播';

    return {
      uid: String(item.uid),
      status,
      statusLabel,
      month: String(monthStr || ''),
      monthLabel,
      isHighFans: Number(item.is_high_fans) === 1,
      fans: item.fans != null ? Number(item.fans) : null,
      periodCode,
      periodLabel:
        status === 'ongoing'
          ? PERIOD26_MAP[periodCode] || '-'
          : latestFin
            ? `末周期(${latestFin.periodLabel})`
            : '尚未开启周期',
      taskStartDate: item.new_anchor_schedule_1_start || item.entry_time || '-',
      scheduleStartDate: item.schedule_start_date || '-',
      scheduleEndDate: item.schedule_end_date || '-',
      stageCode: status === 'ongoing' ? stageCode : latestFin ? latestFin.stageCode : 0,
      stageLabel:
        status === 'ongoing'
          ? STAGE26_MAP[stageCode] || '未完成'
          : status === 'finished'
            ? latestFin
              ? latestFin.stageLabel
              : '已结束'
            : '未开播',
      validDays: item.valid_days_period != null ? Number(item.valid_days_period) : latestFin?.validDays ?? 0,
      validLiveSec,
      validLiveHours:
        status === 'ongoing'
          ? Math.round((validLiveSec / 3600) * 10) / 10
          : latestFin?.validLiveHours ?? 0,
      revenueCoin:
        status === 'ongoing'
          ? item.revenue_coin_period_now || '0.00'
          : latestFin?.revenueCoin || '0.00',
      backpackCoin: item.backpack_coin_period || '0.00',
      chatCoin: item.chat_coin_period || '0.00',
      isReborn: Number(item.is_reborn) === 1,
      rebornStateLabel: REBORN_MAP[rebornState] || '-',
      staffUid: item.staff_uid != null ? String(item.staff_uid) : '',
      entryTime: item.entry_time || '-',
      finishedSchedules
    };
  }

  async function fetchPolicy26NewAnchorMap(forceRefresh = false) {
    if (!forceRefresh && policy26Cache.map && Date.now() - policy26Cache.ts < CACHE_TTL_MS) {
      return { month: policy26Cache.month, map: policy26Cache.map };
    }

    const now = getShanghaiDate(0);
    const curYear = now.getFullYear();
    const curMon = now.getMonth() + 1;
    const curMonth = `${curYear}${String(curMon).padStart(2, '0')}`;
    const prevYear = curMon === 1 ? curYear - 1 : curYear;
    const prevMon = curMon === 1 ? 12 : curMon - 1;
    const prevMonth = `${prevYear}${String(prevMon).padStart(2, '0')}`;

    const fetchAllPages = async (endpoint, month) => {
      const first = await apiPostForm(`${API_BASE}/xlive/mcn-interface/v1/policy26/${endpoint}`, {
        page: '1',
        page_size: '100',
        month
      }).catch(() => ({ detail: [], total: 0 }));
      const items = Array.isArray(first?.detail) ? [...first.detail] : [];
      const total = Math.min(Number(first?.total || items.length || 0), 2000);
      if (total > 100) {
        const totalPages = Math.ceil(total / 100);
        const pages = [];
        for (let p = 2; p <= totalPages; p++) pages.push(p);
        const rest = await runWithConcurrency(pages, 3, (p) =>
          apiPostForm(`${API_BASE}/xlive/mcn-interface/v1/policy26/${endpoint}`, {
            page: String(p),
            page_size: '100',
            month
          }).catch(() => ({ detail: [] }))
        );
        for (const r of rest) {
          if (r && Array.isArray(r.detail)) items.push(...r.detail);
        }
      }
      return { total: Number(first?.total || items.length || 0), items };
    };

    let resolvedMonth = curMonth;
    let ongoingRes = await fetchAllPages('NewAnchorOngoingDetail26', resolvedMonth);
    if (ongoingRes.total === 0) {
      resolvedMonth = prevMonth;
      ongoingRes = await fetchAllPages('NewAnchorOngoingDetail26', resolvedMonth);
    }

    const notLiveRes = await fetchAllPages('NewAnchorNotLiveDetail26', resolvedMonth);

    const map = new Map();
    for (const item of notLiveRes.items) {
      const rec = formatPolicy26Record(item, 'not_live', resolvedMonth);
      if (rec) map.set(rec.uid, rec);
    }
    for (const item of ongoingRes.items) {
      const rec = formatPolicy26Record(item, 'ongoing', resolvedMonth);
      if (rec) map.set(rec.uid, rec);
    }

    policy26Cache.ts = Date.now();
    policy26Cache.month = resolvedMonth;
    policy26Cache.map = map;
    return { month: resolvedMonth, map };
  }

  async function fetchLivingRoomList(myUid, forceRefresh = false) {
    let uid = String(myUid || '').trim();
    if (!uid) {
      const userInfo = await fetchUserInfo().catch(() => null);
      uid = String(userInfo?.uid || '').trim();
    }
    if (
      !forceRefresh &&
      livingCache.map &&
      livingCache.uid === uid &&
      Date.now() - livingCache.ts < LIVING_CACHE_TTL_MS
    ) {
      return livingCache.map;
    }
    const data = await apiFetch(
      `${API_BASE}/xlive/mcn-interface/v1/room/GetLivingRoomList?uid=${encodeURIComponent(
        uid
      )}&order_by=total_income&order_type=desc`
    );
    const map = new Map();
    const groups = [data?.living_room, data?.unusual_room, data?.top_room];
    for (const grp of groups) {
      if (!Array.isArray(grp)) continue;
      for (const room of grp) {
        if (room && room.uid != null) {
          map.set(String(room.uid), room);
        }
      }
    }
    livingCache.ts = Date.now();
    livingCache.uid = uid;
    livingCache.map = map;
    return map;
  }

  function matchesAnchorKeyword(item, search, searchType) {
    const kw = String(search || '').trim();
    if (!kw) return true;
    const st = String(searchType || '2');
    if (st === '1') return String(item.uid || '').includes(kw);
    if (st === '3') return String(item.room_id || '').includes(kw);
    return String(item.uname || '')
      .toLowerCase()
      .includes(kw.toLowerCase());
  }

  async function fetchAnchorsByUids(uids, baseFilters = {}) {
    const uniqueUids = [];
    const seen = new Set();
    for (const raw of uids || []) {
      const u = String(raw || '').trim();
      if (u && !seen.has(u)) {
        seen.add(u);
        uniqueUids.push(u);
      }
    }
    if (uniqueUids.length === 0) return [];

    const kw = String(baseFilters.search || '').trim();
    const kwType = String(baseFilters.searchType || '2');

    const queryPerUid = async (targetUids) => {
      const resList = await runWithConcurrency(targetUids, 5, async (uid) => {
        const data = await fetchAnchorList({
          ...baseFilters,
          search: uid,
          searchType: 1,
          page: 1,
          pageSize: 1
        }).catch(() => null);
        const items = Array.isArray(data?.items) ? data.items : [];
        return items.find((it) => String(it.uid) === uid) || items[0] || null;
      });
      return resList.filter((it) => it && matchesAnchorKeyword(it, kw, kwType));
    };

    if (uniqueUids.length <= 20) {
      return queryPerUid(uniqueUids);
    }

    const first = await fetchAnchorList({
      ...baseFilters,
      page: 1,
      pageSize: 20
    });
    const matched = [];
    const matchedSet = new Set();
    const collect = (items) => {
      for (const it of items || []) {
        const u = String(it?.uid || '');
        if (u && seen.has(u) && !matchedSet.has(u)) {
          matchedSet.add(u);
          matched.push(it);
        }
      }
    };
    collect(first?.items);

    const remainingUids = uniqueUids.filter((u) => !matchedSet.has(u));
    if (remainingUids.length === 0) return matched;

    const totalCount = Number(first?.count || 0);
    const totalPages = Math.min(200, Math.ceil(totalCount / 20));
    const remainingPages = Math.max(0, totalPages - 1);
    if (remainingPages === 0) return matched;

    if (remainingUids.length <= remainingPages) {
      const extra = await queryPerUid(remainingUids);
      for (const it of extra) {
        const u = String(it?.uid || '');
        if (u && !matchedSet.has(u)) {
          matchedSet.add(u);
          matched.push(it);
        }
      }
      return matched;
    }

    const pages = [];
    for (let p = 2; p <= totalPages; p++) pages.push(p);
    await runWithConcurrency(pages, 4, async (p) => {
      if (matchedSet.size >= uniqueUids.length) return null;
      const d = await fetchAnchorList({ ...baseFilters, page: p, pageSize: 20 }).catch(() => null);
      if (d && Array.isArray(d.items)) {
        collect(d.items);
      }
      return null;
    });
    return matched;
  }

  async function fetchFullQuickFilter(filterKey, params = {}) {
    const filters = params.filters || {};
    const forceRefresh = Boolean(params.forceRefresh);
    const now = params.now instanceof Date ? params.now : getShanghaiDate(0);
    const onProgress = typeof params.onProgress === 'function' ? params.onProgress : null;

    const hasTopFilter = Boolean(
      filters.search ||
        (Array.isArray(filters.staffUids) && filters.staffUids.length > 0) ||
        (Array.isArray(filters.areas) && filters.areas.length > 0) ||
        String(filters.isNew ?? '0') !== '0'
    );
    const hasSort = Boolean(filters.orderBy);
    const isLazyLiving = filterKey === 'living' && !hasTopFilter && !hasSort;

    const sig = JSON.stringify({
      k: filterKey,
      ll: isLazyLiving ? 1 : 0,
      s: filters.search || '',
      st: filters.searchType || '2',
      n: String(filters.isNew ?? '0'),
      tr: String(filters.timeRange ?? 20),
      sd: filters.startDate || '',
      ed: filters.endDate || '',
      su: Array.isArray(filters.staffUids) ? filters.staffUids : [],
      ar: Array.isArray(filters.areas) ? filters.areas : [],
      ob: isLazyLiving ? '' : filters.orderBy || '',
      ot: isLazyLiving ? '' : filters.orderType || ''
    });

    const ttl = filterKey === 'living' ? LIVING_CACHE_TTL_MS : CACHE_TTL_MS;
    const cached = quickFilterCache.get(sig);
    if (!forceRefresh && cached && Date.now() - cached.ts < ttl) {
      return cached.value;
    }

    const cacheReturn = (value) => {
      quickFilterCache.set(sig, { ts: Date.now(), value });
      return value;
    };

    const isMonthlyFilter = Number(filters.timeRange) === 15;
    const monthlyBaseFilters = {
      ...filters,
      timeRange: 15,
      startDate: '',
      endDate: ''
    };
    const shouldCacheMonthly =
      !filters.search &&
      (!Array.isArray(filters.staffUids) || filters.staffUids.length === 0) &&
      (!Array.isArray(filters.areas) || filters.areas.length === 0) &&
      String(filters.isNew ?? '0') === '0';

    const scanSortedMonthly = async (orderBy, orderType, rowMatchesFn, shouldStopFn) => {
      const out = [];
      const MAX_PAGES = 200;
      for (let page = 1; page <= MAX_PAGES; page++) {
        if (onProgress) onProgress(`正在按服务端排序拉取第 ${page} 页并提前截断...`);
        const data = await fetchAnchorList({
          ...monthlyBaseFilters,
          orderBy,
          orderType,
          page,
          pageSize: 20
        });
        const items = Array.isArray(data?.items) ? data.items : [];
        const total = Number(data?.count || 0);
        for (const item of items) {
          if (shouldCacheMonthly) {
            monthlyMetricsCache.set(String(item.uid), { ts: Date.now(), value: item });
          }
          if (rowMatchesFn(item)) {
            out.push(item);
          }
        }
        if (items.length < 20 || page * 20 >= total) break;
        const last = items[items.length - 1];
        if (shouldStopFn(last)) break;
      }
      return out;
    };

    if (filterKey === 'living') {
      if (onProgress) onProgress('正在获取全公会实时直播中列表...');
      const livingMap = await fetchLivingRoomList(params.myUid, forceRefresh);
      const allRooms = Array.from(livingMap.values());
      if (isLazyLiving) {
        const stubs = allRooms.map((room) => ({
          uid: room.uid,
          room_id: room.room_id,
          uname: room.uname || '',
          face_url: room.face_url || '',
          is_living: 1,
          _liveStatus: 1,
          _isLivingStub: true,
          _livingIncome: Number(room.total_income || 0),
          _livingTimeSec: Number(room.live_time || 0)
        }));
        return cacheReturn({ rows: stubs, sourceIsMonthly: false, lazyLiving: true });
      }
      const candidateRooms = filters.search
        ? allRooms.filter((r) => matchesAnchorKeyword(r, filters.search, filters.searchType))
        : allRooms;
      const livingUids = candidateRooms.map((r) => String(r.uid));
      const rows = await fetchAnchorsByUids(livingUids, {
        ...filters,
        orderBy: filters.orderBy || 'break_coin',
        orderType: filters.orderType || 'desc'
      });
      return cacheReturn({ rows, sourceIsMonthly: isMonthlyFilter, lazyLiving: false });
    }

    if (filterKey === 'near_2w') {
      const rows = await scanSortedMonthly(
        'break_coin',
        'desc',
        (r) => {
          const c = parseFormattedNum(r.break_coin);
          return c >= 15000 && c < 20000;
        },
        (last) => parseFormattedNum(last.break_coin) < 15000
      );
      return cacheReturn({ rows, sourceIsMonthly: true });
    }

    if (filterKey === 'near_6k') {
      const rows = await scanSortedMonthly(
        'break_coin',
        'desc',
        (r) => {
          const c = parseFormattedNum(r.break_coin);
          return c >= 4000 && c < 6000;
        },
        (last) => parseFormattedNum(last.break_coin) < 4000
      );
      return cacheReturn({ rows, sourceIsMonthly: true });
    }

    if (filterKey === 'policy_ok') {
      const isNewFilter = String(filters.isNew ?? '0');
      const p26Map =
        params.policy26Map instanceof Map
          ? params.policy26Map
          : (await fetchPolicy26NewAnchorMap(forceRefresh)).map;
      const supportMap = params.supportMap instanceof Map ? params.supportMap : null;
      const staffSet =
        Array.isArray(filters.staffUids) && filters.staffUids.length > 0
          ? new Set(filters.staffUids.map(String))
          : null;

      const rowMap = new Map();

      if (isNewFilter !== '1' && now.getDate() >= 20) {
        const monthlyRows = await scanSortedMonthly(
          'valid_live_day',
          'desc',
          (r) => {
            if (parseLiveDays(r.valid_live_day) < 20 || parseLiveHours(r.valid_live_time) < 80) {
              return false;
            }
            const uid = String(r.uid);
            if (Number(r.is_new) !== 1) return true;
            const rec = p26Map.get(uid);
            return !rec || rec.status === 'finished';
          },
          (last) => parseLiveDays(last.valid_live_day) < 20
        );
        for (const r of monthlyRows) {
          rowMap.set(String(r.uid), r);
        }
      }

      if (isNewFilter !== '2') {
        const newOkUids = [];
        for (const [uid, rec] of p26Map.entries()) {
          if (!rec || rec.status !== 'ongoing') continue;
          if (staffSet && rec.staffUid && !staffSet.has(rec.staffUid)) continue;
          const prog = computeMonthlyPolicyProgress(null, {
            now,
            isNew: true,
            policy26Record: rec,
            supportRecord: supportMap?.get(uid) || null,
            hasTodayValidDay: false
          });
          if (prog.achievedDurationTier >= 1) {
            newOkUids.push(uid);
          }
        }
        if (newOkUids.length > 0) {
          if (onProgress) onProgress(`正在同步 ${newOkUids.length} 名周期达标新主播数据...`);
          const newRows = await fetchAnchorsByUids(newOkUids, {
            ...monthlyBaseFilters,
            isNew: '1'
          });
          for (const r of newRows) {
            if (Number(r.is_new) === 1) {
              rowMap.set(String(r.uid), r);
            }
          }
        }
      }

      const rows = Array.from(rowMap.values());
      let newOk = 0;
      let oldTier1 = 0;
      let tier2 = 0;
      let tier3 = 0;
      for (const r of rows) {
        if (Number(r.is_new) === 1) {
          newOk += 1;
        } else {
          oldTier1 += 1;
          const d = parseLiveDays(r.valid_live_day);
          const h = parseLiveHours(r.valid_live_time);
          if (d >= 22 && h >= 100) tier2 += 1;
          if (d >= 25 && h >= 125) tier3 += 1;
        }
      }
      return cacheReturn({
        rows,
        sourceIsMonthly: true,
        tierStats: {
          total: rows.length,
          newOk,
          oldTier1,
          tier1: rows.length,
          tier2,
          tier3,
          beforeDay20: now.getDate() < 20 && isNewFilter === '2'
        }
      });
    }

    if (filterKey === 'policy_impossible') {
      const isNewFilter = String(filters.isNew ?? '0');
      const p26Map =
        params.policy26Map instanceof Map
          ? params.policy26Map
          : (await fetchPolicy26NewAnchorMap(forceRefresh)).map;
      const supportMap = params.supportMap instanceof Map ? params.supportMap : null;
      const staffSet =
        Array.isArray(filters.staffUids) && filters.staffUids.length > 0
          ? new Set(filters.staffUids.map(String))
          : null;

      const seenMap = new Map();

      if (isNewFilter !== '1') {
        const year = now.getFullYear();
        const month = now.getMonth() + 1;
        const dayOfMonth = now.getDate();
        const daysInMonth = new Date(year, month, 0).getDate();
        const maxPossibleAddDays = Math.max(0, daysInMonth - dayOfMonth + 1);
        const endOfMonth = new Date(year, month, 0, 23, 59, 59, 999);
        const remainingMonthHours = Math.max(0, (endOfMonth.getTime() - now.getTime()) / 3600000);

        const matchOldOrFallback = (r) => {
          if (Number(r.is_new) !== 1) return true;
          if (isNewFilter === '2') return false;
          const rec = p26Map.get(String(r.uid));
          return !rec || rec.status === 'finished';
        };

        if (maxPossibleAddDays < 20) {
          const minReqDays = 20 - maxPossibleAddDays;
          const byDays = await scanSortedMonthly(
            'valid_live_day',
            'asc',
            (r) => parseLiveDays(r.valid_live_day) < minReqDays && matchOldOrFallback(r),
            (last) => parseLiveDays(last.valid_live_day) >= minReqDays
          );
          for (const r of byDays) seenMap.set(String(r.uid), r);
        }

        if (remainingMonthHours < 80) {
          const minReqHours = 80 - remainingMonthHours;
          const byHours = await scanSortedMonthly(
            'valid_live_time',
            'asc',
            (r) => parseLiveHours(r.valid_live_time) < minReqHours && matchOldOrFallback(r),
            (last) => parseLiveHours(last.valid_live_time) >= minReqHours
          );
          for (const r of byHours) seenMap.set(String(r.uid), r);
        }
      }

      if (isNewFilter !== '2') {
        const impUids = [];
        for (const [uid, rec] of p26Map.entries()) {
          if (!rec || rec.status !== 'ongoing') continue;
          if (staffSet && rec.staffUid && !staffSet.has(rec.staffUid)) continue;
          const prog = computeMonthlyPolicyProgress(null, {
            now,
            isNew: true,
            policy26Record: rec,
            supportRecord: supportMap?.get(uid) || null,
            hasTodayValidDay: false
          });
          if (prog.durationTiers[0] && !prog.durationTiers[0].canAchieve) {
            impUids.push(uid);
          }
        }
        if (impUids.length > 0) {
          if (onProgress) onProgress(`正在同步 ${impUids.length} 名周期不可达新主播数据...`);
          const newRows = await fetchAnchorsByUids(impUids, {
            ...monthlyBaseFilters,
            isNew: '1'
          });
          for (const r of newRows) {
            if (Number(r.is_new) === 1) {
              seenMap.set(String(r.uid), r);
            }
          }
        }
      }

      return cacheReturn({ rows: Array.from(seenMap.values()), sourceIsMonthly: true });
    }

    if (filterKey === 'policy26') {
      if (String(filters.isNew ?? '0') === '2') {
        return cacheReturn({ rows: [], sourceIsMonthly: isMonthlyFilter });
      }
      const p26Map =
        params.policy26Map instanceof Map
          ? params.policy26Map
          : (await fetchPolicy26NewAnchorMap(forceRefresh)).map;
      const staffSet =
        Array.isArray(filters.staffUids) && filters.staffUids.length > 0
          ? new Set(filters.staffUids.map(String))
          : null;
      const candidateUids = [];
      for (const [uid, rec] of p26Map.entries()) {
        if (!rec || rec.status === 'finished') continue;
        if (staffSet && rec.staffUid && !staffSet.has(rec.staffUid)) continue;
        candidateUids.push(uid);
      }
      if (onProgress) onProgress(`正在拉取26年新主播任务列表（${candidateUids.length}名候选）...`);
      const rows = await fetchAnchorsByUids(candidateUids, {
        ...filters,
        isNew: '1'
      });
      return cacheReturn({ rows, sourceIsMonthly: isMonthlyFilter });
    }

    if (filterKey === 'suggest_report') {
      if (String(filters.isNew ?? '0') === '2') {
        return cacheReturn({ rows: [], sourceIsMonthly: isMonthlyFilter });
      }
      const supportMap =
        params.supportMap instanceof Map
          ? params.supportMap
          : await fetchNewAnchorSupportMap(params.guildId, forceRefresh);
      const candidateUids = [];
      for (const [uid, sup] of supportMap.entries()) {
        if (sup && sup.reportSuggest === '建议提报') {
          candidateUids.push(uid);
        }
      }
      if (onProgress) onProgress(`正在匹配建议提报优质主播（${candidateUids.length}名候选）...`);
      const rows = await fetchAnchorsByUids(candidateUids, {
        ...filters,
        isNew: '1'
      });
      return cacheReturn({ rows, sourceIsMonthly: isMonthlyFilter });
    }

    return cacheReturn({ rows: [], sourceIsMonthly: isMonthlyFilter });
  }

  function clearEnrichCache() {
    anchorDetailCache.clear();
    roomInfoCache.clear();
    qualityHistoryCache.clear();
    sessionHistoryCache.clear();
    monthlyMetricsCache.clear();
    quickFilterCache.clear();
    sumDataCache.clear();
    livingCache.ts = 0;
    livingCache.uid = '';
    livingCache.map = null;
    supportCache.ts = 0;
    supportCache.gid = '';
    supportCache.map = null;
    policy26Cache.ts = 0;
    policy26Cache.month = '';
    policy26Cache.map = null;
  }

  window.GalaxyAnchorHelperApi = {
    getOffsetYmd,
    getOffsetYmdDash,
    shortDateTime,
    shortDate,
    parseLiveDays,
    parseLiveHours,
    computeMonthlyPolicyProgress,
    fetchUserInfo,
    fetchStaffOptions,
    fetchAreaList,
    fetchAnchorList,
    fetchSumData,
    fetchLivingRoomList,
    fetchAnchorsByUids,
    fetchFullQuickFilter,
    enrichAnchor,
    formatSupportRecord,
    fetchNewAnchorSupportMap,
    formatPolicy26Record,
    fetchPolicy26NewAnchorMap,
    fetchQualityModelHistory,
    fetchQualifiedSessionHistory,
    runWithConcurrency,
    clearEnrichCache
  };
})();
