/**
 * 项目名称：爷爷不泡茶
 * 脚本文件：yybpc.js
 * 参考来源：https://github.com/yang7758258/ohhh_QL-Script/blob/main/yybpc.js
 * 适配说明：改写为 Loon / Surge / QuantumultX 通用的「抓包 + 定时」双模式
 *   - 抓包模式：捕获 webapi.qmai.cn 请求头中的 qm-user-token，多账号去重保存
 *   - 定时模式：依次执行签到 / 查积分 / 查连续签到，汇总推送
 *
 * 手动用法：在 lpx 的「手动Token」参数里填 qm-user-token，多个用 # 或换行分隔
 */

const TITLE = "爷爷不泡茶";
const STORE_KEY = "yybpc_tokens";
const ACTIVITY_ID = "983701274523176960";
const APPID = "wx3423ef0c7b7f19af";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) XWEB/9129";

const isCapture = typeof $request !== "undefined";
const isQuanX = typeof $task !== "undefined";
const isLoon = typeof $loon !== "undefined";
const isSurge = typeof $httpClient !== "undefined" && !isLoon;

let message = "";

!(async () => {
  if (isCapture) {
    capture();
  } else {
    await run();
    if (message) notify(TITLE, "签到结果", message.trim());
  }
})()
  .catch((e) => {
    console.log(`❌ ${TITLE} 执行异常: ${e}`);
    if (!isCapture) notify(TITLE, "❌ 执行异常", String(e));
  })
  .finally(() => {
    $done(isCapture ? {} : undefined);
  });

// ============================ 抓包：保存 token ============================
function capture() {
  try {
    const token = getHeader($request.headers, "qm-user-token");
    if (!token || token === "null" || token === "undefined") {
      console.log("未捕获到 qm-user-token 请求头，忽略");
      return;
    }
    const list = readTokens();
    if (list.includes(token)) {
      console.log(`✅ ${TITLE} 账号已存在，静默跳过`);
      return;
    }
    list.push(token);
    $persistentStore.write(list.join("\n"), STORE_KEY);
    notify(TITLE, "🎉 成功抓取账号", `已保存第 ${list.length} 个账号 Token\n可关闭抓包开关。`);
    console.log(`✅ ${TITLE} 已保存第 ${list.length} 个账号 Token`);
  } catch (e) {
    console.log(`抓包异常: ${e}`);
  }
}

