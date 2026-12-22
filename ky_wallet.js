/**
 * 快音钱包定时查询脚本 (Loon cron)
 *
 * 参考 mashuai520/ky-auto 的鉴权实现，主动请求接口获取钱包信息：
 *   1) refresh_token -> /passport/get_token 换取 access_token（三把 key 轮询）
 *   2) HMAC-SHA256 签名，参数按 key 排序后 k=v 用 & 拼接
 *   3) 调用 /api/me/wallet 与 /api/welfare/myWelfareNew 得到余额与金币
 *
 * 凭证来源：ky.js 抓包后存入 $persistentStore 的 ky_auth_list（device_id#refresh_token[#备注]）。
 * 触发方式：插件 cron 每天 9:30 调用本脚本，结果通过 Loon 通知推送。
 * 保活：刷新得到的新 refresh_token 回写 $persistentStore，下次运行优先使用。
 */
'use strict';

// ---------- 常量（与 ky-auto 保持一致） ----------
var SIGN_KEYS = {
    apple: 'apple-is-foolish',
    grape: 'vitisvinieral0o0',
    mango: 'yellowfruit-+*o0'
};
var APP_V = '5.85.01';
var CLIENT_V = '5.85.01';
var UTM = 'oppo';
var KY_UNION_ID = 'ky3295e0d12a504c25988a0371da4027cb';
var API = 'https://api.kaixinyf.cn';
var H5 = 'https://h5.kaixinyf.cn';
var AUTH_STORE = 'ky_auth_list';
var RT_PREFIX = 'ky_wallet_rt_';
var OAID = '9f2c1a7b4e8d6f039f2c1a7b4e8d6f039f2c1a7b4e8d6f039f2c1a7b4e8d6f03';
var UA = 'kuaiyin/' + CLIENT_V + ' (Samsung/SM-S9080; android/12) okVersion/okhttp/3.14.9';

// ---------- 环境兼容 ----------
function getStore(k) {
    try { if (typeof $persistentStore !== 'undefined') return $persistentStore.read(k); } catch (e) {}
    return null;
}
function setStore(v, k) {
    try { if (typeof $persistentStore !== 'undefined') return $persistentStore.write(v, k); } catch (e) {}
}
function notify(t, s, b) {
    console.log(t + '\n' + s + '\n' + b);
    try {
        if (typeof $notify !== 'undefined') $notify(t, s, b);
        else if (typeof $notification !== 'undefined') $notification.post(t, s, b);
    } catch (e) {}
}
function done() {
    try { if (typeof $done !== 'undefined') $done({}); } catch (e) {}
}
function fmt(v) { return (v === null || v === undefined || v === '') ? '—' : String(v); }

