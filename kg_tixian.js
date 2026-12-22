/**
 * 酷狗音乐 抢提现脚本 (Loon cron)
 *
 * 参考 kg_withdraw.py v1.2 实读逻辑移植到纯 JS。
 * 提现接口：POST https://gateway.kugou.com/yutc/youth/v1/withdraw/apply
 * 查询档位：GET  .../yutc/youth/v1/withdraw/levels
 * 余额查询：GET  .../yutc/youth/v1/user/info
 * 签名：signature = md5(SALT + 排序拼接的参数 + SALT)，与酷狗做任务脚本同一套。
 *
 * 凭证来源：kg_tx_capture.js 抓包存入 $persistentStore 的 kg_tx_accounts。
 * 微信 openid/nickname 若抓不到，用 $argument 第4段手填（见下）。
 *
 * 参数（$argument，用 | 分 3 段，与 lpx 一致）：
 *   [0] 目标档位金币数   默认 50000（5元）；3000=0.3首提 5000=0.5 10000=1 50000=5 100000=10
 *   [1] 轮询设置         格式 时长秒,间隔秒；默认 300,2
 *   [2] 微信绑定(可选)   格式 备注#openid#nickname，多个用 ; 分隔；抓包已抓到可省略
 *   例：50000|300,2|大号#oAbcxxx#微信昵称;小号#oDefyyy#昵称2
 *
 * 提醒：遇到滑块验证(errcode 50019)脚本停下，需去 App 手动滑一次；
 *      同账号每天最多提 1 次、同设备每天最多 1 次。
 */
'use strict';

var STORE_KEY = 'kg_tx_accounts';
var BASE = 'https://gateway.kugou.com';
var APPID = '3114';
var CLIENTVER = '12520';
var SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
var UA = 'Mozilla/5.0 (Linux; Android 14; 2203121C Build/UKQ1.231003.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.0.0 Mobile Safari/537.36 KugouYouth';

// ---------- 可调参数 ----------
var TARGET_COINS = 50000;
var WAIT_SECS = 300;
var POLL_SECS = 2;
var BUSY_BURST_SECS = 15;
var BUSY_RETRY_MS = 500;
var REQ_TIMEOUT = 20000; // ms，Loon 单位毫秒
var MANUAL_WX = {};      // 备注 -> {openid, nickname}

// ---------- 内置账号（预置 userid，无需抓包；openid/nickname 仍需抓包或"微信绑定"参数补充）----------
// 酷狗提现接口 token 参数即 userid，两者填同一值；mid/dfid 自动从 token 派生。
// 注意：token 属敏感凭证，写入公开仓库有泄露风险。
var BUILTIN_ACCOUNTS = [
    { remark: '内置账号1', uid: 'o6Omyt-PSJAc3FRSrtAVnVhI8oTo', token: 'o6Omyt-PSJAc3FRSrtAVnVhI8oTo' }
];

// 错误码
var ERR_BUSY = ['31218', '31209'];
var ERR_NEED_VERIFY = '50019';
var ERR_ALREADY = ['31201', '31205'];
var ERR_NO_QUOTA = '31203';

