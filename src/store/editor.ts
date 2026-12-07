"use client";

import { create } from "zustand";
import { DEFAULT_FORMAT, type FormatState } from "@/lib/format";
import { SAMPLE_MARKDOWN } from "@/lib/sample";
import { compactCss, type ShareDoc } from "@/lib/share";
import {
  ARTICLE_LIMIT,
  DEFAULT_SETTINGS,
  HISTORY_LIMIT,
  UNTITLED,
  UPLOAD_LIMIT,
  deriveTitle,
  type WrapSettings,
  type Article,
  type Draft,
  type Settings,
  type Snapshot,
  loadActiveId,
  loadArticles,
  loadCurrent,
  loadDrafts,
  loadHistory,
  loadSettings,
  loadUploads,
  newArticleId,
  newSnapshotId,
  newUploadId,
  resolvedTitle,
  saveActiveId,
  saveArticles,
  saveCurrent,
  saveHistory,
  saveSettings,
  saveUploads,
} from "@/lib/storage";
import type { UploadRecord, UploadSettings } from "@/lib/upload";
import type { FxSettings } from "@/lib/effects";

export type PanelId =
  | "file"
  | "theme"
  | "code"
  | "image"
  | "format"
  | "wrap"
  | "effects"
  | "function"
  | "view"
  | "help";

interface EditorStore extends Settings {
  title: string;
  /** 标题是不是从正文自动猜出来的（true 时正文一变就重新猜） */
  titleAuto: boolean;
  content: string;
  activePanel: PanelId | null;
  /** 文章库：排版过的每一篇 */
  articles: Article[];
  /** 当前正在编辑的是哪一篇 */
  activeId: string;
  history: Snapshot[];
  /** 最近上传过的图片，最新的在最前 */
  uploads: UploadRecord[];
  hydrated: boolean;
  /** 递增后触发预览重新排版（MathJax 需要知道内容变了） */
  renderTick: number;

  hydrate: () => void;
  setTitle: (v: string) => void;
  setContent: (v: string) => void;
  patch: (p: Partial<Settings>) => void;
  setFormat: (p: Partial<FormatState>) => void;
  /** 改图床配置：自动处理嵌套对象的合并 */
  patchUpload: (p: Partial<UploadSettings>) => void;
  /** 改文章头 / 尾 */
  patchWrap: (p: Partial<WrapSettings>) => void;
  /** 改动效配色 */
  patchFx: (p: Partial<FxSettings>) => void;
  pushUpload: (r: Omit<UploadRecord, "id" | "ts">) => void;
  removeUpload: (id: string) => void;
  clearUploads: () => void;
  togglePanel: (id: PanelId) => void;
  closePanel: () => void;

  /** 把当前编辑状态写回当前文章（内存立即生效，localStorage 防抖写） */
  saveActive: () => void;
  /** 立刻落盘：关页面 / 切换文章之前调用，别让最后几秒的输入丢掉 */
  flushActive: () => void;
  newDocument: () => void;
  loadSample: () => void;
  loadShared: (doc: ShareDoc) => void;
  openArticle: (id: string) => void;
  removeArticle: (id: string) => void;
  duplicateArticle: (id: string) => void;
  renameArticle: (id: string, title: string) => void;

  /** 给当前状态留一份历史快照（内容没变时会自动跳过） */
  snapshot: (reason: string) => void;
  restoreSnapshot: (id: string) => void;
  removeSnapshot: (id: string) => void;
}

/* ------------------------------------------------------------------ *
 * 文章库的写盘策略
 *
 * `saveActive` 每次都会被调用（输入停下来 500ms 后），但**写 localStorage 是防抖的**：
 * 文章库里每篇都带着完整正文，几十篇加起来几百 KB，每敲一个字就序列化一遍会明显卡顿。
 * 内存里的 `articles` 是立即更新的，所以面板上的标题、时间看起来是实时的。
 *
 * 代价是「防抖窗口内关掉页面」会丢最后几秒 —— 由 `flushActive()` 兜底
 * （EditorApp 在 pagehide / visibilitychange 时调用）。
 * ------------------------------------------------------------------ */
