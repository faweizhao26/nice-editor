"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";

import { useEditor, type PanelId } from "@/store/editor";
import { createParser } from "@/lib/markdown";
import { buildStyleStack, fxPalette } from "@/lib/themes";
import { resolveFxColors } from "@/lib/effects";
import { hasMath, typesetMath } from "@/lib/mathjax";
import { buildRichHtml, copyPlainText, copyRichText, type CopyTarget } from "@/lib/inline";
import { buildStandaloneHtml, downloadFile, pickMarkdownFile } from "@/lib/storage";
import { buildShareUrl, clearShareHash, readShareFromLocation, shareUrlHint } from "@/lib/share";
import { formatMarkdown } from "@/lib/formatDoc";
import { textStats } from "@/lib/stats";
import {
  formatBytes,
  imageMarkdown,
  isPublicHosted,
  pickImageFiles,
  resolveUploadSettings,
  uploadOne,
} from "@/lib/upload";
import {
  insertTable,
  tableAddColumn,
  tableAddRow,
  tableDeleteColumn,
  tableDeleteRow,
} from "./editor/commands";

import MdEditor from "./MdEditor";
import PreviewPane from "./PreviewPane";
import { Panel, type PanelActions } from "./panels";

const RAIL: { id: PanelId; label: string; icon: string }[] = [
  { id: "file", label: "文件", icon: "M4 3h7l5 5v13H4z M11 3v5h5" },
  { id: "theme", label: "主题", icon: "M12 3a9 9 0 100 18 3 3 0 000-6 3 3 0 010-6 3 3 0 000-6z" },
  { id: "code", label: "代码主题", icon: "M8 6l-4 6 4 6 M16 6l4 6-4 6 M13 4l-2 16" },
  { id: "image", label: "图床", icon: "M4 5h16v14H4z M4 15l4.5-4.5 3 3L15 10l5 5 M8.5 9.5h.01" },
  { id: "format", label: "格式", icon: "M5 6h14 M5 12h9 M5 18h12" },
  { id: "wrap", label: "头尾", icon: "M4 4h16v4H4z M4 16h16v4H4z M4 11h16" },
  { id: "effects", label: "动效", icon: "M12 3l1.9 4.6L18.5 9l-4.6 1.9L12 15.5 10.1 10.9 5.5 9l4.6-1.4z M18 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" },
  { id: "function", label: "功能", icon: "M12 3l2.5 6H21l-5 4 2 6-6-4-6 4 2-6-5-4h6.5z" },
  { id: "view", label: "视图", icon: "M3 5h18v14H3z M9 5v14" },
  { id: "help", label: "帮助", icon: "M12 17h.01 M9.5 9a2.5 2.5 0 115 .5c0 1.5-2.5 2-2.5 3.5 M12 21a9 9 0 100-18 9 9 0 000 18z" },
];

const COPY_ACTIONS: { id: CopyTarget; label: string; hint: string }[] = [
  { id: "wechat", label: "公众号", hint: "复制到微信公众号" },
  { id: "zhihu", label: "知乎", hint: "复制到知乎专栏" },
  { id: "juejin", label: "掘金", hint: "复制到掘金" },
  { id: "csdn", label: "CSDN", hint: "复制到 CSDN" },
];

