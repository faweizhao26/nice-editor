import { prepareImage } from "./image";
import { checkGithub, uploadToGithub } from "./github";
import { uploadToCustom } from "./custom";
import { uploadToSmms } from "./smms";
import type { UploadSettings, UploaderId } from "./types";

export * from "./types";
export { formatBytes } from "./image";
export { checkGithub, publicUrl } from "./github";

export interface UploaderMeta {
  id: UploaderId;
  name: string;
  /** 列表右侧的小标签 */
  badge: string;
  desc: string;
}

export const UPLOADERS: UploaderMeta[] = [
  {
    id: "github",
    name: "GitHub 仓库",
    badge: "免费推荐",
    desc: "图片提交进你的 GitHub 仓库，用 jsDelivr CDN 取图。免费、稳定、随时能删。注意国内访问 raw.githubusercontent.com 不稳，公众号配图建议走 jsDelivr 或自建图床。",
  },
  {
    id: "custom",
    name: "自定义接口",
    badge: "通用",
    desc: "任何「收图片、返回地址」的 HTTP 接口：PicGo-Server、自建 /api/upload、其他公有图床 API 都能接。",
  },
  {
    id: "smms",
    name: "SM.MS",
    badge: "公有图床",
    desc: "SM.MS 官方 API，注册后在个人中心拿 token 填进来即可。国内可访问性一般。",
  },
  {
    id: "base64",
    name: "本地内嵌",
    badge: "零配置兜底",
    desc: "图片转成 data URI 直接写进 Markdown，不联网、不依赖任何服务。缺点是正文会变得很大，而且公众号 / 知乎会丢掉这种图片，只适合自己预览和导出 HTML。",
  },
];

export const DEFAULT_UPLOAD_SETTINGS: UploadSettings = {
  /**
   * 默认 GitHub：这是纯前端项目里唯一「免费 + 稳定 + 公众号可用」的图床。
   * 但它需要先配 token 和仓库，没配好时由 `resolveUploadSettings` 自动退回本地内嵌，
   * 所以新用户第一次粘贴图片也不会吃报错。
   */
  uploader: "github",
  autoUpload: true,
  compress: true,
  maxWidth: 1600,
  quality: 0.85,
  altFromName: false,
  nameMode: "hash",
  github: {
    token: "",
    owner: "",
    repo: "",
    branch: "main",
    dir: "images",
    cdn: "jsdelivr",
    customCdn: "",
  },
  custom: {
    url: "",
    mode: "multipart",
    field: "file",
    headers: "",
    resultPath: "data.url",
  },
  smms: { token: "" },
};

/** 深拷贝一份默认值：配置里嵌套了三层对象，直接展开会共享引用 */
export function cloneUploadSettings(s: UploadSettings): UploadSettings {
  return {
    ...s,
    github: { ...s.github },
    custom: { ...s.custom },
    smms: { ...s.smms },
  };
}

export interface UploadedImage {
  url: string;
  name: string;
  /** 上传后的字节数 */
  size: number;
  /** 上传前的字节数 */
  originalSize: number;
  compressed: boolean;
}

/** 上传一张图，返回图片地址 */
export async function uploadOne(file: File, settings: UploadSettings): Promise<UploadedImage> {
  const prepared = await prepareImage(file, settings);
  const base = {
    name: prepared.name,
    size: prepared.size,
    originalSize: prepared.originalSize,
    compressed: prepared.compressed,
  };

  switch (settings.uploader) {
    case "base64":
      return { ...base, url: await blobToDataUrl(prepared.blob) };
    case "github":
      return { ...base, url: await uploadToGithub(prepared.blob, prepared.name, settings.github) };
    case "custom":
      return { ...base, url: await uploadToCustom(prepared.blob, prepared.name, settings.custom) };
    case "smms":
      return { ...base, url: await uploadToSmms(prepared.blob, prepared.name, settings.smms.token) };
    default:
      throw new Error(`未知的图床类型：${settings.uploader}`);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error("读取图片失败"));
    fr.readAsDataURL(blob);
  });
}

