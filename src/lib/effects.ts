/**
 * 动效 / 组件库。
 *
 * ## 为什么只能这么做
 *
 * 微信公众号正文会**丢掉 `<style>` 标签、丢掉 class 选择器、禁用 JavaScript**，
 * 所以：
 *   - CSS `@keyframes` 完全没用（keyframes 只能写在 `<style>` 里，而它被整块删掉）；
 *   - `:hover` / `:checked` / `<details>` 这些交互全部无效；
 *   - **唯一能「动」的通道是内联 SVG + SMIL**（`<animate>` / `<animateTransform>`）。
 *     这不是偏门技巧：微信官方的《编辑器插件开发规范》就是围绕 SVG 交互容器写的。
 *
 * ## 于是这里分两类，各用各的技术
 *
 * 1. **动效装饰**：纯 SVG + SMIL，不引用任何外部图片。
 *    踩过的坑都绕开了：必须带 `xmlns`；不能用 `id`（微信会全量剥离，`url(#…)` 全废）；
 *    不能用 `xlink:href`；`animateTransform` 放在自带静态 `transform` 的元素上会
 *    **整个覆盖**它，所以静态定位要多套一层 `<g>`；动画的终态必须等于静态坐标
 *    （万一动画被剥掉，画面还得是完整的）。
 *
 * 2. **图片排版**：纯 HTML + 内联样式。横向滑动用
 *    `overflow-x:auto` + `white-space:nowrap` + `inline-block` —— 这条是微信官方
 *    明确认可的（横向滚动容器在豁免白名单里）。**不用 flex**（各来源结论冲突），
 *    **不用 `position`**（微信可能整条删掉），堆叠靠负 margin + `transform: rotate`。
 *
 * 样式走 CSS 类而不是全写内联，是因为这些类会被 juice 内联到元素上 ——
 * 和主题、代码块走的是同一条链路，所以预览什么样、复制到公众号就什么样。
 *
 * ## 配色不写死
 *
 * 片段里的颜色写成占位符 `{{nice:accent}}` / `{{nice:muted}}` …，
 * **在渲染时才解析成当前主题的实际颜色**（见 `resolveFxColors`）。
 * 不是在插入时烤死的原因：那样换个主题、改个主题色，之前插进去的动效就还是旧颜色，
 * 得一个个重新插。现在是「换主题 → 整篇文章里所有动效立刻跟着变」。
 *
 * CSS 那一份颜色则由 `effectsCss(scope, palette)` 直接插值 —— juice 内联时
 * 拿到的就是具体色值，微信那边才认得。
 */

/**
 * 动效用到的几个颜色。
 *
 * 全部来自当前主题（叠加「格式」面板里的颜色微调），所以动效和正文永远是一套配色。
 */
export interface FxPalette {
  /** 主题色：动效主色、分割线、强调 */
  accent: string;
  /** 正文色 */
  text: string;
  /** 次要文字色：图片说明、辅助线条 */
  muted: string;
  /** 分隔线 / 描边 */
  border: string;
  /** 浅色底：卡片说明条之类 */
  soft: string;
}

/**
 * 把片段里的 `{{nice:accent}}` 换成实际颜色。
 *
 * 认不出来的键**原样留着**，而不是换成空串 —— 换成空串的话 `stroke=""` 会让
 * 整条线消失，用户只会看到「图没了」而不知道发生了什么。
 */
export function resolveFxColors(html: string, p: FxPalette): string {
  return html.replace(/\{\{nice:([a-zA-Z]+)\}\}/g, (whole, key: string) =>
    key in p ? p[key as keyof FxPalette] : whole,
  );
}

/**
 * 动效主色的来源。
 *
 * 默认跟随主题 —— 动效是文章的装饰，配色跟正文不一致会很跳。
 * 想单独指定也行（比如品牌色和主题色不一样的时候）。
 */
export interface FxSettings {
  colorMode: "theme" | "custom";
  /** colorMode = custom 时用的主色 */
  color: string;
}

export const DEFAULT_FX_SETTINGS: FxSettings = { colorMode: "theme", color: "#4f46e5" };

/** 面板里给用户看的颜色清单（预览卡片、色块说明都用它） */
export const FX_COLOR_LABELS: { key: keyof FxPalette; label: string }[] = [
  { key: "accent", label: "主题色" },
  { key: "text", label: "正文色" },
  { key: "muted", label: "次要色" },
  { key: "border", label: "分隔线" },
  { key: "soft", label: "浅底色" },
];

export interface ImageItem {
  url: string;
  alt: string;
}

