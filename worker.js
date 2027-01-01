const STATE_KEY = 'shared-menu-state';
const DO_STATE_KEY = 'state';
const DO_NAME = 'shared-menu-state';
const LIMIT = 512 * 1024;
const WEEK = 7 * 86400000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {status, headers: {
    'content-type':'application/json; charset=UTF-8', 'cache-control':'no-store'
  }});
}
const size = x => new TextEncoder().encode(JSON.stringify(x)).length;
const token = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(value);
const strings = a => Array.isArray(a) && a.every(x => typeof x === 'string');
const validDish = d => d && (Number.isSafeInteger(d.id) || typeof d.id === 'string') &&
  typeof d.name === 'string' && (!d.ingredients || strings(d.ingredients));
function validState(s) {
  return s && Array.isArray(s.dishes) && s.dishes.every(validDish) &&
    Array.isArray(s.todayMenu) && s.todayMenu.every(validDish) &&
    Array.isArray(s.history) && s.history.every(h => h && typeof h.date === 'string' && strings(h.dishes));
}
function identify(state) {
  if (!state) return null;
  // 旧菜单只在返回时补编号，首次实际写入后固定。读取不会改动家人的数据。
  return {...state,todayMenu:state.todayMenu.map((d,i) => d.lineId ? d :
    {...d,lineId:'legacy-'+(state.updatedAt || 0)+'-'+i})};
}
// 1.0.2 的中转只保留 dishes/todayMenu/history/updatedAt。旧客户端读回的前两道
// 菜带上版本，在旧版整表提交时也能检查并发。标记只在传输中使用，不进入存储。
function legacyView(state) {
  if (!state) return null;
  return {...state,dishes:state.dishes.map((d,i) => i < 2 ? {...d,_menuRev:state.updatedAt} : d)};
}
function stripRevision(row) {
  const {_menuRev, ...clean} = row;
  return clean;
}

function validOp(op) {
  if (!op || !token(op.id) || !Number.isSafeInteger(op.created)) return false;
  if (op.type === 'remove') return token(op.lineId) && typeof op.name === 'string';
  if (op.type === 'clear') return strings(op.lines) && op.lines.every(token);
  return op.type === 'order' && Number.isSafeInteger(op.base) && op.id.length < 72 &&
    typeof op.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(op.date) &&
    typeof op.by === 'string' && op.by.length <= 40 && Array.isArray(op.items) &&
    op.items.length > 0 && op.items.length <= 256 &&
    op.items.every(d => validDish(d) && strings(d.ingredients) && strings(d.source));
}

function applyOperation(state, op, clearedAt) {
  if (op.type === 'remove') {
    const row = state.todayMenu.find(d => d.lineId === op.lineId);
    if (!row) return {state};
    if (row.name !== op.name) return {conflict:'这份菜刚被修改，请核对菜单。'};
    return {state:{...state,todayMenu:state.todayMenu.filter(d => d !== row)}};
  }
  if (op.type === 'clear') {
    const lines = new Set(op.lines);
    if (state.todayMenu.some(d => !lines.has(d.lineId)))
      return {conflict:'家人刚加了菜，未清空菜单。请核对后再操作。'};
    return {state:{...state,todayMenu:[]}};
  }
  if (op.base < clearedAt.at && (!clearedAt.id || op.afterClear !== clearedAt.id)) return {conflict:'家人已清空过菜单，这次点菜没有加入，请重新确认。'};
  const added = [], by = op.by ? {by:op.by} : {};
  for (const item of op.items) {
    const dish = state.dishes.find(d => d.id === item.id);
    if (!dish || dish.hidden || dish.name !== item.name ||
        JSON.stringify(dish.ingredients || []) !== JSON.stringify(item.source))
      return {conflict:'「'+item.name+'」已变化，本次所选菜品未加入，请重新选菜。'};
    const {imageData, ...row} = dish;
    added.push({...row,...by,ingredients:item.ingredients,lineId:op.id+'-'+added.length});
  }
  const history = [{date:op.date,dishes:added.map(d => d.name),...by,opId:op.id}, ...state.history].slice(0,7);
  return {state:{...state,history,todayMenu:state.todayMenu.concat(added)}};
}