// ---------- UTF-8 / Hex ----------
function utf8Bytes(str) {
    var out = [], i, c;
    for (i = 0; i < str.length; i++) {
        c = str.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
        else if (c < 0xD800 || c >= 0xE000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
        else {
            c = 0x10000 + (((c & 0x3FF) << 10) | (str.charCodeAt(++i) & 0x3FF));
            out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 0x3F), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
        }
    }
    return out;
}
function hexBytes(hex) {
    var out = [];
    for (var i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    return out;
}

// ---------- SHA-256 (纯 JS) ----------
var K256 = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
function sha256Bytes(msg) {
    var l = msg.length;
    var zeroPad = (56 - ((l + 1) % 64) + 64) % 64;
    var bytes = msg.slice();
    bytes.push(0x80);
    for (var z = 0; z < zeroPad; z++) bytes.push(0);
    var bitLen = l * 8;
    bytes.push(0, 0, 0, 0);
    bytes.push((bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Array(64), off, t;
    for (off = 0; off < bytes.length; off += 64) {
        for (t = 0; t < 16; t++) {
            w[t] = ((bytes[off + t * 4] << 24) | (bytes[off + t * 4 + 1] << 16) |
                    (bytes[off + t * 4 + 2] << 8) | bytes[off + t * 4 + 3]) >>> 0;
        }
        for (t = 16; t < 64; t++) {
            var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
            var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
            w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
        }
        var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
        for (t = 0; t < 64; t++) {
            var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            var ch = (e & f) ^ (~e & g);
            var t1 = (h + S1 + ch + K256[t] + w[t]) >>> 0;
            var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            var maj = (a & b) ^ (a & c) ^ (b & c);
            var t2 = (S0 + maj) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
        H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var hex = '';
    for (var i = 0; i < 8; i++) hex += ('00000000' + H[i].toString(16)).slice(-8);
    return hex;
}
function hmacSha256Hex(key, msg) {
    var k = utf8Bytes(key);
    if (k.length > 64) k = hexBytes(sha256Bytes(k));
    while (k.length < 64) k.push(0);
    var ipad = [], opad = [];
    for (var i = 0; i < 64; i++) { ipad.push(k[i] ^ 0x36); opad.push(k[i] ^ 0x5C); }
    var innerHash = hexBytes(sha256Bytes(ipad.concat(utf8Bytes(msg))));
    return sha256Bytes(opad.concat(innerHash));
}

// ---------- 签名 / 请求 ----------
function urlencode(obj) {
    var parts = [];
    for (var k in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(obj[k])).replace(/%20/g, '+'));
    }
    return parts.join('&');
}
function signString(p) {
    var keys = Object.keys(p).sort();
    var arr = [];
    for (var i = 0; i < keys.length; i++) arr.push(keys[i] + '=' + String(p[keys[i]]));
    return arr.join('&');
}
// 业务接口签名参数（对应 ky-auto 的 _signed）
function signedExtra(extra, keyname, token, tokenKey, deviceId) {
    var p = {
        'utm-source': UTM, 'app_v': APP_V, 'device_id': deviceId,
        'client_v': CLIENT_V, 'proj': 'kuaiyin_h5', 'platform': 'Android', 'request_source': 'app'
    };
    p[tokenKey] = token;
    for (var k in (extra || {})) { if (Object.prototype.hasOwnProperty.call(extra, k)) p[k] = extra[k]; }
    p['t'] = String(Date.now());
    var sig = hmacSha256Hex(SIGN_KEYS[keyname], signString(p)).toUpperCase();
    p['s'] = keyname + '|' + sig;
    return p;
}
// 刷新 token 签名参数（对应 ky-auto login 里的 base）
function loginParams(deviceId, refreshToken, keyname) {
    var p = {
        'refresh_token': refreshToken, 'device_id': deviceId, 'platform': 'Android',
        'client_v': CLIENT_V, 'app_v': APP_V, 'utm-source': UTM,
        'request_source': 'app', 'proj': 'kuaiyin_h5', 't': String(Date.now())
    };
    var sig = hmacSha256Hex(SIGN_KEYS[keyname], signString(p)).toUpperCase();
    p['s'] = keyname + '|' + sig;
    return p;
}
function reqHeaders(deviceId, accessToken, includeAccess) {
    var h = {
        'content-type': 'application/x-www-form-urlencoded', 'platform': 'Android',
        'client-v': CLIENT_V, 'app-v': APP_V, 'utm-source': UTM,
        'ky-union-id': KY_UNION_ID, 'platform-v': '12', 'platform-brand': 'Samsung',
        'platform-model': 'SM-S9080', 'network-type': 'wifi', 'device-id': deviceId,
        'oaid': OAID, 'app-name': 'kuaiyin', 'is-teenager': '0',
        'currentplaystatus': '0', 'user-agent': UA
    };
    if (includeAccess) h['access-token'] = accessToken;
    return h;
}
function httpPost(url, params, headers, cb) {
    try {
        // Loon 的 timeout 单位是毫秒（不是秒）；强制直连，避免全局代理把国内接口走到境外节点
        $httpClient.post({ url: url, headers: headers, body: urlencode(params), timeout: 20000, node: 'DIRECT', 'auto-redirect': true },
            function (error, response, data) {
                if (error) { console.log('⚠️ 网络请求失败: ' + error); cb({ __neterr: String(error) }); return; }
                try { cb(JSON.parse(data)); } catch (e) { console.log('⚠️ 响应解析失败: ' + String(e).slice(0, 120)); cb({ __parseerr: String(e) }); }
            });
    } catch (e) {
        console.log('⚠️ HTTP 异常: ' + e);
        cb({ __neterr: String(e) });
    }
}

// ---------- 凭证 ----------
function readAccounts() {
    var out = [];
    try {
        var raw = getStore(AUTH_STORE);
        if (!raw) return out;
        var list = JSON.parse(raw);
        if (!Array.isArray(list)) return out;
        for (var i = 0; i < list.length; i++) {
            var auth = String(list[i].auth || '');
            var parts = auth.split('#');
            var id = (parts[0] || '').trim();
            var rt = (parts[1] || '').trim();
            var note = (parts[2] || '').trim();
            if (!id || !rt) continue;
            var fresh = getStore(RT_PREFIX + id);
            if (fresh) rt = fresh;               // 优先用保活刷新后的 refresh_token
            out.push({ id: id, rt: rt, note: note });
        }
    } catch (e) {}
    return out;
}

// ---------- 业务流程 ----------
function login(deviceId, refreshToken, cb) {
    var keys = ['apple', 'grape', 'mango'];
    var i = 0, netErr = 0;
    function next() {
        if (i >= keys.length) { cb(null, netErr); return; }
        var kn = keys[i++];
        httpPost(API + '/passport/get_token', loginParams(deviceId, refreshToken, kn),
            reqHeaders(deviceId, '', false), function (j) {
                if (j && j.__neterr) { netErr++; next(); return; }   // 网络错误：换 key 重试，不算 token 失效
                if (j && String(j.code) === '0' && j.data && j.data.access_token) {
                    cb({ access: j.data.access_token, refresh: j.data.refresh_token || '' }, netErr);
                } else {
                    next();
                }
            });
    }
    next();
}
function fetchWallet(access, deviceId, cb) {
    var p = signedExtra({}, 'grape', access, 'access_token', deviceId);
    httpPost(H5 + '/api/me/wallet', p, reqHeaders(deviceId, access, true), function (j) {
        if (j && j.__neterr) { cb(null); return; }   // 网络错误直接返回，交由上层提示
        var prof = (j && j.data && j.data.profile) || {};
        var total = prof.balance_total, avail = prof.balance_available,
            withdraw = prof.balance_withdrawable, coin = prof.coin;
        function fallback() {
            var p2 = signedExtra({ 'push_permission': '1' }, 'grape', access, 'access_token', deviceId);
            httpPost(H5 + '/api/welfare/myWelfareNew', p2, reqHeaders(deviceId, access, true), function (w) {
                var ui = (w && w.data && w.data.userInfo) || {};
                if (coin === null || coin === undefined) coin = ui.coin;
                if (total === null || total === undefined) total = (ui.balance !== null && ui.balance !== undefined) ? ui.balance : ui.balance_total;
                if (withdraw === null || withdraw === undefined) withdraw = ui.balance_withdrawable;
                cb({ total: total, avail: avail, withdraw: withdraw, coin: coin });
            });
        }
        if (coin === null || coin === undefined || total === null || total === undefined) fallback();
        else cb({ total: total, avail: avail, withdraw: withdraw, coin: coin });
    });
}
function mask(id) { return id && id.length > 8 ? id.slice(0, 4) + '****' + id.slice(-4) : id; }

function runAccounts(accounts, idx) {
    if (idx >= accounts.length) { done(); return; }
    var acc = accounts[idx];
    login(acc.id, acc.rt, function (res, netErr) {
        if (!res) {
            if (netErr === 3) {
                notify('💰 快音钱包', '网络请求超时',
                    '3 次请求均超时，请检查设备网络；若 Loon 开了全局代理，脚本已尝试直连 api.kaixinyf.cn。');
            } else {
                notify('💰 快音钱包', '账号 ' + mask(acc.id) + ' 登录失败',
                    'refresh_token 可能已过期，请重新用 ky.js 抓取凭证。');
            }
            runAccounts(accounts, idx + 1);
            return;
        }
        if (res.refresh && res.refresh !== acc.rt) setStore(res.refresh, RT_PREFIX + acc.id);
        fetchWallet(res.access, acc.id, function (snap) {
            if (!snap) {
                notify('💰 快音钱包', '钱包查询失败', '登录成功但钱包接口请求超时，请检查网络后重试。');
                runAccounts(accounts, idx + 1);
                return;
            }
            var title = '💰 快音钱包';
            var sub = '余额 ' + fmt(snap.total) + '元 · 金币 ' + fmt(snap.coin);
            var body = '余额总额=' + fmt(snap.total) + '元 可用=' + fmt(snap.avail) +
                '元 可提=' + fmt(snap.withdraw) + '元 金币=' + fmt(snap.coin) +
                '\n账号 ' + mask(acc.id) + (acc.note ? '（' + acc.note + '）' : '');
            notify(title, sub, body);
            runAccounts(accounts, idx + 1);
        });
    });
}

(function main() {
    try {
        var accounts = readAccounts();
        if (!accounts.length) {
            notify('💰 快音钱包', '未找到凭证', '请先用 ky.js 抓取 KY_AUTH（device_id#refresh_token）。');
            done();
            return;
        }
        console.log('🕘 快音钱包定时查询：共 ' + accounts.length + ' 个账号');
        runAccounts(accounts, 0);
    } catch (e) {
        console.log('❌ 快音钱包脚本异常: ' + e);
        notify('💰 快音钱包', '脚本异常', String(e).slice(0, 120));
        done();
    }
})();
