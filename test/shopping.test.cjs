const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const Shopping = require('../shopping.js');

// 直接检查页面的预置菜谱，避免测试和实际用量不一致。
const html = readFileSync(join(__dirname, '../index.html'), 'utf8');
const presets = runInNewContext(html.match(/const defaultDishes = (\[[\s\S]*?\n\s*\]);/)[1]);

test('52 道预置菜都有明确用量，单选和全选都能合计', () => {
    assert.equal(presets.length, 52);
    for (const dish of presets) {
        const { rows, sides, incomplete } = Shopping.build([dish]);
        assert.deepEqual(incomplete, [], dish.name);
        assert.ok(rows.length + sides.length > 0, dish.name);
        for (const row of [...rows, ...sides]) assert.ok(parseFloat(row.amount) > 0, row.name);
    }
    const { rows, sides } = Shopping.build(presets);
    const amounts = Object.fromEntries(rows.map(row => [row.name, row.amount]));
    assert.equal(Object.keys(amounts).length, rows.length);
    assert.equal(amounts.排骨, '800克');
    assert.equal(amounts.番茄, '3个');
    assert.equal(amounts.五花肉, '1600克');
    assert.equal(amounts.青椒, '6个');
    assert.deepEqual(Object.fromEntries(sides.map(row => [row.name, row.amount])), {
        鸡蛋: '17个', 小葱: '28根', 大蒜: '36瓣', 生姜: '210克', 紫菜: '5克', 虾皮: '10克'
    });
    assert.ok(sides.every(row => !(row.name in amounts)));
});

test('相同的两份菜也要累加，复制清单只出现一个合计', () => {
    const menu = [presets[5], presets[5], presets[13]];
    const list = Shopping.build(menu);
    assert.deepEqual(list.rows[0], { name: '排骨', amount: '1300克' });
    assert.deepEqual(list.sides, []);
    assert.doesNotMatch(Shopping.format(menu, list), /调料|辅料|糖醋汁|芝麻/);
    assert.deepEqual(Shopping.format(menu, list).split('\n').filter(s => s.startsWith('排骨')), ['排骨 1300克']);
});

test('换算兼容单位，别名合并，数量和重量保留在同一行', () => {
    const list = Shopping.build([
        { ingredients: ['0.3kg排骨', '鸡蛋2枚', '番茄2个', '盐少许'] },
        { ingredients: ['排骨半斤', '排骨2两', '排骨50g', '鸡蛋一个', '西红柿300克', '食盐', '调料：自制酱汁'] }
    ]);
    assert.deepEqual(list.rows, [
        { name: '排骨', amount: '700克' },
        { name: '番茄', amount: '2个 + 300克' }
    ]);
    assert.deepEqual(list.sides, [{ name: '鸡蛋', amount: '3个' }]);
    assert.deepEqual(list.incomplete, []);
});

test('旧菜谱只补缺少的用量，适配葱姜蒜和生抽老抽', () => {
    const old = { id: 5, name: '红烧鲫鱼', ingredients: ['鲫鱼2条', '葱姜蒜', '生抽老抽'] };
    const soup = { id: 8, name: '番茄鸡蛋汤', ingredients: ['番茄1个', '鸡蛋2个', '葱花'] };
    const list = Shopping.build([old, soup], presets);
    assert.deepEqual(list.incomplete, []);
    assert.deepEqual(list.rows[0], { name: '鲫鱼', amount: '2条' });
    assert.deepEqual(list.sides, [
        { name: '小葱', amount: '2根' }, { name: '生姜', amount: '10克' }, { name: '大蒜', amount: '2瓣' },
        { name: '鸡蛋', amount: '2个' }
    ]);
    assert.equal(list.rows.at(-1).name, '番茄');
    assert.equal(soup.ingredients[2], '葱花');
});

test('自选菜缺少食材或用量时提示补填，复制时保留提示', () => {
    const menu = [{ name: '清炒', ingredients: ['青菜', '盐'] }, { name: '加菜', ingredients: ['食材待定'] }];
    const list = Shopping.build(menu, presets);
    assert.deepEqual(list.rows, []);
    assert.deepEqual(list.sides, []);
    assert.equal(list.incomplete.length, 2);
    assert.match(Shopping.format(menu, list), /清炒（青菜缺用量）、加菜（未填食材）/);
    for (const item of ['青菜0克', '鸡蛋-1个', '鸡蛋1-2个', '牛肉适量']) {
        assert.equal(Shopping.parse(item).unit, undefined, item);
    }
});

