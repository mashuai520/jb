/*
 * ikuuu (SSPANEL) 每日签到 —— Cookie 版
 * 站点 2026 年起登录接入极验 Geetest V4，账密接口无法自动过验证；
 * 改为抓包/手动保存浏览器登录后的完整 Cookie，直接 POST /user/checkin。
 * 参考：a162276220/ikuuu_checkIn、LeaderOnePro/jichang_checkin
 */
(function () {
  'use strict';

  var STORE_KEY = 'ikuuu_cookie';
  var DEFAULT_DOMAIN = 'https://ikuuu.top';
  var FALLBACK_DOMAINS = ['https://ikuuu.pw', 'https://ikuuu.top'];
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  var ALREADY_HINTS = ['已经签到', '已签到', '签到过了', '已打卡', 'already'];
  var SUCCESS_HINTS = ['签到成功', '获得', '流量', 'success'];

  function log(s) {
    if (typeof console !== 'undefined' && console.log) console.log('[ikuuu] ' + s);
  }

  function notify(title, body) {
    try {
      if (typeof $notification !== 'undefined' && $notification && $notification.post) {
        $notification.post(title, '', body);
      } else if (typeof $notify !== 'undefined') {
        $notify(title, '', body);
      }
    } catch (e) {}
  }

  function readStore(k) {
    try { return $persistentStore.read(k) || ''; } catch (e) { return ''; }
  }
  function writeStore(v, k) {
    try { $persistentStore.write(v, k); } catch (e) {}
  }

  function hostFromUrl(url) {
    var m = String(url || '').match(/^https?:\/\/([^\/:?#]+)/i);
    return m ? m[1] : '';
  }

  function cookieValue(cookie, name) {
    var re = new RegExp('(?:^|;\\s*)' + name + '=([^;]*)', 'i');
    var m = String(cookie || '').match(re);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function cleanArg(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/^\[/, '').replace(/\]$/, '')
      .replace(/^["']|["']$/g, '').trim();
  }

  function parseArgs() {
    var raw = (typeof $argument !== 'undefined') ? $argument : '';
    var arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (raw && typeof raw === 'object') {
      arr = [
        raw.cookie || raw.Cookie || raw['手动Cookie'] || '',
        raw.domain || raw.Domain || raw['面板域名'] || '',
        raw.node || raw.Node || raw['代理节点'] || ''
      ];
    } else {
      var s = String(raw).trim();
      if (s.charAt(0) === '[') {
        try { arr = JSON.parse(s); } catch (e) { arr = s.replace(/^\[|\]$/g, '').split(','); }
      } else {
        arr = [s];
      }
    }
    if (!Array.isArray(arr)) arr = [arr];
    return {
      cookie: cleanArg(arr[0]),
      domain: cleanArg(arr[1]),
      node: cleanArg(arr[2])
    };
  }

  function normalizeDomain(d) {
    d = cleanArg(d).replace(/\/+$/, '');
    if (!d) return '';
    if (!/^https?:\/\//i.test(d)) d = 'https://' + d;
    return d;
  }

  function httpPost(url, headers, node) {
    return new Promise(function (resolve) {
      // Loon $httpClient.timeout 单位为毫秒（脚本默认 2000ms，cron 行 timeout=60s）
      // insecure: true 允许不受信任的 TLS 证书，规避 MITM / 直连劫持导致的 certificate verify failed
      var req = { url: url, headers: headers, timeout: 15000, insecure: true };
      if (node) req.node = node;
      function cb(error, response, data) {
        if (error) return resolve({ error: String(error) });
        resolve({ status: response && response.status, headers: response && response.headers || {}, data: String(data || '') });
      }
      if ($httpClient && $httpClient.post) $httpClient.post(req, cb);
      else resolve({ error: '当前环境不支持 $httpClient.post' });
    });
  }

  /* ============ 抓包模式：保存浏览器登录态 Cookie ============ */
  function captureMode() {
    var headers = ($request && $request.headers) || {};
    var cookie = headers.Cookie || headers.cookie || '';
    if (!cookie || cookie.indexOf('uid=') === -1 || cookie.indexOf('key=') === -1) {
      log('请求未包含 ikuuu 登录态 Cookie（需 uid 与 key），忽略');
      return;
    }
    var domain = hostFromUrl($request.url);
    if (!domain || domain.indexOf('ikuuu') === -1) return;

    var email = cookieValue(cookie, 'email');
    var expireIn = cookieValue(cookie, 'expire_in');
    var expireText = '';
    if (expireIn && /^\d+$/.test(expireIn)) {
      var d = new Date(Number(expireIn) * 1000);
      if (!isNaN(d.getTime())) expireText = d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
    }

    var saved = null;
    try { saved = JSON.parse(readStore(STORE_KEY)); } catch (e) {}
    if (saved && saved.cookie === cookie && saved.domain === domain) {
      log('Cookie 与上次抓取相同，不重复通知');
      return;
    }
    writeStore(JSON.stringify({ domain: domain, cookie: cookie, email: email, expireIn: expireIn }), STORE_KEY);

    var body = '域名: ' + domain + '\n' +
               (email ? '账号: ' + email + '\n' : '') +
               (expireText ? '过期: ' + expireText + '\n' : '') +
               '完整 Cookie 已保存，签到时自动使用（通知可能被系统截断，请勿从通知复制）\n' +
               '可关闭「抓取Cookie开关」';
    notify('🔑 ikuuu Cookie 已获取', body);
    log('已保存登录态 Cookie: ' + domain + (email ? ' / ' + email : ''));
    log('完整 Cookie: ' + cookie);
  }

  /* ============ 定时模式：POST /user/checkin ============ */
  function classify(data, msg) {
    var i;
    for (i = 0; i < ALREADY_HINTS.length; i++) {
      if (msg.indexOf(ALREADY_HINTS[i]) !== -1) return 'already';
    }
    var code = data.ret !== undefined ? data.ret : data.code;
    if (code === 1 || code === 200 || code === '1' || code === '200') return 'success';
    for (i = 0; i < SUCCESS_HINTS.length; i++) {
      if (msg.indexOf(SUCCESS_HINTS[i]) !== -1) return 'success';
    }
    return 'failure';
  }

  async function checkOne(domain, cookie, label, node) {
    var tag = label || cookieValue(cookie, 'email') || normalizeDomain(domain);
    var bases = [normalizeDomain(domain) || DEFAULT_DOMAIN];
    for (var k = 0; k < FALLBACK_DOMAINS.length; k++) {
      if (bases.indexOf(FALLBACK_DOMAINS[k]) === -1) bases.push(FALLBACK_DOMAINS[k]);
    }
    var lastErr = '';
    for (var i = 0; i < bases.length; i++) {
      var base = bases[i];
      var headers = {
        'Cookie': cookie,
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'X-Requested-With': 'XMLHttpRequest',
        'Origin': base,
        'Referer': base + '/user'
      };
      log('请求 ' + base + '/user/checkin' + (node ? '（节点 ' + node + '）' : ''));
      var r = await httpPost(base + '/user/checkin', headers, node);
      if (r.error) { lastErr = r.error; continue; }

      if (r.status === 301 || r.status === 302 || r.status === 303 || r.status === 307 ||
          (r.headers && r.headers.Location && String(r.headers.Location).indexOf('/auth/login') !== -1)) {
        return '❌ ' + tag + '：Cookie 已失效，请重新登录抓取';
      }

      var raw = r.data || '';
      var data = null;
      try { data = JSON.parse(raw); } catch (e) {}
      if (!data || typeof data !== 'object') {
        if (raw.indexOf('最新域名') !== -1 || raw.indexOf('域名发布页') !== -1) {
          return '❌ ' + tag + '：' + base + ' 是域名发布页，请在「面板域名」填最新面板地址';
        }
        return '❌ ' + tag + '：签到接口返回非 JSON（HTTP ' + r.status + '），Cookie 可能已失效';
      }

      var msg = data.msg || JSON.stringify(data).slice(0, 200);
      var st = classify(data, msg);
      if (st === 'already') return '✅ ' + tag + '：今天已签到（' + msg + '）';
      if (st === 'success') return '✅ ' + tag + '：' + msg;
      return '❌ ' + tag + '：签到失败（' + msg + '）';
    }
    var hint = /certificate|SSL|TLSError/i.test(lastErr)
      ? '（TLS 证书校验失败：请确认已安装并信任 Loon MITM 证书，或在「代理节点」填 Loon 策略组名走代理）'
      : '（若直连不通，请在「代理节点」填 Loon 策略组名）';
    return '❌ ' + tag + '：网络错误 ' + lastErr + hint;
  }

  async function queryMode() {
    var args = parseArgs();
    var saved = null;
    try { saved = JSON.parse(readStore(STORE_KEY)); } catch (e) {}

    var manual = args.cookie.replace(/^\[|\]$/g, '').trim();
    if (manual.indexOf('=') === -1) manual = '';
    var cookies = [];
    if (manual) {
      cookies = manual.split(/\|\||&&/).map(function (x) { return x.trim(); }).filter(Boolean);
    } else if (saved && saved.cookie) {
      cookies = [saved.cookie];
    }

    if (!cookies.length) {
      var hint = '未找到 ikuuu 登录态 Cookie。请浏览器登录 ikuuu 面板后，把完整 Cookie 填进「手动Cookie」参数，或在 Loon 中抓包一次。';
      log('⚠️ ' + hint);
      notify('🛩 ikuuu 签到', hint);
      return;
    }

    var domain = args.domain || (saved && saved.domain) || DEFAULT_DOMAIN;
    log('开始签到，共 ' + cookies.length + ' 个账号，面板 ' + normalizeDomain(domain));
    var lines = [];
    for (var i = 0; i < cookies.length; i++) {
      lines.push(await checkOne(domain, cookies[i], cookies.length > 1 ? '账号' + (i + 1) : '', args.node));
    }
    var title = lines.some(function (l) { return l.indexOf('❌') === 0; }) ? '🛩 ikuuu 签到异常' : '🛩 ikuuu 签到';
    var body = lines.join('\n');
    log(body);
    notify(title, body);
  }

  (async function () {
    try {
      if (typeof $request !== 'undefined' && $request && $request.url) captureMode();
      else await queryMode();
    } catch (e) {
      log('异常: ' + (e && e.message ? e.message : e));
      notify('🛩 ikuuu 签到异常', String(e && e.message ? e.message : e));
    } finally {
      if (typeof $done !== 'undefined') $done({});
    }
  })();
})();
