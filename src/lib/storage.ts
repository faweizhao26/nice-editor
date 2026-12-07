import { DEFAULT_FORMAT, type FormatState } from "./format";
import { DEFAULT_CODE_THEME_ID } from "./themes/codeThemes";
import { DEFAULT_THEME_ID } from "./themes/builtin";
import { DEFAULT_UPLOAD_SETTINGS, cloneUploadSettings, type UploadRecord, type UploadSettings } from "./upload";
import { DEFAULT_FX_SETTINGS, type FxSettings } from "./effects";

/**
 * 纯前端持久化：全部落在 localStorage，不依赖任何后端。
 *  - nice:drafts   草稿列表（含正文），最多保留 50 篇
 *  - nice:history  本地历史快照（自动留档，可回滚），最多 30 份
 *  - nice:settings 主题 / 格式 / 视图 / 图床配置（含 token）
 *  - nice:articles 文章库：排版过的每一篇（自动保存，带标题）
 *  - nice:active   当前打开的是哪一篇
 *  - nice:current  当前正在编辑的内容，刷新不丢
 *  - nice:uploads  最近上传过的图片地址
 *
 * `nice:current` 和 `nice:articles` 看着重复，其实分工不同：
 *   - `nice:current` 每次输入都写，是「防崩溃的即时缓冲」，只管当前这一篇；
 *   - `nice:articles` 是文章库，写入是**防抖**的 —— 每敲一个字就把整个文章库
 *     序列化一遍，几十篇文章下来会明显卡顿。
 * 打开时以较新的那份为准（见 store 里的 hydrate）。
 */

/**
 * 旧版的「草稿」结构。
 *
 * 现在只在**升级迁移**时读一次（把老用户手动存过的草稿搬进文章库，见 store 的
 * `migrateArticles`），编辑器本身已经不再写它了 —— 文章库是自动保存的，不需要
 * 用户记得点「保存草稿」。保留这个类型和读写函数是为了不丢老数据。
 */
export interface Draft {
  id: string;
  title: string;
  content: string;
  themeId: string;
  codeThemeId: string;
  customCss: string;
  format: FormatState;
  createdAt: number;
  updatedAt: number;
}

/**
 * 文章库里的一个条目。
 *
 * 和 `Draft` 的区别：`Draft` 要用户手动点「保存草稿」才会有，`Article` 是
 * 自动维护的 —— 用户不需要记得保存，也不会有「上一篇文章被覆盖掉了」这种事。
 */
export interface Article {
  id: string;
  /** 用户起的标题；为空表示「没起过」，列表里会拿正文里猜出来的那个顶上 */
  title: string;
  /**
   * 标题是不是从正文自动猜出来的。
   *
   * 必须记住这件事：用户在标题栏没填过任何东西时，标题应该跟着正文的第一个标题走
   * （正文改成「# 第二篇」，标题就变「第二篇」）；一旦用户手动改过标题，
   * 就再也不该被正文覆盖 —— 否则用户精心起的标题会被自己随手改的小标题冲掉。
   */
  titleAuto?: boolean;
  content: string;
  themeId: string;
  codeThemeId: string;
  customCss: string;
  format: FormatState;
  createdAt: number;
  updatedAt: number;
}

/**
 * 本地历史快照。
 *
 * 为什么需要：`保存当前草稿` 是**按标题覆盖**的 —— 一键格式化、清空、手滑之后，
 * 草稿里的旧版本就没了，只有会话内的 ⌘Z 能救。快照是自动留的，不依赖用户记得点保存。
 */
export interface Snapshot {
  id: string;
  ts: number;
  title: string;
  content: string;
  themeId: string;
  codeThemeId: string;
  customCss: string;
  format: FormatState;
  /** 为什么留的这份快照，显示在列表里（如「格式化前」「清空前」「自动」） */
  reason: string;
}

/**
 * 文章头 / 尾。
 *
 * 为什么做成「设置层」而不是直接写进正文：
 * 写进正文的话，关掉开关就得把内容从 Markdown 里抠出来 —— 一旦用户在头尾里
 * 改过东西，或者正文里本来就有相同的文字，抠谁、抠多少都说不清。
 * 做成设置层之后，正文永远是干净的，头尾只是渲染时叠上去的一层，
 * 预览、复制、导出 HTML、打印全都自动带上。
 *
 * 内容是 **Markdown**（也可以用 HTML），走的是和正文完全相同的渲染管线，
 * 所以标题、引用、分割线、加粗、链接的样式和正文一模一样 —— 这就是「格式不会乱」。
 */
export interface WrapSettings {
  headerOn: boolean;
  header: string;
  footerOn: boolean;
  footer: string;
}