/** 一行一个图片地址；地址后面可以跟一段说明文字（`url 说明`） */
export function parseImages(text: string): ImageItem[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const sp = line.search(/\s/);
      if (sp < 0) return { url: line, alt: "" };
      return { url: line.slice(0, sp).trim(), alt: line.slice(sp + 1).trim() };
    })
    .filter((i) => /^https?:\/\//.test(i.url) || i.url.startsWith("data:"));
}

/** 转义属性值里的引号，避免用户填的地址把 HTML 撑坏 */
const attr = (s: string) => s.replace(/"/g, "&quot;");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function imgTag(item: ImageItem, cls = ""): string {
  return `<img${cls ? ` class="${cls}"` : ""} src="${attr(item.url)}" alt="${attr(item.alt)}">`;
}

/* ------------------------------------------------------------------ *
 * 样式（作用域可传，预览面板和 #nice 共用同一份）
 * ------------------------------------------------------------------ */

export function effectsCss(scope: string, p: FxPalette): string {
  const s = scope;
  return `
/* ---------- 图片：横向滑动 ---------- */
/* 微信官方把「横向滚动容器」列进了豁免白名单，这条是确定能用的。
   用 inline-block + nowrap，不用 flex —— 各来源对 flex 是否被保留结论冲突。 */
${s} .nice-scroll {
  display: block;
  overflow-x: auto;
  overflow-y: hidden;
  white-space: nowrap;
  width: 100%;
  margin: 14px 0;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x mandatory;
}
${s} .nice-scroll-item {
  display: inline-block;
  width: 76%;
  max-width: 320px;
  vertical-align: top;
  margin-right: 8px;
  white-space: normal;
  scroll-snap-align: center;
}
${s} .nice-scroll-item img {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 6px;
}

/* ---------- 图片：错落堆叠 ---------- */
/* 不用 position（微信可能整条删掉），靠负 margin 叠 + 轻微旋转做出错落感 */
${s} .nice-stack {
  display: block;
  margin: 22px 0;
}
${s} .nice-stack-item {
  display: block;
  width: 86%;
  margin: 0 auto -32px;
  border-radius: 6px;
  overflow: hidden;
  /* 阴影保持中性灰：跟主题色走的话，浅色主题下会变成一团彩色糊在图边上 */
  box-shadow: 0 6px 18px rgba(16, 24, 40, 0.16);
}
${s} .nice-stack-item:last-child {
  margin-bottom: 0;
}
${s} .nice-stack-item:nth-child(odd) {
  transform: rotate(-1.8deg);
}
${s} .nice-stack-item:nth-child(even) {
  transform: rotate(1.8deg);
}
${s} .nice-stack-item img {
  display: block;
  width: 100%;
  height: auto;
}

/* ---------- 图片：网格 ---------- */
/* font-size:0 是为了消掉 inline-block 之间的空白间隙 */
${s} .nice-grid {
  display: block;
  margin: 14px 0;
  font-size: 0;
}
${s} .nice-grid-item {
  display: inline-block;
  vertical-align: top;
  margin-bottom: 6px;
  font-size: 14px;
}
${s} .nice-grid-2 .nice-grid-item {
  width: 49%;
}
${s} .nice-grid-2 .nice-grid-item:nth-child(odd) {
  margin-right: 2%;
}
${s} .nice-grid-3 .nice-grid-item {
  width: 32%;
}
${s} .nice-grid-3 .nice-grid-item:not(:nth-child(3n)) {
  margin-right: 2%;
}
${s} .nice-grid-item img {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 4px;
}
${s} .nice-grid-cap {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: ${p.muted};
  text-align: center;
}

/* ---------- 图片：图文卡片 ---------- */
${s} .nice-card {
  display: block;
  margin: 16px 0;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid ${p.border};
}
${s} .nice-card img {
  display: block;
  width: 100%;
  height: auto;
}
${s} .nice-card-cap {
  display: block;
  padding: 8px 12px;
  font-size: 13px;
  line-height: 1.6;
  color: ${p.muted};
  background: ${p.soft};
}

/* ---------- 分割线 ---------- */
${s} .nice-divider {
  display: block;
  margin: 22px 0;
}
${s} .nice-divider-line {
  height: 1px;
  background: ${p.border};
}
${s} .nice-divider-dash {
  height: 0;
  border-top: 1px dashed ${p.border};
}
${s} .nice-divider-double {
  height: 5px;
  border-top: 1px solid ${p.border};
  border-bottom: 1px solid ${p.border};
}

/* ---------- 动效容器 ---------- */
${s} .nice-fx {
  display: block;
  margin: 18px auto;
}
${s} .nice-fx-inline {
  display: inline-block;
  vertical-align: middle;
  margin: 0 4px;
}
`;
}