// ============================ 定时任务 ============================
async function run() {
  const stored = readTokens();
  const manual = (typeof $argument !== "undefined" && $argument)
    ? String($argument).split(/[\n#@]/).map((s) => s.trim()).filter(Boolean)
    : [];
  const tokens = [...new Set([...stored, ...manual])];

  if (!tokens.length) {
    console.log("未找到账号 Token，请先抓包或在参数中填写");
    notify(TITLE, "❌ 未找到账号", "请先打开小程序抓包，或在「手动Token」参数填写 qm-user-token");
    return;
  }

  console.log(`\n========= ${TITLE} 开始，共 ${tokens.length} 个账号 =========\n`);
  for (let i = 0; i < tokens.length; i++) {
    console.log(`\n--- 账号 [${i + 1}] 开始 ---`);
    await runAccount(tokens[i], i + 1);
    if (i < tokens.length - 1) await sleep(1500 + Math.random() * 1500);
  }
  console.log(`\n========= ${TITLE} 全部执行完毕 =========`);
}

async function runAccount(token, index) {
  const headers = {
    "qm-from": "wechat",
    "qm-user-token": token,
    "User-Agent": UA,
    "Content-Type": "application/json",
  };

  // 1) 签到
  try {
    const res = await apiPost("https://webapi.qmai.cn/web/cmk-center/sign/takePartInSign", {
      activityId: ACTIVITY_ID,
      appid: APPID,
    }, headers);
    const status = res && res.status;
    if (status === true || status === "true" || status === 1) {
      log(`账号[${index}] 签到成功 🎉`);
      append(`账号[${index}]: 签到成功`);
    } else if (res && res.data && String(res.data.sign).toLowerCase() === "false") {
      log(`账号[${index}] 签到失败：原因未知`);
      append(`账号[${index}]: 签到失败`);
    } else {
      log(`账号[${index}] 签到失败：${getMsg(res)}`);
      append(`账号[${index}]: 签到失败(${getMsg(res)})`);
    }
  } catch (e) {
    log(`账号[${index}] 签到异常：${e}`);
  }

  await sleep(2000);

  // 2) 积分
  try {
    const res = await apiPost("https://webapi.qmai.cn/web/mall-apiserver/integral/user/points-info", {
      appid: APPID,
    }, headers);
    const status = res && res.status;
    if (status === true || status === "true" || status === 1) {
      const pts = res.data && res.data.totalPoints;
      log(`账号[${index}] 当前积分 [${pts}]`);
      append(`账号[${index}]: 积分 ${pts}`);
    } else {
      log(`账号[${index}] 积分查询失败：${getMsg(res)}`);
      append(`账号[${index}]: 积分查询失败`);
    }
  } catch (e) {
    log(`账号[${index}] 积分异常：${e}`);
  }

  await sleep(1000);

  // 3) 连续签到情况
  try {
    const res = await apiPost("https://webapi.qmai.cn/web/cmk-center/sign/userSignStatistics", {
      activityId: ACTIVITY_ID,
      appid: APPID,
    }, headers);
    const status = res && res.status;
    const ok = status === true || status === "true" || status === 1;
    if (ok && res.data) {
      const d = res.data;
      let reward = "";
      try {
        reward = d.nextRewardList[0].rewardList[0].rewardName;
      } catch (e) {}
      log(`账号[${index}] 连续签到 [${d.signDays}] 天，下一阶段奖品 [${reward}]，还需 [${d.nextSignDays}] 天`);
      append(`账号[${index}]: 连续 ${d.signDays} 天，下阶段 ${reward || "?"}（还需 ${d.nextSignDays} 天）`);
    } else {
      log(`账号[${index}] 连续签到查询失败：${getMsg(res)}`);
      append(`账号[${index}]: 签到统计查询失败`);
    }
  } catch (e) {
    log(`账号[${index}] 签到统计异常：${e}`);
  }
}

// ============================ 通用工具 ============================
function readTokens() {
  const raw = (typeof $persistentStore !== "undefined" && $persistentStore.read(STORE_KEY)) || "";
  return [...new Set(String(raw).split(/[\n#@]/).map((s) => s.trim()).filter(Boolean))];
}

function getHeader(headers, name) {
  if (!headers) return "";
  const target = name.toLowerCase();
  for (const k in headers) {
    if (k.toLowerCase() === target) return headers[k];
  }
  return "";
}

function getMsg(res) {
  if (!res) return "接口无返回";
  return res.message || res.msg || "未知错误";
}

function log(text) {
  console.log(text);
}

function append(text) {
  message += `\n${text}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function notify(title, subtitle, body) {
  if (isQuanX) {
    $notify(title, subtitle, body);
  } else if (typeof $notification !== "undefined") {
    $notification.post(title, subtitle, body);
  } else {
    console.log(`${title} ${subtitle} ${body}`);
  }
}

function apiPost(url, body, headers) {
  return new Promise((resolve) => {
    const opt = {
      url,
      headers,
      body: JSON.stringify(body),
      timeout: 20000,
    };
    if (isQuanX) {
      $task.fetch(opt).then(
        (res) => resolve(parseBody(res.body)),
        () => resolve(null)
      );
    } else {
      $httpClient.post(opt, (err, resp, data) => {
        if (err) {
          console.log(`请求失败 ${url}: ${JSON.stringify(err)}`);
          resolve(null);
        } else {
          resolve(parseBody(data));
        }
      });
    }
  });
}

function parseBody(data) {
  try {
    return typeof data === "string" ? JSON.parse(data) : data;
  } catch (e) {
    return null;
  }
}