// ============================================================
//  MD5 实现（纯 JS，返回 32 位小写 hex）
// ============================================================
function md5(str) {
    function safeAdd(x, y) { var l = (x & 0xffff) + (y & 0xffff); var h = (x >> 16) + (y >> 16) + (l >> 16); return (h << 16) | (l & 0xffff); }
    function lRotate(x, n) { return (x << n) | (x >>> (32 - n)); }
    function F(b, c, d) { return (b & c) | (~b & d); }
    function G(b, c, d) { return (b & d) | (c & ~d); }
    function H(b, c, d) { return b ^ c ^ d; }
    function I(b, c, d) { return c ^ (b | ~d); }
    function ff(a, b, c, d, x, s, ac) { a = safeAdd(a, safeAdd(safeAdd(F(b, c, d), x), ac)); a = lRotate(a, s); return safeAdd(a, b); }
    function gg(a, b, c, d, x, s, ac) { a = safeAdd(a, safeAdd(safeAdd(G(b, c, d), x), ac)); a = lRotate(a, s); return safeAdd(a, b); }
    function hh(a, b, c, d, x, s, ac) { a = safeAdd(a, safeAdd(safeAdd(H(b, c, d), x), ac)); a = lRotate(a, s); return safeAdd(a, b); }
    function ii(a, b, c, d, x, s, ac) { a = safeAdd(a, safeAdd(safeAdd(I(b, c, d), x), ac)); a = lRotate(a, s); return safeAdd(a, b); }
    function str2blks(s) {
        var blk = [], n = s.length, i;
        for (i = 0; i < n; i += 4) {
            blk[i >> 2] = (s.charCodeAt(i)) | (s.charCodeAt(i + 1) << 8) |
                (s.charCodeAt(i + 2) << 16) | (s.charCodeAt(i + 3) << 24);
        }
        blk[n >> 2] |= 0x80 << ((n) % 4 << 3);
        blk[(((n + 8) >> 6) << 4) + 14] = n * 8;
        return blk;
    }
    // UTF-8 编码为字节串再按 latin1 处理
    var utf8 = unescape(encodeURIComponent(str));
    var x = str2blks(utf8);
    var a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
    for (var i = 0; i < x.length; i += 16) {
        var oa = a, ob = b, oc = c, od = d;
        a = ff(a, b, c, d, x[i + 0], 7, -680876936); d = ff(d, a, b, c, x[i + 1], 12, -389564586);
        c = ff(c, d, a, b, x[i + 2], 17, 606105819);   b = ff(b, c, d, a, x[i + 3], 22, -1044525330);
        a = ff(a, b, c, d, x[i + 4], 7, -176418897);   d = ff(d, a, b, c, x[i + 5], 12, 1200080426);
        c = ff(c, d, a, b, x[i + 6], 17, -1473231341); b = ff(b, c, d, a, x[i + 7], 22, -45705983);
        a = ff(a, b, c, d, x[i + 8], 7, 1770035416);   d = ff(d, a, b, c, x[i + 9], 12, -1958414417);
        c = ff(c, d, a, b, x[i + 10], 17, -42063);     b = ff(b, c, d, a, x[i + 11], 22, -1990404162);
        a = ff(a, b, c, d, x[i + 12], 7, 1804603682);  d = ff(d, a, b, c, x[i + 13], 12, -40341101);
        c = ff(c, d, a, b, x[i + 14], 17, -1502002290); b = ff(b, c, d, a, x[i + 15], 22, 1236535329);
        a = gg(a, b, c, d, x[i + 1], 5, -165796510);   d = gg(d, a, b, c, x[i + 6], 9, -1069501632);
        c = gg(c, d, a, b, x[i + 11], 14, 643717713);  b = gg(b, c, d, a, x[i + 0], 20, -373897302);
        a = gg(a, b, c, d, x[i + 5], 5, -701558691);   d = gg(d, a, b, c, x[i + 10], 9, 38016083);
        c = gg(c, d, a, b, x[i + 15], 14, -660478335); b = gg(b, c, d, a, x[i + 4], 20, -405537848);
        a = gg(a, b, c, d, x[i + 9], 5, 568446438);    d = gg(d, a, b, c, x[i + 14], 9, -1019803690);
        c = gg(c, d, a, b, x[i + 3], 14, -187363961);  b = gg(b, c, d, a, x[i + 8], 20, 1163531501);
        a = gg(a, b, c, d, x[i + 13], 5, -1444681467); d = gg(d, a, b, c, x[i + 2], 9, -51403784);
        c = gg(c, d, a, b, x[i + 7], 14, 1735328473);  b = gg(b, c, d, a, x[i + 12], 20, -1926607734);
        a = hh(a, b, c, d, x[i + 5], 4, -378558);      d = hh(d, a, b, c, x[i + 8], 11, -2022574463);
        c = hh(c, d, a, b, x[i + 11], 16, 1839030562); b = hh(b, c, d, a, x[i + 14], 23, -35309556);
        a = hh(a, b, c, d, x[i + 1], 4, -1530992060);  d = hh(d, a, b, c, x[i + 4], 11, 1272893353);
        c = hh(c, d, a, b, x[i + 7], 16, -155497632);  b = hh(b, c, d, a, x[i + 10], 23, -1094730640);
        a = hh(a, b, c, d, x[i + 13], 4, 681279174);   d = hh(d, a, b, c, x[i + 0], 11, -358537222);
        c = hh(c, d, a, b, x[i + 3], 16, -722521979);  b = hh(b, c, d, a, x[i + 6], 23, 76029189);
        a = hh(a, b, c, d, x[i + 9], 4, -640364487);   d = hh(d, a, b, c, x[i + 12], 11, -421815835);
        c = hh(c, d, a, b, x[i + 15], 16, 530742520);  b = hh(b, c, d, a, x[i + 2], 23, -995338651);
        a = ii(a, b, c, d, x[i + 0], 6, -198630844);   d = ii(d, a, b, c, x[i + 7], 10, 1126891415);
        c = ii(c, d, a, b, x[i + 14], 15, -1416354905); b = ii(b, c, d, a, x[i + 5], 21, -57434055);
        a = ii(a, b, c, d, x[i + 12], 6, 1700485571);  d = ii(d, a, b, c, x[i + 3], 10, -1894986606);
        c = ii(c, d, a, b, x[i + 10], 15, -1051523);   b = ii(b, c, d, a, x[i + 1], 21, -2054922799);
        a = ii(a, b, c, d, x[i + 8], 6, 1873313359);   d = ii(d, a, b, c, x[i + 15], 10, -30611744);
        c = ii(c, d, a, b, x[i + 6], 15, -1560198380); b = ii(b, c, d, a, x[i + 13], 21, 1309151649);
        a = ii(a, b, c, d, x[i + 4], 6, -145523070);   d = ii(d, a, b, c, x[i + 11], 10, -1120210379);
        c = ii(c, d, a, b, x[i + 2], 15, 718787259);   b = ii(b, c, d, a, x[i + 9], 21, -343485551);
        a = safeAdd(a, oa); b = safeAdd(b, ob); c = safeAdd(c, oc); d = safeAdd(d, od);
    }
    function hex(n) {
        var h = '';
        for (var i = 0; i < 4; i++) h += ((n >> (i * 8)) & 0xff).toString(16).padStart(2, '0');
        return h;
    }
    return hex(a) + hex(b) + hex(c) + hex(d);
}