let articleTimer: number | undefined;
let pendingArticles: Article[] | null = null;

function writeArticlesSoon(list: Article[]) {
  pendingArticles = list;
  if (typeof window === "undefined") return;
  window.clearTimeout(articleTimer);
  articleTimer = window.setTimeout(flushArticles, 500);
}

function flushArticles() {
  if (typeof window === "undefined") return;
  window.clearTimeout(articleTimer);
  if (pendingArticles) {
    saveArticles(pendingArticles);
    pendingArticles = null;
  }
}

function persist(get: () => EditorStore) {
  const s = get();
  saveSettings({
    themeId: s.themeId,
    codeThemeId: s.codeThemeId,
    customCss: s.customCss,
    format: s.format,
    previewType: s.previewType,
    syncScroll: s.syncScroll,
    isMacCode: s.isMacCode,
    linkToFoot: s.linkToFoot,
    upload: s.upload,
    wrap: s.wrap,
    fx: s.fx,
  });
  saveCurrent(s.activeId, s.title, s.content);
  saveActiveId(s.activeId);
}

function blankArticle(s: Pick<EditorStore, "themeId" | "codeThemeId" | "customCss" | "format">): Article {
  const now = Date.now();
  return {
    id: newArticleId(),
    title: UNTITLED,
    titleAuto: true,
    content: "",
    themeId: s.themeId,
    codeThemeId: s.codeThemeId,
    customCss: s.customCss,
    format: s.format,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * 从旧版本升级：把 `nice:current` 和 `nice:drafts` 搬进文章库。
 *
 * 老用户升级后打开，之前手动存过的草稿和正在写的这一篇都会出现在「我的文章」里，
 * 不会因为换了存储结构就丢东西。
 */
function migrateArticles(
  current: { articleId?: string; title: string; content: string; ts?: number } | null,
  drafts: Draft[],
  settings: Settings,
): Article[] {
  const now = Date.now();
  const out: Article[] = [];

  if (current && (current.content.trim() || current.title)) {
    out.push({
      id: newArticleId(),
      title: resolvedTitle(current.title, current.content),
      titleAuto: !current.title || current.title === UNTITLED,
      content: current.content,
      themeId: settings.themeId,
      codeThemeId: settings.codeThemeId,
      customCss: settings.customCss,
      format: settings.format,
      createdAt: current.ts ?? now,
      updatedAt: current.ts ?? now,
    });
  }

  for (const d of drafts) {
    if (!d.content.trim()) continue;
    out.push({
      id: newArticleId(),
      title: resolvedTitle(d.title, d.content),
      titleAuto: !d.title || d.title === UNTITLED,
      content: d.content,
      themeId: d.themeId,
      codeThemeId: d.codeThemeId,
      customCss: d.customCss,
      format: { ...DEFAULT_FORMAT, ...d.format },
      createdAt: d.createdAt || now,
      updatedAt: d.updatedAt || now,
    });
  }

  // 全新的用户：给他一篇带示例正文的文章，而不是一片空白
  if (!out.length) {
    out.push({
      id: newArticleId(),
      title: resolvedTitle(UNTITLED, SAMPLE_MARKDOWN),
      titleAuto: true,
      content: SAMPLE_MARKDOWN,
      themeId: settings.themeId,
      codeThemeId: settings.codeThemeId,
      customCss: settings.customCss,
      format: settings.format,
      createdAt: now,
      updatedAt: now,
    });
  }

  return out.slice(0, ARTICLE_LIMIT);
}

export const useEditor = create<EditorStore>((set, get) => ({
  ...DEFAULT_SETTINGS,
  title: UNTITLED,
  titleAuto: true,
  content: SAMPLE_MARKDOWN,
  activePanel: "theme",
  articles: [],
  activeId: "",
  history: [],
  uploads: [],
  hydrated: false,
  renderTick: 0,

  hydrate: () => {
    if (get().hydrated) return;
    const settings = loadSettings();
    const current = loadCurrent();
    const legacy = loadDrafts();
    let articles = loadArticles();

    if (!articles.length) articles = migrateArticles(current, legacy, settings);

    /**
     * 该打开哪一篇：
     *   1. `nice:current` 里记着上次正在写的那篇（最准）；
     *   2. 其次看 `nice:active`；
     *   3. 都没有就取最近更新的那篇。
     */
    const remembered = current?.articleId ?? loadActiveId();
    const active =
      articles.find((a) => a.id === remembered) ??
      [...articles].sort((a, b) => b.updatedAt - a.updatedAt)[0];

    // 正在写的那篇以 `nice:current` 为准（它每次输入都写，比文章库新）
    const live = !!current && current.articleId === active.id;
    const title = live ? current!.title || active.title : active.title;
    const content = live ? current!.content : active.content;
    const titleAuto = active.titleAuto ?? !active.title;

    set({
      ...settings,
      articles,
      activeId: active.id,
      title,
      titleAuto,
      content,
      // 打开的不是「上次正在写的那篇」时，连主题一起恢复成那篇文章自己的
      ...(live
        ? {}
        : {
            themeId: active.themeId,
            codeThemeId: active.codeThemeId,
            customCss: active.customCss,
            format: { ...DEFAULT_FORMAT, ...active.format },
          }),
      history: loadHistory(),
      uploads: loadUploads(),
      hydrated: true,
    });

    saveArticles(articles);
    saveActiveId(active.id);
    saveCurrent(active.id, title, content);
  },

  setTitle: (v) => {
    // 用户自己动过标题了，以后正文怎么变都不再覆盖它
    set({ title: v, titleAuto: false });
    persist(get);
  },

  setContent: (v) => {
    set({ content: v });
    persist(get);
  },

  patch: (p) => {
    set(p as Partial<EditorStore>);
    persist(get);
  },

  setFormat: (p) => {
    set({ format: { ...get().format, ...p } });
    persist(get);
  },

  /**
   * 图床配置的嵌套合并。
   * 面板里直接 `patch({ upload: {...upload, github: {...}} })` 也能用，
   * 但那种写法在每个输入框里都要重复展开一遍，很容易漏掉一层。
   */
  patchUpload: (p) => {
    const cur = get().upload;
    set({
      upload: {
        ...cur,
        ...p,
        github: { ...cur.github, ...(p.github ?? {}) },
        custom: { ...cur.custom, ...(p.custom ?? {}) },
        smms: { ...cur.smms, ...(p.smms ?? {}) },
      },
    });
    persist(get);
  },

  patchWrap: (p) => {
    set({ wrap: { ...get().wrap, ...p } });
    persist(get);
  },

  patchFx: (p) => {
    set({ fx: { ...get().fx, ...p } });
    persist(get);
  },

  pushUpload: (r) => {
    const record: UploadRecord = { ...r, id: newUploadId(), ts: Date.now() };
    const uploads = [record, ...get().uploads].slice(0, UPLOAD_LIMIT);
    saveUploads(uploads);
    set({ uploads });
  },

  removeUpload: (id) => {
    const uploads = get().uploads.filter((u) => u.id !== id);
    saveUploads(uploads);
    set({ uploads });
  },

  clearUploads: () => {
    saveUploads([]);
    set({ uploads: [] });
  },

  togglePanel: (id) => set({ activePanel: get().activePanel === id ? null : id }),
  closePanel: () => set({ activePanel: null }),

  saveActive: () => {
    const s = get();
    if (!s.activeId) return;
    const now = Date.now();
    const auto = s.titleAuto || !s.title.trim() || s.title === UNTITLED;
    const title = auto ? deriveTitle(s.content) || UNTITLED : s.title.trim();

    /**
     * 标题栏和文章列表必须显示同一个名字。
     * 不填的话会出现很难受的状态：顶部写着「未命名文档」，文章库里却写着「第二篇」——
     * 同一篇文章两个名字，切来切去根本不知道自己在哪。
     */
    if (title !== s.title || auto !== s.titleAuto) {
      set({ title, titleAuto: auto });
      saveCurrent(s.activeId, title, s.content);
    }

    const next = s.articles.map((a) =>
      a.id === s.activeId
        ? {
            ...a,
            title,
            titleAuto: auto,
            content: s.content,
            themeId: s.themeId,
            codeThemeId: s.codeThemeId,
            customCss: s.customCss,
            format: s.format,
            updatedAt: now,
          }
        : a,
    );
    set({ articles: next });
    writeArticlesSoon(next);
  },

  flushActive: () => {
    get().saveActive();
    flushArticles();
  },

  newDocument: () => {
    const s = get();
    s.flushActive();

    /**
     * 当前这篇本来就是空的（没正文）就复用它。
     * 不然连点几下「新建」就会攒出一堆空文章，文章库立刻变垃圾场。
     */
    const activeIsEmpty = !s.content.trim();
    if (activeIsEmpty) {
      set({ title: UNTITLED, titleAuto: true, content: "", renderTick: s.renderTick + 1 });
      persist(get);
      return;
    }

    s.snapshot("新建前");
    const article = blankArticle(s);
    const articles = [article, ...s.articles].slice(0, ARTICLE_LIMIT);
    saveArticles(articles);
    saveActiveId(article.id);
    set({
      articles,
      activeId: article.id,
      title: article.title,
      titleAuto: true,
      content: "",
      renderTick: s.renderTick + 1,
    });
    saveCurrent(article.id, article.title, "");
  },

  loadSample: () => {
    const s = get();
    s.flushActive();
    s.snapshot("载入示例前");
    set({
      title: resolvedTitle(UNTITLED, SAMPLE_MARKDOWN),
      titleAuto: true,
      content: SAMPLE_MARKDOWN,
      renderTick: s.renderTick + 1,
    });
    persist(get);
  },

  loadShared: (doc) => {
    const s = get();
    s.flushActive();
    s.snapshot("载入分享前");
    /**
     * 分享链接里的自定义 CSS 是**压缩过**的（`compactCss` 去掉了注释）。
     * 如果本地已有的 CSS 压缩后与传入的完全相同，就保留本地那份 ——
     * 否则自己换设备 / 反复打开同一条链接时，会把带注释的原始 CSS 弄丢。
     */
    const keepLocalCss =
      !!doc.customCss && !!s.customCss && compactCss(s.customCss) === compactCss(doc.customCss);

    /**
     * 打开别人的分享链接会**新建一篇**，而不是覆盖你正在写的那篇 ——
     * 「点开同事发的链接，自己的稿子没了」是绝对不能接受的。
     */
    const now = Date.now();
    const article: Article = {
      id: newArticleId(),
      title: resolvedTitle(doc.title, doc.content),
      titleAuto: !doc.title,
      content: doc.content,
      themeId: doc.themeId,
      codeThemeId: doc.codeThemeId,
      customCss: keepLocalCss ? s.customCss : doc.customCss,
      format: { ...DEFAULT_FORMAT, ...doc.format },
      createdAt: now,
      updatedAt: now,
    };
    const articles = [article, ...s.articles].slice(0, ARTICLE_LIMIT);
    saveArticles(articles);
    saveActiveId(article.id);
    set({
      articles,
      activeId: article.id,
      title: article.title,
      titleAuto: article.titleAuto ?? false,
      content: article.content,
      themeId: article.themeId,
      codeThemeId: article.codeThemeId,
      customCss: article.customCss,
      format: article.format,
      renderTick: s.renderTick + 1,
    });
    saveCurrent(article.id, article.title, article.content);
  },

  openArticle: (id) => {
    const s = get();
    if (id === s.activeId) return;
    const article = s.articles.find((a) => a.id === id);
    if (!article) return;

    s.flushActive();
    s.snapshot("切换文章前");
    set({
      activeId: id,
      title: resolvedTitle(article.title, article.content),
      titleAuto: article.titleAuto ?? !article.title,
      content: article.content,
      themeId: article.themeId,
      codeThemeId: article.codeThemeId,
      customCss: article.customCss,
      format: { ...DEFAULT_FORMAT, ...article.format },
      renderTick: s.renderTick + 1,
    });
    persist(get);
  },

  removeArticle: (id) => {
    const s = get();
    s.flushActive();
    const rest = s.articles.filter((a) => a.id !== id);

    // 删光了就补一篇空白文章：编辑器不能处在「没有任何文章」的状态
    const articles = rest.length ? rest : [blankArticle(s)];
    saveArticles(articles);
    set({ articles });

    if (id !== s.activeId) return;

    // 删掉的正好是正在编辑的那篇 → 切到剩下里最近更新的那篇
    const next = [...articles].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    set({
      activeId: next.id,
      title: resolvedTitle(next.title, next.content),
      titleAuto: next.titleAuto ?? !next.title,
      content: next.content,
      themeId: next.themeId,
      codeThemeId: next.codeThemeId,
      customCss: next.customCss,
      format: { ...DEFAULT_FORMAT, ...next.format },
      renderTick: s.renderTick + 1,
    });
    persist(get);
  },

  duplicateArticle: (id) => {
    const s = get();
    s.flushActive();
    const src = s.articles.find((a) => a.id === id);
    if (!src) return;

    const now = Date.now();
    const copy: Article = {
      ...src,
      id: newArticleId(),
      title: `${src.title} 副本`,
      createdAt: now,
      updatedAt: now,
    };
    const articles = [copy, ...s.articles].slice(0, ARTICLE_LIMIT);
    saveArticles(articles);
    set({
      articles,
      activeId: copy.id,
      title: copy.title,
      titleAuto: copy.titleAuto ?? false,
      content: copy.content,
      themeId: copy.themeId,
      codeThemeId: copy.codeThemeId,
      customCss: copy.customCss,
      format: { ...DEFAULT_FORMAT, ...copy.format },
      renderTick: s.renderTick + 1,
    });
    saveActiveId(copy.id);
    saveCurrent(copy.id, copy.title, copy.content);
  },

  renameArticle: (id, title) => {
    const s = get();
    const clean = title.trim() || UNTITLED;
    const articles = s.articles.map((a) =>
      a.id === id ? { ...a, title: clean, updatedAt: Date.now() } : a,
    );
    saveArticles(articles);
    set({ articles });
    if (id === s.activeId) {
      set({ title: clean, titleAuto: false });
      saveCurrent(id, clean, s.content);
    }
  },

  snapshot: (reason) => {
    const s = get();
    if (!s.content.trim()) return; // 空文档不值得留档
    const latest = s.history[0];
    // 与最近一份完全一样就不重复留（自动快照每几分钟跑一次，不判重会瞬间填满）
    if (
      latest &&
      latest.content === s.content &&
      latest.title === s.title &&
      latest.customCss === s.customCss
    ) {
      return;
    }
    const snap: Snapshot = {
      id: newSnapshotId(),
      ts: Date.now(),
      reason,
      title: s.title,
      content: s.content,
      themeId: s.themeId,
      codeThemeId: s.codeThemeId,
      customCss: s.customCss,
      format: s.format,
    };
    const history = [snap, ...s.history].slice(0, HISTORY_LIMIT);
    saveHistory(history);
    set({ history });
  },

  restoreSnapshot: (id) => {
    const s = get();
    const snap = s.history.find((h) => h.id === id);
    if (!snap) return;
    // 先把「现在」留一份，这样回滚本身也能再回滚回去
    s.snapshot("回滚前");
    set({
      title: snap.title,
      content: snap.content,
      themeId: snap.themeId,
      codeThemeId: snap.codeThemeId,
      customCss: snap.customCss,
      format: { ...DEFAULT_FORMAT, ...snap.format },
      renderTick: s.renderTick + 1,
    });
    persist(get);
  },

  removeSnapshot: (id) => {
    const history = get().history.filter((h) => h.id !== id);
    saveHistory(history);
    set({ history });
  },
}));
