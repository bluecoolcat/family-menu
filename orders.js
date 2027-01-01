// 网络确认的快照与待发送操作分开保存。两端使用同一份投影与重试逻辑。
const Orders = (() => {
    const id = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    function identify(state) {
        if (state.todayMenu.every(d => d.lineId)) return state
        return {...state, todayMenu:state.todayMenu.map((d,i) =>
            d.lineId ? d : {...d,lineId:'legacy-'+(state.updatedAt || 0)+'-'+i})}
    }
    function order(state, selected, by, ingredientsFor) {
        if (!selected.length) throw new Error('先选一道菜吧')
        const now = new Date()
        const date = [now.getFullYear(), ('0'+(now.getMonth()+1)).slice(-2), ('0'+now.getDate()).slice(-2)].join('-')
        const items = selected.map(d => {
            const current = state.dishes.find(x => x.id === d.id)
            if (!current || current.hidden || current.name !== d.name) throw new Error('家人刚更新了菜单，请重新选菜。')
            return {id:d.id, name:d.name, source:d.ingredients || [], ingredients:ingredientsFor(d)}
        })
        return {id:id(), type:'order', created:Date.now(), base:state.updatedAt || 0, date, items, by:by || ''}
    }
    function remove(state, dish) {
        if (!dish || !dish.lineId || !state.todayMenu.some(d => d.lineId === dish.lineId))
            throw new Error('菜单刚更新，请核对要移除的菜。')
        return {id:id(), type:'remove', created:Date.now(), lineId:dish.lineId, name:dish.name}
    }
    function clear(state) {
        return {id:id(), type:'clear', created:Date.now(), lines:state.todayMenu.map(d => d.lineId)}
    }
    function project(state, pending) {
        if (!pending.length) return state
        let {todayMenu, history} = state
        for (const op of pending) {
            if (op.type === 'remove') todayMenu = todayMenu.filter(d => d.lineId !== op.lineId)
            if (op.type === 'clear') todayMenu = todayMenu.filter(d => !op.lines.includes(d.lineId))
            if (op.type !== 'order' || history.some(h => h.opId === op.id)) continue
            const author = op.by ? {by:op.by} : {}
            const added = []
            op.items.forEach((item,i) => {
                const lineId = op.id+'-'+i
                if (todayMenu.some(d => d.lineId === lineId)) return
                const dish = state.dishes.find(d => d.id === item.id) || item
                const {imageData, ...row} = dish
                added.push({...row,...author,lineId,name:item.name,ingredients:item.ingredients})
            })
            todayMenu = todayMenu.concat(added)
            if (added.length) history = [{date:op.date,dishes:added.map(d => d.name),...author,opId:op.id},...history].slice(0,7)
        }
        return {...state,todayMenu,history}
    }

    // 先持久化再通知页面。移除在撤销期内只保留在本机，撤销无需向云端发反向操作。
    function queue({load, put, drop, send, accept, render, conflict, blocked}) {
        let pending = load(), active = null, timer, retryAt = 0, failures = 0, paused = false
        const waitUntil = op => op.type === 'remove' ? op.created + 3000 : 0
        const reversible = () => {
            const lastClear = pending.map(op => op.type).lastIndexOf('clear')
            return pending.slice(lastClear+1).filter(op => waitUntil(op) > Date.now() && op !== active)
        }
        function info() {
            const undo = reversible()
            return {count:pending.length, failed:failures > 0, undo:undo.length,
                name:undo.length ? undo[undo.length-1].name : ''}
        }
        function schedule() {
            clearTimeout(timer)
            if (paused || !pending.length) return
            const undo = reversible()
            let at = undo.length ? waitUntil(undo[0]) : Infinity
            if (!active && !blocked()) at = Math.min(at, Math.max(retryAt, waitUntil(pending[0])))
            if (at === Infinity) return
            timer = setTimeout(run, Math.max(0,at - Date.now()))
            if (timer && timer.unref) timer.unref()
        }
        async function run() {
            if (paused) return
            const op = pending[0]
            if (!op || blocked() || active || Math.max(retryAt,waitUntil(op)) > Date.now()) {
                render()
                schedule()
                return
            }
            active = op
            render()
            try {
                const result = await send(op)
                if (!result || result.opId !== op.id || (!result.ok && !result.conflict)) throw new Error('未确认')
                // 先保存服务端已确认的状态，再删除队列。中间退出会用同一编号补发。
                accept(result.state)
                drop(op)
                pending = pending.filter(entry => entry.id !== op.id)
                failures = retryAt = 0
                if (result.conflict) conflict(result.conflict)
            } catch (_) {
                failures++
                retryAt = Date.now() + Math.min(60000, 1500 * Math.pow(2, Math.min(failures-1,6)))
            } finally {
                active = null
                render()
                schedule()
            }
        }
        function add(op) {
            const clear = pending.slice().reverse().find(x => x.type === 'clear')
            if (clear && op.type === 'order') op.afterClear = clear.id
            put(op)
            pending.push(op)
            render()
            schedule()
        }
        function undo() {
            const op = reversible().pop()
            if (!op) return render()
            drop(op)
            pending = pending.filter(entry => entry.id !== op.id)
            render()
            schedule()
        }
        function resume() { paused = false; retryAt = 0; schedule() }
        function pause() { paused = true; clearTimeout(timer) }
        function reload() {
            const stored = load()
            if (active && !stored.some(op => op.id === active.id)) stored.unshift(active)
            pending = stored
            render()
            schedule()
        }
        return {info,add,undo,resume,pause,reload,schedule,run,view:state => project(state,pending)}
    }
    return {identify,order,remove,clear,project,queue}
})()
if (typeof module !== 'undefined') module.exports = Orders
