/**
 * 美团 token / uid / uuid 三参数抓取脚本（Loon 插件配套）
 *
 * 改造来源：
 *   1) fmz200/wool_scripts → Scripts/cookie/get_cookie.js（美团段）
 *      抓 open.meituan.com/user/v1/info/auditting 请求头 token + 响应 user.id
 *   2) xingfeng7788/quanx → QuanX/Rewrite/meituanCookie.js
 *      从 Cookie 正则提取 token / uuid
 *   3) vnkggg/autman → 美团团 v2.2.7 的 getUUID()
 *      团团赚游戏中心分享链接 utm_term 中的 64 位设备 UUID
 *
 * 输出：备注|token|uid|uuid|（可直接填进 美团羊毛.py 的 MT_ACCOUNTS）
 *       同时给出 token|uid|uuid 简版
 * 兼容 Loon / Surge / Quantumult X，多账号自动去重，抓不全静默放行。
 */
'use strict';

const STORE_KEY = 'meituan_params_list';
const USER_INFO_API = 'https://open.meituan.com/user/v1/info?fields=mobile,username,avatarurl,regTime';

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
    console.log(`${title}\n${subtitle || ''}\n${body || ''}`);
    try {
        if (typeof $notify !== 'undefined') $notify(title, subtitle || '', body || '');
        else if (typeof $notification !== 'undefined') $notification.post(title, subtitle || '', body || '');
    } catch (e) {}
}
function done() {
    try {
        if (typeof $done !== 'undefined') $done({});
    } catch (e) {}
}

