const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const Orders = require('../orders.js')
const dish = {id:1,name:'炒青菜',ingredients:['青菜200克']}
const initial = () => ({dishes:[dish],todayMenu:[],history:[],updatedAt:1})
const order = state => Orders.order(state,[dish],'家人',d=>d.ingredients)

async function server() {
    const {MenuStateSync} = await import('../worker.js')
    const store = new Map([['state',initial()]])
    store.put = store.set.bind(store)
    let transaction = Promise.resolve()
    store.transaction = fn => transaction = transaction.then(()=>fn(store))
    const service = new MenuStateSync({storage:store})
    return async (body, route='ops') => {
        const result = await service.fetch(new Request('https://local.test/api/menu-'+route,
            body ? {method:'POST',body:JSON.stringify(body)} : {}))
        return {status:result.status,...await result.json()}
    }
}

test('两个设备同时点同一道菜、超时重试和重复移除，保留另一份菜及两笔历史',async()=>{
    const send=await server()
    const first=order(initial()), second=order(initial())
    await Promise.all([first,second,first].map(op=>send(op)))
    const before=(await send(null,'state')).state
    assert.equal(before.history.length,2)
    assert.equal(before.todayMenu.length,2)
    const remove=Orders.remove(before,before.todayMenu[0])
    await send(remove)
    await send(remove)
    const after=await send(first)
    assert.equal(after.state.todayMenu.length,1)
    assert.equal(after.state.todayMenu[0].lineId,before.todayMenu[1].lineId)
    assert.equal(after.state.history.length,2)
    assert.equal((await send({...initial(),base:1},'state')).status,409)
    assert.equal((await send(initial(),'state')).status,409)
})
test('隐藏、清空、失效菜品和过期操作返回冲突，不能用旧快照覆盖新点菜',async()=>{
    const send=await server()
    const add=await send(order(initial()))
    const clear=Orders.clear(add.state)
    const more=await send(order(initial()))
    assert.ok((await send(clear)).conflict)
    const emptied=await send(Orders.clear(more.state))
    assert.equal(emptied.state.todayMenu.length,0)
    assert.ok((await send(order(initial()))).conflict)
    const hidden = {...emptied.state,base:emptied.state.updatedAt,dishes:[{...dish,hidden:true}]}
    assert.ok((await send(hidden,'state')).ok)
    assert.ok((await send(order(emptied.state))).conflict)
    assert.ok((await send({...order(initial()),created:0})).conflict)
    assert.equal((await send({type:'remove',id:3})).status,400)
    assert.equal((await send({state:initial()},'state')).status,400)
})
test('撤销窗口内不发请求，连续移除不串行锁界面，超时后按独立编号提交',async t=>{
    let now=Date.now()
    t.mock.method(Date,'now',()=>now)
    let state=Orders.project(initial(),[order(initial()),order(initial())])
    let saved=[],sent=[]
    const q=Orders.queue({load:()=>[],put:op=>saved.push(op),drop:op=>saved=saved.filter(x=>x!==op),
        accept:s=>state=s,render(){},blocked:()=>false,conflict:assert.fail,
        send:async op=>{sent.push(op);return {ok:true,opId:op.id,state:Orders.project(state,[op])}}})
    const [one,two]=state.todayMenu
    q.add(Orders.remove(state,one))
    now+=50
    q.add(Orders.remove(state,two))
    assert.equal(q.view(state).todayMenu.length,0)
    q.undo()
    assert.equal(q.view(state).todayMenu[0].lineId,two.lineId)
    now+=2949
    await q.run()
    assert.equal(sent.length,0)
    now++
    await q.run()
    assert.equal(sent.length,1)
    assert.equal(sent[0].lineId,one.lineId)
    assert.equal(saved.length,0)
    assert.equal(q.info().undo,0)
})
test('网页版断网确认、连点、刷新恢复、移除和撤销都无需等待请求',()=>{
    const html=fs.readFileSync(__dirname+'/../index.html','utf8')
    const cache={}; const localStorage=new Proxy(cache,{get:(t,k)=>k==='getItem' ? key=>t[key] :
        k==='setItem' ? (key,v)=>t[key]=v : k==='removeItem' ? key=>delete t[key] : t[k]})
    const nodes = {}
    function boot() {
        const doc = {body:{dataset:{}},addEventListener(){},querySelectorAll:()=>[],
            getElementById:id=>nodes[id] ||= {classList:{toggle(){}},querySelector:()=>({focus(){}}),addEventListener(){}}}
        const ctx = vm.createContext({document:doc,localStorage,window:{location:{protocol:'https:'},scrollTo(){}},
            navigator:{},setTimeout,clearTimeout,fetch:()=>new Promise(()=>{}),alert:assert.fail})
        for(const file of ['shopping','catalog','orders'])
            vm.runInContext(fs.readFileSync(__dirname+'/../'+file+'.js','utf8'),ctx)
        vm.runInContext(html.split('<script>')[1].split('</script>')[0],ctx)
        return code=>vm.runInContext(code,ctx)
    }
    const a=boot()
    a('currentPage="dishes";selectedDishes.add(1);confirmSelection();confirmSelection();outbox.pause()')
    assert.equal(a('currentPage'),'menu')
    assert.equal(a('outbox.info().count'),1)
    assert.equal(a('todayMenu.length'),1)
    const b=boot()
    b('renderOrders();outbox.pause()')
    assert.match(nodes['today-menu'].innerHTML,/番茄炒蛋/)
    b('removeDish(todayMenu[0].lineId)')
    assert.equal(b('todayMenu.length'),0)
    assert.equal(nodes['undo-bar'].hidden,false)
    b('undoRemoval()')
    assert.equal(b('todayMenu.length'),1)
    assert.equal(b('menuHistory.length'),1)
})
test('旧版读取、修改后可提交，过期旧版保存被拒绝，兼容标记不会落库', async()=>{
    const send=await server()
    const legacy=(await send(null,'state')).state
    assert.equal(legacy.dishes[0]._menuRev,1)
    const saved=await send({...legacy,todayMenu:[legacy.dishes[0]]},'state')
    assert.ok(saved.ok)
    assert.equal(saved.state.todayMenu[0]._menuRev,undefined)
    assert.equal((await send(legacy,'state')).status,409)
    assert.equal((await send(null,'state?protocol=2')).state.dishes[0]._menuRev,undefined)
})
