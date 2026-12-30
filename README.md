# 今天吃什么 · 家庭点菜系统

手机上用底部导航切换菜单、点菜、管理和清单。电脑上导航在页首，今日菜单和点菜记录左右并排。20 道预置菜配有本地写实风格示意图，自定义菜品可以继续使用自己的图标。

## 快速开始

### 方式一：本地打开（最快）
```bash
# Mac
open index.html

# 或启动本地服务器
python3 -m http.server 8080
# 然后访问 http://localhost:8080
```

### 方式二：部署到 Cloudflare Workers

#### 步骤 1：创建 Cloudflare 账户
访问 https://dash.cloudflare.com/sign-up 注册（免费）

#### 步骤 2：创建 API Token
1. 访问 https://dash.cloudflare.com/profile/api-tokens
2. 点击 "Create Token"
3. 选择 "Custom token"
4. 权限设置：
  - Zone:Read, Zone:Edit
  - Account:Read
  - Workers Scripts:Edit
5. 复制 Token

#### 步骤 3：部署
```bash
export CLOUDFLARE_API_TOKEN=你的token
npx wrangler deploy
```

#### 步骤 4：获取链接
部署成功后会显示类似：
```
Uploaded family-menu
Published family-menu
https://family-menu.<subdomain>.workers.dev
```

### 方式三：使用 npx 临时部署
```bash
# 安装依赖
npm install -g wrangler

# 登录（浏览器会打开授权页面）
wrangler login

# 部署
wrangler deploy
```

## 使用方法

1. **老婆/老公打开链接** → 看到今日菜单
2. **点击"点菜"** → 选择想吃的菜（可多选）
3. **点击"确认点菜"** → 保存到今日菜单
4. **另一方几秒内自动同步** → 看到已点的菜，可继续补充
5. **点击「清单」** → 查看合并后的食材用量，逐项勾选或复制

### 食材用量和合并

- 20 道预置菜按每道一份计算。原来缺少的用量按家常份量估算，点菜前可以在「管理」中调整。
- 同时点番茄炒蛋和番茄鸡蛋汤，清单会列出番茄 3 个、鸡蛋 4 个和小葱 2 根。再点一份同样的菜，用量也会累加。
- 克、千克、斤、两等重量统一换算成克。按个数和按重量填写的同种食材会放在同一行，例如「番茄 2个 + 300克」。
- 添加或编辑菜品时，用逗号或换行分隔食材，例如「鸡蛋2个，排骨300克，盐」。调料只写名称，重复的调料只列一次。不常见的调料可以标成「调料：自制酱汁」。
- 旧菜单里缺少的预置用量会自动补齐，原有用量保留。自选菜缺少用量时，可在清单的「待补充」中补填，这只会更新今日菜单。

## 功能特点

- ✅ 无数量限制点菜
- ✅ 同一链接共享状态
- ✅ 双端自动同步（通常 5 秒内）
- ✅ 随机推荐（"随便"按钮）
- ✅ 分类筛选（快手/周末/汤/主食）
- ✅ 购物清单一键复制
- ✅ PWA支持，可添加到手机桌面
- ✅ 离线可用

## 预置菜品（20道）

**快手菜**：番茄炒蛋、青椒肉丝、麻婆豆腐、炒花菜、宫保鸡丁、豆芽炒牛肉、酸辣土豆丝、地三鲜、雪菜炒笋、水煮虾

**周末菜**：红烧肉、红烧鲫鱼、糖醋排骨、可乐鸡翅、红烧鱼块

**汤羹**：番茄鸡蛋汤、紫菜蛋花汤、玉米排骨汤、腌笃鲜

**主食**：蛋炒饭

## 数据存储

浏览器 LocalStorage 保留以下三个键。部署同步服务后，设备之间也会共享这些数据。
- `dishes` - 菜品库
- `todayMenu` - 今日菜单
- `history` - 最近 7 次确认点菜的记录

直接打开本地文件时，数据只保存在该浏览器中。清除浏览器数据会删除本地记录。

## 同步机制

共享点菜状态优先存储在 Cloudflare Durable Object 中。

- Durable Object 提供单实例强一致读写，避免 Cloudflare KV 常见的 10 到 60 秒传播延迟
- 前端每 5 秒轮询一次，并在页面重新激活时立即同步
- 如果还没有配置 Durable Object，代码会临时回退到 KV，但同步速度仍可能偏慢

旧版本升级后需要重新部署一次：

```bash
npx wrangler deploy
```

## 自定义菜品

编辑 `index.html` 中的 `defaultDishes` 数组即可添加/修改菜品：

```javascript
{
  id: 21,
  name: '新菜品',
  emoji: '🍜',
  category: 'quick',  // quick/weekend/soup/staple
  time: '15分钟',
  ingredients: ['番茄2个', '鸡蛋3个', '盐']
}
```

## 更新样式和图片

- `menu.css` 控制手机、平板和桌面布局，页面无需从外部 CDN 加载样式。
- `images/tomato.webp` 是页首配图，`images/dish-1.webp` 至 `images/dish-20.webp` 对应原有菜品编号。照片仅用于展示，菜名和食材仍来自菜单数据。
- `shopping.js` 负责单位换算、同名合并和复制清单。运行 `node --test test/shopping.test.cjs` 可检查预置食材和合并规则。
- 发布时请一同部署脚本、样式和图片。替换已缓存的静态文件时，更新 `sw.js` 中的缓存版本。已添加到桌面的旧版页面可能需要在联网状态下重新打开一次。

## 技术栈

- HTML5 + 原生 CSS
- Vanilla JavaScript
- LocalStorage 数据持久化
- Service Worker 离线支持
- Cloudflare Workers API
- Cloudflare Durable Object 强一致同步

## License

MIT