// ---------- 工具函数 ----------
function lowerHeaders(h) {
    const out = {};
    for (const k in (h || {})) {
        const v = h[k];
        out[String(k).toLowerCase()] = Array.isArray(v) ? v.join('; ') : v;
    }
    return out;
}
function parseCookies(headers) {
    const jar = {};
    for (const k in headers) {
        if (k !== 'cookie') continue;
        String(headers[k] || '').split(';').forEach(function (pair) {
            const i = pair.indexOf('=');
            if (i < 0) return;
            const ck = pair.slice(0, i).trim().toLowerCase();
            let cv = pair.slice(i + 1).trim();
            try { cv = decodeURIComponent(cv); } catch (e) {}
            jar[ck] = cv;
        });
    }
    return jar;
}
function parseQuery(url) {
    const out = {};
    if (!url) return out;
    const q = String(url).split('?')[1];
    if (!q) return out;
    q.split('&').forEach(function (pair) {
        const i = pair.indexOf('=');
        if (i < 0) return;
        let k = pair.slice(0, i), v = pair.slice(i + 1);
        try { k = decodeURIComponent(k); v = decodeURIComponent(v); } catch (e) {}
        out[k.toLowerCase()] = v;
    });
    return out;
}
function flatten(obj, out, prefix) {
    out = out || {};
    if (!obj || typeof obj !== 'object') return out;
    for (const k in obj) {
        const v = obj[k];
        const key = String(k).toLowerCase();
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            flatten(v, out, key);
            if (key === 'user' || key === 'userinfo' || key === 'user_info') {
                for (const sk in v) {
                    const sv = v[sk];
                    if (sv !== null && typeof sv !== 'object') out[String(sk).toLowerCase()] = sv;
                }
            }
        } else if (v !== null && typeof v !== 'object') {
            out[key] = v;
        }
    }
    return out;
}
function parseBody(body) {
    const out = {};
    if (!body) return out;
    if (typeof body === 'object') return flatten(body, out);
    let text = String(body);
    try { return flatten(JSON.parse(text), out); } catch (e) {}
    text.split('&').forEach(function (pair) {
        const i = pair.indexOf('=');
        if (i < 0) return;
        let k = pair.slice(0, i), v = pair.slice(i + 1);
        try { k = decodeURIComponent(k); v = decodeURIComponent(v); } catch (e) {}
        out[k.toLowerCase()] = v;
    });
    return out;
}
function pick(kv, keys) {
    for (const k of keys) {
        const v = kv[k];
        if (v === undefined || v === null) continue;
        const s = String(v).trim();
        if (s && s !== '-' && s !== 'undefined' && s !== 'null') return s;
    }
    return '';
}
// 团团赚分享链接 utm_term 中按 2024 定位 64 位设备 UUID（源自美团团 v2.2.7 getUUID）
function uuidFromUtmTerm(str) {
    if (!str) return '';
    let term = '';
    const m = String(str).match(/[?&]utm_term=([^&#]+)/i);
    if (m) {
        try { term = decodeURIComponent(m[1]); } catch (e) { term = m[1]; }
    } else if (/^[A-Za-z0-9_-]{40,}$/.test(String(str))) {
        term = String(str);
    }
    const idx = term.indexOf('2024');
    if (idx < 0) return '';
    let uuid = '';
    if (idx < term.length / 2) {
        const start = idx + 14;
        uuid = term.slice(start, start + 64);
    } else {
        uuid = term.slice(Math.max(0, idx - 64), idx);
    }
    return /^[A-Za-z0-9_-]{32,64}$/.test(uuid) ? uuid : '';
}
function isUid(v) {
    return /^\d{4,20}$/.test(String(v || ''));
}
function isUuid(v) {
    return /^[A-Za-z0-9_-]{16,64}$/.test(String(v || '')) && !/^\d{1,15}$/.test(String(v || ''));
}
function mask(v) {
    if (!v) return '';
    return v.length > 10 ? v.slice(0, 4) + '****' + v.slice(-4) : v.slice(0, 2) + '**';
}
function loadList() {
    try {
        const data = JSON.parse(getStore(STORE_KEY) || '[]');
        return Array.isArray(data) ? data : [];
    } catch (e) {
        return [];
    }
}
function saveList(list) {
    setStore(JSON.stringify(list), STORE_KEY);
}

// ---------- 从一次请求/响应中抽取三参数 ----------
function extract() {
    const headers = lowerHeaders(typeof $request !== 'undefined' ? $request.headers : {});
    const cookies = parseCookies(headers);
    const urlObj = typeof $request !== 'undefined' ? ($request.url || '') : '';
    const query = parseQuery(urlObj);
    const reqBody = typeof $request !== 'undefined' ? parseBody($request.body) : {};
    const rspBody = typeof $response !== 'undefined' ? parseBody($response.body) : {};
    const rspHeaders = lowerHeaders(typeof $response !== 'undefined' ? $response.headers : {});

    // 按可信度顺序依次取值，避免响应里的业务 token 覆盖登录 token
    const sources = [headers, cookies, query, reqBody, rspBody];
    function pickFrom(keys, srcList) {
        for (const src of (srcList || sources)) {
            const v = pick(src, keys);
            if (v) return v;
        }
        return '';
    }

    // token：请求头 token 优先（fmz200/get_cookie.js 实测位置），其次 Cookie / 参数
    const token = pickFrom([
        'token', 'mttoken', 'wm_logintoken', 'usertoken',
        'mt_c_token', 'thirdlogin_token', 'accesstoken', 't'
    ]).replace(/^token=/i, '');

    // uid：只认纯数字，避免把订单号或短串误当成用户 ID
    let uid = '';
    for (const k of ['csecuserid', 'userid', 'user_id', 'uid']) {
        const cand = pickFrom([k]);
        if (isUid(cand)) { uid = cand; break; }
    }
    if (!uid) {
        const rspUid = pick(rspBody, ['userid', 'user_id', 'id', 'uid']);
        if (isUid(rspUid)) uid = rspUid;
    }

    // uuid：真实设备号，兼容 csecuuid / mtDeviceId / nb_uuid / wm_uuid / uuid / xuuid
    let uuid = pickFrom([
        'csecuuid', 'mtdeviceid', 'nb_uuid', 'nb_deviceid', 'wm_uuid',
        'uuid', 'xuuid', 'deviceid', 'device_id'
    ]);
    if (!isUuid(uuid)) uuid = '';
    if (!uuid) {
        const candidates = [urlObj, rspHeaders.location, query.utm_term, reqBody.utm_term,
                            rspBody.utm_term, cookies.uuid, headers['x-titans-user'],
                            rspBody.uuid, rspBody.csecuuid];
        for (const c of candidates) {
            const u = uuidFromUtmTerm(c);
            if (u) { uuid = u; break; }
        }
    }

    const username = pickFrom(['username', 'nickname', 'name', 'mobile'], [rspBody, headers, cookies, query, reqBody]);

    return { token, uid, uuid, username };
}

// ---------- 缺 uid 时用 token 补查（美团团 v2.2.7 userdata 同款接口） ----------
function queryUid(token) {
    return new Promise(function (resolve) {
        if (!token || typeof $httpClient === 'undefined') return resolve({ uid: '', username: '' });
        try {
            $httpClient.get({
                url: USER_INFO_API,
                headers: {
                    'token': token,
                    'Origin': 'https://mtaccount.meituan.com',
                    'Referer': 'https://mtaccount.meituan.com/user/',
                    'X-Requested-With': 'com.sankuai.meituan',
                    'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36'
                },
                timeout: 10
            }, function (err, resp, body) {
                try {
                    if (err) return resolve({ uid: '', username: '' });
                    const j = JSON.parse(body || '{}');
                    const u = (j.user || (j.data && j.data.user) || {});
                    resolve({
                        uid: isUid(u.id) ? String(u.id) : '',
                        username: u.username || u.nickname || u.mobile || ''
                    });
                } catch (e) {
                    resolve({ uid: '', username: '' });
                }
            });
        } catch (e) {
            resolve({ uid: '', username: '' });
        }
    });
}

// ---------- 合并到持久化列表 ----------
function mergeAccount(item, note) {
    const list = loadList();
    let rec = null;
    // 依次按 uuid / uid / token 找同一账号
    for (const field of ['uuid', 'uid', 'token']) {
        if (!item[field]) continue;
        rec = list.find(function (x) { return x[field] && x[field] === item[field]; });
        if (rec) break;
    }
    const isNew = !rec;
    if (!rec) {
        rec = { token: '', uid: '', uuid: '', username: '', note: note || '', complete: false, notified: false };
        list.push(rec);
    }
    let changed = isNew;
    ['token', 'uid', 'uuid', 'username'].forEach(function (f) {
        if (item[f] && rec[f] !== item[f]) {
            rec[f] = item[f];
            changed = true;
        }
    });
    if (note && !rec.note) { rec.note = note; changed = true; }
    if (!rec.note && rec.username) { rec.note = rec.username; changed = true; }
    rec.complete = Boolean(rec.token && rec.uid && rec.uuid);
    rec.updated = Date.now();
    saveList(list);
    return { rec: rec, changed: changed };
}

function formatOutput(rec) {
    const note = rec.note || rec.username || '美团';
    return {
        full: `${note}|${rec.token}|${rec.uid}|${rec.uuid}|`,
        short: `${rec.token}|${rec.uid}|${rec.uuid}`
    };
}

function report(rec, action) {
    const out = formatOutput(rec);
    console.log(`[美团参数] ${action} ${rec.note || rec.username || ''}`);
    console.log(`[美团参数] MT_ACCOUNTS: ${out.full}`);
    console.log(`[美团参数] 简版: ${out.short}`);
    notify(`美团参数已获取${action === '更新' ? '（更新）' : ''}`,
           `uid=${rec.uid} uuid=${mask(rec.uuid)}`,
           `MT_ACCOUNTS:\n${out.full}\n\n简版:\n${out.short}`);
}

// ---------- 主流程 ----------
!(async function () {
    try {
        const note = (typeof $argument !== 'undefined' && String($argument).trim()) || '';

        // 无 $request：定时 / 手动查看已保存账号
        if (typeof $request === 'undefined') {
            const list = loadList().filter(function (x) { return x.token && x.uid && x.uuid; });
            if (!list.length) {
                notify('美团参数', '暂无完整账号', '打开美团 App 触发任意请求自动抓取 token / uid / uuid');
            } else {
                const lines = list.map(function (x) { return formatOutput(x).full; });
                notify(`美团参数（共 ${list.length} 个）`, '已保存的 MT_ACCOUNTS', lines.join('\n'));
                console.log('[美团参数] 已保存账号：\n' + lines.join('\n'));
            }
            done();
            return;
        }

        const item = extract();
        if (!item.token && !item.uid && !item.uuid) {
            done();
            return;
        }

        // 缺 uid 且有 token：在响应阶段补查用户信息，不影响请求放行
        if (!item.uid && item.token && typeof $response !== 'undefined') {
            const info = await queryUid(item.token);
            if (info.uid) item.uid = info.uid;
            if (!item.username && info.username) item.username = info.username;
        }

        const merged = mergeAccount(item, note);
        const rec = merged.rec;
        if (rec.complete && merged.changed && !rec.notified) {
            rec.notified = true;
            saveList(loadList().map(function (x) {
                return x.token === rec.token && x.uid === rec.uid && x.uuid === rec.uuid ? rec : x;
            }));
            report(rec, '抓取');
        } else if (rec.complete && merged.changed) {
            report(rec, '更新');
        } else if (!rec.complete) {
            console.log(`[美团参数] 暂存进度 token=${mask(rec.token)} uid=${rec.uid || '-'} uuid=${mask(rec.uuid)}`);
        }
    } catch (e) {
        console.log('[美团参数] 异常: ' + (e && e.message ? e.message : e));
    }
    done();
})();