// ---------- 工具 ----------
function getStore(key) {
    try {
        if (typeof $persistentStore !== 'undefined') return $persistentStore.read(key);
        if (typeof $prefs !== 'undefined') return $prefs.valueForKey(key);
    } catch (e) {}
    return null;
}
function notify(title, subtitle, body) {
    try {
        if (typeof $notify !== 'undefined') $notify(title, subtitle, body);
        else if (typeof $notification !== 'undefined') $notification.post(title, subtitle, body);
    } catch (e) {}
    console.log(title + '\n' + subtitle + '\n' + body);
}
function done() { if (typeof $done !== 'undefined') $done({}); }
function mask(v) { if (!v) return ''; v = String(v); return v.length > 8 ? v.slice(0, 4) + '****' + v.slice(-4) : v; }
function sleep(ms, cb) { try { setTimeout(cb, ms); } catch (e) { cb(); } }
function nowMs() { return String(Date.now()); }
function urlencode(obj) {
    var s = [];
    for (var k in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        s.push(encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]));
    }
    return s.join('&');
}
function deriveMid(token) {
    var h = md5('kg-mid:' + token);
    return String(parseInt(h.slice(0, 16), 16) % 1000000000000);
}
function loadArgument() {
    try {
        if (typeof $argument === 'undefined' || !$argument) return;
        var parts = String($argument).split('|');
        var c = parseInt(parts[0], 10); if (c > 0) TARGET_COINS = c;
        // 第2段：轮询设置 "时长秒,间隔秒"
        if (parts[1]) {
            var pp = String(parts[1]).split(',');
            var w = parseInt(pp[0], 10); if (w > 0) WAIT_SECS = w;
            var p = parseInt(pp[1], 10); if (p > 0) POLL_SECS = p;
        }
        // 第3段：微信绑定
        if (parts[2]) {
            String(parts[2]).split(';').forEach(function (line) {
                var seg = line.split('#');
                if (seg.length >= 3) MANUAL_WX[seg[0]] = { openid: seg[1], nickname: seg[2] };
            });
        }
    } catch (e) {}
}

