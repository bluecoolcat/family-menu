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
        const { rows, incomplete } = Shopping.build([dish]);
        assert.deepEqual(incomplete, [], dish.name);
        assert.ok(rows.length, dish.name);
        for (const row of rows) assert.ok(parseFloat(row.amount) > 0, row.name);
    }
    const { rows, spices } = Shopping.build(presets);
    const amounts = Object.fromEntries(rows.map(row => [row.name, row.amount]));
    assert.equal(Object.keys(amounts).length, rows.length);
    assert.equal(amounts.排骨, '800克');
    assert.equal(amounts.鸡蛋, '17个');
    assert.equal(amounts.五花肉, '1600克');
    assert.equal(amounts.青椒, '6个');
    assert.equal(spices.filter(s => s === '生抽').length, 1);
});

test('相同的两份菜也要累加，复制清单只出现一个合计', () => {
    const menu = [presets[5], presets[5], presets[13]];
    const list = Shopping.build(menu);
    assert.deepEqual(list.rows[0], { name: '排骨', amount: '1300克' });
    assert.deepEqual(list.spices, ['糖醋汁', '芝麻']);
    assert.deepEqual(Shopping.format(menu, list).split('\n').filter(s => s.startsWith('排骨')), ['排骨 1300克']);
});

test('换算兼容单位，别名合并，数量和重量保留在同一行', () => {
    const list = Shopping.build([
        { ingredients: ['0.3kg排骨', '鸡蛋2枚', '番茄2个', '盐少许'] },
        { ingredients: ['排骨半斤', '排骨2两', '排骨50g', '鸡蛋一个', '西红柿300克', '食盐', '调料：自制酱汁'] }
    ]);
    assert.deepEqual(list.rows, [
        { name: '排骨', amount: '700克' },
        { name: '鸡蛋', amount: '3个' },
        { name: '番茄', amount: '2个 + 300克' }
    ]);
    assert.deepEqual(list.spices, ['盐', '自制酱汁']);
    assert.deepEqual(list.incomplete, []);
});

test('旧菜谱只补缺少的用量，适配葱姜蒜和生抽老抽', () => {
    const old = { id: 5, name: '红烧鲫鱼', ingredients: ['鲫鱼2条', '葱姜蒜', '生抽老抽'] };
    const soup = { id: 8, name: '番茄鸡蛋汤', ingredients: ['番茄1个', '鸡蛋2个', '葱花'] };
    const list = Shopping.build([old, soup], presets);
    assert.deepEqual(list.incomplete, []);
    assert.deepEqual(list.rows.slice(0, 2), [{ name: '鲫鱼', amount: '2条' }, { name: '小葱', amount: '2根' }]);
    assert.deepEqual(list.spices, ['生抽', '老抽']);
    assert.equal(list.rows.at(-1).amount, '2个');
    assert.equal(soup.ingredients[2], '葱花');
});

test('自选菜缺少食材或用量时提示补填，复制时保留提示', () => {
    const menu = [{ name: '清炒', ingredients: ['青菜', '盐'] }, { name: '加菜', ingredients: ['食材待定'] }];
    const list = Shopping.build(menu, presets);
    assert.deepEqual(list.rows, []);
    assert.deepEqual(list.spices, ['盐']);
    assert.equal(list.incomplete.length, 2);
    assert.match(Shopping.format(menu, list), /清炒（青菜缺用量）、加菜（未填食材）/);
    for (const item of ['青菜0克', '鸡蛋-1个', '鸡蛋1-2个', '牛肉适量']) {
        assert.equal(Shopping.parse(item).unit, undefined, item);
    }
});