// 写入与回执在同一个事务中提交。响应丢失时只返回当前菜单，不重复执行旧指令。
async function transact(tx, body, incremental) {
  const now = Date.now();
  const state = identify(await tx.get(DO_STATE_KEY));
  const rev = state?.updatedAt || 0;
  const stamp = Math.max(rev+1, now);
  if (!incremental) {
    // 管理、照片和补充用量仍传快照，只有基于当前版本的修改才能写入。
    const base = body.base ?? body.dishes.find(d => d._menuRev !== undefined)?._menuRev;
    if (base !== rev && (state || base !== undefined))
      return {status:409,data:{conflict:'家庭菜单已更新，请刷新后重新操作。',state}};
    const next = identify({dishes:body.dishes.map(stripRevision),todayMenu:body.todayMenu.map(stripRevision),
      history:body.history,updatedAt:stamp});
    const ids = next.todayMenu.map(d => d.lineId);
    if (!ids.every(token) || new Set(ids).size !== ids.length || size(next)>LIMIT)
      return {status:400,data:{error:'invalid menu'}};
    if (state?.todayMenu.length && !next.todayMenu.length) await tx.put('clearedAt',{at:stamp});
    await tx.put(DO_STATE_KEY,next);
    return {data:{ok:true,state:body.base === undefined ? legacyView(next) : next}};
  }
  if (!state) return {status:409,data:{error:'menu not initialized'}};
  const op = body;
  const receipts = (await tx.get('operations') || []).filter(e => e.until > now);
  const prior = receipts.find(e => e.id === op.id);
  const reply = (s, conflict) => ({data:{opId:op.id,ok:!conflict,state:s,conflict}});
  if (prior) return reply(state,prior.conflict);
  if (op.created < now-WEEK || op.created > now+86400000)
    return reply(state,'操作时间过期，请检查时间并重新确认菜单。');
  const result = applyOperation(state,op,await tx.get('clearedAt') || {at:0});
  let next = state;
  if (!result.conflict && result.state !== state) {
    const candidate = {...result.state,updatedAt:stamp};
    if (size(candidate) > LIMIT) result.conflict = '家庭菜单容量不足，未能加入，请先精简菜品或照片。';
    else {
      next = candidate;
      await tx.put(DO_STATE_KEY,next);
      if (op.type === 'clear') await tx.put('clearedAt',{at:stamp,id:op.id});
    }
  }
  if (receipts.length >= 6000) throw new Error('operation storage busy');
  receipts.push({id:op.id,until:op.created+WEEK,conflict:result.conflict || ''});
  await tx.put('operations',receipts);
  return reply(next,result.conflict);
}

export class MenuStateSync {
  constructor(ctx) { this.ctx = ctx; }
  async fetch(request) {
    const store = this.ctx.storage;
    const incremental = new URL(request.url).pathname === '/api/menu-ops';
    if (request.method === 'GET' && !incremental) {
      const state = identify(await store.get(DO_STATE_KEY));
      const modern = new URL(request.url).searchParams.get('protocol') === '2';
      return json({state:modern ? state : legacyView(state),storage:'durable-object',operations:1});
    }
    if (request.method !== 'POST') return json({error:'Method not allowed'},405);
    let body;
    try { body = await request.json(); } catch { return json({error:'invalid json'},400); }
    if (size(body)>LIMIT || !(incremental ? validOp(body) : validState(body)))
      return json({error:'invalid request'},400);
    const response = await store.transaction(tx => transact(tx,body,incremental));
    return json(response.data,response.status);
  }
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/api/menu-state' && path !== '/api/menu-ops') return env.ASSETS.fetch(request);
    if (!env.FAMILY_MENU_SYNC) {
      // KV 不支持原子合并，配置异常时不允许降级为覆盖写入。
      if (path === '/api/menu-state' && request.method === 'GET' && env.FAMILY_MENU_STATE) {
        const raw = await env.FAMILY_MENU_STATE.get(STATE_KEY);
        return json({state:raw ? JSON.parse(raw) : null,storage:'kv'});
      }
      return json({error:'Missing sync storage binding'},503);
    }
    const stub = env.FAMILY_MENU_SYNC.get(env.FAMILY_MENU_SYNC.idFromName(DO_NAME));
    return stub.fetch(request);
  }
};