// ---------- 酷狗 API ----------
function api(path, params, data, method, acc, cb) {
    var p = {
        appid: APPID,
        clientver: CLIENTVER,
        clienttime: nowMs(),
        mid: acc.mid || '-',
        uuid: acc.mid || '-',
        dfid: acc.dfid || '-',
        srcappid: '2919',
        userid: acc.uid || '',
        token: acc.token || '',
        from: 'client'
    };
    if (params) for (var k in params) { if (Object.prototype.hasOwnProperty.call(params, k) && params[k] !== null && params[k] !== undefined) p[k] = String(params[k]); }
    var raw = null;
    if (data !== null && data !== undefined) raw = JSON.stringify(data);
    var keys = Object.keys(p).sort();
    var joined = keys.map(function (k) { return k + '=' + p[k]; }).join('');
    if (raw) joined += raw;
    p.signature = md5(SALT + joined + SALT);
    var url = BASE + '/yutc' + path + '?' + urlencode(p);

    var opts = {
        url: url,
        headers: {
            'User-Agent': UA,
            'Content-Type': 'application/json; charset=utf-8',
            'KG-DEVID': acc.dfid || '',
            'KG-CLIENTTIMEMS': nowMs(),
            'Accept-Encoding': 'gzip'
        },
        timeout: REQ_TIMEOUT
    };
    if (typeof $loon !== 'undefined') opts.node = 'DIRECT';
    var fn = method === 'POST' ? 'post' : 'get';
    if (method === 'POST') opts.body = raw;
    try {
        $httpClient[fn](opts, function (error, response, body) {
            if (error) { cb({ __neterr: String(error) }); return; }
            try { cb(JSON.parse(body)); }
            catch (e) { cb({ __parseerr: String(e), raw: String(body || '').slice(0, 200) }); }
        });
    } catch (e) {
        cb({ __neterr: String(e) });
    }
}
function respOk(r) { return r && String(r.status) === '1'; }
function errCode(r) { return String((r && (r.errcode || r.error)) || ''); }
function getLevelInfo(list, coins) {
    var arr = (list && list.data && list.data.list) || [];
    for (var i = 0; i < arr.length; i++) {
        if (parseInt(arr[i].coins, 10) === coins) {
            var it = arr[i];
            return {
                coins: coins,
                money: coins / 10000,
                level_id: it.level_id,
                type: it.type,
                can_apply: !!it.can_apply,
                state: parseInt(it.state, 10),
                no_stock: !!it.no_stock,
                tag: it.tag || ''
            };
        }
    }
    return null;
}
function getHours(list) {
    var times = (list && list.data && list.data.times) || [];
    var hs = [];
    for (var i = 0; i < times.length; i++) { var h = parseInt(times[i].hour, 10); if (!isNaN(h)) hs.push(h); }
    hs = hs.sort(function (a, b) { return a - b; });
    var uniq = [];
    hs.forEach(function (h) { if (uniq.indexOf(h) < 0) uniq.push(h); });
    return uniq.length ? uniq : [0, 8, 12, 16, 20];
}
function applyBody(level, wx, rate) {
    var money = level.coins / 10000;
    var body = {
        openid: wx.openid,
        nickname: wx.nickname,
        total_fee: Math.round(100 * money),
        coins: Math.round(money * (rate || 10000)),
        channel: 3
    };
    if (level.level_id !== null && level.level_id !== undefined) body.level_id = level.level_id;
    if (level.type === 1) body.coin_level = -1;
    return body;
}