/** 拼插入正文的 Markdown。alt 里的 `]` 会把语法搞坏，统一转义掉 */
export function imageMarkdown(url: string, name: string, altFromName: boolean): string {
  const alt = altFromName ? name.replace(/\.[a-z0-9]+$/i, "") : "图片";
  return `![${alt.replace(/[[\]]/g, "")}](${url})`;
}

/** 当前图床是否「公众号可用」—— 公众号会丢掉 data URI 图片，这一点必须提示 */
export function isPublicHosted(s: UploadSettings): boolean {
  return s.uploader !== "base64";
}

/**
 * 上传前的兜底。
 *
 * 默认图床是 GitHub，但新用户第一次粘贴图片时它通常还没配好。
 * 这时候直接抛「owner / repo / token 都得填」等于劝退 —— 图片先进不了正文，
 * 用户也不知道该干嘛。所以退回本地内嵌：图先能看，同时在提示里说清楚为什么。
 *
 * 只对「配置缺失」这种情况兜底。配置齐全但请求失败（token 过期、网络不通）
 * 必须如实报错，不能悄悄降级成 base64 —— 那会让用户以为图传上去了。
 */
export function resolveUploadSettings(s: UploadSettings): { settings: UploadSettings; reason: string } {
  if (s.uploader === "github" && !(s.github.token.trim() && s.github.owner.trim() && s.github.repo.trim())) {
    return {
      settings: { ...s, uploader: "base64" },
      reason: "GitHub 图床还没配好（缺 token / owner / repo），这次先用本地内嵌",
    };
  }
  if (s.uploader === "custom" && !s.custom.url.trim()) {
    return {
      settings: { ...s, uploader: "base64" },
      reason: "自定义接口还没填地址，这次先用本地内嵌",
    };
  }
  return { settings: s, reason: "" };
}

/** 1×1 的透明 PNG，用来做真实上传自检 */
const TEST_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function testImage(): Blob {
  const bin = atob(TEST_PNG);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}

export interface TestResult {
  ok: boolean;
  message: string;
  url?: string;
}

/**
 * 图床自检。
 *
 * GitHub 走「只读检查」——能读到仓库且 permissions.push 为 true 就够了，
 * 不用往用户仓库里塞测试文件。
 * 其他接口没有标准探活方式，就直接传一张 1×1 的图，这是唯一可信的验证。
 */
export async function testUploader(settings: UploadSettings): Promise<TestResult> {
  try {
    if (settings.uploader === "github") {
      return { ok: true, message: await checkGithub(settings.github) };
    }
    if (settings.uploader === "base64") {
      const url = await blobToDataUrl(testImage());
      return {
        ok: true,
        message: `本地内嵌可用（示例 data URI 长度 ${url.length} 字符）。注意：公众号、知乎会丢掉这种图片，正式发文请换一个真图床。`,
      };
    }
    const name = "nice-editor-test.png";
    const url =
      settings.uploader === "custom"
        ? await uploadToCustom(testImage(), name, settings.custom)
        : await uploadToSmms(testImage(), name, settings.smms.token);
    return { ok: true, message: "上传成功，图床可用（测试图 nice-editor-test.png 可以删掉）", url };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** 从 DataTransfer / ClipboardEvent 里挑出图片文件 */
export function imageFilesFrom(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];
  if (dt.files?.length) {
    for (const f of Array.from(dt.files)) if (f.type.startsWith("image/")) out.push(f);
  }
  if (!out.length && dt.items?.length) {
    for (const item of Array.from(dt.items)) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
      const f = item.getAsFile();
      if (f) out.push(f);
    }
  }
  return out;
}

/** 弹系统文件选择框选图片（可多选） */
export function pickImageFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    // 用户取消时 change 不会触发，交给 GC —— 不 resolve 也不会有人等它
    input.click();
  });
}