test('调料不进清单，辅料别名合计，菜谱原文和用量不变', () => {
    const menu = [
        { name: '炒菜', ingredients: ['青菜300克', '小葱1根', '姜10克', '大蒜2瓣', '生抽1勺', '老抽酱油', '糖', '食盐少许'] },
        { name: '做汤', ingredients: ['鸡蛋2个', '葱花2根', '姜片0.01kg', '调料：蒜末1瓣', '虾皮5克', '白砂糖10克', '调料：自制酱汁'] }
    ];
    const before = JSON.stringify(menu);
    const list = Shopping.build(menu);
    assert.deepEqual(list.incomplete, []);
    assert.deepEqual(Shopping.format(menu, list).split('\n'), [
        '今日菜单：炒菜、做汤', '', '购物清单：', '', '主料：', '青菜 300克',
        '', '辅料：', '小葱 3根', '生姜 20克', '大蒜 3瓣', '鸡蛋 2个', '虾皮 5克'
    ]);
    assert.equal(JSON.stringify(menu), before);
});

test('辅料可只写名称或手动指定，调料和主料按完整名称识别', () => {
    const menu = [{ name: '家常菜', ingredients: ['大蒜', '蒜蓉', '小葱适量', '虾皮少许', '生姜', '辅料：海米5克',
        '蒜蓉辣酱', '蒜苔200克', '咸肉50克', '盐', '猪油', '调料：白糖'] }];
    const list = Shopping.build(menu);
    assert.deepEqual(list.rows.map(row => row.name), ['蒜苔', '咸肉']);
    assert.deepEqual(list.sides.map(row => row.name), ['大蒜', '小葱', '虾皮', '生姜', '海米']);
    assert.equal(list.sides.at(-1).amount, '5克');
    assert.deepEqual(list.incomplete, []);
    for (const item of menu[0].ingredients) assert.ok(Shopping.validIngredient(item), item);
    assert.equal(Shopping.validIngredient('辅料：'), false);
    assert.equal(Shopping.validIngredient('青菜'), false);
});

test('只有常备调料时不显示空分组或缺用量提示，只有辅料时可单列', () => {
    const menu = [{ name: '自选', ingredients: ['生抽老抽', '糖', '盐', '油', '料酒', '醋'] }];
    const list = Shopping.build(menu);
    assert.deepEqual(Shopping.groups(list), []);
    assert.deepEqual(list.incomplete, []);
    assert.match(Shopping.format(menu, list), /暂无需要购买的食材/);
    menu[0].ingredients.push('虾皮10克');
    assert.deepEqual(Shopping.groups(Shopping.build(menu)), [{ title: '辅料', items: [{ name: '虾皮', amount: '10克' }] }]);
});

test('手动指定要买的辅料不被预置配方里的同名调料覆盖', () => {
    const dish = { ...presets[5], ingredients: ['排骨500克', '辅料：芝麻', '糖醋汁'] };
    assert.deepEqual(Shopping.build([dish], presets).sides, [{name:'芝麻', amount:''}]);
});

test('番茄炒蛋加番茄鸡蛋汤，番茄固定为主料，鸡蛋和小葱固定为辅料', () => {
    const dishes = [presets[0], presets[7]];
    for (const dish of dishes) {
        const list = Shopping.build([dish], presets);
        assert.deepEqual(list.rows.map(r => r.name), ['番茄']);
        assert.deepEqual(list.sides.map(r => r.name), ['鸡蛋', '小葱']);
    }
    const list = Shopping.build(dishes, presets);
    assert.deepEqual(list.rows, [{ name: '番茄', amount: '3个' }]);
    assert.deepEqual(list.sides, [{ name: '鸡蛋', amount: '4个' }, { name: '小葱', amount: '2根' }]);
});

test('干辣椒默认不采购，明确标为辅料时照常列出', () => {
    const dish = { name: '炒花菜', ingredients: ['花菜1颗', '干辣椒3个'] };
    assert.deepEqual(Shopping.build([dish]).sides, []);
    dish.ingredients[1] = '辅料：干辣椒3个';
    assert.deepEqual(Shopping.build([dish]).sides, [{name:'干辣椒', amount:'3个'}]);
});

test('紫菜蛋花汤只有辅料，多份紫菜合并并保留用量，复制时不留空主料栏', () => {
    const soup = presets.find(d => d.name === '紫菜蛋花汤');
    const menu = [soup, soup];
    const list = Shopping.build(menu, presets);
    assert.deepEqual(list.rows, []);
    assert.deepEqual(list.sides, [
        { name: '紫菜', amount: '10克' }, { name: '鸡蛋', amount: '4个' }, { name: '虾皮', amount: '20克' }
    ]);
    assert.deepEqual(Shopping.groups(list).map(g => g.title), ['辅料']);
    const text = Shopping.format(menu, list);
    assert.doesNotMatch(text, /主料|待补充|暂无/);
    assert.match(text, /辅料：\n紫菜 10克\n鸡蛋 4个\n虾皮 20克/);
});
