"use client";

import { useState } from "react";
import { useEditor, type PanelId } from "@/store/editor";
import { ALL_THEMES, CODE_THEMES, getTheme } from "@/lib/themes";
import { FORMAT_PRESETS, FONT_STACKS, contrastRatio, type FormatState } from "@/lib/format";
import { ARTICLE_LIMIT, HISTORY_LIMIT, UPLOAD_LIMIT, resolvedTitle } from "@/lib/storage";
import {
  FX_ANIM,
  FX_COLOR_LABELS,
  FX_DIVIDER,
  IMAGE_LAYOUTS,
  effectsCss,
  parseImages,
  placeholderImages,
  resolveFxColors,
  type FxPalette,
  type FxPreset,
} from "@/lib/effects";
import { fxPalette } from "@/lib/themes";
import {
  UPLOADERS,
  formatBytes,
  imageMarkdown,
  testUploader,
  type CustomConfig,
  type TestResult,
  type UploaderId,
} from "@/lib/upload";
import { copyPlainText } from "@/lib/inline";
import type { TextStats } from "@/lib/stats";
import {
  Btn,
  BtnRow,
  ColorField,
  Empty,
  Field,
  Section,
  SelectField,
  SliderField,
  TextField,
  Toggle,
} from "./ui";

export interface PanelActions {
  onImport: () => void;
  onExportMd: () => void;
  onExportHtml: () => void;
  onPrint: () => void;
  onFormatDoc: () => void;
  onLinkToFoot: () => void;
  onClear: () => void;
  onShare: () => void;
  onCopy: (target: "wechat" | "zhihu" | "juejin" | "csdn") => void;
  /** 表格：插入指定行列数 */
  onInsertTable: (rows: number, cols: number) => void;
  /** 表格：给光标所在的表格增删行列 */
  onTableOp: (op: "row" | "col" | "delRow" | "delCol") => void;
  /** 图床：选本地图片上传 */
  onPickImages: () => void;
  /** 在光标处插入一段文本（上传记录里的「插入」按钮用） */
  onInsertText: (text: string) => void;
  /** 在光标处插入一段 HTML / Markdown 块（动效与组件用） */
  onInsertRaw: (html: string, label: string) => void;
}

/** 从 highlight.js 主题 CSS 里抠出底色和字色，用来画色卡 */
function codeSwatch(css: string): { bg: string; fg: string } {
  const block = /\.hljs\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  const bg = /background(?:-color)?:\s*([^;]+)/.exec(block)?.[1]?.trim() ?? "#ffffff";
  const fg = /(?:^|;)\s*color:\s*([^;]+)/.exec(block)?.[1]?.trim() ?? "#333333";
  return { bg, fg };
}

/* ------------------------------------------------------------------ */

function ThemePanel() {
  const themeId = useEditor((s) => s.themeId);
  const patch = useEditor((s) => s.patch);
  const customCss = useEditor((s) => s.customCss);

  return (
    <>
      <Section title="主题" desc="点击套用。主题决定配色与标题样式，复制时会整体内联到微信。">
        <div className="theme-grid">
          {ALL_THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`theme-card${themeId === t.id ? " is-active" : ""}`}
              onClick={() => patch({ themeId: t.id })}
              title={t.desc}
            >
              <span className="theme-swatch" style={{ background: t.accent }}>
                <span className="theme-swatch-bar" style={{ background: t.text }} />
              </span>
              <span className="theme-name">{t.name}</span>
            </button>
          ))}
        </div>
      </Section>

      {themeId === "custom" ? (
        <Section title="自定义 CSS" desc="规则必须以 #nice 开头，复制时会被内联到每个元素。">
          <textarea
            className="ui-textarea ui-textarea-code"
            spellCheck={false}
            value={customCss}
            placeholder={"#nice h2 {\n  color: #1e6bb8;\n}"}
            onChange={(e) => patch({ customCss: e.target.value })}
            rows={16}
          />
        </Section>
      ) : (
        <Section title="附加 CSS" desc="叠加在当前主题之上，用来做局部微调。">
          <textarea
            className="ui-textarea ui-textarea-code"
            spellCheck={false}
            value={customCss}
            placeholder={"/* 例：#nice h2 { letter-spacing: 1px; } */"}
            onChange={(e) => patch({ customCss: e.target.value })}
            rows={8}
          />
        </Section>
      )}
    </>
  );
}