// ---------- 单账号抢兑 ----------
function grabAccount(acc, onFinish) {
    // 优先用抓包抓到的 openid/nickname；手动填的 MANUAL_WX 按备注或 userid 匹配并覆盖
    var wx = { openid: acc.openid || '', nickname: acc.nickname || '' };
    var manual = MANUAL_WX[acc.remark] || MANUAL_WX[acc.uid] || null;
    if (manual) {
        if (manual.openid) wx.openid = manual.openid;
        if (manual.nickname) wx.nickname = manual.nickname;
    }
    if (!wx.openid) {
        onFinish({ remark: acc.remark || mask(acc.uid), ok: false, reason: 'no_wx', text: '缺微信openid，请在微信绑定填 userid#openid#昵称' });
        return;
    }
    // 预热：余额 + 档位
    api('/youth/v1/user/info', { h5: 1, spec: 31 }, null, 'GET', acc, function (balR) {
        if (balR && balR.__neterr) {
            onFinish({ remark: acc.remark || mask(acc.uid), ok: false, reason: 'net', text: '余额查询超时' });
            return;
        }
        api('/youth/v1/withdraw/levels', { appver: 1000 }, null, 'GET', acc, function (lvR) {
            if (lvR && lvR.__neterr) {
                onFinish({ remark: acc.remark || mask(acc.uid), ok: false, reason: 'net', text: '档位查询超时' });
                return;
            }
            var balData = (balR && balR.data && balR.data.account) || {};
            var balance = parseInt(balData.balance_coins, 10) || 0;
            var rate = parseInt((balR && balR.data && balR.data.coin_rmb_rate), 10) || 10000;
            var dayCount = parseInt((lvR && lvR.data && lvR.data.day_apply_count), 10) || 0;
            var maxCount = parseInt((lvR && lvR.data && lvR.data.max_apply_count), 10) || 1;
            var target = getLevelInfo(lvR, TARGET_COINS);
            var remark = acc.remark || mask(acc.uid);

            if (!target) {
                onFinish({ remark: remark, ok: false, reason: 'no_level', text: '无' + (TARGET_COINS / 10000) + '元档' });
                return;
            }
            if (balance < TARGET_COINS) {
                onFinish({ remark: remark, ok: false, reason: 'low_balance', text: '余额不足' });
                return;
            }
            if (dayCount >= maxCount) {
                onFinish({ remark: remark, ok: false, reason: 'already_done', text: '今日已提完' });
                return;
            }

            var deadline = Date.now() + WAIT_SECS * 1000;
            function tryApply(level, doneCb) {
                api('/youth/v1/withdraw/apply', null, applyBody(level, wx, rate), 'POST', acc, function (r) {
                    if (r && r.__neterr) {
                        // 结果未知，绝不自动重试
                        doneCb({ done: true, res: { remark: remark, ok: false, reason: 'unknown', text: '结果未知(网络异常)，去App核实' } });
                        return;
                    }
                    if (respOk(r)) {
                        var tip = (r.data && r.data.tip) || '预计1个工作日内到账';
                        doneCb({ done: true, res: { remark: remark, ok: true, reason: 'success', text: '提现' + level.money.toFixed(2) + '元成功', tip: tip } });
                        return;
                    }
                    var ec = errCode(r);
                    if (ec === ERR_NEED_VERIFY) {
                        doneCb({ done: true, res: { remark: remark, ok: false, reason: 'need_verify', text: '需滑块验证，去App滑一次' } });
                    } else if (ERR_ALREADY.indexOf(ec) >= 0) {
                        doneCb({ done: true, res: { remark: remark, ok: false, reason: 'already_done', text: '今日已提现' } });
                    } else if (ec === ERR_NO_QUOTA) {
                        doneCb({ done: true, res: { remark: remark, ok: false, reason: 'no_quota', text: '额度已抢完' } });
                    } else if (ERR_BUSY.indexOf(ec) >= 0) {
                        doneCb({ done: false, res: null }); // 火爆，可重试
                    } else {
                        doneCb({ done: true, res: { remark: remark, ok: false, reason: 'err_' + ec, text: '被拒(' + ec + ')' } });
                    }
                });
            }

            function attempt() {
                if (Date.now() >= deadline) {
                    onFinish({ remark: remark, ok: false, reason: 'timeout', text: WAIT_SECS + '秒内无库存' });
                    return;
                }
                api('/youth/v1/withdraw/levels', { appver: 1000 }, null, 'GET', acc, function (lv2) {
                    if (lv2 && lv2.__neterr) { sleep(POLL_SECS * 1000, attempt); return; }
                    var dc = parseInt((lv2 && lv2.data && lv2.data.day_apply_count), 10) || 0;
                    var mc = parseInt((lv2 && lv2.data && lv2.data.max_apply_count), 10) || 1;
                    if (dc >= mc) {
                        onFinish({ remark: remark, ok: false, reason: 'already_done', text: '今日已提完' });
                        return;
                    }
                    var cur = getLevelInfo(lv2, TARGET_COINS);
                    if (!cur) { onFinish({ remark: remark, ok: false, reason: 'no_level', text: '档位消失' }); return; }
                    if (cur.can_apply && cur.state === 1) {
                        tryApply(cur, function (out) {
                            if (out.done) { onFinish(out.res); return; }
                            // 火爆：15 秒内密集重试申请，不绕回查档位
                            var burstEnd = Date.now() + BUSY_BURST_SECS * 1000;
                            function burst() {
                                if (Date.now() >= burstEnd) { sleep(POLL_SECS * 1000, attempt); return; }
                                sleep(BUSY_RETRY_MS, function () {
                                    tryApply(cur, function (o2) {
                                        if (o2.done) onFinish(o2.res);
                                        else burst();
                                    });
                                });
                            }
                            burst();
                        });
                    } else {
                        sleep(POLL_SECS * 1000, attempt);
                    }
                });
            }
            attempt();
        });
    });
}

