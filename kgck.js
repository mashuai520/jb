/**
 * 酷狗概念版 KG_CK 抓取 + 每日收益查询（Loon / QX / Surge）
 *
 * 两种运行模式（由运行环境自动判断，同 wyy.js）：
 * 1. 抓包模式（http-request）：从 gateway.kugou.com/yutc/youth/* 请求 URL query
 *    抓取 userid / token / mid / dfid，组装 KG_CK=备注#userid#token#mid#dfid，
 *    按 userid 去重持久化，变化才弹通知。
 * 2. 定时查询模式（cron 09:30）：读取已保存的 KG_CK（或手动参数），调用
 *    /yutc/youth/v1/user/info 与 /yutc/youth/v1/withdraw/levels，
 *    日志与通知输出「[金币查询] 金币总数 X | 可提现 ¥Y（Z金币档）」。
 *
 * 纯原生 JS 实现 MD5（酷狗网关签名），无任何第三方依赖。
 */

'use strict';

const STORE_KEY = 'kg_concept_ck_list';
const HOST = 'gateway.kugou.com';
const SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
const APPID = '3114';
const SRCAPPID = '2919';
const CLIENTVER = '12530';
const UA = 'IPhone-12530-WebACKGetData';
const UNI_UA = 'iOS27.2-Phone12530-1008-0-WiFi';
const KG_THASH = '000000010dc79eac';

// ---------- 环境兼容层 ----------
function getStore(key) {
    try {
        if (typeof $persistentStore !== 'undefined') return $persistentStore.read(key);
        if (typeof $prefs !== 'undefined') return $prefs.valueForKey(key);
    } catch (e) {}
    return null;
}
function setStore(val, key) {
    try {
        if (typeof $persistentStore !== 'undefined') return $persistentStore.write(val, key);
        if (typeof $prefs !== 'undefined') return $prefs.setValueForKey(val, key);
    } catch (e) {}
}
function notify(title, subtitle, body) {
    console.log(`${title}\n${subtitle}\n${body}`);
    try {
        if (typeof $notification !== 'undefined' && $notification && $notification.post) $notification.post(title, subtitle, body);
        else if (typeof $notify !== 'undefined') $notify(title, subtitle, body);
    } catch (e) {}
}

