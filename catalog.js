const Catalog = (() => {
    const categories = [
        { id:'meat', name:'荤菜' }, { id:'veg', name:'素菜' },
        { id:'soup', name:'汤羹' }, { id:'deli', name:'熟菜' },
        { id:'staple', name:'主食' }, { id:'other', name:'其他' }
    ]

    // 分享过的旧菜单按快手/周末分类。按菜名匹配，保留后来手选的分类。
    function categoryFor(dish, presets) {
        if (categories.some(c => c.id === dish.category)) return dish.category
        const source = presets.find(d => d.name === dish.name)
        return source ? source.category : 'other'
    }

    // 只重排视图，保留原始下标给编辑和删除操作。
    function sections(dishes, presets, selected = 'all') {
        const groups = categories.map(c => ({ ...c, entries:[] }))
        dishes.forEach((dish,index) => {
            const id = categoryFor(dish, presets)
            if (selected === 'all' || selected === id) {
                groups.find(group => group.id === id).entries.push({ dish,index })
            }
        })
        return groups.filter(group => group.entries.length)
    }

    // 新菜编号只对应预置图。已有的家庭菜品可能使用了相同编号，按菜名合并。
    function upgradeCatalog(dishes, presets) {
        if (!dishes.length || dishes.some(d => d.catalogVersion >= 2)) return dishes
        const result = dishes.map(d => ({...d, category:categoryFor(d, presets)}))
        let nextId = dishes.reduce((max,d) => Math.max(max,Number(d.id) || 0),0) + 1
        for (const recipe of presets.filter(d => d.catalogVersion === 2)) {
            let index = result.findIndex(d => d.name.trim() === recipe.name)
            if (index < 0 && recipe.name === '丝瓜蛋汤') {
                index = result.findIndex(d => d.name.trim() === '丝瓜鸡蛋汤')
            }
            if (index < 0) {
                result.push({...recipe, id:nextId++, ingredients:recipe.ingredients.slice()})
                continue
            }
            const prior = result[index]
            const hasItems = (prior.ingredients || []).some(s => s.trim() && s.trim() !== '食材待定')
            result[index] = {
                ...recipe, ...prior, name:recipe.name, category:recipe.category, catalogVersion:2,
                ingredients:hasItems ? prior.ingredients : recipe.ingredients.slice()
            }
            if (recipe.category === 'deli') result[index].time = recipe.time
        }
        return result
    }

    // 原图只在本机画布中使用。共享菜单里只放 3:2 的小图，控制轮询和中转的大小。
    const limit = 16 * 1024
    const photoHint = '建议 900 × 600 像素（横图），自动居中裁剪并压缩'
    function validPhoto(value) {
        return typeof value === 'string' && value.length <= limit &&
            /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(value)
    }

    function crop(width, height) {
        if (!(width > 0 && height > 0)) throw new Error('无法读取图片，请更换一张')
        const w = Math.min(width, height * 1.5)
        const h = w / 1.5
        return [(width - w)/2, (height - h)/2, w, h]
    }

    function thumbnail(canvas, image) {
        const source = crop(image.naturalWidth || image.width, image.naturalHeight || image.height)
        const ctx = canvas.getContext('2d')
        for (const width of [432, 324, 240, 180]) {
            canvas.width = width
            canvas.height = width * 2/3
            ctx.fillStyle = '#fff'
            ctx.fillRect(0, 0, width, canvas.height)
            ctx.drawImage(image, ...source, 0, 0, width, canvas.height)
            for (const quality of [0.8, 0.66, 0.52]) {
                const jpeg = canvas.toDataURL('image/jpeg', quality)
                if (validPhoto(jpeg)) return jpeg
            }
        }
        throw new Error('照片压缩失败，请换一张再试')
    }

    function checkPhotos(dishes) {
        const size = dishes.reduce((sum, d) => sum + (d.imageData || '').length, 0)
        if (size > 360 * 1024) throw new Error('家庭菜单图片空间不足，请先移除几张上传的图片。')
    }

    // 同一道菜可多次点单。已点菜品按编号引用图片，避免反复写入同一张照片。
    function forOrder(dish) {
        const { imageData, ...order } = dish
        return order
    }

    function photoOf(dish, dishes) {
        const source = dish.imageData ? dish : dishes && dishes.find(d => d.id === dish.id && d.name === dish.name)
        return source && validPhoto(source.imageData) ? source.imageData : ''
    }

    return {crop, thumbnail, photoOf, photoHint, checkPhotos, forOrder, categories, categoryFor, sections, upgrade:upgradeCatalog}
})()

if (typeof module !== 'undefined') module.exports = Catalog
