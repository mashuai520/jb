/**
 * 网易云音乐 · Cookie 抓取 + 每日收益查询（Loon / QX / Surge）
 *
 * 两种运行模式（由运行环境自动判断）：
 * 1. 抓包模式（http-request）：从请求头 Cookie 提取 MUSIC_U 与完整 Cookie，
 *    持久化保存供定时查询使用；同一 Cookie 只弹一次通知。
 * 2. 定时查询模式（cron 09:30）：读取已保存的 Cookie，按 ncmm / ncmm-actions
 *    相同口径调用网易云 eapi 接口，查询云贝今日收益/余额、成长值今日/累计，
 *    日志输出「[今日收益] 云贝 +X / Y | 成长值 A / B」，通知标题「🎵 网易云查询」。
 *
 * 纯原生 JS 实现 MD5 + AES-128-ECB（eapi 签名），无任何第三方依赖。
 */

(async function () {
  'use strict';

  var STORE_MUSIC_U = 'WYY_MUSIC_U_LAST';
  var STORE_SEEN = 'WYY_MUSIC_U_SEEN';
  var STORE_FULL_CK = 'WYY_FULL_COOKIE';
  var EAPI_KEY = 'e82ckenh8dichen8';
  var EAPI_HOST = 'https://interface3.music.163.com';

  function log(s) {
    console.log('[网易云] ' + s);
  }
  function notify(title, subtitle, body) {
    console.log(title + '\n' + subtitle + '\n' + body);
    try {
      if (typeof $notification !== 'undefined' && $notification && $notification.post) $notification.post(title, subtitle, body);
      else if (typeof $notify !== 'undefined') $notify(title, subtitle, body);
    } catch (e) {}
  }
  function readStore(key) {
    try {
      if (typeof $persistentStore !== 'undefined') return $persistentStore.read(key) || '';
      if (typeof $prefs !== 'undefined') return $prefs.valueForKey(key) || '';
    } catch (e) {}
    return '';
  }
  function writeStore(val, key) {
    try {
      if (typeof $persistentStore !== 'undefined') return $persistentStore.write(val, key);
      if (typeof $prefs !== 'undefined') return $prefs.setValueForKey(val, key);
    } catch (e) {}
  }

  /* ==================== 纯 JS MD5 + AES-128-ECB ==================== */

  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        var c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xDC00 && c2 <= 0xDFFF) {
          var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
          out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
          i++;
          continue;
        }
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  function md5Hex(str) {
    var bytes = utf8Bytes(str);
    var len = bytes.length;
    var bitLen = len * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push(bitLen & 255, (bitLen >>> 8) & 255, (bitLen >>> 16) & 255, (bitLen >>> 24) & 255,
               (bitLen / 0x100000000) & 255, (bitLen / 0x10000000000) & 255,
               (bitLen / 0x1000000000000) & 255, (bitLen / 0x100000000000000) & 255);
    var K = [
      0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,
      0x698098d8,0x8b44f7af,0xffff5bb1,0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,
      0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x02441453,0xd8a1e681,0xe7d3fbc8,
      0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,
      0xfffa3942,0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,
      0x289b7ec6,0xeaa127fa,0xd4ef3085,0x04881d05,0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,
      0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,0x85845dd1,
      0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391
    ];
    var S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
             5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
             4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
             6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    function rotl(x, n) { return (x << n) | (x >>> (32 - n)); }
    for (var off = 0; off < bytes.length; off += 64) {
      var M = [];
      for (var j = 0; j < 16; j++) {
        M[j] = bytes[off + j * 4] | (bytes[off + j * 4 + 1] << 8) |
               (bytes[off + j * 4 + 2] << 16) | (bytes[off + j * 4 + 3] << 24);
      }
      var A = a0, B = b0, C = c0, D = d0;
      for (var i = 0; i < 64; i++) {
        var F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        var tmp = (A + F + K[i] + M[g]) | 0;
        A = D; D = C; C = B;
        B = (B + rotl(tmp, S[i])) | 0;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    var words = [a0, b0, c0, d0], hex = '';
    for (var k = 0; k < 4; k++) {
      var w = words[k] >>> 0;
      for (var b = 0; b < 4; b++) {
        var v = (w >>> (b * 8)) & 255;
        hex += (v < 16 ? '0' : '') + v.toString(16);
      }
    }
    return hex;
  }

  var SBOX = [
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
  ];
  var RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];

  function xtime(x) { return ((x << 1) ^ ((x & 0x80) ? 0x1b : 0)) & 0xff; }

  function aes128EcbEncryptHex(text, keyStr) {
    var key = utf8Bytes(keyStr);
    var w = [];
    for (var i = 0; i < 4; i++) w.push([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]);
    for (var r = 4; r < 44; r++) {
      var t = w[r - 1].slice();
      if (r % 4 === 0) {
        t = [SBOX[t[1]], SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
        t[0] ^= RCON[r / 4 - 1];
      }
      w.push([w[r - 4][0] ^ t[0], w[r - 4][1] ^ t[1], w[r - 4][2] ^ t[2], w[r - 4][3] ^ t[3]]);
    }
    var rk = [];
    for (var x = 0; x < 44; x++) for (var y = 0; y < 4; y++) rk.push(w[x][y]);

    var data = utf8Bytes(text);
    var pad = 16 - (data.length % 16);
    for (var p = 0; p < pad; p++) data.push(pad);
    var out = '';
    for (var off = 0; off < data.length; off += 16) {
      var s = [];
      for (var c = 0; c < 16; c++) s[c] = data[off + c] ^ rk[c];
      for (var round = 1; round <= 10; round++) {
        for (var b = 0; b < 16; b++) s[b] = SBOX[s[b]];
        s = [s[0], s[5], s[10], s[15], s[4], s[9], s[14], s[3],
             s[8], s[13], s[2], s[7], s[12], s[1], s[6], s[11]];
        if (round !== 10) {
          for (var col = 0; col < 4; col++) {
            var i0 = col * 4, i1 = i0 + 1, i2 = i0 + 2, i3 = i0 + 3;
            var a0 = s[i0], a1 = s[i1], a2 = s[i2], a3 = s[i3];
            var u = a0 ^ a1 ^ a2 ^ a3;
            s[i0] = a0 ^ u ^ xtime(a0 ^ a1);
            s[i1] = a1 ^ u ^ xtime(a1 ^ a2);
            s[i2] = a2 ^ u ^ xtime(a2 ^ a3);
            s[i3] = a3 ^ u ^ xtime(a3 ^ a0);
          }
        }
        for (var n = 0; n < 16; n++) s[n] ^= rk[16 * round + n];
      }
      for (var h = 0; h < 16; h++) {
        var v = s[h];
        out += (v < 16 ? '0' : '') + v.toString(16).toUpperCase();
      }
    }
    return out;
  }

  /* ==================== eapi 请求 ==================== */

  function getCookieVal(cookie, name) {
    var m = String(cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  function eapiPost(uriApi, obj, cookie, cb) {
    var musicU = getCookieVal(cookie, 'MUSIC_U');
    var csrf = getCookieVal(cookie, '__csrf');
    var header = {
      osver: '17.4.1', deviceId: '', appver: '9.0.65', versioncode: '140',
      mobilename: '', buildver: String(Date.now()).substr(0, 10), resolution: '1920x1080',
      __csrf: csrf, os: 'ios', channel: '',
      requestId: String(Date.now()) + '_' + ('000' + Math.floor(Math.random() * 1000)).slice(-4)
    };
    if (musicU) header['MUSIC_U'] = musicU;
    var data = {};
    for (var k in (obj || {})) data[k] = obj[k];
    data.header = header;
    data.e_r = false;
    var text = JSON.stringify(data);
    var digest = md5Hex('nobody' + uriApi + 'use' + text + 'md5forencrypt');
    var plain = uriApi + '-36cd479b6b5-' + text + '-36cd479b6b5-' + digest;
    var params = aes128EcbEncryptHex(plain, EAPI_KEY);
    var body = 'params=' + encodeURIComponent(params);
    var req = {
      url: EAPI_HOST + '/eapi/' + uriApi.substr(5),
      headers: {
        'Cookie': cookie,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
        'Referer': 'https://music.163.com/'
      },
      body: body
    };
    try {
      $httpClient.post(req, function (err, resp, raw) {
        if (err) return cb(err, null);
        try { return cb(null, JSON.parse(raw)); }
        catch (e) { return cb('响应解析失败: ' + String(raw).slice(0, 120), null); }
      });
    } catch (e) {
      cb(e, null);
    }
  }

  function eapiAsync(uriApi, obj, cookie) {
    return new Promise(function (resolve) {
      eapiPost(uriApi, obj, cookie, function (err, j) {
        if (err) resolve({ __err: String(err && err.message ? err.message : err) });
        else resolve(j || {});
      });
    });
  }

  /* ==================== 收益解析 ==================== */

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function todayParts() {
    var d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(),
             iso: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
             compact: String(d.getFullYear()) + pad(d.getMonth() + 1) + pad(d.getDate()) };
  }
  function isToday(ts, tp) {
    if (ts === undefined || ts === null || ts === '') return false;
    var n = Number(ts);
    if (!isNaN(n) && n > 0) {
      if (n < 1e12) n *= 1000;
      var d = new Date(n);
      return d.getFullYear() === tp.y && (d.getMonth() + 1) === tp.m && d.getDate() === tp.d;
    }
    var s = String(ts);
    return s.indexOf(tp.iso) === 0 || s.indexOf(tp.compact) === 0;
  }
  function pick(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (obj && obj[keys[i]] !== undefined && obj[keys[i]] !== null) return obj[keys[i]];
    }
    return undefined;
  }
  function toNum(v) {
    if (v === undefined || v === null || v === '') return 0;
    var n = Number(v);
    return isNaN(n) ? 0 : n;
  }
  function toArray(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      var ks = ['list', 'records', 'details', 'data', 'items', 'rows'];
      for (var i = 0; i < ks.length; i++) if (Array.isArray(v[ks[i]])) return v[ks[i]];
    }
    return [];
  }
  function sumTodayIncome(raw, tp) {
    var rows = toArray(raw && raw.data !== undefined ? raw.data : raw);
    var total = 0, hit = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || typeof r !== 'object') continue;
      var t = pick(r, ['createTime', 'createdAt', 'operateTime', 'time', 'timestamp', 'date', 'addTime', 'ts']);
      if (!isToday(t, tp)) continue;
      var type = String(pick(r, ['type', 'bizType', 'consumeType', 'direction']) || '');
      if (/expense|consume|out|支出|消费|扣减/i.test(type)) continue;
      var amt = toNum(pick(r, ['pointCost', 'change', 'amount', 'point', 'value', 'yunbei', 'score', 'coins', 'income']));
      if (amt > 0) { total += amt; hit++; }
    }
    return { total: total, hit: hit };
  }

  /* ==================== 模式 1：抓包 MUSIC_U ==================== */

  function captureMode() {
    var req = $request || {};
    var headers = req.headers || {};
    var ck = '';
    for (var k in headers) {
      if (k && String(k).toLowerCase() === 'cookie') {
        ck = headers[k];
        if (Array.isArray(ck)) ck = ck.join('; ');
        break;
      }
    }
    if (!ck) {
      log('本请求无 Cookie 头，跳过');
      return;
    }
    var m = String(ck).match(/MUSIC_U=([^;]+)/);
    if (!m || !m[1] || !m[1].trim()) {
      log('Cookie 中未找到 MUSIC_U，跳过');
      return;
    }
    var value = m[1].trim();
    var musicU = 'MUSIC_U=' + value;
    var full = String(ck).trim();
    log('抓取成功，MUSIC_U 长度 ' + value.length);
    log('NCMM_COOKIE 填写值: ' + musicU);
    log('完整 Cookie（备选）: ' + full);

    writeStore(musicU, STORE_MUSIC_U);
    writeStore(full, STORE_FULL_CK);

    var last = readStore(STORE_SEEN) || '';
    if (value === last) {
      log('与上次抓取相同，不重复通知（完整值已打印至日志）');
      return;
    }
    writeStore(value, STORE_SEEN);

    notify(
      '🎵 网易云 Cookie 抓取成功',
      '已保存完整 Cookie，供每日 9:30 定时查询使用',
      musicU + '\n\n完整 Cookie（备选）：\n' + full +
      '\n\n填入 GitHub Secret：NCMM_COOKIE；抓到后可关闭本插件的抓取开关。'
    );
  }

  /* ==================== 模式 2：09:30 定时查询 ==================== */

  async function queryMode() {
    var cookie = readStore(STORE_FULL_CK);
    var from = '持久化完整 Cookie';
    if (!cookie) {
      var u = readStore(STORE_MUSIC_U);
      if (u) { cookie = u.indexOf('MUSIC_U=') === 0 ? u : 'MUSIC_U=' + u; from = '持久化 MUSIC_U'; }
    }
    var arg = (typeof $argument !== 'undefined' && $argument) ? String($argument).trim() : '';
    // Loon 的 argument=[{...}] 会带方括号/引号，清理后再判断是否手填了 Cookie
    arg = arg.replace(/^\[/, '').replace(/\]$/, '').replace(/^["']|["']$/g, '').trim();
    if (arg && arg.indexOf('MUSIC_U=') !== -1) { cookie = arg; from = '手动参数 Cookie'; }

    if (!cookie || cookie.indexOf('MUSIC_U=') === -1) {
      var msg = '未找到已保存的 MUSIC_U Cookie，请先打开网易云 App 触发抓包。';
      log('⚠️ ' + msg);
      notify('🎵 网易云查询', '', msg);
      return;
    }
    log('开始查询今日收益（来源：' + from + '，长度 ' + cookie.length + '）');

    var tp = todayParts();
    var result = { yunbeiToday: null, yunbeiTotal: null, growthToday: null, growthTotal: null,
                   growthTodayFromBasic: false, badCookie: false };
    var j;

    // 1) 云贝余额：/api/yunbei/balance 返回 data.balance（字符串，如 "7454.00"）
    j = await eapiAsync('/api/yunbei/balance', {}, cookie);
    if (!j.__err && j.code === 200 && j.data && j.data.balance !== undefined) result.yunbeiTotal = toNum(j.data.balance);
    else if (j.code === 2001 || j.code === 301) result.badCookie = true;

    // 2) 云贝今日流水（按今日收入求和，口径同 ncmm）
    j = await eapiAsync('/api/new/yunbei/point/receipt', { limit: 200, offset: 0 }, cookie);
    if (!j.__err && j.code === 200) result.yunbeiToday = sumTodayIncome(j, tp).total;
    else if (j.code === 2001) result.badCookie = true;

    // 3) 成长值累计 + 今日（官方口径 userLevel.extJson.todayScore，同 ncmm）
    j = await eapiAsync('/api/vipnewcenter/app/level/growhpoint/basic', {}, cookie);
    if (!j.__err && j.code === 200 && j.data && j.data.userLevel) {
      var ul = j.data.userLevel;
      if (ul.userId === 0) result.badCookie = true;
      else {
        result.growthTotal = toNum(ul.growthPoint);
        var ext = null;
        try { ext = typeof ul.extJson === 'string' ? JSON.parse(ul.extJson) : ul.extJson; } catch (e) {}
        if (ext && ext.todayScore !== undefined && ext.todayScore !== null) {
          result.growthToday = toNum(ext.todayScore);
          result.growthTodayFromBasic = true;
        }
      }
    } else if (j.code === 2001 || j.code === 301) result.badCookie = true;

    // 4) 成长值今日明细（非黑胶 VIP 可能返回 301，不据此判断 Cookie 失效）
    if (!result.growthTodayFromBasic) {
      j = await eapiAsync('/api/vipnewcenter/app/level/growth/details', {}, cookie);
      if (!j.__err && j.code === 200) {
        var rows = toArray(j.data !== undefined ? j.data : j);
        var total = 0, hit = 0;
        for (var i = 0; i < rows.length; i++) {
          var r = rows[i];
          if (!r || typeof r !== 'object') continue;
          if (!isToday(pick(r, ['createTime', 'time', 'timestamp', 'date', 'addTime', 'ts']), tp)) continue;
          var v = toNum(pick(r, ['growthPoint', 'growth', 'point', 'value', 'score', 'amount']));
          if (v > 0) { total += v; hit++; }
        }
        if (hit > 0) result.growthToday = total;
        else if (j.data && j.data.todayPoint !== undefined) result.growthToday = toNum(j.data.todayPoint);
      }
    }

    var ybToday = result.yunbeiToday === null ? '--' : '+' + result.yunbeiToday;
    var ybTotal = result.yunbeiTotal === null ? '--' : String(result.yunbeiTotal);
    var grToday = result.growthToday === null ? '--' : String(result.growthToday);
    var grTotal = result.growthTotal === null ? '--' : String(result.growthTotal);
    var line = '[今日收益] 云贝 ' + ybToday + ' / ' + ybTotal + ' | 成长值 ' + grToday + ' / ' + grTotal;
    if (result.badCookie) line += '\n⚠️ Cookie 已失效，请重新抓包';
    log(line);
    notify('🎵 网易云查询', '', line);
  }

  /* ==================== 入口 ==================== */

  try {
    if (typeof $request !== 'undefined' && $request && $request.url) captureMode();
    else await queryMode();
  } catch (e) {
    log('异常: ' + (e && e.message ? e.message : e));
  }
  if (typeof $done !== 'undefined') {
    $done({});
  }
})();
