import type { CustomConfig } from "./types";

/**
 * 自定义图床：一个能收图片、返回图片地址的 HTTP 接口。
 *
 * 这个适配器是为了「不用改代码就能接上任意图床」：
 *   - PicGo-Server（`http://127.0.0.1:36677/upload`，字段名 files）
 *   - SM.MS / 其他公有 API（字段名 smfile / file，配 Authorization 头）
 *   - 自建的 `/api/upload`（字段名 file，返回 {"data":{"url":"…"}}）
 *   - 图床服务商提供的任意「上传接口」
 *
 * 为什么不内置阿里云 OSS / 腾讯云 COS：它们要在浏览器端直传就得把 AccessKey
 * 暴露在页面里，或者自己实现签名服务 —— 前者是安全事故，后者等于要有后端。
 * 需要这两家的话，用一个自己签名的中转接口（本适配器）更稳。
 */

/** 解析 JSON 文本，解析不了就返回 null（用户在输入框里手写配置，别让它抛异常） */
export function parseJsonObject(text: string, label: string): Record<string, string> {
  const trimmed = (text || "").trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error(`${label}不是合法的 JSON`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label}必须是一个 JSON 对象`);
  }
  return parsed as Record<string, string>;
}

/** 支持 `data.url` / `result.0` / `result[0]` 这几种写法 */
export function getByPath(obj: unknown, path: string): unknown {
  const parts = path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .map((p) => p.trim())
    .filter(Boolean);
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error("读取图片失败"));
    fr.readAsDataURL(blob);
  });
}

/** 从响应里把图片地址抠出来：先按 resultPath，再兜底猜常见字段和纯文本响应 */
function pickUrl(text: string, resultPath: string): string | null {
  const trimmed = text.trim();
  let json: unknown = null;
  try {
    json = JSON.parse(trimmed);
  } catch {
    /* 不是 JSON，可能直接返回了地址 */
  }

  if (json && resultPath) {
    const v = getByPath(json, resultPath);
    if (typeof v === "string" && v) return v;
  }
  if (json) {
    for (const p of ["data.url", "url", "result.0", "result.url", "data.0.url", "images", "image"]) {
      const v = getByPath(json, p);
      if (typeof v === "string" && /^https?:\/\//.test(v)) return v;
      if (Array.isArray(v) && typeof v[0] === "string") return v[0];
    }
  }
  if (/^https?:\/\/\S+$/.test(trimmed)) return trimmed;
  return null;
}

/** 把接口返回的错误信息尽量翻译成人话 */
function failureMessage(res: Response, text: string): string {
  let detail = text.trim().slice(0, 200);
  try {
    const j = JSON.parse(text) as { message?: string; msg?: string; error?: string };
    detail = j.message || j.msg || j.error || detail;
  } catch {
    /* 保持原文 */
  }
  if (res.status === 0) return "请求被浏览器拦下了：多半是接口没有开 CORS，或者页面是 https 而接口是 http";
  return `上传接口返回 HTTP ${res.status}${detail ? `：${detail}` : ""}`;
}

export async function uploadToCustom(blob: Blob, name: string, cfg: CustomConfig): Promise<string> {
  if (!cfg.url) throw new Error("还没填上传接口地址");

  const extraHeaders = parseJsonObject(cfg.headers, "请求头");
  const headers: Record<string, string> = { ...extraHeaders };
  let body: BodyInit;

  if (cfg.mode === "picgo") {
    // PicGo-Server 的老协议：POST JSON { list: [...] }，base64 data URL 也认
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ list: [await blobToDataUrl(blob)] });
  } else {
    // 交给浏览器自己设 multipart 的 boundary，别手动写 Content-Type
    delete headers["Content-Type"];
    delete headers["content-type"];
    const fd = new FormData();
    fd.append(cfg.field?.trim() || "file", blob, name);
    body = fd;
  }

  const res = await fetch(cfg.url, { method: "POST", headers, body });
  const text = await res.text();

  /**
   * 注意：很多图床出错时也返回 200，靠 body 里的 success:false 表示失败。
   * 所以这里先尝试取地址，取不到再报错 —— 而不是只看状态码。
   */
  const url = pickUrl(text, cfg.resultPath);
  if (url) return url;
  throw new Error(failureMessage(res, text));
}
