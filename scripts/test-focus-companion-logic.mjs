#!/usr/bin/env node
/* doris.focus.companion 新功能链路 · 逻辑层冒烟测试
 * 从 index.html 主脚本按名抽取函数，在 vm 沙箱里配桩跑断言矩阵。 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// 用法: node scripts/test-focus-companion-logic.mjs [repoRoot=过程根目录]
// 验证内置「角色陪伴专注」新功能链路的纯逻辑：壁纸闸门/审批解析/通行证回收/查岗调度/闹钟兜底/催促节奏。
import { fileURLToPath } from 'node:url';
const ROOT = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'custom-apps/focus-companion/index.html'), 'utf8');
const main = html.match(/<script[^>]*>([\s\S]*?)<\/script>/g).map(s => s.replace(/<\/?script[^>]*>/g, '')).sort((a, b) => b.length - a.length)[0];

function extractFn(name) {
  const key = name.includes('(') ? name : ('function ' + name + '(');
  let i = main.indexOf(key);
  if (i < 0) {
    const ck = 'const ' + name + ' = ';
    const ci = main.indexOf(ck);
    if (ci < 0) throw new Error('找不到函数: ' + name);
    const semi = main.indexOf(';', ci);
    return main.slice(ci, semi + 1);
  }
  if (i >= 6 && main.slice(i - 6, i) === 'async ') i -= 6;
  let d = main.indexOf('{', i), depth = 0, j = d;
  for (; j < main.length; j++) {
    if (main[j] === '{') depth++;
    else if (main[j] === '}') { depth--; if (!depth) break; }
  }
  return main.slice(i, j + 1);
}

const FN = ['cfg', 'sdk', 'pad2', 'fmtDur', 'canGenWall', 'wallMode', 'wlParseVerdict',
  'activeWlPasses', 'wlTrust', 'wlTrustAdd', 'scheduleWlCheckin', 'cancelWlCheckinNative',
  'scheduleAlarm', 'scheduleMorning', 'bookSystemAlarm', 'bookSystemAlarmForAppt',
  'apptTimesOf', 'apptAdvance', 'apptGap', 'apptMaxNudge', 'sessionEndAt', 'dkey', 'lockDraftTimes',
  'onAway', 'issueWlPassByCharacter', 'revokeWlPassByCharacter'];
const src = FN.map(extractFn).join('\n\n');

const TASKS = [], ALARMS = [], DBU = [], TL = [], TOASTS = [];
let SETTINGS_SAVED = 0;
const sandbox = {
  T: { WLP: 'wl_passes', ALARM: 'alarms', SESSION: 'sessions' },
  clamp: (n, a, b) => Math.max(a, Math.min(b, n)),
  S: { settings: {}, wlPasses: [], session: null, chars: [{ id: 'c1', name: '小满' }] },
  API: {
    tasks: { schedule: async o => { TASKS.push(o); return { ok: true }; } },
    device: { alarmSet: async o => { ALARMS.push(o); return { ok: true }; }, dndSet: async o => ({ ok: true, on: o.on }), notify: async o => ({ ok: true }) }
  },
  DB: { update: async (t, id, d) => { DBU.push([t, id, d]); return { id }; }, list: async () => [], create: async () => ({ id: 'new1' }) },
  saveSettings: async () => { SETTINGS_SAVED++; return true; },
  syncTimeline: async (cid, txt, kind) => { TL.push([cid, String(txt).slice(0, 60), kind]); },
  charById: id => sandbox.S.chars.find(c => c.id === id) || null,
  anyCharId: () => 'c1',
  charName: id => { const c = sandbox.S.chars.find(x => x.id === id); return c ? c.name : '角色'; },
  pickOneChar: ids => (ids && ids[0]) || 'c1',
  toast: t => TOASTS.push(String(t)),
  render: () => {}, openSheet: () => {}, closeSheet: () => {}, notify: () => {},
  console, Date, JSON, Math, Promise, setTimeout, clearTimeout
};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'extracted.js' });

let pass = 0, fail = 0;
function T(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name + (detail ? '  → ' + detail : '')); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}
const run = code => vm.runInContext(code, sandbox);

console.log('== 1. 壁纸生图闸门 canGenWall / wallMode ==');
run(`S.settings = { wallGenOff: false, customWallUse: false, wallGenWithCustom: false }`);
T('无自定义壁纸 + 生成开 → 允许生图', run(`canGenWall()`) === true);
run(`S.settings.wallGenOff = true`);
T('总开关关 → 不生图', run(`canGenWall()`) === false, 'wallMode=' + run(`wallMode()`));
run(`S.settings = { wallGenOff: false, customWallUse: true, wallGenWithCustom: false }`);
T('用自定义壁纸（默认） → 暂停生图', run(`canGenWall()`) === false, 'wallMode=' + run(`wallMode()`));
run(`S.settings.wallGenWithCustom = true`);
T('AI+我的壁纸 → 允许生图', run(`canGenWall()`) === true, 'wallMode=' + run(`wallMode()`));

console.log('== 2. 白名单审批解析 wlParseVerdict ==');
T('纯 JSON', (() => { const v = run(`wlParseVerdict(JSON.stringify({decision:'approve',grantedMinutes:15,conditions:'',reply:'准了'}))`); return v && v.decision === 'approve' && v.grantedMinutes === 15; })());
T('带 ```json 围栏', (() => { const v = run("wlParseVerdict('```json\\n{\"decision\":\"counter\",\"grantedMinutes\":10}\\n```')"); return v && v.decision === 'counter'; })());
T('带前缀废话', (() => { const v = run(`wlParseVerdict('我的批复如下：{"decision":"reject","grantedMinutes":0,"reply":"不行"}')`); return v && v.decision === 'reject'; })());
T('无效输出 → null', run(`wlParseVerdict('我觉得可以吧')`) === null);

console.log('== 3. 通行证到期回收 activeWlPasses ==');
run(`S.settings.wlTrust = 0; S.wlPasses = [
  { id:'p1', dbId:'db_p1', app:'欧路词典', status:'active', expireAt: Date.now() - 1000, uses: 0 },
  { id:'p2', dbId:'db_p2', app:'地图', status:'active', expireAt: Date.now() + 600000, uses: 1 }
]`);
(async () => {
const act = run(`activeWlPasses()`);
await new Promise(r => setTimeout(r, 40));
T('过期通行证被回收', act.length === 1 && act[0].id === 'p2');
T('到期状态写库', DBU.length === 1 && DBU[0][1] === 'db_p1', DBU.length ? ('DB.update → ' + DBU[0][1]) : 'DBU空');
T('按时回收信任分 +5', sandbox.S.settings.wlTrust === 5);
T('回收留痕进时间线', TL.some(x => x[2] === 'wl_trust' && /欧路词典/.test(x[1])));

console.log('== 4. 查岗随机调度 scheduleWlCheckin ==');
TASKS.length = 0;
await run(`S.settings.wlCheckin = null; scheduleWlCheckin(S.wlPasses[1])`);
await new Promise(r => setTimeout(r, 40));
const chk = sandbox.S.settings.wlCheckin;
T('生成查岗计划（10 分钟时限）', chk && chk.passId === 'p2' && chk.deadlineAt - chk.at === 10 * 60000 && chk.deadlineAt - chk.at === 10 * 60000);
T('宿主任务已排（focus_wlchk_*）', TASKS.some(t => String(t.id).startsWith('focus_wlchk_')));
const chkTask = TASKS.find(t => String(t.id).startsWith('focus_wlchk_'));
T('查岗通知走系统通知栏（shell.notify）', chkTask && chkTask.actions.some(a => a.type === 'shell.notify'));
T('查岗时刻落在通行证窗口内', chkTask && chkTask.delayMs >= 60000 && (Date.now() + chkTask.delayMs) <= sandbox.S.wlPasses[1].expireAt);
run(`S.settings.wlCheckin = null; scheduleWlCheckin({ id:'x', status:'rejected' })`);
T('非 active 通行证不排查岗', !sandbox.S.settings.wlCheckin);

console.log('== 5. 系统闹钟兜底 scheduleAlarm / scheduleMorning ==');
ALARMS.length = 0; TASKS.length = 0;
run(`scheduleAlarm({ time: '07:30', charId: 'c1' })`).then(() => {}).catch(() => {});

  TASKS.length = 0; ALARMS.length = 0;
  await run(`scheduleAlarm({ time: '07:30', charId: 'c1' })`);
  await new Promise(r => setTimeout(r, 30));
  T('语音闹钟保存 → 立系统时钟闹钟 07:30', ALARMS.some(a => a.hour === 7 && a.minute === 30 && /叫你起床/.test(a.message)), JSON.stringify(ALARMS));
  const at = TASKS.find(t => String(t.id).startsWith('focus_alarm_'));
  T('叫早任务带 shell.notify（页面死了也能收）', at && at.actions.some(a => a.type === 'shell.notify'));
  TASKS.length = 0; ALARMS.length = 0;
  await run(`scheduleAlarm({ time: '08:00' }, true)`);
  T('boot 重排静默 → 不重复立系统闹钟', ALARMS.length === 0, 'ALARMS=' + JSON.stringify(ALARMS));
  ALARMS.length = 0; TASKS.length = 0;
  await run(`scheduleMorning({ time: '06:50', charId: 'c1', enabled: true })`);
  await new Promise(r => setTimeout(r, 30));
  T('晨间闭环 → 立系统闹钟 06:50', ALARMS.some(a => a.hour === 6 && a.minute === 50 && /晨间/.test(a.message)), JSON.stringify(ALARMS));
  const mt = TASKS.find(t => String(t.id) === 'focus_morning');
  T('晨间任务带 shell.notify', mt && mt.actions.some(a => a.type === 'shell.notify'));
  TASKS.length = 0; ALARMS.length = 0;
  await run(`scheduleMorning({ time: '06:50' }, true)`);
  T('晨间 boot 重排静默', ALARMS.length === 0);

  console.log('== 6. 预约催促节奏 apptTimesOf ==');
  run(`S.settings.apptAdvanceMin = 10; S.settings.apptGapMin = 5; S.settings.apptMaxNudge = 3;`);
  const times = run(`apptTimesOf({ startAt: 1000000 })`);
  T('默认 T-10 / T-5 / T-0 三次催促', times.length === 3 && times[2] === 1000000 && times[1] === 1000000 - 5 * 60000 && times[0] === 1000000 - 10 * 60000, JSON.stringify(times.map(t => (1000000 - t) / 60000)));

  console.log('== 7. 通行证签发 → 查岗联动（bookSystemAlarmForAppt 回归） ==');
  ALARMS.length = 0;
  await run(`bookSystemAlarmForAppt({ startAt: new Date('2026-11-21T07:30:00').getTime(), task: '背单词' })`);
  T('预约仍保留系统闹钟兜底（M2a 回归）', ALARMS.length === 1 && ALARMS[0].hour === 7 && /TA约你/.test(ALARMS[0].message), JSON.stringify(ALARMS[0]));

  console.log('== 8. 看守锁截止时间 ==');
  const lockEnd = run(`sessionEndAt({ startAt: 1000000, cycles: 2, focusMin: 25, breakMin: 5, phaseEndsAt: 1000000 + 25 * 60000, cycle: 1 })`);
  T('2 轮专注的截止 = 开始 + 2×25 分钟 + 1×5 分钟休息', lockEnd === 1000000 + 55 * 60000, String(lockEnd));
  const pausedEnd = run(`sessionEndAt({ startAt: 1000000, cycles: 2, focusMin: 25, breakMin: 5, phaseEndsAt: 1000000 + 40 * 60000, cycle: 2 })`);
  T('暂停顺延后至少覆盖当前阶段', pausedEnd >= 1000000 + 40 * 60000, String(pausedEnd));

  console.log('== 9. 定时锁机时间段 ==');
  run(`S.draft = {}; S.draft.lockDate = '2026-11-26'; S.draft.lockStart = '22:00'; S.draft.lockEnd = '23:00';`);
  const lock1 = run(`lockDraftTimes()`);
  T('同日 22:00→23:00 = 60 分钟', lock1 && lock1.endAt - lock1.startAt === 3600000, lock1 ? String((lock1.endAt - lock1.startAt) / 60000) : 'null');
  run(`S.draft.lockEnd = '06:00';`);
  const lock2 = run(`lockDraftTimes()`);
  T('跨夜 22:00→次日 06:00 = 480 分钟', lock2 && lock2.endAt - lock2.startAt === 8 * 3600000, lock2 ? String((lock2.endAt - lock2.startAt) / 60000) : 'null');

  console.log('== 10. 离开判定 onAway（白名单 / 空轨迹 / 写明原因） ==');
  await run(`
    (function () {
      var A = { traces: [], msgs: [], sheets: [], punish: 0 };
      globalThis.__away = A;
      S.settings = { punishEnabled: true, punishTrigger: { leave: true }, graceSec: 8, lockedApps: [] };
      S.session = { status: 'running', charIds: ['c1'] };
      lockedAppsFor = () => ['com.dict'];
      pushMsg = (s, r, t) => A.msgs.push(String(t));
      saveSession = async () => {};
      render = () => {};
      bumpSelfTasks = () => {};
      coinDeductFor = async () => {};
      assistLevelFor = () => 'L2';
      pickOneChar = () => 'c1';
      charName = () => '小满';
      syncTimeline = async () => {};
      triggerPunish = async () => { A.punish = (A.punish || 0) + 1; };
      askAwayExcuse = (v, sec, reason) => A.sheets.push(String(reason || ''));
      API.device.foregroundTrace = async () => ({ ok: true, packages: A.traces });
      API.device.notify = async () => ({ ok: true });
    })();
  `);
  const awayCase = async (sec, traces) => {
    sandbox.__away.traces = traces; sandbox.__away.msgs = []; sandbox.__away.sheets = [];
    await run(`S.session.violations = []; lastAwayHandled = 0; onAway(${sec}, Date.now() - ${sec} * 1000)`);
    return { violations: sandbox.S.session.violations || [], msgs: sandbox.__away.msgs, sheets: sandbox.__away.sheets };
  };
  const onlyDesktop = await awayCase(90, [{ package: 'app.floatphone.shell', label: 'Float' }, { package: 'com.hihonor.android.launcher', label: '桌面' }]);
  T('只用了 Float 和桌面 → 不算违规', onlyDesktop.violations.length === 0 && /没有打开白名单外的应用/.test(onlyDesktop.msgs[0] || ''), onlyDesktop.msgs[0]);
  const emptyTrace = await awayCase(300, []);
  T('轨迹为空（熄屏 / 锁屏没开应用）→ 不算违规', emptyTrace.violations.length === 0, emptyTrace.msgs[0]);
  const whitelisted = await awayCase(120, [{ package: 'app.floatphone.shell', label: 'Float' }, { package: 'com.dict', label: '欧路词典' }]);
  T('只去过白名单应用 → 不算违规', whitelisted.violations.length === 0 && /欧路词典/.test(whitelisted.msgs[0] || ''), whitelisted.msgs[0]);
  const leaked = await awayCase(90, [{ package: 'app.floatphone.shell', label: 'Float' }, { package: 'com.xhs', label: '小红书' }]);
  T('混进白名单外的应用 → 记一次违规', leaked.violations.length === 1);
  T('违规记录里写明是哪个应用', /小红书/.test(leaked.violations[0] && leaked.violations[0].detail), leaked.violations[0] && leaked.violations[0].detail);
  T('申诉弹窗拿到同一个原因', leaked.sheets.length === 1 && /小红书/.test(leaked.sheets[0]), leaked.sheets[0]);
  await run(`API.device.foregroundTrace = async () => ({ ok: false, needPermission: 'usage_stats', packages: [] })`);
  const unreadable = await awayCase(90, []);
  T('读不到应用记录 → 仍记违规，但写明是缺权限', unreadable.violations.length === 1 && /使用情况访问/.test(unreadable.violations[0].detail), unreadable.violations[0] && unreadable.violations[0].detail);
  await run(`API.device.foregroundTrace = async () => ({ ok: true, packages: [{ package: 'com.xhs', label: '小红书' }] })`);
  const withinGrace = await awayCase(5, [{ package: 'com.xhs', label: '小红书' }]);
  T('宽限时间内 → 不记违规', withinGrace.violations.length === 0);

  console.log('== 11. 角色签发 / 作废通行证 ==');
  await run(`
    (function () {
      var P = { locks: [] };
      globalThis.__pass = P;
      S.settings = { wlTrust: 0, wlCheckin: null };
      S.draft = { appList: [{ package: 'com.xhs', label: '小红书' }, { package: 'com.dict', label: '欧路词典' }] };
      S.session = { status: 'running' }; S.sessions = [];
      S.wlPassesLoaded = true; S.wlPasses = [];
      loadAll = async () => {};
      scheduleWlCheckin = () => {};
      cancelWlCheckinNative = () => {};
      syncLockNow = () => P.locks.push(S.wlPasses.filter(p => p.status === 'active').map(p => p.package).join('|'));
      API.device.lockStatus = async () => ({ ok: true, running: true });
    })();
  `);
  const lastLock = () => sandbox.__pass.locks[sandbox.__pass.locks.length - 1];
  const issued = await run(`issueWlPassByCharacter('小红书', 20, '查资料', 'c1')`);
  T('按应用名签发通行证（带包名、20 分钟）', issued && issued.ok && issued.package === 'com.xhs' && issued.minutes === 20 && !issued.extended, JSON.stringify(issued));
  T('签发后立刻重推看守锁白名单', lastLock() === 'com.xhs', sandbox.__pass.locks.join(' / '));
  const before = sandbox.S.wlPasses[0].expireAt;
  const extended = await run(`issueWlPassByCharacter('小红书', undefined, '', 'c1')`);
  T('同一应用再签发 = 延长（默认 15 分钟）', extended && extended.ok && extended.extended && extended.expireAt >= before + 15 * 60000, JSON.stringify(extended));
  T('延长不新建重复通行证', sandbox.S.wlPasses.filter(p => p.status === 'active').length === 1);
  const revoked = await run(`revokeWlPassByCharacter('小红书')`);
  T('作废后看守锁白名单收回', revoked && revoked.ok && sandbox.S.wlPasses.every(p => p.status !== 'active') && lastLock() === '', JSON.stringify(revoked));
  const nothing = await run(`revokeWlPassByCharacter('小红书')`);
  T('没有生效中的通行证 → 作废失败并说明', nothing && nothing.ok === false && /没有找到/.test(nothing.error), JSON.stringify(nothing));
  const unknown = await run(`issueWlPassByCharacter('不存在的应用', 10, '', 'c1')`);
  T('找不到应用 → 不签发', unknown && unknown.ok === false && /没找到/.test(unknown.error), JSON.stringify(unknown));
  await run(`S.session = null; API.device.lockStatus = async () => ({ ok: true, running: false })`);
  const idle = await run(`issueWlPassByCharacter('欧路词典', 10, '', 'c1')`);
  T('没在专注、看守锁也没在跑 → 用不着通行证', idle && idle.ok === false, JSON.stringify(idle));

  console.log('\\n结果: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})();
