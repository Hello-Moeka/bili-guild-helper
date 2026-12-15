(function () {
  'use strict';

  const win = window;
  if (/^\/galaxy(\/|$)/.test(win.location.pathname || '')) return;
  if (win.__gahStealthInstalled) return;
  win.__gahStealthInstalled = true;

  var httpHook = (function () {
    var module = { exports: {} };
    // 阻断列表: 命中则不真发, 伪造成功响应(在线心跳, 不需要服务端响应)
    const BLOCKED_URLS = [
      'data.bilivideo.com/log/web/' // 在线心跳: te9Kl(进房首包+签名校验)、s82Tq(周期心跳)
    ];

    // getInfoByUser 的 room_id 换成假号 27227: 服务端以为你进假房间, 不广播进房, 但仍返回有效响应
    const FAKE_ROOM = '27227';

    function shouldBlock(url) {
      if (!url || typeof url !== 'string') return false;
      return BLOCKED_URLS.some((u) => url.includes(u));
    }

    function fakeResponseText() {
      return '{"code":0,"message":"OK","data":{}}';
    }

    function installHttpHook(targetWin, cfg, onIntercept) {
      wrapXhr(targetWin, cfg, onIntercept);
      wrapFetch(targetWin, cfg, onIntercept);
    }

    function wrapXhr(targetWin, cfg, onIntercept) {
      const Orig = targetWin.XMLHttpRequest;
      if (!Orig) return;
      const origOpen = Orig.prototype.open;
      const origSend = Orig.prototype.send;

      Orig.prototype.open = function (_method, url) {
        this.__bls_url = url;
        // 捕获弹幕 history API URL, 供 ws-hook 弹幕脱敏修复使用
        try {
          if (cfg.getStealth() && url && String(url).includes('history') && !String(url).includes('|')) {
            targetWin.__blsHistoryApi = String(url);
          }
        } catch (_e) {}
        return origOpen.apply(this, arguments);
      };

      Orig.prototype.send = function () {
        if (cfg.getStealth() && shouldBlock(this.__bls_url)) {
          try {
            if (onIntercept) onIntercept();
            const fake = fakeResponseText();
            const self = this;
            const props = ['readyState', 'status', 'responseText', 'response'];
            for (const p of props) {
              try {
                Object.defineProperty(self, p, { configurable: true, writable: true });
              } catch (_e) {}
            }
            self.readyState = 4;
            self.status = 200;
            self.responseText = fake;
            self.response = fake;
            try {
              self.dispatchEvent(new targetWin.Event('readystatechange'));
            } catch (_e) {}
            try {
              self.dispatchEvent(new targetWin.Event('load'));
            } catch (_e) {}
            if (typeof self.onreadystatechange === 'function') self.onreadystatechange();
            if (typeof self.onload === 'function') self.onload();
            return;
          } catch (_e) {
            /* 失败降级: 真发 */
          }
        }
        return origSend.apply(this, arguments);
      };
    }

    function wrapFetch(targetWin, cfg, onIntercept) {
      const Orig = targetWin.fetch;
      if (!Orig) return;
      targetWin.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';

        if (cfg.getStealth()) {
          // getInfoByUser: 把真实 room_id 换成假号, 服务端不广播进房
          if (typeof input === 'string' && input.includes('getInfoByUser')) {
            const m = targetWin.location.pathname.match(/^\/(\d+)/);
            if (m && m[1] !== FAKE_ROOM) {
              input = input.replace(new RegExp('room_id=' + m[1]), 'room_id=' + FAKE_ROOM);
              if (onIntercept) onIntercept();
            }
          }
          // getDanmuInfo: 不带 cookie, 拿游客弹幕 token
          if (typeof input === 'string' && input.includes('getDanmuInfo')) {
            init = init || {};
            init.credentials = 'omit';
            if (onIntercept) onIntercept();
          }
          // 在线心跳: 阻断
          if (shouldBlock(url)) {
            if (onIntercept) onIntercept();
            const text = fakeResponseText();
            if (typeof targetWin.Response === 'function') {
              try {
                return Promise.resolve(
                  new targetWin.Response(text, {
                    status: 200,
                    headers: { 'content-type': 'application/json' }
                  })
                );
              } catch (_e) {}
            }
            return Promise.resolve({
              ok: true,
              status: 200,
              text: function () {
                return Promise.resolve(text);
              },
              json: function () {
                return Promise.resolve(JSON.parse(text));
              }
            });
          }
        }
        return Orig.call(this, input, init);
      };
    }

    module.exports = { BLOCKED_URLS, shouldBlock, fakeResponseText, installHttpHook };
    return module.exports;
  })();

  var wsHook = (function () {
    var module = { exports: {} };
    const HEADER_LEN = 16;

    function parsePacket(buf) {
      const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      if (bytes.length < HEADER_LEN) return null;
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const packetLength = dv.getUint32(0);
      const headerLength = dv.getUint16(4);
      const protoVer = dv.getUint16(6);
      const op = dv.getUint32(8);
      const seq = dv.getUint32(12);
      if (bytes.length < packetLength) return null;
      const body = bytes.slice(headerLength, packetLength);
      return { packetLength, headerLength, protoVer, op, seq, body };
    }

    function buildPacket(op, body, protoVer, seq) {
      if (protoVer === undefined) protoVer = 1;
      if (seq === undefined) seq = 1;
      const bodyBytes = body instanceof Uint8Array ? body : new TextEncoder().encode(String(body));
      const total = HEADER_LEN + bodyBytes.length;
      const out = new Uint8Array(total);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, total);
      dv.setUint16(4, HEADER_LEN);
      dv.setUint16(6, protoVer);
      dv.setUint32(8, op);
      dv.setUint32(12, seq);
      out.set(bodyBytes, HEADER_LEN);
      return out;
    }

    function bodyToJson(body) {
      try {
        const text = new TextDecoder('utf-8').decode(body);
        return JSON.parse(text);
      } catch (_e) {
        return null;
      }
    }

    function rewriteAuthPacket(buf, newUid) {
      try {
        const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        const p = parsePacket(bytes);
        if (!p || p.op !== 7) return null;
        const json = bodyToJson(p.body);
        if (!json || !('uid' in json)) return null;
        json.uid = newUid;
        return buildPacket(7, JSON.stringify(json), p.protoVer, p.seq);
      } catch (_e) {
        return null;
      }
    }

    function startDanmakuRepair(targetWin, getHistoryApi) {
      const doc = targetWin.document;
      let historyCache = null;
      let pendingRequest = null;
      let failureUntil = 0;
      const HISTORY_CACHE_TTL = 60000;
      const HISTORY_MAX_RETRY = 5;
      const HISTORY_RETRY_INTERVAL = 1000;
      const HISTORY_FAIL_COOLDOWN = 10000;

      function fetchHistoryMap(api, attempt) {
        return new Promise(function (resolve) {
          function retryOrFail() {
            if (attempt < HISTORY_MAX_RETRY) {
              setTimeout(function () {
                fetchHistoryMap(api, attempt + 1).then(resolve);
              }, HISTORY_RETRY_INTERVAL);
            } else {
              resolve(null);
            }
          }
          let xhr;
          try {
            xhr = new targetWin.XMLHttpRequest();
          } catch (_e) {
            return retryOrFail();
          }
          xhr.open('GET', api);
          xhr.withCredentials = true;
          xhr.onreadystatechange = function () {
            if (xhr.readyState !== 4) return;
            let ctMap = null;
            if (xhr.status === 200) {
              try {
                const json = JSON.parse(xhr.responseText);
                const list = json && json.data && json.data.room;
                if (json && json.code === 0 && Array.isArray(list)) {
                  ctMap = new targetWin.Map();
                  for (let i = 0; i < list.length; i++) {
                    const item = list[i];
                    const ct = item && item.check_info && item.check_info.ct;
                    if (ct != null) ctMap.set(ct, { uid: item.uid, name: item.nickname });
                  }
                }
              } catch (_e) {}
            }
            if (ctMap) resolve(ctMap);
            else retryOrFail();
          };
          try {
            xhr.send();
          } catch (_e) {
            retryOrFail();
          }
        });
      }

      function getHistoryMap(forceRefresh) {
        const api = getHistoryApi();
        if (!api) return Promise.resolve(null);
        if (
          !forceRefresh &&
          historyCache &&
          historyCache.api === api &&
          Date.now() - historyCache.timestamp < HISTORY_CACHE_TTL
        ) {
          return Promise.resolve(historyCache.ctMap);
        }
        if (Date.now() < failureUntil) return Promise.resolve(null);
        if (pendingRequest) return pendingRequest;
        pendingRequest = fetchHistoryMap(api, 0).then(function (ctMap) {
          if (ctMap) {
            historyCache = { ctMap: ctMap, timestamp: Date.now(), api: api };
          } else {
            failureUntil = Date.now() + HISTORY_FAIL_COOLDOWN;
          }
          pendingRequest = null;
          return ctMap;
        });
        return pendingRequest;
      }

      function reviseDanmakuName(el, retry) {
        retry = retry || 0;
        getHistoryMap(retry > 0).then(function (ctMap) {
          if (!ctMap) return;
          const ct = el.getAttribute('data-ct');
          if (ct == null || ct.length === 0) return;
          const info = ctMap.get(ct);
          if (!info) {
            if (retry < HISTORY_MAX_RETRY) {
              setTimeout(function () {
                reviseDanmakuName(el, retry + 1);
              }, HISTORY_RETRY_INTERVAL);
            }
            return;
          }
          el.setAttribute('data-uname', info.name);
          el.setAttribute('data-uid', String(info.uid));
          const name = el.getElementsByClassName('user-name')[0];
          if (name) name.textContent = info.name + ' : ';
        });
      }

      function observeChat() {
        const container = doc.getElementById('chat-items');
        if (!container) return false;
        new targetWin.MutationObserver(function (mutations) {
          mutations.forEach(function (m) {
            m.addedNodes.forEach(function (el) {
              try {
                if (!el || !el.classList || !el.classList.value || !el.classList.value.includes('danmaku')) {
                  return;
                }
                const ct = el.getAttribute('data-ct');
                if (ct != null && ct.length === 0) el.style.display = 'none';
                if (el.getAttribute('data-uid') === '0') reviseDanmakuName(el);
              } catch (_e) {}
            });
          });
        }).observe(container, { childList: true });
        return true;
      }

      if (!observeChat()) {
        const timer = targetWin.setInterval(function () {
          if (observeChat()) targetWin.clearInterval(timer);
        }, 1000);
        setTimeout(function () {
          targetWin.clearInterval(timer);
        }, 15000);
      }
    }

    function installWsHook(targetWin, cfg, onIntercept) {
      const Orig = targetWin.WebSocket;
      if (!Orig) return;

      const Proxied = new Proxy(Orig, {
        construct(target, args) {
          const ws = Reflect.construct(target, args);
          const origSend = ws.send ? ws.send.bind(ws) : null;
          if (origSend) {
            ws.send = function (data) {
              try {
                if (cfg.getStealth()) {
                  const rewritten = rewriteAuthPacket(data, 0);
                  if (rewritten) {
                    if (onIntercept) onIntercept();
                    return origSend(rewritten);
                  }
                }
              } catch (_e) {
                /* 任何异常原样透传 */
              }
              return origSend(data);
            };
          }
          if (cfg.getStealth()) {
            try {
              startDanmakuRepair(targetWin, function () {
                return targetWin.__blsHistoryApi || null;
              });
            } catch (_e) {}
          }
          return ws;
        }
      });

      targetWin.WebSocket = Proxied;
    }

    module.exports = { rewriteAuthPacket, installWsHook, parsePacket, buildPacket, bodyToJson };
    return module.exports;
  })();

  var cfg = {
    getStealth: function () {
      return true;
    }
  };
  var interceptCount = 0;
  var onIntercept = function () {
    interceptCount++;
  };

  try {
    httpHook.installHttpHook(win, cfg, onIntercept);
  } catch (e) {
    console.warn('[BLS] HTTP hook 失败', e);
  }
  try {
    wsHook.installWsHook(win, cfg, onIntercept);
  } catch (e) {
    console.warn('[BLS] WS hook 失败', e);
  }
})();