/* ------------------------------------------------------------------ *
 * 动效装饰（纯 SVG + SMIL，不引用外部图片）
 * ------------------------------------------------------------------ */

export interface FxPreset {
  id: string;
  name: string;
  /** 卡片上的一句话说明 */
  desc: string;
  /** 是否依赖点击触发（这类效果在电脑上要真点一下才动） */
  interactive?: boolean;
  html: string;
}

export const FX_ANIM: FxPreset[] = [
  {
    id: "spin",
    name: "旋转圆环",
    desc: "6 秒一圈，适合当小标题前的装饰",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
<g transform="translate(32,32)">
<g>
<animateTransform attributeName="transform" type="rotate" values="0;360" dur="6s" repeatCount="indefinite"/>
<circle r="23" fill="none" stroke="{{nice:accent}}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="36 108"/>
</g>
</g>
</svg>`,
  },
  {
    id: "pulse",
    name: "呼吸圆点",
    desc: "缓慢放大再收回，用来引导视线",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">
<g transform="translate(24,24)">
<g>
<animateTransform attributeName="transform" type="scale" values="1;1.35;1" dur="2.4s" repeatCount="indefinite"/>
<circle r="11" fill="{{nice:accent}}"/>
</g>
</g>
</svg>`,
  },
  {
    id: "float",
    name: "上下浮动",
    desc: "箭头缓缓上下飘，提示「继续往下看」",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 64" width="44" height="64">
<g>
<animateTransform attributeName="transform" type="translate" values="0 0;0 12;0 0" dur="1.8s" repeatCount="indefinite"/>
<path d="M22 6 L22 42" stroke="{{nice:muted}}" stroke-width="2" stroke-linecap="round" fill="none"/>
<path d="M12 34 L22 46 L32 34" stroke="{{nice:muted}}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
</g>
</svg>`,
  },
  {
    id: "flow",
    name: "流动虚线",
    desc: "虚线不断往前跑，适合分隔章节",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 12" width="300" height="12">
<line x1="0" y1="6" x2="300" y2="6" stroke="{{nice:accent}}" stroke-width="2" stroke-linecap="round" stroke-dasharray="18 12">
<animate attributeName="stroke-dashoffset" values="0;-60" dur="1.6s" repeatCount="indefinite"/>
</line>
</svg>`,
  },
  {
    id: "twinkle",
    name: "闪烁星光",
    desc: "三颗星依次亮灭，装饰标题或结尾",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 40" width="140" height="40">
<g fill="{{nice:accent}}">
<path d="M22 4 L25.5 15 L36 18 L25.5 21 L22 32 L18.5 21 L8 18 L18.5 15 Z">
<animate attributeName="opacity" values="1;0.2;1" dur="2.1s" repeatCount="indefinite"/>
</path>
<path d="M70 10 L72.5 18 L80 20 L72.5 22 L70 30 L67.5 22 L60 20 L67.5 18 Z">
<animate attributeName="opacity" values="1;0.2;1" dur="2.1s" begin="0.7s" repeatCount="indefinite"/>
</path>
<path d="M114 4 L117.5 15 L128 18 L117.5 21 L114 32 L110.5 21 L100 18 L110.5 15 Z">
<animate attributeName="opacity" values="1;0.2;1" dur="2.1s" begin="1.4s" repeatCount="indefinite"/>
</path>
</g>
</svg>`,
  },
  {
    id: "click",
    name: "点击点亮",
    desc: "点一下才亮起来，读者会想试一下",
    interactive: true,
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 46" width="150" height="46">
<rect x="1" y="1" width="148" height="44" rx="22" fill="none" stroke="{{nice:accent}}" stroke-width="2"/>
<rect x="1" y="1" width="148" height="44" rx="22" fill="{{nice:accent}}" opacity="0">
<animate attributeName="opacity" values="0;1" dur="0.3s" begin="click;touchstart" fill="freeze"/>
</rect>
<text x="75" y="29" text-anchor="middle" font-size="15" fill="{{nice:accent}}">点我试试
<animate attributeName="fill" values="{{nice:accent}};#ffffff" dur="0.3s" begin="click;touchstart" fill="freeze"/>
</text>
</svg>`,
  },
];

/* ------------------------------------------------------------------ *
 * 分割线
 * ------------------------------------------------------------------ */