function CodeThemePanel() {
  const codeThemeId = useEditor((s) => s.codeThemeId);
  const isMacCode = useEditor((s) => s.isMacCode);
  const patch = useEditor((s) => s.patch);
  const customCss = useEditor((s) => s.customCss);

  /**
   * 自定义 CSS 是不是已经把代码块配色接管了？
   *
   * 自定义层是最后兜底层（还会统一补 `!important`），所以只要里面有涉及
   * 代码块的规则，代码主题就会被完全盖住 —— 切换主题时外观**一点都不变**。
   * 不说清楚的话用户只会以为这个面板坏了。
   *
   * `\b` 边界是必要的：否则 `.prefix` 里的 "pre" 会误判。
   */
  const codeOverridden = /\bhljs\b|\bpre\b/i.test(customCss || "");

  return (
    <>
      <Section title="代码主题" desc="代码块的高亮配色，取自 highlight.js 官方主题。">
        {codeOverridden ? (
          <p className="ui-warn">
            你的<b>自定义 CSS</b> 里已经写了代码块的规则（涉及 <b>pre</b> / <b>hljs</b>），
            它会盖住这里的主题配色 —— 切换下面任意一套都<b>不会改变外观</b>。
            想让这个面板生效，先把自定义 CSS 里 <b>pre</b> / <b>hljs</b> 相关的颜色规则删掉。
          </p>
        ) : null}

        <div className="code-list">
          {CODE_THEMES.map((t) => {
            const { bg, fg } = codeSwatch(t.css);
            return (
              <button
                key={t.id}
                type="button"
                className={`code-card${codeThemeId === t.id ? " is-active" : ""}`}
                onClick={() => patch({ codeThemeId: t.id })}
              >
                <span className="code-preview" style={{ background: bg, color: fg }}>
                  <span style={{ color: fg, opacity: 0.7 }}>const</span> a = 1;
                </span>
                <span className="code-name">{t.name}</span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="样式">
        <Toggle
          label="Mac 窗口风格"
          hint="代码块顶部加三个圆点"
          checked={isMacCode}
          onChange={(v) => patch({ isMacCode: v })}
        />
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * 图床
 * ------------------------------------------------------------------ */

/**
 * 自定义接口的一键预设。
 *
 * 这几个字段（字段名、返回地址的路径）是最容易填错的地方：
 * 填错了接口会返回 200，只是 JSON 里根本没有地址，报错信息还往往语焉不详。
 * 直接把「能用的那一份」给出来，比写一段文档有用。
 */
const CUSTOM_PRESETS: { name: string; cfg: CustomConfig }[] = [
  {
    name: "PicGo 本地服务",
    cfg: {
      url: "http://127.0.0.1:36677/upload",
      mode: "multipart",
      field: "files",
      headers: "",
      resultPath: "result.0",
    },
  },
  {
    name: "SM.MS 接口",
    cfg: {
      url: "https://sm.ms/api/v2/upload",
      mode: "multipart",
      field: "smfile",
      headers: '{\n  "Authorization": "你的 token"\n}',
      resultPath: "data.url",
    },
  },
  {
    name: "自建 /api/upload",
    cfg: {
      url: "https://example.com/api/upload",
      mode: "multipart",
      field: "file",
      headers: "",
      resultPath: "data.url",
    },
  },
];

function GithubFields() {
  const github = useEditor((s) => s.upload.github);
  const patchUpload = useEditor((s) => s.patchUpload);
  const set = (p: Partial<typeof github>) => patchUpload({ github: { ...github, ...p } });

  return (
    <Section
      title="GitHub 图床"
      desc="图片会作为一次 commit 提交进你的仓库。建议单独建一个公开仓库专门放图，token 也只授权这一个仓库。"
    >
      <TextField
        label="Token"
        type="password"
        value={github.token}
        placeholder="ghp_… / github_pat_…"
        hint="只存在本机"
        onChange={(v) => set({ token: v })}
      />
      <p className="ui-section-desc">
        classic token 勾 <b>repo</b>（公开仓库 <b>public_repo</b> 就够）；fine-grained token 需要{" "}
        <b>Contents: Read and write</b>。
      </p>

      {!(github.token.trim() && github.owner.trim() && github.repo.trim()) ? (
        <p className="ui-warn">
          还没填完（缺 <b>token</b> / <b>owner</b> / <b>repo</b>）。在这之前粘贴图片会自动退回
          「本地内嵌」——图不会丢，但公众号用不了。
        </p>
      ) : null}

      <TextField label="owner" value={github.owner} placeholder="你的用户名或组织名" onChange={(v) => set({ owner: v })} />
      <TextField label="repo" value={github.repo} placeholder="专门放图的仓库名" onChange={(v) => set({ repo: v })} />
      <TextField label="分支" value={github.branch} placeholder="main" onChange={(v) => set({ branch: v })} />
      <TextField label="目录" value={github.dir} placeholder="images" hint="留空为根目录" onChange={(v) => set({ dir: v })} />

      <SelectField
        label="取图域名"
        value={github.cdn}
        onChange={(v) => set({ cdn: v })}
        options={[
          { value: "jsdelivr", label: "jsDelivr CDN（推荐）" },
          { value: "raw", label: "raw.githubusercontent.com" },
          { value: "custom", label: "自定义域名 / CDN" },
        ]}
      />
      {github.cdn === "custom" ? (
        <TextField
          label="域名前缀"
          value={github.customCdn}
          placeholder="https://img.example.com"
          mono
          onChange={(v) => set({ customCdn: v })}
        />
      ) : null}
      {github.cdn !== "custom" ? (
        <p className="ui-warn">
          国内网络访问 <b>raw.githubusercontent.com</b> 很不稳定，公众号文章里的图可能加载不出来。
          面向国内读者时优先用 jsDelivr，或者给仓库绑一个自己的域名 / CDN。
        </p>
      ) : null}
    </Section>
  );
}

function CustomFields() {
  const custom = useEditor((s) => s.upload.custom);
  const patchUpload = useEditor((s) => s.patchUpload);
  const set = (p: Partial<typeof custom>) => patchUpload({ custom: { ...custom, ...p } });

  return (
    <Section title="自定义接口" desc="一个「POST 图片、返回地址」的接口。下面三个预设覆盖了最常见的几种。">
      <BtnRow>
        {CUSTOM_PRESETS.map((p) => (
          <Btn key={p.name} onClick={() => set(p.cfg)}>
            {p.name}
          </Btn>
        ))}
      </BtnRow>

      <TextField label="接口地址" value={custom.url} placeholder="https://…/upload" mono onChange={(v) => set({ url: v })} />

      <SelectField
        label="请求方式"
        value={custom.mode}
        onChange={(v) => set({ mode: v })}
        options={[
          { value: "multipart", label: "multipart 表单（推荐）" },
          { value: "picgo", label: "PicGo JSON 协议" },
        ]}
      />

      {custom.mode === "multipart" ? (
        <TextField
          label="表单字段名"
          value={custom.field}
          placeholder="file"
          hint="PicGo 用 files，SM.MS 用 smfile"
          mono
          onChange={(v) => set({ field: v })}
        />
      ) : (
        <p className="ui-section-desc">
          JSON 协议会 POST <code>{`{ "list": ["data:image/png;base64,…"] }`}</code>，
          适合 PicGo-Server 2.2+。
        </p>
      )}

      <Field label="额外请求头" hint="JSON">
        <textarea
          className="ui-textarea ui-textarea-code"
          rows={3}
          spellCheck={false}
          value={custom.headers}
          placeholder={'{ "Authorization": "Bearer xxx" }'}
          onChange={(e) => set({ headers: e.target.value })}
        />
      </Field>

      <TextField
        label="取地址路径"
        value={custom.resultPath}
        placeholder="data.url"
        hint="留空则自动猜"
        mono
        onChange={(v) => set({ resultPath: v })}
      />
      <p className="ui-section-desc">
        支持 <code>data.url</code> / <code>result.0</code> / <code>result[0].url</code> 这类写法，
        指向响应 JSON 里图片地址的位置。
      </p>

      <p className="ui-warn">
        页面是 <b>https</b>，接口如果是 <b>http</b>（PicGo 本地服务除外，localhost 被浏览器视为安全来源），
        请求会被浏览器拦下。另外接口必须允许跨域（CORS），否则同样传不上去。
      </p>
    </Section>
  );
}

function SmmsFields() {
  const smms = useEditor((s) => s.upload.smms);
  const patchUpload = useEditor((s) => s.patchUpload);

  return (
    <Section title="SM.MS" desc="在 SM.MS 个人中心生成 API token 后填到这里。">
      <TextField
        label="API Token"
        type="password"
        value={smms.token}
        placeholder="留空则匿名上传（限流很紧）"
        hint="只存在本机"
        onChange={(v) => patchUpload({ smms: { token: v } })}
      />
      <p className="ui-section-desc">
        Token 获取地址：
        <a href="https://sm.ms/home/apitoken" target="_blank" rel="noreferrer">
          sm.ms/home/apitoken
        </a>
      </p>
    </Section>
  );
}

function ImagePanel({ actions }: { actions: PanelActions }) {
  const upload = useEditor((s) => s.upload);
  const patchUpload = useEditor((s) => s.patchUpload);
  const uploads = useEditor((s) => s.uploads);
  const removeUpload = useEditor((s) => s.removeUpload);
  const clearUploads = useEditor((s) => s.clearUploads);

  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    const r = await testUploader(upload);
    setResult(r);
    setTesting(false);
  };

  const copyUrl = async (url: string) => {
    const ok = await copyPlainText(url);
    if (!ok) return;
    setCopied(url);
    window.setTimeout(() => setCopied((c) => (c === url ? null : c)), 1600);
  };

  return (
    <>
      <Section
        title="图床"
        desc="图片上传到哪里。配置（含 token）只存在本机浏览器，不会发给任何第三方 —— 这个站点是纯静态的，没有服务器可以收。"
      >
        <div className="host-list">
          {UPLOADERS.map((u) => (
            <button
              key={u.id}
              type="button"
              className={`host-card${upload.uploader === u.id ? " is-active" : ""}`}
              onClick={() => {
                patchUpload({ uploader: u.id as UploaderId });
                setResult(null);
              }}
            >
              <span className="host-head">
                <span className="host-name">{u.name}</span>
                <span className="host-badge">{u.badge}</span>
              </span>
              <span className="host-desc">{u.desc}</span>
            </button>
          ))}
        </div>

        {upload.uploader === "base64" ? (
          <p className="ui-warn">
            本地内嵌的图片是 <b>data URI</b>：公众号、知乎复制过去会<b>整张图丢失</b>，
            正文体积也会涨约 33%。自己预览和导出 HTML 没问题，正式发文请换成真图床。
          </p>
        ) : null}
      </Section>

      {upload.uploader === "github" ? <GithubFields /> : null}
      {upload.uploader === "custom" ? <CustomFields /> : null}
      {upload.uploader === "smms" ? <SmmsFields /> : null}

      <Section title="上传行为">
        <Toggle
          label="粘贴 / 拖拽自动上传"
          hint="截图直接 ⌘V 就能传"
          checked={upload.autoUpload}
          onChange={(v) => patchUpload({ autoUpload: v })}
        />
        <Toggle
          label="上传前压缩"
          hint="等比缩放 + 重新编码"
          checked={upload.compress}
          onChange={(v) => patchUpload({ compress: v })}
        />
        {upload.compress ? (
          <>
            <SliderField
              label="最大宽度"
              value={upload.maxWidth}
              min={640}
              max={2560}
              step={80}
              unit="px"
              onChange={(v) => patchUpload({ maxWidth: v })}
            />
            <SliderField
              label="JPEG 质量"
              value={upload.quality}
              min={0.5}
              max={1}
              step={0.05}
              onChange={(v) => patchUpload({ quality: v })}
            />
            <p className="ui-section-desc">
              截图 / 透明背景优先保持 PNG；万一重编码后反而更大（照片存成的 PNG 很常见），
              会自动转 JPEG 并合成白底。GIF、SVG 原样上传。
              <b>压缩永远不会让图片变大</b>，实在压不下去就用原图。
            </p>
          </>
        ) : null}
        <SelectField
          label="文件名"
          value={upload.nameMode}
          onChange={(v) => patchUpload({ nameMode: v })}
          options={[
            { value: "hash", label: "内容哈希（天然去重）" },
            { value: "date", label: "日期时间" },
            { value: "origin", label: "保留原文件名" },
          ]}
        />
        <Toggle
          label="alt 用原文件名"
          hint="否则统一写「图片」"
          checked={upload.altFromName}
          onChange={(v) => patchUpload({ altFromName: v })}
        />
      </Section>

      <Section title="上传" desc="也可以直接把图片拖进左边的编辑区，或者用 ⌘⇧U / Ctrl+Shift+U 选图。">
        <BtnRow>
          <Btn variant="primary" onClick={actions.onPickImages}>
            上传图片
          </Btn>
          <Btn onClick={runTest}>{testing ? "检测中…" : "测试图床"}</Btn>
        </BtnRow>
        {result ? (
          <p className={result.ok ? "ui-ok" : "ui-warn"}>
            {result.message}
            {result.url ? (
              <>
                {" "}
                <a href={result.url} target="_blank" rel="noreferrer">
                  打开测试图
                </a>
              </>
            ) : null}
          </p>
        ) : null}
      </Section>

      <Section
        title="上传记录"
        desc={`最近上传的 ${UPLOAD_LIMIT} 张，只记地址不存图片。点 ⧉ 复制地址，点 ↵ 插到光标处。`}
      >
        {uploads.length === 0 ? (
          <Empty>还没有上传过图片</Empty>
        ) : (
          <>
            <ul className="upload-list">
              {uploads.map((u) => (
                <li key={u.id} className="upload-item">
                  {/* data URI 可能有几百 KB，塞进列表里渲染会明显卡顿，所以只给外链画缩略图 */}
                  {u.url.startsWith("http") ? (
                    <img className="upload-thumb" src={u.url} alt="" loading="lazy" />
                  ) : (
                    <span className="upload-thumb upload-thumb-text">内嵌</span>
                  )}
                  <span className="upload-body">
                    <span className="upload-name" title={u.url}>
                      {u.name}
                    </span>
                    <span className="upload-meta">
                      {formatBytes(u.size)} · {new Date(u.ts).toLocaleString("zh-CN", { hour12: false })}
                    </span>
                  </span>
                  <span className="upload-ops">
                    <button type="button" className="ui-mini" title="复制图片地址" onClick={() => copyUrl(u.url)}>
                      {copied === u.url ? "✓" : "⧉"}
                    </button>
                    <button
                      type="button"
                      className="ui-mini"
                      title="插入到光标处"
                      onClick={() => actions.onInsertText(imageMarkdown(u.url, u.name, upload.altFromName))}
                    >
                      ↵
                    </button>
                    <button
                      type="button"
                      className="ui-mini"
                      title="从记录里删掉（不会删图床上的文件）"
                      onClick={() => removeUpload(u.id)}
                    >
                      ×
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <BtnRow>
              <Btn variant="danger" onClick={() => window.confirm("清空上传记录？图床上的图片不会被删。") && clearUploads()}>
                清空记录
              </Btn>
            </BtnRow>
          </>
        )}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * 文章头 / 尾
 *
 * 用 Markdown 写、走和正文同一条渲染管线，所以「格式不会乱」——
 * 头尾里的标题、引用、加粗、链接用的是同一套主题样式。
 * 预设里的 HTML 只用 <section style="…">：主题 CSS 只给 #nice section 设了
 * display:block，不会覆盖内联样式，微信那边也认这个标签。
 * ------------------------------------------------------------------ */

const HEADER_PRESETS: { name: string; text: string }[] = [
  {
    name: "关注引导",
    text: '<section style="text-align:center;font-size:13px;letter-spacing:1px;color:#9a9a9a;margin-bottom:16px">— 点击上方蓝字 · 关注我们 —</section>',
  },
  {
    name: "作者 / 日期",
    text: '<section style="text-align:right;font-size:12px;color:#9a9a9a;margin-bottom:14px">作者：你的名字　|　2026-12-03</section>',
  },
  {
    name: "一句话导语",
    text: "> 这里是导语：用一句话说清这篇文章讲什么，读者三秒钟就能决定要不要往下看。",
  },
  {
    name: "标题条",
    text: '<section style="font-size:12px;letter-spacing:2px;color:#4f46e5;border-left:3px solid #4f46e5;padding-left:8px;margin-bottom:16px">技术实践</section>',
  },
];

const FOOTER_PRESETS: { name: string; text: string }[] = [
  {
    name: "往期推荐",
    text: "---\n\n**往期推荐**\n\n- [文章一](https://example.com/1)\n- [文章二](https://example.com/2)\n- [文章三](https://example.com/3)",
  },
  {
    name: "点赞在看",
    text: '---\n\n<section style="text-align:center;font-size:13px;color:#9a9a9a;margin-top:18px">点个「赞」和「在看」，下次更新不迷路</section>',
  },
  {
    name: "版权声明",
    text: '---\n\n<section style="font-size:12px;color:#9a9a9a;line-height:1.8">本文由「你的公众号」原创发布，转载请注明出处。<br>配图来自网络，如有侵权请联系删除。</section>',
  },
  {
    name: "公众号名片",
    text: '---\n\n<section style="text-align:center;margin-top:18px"><img src="https://example.com/qrcode.png" alt="扫码关注" style="width:140px;height:140px"><br><span style="font-size:12px;color:#9a9a9a">长按识别二维码，关注「你的公众号」</span></section>',
  },
];

function WrapPanel() {
  const wrap = useEditor((s) => s.wrap);
  const patchWrap = useEditor((s) => s.patchWrap);

  return (
    <>
      <Section
        title="文章头部"
        desc="开启后，正文前面会自动带上这段内容 —— 预览、复制到公众号、导出 HTML、打印都会包含，不用每次手动加。"
      >
        <Toggle
          label="启用头部"
          hint={wrap.header.trim() ? undefined : "还没填内容"}
          checked={wrap.headerOn}
          onChange={(v) => patchWrap({ headerOn: v })}
        />
        <textarea
          className="ui-textarea ui-textarea-code"
          spellCheck={false}
          rows={7}
          value={wrap.header}
          placeholder={"支持 Markdown，也支持 HTML，例如：\n\n> 一句话导语\n\n<section style=\"text-align:center;color:#999\">关注我们</section>"}
          onChange={(e) => patchWrap({ header: e.target.value })}
        />
        <BtnRow>
          {HEADER_PRESETS.map((p) => (
            <Btn key={p.name} onClick={() => patchWrap({ header: p.text, headerOn: true })} title="套用这个模板">
              {p.name}
            </Btn>
          ))}
        </BtnRow>
        {wrap.header.trim() ? (
          <BtnRow>
            <Btn variant="ghost" onClick={() => patchWrap({ header: "" })}>
              清空头部
            </Btn>
          </BtnRow>
        ) : null}
      </Section>

      <Section title="文章尾部" desc="同上，这段内容会出现在正文末尾。">
        <Toggle
          label="启用尾部"
          hint={wrap.footer.trim() ? undefined : "还没填内容"}
          checked={wrap.footerOn}
          onChange={(v) => patchWrap({ footerOn: v })}
        />
        <textarea
          className="ui-textarea ui-textarea-code"
          spellCheck={false}
          rows={7}
          value={wrap.footer}
          placeholder={"支持 Markdown，也支持 HTML，例如：\n\n---\n\n**往期推荐**\n\n- [文章一](https://)"}
          onChange={(e) => patchWrap({ footer: e.target.value })}
        />
        <BtnRow>
          {FOOTER_PRESETS.map((p) => (
            <Btn key={p.name} onClick={() => patchWrap({ footer: p.text, footerOn: true })} title="套用这个模板">
              {p.name}
            </Btn>
          ))}
        </BtnRow>
        {wrap.footer.trim() ? (
          <BtnRow>
            <Btn variant="ghost" onClick={() => patchWrap({ footer: "" })}>
              清空尾部
            </Btn>
          </BtnRow>
        ) : null}
      </Section>

      <Section title="说明">
        <p className="ui-section-desc">
          头尾是<b>叠在正文外面的一层</b>，不会写进 Markdown 里 —— 所以正文永远是干净的，
          关掉开关就彻底不出现，也不会出现「关掉之后正文里还留着一段」这种事。
        </p>
        <p className="ui-section-desc">
          内容是 Markdown（也可以用 HTML），走的是和正文<b>完全相同</b>的渲染管线，
          标题、引用、加粗、链接、分割线的样式都和正文一致，复制到公众号不会跑版。
        </p>
        <p className="ui-warn">
          「导出 .md」导出的是<b>纯正文</b>，不含头尾 —— 否则你把 .md 再导入回来，
          正文里就多了一份，开关打开时会重复出现两次。要带样式的完整成品请用「导出独立 HTML」。
        </p>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * 动效 / 组件
 *
 * 卡片里渲染的是**真实的 SVG**（不是截图），所以面板里就能看到它动起来 ——
 * 插进去之前就知道长什么样、动得对不对。
 * ------------------------------------------------------------------ */

function FxCard({
  preset,
  palette,
  onInsert,
}: {
  preset: FxPreset;
  palette: FxPalette;
  onInsert: () => void;
}) {
  return (
    <button type="button" className="fx-card" onClick={onInsert} title="点击插入到光标处">
      {/* 预览里要先把 {{nice:…}} 解析成当前主题的颜色，否则卡片上是灰的 */}
      <span
        className="fx-stage"
        dangerouslySetInnerHTML={{ __html: resolveFxColors(preset.html, palette) }}
      />
      <span className="fx-meta">
        <span className="fx-name">{preset.name}</span>
        <span className="fx-desc">{preset.desc}</span>
        {preset.interactive ? <span className="fx-tag">需点击触发</span> : null}
      </span>
    </button>
  );
}

function EffectsPanel({ actions }: { actions: PanelActions }) {
  const uploads = useEditor((s) => s.uploads);
  const fx = useEditor((s) => s.fx);
  const patchFx = useEditor((s) => s.patchFx);
  const themeId = useEditor((s) => s.themeId);
  const format = useEditor((s) => s.format);
  const [imageText, setImageText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const palette = fxPalette(themeId, format, fx);

  const items = parseImages(imageText);
  // 没填地址时用占位图预览，让人先看到排版长什么样
  const previewItems = items.length ? items : placeholderImages(3);

  /** 把最近上传过的图一键填进来，省得一张张复制地址 */
  const fillRecent = () => {
    const urls = uploads.slice(0, 9).map((u) => u.url);
    if (!urls.length) {
      setMsg("还没有上传过图片。先去「图床」面板传几张，或者直接把图片地址粘进来。");
      return;
    }
    setImageText(urls.join("\n"));
    setMsg(`已填入最近上传的 ${urls.length} 张图`);
  };

  return (
    <>
      {/* 面板预览用的样式：和 #nice 里那份是同一个函数生成的，不会两边跑版 */}
      <style dangerouslySetInnerHTML={{ __html: effectsCss(".fx-stage", palette) }} />

      <Section
        title="配色"
        desc="动效的颜色默认跟着当前主题走 —— 换主题、改主题色，已经插进正文里的动效会立刻跟着变，不用重新插一遍。"
      >
        <BtnRow>
          <Btn
            variant={fx.colorMode === "theme" ? "primary" : "default"}
            onClick={() => patchFx({ colorMode: "theme" })}
          >
            跟随主题
          </Btn>
          <Btn
            variant={fx.colorMode === "custom" ? "primary" : "default"}
            onClick={() => patchFx({ colorMode: "custom" })}
          >
            指定颜色
          </Btn>
        </BtnRow>
        {fx.colorMode === "custom" ? (
          <ColorField
            label="动效主色"
            value={fx.color}
            onChange={(v) => patchFx({ color: v })}
          />
        ) : null}
        <ul className="fx-palette">
          {FX_COLOR_LABELS.map(({ key, label }) => (
            <li key={key}>
              <span className="fx-dot" style={{ background: palette[key] }} />
              <span className="fx-palette-label">{label}</span>
              <code>{palette[key]}</code>
            </li>
          ))}
        </ul>
        {fx.colorMode === "custom" ? (
          <p className="ui-section-desc">
            只有「主色」会被替换；正文色、次要色、分隔线仍然跟着主题走 ——
            单靠一个颜色推不出另外几个，硬推出来的往往很难看。
          </p>
        ) : null}
      </Section>

      <Section
        title="动效装饰"
        desc="点一下插到光标处。这些都是内联 SVG 动画 —— 公众号会丢掉 <style> 标签和 CSS 动画，SVG 是正文里唯一还能动的东西。"
      >
        <div className="fx-list">
          {FX_ANIM.map((p) => (
            <FxCard
              key={p.id}
              preset={p}
              palette={palette}
              onInsert={() => actions.onInsertRaw(p.html, p.name)}
            />
          ))}
        </div>
      </Section>

      <Section
        title="分割线"
        desc="同上，点一下插入。都比手打三个减号好看。"
      >
        <div className="fx-list fx-list-row">
          {FX_DIVIDER.map((p) => (
            <FxCard
              key={p.id}
              preset={p}
              palette={palette}
              onInsert={() => actions.onInsertRaw(p.html, p.name)}
            />
          ))}
        </div>
      </Section>

      <Section
        title="图片排版"
        desc="一行一个图片地址；地址后面空一格可以跟说明文字（会显示在图下面）。"
      >
        <textarea
          className="ui-textarea ui-textarea-code"
          spellCheck={false}
          rows={5}
          value={imageText}
          placeholder={"https://cdn.jsdelivr.net/gh/你/图床@main/images/a.png 第一张的说明\nhttps://cdn.jsdelivr.net/gh/你/图床@main/images/b.png 第二张的说明"}
          onChange={(e) => {
            setImageText(e.target.value);
            setMsg(null);
          }}
        />
        <BtnRow>
          <Btn onClick={fillRecent}>填入最近上传的图</Btn>
          {imageText ? <Btn variant="ghost" onClick={() => setImageText("")}>清空</Btn> : null}
        </BtnRow>
        {msg ? <p className="ui-section-desc">{msg}</p> : null}

        <div className="fx-list">
          {IMAGE_LAYOUTS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="fx-card"
              title={`插入「${p.name}」`}
              onClick={() => {
                if (previewItems.length < p.min) {
                  setMsg(`「${p.name}」至少要 ${p.min} 张图`);
                  return;
                }
                actions.onInsertRaw(p.build(items.length ? items : placeholderImages(Math.max(p.min, 3))), p.name);
              }}
            >
              <span
                className="fx-stage fx-stage-block"
                dangerouslySetInnerHTML={{ __html: p.build(previewItems.slice(0, p.id === "grid3" ? 6 : 4)) }}
              />
              <span className="fx-meta">
                <span className="fx-name">{p.name}</span>
                <span className="fx-desc">{p.desc}</span>
              </span>
            </button>
          ))}
        </div>

        <p className="ui-warn">
          横向滑动用的是公众号官方认可的横向滚动容器写法（<b>复制粘贴能保住</b>）；
          堆叠用负 margin + 轻微旋转实现，<b>没有用 position</b> —— 微信可能把 position 整条删掉，
          那样图会全叠在左上角。插进去之后最好先复制一次粘到公众号后台确认。
        </p>
      </Section>

      <Section title="说明">
        <p className="ui-section-desc">
          动效靠的是 <b>SVG 的 SMIL 动画</b>（<code>&lt;animate&gt;</code>），不是 CSS 动画。
          公众号会删掉 <code>&lt;style&gt;</code> 标签，所以 <code>@keyframes</code>、
          <code>:hover</code>、<code>&lt;details&gt;</code> 折叠这些全都无效 —— 只有 SVG 能活。
        </p>
        <p className="ui-section-desc">
          每个动效的<b>静止状态就等于动画终态</b>：万一某个平台把动画剥掉了，画面仍然是完整的，
          不会出现「一片空白」或者元素跑到左上角。
        </p>
      </Section>
    </>
  );
}

function FormatPanel() {
  const format = useEditor((s) => s.format);
  const setFormat = useEditor((s) => s.setFormat);
  const patch = useEditor((s) => s.patch);
  const linkToFoot = useEditor((s) => s.linkToFoot);
  const themeId = useEditor((s) => s.themeId);
  const theme = getTheme(themeId);

  /**
   * 「跟随主题」时（值为空）取色器必须显示**当前主题的真实颜色**。
   * 否则暗色主题下会显示写死的浅色兜底值（页面底色显示 #ffffff），
   * 用户点一下确认就把主题底色冲成白的，而正文仍是主题的浅色 —— 白底浅字，
   * 预览里看不出来，复制到公众号才发现整篇看不清。
   */
  const themeBg = theme.bodyBg ?? "#ffffff";
  const effectiveBg = format.bodyBg || themeBg;
  const effectiveFg = format.color || theme.text;
  const contrast = contrastRatio(effectiveFg, effectiveBg);
  const lowContrast = contrast !== null && contrast < 4.5;
  const anyColorOverride = !!(format.color || format.headingColor || format.accent || format.bodyBg);

  /** 用户选中的正好是主题自己的颜色 → 当作「跟随主题」，不写死成覆盖值 */
  const clearIfTheme = (v: string, themeColor: string) =>
    v.trim().toLowerCase() === themeColor.trim().toLowerCase() ? "" : v;

  return (
    <>
      <Section title="预设">
        <BtnRow>
          {FORMAT_PRESETS.map((p) => (
            <Btn key={p.id} onClick={() => setFormat(p.format)}>
              {p.name}
            </Btn>
          ))}
        </BtnRow>
      </Section>

      <Section title="排版">
        <SliderField label="字号" value={format.fontSize} min={12} max={24} unit="px" onChange={(v) => setFormat({ fontSize: v })} />
        <SliderField label="行高" value={format.lineHeight} min={1.2} max={2.6} step={0.05} onChange={(v) => setFormat({ lineHeight: v })} />
        <SliderField label="字间距" value={format.letterSpacing} min={0} max={3} step={0.1} unit="px" onChange={(v) => setFormat({ letterSpacing: v })} />
        <SliderField label="词间距" value={format.wordSpacing} min={0} max={6} step={0.5} unit="px" onChange={(v) => setFormat({ wordSpacing: v })} />
        <SliderField label="段间距" value={format.paragraphSpacing} min={0} max={36} unit="px" onChange={(v) => setFormat({ paragraphSpacing: v })} />
        <SliderField label="首行缩进" value={format.textIndent} min={0} max={3} step={0.5} unit="em" onChange={(v) => setFormat({ textIndent: v })} />
        <SliderField label="页边距" value={format.padding} min={0} max={40} unit="px" onChange={(v) => setFormat({ padding: v })} />
        <SelectField
          label="对齐"
          value={format.textAlign}
          onChange={(v) => setFormat({ textAlign: v as FormatState["textAlign"] })}
          options={[
            { value: "left", label: "左对齐" },
            { value: "justify", label: "两端对齐" },
            { value: "center", label: "居中" },
            { value: "right", label: "右对齐" },
          ]}
        />
      </Section>

      <Section title="字体">
        <SelectField
          label="正文字体"
          value={format.fontFamily}
          onChange={(v) => setFormat({ fontFamily: v as FormatState["fontFamily"] })}
          options={[
            { value: "sans", label: "无衬线（默认）" },
            { value: "serif", label: "衬线 / 优雅" },
            { value: "mono", label: "等宽" },
            { value: "custom", label: "自定义" },
          ]}
        />
        {format.fontFamily === "custom" ? (
          <Field label="font-family">
            <input
              className="ui-input ui-input-mono"
              value={format.customFontFamily}
              placeholder={FONT_STACKS.sans.slice(0, 40) + "…"}
              onChange={(e) => setFormat({ customFontFamily: e.target.value })}
            />
          </Field>
        ) : null}
      </Section>

      <Section title="颜色" desc="留空表示跟随主题；取色器里显示的就是当前主题的实际颜色。">
        <ColorField label="正文颜色" value={format.color} fallback={theme.text} onChange={(v) => setFormat({ color: clearIfTheme(v, theme.text) })} />
        <ColorField label="标题颜色" value={format.headingColor} fallback={theme.heading} onChange={(v) => setFormat({ headingColor: clearIfTheme(v, theme.heading) })} />
        <ColorField label="主题色" value={format.accent} fallback={theme.accent} onChange={(v) => setFormat({ accent: clearIfTheme(v, theme.accent) })} />
        <ColorField label="页面底色" value={format.bodyBg} fallback={themeBg} onChange={(v) => setFormat({ bodyBg: clearIfTheme(v, themeBg) })} />

        {lowContrast ? (
          <p className="ui-warn">
            当前正文是 <b>{effectiveFg}</b>、底色是 <b>{effectiveBg}</b>，对比度只有{" "}
            <b>{contrast!.toFixed(1)}:1</b>（正文建议 ≥ 4.5），会看不清。
          </p>
        ) : null}

        {anyColorOverride ? (
          <BtnRow>
            <Btn onClick={() => setFormat({ color: "", headingColor: "", accent: "", bodyBg: "" })}>全部恢复跟随主题</Btn>
          </BtnRow>
        ) : null}
      </Section>

      <Section title="微信">
        <Toggle
          label="外链转脚注"
          hint="正文链接变成 [n]，文末生成参考资料"
          checked={linkToFoot}
          onChange={(v) => patch({ linkToFoot: v })}
        />
      </Section>
    </>
  );
}

/**
 * 文章库。
 *
 * 抽成独立组件是为了把搜索框的 state 关在里面 —— 放在 FilePanel 里的话，
 * 每次输入都会让整个面板（含「本地历史」那个长列表）重渲染一遍。
 */
function ArticleList({ actions }: { actions: PanelActions }) {
  const articles = useEditor((s) => s.articles);
  const activeId = useEditor((s) => s.activeId);
  const openArticle = useEditor((s) => s.openArticle);
  const removeArticle = useEditor((s) => s.removeArticle);
  const duplicateArticle = useEditor((s) => s.duplicateArticle);
  const newDocument = useEditor((s) => s.newDocument);
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const shown = q
    ? articles.filter(
        (a) => a.title.toLowerCase().includes(q) || a.content.toLowerCase().includes(q),
      )
    : articles;

  return (
    <Section
      title="我的文章"
      desc={`排版过的每一篇都自动存在这里（最多 ${ARTICLE_LIMIT} 篇），不用手动保存，也不会被下一篇覆盖。`}
    >
      <BtnRow>
        <Btn variant="primary" onClick={newDocument}>
          ＋ 新建一篇
        </Btn>
      </BtnRow>

      {articles.length > 3 ? (
        <input
          className="ui-input"
          type="search"
          value={query}
          placeholder="搜标题或正文…"
          onChange={(e) => setQuery(e.target.value)}
        />
      ) : null}

      {shown.length === 0 ? (
        <Empty>{articles.length ? "没有匹配的文章" : "还没有文章"}</Empty>
      ) : (
        <ul className="draft-list">
          {shown.map((a) => (
            <li key={a.id} className={`draft-item${a.id === activeId ? " is-active" : ""}`}>
              <button
                type="button"
                className="draft-open"
                onClick={() => openArticle(a.id)}
                title={a.id === activeId ? "正在编辑这一篇" : "打开这一篇"}
              >
                <span className="draft-title">
                  {a.id === activeId ? "● " : ""}
                  {resolvedTitle(a.title, a.content)}
                </span>
                <span className="draft-meta">
                  {new Date(a.updatedAt).toLocaleString("zh-CN", { hour12: false })} ·{" "}
                  {a.content.length} 字符
                </span>
              </button>
              <button
                type="button"
                className="draft-del"
                title="复制一份"
                onClick={() => duplicateArticle(a.id)}
              >
                ⧉
              </button>
              <button
                type="button"
                className="draft-del"
                title="删除这一篇"
                onClick={() => {
                  if (window.confirm(`删除「${resolvedTitle(a.title, a.content)}」？\n\n删掉就找不回来了。`)) {
                    removeArticle(a.id);
                  }
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      {q && shown.length ? <Empty>匹配到 {shown.length} 篇</Empty> : null}
    </Section>
  );
}

function FilePanel({ actions }: { actions: PanelActions }) {
  const history = useEditor((s) => s.history);
  const snapshot = useEditor((s) => s.snapshot);
  const restoreSnapshot = useEditor((s) => s.restoreSnapshot);
  const removeSnapshot = useEditor((s) => s.removeSnapshot);
  const loadSample = useEditor((s) => s.loadSample);

  return (
    <>
      <Section title="文档">
        <BtnRow>
          <Btn onClick={actions.onImport}>导入 .md</Btn>
          <Btn onClick={loadSample}>载入示例</Btn>
        </BtnRow>
      </Section>

      <Section title="导出">
        <BtnRow>
          <Btn onClick={actions.onExportMd}>.md</Btn>
          <Btn onClick={actions.onExportHtml}>独立 HTML</Btn>
          <Btn onClick={actions.onPrint}>打印 / PDF</Btn>
        </BtnRow>
      </Section>

      <Section
        title="分享给同事"
        desc="把正文、主题、格式一起压进链接。链接不会发给服务器（在 # 后面），点开即恢复原文。"
      >
        <BtnRow>
          <Btn variant="primary" full onClick={actions.onShare}>
            复制分享链接
          </Btn>
        </BtnRow>
      </Section>

      <ArticleList actions={actions} />

      <Section
        title="本地历史"
        desc={`自动留档，最多 ${HISTORY_LIMIT} 份。格式化、清空、载入别的内容之前都会先存一份，手滑了能回滚。`}
      >
        <BtnRow>
          <Btn onClick={() => snapshot("手动")}>现在存一份</Btn>
        </BtnRow>
        {history.length === 0 ? (
          <Empty>还没有历史快照</Empty>
        ) : (
          <ul className="draft-list">
            {history.map((h) => (
              <li key={h.id} className="draft-item">
                <button
                  type="button"
                  className="draft-open"
                  onClick={() => {
                    const when = new Date(h.ts).toLocaleString("zh-CN", { hour12: false });
                    if (window.confirm(`回滚到「${h.title}」（${when}）？\n\n当前内容会先自动存一份，回滚错了还能再回滚回来。`)) {
                      restoreSnapshot(h.id);
                    }
                  }}
                >
                  <span className="draft-title">{h.title}</span>
                  <span className="draft-meta">
                    {h.reason} · {new Date(h.ts).toLocaleString("zh-CN", { hour12: false })} ·{" "}
                    {h.content.length} 字符
                  </span>
                </button>
                <button
                  type="button"
                  className="draft-del"
                  title="删除这份快照"
                  onClick={() => removeSnapshot(h.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function FunctionPanel({ actions, stats }: { actions: PanelActions; stats: TextStats }) {
  const [tableRows, setTableRows] = useState(2);
  const [tableCols, setTableCols] = useState(3);

  return (
    <>
      <Section
        title="统计"
        desc="字数按「渲染后的正文」算，不含 # 、** 、表格竖线、URL 这些 Markdown 语法标记。"
      >
        <ul className="stat-list">
          <li>
            <span>正文字数</span>
            <b>{stats.chars}</b>
          </li>
          <li>
            <span>其中中文</span>
            <b>{stats.cjk}</b>
          </li>
          <li>
            <span>英文单词</span>
            <b>{stats.words}</b>
          </li>
          <li>
            <span>预计阅读</span>
            <b>{stats.minutes} 分钟</b>
          </li>
          <li>
            <span>源文档</span>
            <b>
              {stats.source} 字符 / {stats.lines} 行
            </b>
          </li>
        </ul>
      </Section>

      <Section
        title="处理"
        desc="一键格式化：清隐形字符（零宽字符 / 不换行空格 / 全角空格）、中英文之间加空格、规范标题与列表标记、整理空行。代码块内容原样保留。快捷键 ⌥⌘F / Ctrl+Alt+F。"
      >
        <BtnRow>
          <Btn variant="primary" onClick={actions.onFormatDoc}>
            一键格式化
          </Btn>
          <Btn onClick={actions.onLinkToFoot}>外链转脚注</Btn>
          <Btn variant="danger" onClick={actions.onClear}>
            清空内容
          </Btn>
        </BtnRow>
      </Section>

      <Section title="表格" desc="插入指定行列数；把光标放进已有表格里，就能增删行列（表头和分隔行不会被删）。">
        <SliderField label="行数" value={tableRows} min={1} max={20} unit=" 行" onChange={setTableRows} />
        <SliderField label="列数" value={tableCols} min={1} max={10} unit=" 列" onChange={setTableCols} />
        <BtnRow>
          <Btn onClick={() => actions.onInsertTable(tableRows, tableCols)}>插入表格</Btn>
        </BtnRow>
        <BtnRow>
          <Btn onClick={() => actions.onTableOp("row")}>加一行</Btn>
          <Btn onClick={() => actions.onTableOp("col")}>加一列</Btn>
          <Btn onClick={() => actions.onTableOp("delRow")}>删一行</Btn>
          <Btn onClick={() => actions.onTableOp("delCol")}>删一列</Btn>
        </BtnRow>
      </Section>

      <Section title="复制">
        <BtnRow>
          <Btn variant="primary" onClick={() => actions.onCopy("wechat")}>
            公众号
          </Btn>
          <Btn onClick={() => actions.onCopy("zhihu")}>知乎</Btn>
          <Btn onClick={() => actions.onCopy("juejin")}>掘金</Btn>
          <Btn onClick={() => actions.onCopy("csdn")}>CSDN</Btn>
        </BtnRow>
      </Section>
    </>
  );
}

function ViewPanel({
  onToggleEditor,
  onTogglePreview,
  editorOpen,
  previewOpen,
}: {
  onToggleEditor: () => void;
  onTogglePreview: () => void;
  editorOpen: boolean;
  previewOpen: boolean;
}) {
  const previewType = useEditor((s) => s.previewType);
  const syncScroll = useEditor((s) => s.syncScroll);
  const patch = useEditor((s) => s.patch);

  return (
    <>
      <Section title="布局">
        <Toggle label="显示编辑区" checked={editorOpen} onChange={onToggleEditor} />
        <Toggle label="显示预览区" checked={previewOpen} onChange={onTogglePreview} />
        <Toggle label="同步滚动" checked={syncScroll} onChange={(v) => patch({ syncScroll: v })} />
      </Section>

      <Section title="预览宽度">
        <BtnRow>
          <Btn variant={previewType === "phone" ? "primary" : "default"} onClick={() => patch({ previewType: "phone" })}>
            手机
          </Btn>
          <Btn variant={previewType === "pc" ? "primary" : "default"} onClick={() => patch({ previewType: "pc" })}>
            电脑
          </Btn>
        </BtnRow>
      </Section>
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ["⌘/Ctrl + B", "加粗"],
  ["⌘/Ctrl + I", "斜体"],
  ["⌘/Ctrl + D", "删除线"],
  ["⌘/Ctrl + E", "行内代码"],
  ["⌘/Ctrl + K", "插入链接"],
  ["⌘/Ctrl + L", "外链转脚注"],
  ["⌘/Ctrl + 1/2/3", "一/二/三级标题"],
  ["⌘/Ctrl + ⇧ + 8", "无序列表"],
  ["⌘/Ctrl + ⇧ + 9", "有序列表"],
  ["⌘/Ctrl + ⇧ + .", "引用"],
  ["⌘/Ctrl + ⇧ + C", "代码块"],
  ["⌘/Ctrl + ⇧ + M", "公式块"],
  ["⌘/Ctrl + ⇧ + U", "上传图片"],
  ["⌘/Ctrl + ⇧ + T", "表格"],
  ["⌘/Ctrl + ⌥ + F", "一键格式化"],
  ["⌘/Ctrl + F", "查找替换"],
];

const SYNTAX: [string, string][] = [
  ["**粗体** *斜体* ~~删除~~", "强调"],
  ["`行内代码`", "行内代码"],
  ["==高亮==", "高亮"],
  ["H~2~O x^2^", "下标 / 上标"],
  ["$公式$  $$块公式$$", "数学公式"],
  ["[toc]", "生成目录"],
  ["{漢字|かんじ}", "注音"],
  ["![说明](图片地址)", "图片（自动带说明）"],
  ["![图](url =200x)", "指定宽高"],
  ["<![图1](u1),![图2](u2)>", "横屏滑动"],
  ["- [x] 已完成", "任务列表"],
  ["| a | b |", "表格"],
];

function HelpPanel() {
  return (
    <>
      <Section title="快捷键">
        <ul className="kv-list">
          {SHORTCUTS.map(([k, v]) => (
            <li key={k}>
              <code>{k}</code>
              <span>{v}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="语法速查">
        <ul className="kv-list">
          {SYNTAX.map(([k, v]) => (
            <li key={k}>
              <code>{k}</code>
              <span>{v}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="关于">
        <p className="ui-section-desc" style={{ margin: 0 }}>
          复刻自 <b>Markdown Nice / mdnice</b> 的核心编辑器：Markdown → 内联样式 HTML →
          一键粘贴到公众号、知乎、掘金、CSDN。纯前端实现，草稿存在本地浏览器。
        </p>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ */

export function Panel({
  id,
  actions,
  stats,
  view,
}: {
  id: PanelId;
  actions: PanelActions;
  stats: TextStats;
  view: { editorOpen: boolean; previewOpen: boolean; onToggleEditor: () => void; onTogglePreview: () => void };
}) {
  switch (id) {
    case "file":
      return <FilePanel actions={actions} />;
    case "theme":
      return <ThemePanel />;
    case "code":
      return <CodeThemePanel />;
    case "image":
      return <ImagePanel actions={actions} />;
    case "wrap":
      return <WrapPanel />;
    case "effects":
      return <EffectsPanel actions={actions} />;
    case "format":
      return <FormatPanel />;
    case "function":
      return <FunctionPanel actions={actions} stats={stats} />;
    case "view":
      return <ViewPanel {...view} />;
    case "help":
      return <HelpPanel />;
    default:
      return null;
  }
}
