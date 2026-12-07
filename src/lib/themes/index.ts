export { BASE_CSS } from "./base";
export {
  ALL_THEMES,
  BUILTIN_THEMES,
  CUSTOM_THEME,
  DEFAULT_THEME_ID,
  buildThemeCss,
  getTheme,
  type Theme,
  type ThemePalette,
  type HeadingStyle,
} from "./builtin";
export { CODE_THEMES, DEFAULT_CODE_THEME_ID, getCodeThemeCss, scopeCodeTheme, type CodeTheme } from "./codeThemes";

import { BASE_CSS } from "./base";
import { getTheme } from "./builtin";
import { getCodeThemeCss } from "./codeThemes";
import { forceImportant } from "./important";
import { buildFormatCss, type FormatState } from "../format";
import { effectsCss, type FxPalette, type FxSettings } from "../effects";

/**
 * 动效用的配色：全部从当前主题推出来，再叠加「格式」面板里的颜色微调。
 *
 * 注意用的是**生效值**（`format.accent || theme.accent`），和格式面板里取色器显示的
 * 是同一个颜色 —— 否则暗色主题下动效会停在主题的浅色主题色上，和正文对不上。
 */
export function fxPalette(themeId: string, format: FormatState, fx?: FxSettings): FxPalette {
  const t = getTheme(themeId);
  const override = fx?.colorMode === "custom" && fx.color ? fx.color : "";
  return {
    accent: override || format.accent || t.accent,
    text: format.color || t.text,
    muted: t.sub,
    border: t.divider,
    soft: t.quoteBg,
  };
}

export interface StyleStack {
  themeId: string;
  codeThemeId: string;
  format: FormatState;
  customCss: string;
  /** Mac 窗口风格的代码块：顶部三个圆点 */
  isMacCode?: boolean;
  /** 动效配色（不传则完全跟随主题） */
  fx?: FxSettings;
}

/**
 * Mac 窗口风格：用 ::before 画三个圆点。
 * juice 的 inlinePseudoElements 会把它变成真实元素，所以微信里也能看到。
 */
export const MAC_CODE_CSS = `#nice pre.custom {
  position: relative;
  padding-top: 34px;
}
#nice pre.custom::before {
  content: "";
  position: absolute;
  top: 13px;
  left: 15px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #ff5f57;
  box-shadow: 17px 0 0 #febc2e, 34px 0 0 #28c840;
}`;

/**
 * 组装预览 / 复制用的完整 CSS。
 * 顺序即优先级：base(结构) → theme(视觉) → format(用户微调) → code(代码高亮) → mac → custom(最后兜底)
 *
 * ⚠️ 自定义层要过一遍 `forceImportant`：只靠顺序压不住更具体的选择器，
 * 详见 important.ts 里的说明。
 */
export function buildStyleStack(s: StyleStack): { preview: string; inline: string } {
  const theme = getTheme(s.themeId);
  const themeCss = s.themeId === "custom" ? "" : theme.css;
  const parts = [
    BASE_CSS,
    // 动效 / 图片排版的样式要带当前主题的颜色，所以不能并进 BASE_CSS 常量里
    effectsCss("#nice", fxPalette(s.themeId, s.format, s.fx)),
    themeCss,
    buildFormatCss(s.format),
    getCodeThemeCss(s.codeThemeId),
    s.isMacCode ? MAC_CODE_CSS : "",
    forceImportant(s.customCss || ""),
  ];
  const inline = parts.filter(Boolean).join("\n\n");
  return { preview: inline, inline };
}
