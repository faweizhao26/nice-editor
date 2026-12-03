# Nice 编辑器

复刻 [Markdown Nice / mdnice](https://github.com/mdnice/markdown-nice) 的**核心编辑器**：
写 Markdown → 实时排版预览 → 一键复制到微信公众号 / 知乎 / 掘金 / CSDN，粘贴即成型。

纯前端实现，不需要后端：草稿和偏好全部存在浏览器 localStorage 里。

---

## 一、它到底解决了什么问题

这是整个项目唯一值得理解的一点：

> **微信公众号编辑器会丢掉 `<style>` 标签，也会丢掉 class 选择器，只认元素上的内联 `style`。**

所以「把网页 HTML 粘进公众号」必然掉样式。mdnice 的做法（也是本项目的做法）是：

```
Markdown
  → markdown-it 渲染成带 class 的 HTML
  → 套上主题 CSS（作用域 #nice）
  → juice 把 CSS 内联到每一个元素上          ← 关键一步
  → 写进剪贴板（text/html + text/plain）
  → 粘到公众号后台，样式原样保留
```

数学公式另有一层处理：微信不支持 MathJax/KaTeX 的字体与 CSS，但**保留内联 SVG**。
所以公式用 MathJax 的 SVG 输出，复制时把 `<mjx-container>` 换成带内联样式的
`<section><svg>…</svg></section>`。知乎则换成 `<img data-eeimg>`，
掘金换成 `https://juejin.im/equation?tex=…` 图片。

代码块的空白用 `<br/>` + `&nbsp;` 保住（`src/lib/markdown.ts` 的 `toWeChatCode`），
这是微信里代码缩进不塌的关键。

---

## 二、快速开始

```bash
npm install          # 装依赖（postinstall 会把 MathJax 包拷进 public/mathjax）
npm run dev          # 开发：http://localhost:3000
npm run build        # 构建静态站点到 out/
npm run typecheck    # 类型检查
```

### 部署到 GitHub Pages（本项目实际的部署方式）

线上地址：**https://faweizhao26.github.io/nice-editor/**

用的是 **gh-pages 分支**模式，不是 `actions/deploy-pages`：

- 推 `main` → 工作流 `npm ci` + `BASE_PATH=/nice-editor npm run build` → 把 `out/`
  以孤儿提交强推到 `gh-pages` 分支 → Pages 自动重建。
- **为什么不用 `actions/deploy-pages`**：新建仓库首次启用 Pages 需要管理员权限，
  工作流里的 `GITHUB_TOKEN` 会以 `Create Pages site failed. Error: Resource not
  accessible by integration` 失败，即使 `configure-pages` 加了 `enablement: true`。
  而**把产物推到 `gh-pages` 分支，GitHub 会自己把 Pages 打开**（实测新建空仓库也生效），
  一个键都不用点。
- 产物分支带 `.nojekyll`，避免 Jekyll 吞掉 `_next/`。

**项目站点（`https://<user>.github.io/<repo>/`）必须设 basePath**，否则 `/_next/...` 会 404。
工作流里从 `github.event.repository.name` 取，本地想模拟时手动给：

```bash
BASE_PATH=/nice-editor npm run build     # 模拟项目站点
npm run build                            # 根路径部署（Vercel / 自定义域名）留空即可
```

想本地验证「挂在子路径下」的效果：

```bash
mkdir -p /tmp/pages-root/nice-editor && cp -R out/. /tmp/pages-root/nice-editor/
cd /tmp/pages-root && python3 -m http.server 4322
# 打开 http://127.0.0.1:4322/nice-editor/
```

`deploy.sh` 是换仓库/首次部署用的一键脚本：

```bash
./deploy.sh <owner>/<repo>    # 本地先校验构建，再配 remote 并推送
```

---

## 三、目录结构

```
src/
├─ app/
│  ├─ layout.tsx            根布局（zh-CN、主题色、元信息）
│  ├─ page.tsx              入口，只挂 EditorApp
│  └─ globals.css           应用外壳样式（面板、编辑器、预览框、打印样式）
├─ components/
│  ├─ EditorApp.tsx         总装：布局、同步滚动、复制、导入导出、Toast
│  ├─ MdEditor.tsx          CodeMirror 6 编辑器 + 快捷键
│  ├─ PreviewPane.tsx       预览区（注入主题 <style> + 渲染 #nice）
│  ├─ panels.tsx            8 个面板：文件 / 主题 / 代码主题 / 图床 / 格式 / 功能 / 视图 / 帮助
│  ├─ ui.tsx                面板用的小控件（滑块、色块、开关…）
│  └─ editor/
│     ├─ commands.ts        加粗、标题、列表、外链转脚注、格式化
│     └─ theme.ts           编辑器配色
├─ lib/
│  ├─ markdown.ts           markdown-it 及全部插件（含自写插件）
│  ├─ inline.ts             juice 内联 + 各平台公式适配 + 剪贴板  ★核心
│  ├─ mathjax.ts            MathJax 加载与排版
│  ├─ themes/               base（结构）/ builtin（12 套主题）/ codeThemes（代码高亮）
│  ├─ format.ts             「格式」层：字号、行高、字距、缩进、颜色…
│  ├─ formatDoc.ts          「格式化文档」的 Markdown 规整逻辑
│  ├─ storage.ts            localStorage 草稿、设置、图床配置、导入导出、独立 HTML
│  ├─ upload/               ★图床：适配器 + 压缩 + 命名
│  │  ├─ index.ts           图床注册表、上传分发、自检、从粘贴/拖拽事件取文件
│  │  ├─ github.ts          GitHub Contents API 提交 + jsDelivr/raw 取图
│  │  ├─ custom.ts          任意 HTTP 接口（PicGo-Server / SM.MS / 自建 /api/upload）
│  │  ├─ smms.ts            SM.MS 官方 API
│  │  ├─ image.ts           等比压缩、内容哈希命名、字节数格式化
│  │  └─ types.ts           配置与上传记录的数据模型
│  └─ sample.ts             默认示例文档（同时当功能自测用例）
├─ store/editor.ts          zustand 状态（内容、主题、格式、草稿、持久化）
└─ types/plugins.d.ts       旧插件的类型声明 + MathJax 全局类型
```

---

## 四、功能

**编辑**

- CodeMirror 6，Markdown 语法高亮、行内查找替换（⌘F）
- 快捷键：⌘B 加粗 / ⌘I 斜体 / ⌘D 删除线 / ⌘E 行内代码 / ⌘K 链接 / ⌘1-3 标题 /
  ⌘⇧8 无序 / ⌘⇧9 有序 / ⌘⇧. 引用 / ⌘⇧C 代码块 / ⌘⇧M 公式 / ⌘⇧T 表格 / ⌘L 外链转脚注 /
  **⌥⌘F 一键格式化**（与 mdnice 的 Ctrl/Cmd+Alt+F 一致）
- 编辑器 ↔ 预览同步滚动（可关）
- 布局三态：双栏 / 只看预览 / 只看编辑

**一键格式化**（「功能」面板，或 ⌥⌘F）

- **清隐形字符**：零宽字符（U+200B/200C/200D/2060/FEFF）、不换行空格（U+00A0）、
  全角空格（U+3000）、U+2028/2029 行分隔符 —— 从网页/Word 复制素材时最常见的坑，
  看不见但在微信里会变成莫名的空格和断行
- **中英文 / 数字之间加空格**：`使用PostgreSQL的` → `使用 PostgreSQL 的`
- 中文与 `$` 之间加空格（mdnice 的做法，避免 `中文$x$` 粘在一起导致公式解析不出来）
- 标题、列表、引用、表格分隔行的标记规范化；标题 / 表格 / 分隔线 / 代码块前后补空行，
  连续空行折叠成一个
- **围栏代码块里的内容一字不动**（含缩进、行尾空格、`#!` shebang 这类行）
- 保留「两个以上行尾空格」这种有意的硬换行
- 幂等：重复格式化不会继续改动；已经规整时提示「没有需要改动的地方」
- 可撤销：⌘Z / Ctrl+Z

**表格**

- 插入时可选行列数（滑块）
- 光标放进已有表格后，可**加一行 / 加一列 / 删一行 / 删一列**
  （表头与分隔行不会被删，至少留一列、一行数据；`:---` / `---:` 对齐标记会保留）

**图床**（「图床」面板，或直接把图片拖进编辑区）

四种图床，配置只存在本机 localStorage：

| 图床 | 说明 |
| :--- | :--- |
| **GitHub 仓库**（默认） | 图片作为 commit 提交进仓库，走 jsDelivr / raw / 自定义域名取图。免费可控，代价是图片进 git 历史 |
| 自定义接口 | 任意「POST 图片、返回地址」的 HTTP 接口。内置 PicGo-Server、SM.MS、自建 `/api/upload` 三个预设 |
| SM.MS | 官方 API，注册拿 token 即用 |
| 本地内嵌 | 图片转 data URI 直接写进 Markdown。零配置、不联网；但公众号/知乎会**整张丢掉**，正文还会涨约 33%，只适合自用预览 |

默认是 GitHub，但它要先配 token 和仓库。**没配好时粘贴图片会自动退回「本地内嵌」**，
并在提示里说明原因 —— 图不会丢，但公众号用不了，所以配好之前别直接发文。
（只对「配置缺失」兜底；配置齐全但请求失败会如实报错，不会悄悄降级成 base64。）

- **粘贴 / 拖拽自动上传**：截图 ⌘V 直接变 Markdown；拖进编辑区会显示虚线浮层，
  松手后**插到鼠标落点**（不是光标处）；⌘⇧U / Ctrl+Shift+U 选本地文件
- **上传前压缩**：等比缩到指定宽度再重新编码，实测 1.69MB 的图 → 223.8KB。
  截图/透明背景优先保持 PNG；万一重编码反而更大（照片存成的 PNG 很常见）会自动转
  JPEG 并合成白底；**压缩永远不会让图片变大**，压不下去就用原图。GIF、SVG 原样上传
- **文件名策略**：内容哈希（同一张图天然去重）/ 日期时间 / 保留原文件名
- **先插占位符再替换**：传多张图时正文立刻有反应，且插入顺序与用户操作一致
  （上传是异步的，谁先回来不一定）
- **上传记录**：最近 60 张，带缩略图、体积、时间，可复制地址 / 重新插到光标处
- **图床自检**：「测试图床」按钮。GitHub 走只读检查（读仓库 + 验写权限，不往用户仓库里塞测试文件），
  其他接口直接传一张 1×1 的图 —— 这是唯一可信的验证方式
- 失败提示是人话：401 token 过期、403 权限不足并指出该给什么 scope、404 仓库或分支不存在、
  私有仓库不能用 jsDelivr 取图、接口没开 CORS……

**统计**（状态栏 + 「功能」面板）

按**渲染后的正文**算，不含 `#`、`**`、表格竖线、URL 这些 Markdown 语法标记 ——
用源文档长度会虚高（实测 95 字符的源文档，正文只有 57 字）。

正文字数 / 其中中文 / 英文单词 / 预计阅读（中文 400 字每分、英文 200 词每分）/
源文档字符数与行数。

**本地历史**（「文件」面板）

自动留档，最多 30 份。**格式化前、清空前、导入前、新建前、载入示例前、打开草稿前、
载入分享前**都会先存一份，另有每 3 分钟的自动快照（内容没变会跳过）。
点一条即可回滚 —— 回滚前会先把当前状态存一份，所以**回滚也能再回滚**。

**排版**

- 12 套内置主题 + 自定义 CSS（自己写 `#nice …` 规则）
- 6 套代码高亮主题（取自 highlight.js）+ Mac 窗口风格
- 「格式」层可调：字号、行高、字间距、词间距、段间距、首行缩进、对齐、页边距、
  正文/标题/主题色、页面底色，另有 5 个预设
- 预览宽度：手机 375px / 电脑 677px（公众号正文宽度，所见即所得）

**Markdown 语法**

标题、列表、任务列表、引用（三级嵌套不同配色）、表格、脚注、定义列表、删除线、
高亮 `==x==`、上标 `x^2^`、下标 `H~2~O`、注音 `{漢字|かんじ}`、图片说明、
图片尺寸 `![图](url =200x)`、横屏滑动 `<![图1](u1),![图2](u2)>`、`[toc]` 目录、
数学公式 `$行内$` 与 `$$块级$$`。

**输出**

- 复制到公众号 / 知乎 / 掘金 / CSDN（各平台的公式会被转成对应格式）
- 微信外链转脚注：正文链接变 `[n]`，文末自动生成「参考资料」，
  每条格式为 `链接名: URL`（URL 用 `<em>` 包住，所以自定义 CSS 里的
  `#nice .footnote-item p em` 能命中）；同一个 URL 复用同一个编号；
  自动链接（锚文本就是 URL）不重复写名字
- 导出 `.md`、导出**已内联样式的独立 HTML**（双击可看，也能贴进别的 CMS）
- 打印 / 导出 PDF（只打印正文，自动隐藏全部界面）
- 本地草稿：保存 / 打开 / 删除，最多 50 篇
- **本地历史**：自动快照 + 回滚，最多 30 份
- **分享链接**：把正文 + 主题 + 格式压进 URL 发给同事，点开即恢复

---

## 四·一、分享链接怎么工作

「文件」面板 → **复制分享链接**，得到形如
`https://…/nice-editor/#d=N4IgxiBcIMQASCJrQc…` 的地址。

- 内容放在 **fragment（`#` 后面）**，浏览器不会把它发给服务器 —— 纯静态站点没有后端，
  文章也永远不会落到 GitHub Pages 的日志里。
- 正文 + 标题 + 主题 + 代码主题 + 自定义 CSS + 格式微调一起编码；**只写非默认值**，
  链接能短一截是一截。
- 压缩用 lz-string。它的字母表含 `+` 和 `$`，直接 `encodeURIComponent` 会把链接撑大约 2%，
  所以改成等长替换（`+`→`.`、`$`→`_`），结果全落在 URL 安全字符集内，
  任何聊天工具都不会改写。
- 打开分享链接后，**hash 由 `src/app/layout.tsx` 里的一段引导脚本在 React 之前清掉**。
  这一点很关键：如果用 `useEffect` 清，Next 的路由器会在 hydration 时把 hash 写回去，
  刷新页面就会反复用分享内容覆盖你已经编辑过的正文。
- 长度参考：1700 字的中文文章 → 链接约 2700 字符；超过 8000 字符会提示改用 `.md` 文件。

---

## 四·二、自定义 CSS 与颜色

### 会保存吗

会。自定义 CSS（以及主题、格式微调、草稿）都存在**浏览器 localStorage** 里：

| 键 | 内容 |
| --- | --- |
| `nice:settings` | 主题、代码主题、**自定义 CSS**、格式微调、视图偏好、**图床配置（含 token）** |
| `nice:current` | 当前正在编辑的标题与正文 |
| `nice:drafts` | 手动保存的草稿（最多 50 篇） |
| `nice:uploads` | 最近上传的图片地址（最多 60 条，只存地址不存图） |

所以刷新、关掉浏览器、明天再打开都还在。三个注意点：

- **只在同一台电脑的同一个浏览器里**。换设备 / 换浏览器 / 无痕模式都读不到。
- 清浏览器数据、换域名会丢。重要配置建议随手记一份（或者直接发分享链接给自己，
  分享链接里带 `css` 字段，等于一份备份）。
- 自定义 CSS 是**叠加在主题之上的最后一层**，不选「自定义」主题也会生效。
- **图床 token 也在这个 localStorage 里**。它只会被发给图床自己的 API，但这个站点是公开的静态页，
  别把高权限 token 填进来 —— 建议单独建一个只放图的仓库，token 也只授权那一个仓库。

### 颜色的坑（已修）

「格式」面板里的取色器**不能为空** —— `input[type=color]` 永远有一个具体值。
早期版本在「跟随主题」时显示的是写死的浅色兜底值（页面底色写死 `#ffffff`），
于是在**暗色主题**下点开它、确认一下，就把主题的深色底冲成了白色，而正文仍是主题的
浅灰字 —— 白底浅灰字，预览里看着还行，复制到公众号才发现整篇看不清。

现在：

- 取色器显示的是**当前主题的实际颜色**（暗夜主题下页面底色显示 `#0d1117`）；
- 选中的颜色正好等于主题自己的颜色时，**视为「跟随主题」**，不写死成覆盖值；
- 正文/底色的对比度低于 4.5:1 时面板会直接提示，并给出**「全部恢复跟随主题」**一键还原。

---

## 四·三、图床怎么配

「图床」面板里选一种，填好配置，点**测试图床**确认能通即可。配置只存在本机浏览器，
除了目标图床自己的 API，不会发给任何第三方 —— 这个站点没有服务器可以收。

默认选中的是 **GitHub 仓库**，但配置是空的。在填完 token / owner / repo 之前，
粘贴或拖拽进来的图片会自动退回「本地内嵌」并给出提示，这样第一次用不会先吃一个报错。

### GitHub 仓库（推荐，免费）

1. 建一个**公开**仓库专门放图（比如 `my-images`），私有仓库不能用 jsDelivr 取图；
2. 生成 token：
   - classic：勾 `repo`（只放公开仓库的话 `public_repo` 就够）；
   - fine-grained：仓库只选上面那个，权限给 **Contents: Read and write**；
3. 面板里填 owner / repo / 分支 / 目录（如 `images`），取图域名选 **jsDelivr CDN**；
4. 点「测试图床」——它只做只读检查（读仓库 + 验 `permissions.push`），
   **不会往你的仓库里塞测试文件**。

取图地址长这样：`https://cdn.jsdelivr.net/gh/<owner>/<repo>@<branch>/images/<hash>.png`。

两个必须知道的点：

- **国内访问 `raw.githubusercontent.com` 很不稳**，公众号文章里的图会加载不出来。
  面向国内读者时用 jsDelivr，或者给仓库绑自己的域名 / CDN（取图域名选「自定义域名」）；
- 图片是**一次 commit**，仓库会随文章一起变大。介意的话定期清理，或者换自建图床。

### 自定义接口（最通用）

任何「POST 图片、返回地址」的接口都能接。三个内置预设：

| 预设 | 接口 | 字段名 | 取地址路径 |
| :--- | :--- | :--- | :--- |
| PicGo 本地服务 | `http://127.0.0.1:36677/upload` | `files` | `result.0` |
| SM.MS 接口 | `https://sm.ms/api/v2/upload` | `smfile` | `data.url` |
| 自建 `/api/upload` | 你自己的地址 | `file` | `data.url` |

- **PicGo-Server** 要在 PicGo 里开着（默认监听 `127.0.0.1:36677`）。虽然页面是 https、
  接口是 http，但浏览器把 localhost 视为安全来源，**不会被混合内容策略拦下**；
- 接口必须允许跨域（CORS），否则请求发不出去；
- 「取地址路径」支持 `data.url` / `result.0` / `result[0].url` 这类写法，
  指向响应 JSON 里图片地址的位置；留空会按常见字段自动猜；
- 很多图床出错时也返回 200，靠 body 里的 `success:false` 表示失败 ——
  所以这里**先尝试取地址，取不到才报错**，而不是只看状态码。

### SM.MS

在 [sm.ms/home/apitoken](https://sm.ms/home/apitoken) 生成 token 填进面板即可。
不带 token 也能匿名上传，但限流很紧，写文章基本不可用。

同一张图重复上传时 SM.MS 会返回 `success:false` + `images` 字段（已存在的地址），
适配器把它当**成功**处理 —— 这其实是天然去重，不是错误。

### 本地内嵌（零配置兜底）

图片转成 `data:` URI 直接写进 Markdown，不联网、不依赖任何服务，适合自己预览和导出 HTML。
但**公众号、知乎会丢掉 data URI 图片**，正文体积也会涨约 33%，正式发文请换上面几种。

---

## 四·四、上传链路是怎么走的

```
图片进入编辑器（粘贴 ⌘V / 拖拽 / ⌘⇧U 选文件）
  → MdEditor 的 domEventHandlers 拦下 paste / drop，preventDefault
  → EditorApp 在光标位置插入 <!--uploading:xxx--> 占位符
  → lib/upload/image.ts 等比压缩 + 按内容哈希起名
  → 按当前图床分发到 github.ts / custom.ts / smms.ts / base64
  → 把占位符替换成 ![alt](url)
```

三个值得记住的实现决定：

- **先插占位符，不等上传完再插**。传 5 张图要十几秒，中间正文毫无反应用户会以为没生效，
  然后重复粘贴；占位符还能保证多张图的顺序与用户操作时一致（上传是异步的，谁先回来不一定）。
  用户把占位符删掉的话，结果会退回到「插到光标处」。
- **压缩有「不许变大」的硬约束**。PNG 是无损格式，一张照片存成的 PNG 缩到 1600px
  再编回 PNG 反而会变大（实测 1.69MB → 2.33MB）。所以是三道闸：编出来更小就用；
  变大了就铺白底试 JPEG；还是不小就用原图。
- **压缩改了格式，文件名也跟着改**。PNG 转成 JPEG 之后如果还叫 `.png`，
  静态托管会按扩展名回 `Content-Type: image/png`，能不能显示全看浏览器愿不愿意猜。


## 五、加一套主题

在 `src/lib/themes/builtin.ts` 的 `PALETTES` 里加一条：

```ts
{
  id: "my-theme",
  name: "我的主题",
  desc: "一句话描述",
  accent: "#1e6bb8",        // 主题列表色块 + 标题/列表符号/强调色
  text: "#2b2b2b",
  heading: "#1a1a1a",
  sub: "#9a9a9a",
  link: "#1e6bb8",
  inlineCodeBg: "#f2f2f2",
  inlineCodeColor: "#c7254e",
  quoteBg: "#f7f7f7",
  quoteBorder: "#1e6bb8",
  quoteColor: "#5a5a5a",
  tableHeadBg: "#f2f4f7",
  tableBorder: "#e2e5e9",
  divider: "#e0e0e0",
  headingStyle: "underline", // plain | underline | bar | pill | boxed | center
}
```

`buildThemeCss()` 会把它展开成完整主题。写主题时的三条硬性约束：

1. **不能有 CSS 变量**（`var(--x)`）—— juice 不解析，微信也不认；
2. **选择器必须挂在 `#nice` 下**，否则复制时匹配不到；
3. **别用依赖运行时状态的选择器**（`:hover` 之类）——预览正常，复制后失效。
   `:nth-child` 是可以的，juice 会算出结果再内联。

## 六、加一套代码高亮主题

```bash
# 1. 编辑 scripts/gen-code-themes.mjs 的 STYLES 数组
# 2. 重新生成
npm run gen:code-themes
```

生成时会自动剥掉 CSS 注释、丢掉 `pre code.hljs` 布局规则、把 `.hljs` 的底色挂到
`#nice pre.custom` 上、给 token 类名加作用域。

---

## 七、与 mdnice 的差异

| | mdnice | 本项目 |
| :--- | :--- | :--- |
| 技术栈 | React 16 + MobX + antd 3 + webpack 4 | Next.js 16 + React 19 + TS + zustand |
| 编辑器 | CodeMirror 5（`@uiw/react-codemirror` v1） | CodeMirror 6 |
| 状态 / 持久化 | 部分依赖服务端（登录、图床、主题市场） | 纯前端，localStorage |
| 主题来源 | 服务端 `api.mdnice.com/themes` | 仓库内置 12 套，可自定义 |
| 数学公式 | MathJax v3 `tex-svg-full` | MathJax v4 `tex-svg-nofont` |
| 一键格式化 | Prettier 的 markdown 解析器 + 两条 `$` 空格规则；**不做中英文加空格** | 自写轻量规则（不引 Prettier），**含中英文/数字加空格**，围栏代码块逐字保留 |
| 图片上传 | 阿里云 OSS / 七牛 / GitHub / Gitee / 图壳（走自家服务端） | GitHub / 自定义接口 / SM.MS / 本地内嵌，浏览器直连第三方，粘贴拖拽自动传 |
| 社区 / 会员 | 有 | 无（本次只复刻核心编辑器） |

## 八、已知限制

- **图床是浏览器直连第三方**：没有服务端，所以阿里云 OSS / 腾讯云 COS 这类需要签名的图床
  没法内置 —— 要么把 AccessKey 暴露在页面里（安全事故），要么自己搭签名服务。
  需要的话用一个自己签名的中转接口，填在「自定义接口」里即可。
- **GitHub 图床的国内可访问性**：`raw.githubusercontent.com` 在国内不稳，公众号配图优先用
  jsDelivr 或给仓库绑自己的域名；私有仓库不能用 jsDelivr，必须用自定义域名。
- **没有账号体系**：草稿只在本机浏览器里，换设备不同步。同事之间传文章用「分享链接」或导出的 `.md`。
- **手机是「能看」级别**：面板默认收起、复制条挪到屏幕底部，但没有做「编辑/预览分页签」那套完整响应式。
  写文章建议还是在电脑上。
- **MathJax 只在文档里出现 `$` 公式时才加载**（约 870KB，首屏不受影响）。
- **PC 预览是固定 677px**：窗口不够宽时预览区横向滚动，而不是把预览压窄——
  压窄就失去「所见即所得」的意义了。建议把窗口拉宽或收起左侧面板。
- 复杂公式（`\ce{}`、`\require{}` 等 TeX 扩展）依赖 MathJax 默认扩展集，个别宏包可能不支持。

## 八·一、界面明暗模式

界面外壳（面板、编辑器、状态栏）**跟随系统的 `prefers-color-scheme`**，没有手动切换开关。
系统是深色模式时，整个界面就是深色的，写 Markdown 的那一栏也是深底浅字。

三个容易踩的点，都已修好并留了注释：

- `@uiw/react-codemirror` 的 `theme` 属性**默认是 `'light'`**，会往 `.cm-editor` 注入
  `background-color: #fff`，且排在我们自己的扩展之后 —— 同优先级下它赢。深色模式下
  编辑器就会变成白底，而文字用 `var(--fg)`（浅色）→ 白底浅字，正文完全看不清。
  所以 `MdEditor` 里必须显式传 `theme="none"`。
- CodeMirror 的内置配色（选区、光标、补全弹层）由 `darkTheme` facet 决定，不设就永远
  走浅色那套。用 `darkThemeCompartment` 配合 `matchMedia` 的 `change` 事件实时切换。
- **拿 `EditorView` 必须用 `onCreateEditor`，不能用 `ref.current?.view`**。后者在挂载
  那一刻可能还是 `null`，而写在 `useEffect(..., [])` 里只跑一次 —— 拿不到就永远是
  `null`，所有依赖 view 的功能（同步滚动、表格增删行列）会**静默失效**：点了没反应，
  也不报错。这个坑真实存在过，靠给 action 加「view 不存在」的提示才定位到。

想让界面不跟系统走，把 `globals.css` 里 `@media (prefers-color-scheme: dark)` 那一段
的变量删掉或改成固定值即可。

## 九、许可

代码为本次复刻新写。其中：

- 代码高亮配色取自 [highlight.js](https://github.com/highlightjs/highlight.js)（BSD-3-Clause）；
- MathJax 由 `mathjax` npm 包提供（Apache-2.0）；
- 参考了 [mdnice/markdown-nice](https://github.com/mdnice/markdown-nice) 的实现思路
  （GPL-3.0）。**本项目未复制其源码**，主题 CSS 与插件均为重写；
  若打算商用，仍建议先确认这条边界。