export interface Settings {
  themeId: string;
  codeThemeId: string;
  customCss: string;
  format: FormatState;
  previewType: "phone" | "pc";
  syncScroll: boolean;
  isMacCode: boolean;
  /** 微信外链转脚注：开启后正文链接变成 [n]，文末生成「参考资料」 */
  linkToFoot: boolean;
  /** 图床配置（含 token，只存在本机浏览器） */
  upload: UploadSettings;
  /** 文章头 / 尾 */
  wrap: WrapSettings;
  /** 动效配色 */
  fx: FxSettings;
}

export const SETTINGS_KEY = "nice:settings";
export const DRAFTS_KEY = "nice:drafts";
export const HISTORY_KEY = "nice:history";
export const CURRENT_KEY = "nice:current";
export const UPLOADS_KEY = "nice:uploads";
export const ARTICLES_KEY = "nice:articles";
export const ACTIVE_KEY = "nice:active";
const MAX_DRAFTS = 50;
const MAX_HISTORY = 30;
const MAX_UPLOADS = 60;
const MAX_ARTICLES = 200;

export const DEFAULT_SETTINGS: Settings = {
  themeId: DEFAULT_THEME_ID,
  codeThemeId: DEFAULT_CODE_THEME_ID,
  customCss: "",
  format: DEFAULT_FORMAT,
  previewType: "phone",
  syncScroll: true,
  isMacCode: false,
  linkToFoot: false,
  upload: DEFAULT_UPLOAD_SETTINGS,
  wrap: { headerOn: false, header: "", footerOn: false, footer: "" },
  fx: DEFAULT_FX_SETTINGS,
};

/** 深拷贝一份默认头尾（避免多处共享同一个对象） */
export function defaultWrap(): WrapSettings {
  return { ...DEFAULT_SETTINGS.wrap };
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const canStore = () => typeof window !== "undefined" && !!window.localStorage;

export function loadSettings(): Settings {
  if (!canStore()) {
    return {
      ...DEFAULT_SETTINGS,
      upload: cloneUploadSettings(DEFAULT_UPLOAD_SETTINGS),
      wrap: defaultWrap(),
      fx: { ...DEFAULT_FX_SETTINGS },
    };
  }
  const stored = safeParse<Partial<Settings>>(window.localStorage.getItem(SETTINGS_KEY), {});
  /**
   * 图床配置嵌套了三层（github / custom / smms），必须逐层合并：
   * 直接 `{...DEFAULT, ...stored.upload}` 会让**后来新增的字段**变成 undefined，
   * 老用户升级后打开图床面板就会炸（input 的 value 是 undefined）。
   */
  const up = stored.upload;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    format: { ...DEFAULT_FORMAT, ...(stored.format ?? {}) },
    upload: {
      ...cloneUploadSettings(DEFAULT_UPLOAD_SETTINGS),
      ...(up ?? {}),
      github: { ...DEFAULT_UPLOAD_SETTINGS.github, ...(up?.github ?? {}) },
      custom: { ...DEFAULT_UPLOAD_SETTINGS.custom, ...(up?.custom ?? {}) },
      smms: { ...DEFAULT_UPLOAD_SETTINGS.smms, ...(up?.smms ?? {}) },
    },
    wrap: { ...DEFAULT_SETTINGS.wrap, ...(stored.wrap ?? {}) },
    fx: { ...DEFAULT_FX_SETTINGS, ...(stored.fx ?? {}) },
  };
}

export function saveSettings(s: Settings): void {
  if (!canStore()) return;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* 配额满了就算了，不能因为存偏好失败把编辑器搞挂 */
  }
}

export function loadDrafts(): Draft[] {
  if (!canStore()) return [];
  const list = safeParse<Draft[]>(window.localStorage.getItem(DRAFTS_KEY), []);
  return Array.isArray(list) ? list : [];
}

export function saveDrafts(list: Draft[]): void {
  if (!canStore()) return;
  try {
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(list.slice(0, MAX_DRAFTS)));
  } catch {
    /* 忽略 */
  }
}

