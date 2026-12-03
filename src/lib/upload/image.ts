import type { NameMode, UploadSettings } from "./types";

/**
 * 图片预处理：解码 → 等比缩放 → 重新编码 → 起个不会撞车的文件名。
 *
 * 为什么一定要压缩：手机截图动辄 2~4MB，一篇图文混排的文章轻松几十 MB。
 * 公众号单张图片上限是 10MB，而且读者在移动网络下加载会很慢。
 * 缩到 1600px 宽 + JPEG 0.85 之后，普通配图通常只剩 150~300KB，肉眼几乎看不出差别。
 */

/** 不需要（也不该）重新编码的格式：GIF 会丢动画，SVG 是矢量 */
const PASSTHROUGH = ["image/gif", "image/svg+xml"];

export function formatBytes(n: number): string {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function extFromType(type: string): string {
  switch (type) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    case "image/svg+xml":
      return "svg";
    case "image/avif":
      return "avif";
    default:
      return "png";
  }
}

/** 从原始文件名里取扩展名，取不到就按 MIME 猜 */
function extOf(file: File): string {
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(file.name)?.[1]?.toLowerCase();
  if (fromName) return fromName === "jpeg" ? "jpg" : fromName;
  return extFromType(file.type);
}

/**
 * 用**压缩后**的 blob 决定扩展名。
 *
 * 压缩会把 PNG 转成 JPEG（见 `compressImage`），如果还按原文件名给 `.png`，
 * 图床上就会躺着一个「扩展名是 png、内容是 jpeg」的文件 ——
 * 静态托管会按扩展名回 `Content-Type: image/png`，能不能显示全看浏览器愿不愿意猜。
 */
function extOfResult(file: File, blob: Blob): string {
  if (blob.type && blob.type !== file.type) return extFromType(blob.type);
  return extOf(file);
}

/**
 * 内容哈希（SHA-256 前 12 位）当文件名。
 *
 * 好处：同一张图重复上传不会产生第二份文件，天然去重；
 * 坏处：文件名看不出内容 —— 但 Markdown 里有 alt 和上下文，影响不大。
 *
 * `crypto.subtle` 只在安全上下文（https / localhost）可用，本地用 file:// 打开
 * 时会拿不到，所以兜底成一个随机串，而不是让上传直接失败。
 */
async function contentHash(blob: Blob): Promise<string> {
  try {
    const buf = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .slice(0, 6)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 原始文件名清理：去掉路径、空格和特殊字符，避免 URL / git 里出现怪东西 */
function safeOriginal(name: string, ext: string): string {
  const base = name
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "image"}.${ext}`;
}

async function makeName(mode: NameMode, file: File, blob: Blob): Promise<string> {
  const ext = extOfResult(file, blob);
  if (mode === "origin") return safeOriginal(file.name, ext);
  if (mode === "date") return `${stamp()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  return `${await contentHash(blob)}.${ext}`;
}

type Decoded = ImageBitmap | HTMLImageElement;

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      /* 某些浏览器对 SVG / 异常文件会失败，退回 <img> */
    }
  }
  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("图片解码失败，可能不是有效的图片文件"));
    };
    img.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("图片编码失败"))),
      type,
      quality,
    );
  });
}

/**
 * 压缩并返回新的 Blob。
 *
 * 输出格式：PNG 保持 PNG（截图、带透明通道的图重新编成 JPEG 会出现难看的黑底），
 * 其余一律转 JPEG。GIF / SVG 原样返回。
 *
 * ⚠️ 实测过的坑：**PNG 重编码不一定会变小**。一张照片存成的 PNG，缩到 1600px
 * 再编回 PNG，体积可能是原图的 1.4 倍（1.69MB → 2.33MB）—— PNG 是无损格式，
 * 照片这种「像素多、颜色杂」的内容它压不动。所以这里有三道闸：
 *   1. 编出来比原图小 → 用编出来的；
 *   2. 变大了且原图是 PNG → 铺白底再编一次 JPEG，小就用它（透明区域会被合成到白底上，
 *      和公众号自己的行为一致）；
 *   3. 还是不小 → 老老实实用原图。
 * 换句话说：**这个函数永远不会让图片变大**。
 */
export async function compressImage(file: File, maxWidth: number, quality: number): Promise<Blob> {
  if (PASSTHROUGH.includes(file.type)) return file;

  const src = await decode(file);
  const w = src.width;
  const h = src.height;
  if (!w || !h) return file;

  const scale = Math.min(1, maxWidth / w);
  // 本来就不大、也不需要缩的图，重编码只会掉画质，直接放过
  if (scale === 1 && file.size < 300 * 1024) return file;

  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;

  // JPEG 没有透明通道，先铺白底，否则透明区域会变成黑色
  const keepPng = file.type === "image/png";
  if (!keepPng) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
  }
  ctx.drawImage(src as CanvasImageSource, 0, 0, outW, outH);
  if ("close" in src && typeof src.close === "function") src.close();

  let out: Blob;
  try {
    out = await toBlob(canvas, keepPng ? "image/png" : "image/jpeg", quality);
  } catch {
    return file;
  }
  if (out.size < file.size) return out;

  if (keepPng) {
    // destination-over：把白底垫在已经画好的内容**下面**，不会盖住图
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.globalCompositeOperation = "source-over";
    try {
      const jpeg = await toBlob(canvas, "image/jpeg", quality);
      if (jpeg.size < file.size) return jpeg;
    } catch {
      /* 编不出来就用原图 */
    }
  }
  return file;
}

export interface Prepared {
  blob: Blob;
  name: string;
  /** 压缩前的原始大小 */
  originalSize: number;
  /** 压缩后的实际大小 */
  size: number;
  /** 是否真的压缩了 */
  compressed: boolean;
}

/** 按当前设置把 File 处理成「可以直接上传的 blob + 文件名」 */
export async function prepareImage(file: File, s: UploadSettings): Promise<Prepared> {
  let blob: Blob = file;
  if (s.compress) {
    try {
      blob = await compressImage(file, s.maxWidth, s.quality);
    } catch {
      /* 压缩失败就用原图，不能因为压缩把上传搞挂 */
      blob = file;
    }
  }
  const name = await makeName(s.nameMode, file, blob);
  return {
    blob,
    name,
    originalSize: file.size,
    size: blob.size,
    compressed: blob !== file,
  };
}

export { extFromType, extOf };