export default function EditorApp() {
  const {
    title,
    content,
    themeId,
    codeThemeId,
    customCss,
    format,
    previewType,
    syncScroll,
    isMacCode,
    linkToFoot,
    activePanel,
    hydrated,
    renderTick,
  } = useEditor();

  const setTitle = useEditor((s) => s.setTitle);
  const setContent = useEditor((s) => s.setContent);
  const patch = useEditor((s) => s.patch);
  const togglePanel = useEditor((s) => s.togglePanel);
  const closePanel = useEditor((s) => s.closePanel);
  const hydrate = useEditor((s) => s.hydrate);
  const newDocument = useEditor((s) => s.newDocument);
  const loadSample = useEditor((s) => s.loadSample);
  const loadShared = useEditor((s) => s.loadShared);
  const snapshot = useEditor((s) => s.snapshot);
  const upload = useEditor((s) => s.upload);
  const pushUpload = useEditor((s) => s.pushUpload);
  const saveActive = useEditor((s) => s.saveActive);
  const flushActive = useEditor((s) => s.flushActive);
  const wrap = useEditor((s) => s.wrap);
  const fx = useEditor((s) => s.fx);

  const [editorOpen, setEditorOpen] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);

  /** 布局三态：双栏 → 只看预览 → 只看编辑 → 双栏 */
  const layoutMode: "both" | "preview" | "editor" =
    !editorOpen && previewOpen ? "preview" : editorOpen && !previewOpen ? "editor" : "both";
  const cycleLayout = useCallback(() => {
    const next =
      layoutMode === "both" ? { editorOpen: false, previewOpen: true }
      : layoutMode === "preview" ? { editorOpen: true, previewOpen: false }
      : { editorOpen: true, previewOpen: true };
    setEditorOpen(next.editorOpen);
    setPreviewOpen(next.previewOpen);
  }, [layoutMode]);

  const niceRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLDivElement | null>(null);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const syncing = useRef(false);
  const toastTimer = useRef<number | undefined>(undefined);

  /* ---------------- Toast ---------------- */
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  /* ---------------- 初始化：读本地草稿与偏好，并处理分享链接 ---------------- */
  useEffect(() => {
    hydrate();
    const shared = readShareFromLocation();
    if (shared) {
      loadShared(shared);
      clearShareHash();
      showToast(`已载入分享的文章「${shared.title}」`);
    }
  }, [hydrate, loadShared, showToast]);

  /* 窄屏（手机）默认收起面板，否则面板会把内容全盖住 */
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 980) closePanel();
  }, [closePanel]);

  /* ---------------- Markdown → HTML ---------------- */
  const deferredContent = useDeferredValue(content);

  /** 只有正文的 HTML：字数统计按这个算，头尾不该算进「我写了多少字」 */
  const bodyHtml = useMemo(() => {
    const md = createParser({ linkToFoot });
    try {
      return md.render(deferredContent);
    } catch (e) {
      return `<p style="color:#c00">渲染失败：${String(e)}</p>`;
    }
    // renderTick 用于「载入草稿/新建」时强制重渲染
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredContent, linkToFoot, renderTick]);

  /**
   * 预览用的 HTML = 头部 + 正文 + 尾部。
   *
   * 头尾是**叠在渲染结果外面**的一层，不写进 Markdown 源文 —— 所以正文永远干净，
   * 关掉开关就彻底不出现。它们和正文走同一条 markdown-it 管线、同样在 #nice 作用域里，
   * 于是主题 CSS、juice 内联、复制到公众号全都自动生效，格式不会和正文脱节。
   */
  /**
   * 动效配色。动效片段里写的是 `{{nice:accent}}` 这类占位符，在这里才解析成具体颜色 ——
   * 所以换主题、改主题色之后，**已经插进正文里的动效会立刻跟着变色**，
   * 不用一个个删掉重插。头尾里的动效同理（它走的是同一条渲染管线）。
   */
  const palette = useMemo(() => fxPalette(themeId, format, fx), [themeId, format, fx]);

  const html = useMemo(() => {
    const md = createParser({ linkToFoot });
    const render = (src: string) => {
      try {
        return md.render(src);
      } catch (e) {
        return `<p style="color:#c00">头尾渲染失败：${String(e)}</p>`;
      }
    };
    const parts = [bodyHtml];
    if (wrap.headerOn && wrap.header.trim()) parts.unshift(render(wrap.header));
    if (wrap.footerOn && wrap.footer.trim()) parts.push(render(wrap.footer));
    return resolveFxColors(parts.join("\n"), palette);
  }, [
    bodyHtml,
    wrap.headerOn,
    wrap.header,
    wrap.footerOn,
    wrap.footer,
    linkToFoot,
    palette,
  ]);

  const styleStack = useMemo(
    () => buildStyleStack({ themeId, codeThemeId, format, customCss, isMacCode, fx }),
    [themeId, codeThemeId, format, customCss, isMacCode, fx],
  );

  /* ---------------- 数学公式排版 ---------------- */
  useEffect(() => {
    if (!hasMath(deferredContent) && !hasMath(wrap.header) && !hasMath(wrap.footer)) return;
    const timer = window.setTimeout(() => {
      void typesetMath(niceRef.current);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [html, deferredContent, wrap.header, wrap.footer]);

  /* ---------------- 同步滚动 ---------------- */
  useEffect(() => {
    const scroller = editorView?.scrollDOM;
    const preview = previewScrollRef.current;
    if (!scroller || !preview || !syncScroll) return;

    const ratioOf = (el: HTMLElement) => el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);

    const onEditorScroll = () => {
      if (syncing.current) return;
      syncing.current = true;
      preview.scrollTop = ratioOf(scroller) * Math.max(1, preview.scrollHeight - preview.clientHeight);
      requestAnimationFrame(() => {
        syncing.current = false;
      });
    };
    const onPreviewScroll = () => {
      if (syncing.current) return;
      syncing.current = true;
      scroller.scrollTop = ratioOf(preview) * Math.max(1, scroller.scrollHeight - scroller.clientHeight);
      requestAnimationFrame(() => {
        syncing.current = false;
      });
    };

    scroller.addEventListener("scroll", onEditorScroll, { passive: true });
    preview.addEventListener("scroll", onPreviewScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onEditorScroll);
      preview.removeEventListener("scroll", onPreviewScroll);
    };
  }, [syncScroll, editorView]);

  /* ---------------- 复制 ---------------- */
  const handleCopy = useCallback(
    async (target: CopyTarget) => {
      const el = niceRef.current;
      if (!el) return;
      setBusy(true);
      try {
        const rich = buildRichHtml(el, styleStack.inline, target);
        const ok = await copyRichText(rich);
        const name = COPY_ACTIONS.find((a) => a.id === target)?.label ?? target;
        showToast(ok ? `已复制（${name}格式），去编辑器里粘贴即可` : "复制失败，请手动选中预览区复制");
      } catch (e) {
        showToast(`复制出错：${String(e)}`);
      } finally {
        setBusy(false);
      }
    },
    [styleStack.inline, showToast],
  );

  /* ---------------- 文件 ---------------- */
  const handleImport = useCallback(async () => {
    const file = await pickMarkdownFile();
    if (!file) return;
    snapshot("导入前");
    setContent(file.content);
    setTitle(file.name.replace(/\.(md|markdown|txt)$/i, ""));
    showToast(`已导入 ${file.name}`);
  }, [setContent, setTitle, showToast, snapshot]);

  const handleExportMd = useCallback(() => {
    downloadFile(`${title || "未命名文档"}.md`, content, "text/markdown;charset=utf-8");
  }, [title, content]);

  const handleExportHtml = useCallback(() => {
    const el = niceRef.current;
    if (!el) return;
    const inlined = buildRichHtml(el, styleStack.inline, "wechat");
    downloadFile(
      `${title || "未命名文档"}.html`,
      buildStandaloneHtml(title || "未命名文档", inlined, ""),
      "text/html;charset=utf-8",
    );
  }, [title, styleStack.inline]);

  const handlePrint = useCallback(() => {
    document.body.classList.add("printing");
    window.print();
    window.setTimeout(() => document.body.classList.remove("printing"), 800);
  }, []);

  /* ---------------- 图床 ---------------- */

  /** 把正文里的占位符换成最终结果；占位符被用户删掉了就退回「插到光标处」 */
  const replaceOnce = useCallback((view: EditorView, needle: string, replacement: string) => {
    const idx = view.state.doc.toString().indexOf(needle);
    if (idx < 0) {
      const at = view.state.selection.main.head;
      view.dispatch({ changes: { from: at, insert: replacement }, userEvent: "input" });
      return;
    }
    view.dispatch({
      changes: { from: idx, to: idx + needle.length, insert: replacement },
      userEvent: "input",
    });
  }, []);

  /**
   * 粘贴 / 拖拽 / 选图 统一走这里。
   *
   * 先插占位符再逐张替换，而不是「等全部传完再插」：
   * 传 5 张图可能要十几秒，中间正文毫无反应，用户会以为没生效然后重复粘贴。
   * 占位符还能保证**多张图的顺序和插入位置**跟用户操作时一致 ——
   * 上传是异步的，谁先回来不一定。
   */
  const handleImageFiles = useCallback(
    async (files: File[], insertAt: number) => {
      const view = editorView;
      if (!view) {
        showToast("编辑器还没就绪，稍后再试");
        return;
      }
      if (!upload.autoUpload) {
        showToast("检测到图片：去「图床」面板打开「粘贴 / 拖拽自动上传」，之后就能直接传图");
        return;
      }

      // 一次上传过程中不改配置，避免中途换图床导致半路失败；
      // 图床没配好时这里会退回本地内嵌，理由带在下面的提示里
      const { settings, reason } = resolveUploadSettings(upload);
      const marks = files.map(() => `<!--uploading:${Math.random().toString(36).slice(2, 8)}-->`);
      const block = marks.join("\n\n");
      const pos = Math.max(0, Math.min(insertAt, view.state.doc.length));
      view.dispatch({
        changes: { from: pos, insert: `${block}\n\n` },
        selection: { anchor: pos + block.length + 2 },
        scrollIntoView: true,
        userEvent: "input",
      });

      setUploading(true);
      let ok = 0;
      let failed = 0;
      let before = 0;
      let after = 0;

      for (let i = 0; i < files.length; i++) {
        try {
          const r = await uploadOne(files[i], settings);
          replaceOnce(view, marks[i], imageMarkdown(r.url, r.name, settings.altFromName));
          pushUpload({ url: r.url, name: r.name, size: r.size, uploader: settings.uploader });
          before += r.originalSize;
          after += r.size;
          ok += 1;
        } catch (e) {
          replaceOnce(view, marks[i], "");
          failed += 1;
          showToast(`「${files[i].name}」上传失败：${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setUploading(false);

      if (!ok) return;
      /**
       * 本地内嵌是默认图床（零配置），但公众号、知乎会丢掉 data URI 图片。
       * 上传成功时就要说清楚，不能等用户复制到公众号发现图没了才知道。
       */
      if (!isPublicHosted(settings)) {
        showToast(
          `${reason ? `${reason}。` : ""}已内嵌 ${ok} 张图片（本地 data URI）：公众号 / 知乎会丢掉，正式发文请到「图床」面板配好`,
        );
        return;
      }
      const saved = before > after ? `，${formatBytes(before)} → ${formatBytes(after)}` : "";
      showToast(`已上传 ${ok} 张图片${saved}${failed ? `，${failed} 张失败` : ""}`);
    },
    [editorView, upload, pushUpload, showToast, replaceOnce],
  );

  /**
   * 注意依赖里**不能**放 `content.length`：正文一变这个回调就是新的，
   * 而它被传进 `MdEditor` 的 `useMemo` 依赖数组 —— 每敲一个字都会重建一次
   * CodeMirror 的扩展列表。插到末尾的位置改成从 view 里现取。
   */
  const handlePickImages = useCallback(async () => {
    const files = await pickImageFiles();
    if (!files.length) return;
    const view = editorView;
    await handleImageFiles(files, view ? view.state.selection.main.head : Number.MAX_SAFE_INTEGER);
  }, [handleImageFiles, editorView]);

  /**
   * 动效 / 组件：把一段 HTML 插到光标处。
   *
   * 前后各留一个空行是必须的 —— markdown-it 的 HTML 块规则到空行就结束，
   * 紧贴着正文插进去的话，后半截 HTML 会被当成普通文字转义出来。
   */
  const handleInsertRaw = useCallback(
    (html: string, label: string) => {
      const view = editorView;
      if (!view) {
        showToast("编辑器还没就绪，稍后再试");
        return;
      }
      const pos = view.state.selection.main.head;
      view.dispatch({
        changes: { from: pos, insert: `\n\n${html}\n\n` },
        userEvent: "input",
        scrollIntoView: true,
      });
      view.focus();
      showToast(`已插入「${label}」`);
    },
    [editorView, showToast],
  );

  /** 上传记录里的「插入」按钮：在光标处补一段 Markdown */
  const handleInsertText = useCallback(
    (text: string) => {
      const view = editorView;
      if (!view) return;
      const pos = view.state.selection.main.head;
      view.dispatch({ changes: { from: pos, insert: `\n\n${text}\n\n` }, userEvent: "input" });
      view.focus();
      showToast("已插入到光标处");
    },
    [editorView, showToast],
  );

  /** 生成分享链接：正文 + 主题 + 格式全部编码进 URL 的 fragment */
  const handleShare = useCallback(async () => {
    const url = buildShareUrl({ title, content, themeId, codeThemeId, customCss, format });
    const ok = await copyPlainText(url);
    if (!ok) {
      showToast("复制失败，请手动从地址栏复制");
      return;
    }
    showToast(shareUrlHint(url) ?? `分享链接已复制（${url.length} 字符），发给同事点开即恢复全文`);
  }, [title, content, themeId, codeThemeId, customCss, format, showToast]);

  const actions: PanelActions = {
    onImport: handleImport,
    onExportMd: handleExportMd,
    onExportHtml: handleExportHtml,
    onPrint: handlePrint,
    onFormatDoc: () => {
      const next = formatMarkdown(content);
      if (next === content) {
        showToast("已经是最规整的格式了，没有需要改动的地方");
        return;
      }
      snapshot("格式化前");
      setContent(next);
      showToast("已格式化（⌘/Ctrl + Z 可撤销）");
    },
    onLinkToFoot: () => {
      patch({ linkToFoot: !linkToFoot });
      showToast(linkToFoot ? "已关闭外链转脚注" : "已开启外链转脚注");
    },
    onClear: () => {
      if (!window.confirm("确定清空当前内容？\n\n清空前的内容会留一份在「文件 → 本地历史」里，可以回滚。")) return;
      snapshot("清空前");
      newDocument();
      showToast("已清空（可在「文件 → 本地历史」里回滚）");
    },
    onInsertTable: (rows: number, cols: number) => {
      const view = editorView;
      if (!view) return;
      insertTable(view, rows, cols);
      showToast(`已插入 ${rows} × ${cols} 表格`);
    },
    onTableOp: (op) => {
      const view = editorView;
      if (!view) return;
      const run =
        op === "row" ? tableAddRow : op === "col" ? tableAddColumn : op === "delRow" ? tableDeleteRow : tableDeleteColumn;
      const ok = run(view);
      if (!ok) {
        showToast("请把光标放进表格里（表头与分隔行不能删，至少留一列、一行数据）");
        return;
      }
      showToast(
        op === "row" ? "已加一行" : op === "col" ? "已加一列" : op === "delRow" ? "已删一行" : "已删一列",
      );
    },
    onShare: handleShare,
    onCopy: handleCopy,
    onPickImages: () => void handlePickImages(),
    onInsertText: handleInsertText,
    onInsertRaw: handleInsertRaw,
  };

  /**
   * 统计按**渲染后**的正文算（`html` 上面已经算好了，不重新解析 Markdown）。
   * 用 `content.length` 会把 `#`、`**`、表格竖线、URL 全算进去 —— 实测虚高 74%。
   */
  const stats = useMemo(() => textStats(bodyHtml, content), [bodyHtml, content]);

  /* ---------------- 文章库自动保存 ---------------- */
  /**
   * 输入停下来 500ms 后，把当前状态写回文章库里这一篇。
   *
   * 依赖数组里带上了主题和格式：换主题、调字号也算「这篇被改过」，
   * 下次从文章库打开它时应该还是你调完的样子。
   */
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(saveActive, 500);
    return () => window.clearTimeout(timer);
  }, [hydrated, saveActive, title, content, themeId, codeThemeId, customCss, format]);

  /**
   * 关页面 / 切到后台时立刻落盘。
   * 文章库的写盘是防抖的（见 store 里的说明），不补这一下的话，
   * 「改完最后一句就关标签页」会丢掉最后几秒的输入。
   */
  useEffect(() => {
    const onHide = () => flushActive();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushActive();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flushActive]);

  /* ---------------- 自动历史快照 ---------------- */
  // 每 3 分钟留一份，避免误操作丢掉整篇文章。内容没变时 snapshot 内部会跳过。
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setInterval(() => snapshot("自动"), 3 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [hydrated, snapshot]);

  if (!hydrated) {
    return (
      <div className="app-loading">
        <span>正在载入编辑器…</span>
      </div>
    );
  }

  return (
    <div className="app">
      {/* ---------------- 顶栏 ---------------- */}
      <header className="navbar">
        <div className="navbar-brand">
          <span className="brand-mark">N</span>
          <input
            className="title-input"
            value={title}
            placeholder="未命名文档"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="navbar-actions">
          <button type="button" className="nav-btn" onClick={handleImport}>
            导入
          </button>
          <button type="button" className="nav-btn" onClick={handleExportMd}>
            导出 MD
          </button>
          <button
            type="button"
            className="nav-btn"
            onClick={cycleLayout}
            title="在「双栏 / 只看预览 / 只看编辑」之间切换"
          >
            {layoutMode === "both" ? "只看预览" : layoutMode === "preview" ? "只看编辑" : "双栏"}
          </button>
          <button type="button" className="nav-btn nav-btn-primary" onClick={() => handleCopy("wechat")} disabled={busy}>
            {busy ? "复制中…" : "复制到公众号"}
          </button>
        </div>
      </header>

      <div className="app-body">
        {/* ---------------- 左侧图标栏 ---------------- */}
        <nav className="rail">
          {RAIL.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rail-btn${activePanel === item.id ? " is-active" : ""}`}
              title={item.label}
              onClick={() => togglePanel(item.id)}
            >
              <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden>
                <path
                  d={item.icon}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="rail-label">{item.label}</span>
            </button>
          ))}
        </nav>

        {/* ---------------- 面板 ---------------- */}
        {activePanel ? (
          <aside className="panel">
            <div className="panel-head">
              <h2>{RAIL.find((r) => r.id === activePanel)?.label}</h2>
              <button type="button" className="panel-close" onClick={closePanel} title="收起面板">
                ×
              </button>
            </div>
            <div className="panel-scroll">
              <Panel
                id={activePanel}
                actions={actions}
                stats={stats}
                view={{
                  editorOpen,
                  previewOpen,
                  onToggleEditor: () => setEditorOpen((v) => !v),
                  onTogglePreview: () => setPreviewOpen((v) => !v),
                }}
              />
            </div>
          </aside>
        ) : null}

        {/* ---------------- 工作区 ---------------- */}
        <main className={`workbench${previewType === "pc" ? " is-pc" : ""}`}>
          {editorOpen ? (
            <div
              className={`pane pane-editor${dragging ? " is-dragging" : ""}`}
              onDragEnter={(e) => {
                if (e.dataTransfer?.types?.includes("Files")) setDragging(true);
              }}
              onDragOver={(e) => {
                if (e.dataTransfer?.types?.includes("Files")) setDragging(true);
              }}
              // 拖过子元素时也会触发 dragleave，只在真正离开整块区域时才收起提示
              onDragLeave={(e) => {
                if (e.currentTarget === e.target) setDragging(false);
              }}
              onDrop={() => setDragging(false)}
            >
              <div className="pane-head">
                <span>Markdown</span>
                <span className="pane-head-meta">
                  <button
                    type="button"
                    className="seg"
                    onClick={() => void handlePickImages()}
                    disabled={uploading}
                    title="选择图片上传到图床（⌘⇧U / Ctrl+Shift+U）"
                  >
                    {uploading ? "上传中…" : "上传图片"}
                  </button>
                  <span className="pane-head-count">
                    {stats.lines} 行 · {stats.chars} 字符
                  </span>
                </span>
              </div>
              <div className="pane-body">
                <MdEditor
                  value={content}
                  onChange={setContent}
                  onViewReady={setEditorView}
                  onLinkToFoot={actions.onLinkToFoot}
                  onFormatDoc={actions.onFormatDoc}
                  onImageFiles={handleImageFiles}
                  onPickImages={handlePickImages}
                />
              </div>
              {dragging ? <div className="drop-hint">松手即可上传到图床</div> : null}
            </div>
          ) : null}

          {previewOpen ? (
            <div className="pane pane-preview">
              <div className="pane-head">
                <span>预览</span>
                <span className="pane-head-meta">
                  <button
                    type="button"
                    className={`seg${previewType === "phone" ? " is-active" : ""}`}
                    onClick={() => patch({ previewType: "phone" })}
                  >
                    手机
                  </button>
                  <button
                    type="button"
                    className={`seg${previewType === "pc" ? " is-active" : ""}`}
                    onClick={() => patch({ previewType: "pc" })}
                  >
                    电脑
                  </button>
                </span>
              </div>
              <div className="pane-body pane-body-preview">
                <PreviewPane
                  html={html}
                  css={styleStack.preview}
                  previewType={previewType}
                  niceRef={niceRef}
                  scrollRef={previewScrollRef}
                  isMacCode={isMacCode}
                />
                <div className="copy-bar">
                  {COPY_ACTIONS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="copy-btn"
                      title={a.hint}
                      onClick={() => handleCopy(a.id)}
                      disabled={busy}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </main>
      </div>

      {/* ---------------- 状态栏 ---------------- */}
      <footer className="statusbar">
        <span className="status-item">{stats.chars} 字</span>
        <span className="status-item">中文 {stats.cjk}</span>
        <span className="status-item">{stats.lines} 行</span>
        <span className="status-item">约 {stats.minutes} 分钟</span>
        <span className="status-spacer" />
        <label className="status-toggle">
          <input
            type="checkbox"
            checked={syncScroll}
            onChange={(e) => patch({ syncScroll: e.target.checked })}
          />
          同步滚动
        </label>
        <button type="button" className="status-btn" onClick={loadSample}>
          载入示例
        </button>
      </footer>

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