export function newDraftId(): string {
  return `d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function loadHistory(): Snapshot[] {
  if (!canStore()) return [];
  const list = safeParse<Snapshot[]>(window.localStorage.getItem(HISTORY_KEY), []);
  return Array.isArray(list) ? list : [];
}

export function saveHistory(list: Snapshot[]): void {
  if (!canStore()) return;
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)));
  } catch {
    /* 配额满了：历史是锦上添花，不能因为它把正文存不进去 */
  }
}

export function newSnapshotId(): string {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const HISTORY_LIMIT = MAX_HISTORY;

/* ------------------------------------------------------------------ *
 * 上传记录
 *
 * 只存「地址 + 名字 + 大小」，不存图片本身 —— 图片本体在别人的图床上，
 * 这里只是让用户回头能找回前几天上传的那张图，以及在正文被改坏时能重新插回去。
 * ------------------------------------------------------------------ */
export function loadUploads(): UploadRecord[] {
  if (!canStore()) return [];
  const list = safeParse<UploadRecord[]>(window.localStorage.getItem(UPLOADS_KEY), []);
  return Array.isArray(list) ? list : [];
}

export function saveUploads(list: UploadRecord[]): void {
  if (!canStore()) return;
  try {
    window.localStorage.setItem(UPLOADS_KEY, JSON.stringify(list.slice(0, MAX_UPLOADS)));
  } catch {
    /* 配额满了也不能影响上传本身 */
  }
}

export function newUploadId(): string {
  return `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const UPLOAD_LIMIT = MAX_UPLOADS;

/**
 * 当前正在编辑的那一篇的即时缓冲。
 *
 * 带上 `articleId` 是为了让「上次正在写的是文章库里的哪一篇」这件事在刷新后
 * 还能对上 —— 否则只能靠时间戳猜，切过文章之后就会打开错的那篇。
 */
export interface CurrentDoc {
  articleId?: string;
  title: string;
  content: string;
  ts?: number;
}

export function loadCurrent(): CurrentDoc | null {
  if (!canStore()) return null;
  return safeParse<CurrentDoc | null>(window.localStorage.getItem(CURRENT_KEY), null);
}

export function saveCurrent(articleId: string, title: string, content: string): void {
  if (!canStore()) return;
  try {
    window.localStorage.setItem(CURRENT_KEY, JSON.stringify({ articleId, title, content, ts: Date.now() }));
  } catch {
    /* 忽略 */
  }
}

/* ------------------------------------------------------------------ *
 * 文章库
 * ------------------------------------------------------------------ */
export function loadArticles(): Article[] {
  if (!canStore()) return [];
  const list = safeParse<Article[]>(window.localStorage.getItem(ARTICLES_KEY), []);
  return Array.isArray(list) ? list.filter((a) => a && typeof a.id === "string") : [];
}

export function saveArticles(list: Article[]): void {
  if (!canStore()) return;
  try {
    window.localStorage.setItem(ARTICLES_KEY, JSON.stringify(list.slice(0, MAX_ARTICLES)));
  } catch {
    /* 配额满了也不能让编辑器崩掉 */
  }
}

export function loadActiveId(): string | null {
  if (!canStore()) return null;
  return window.localStorage.getItem(ACTIVE_KEY);
}

export function saveActiveId(id: string | null): void {
  if (!canStore()) return;
  try {
    if (id) window.localStorage.setItem(ACTIVE_KEY, id);
    else window.localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* 忽略 */
  }
}

export function newArticleId(): string {
  return `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const ARTICLE_LIMIT = MAX_ARTICLES;

/** 标题还没起过时的占位，`deriveTitle` 会把它换掉 */
export const UNTITLED = "未命名文档";

/**
 * 从正文里猜一个标题。
 *
 * 用户经常懒得填标题，文章库里就一片「未命名文档」，等于没有文章库。
 * 优先取第一个 Markdown 标题，没有就取第一行有内容的文字。
 */
export function deriveTitle(content: string): string {
  const heading = /^#{1,6}[ \t]+(.+)$/m.exec(content);
  if (heading) return heading[1].trim().replace(/[#*`_~]/g, "").slice(0, 60);
  const line = content
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("<!--") && !l.startsWith("<"));
  if (!line) return "";
  return line
    .replace(/^[>#*\-\d.\s]+/, "")
    .replace(/[*`_~]/g, "")
    .slice(0, 60)
    .trim();
}

/** 标题是空的或者是「未命名文档」时，用正文里猜出来的那个 */
export function resolvedTitle(title: string, content: string): string {
  if (title && title !== UNTITLED) return title;
  return deriveTitle(content) || UNTITLED;
}

/* ------------------------------------------------------------------ *
 * 文件导入导出
 * ------------------------------------------------------------------ */
export function downloadFile(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickMarkdownFile(): Promise<{ name: string; content: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".md,.markdown,.txt,text/markdown,text/plain";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const content = await file.text();
      resolve({ name: file.name, content });
    };
    input.click();
  });
}

/** 导出成一份自带样式的独立 HTML（双击就能看，也能直接贴进别的 CMS） */
export function buildStandaloneHtml(title: string, bodyHtml: string, css: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/[<>&]/g, "")}</title>
<style>
  body { margin: 0; padding: 24px 12px; background: #f5f5f5; }
  .nice-page { max-width: 677px; margin: 0 auto; background: #fff; padding: 20px 0; border-radius: 8px; }
${css}
</style>
</head>
<body>
<div class="nice-page">
${bodyHtml}
</div>
</body>
</html>`;
}