// ---------- 纯 JS MD5 ----------
function md5Hex(str) {
    const bytes = utf8Bytes(str);
    const len = bytes.length;
    const bitLen = len * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push(bitLen & 255, (bitLen >>> 8) & 255, (bitLen >>> 16) & 255, (bitLen >>> 24) & 255,
               (bitLen / 0x100000000) & 255, (bitLen / 0x10000000000) & 255,
               (bitLen / 0x1000000000000) & 255, (bitLen / 0x100000000000000) & 255);
    const K = [
        0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,
        0x698098d8,0x8b44f7af,0xffff5bb1,0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,
        0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x02441453,0xd8a1e681,0xe7d3fbc8,
        0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,
        0xfffa3942,0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,
        0x289b7ec6,0xeaa127fa,0xd4ef3085,0x04881d05,0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,
        0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,0x85845dd1,
        0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391
    ];
    const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
               5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
               4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
               6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const rotl = (x, n) => (x << n) | (x >>> (32 - n));
    for (let off = 0; off < bytes.length; off += 64) {
        const M = [];
        for (let j = 0; j < 16; j++) {
            M[j] = bytes[off + j * 4] | (bytes[off + j * 4 + 1] << 8) |
                   (bytes[off + j * 4 + 2] << 16) | (bytes[off + j * 4 + 3] << 24);
        }
        let A = a0, B = b0, C = c0, D = d0;
        for (let i = 0; i < 64; i++) {
            let F, g;
            if (i < 16) { F = (B & C) | (~B & D); g = i; }
            else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
            else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
            else { F = C ^ (B | ~D); g = (7 * i) % 16; }
            const tmp = (A + F + K[i] + M[g]) | 0;
            A = D; D = C; C = B;
            B = (B + rotl(tmp, S[i])) | 0;
        }
        a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    const words = [a0, b0, c0, d0];
    let hex = '';
    for (let k = 0; k < 4; k++) {
        const w = words[k] >>> 0;
        for (let b = 0; b < 4; b++) {
            const v = (w >>> (b * 8)) & 255;
            hex += (v < 16 ? '0' : '') + v.toString(16);
        }
    }
    return hex;
}
function utf8Bytes(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
            const c2 = str.charCodeAt(i + 1);
            if (c2 >= 0xDC00 && c2 <= 0xDFFF) {
                const cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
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

// ---------- 工具函数 ----------
function getQuery(url, name) {
    const re = new RegExp('[?&]' + name + '=([^&#]*)');
    const m = String(url || '').match(re);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
}
function mask(v) {
    if (!v) return '';
    return v.length > 8 ? v.slice(0, 4) + '****' + v.slice(-4) : v;
}
function parseCK(line) {
    const p = String(line || '').trim().split('#').map((s) => s.trim());
    if (p.length < 5 || !/^\d+$/.test(p[1])) return null;
    return { remark: p[0] || '酷狗概念版', userid: p[1], token: p[2], mid: p[3], dfid: p[4] };
}

// ---------- 网关请求（同 kg-auto 实证签名） ----------
function apiGet(acc, apiPath, extra) {
    const p = {
        srcappid: SRCAPPID, clientver: CLIENTVER, clienttime: String(Date.now()),
        mid: acc.mid, uuid: acc.mid, dfid: acc.dfid, appid: APPID,
        userid: acc.userid, token: acc.token, from: 'client'
    };
    if (extra) for (const k of Object.keys(extra)) p[k] = extra[k];
    const keys = Object.keys(p).filter((k) => k !== 'signature').sort();
    p.signature = md5Hex(SALT + keys.map((k) => k + '=' + p[k]).join('') + SALT);
    const qs = Object.keys(p).map((k) => k + '=' + encodeURIComponent(p[k])).join('&');
    return new Promise((resolve) => {
        try {
            $httpClient.get({
                url: 'https://' + HOST + apiPath + '?' + qs,
                headers: {
                    'User-Agent': UA,
                    'KG-THash': KG_THASH,
                    'KG-Rec': '1',
                    'KG-RC': '1',
                    'KG-RFB': '0',
                    'KG-FAKE': acc.userid,
                    'UNI-UserAgent': UNI_UA,
                    'Accept': '*/*'
                }
            }, function (err, resp, raw) {
                if (err) return resolve(null);
                try { resolve(JSON.parse(raw)); } catch (e) { resolve(null); }
            });
        } catch (e) { resolve(null); }
    });
}

// ---------- 模式 1：抓包 KG_CK ----------
function captureMode() {
    const url = $request.url || '';
    if (url.indexOf('/yutc/youth/') === -1) return;

    let userid = String(getQuery(url, 'userid')).trim();
    let token = String(getQuery(url, 'token')).trim();
    let mid = String(getQuery(url, 'mid')).trim();
    let dfid = String(getQuery(url, 'dfid')).trim();

    if (!userid || !token || !mid || !dfid) return;
    if (!/^\d+$/.test(userid)) return;

    // 备注：支持通过 $argument 传入（可选），不能含 #
    let note = '酷狗概念版';
    if (typeof $argument !== 'undefined' && $argument) {
        note = String($argument).trim().replace(/#/g, '') || '酷狗概念版';
    }

    const ck = note + '#' + userid + '#' + token + '#' + mid + '#' + dfid;

    let list = [];
    try {
        const saved = getStore(STORE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) list = parsed;
        }
    } catch (e) { list = []; }

    let changed = false;
    const idx = list.findIndex(function (item) { return item.userid === userid; });
    if (idx === -1) {
        list.push({ userid: userid, ck: ck });
        changed = true;
    } else if (list[idx].ck !== ck) {
        list[idx].ck = ck;   // token 刷新后更新
        changed = true;
    }
    if (changed) setStore(JSON.stringify(list), STORE_KEY);

    const display = list.map(function (item, i) {
        return (i + 1) + '. ' + item.ck;
    }).join('\n');

    console.log('🎵 [酷狗概念版] 成功捕获 KG_CK：\n' + ck);
    console.log('📋 当前已保存 ' + list.length + ' 个账号：\n' + display);

    if (changed) {
        notify(
            '🎉 酷狗概念版 KG_CK 捕获成功',
            '账号 ' + mask(userid) + ' · 共 ' + list.length + ' 个账号',
            ck + '\n(完整 KG_CK 已打印至日志，请填入 kg-auto 的 secret KG_CK)'
        );
    } else {
        console.log('🤫 该账号凭证未变化，静默放行。');
    }
}

// ---------- 模式 2：09:30 定时查询金币 / 可提现金额 ----------
function readAccounts() {
    let arg = (typeof $argument !== 'undefined' && $argument) ? String($argument).trim() : '';
    // Loon 的 argument=[{...}] 会带方括号/引号，清理后再判断是否手填了 CK
    arg = arg.replace(/^\[/, '').replace(/\]$/, '').replace(/^["']|["']$/g, '').trim();
    if (arg.indexOf('#') !== -1) {
        const manual = arg.split(/[&\n\r]+/).map(parseCK).filter(Boolean);
        if (manual.length) return { accounts: manual, from: '手动参数 CK' };
    }
    let list = [];
    try {
        const saved = getStore(STORE_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed)) list = parsed.map((x) => parseCK(x && x.ck)).filter(Boolean);
        }
    } catch (e) { list = []; }
    return { accounts: list, from: '抓包保存的 KG_CK' };
}

function formatAccount(acc, info, levels) {
    const d = (info && info.data) || {};
    const a = d.account || {};
    const balance = Number(a.balance_coins || 0);
    const cash = Number(a.cash || 0);
    const rate = Number(d.coin_rmb_rate) || 10000;
    const ld = (levels && levels.data) || {};
    const stock = (ld.list || []).filter((x) => x.can_apply && !x.no_stock && x.level_id && Number(x.coins) > 0);
    const affordable = stock.filter((x) => balance >= Number(x.coins))
                            .sort((x, y) => Number(y.coins) - Number(x.coins));
    const converted = '折算 ¥' + (balance / rate).toFixed(2);
    let withdraw;
    if (affordable.length) {
        const best = Number(affordable[0].coins);
        withdraw = '¥' + (best / rate).toFixed(2) + '（' + best + '金币档 · ' + converted + '）';
    } else if (stock.length) {
        const minCoins = Math.min.apply(null, stock.map((x) => Number(x.coins)));
        withdraw = '¥0.00（距最低 ' + minCoins + ' 金币档还差 ' + (minCoins - balance) + ' · ' + converted + '）';
    } else {
        withdraw = '¥0.00（当前无库存档位 · ' + converted + '）';
    }
    const name = (acc.remark && acc.remark !== '酷狗概念版') ? acc.remark + '：' : '';
    const detail = (cash > 0 ? ' · 现金 ¥' + cash.toFixed(2) : '');
    return '[金币查询] ' + name + '金币总数 ' + balance + ' | 可提现 ' + withdraw + detail;
}

async function queryMode() {
    const got = readAccounts();
    if (!got.accounts.length) {
        const msg = '未找到已保存的 KG_CK，请先打开酷狗概念版 App 触发抓包，或在「手动CK」参数填入完整 KG_CK。';
        console.log('⚠️ ' + msg);
        notify('🎵 酷狗概念版查询', '', msg);
        return;
    }
    console.log('开始查询金币与可提现金额（来源：' + got.from + '，账号数 ' + got.accounts.length + '）');
    const lines = [];
    for (let i = 0; i < got.accounts.length; i++) {
        const acc = got.accounts[i];
        const info = await apiGet(acc, '/yutc/youth/v1/user/info', { spec: '31', h5: '1' });
        const levels = await apiGet(acc, '/yutc/youth/v1/withdraw/levels', { appver: '1000' });
        if (!info || !info.data || !info.data.account) {
            lines.push('[金币查询] ' + (acc.remark || acc.userid) + '：查询失败（CK 可能已失效）');
        } else {
            lines.push(formatAccount(acc, info, levels));
        }
    }
    const text = lines.join('\n');
    console.log('[酷狗概念版] ' + text);
    notify('🎵 酷狗概念版查询', '', text);
}

// ---------- 入口（同 wyy.js：await 全部完成后再 $done） ----------
(async function () {
    try {
        if (typeof $request !== 'undefined' && $request && $request.url) captureMode();
        else await queryMode();
    } catch (e) {
        console.log('❌ 酷狗概念版脚本异常: ' + e);
    }
    if (typeof $done !== 'undefined') $done({});
})();