export const FX_DIVIDER: FxPreset[] = [
  {
    id: "line",
    name: "细实线",
    desc: "最稳妥，哪儿都不出错",
    html: `<section class="nice-divider nice-divider-line"></section>`,
  },
  {
    id: "dash",
    name: "虚线",
    desc: "比实线轻一点，适合分隔小段落",
    html: `<section class="nice-divider nice-divider-dash"></section>`,
  },
  {
    id: "double",
    name: "双线",
    desc: "两条细线，有排版感",
    html: `<section class="nice-divider nice-divider-double"></section>`,
  },
  {
    id: "diamond",
    name: "菱形点线",
    desc: "中间一个菱形，两边短横",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 16" width="260" height="16">
<line x1="0" y1="8" x2="106" y2="8" stroke="{{nice:border}}" stroke-width="1"/>
<line x1="154" y1="8" x2="260" y2="8" stroke="{{nice:border}}" stroke-width="1"/>
<path d="M130 1 L137 8 L130 15 L123 8 Z" fill="{{nice:accent}}"/>
</svg>`,
  },
  {
    id: "wave",
    name: "波浪线",
    desc: "柔和的波浪，适合生活类文章",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 14" width="260" height="14">
<path d="M2 8 Q18 0 34 8 T66 8 T98 8 T130 8 T162 8 T194 8 T226 8 T258 8" fill="none" stroke="{{nice:accent}}" stroke-width="2" stroke-linecap="round"/>
</svg>`,
  },
  {
    id: "dots",
    name: "圆点线",
    desc: "一排小圆点，轻快",
    html: `<svg class="nice-fx" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 12" width="200" height="12">
<g fill="{{nice:accent}}">
<circle cx="10" cy="6" r="3"/><circle cx="40" cy="6" r="3"/><circle cx="70" cy="6" r="3"/><circle cx="100" cy="6" r="3"/><circle cx="130" cy="6" r="3"/><circle cx="160" cy="6" r="3"/><circle cx="190" cy="6" r="3"/>
</g>
</svg>`,
  },
];

/* ------------------------------------------------------------------ *
 * 图片排版
 * ------------------------------------------------------------------ */

export interface LayoutPreset {
  id: string;
  name: string;
  desc: string;
  /** 最少需要几张图 */
  min: number;
  build: (items: ImageItem[]) => string;
}

export const IMAGE_LAYOUTS: LayoutPreset[] = [
  {
    id: "scroll",
    name: "横向滑动",
    desc: "左右滑动看更多，公众号官方支持的写法",
    min: 2,
    build: (items) =>
      [
        `<section class="nice-scroll" data-ignore-width>`,
        ...items.map((i) => `<section class="nice-scroll-item">${imgTag(i)}</section>`),
        `</section>`,
      ].join("\n"),
  },
  {
    id: "stack",
    name: "错落堆叠",
    desc: "一张压一张、微微歪着，像拍立得摊开",
    min: 2,
    build: (items) =>
      [
        `<section class="nice-stack">`,
        ...items.map((i) => `<section class="nice-stack-item">${imgTag(i)}</section>`),
        `</section>`,
      ].join("\n"),
  },
  {
    id: "grid2",
    name: "双栏网格",
    desc: "两列并排，适合对比图",
    min: 2,
    build: (items) =>
      [
        `<section class="nice-grid nice-grid-2">`,
        ...items.map(
          (i) =>
            `<section class="nice-grid-item">${imgTag(i)}${i.alt ? `<span class="nice-grid-cap">${esc(i.alt)}</span>` : ""}</section>`,
        ),
        `</section>`,
      ].join("\n"),
  },
  {
    id: "grid3",
    name: "三栏网格",
    desc: "三列并排，适合一组截图",
    min: 3,
    build: (items) =>
      [
        `<section class="nice-grid nice-grid-3">`,
        ...items.map(
          (i) =>
            `<section class="nice-grid-item">${imgTag(i)}${i.alt ? `<span class="nice-grid-cap">${esc(i.alt)}</span>` : ""}</section>`,
        ),
        `</section>`,
      ].join("\n"),
  },
  {
    id: "card",
    name: "图文卡片",
    desc: "一图一段说明，适合讲解型文章",
    min: 1,
    build: (items) =>
      items
        .map(
          (i) =>
            `<section class="nice-card">${imgTag(i)}${i.alt ? `<section class="nice-card-cap">${esc(i.alt)}</section>` : ""}</section>`,
        )
        .join("\n"),
  },
];

/** 面板里预览用的占位图：纯 data URI，不联网也能看到排版效果 */
export function placeholderImages(n: number): ImageItem[] {
  const colors = ["#4f46e5", "#0ea5e9", "#f59e0b", "#10b981", "#ef4444"];
  return Array.from({ length: n }, (_, i) => {
    const c = colors[i % colors.length];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="${c}"/><text x="160" y="112" font-size="28" fill="#ffffff" text-anchor="middle">图 ${i + 1}</text></svg>`;
    return { url: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, alt: `示例 ${i + 1}` };
  });
}
