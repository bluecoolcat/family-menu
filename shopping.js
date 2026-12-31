// 继续使用字符串数组保存配方，兼容已安装的旧版客户端。
const Shopping = (() => {
    const aliases = new Map(Object.entries({
        西红柿: '番茄', 洋柿子: '番茄', 马铃薯: '土豆', 洋芋: '土豆', 菜花: '花菜',
        胡罗卜: '胡萝卜',
        葱花: '小葱', 香葱: '小葱', 小香葱: '小葱', 葱: '小葱', 姜: '生姜', 姜片: '生姜', 姜丝: '生姜', 姜末: '生姜',
        蒜: '大蒜', 蒜瓣: '大蒜', 蒜末: '大蒜', 蒜蓉: '大蒜', 蒜头: '大蒜', 蒜泥: '大蒜',
        猪瘦肉: '瘦肉', 猪肉丝: '瘦肉', 肉丝: '瘦肉', 猪肉末: '肉末',
        食盐: '盐', 食用盐: '盐', 生抽酱油: '生抽', 老抽酱油: '老抽', 油: '食用油'
    }));
    // 同一食材用在多道菜里只合计用量，不改变主辅料归属。
    const extras = new Set(['鸡蛋', '大蒜', '小葱', '虾皮', '紫菜', '生姜', '大葱', '香菜', '小米辣']);
    const seasonings = new Set((
        '盐 海盐 糖 白糖 白砂糖 砂糖 冰糖 红糖 醋 白醋 陈醋 香醋 米醋 黑醋 酱油 生抽 老抽 ' +
        '料酒 黄酒 花雕酒 蚝油 鱼露 蒸鱼豉油 味精 鸡精 鸡粉 胡椒 胡椒粉 白胡椒粉 黑胡椒 黑胡椒粉 ' +
        '淀粉 生粉 水淀粉 香油 麻油 芝麻油 辣椒油 花生油 色拉油 橄榄油 菜籽油 食用油 猪油 ' +
        '豆瓣酱 郫县豆瓣酱 黄豆酱 番茄酱 辣椒酱 甜面酱 糖醋汁 芝麻 白芝麻 干辣椒 辣椒粉 花椒 ' +
        '花椒粉 八角 桂皮 香叶 茴香 孜然 孜然粉 五香粉 十三香 咖喱粉 椒盐 辣椒面 盐焗粉 ' +
        '沙茶酱 辣酱 豆豉 麻酱 芝麻酱 豆豉酱 花雕 花椒油 调和油 白胡椒 蒜蓉辣酱'
    ).split(' '));

    const units = new Map(Object.entries({
        g: ['克', 1], kg: ['克', 1000], 千克: ['克', 1000], 公斤: ['克', 1000],
        斤: ['克', 500], 两: ['克', 50], ml: ['毫升', 1], l: ['毫升', 1000], 升: ['毫升', 1000]
    }));
    const unitPattern = [...units.keys(), '毫升', '克', '个', '枚', '只', '条', '根', '颗', '棵',
        '块', '片', '段', '瓣', '头', '把', '支', '张', '罐', '袋', '盒', '瓶', '包', '碗',
        '杯', '份', '串', '捆', '朵', '壶', '尾', '节', '粒', '勺', '汤匙', '茶匙', '小勺', '大勺'
    ].join('|');
    const numberPattern = '(?:[0-9]+(?:[.][0-9]+)?|[.][0-9]+|[0-9]+/[0-9]+|半|[一二两三四五六七八九十]+)';
    const quantity = '(' + numberPattern + ')(' + unitPattern + ')';
    const suffix = new RegExp('^(.+?)(?:[:×*])?'+ quantity + '$', 'i');
    const prefix = new RegExp('^' + quantity + '(.+)$', 'i');

    function numberValue(raw) {
        if (raw === '半') return 0.5;
        if (raw.includes('/')) {
            const [a, b] = raw.split('/');
            return Number(a) / Number(b);
        }
        if (Number.isFinite(Number(raw))) return Number(raw);
        const digit = s => '零一二三四五六七八九'.indexOf(s.replace('两', '二'));
        if (raw.length === 1 && raw !== '十') return digit(raw);
        if (!/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(raw)) return NaN;
        const [tens, ones] = raw.split('十');
        return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
    }

    function parse(item) {
        const raw = String(item).normalize('NFKC').trim().replaceAll('⁄', '/');
        const tag = raw.match(/^(调料|辅料)\s*:/);
        const text = raw.slice(tag ? tag[0].length : 0).replace(/\s+/g, '').replace(/\(([^()]+)\)$/, '$1');
        const end = text.match(suffix);
        const start = !end && text.match(prefix);
        let name = end ? end[1] : start ? start[3] : text;
        let unit = (end?.[3] || start?.[2] || '').toLowerCase();
        let value = numberValue(end?.[2] || start?.[1] || '0');
        // 不把范围或负数误拆成食材名称和采购量。
        if (!name || /[0-9.\-+~至/×*:–—]$/.test(name) || /^(?:\d|[.+-])/.test(name) ||
            !Number.isFinite(value) || value <= 0) {
            name = text;
            unit = '';
            value = 0;
        }
        const plain = name.replace(/(?:适量|少许|少量|若干)$/, '');
        const canonical = aliases.get(plain) || plain;
        // 旧菜谱有时把葱姜蒜标为调料。购物时仍需列出，并保留写明的用量。
        const extra = extras.has(canonical) || (tag && tag[1] === '辅料');
        if (!extra && (tag || seasonings.has(canonical))) return { name: canonical, seasoning: true };
        name = extra ? canonical : (aliases.get(name) || name);
        const part = extra ? { name, extra: true } : { name };
        if (!unit) return part;
        if (units.has(unit)) {
            const [normalized, multiplier] = units.get(unit);
            value *= multiplier;
            unit = normalized;
        }
        if (name === '鸡蛋' && ['枚', '只', '颗'].includes(unit)) unit = '个';
        if (['土豆', '番茄', '青椒', '茄子'].includes(name) && unit === '颗') unit = '个';
        if (name === '花菜' && unit === '棵') unit = '颗';
        return { ...part, value, unit };
    }

    function validIngredient(raw) {
        const part = parse(raw);
        return !!(part.name && (part.unit || part.extra || part.seasoning));
    }

    function split(text) {
        return text.split(/[,，、;；\n]+/).map(s => s.trim()).filter(Boolean)
            .flatMap(item => {
                if (item === '葱姜蒜') return ['小葱1根', '生姜10克', '大蒜2瓣'];
                if (item === '生抽老抽') return ['生抽', '老抽'];
                return [item];
            });
    }

    // 只在读取时为旧菜谱补缺失的用量，保留用户已填写的用量。
    function ingredientsFor(dish, presets) {
        const preset = presets.find(d => d.name === dish.name && (d.id === dish.id || d.catalogVersion === 2));
        const items = split((dish.ingredients || []).join('，')).filter(s => s !== '食材待定');
        return items.map(raw => {
            const item = parse(raw);
            if (!preset || item.unit || item.seasoning || (item.extra && !extras.has(item.name))) return raw;
            return preset.ingredients.find(s => parse(s).name === item.name) || raw;
        });
    }

    function build(menu, presets = []) {
        const food = new Map(), incomplete = [];
        menu.forEach((dish, index) => {
            const items = ingredientsFor(dish, presets);
            const missing = [];
            for (const raw of items) {
                const { name, unit, value, seasoning, extra } = parse(raw);
                if (!name || seasoning) continue;
                if (!unit && !extra) {
                    missing.push(name);
                    continue;
                }
                if (!food.has(name)) food.set(name, { amounts: new Map(), extra: false });
                const entry = food.get(name);
                if (extra) entry.extra = true;
                if (unit) entry.amounts.set(unit, (entry.amounts.get(unit) || 0) + value);
            }
            if (!items.length || missing.length) incomplete.push({ index, dish: dish.name, missing });
        });
        // 计数和称重可并列在同一行，不假定每个食材的重量。
        const rows = [], sides = [];
        for (const [name, { amounts, extra }] of food) {
            const amount = Array.from(amounts, ([unit, value]) => Number(value.toFixed(4)) + unit).join(' + ');
            (extra ? sides : rows).push({ name, amount });
        }
        return { rows, sides, incomplete };
    }

    function groups(list) {
        return [
            { title: '主料', items: list.rows },
            { title: '辅料', items: list.sides }
        ].filter(group => group.items.length);
    }

    function pendingText(entry) {
        return entry.dish + (entry.missing.length ? '（' + entry.missing.join('、') + '缺用量）' : '（未填食材）');
    }

    function format(menu, list) {
        const lines = ['今日菜单：' + menu.map(d => d.name).join('、'), '', '购物清单：'];
        for (const group of groups(list)) {
            lines.push('', group.title + '：');
            for (const row of group.items) lines.push(row.amount ? row.name + ' ' + row.amount : row.name);
        }
        if (!list.rows.length && !list.sides.length && !list.incomplete.length) lines.push('暂无需要购买的食材。');
        if (list.incomplete.length) lines.push('', '待补充：' + list.incomplete.map(pendingText).join('、'));
        return lines.join('\n');
    }

    return { parse, split, validIngredient, ingredientsFor, build, groups, format, pendingText };
})();
if (typeof module !== 'undefined') module.exports = Shopping;