// ---------- 入口 ----------
!(function () {
    try {
        loadArgument();
        var raw = getStore(STORE_KEY);
        var list = [];
        try { var parsed = JSON.parse(raw); if (Array.isArray(parsed)) list = parsed; } catch (e) {}

        // 合并内置账号：抓包账号优先，内置只补抓包里没有的 uid
        if (BUILTIN_ACCOUNTS && BUILTIN_ACCOUNTS.length) {
            BUILTIN_ACCOUNTS.forEach(function (b) {
                if (!b.uid) return;
                for (var i = 0; i < list.length; i++) { if (list[i].uid === b.uid) return; }
                var acc2 = {};
                for (var k in b) { if (Object.prototype.hasOwnProperty.call(b, k)) acc2[k] = b[k]; }
                if (!acc2.token) acc2.token = b.uid;
                if (!acc2.mid) acc2.mid = deriveMid(acc2.token);
                if (!acc2.dfid) acc2.dfid = acc2.mid;
                list.push(acc2);
            });
        }

        if (!list.length) {
            notify('🎵 酷狗抢提现', '未找到凭证', '请先用抓包插件在酷狗 App 提现页抓一次 token/openid。');
            done();
            return;
        }
        console.log('🎵 酷狗抢提现：' + list.length + ' 个账号，目标 ' + (TARGET_COINS / 10000) + '元档，轮询 ' + WAIT_SECS + '秒/' + POLL_SECS + '秒');

        var results = [], idx = 0;
        function next() {
            if (idx >= list.length) {
                var okCount = 0, lines = [];
                results.forEach(function (r) {
                    if (r.ok) okCount++;
                    lines.push('账号 ' + r.remark + '：' + r.text + (r.tip ? '\n   ' + r.tip : ''));
                });
                notify('🎵 酷狗抢提现', '成功 ' + okCount + '/' + results.length + ' 账号', lines.join('\n'));
                done();
                return;
            }
            var acc = list[idx++];
            grabAccount(acc, function (r) { results.push(r); next(); });
        }
        next();
    } catch (e) {
        console.log('❌ 酷狗抢提现脚本异常: ' + e);
        notify('🎵 酷狗抢提现', '脚本异常', String(e).slice(0, 120));
        done();
    }
})();
