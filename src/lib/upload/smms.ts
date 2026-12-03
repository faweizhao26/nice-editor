/**
 * SM.MS 官方 API（https://sm.ms/api/v2/upload）。
 *
 * 接口很简单：multipart 表单、字段名 `smfile`、`Authorization` 直接放 token
 * （**不带 Bearer**）。返回 `{"success":true,"data":{"url":"…"}}`。
 *
 * 两个坑：
 *   1. 不带 token 也能匿名上传，但限流非常紧，写文章时基本不可用，建议注册拿 token；
 *   2. 同一张图重复上传时它**不返回成功**，而是把已存在的地址放在 `images` 字段里
 *      （`{"success":false,"message":"Image already exists","images":"https://…"}`）。
 *      这其实是好事（天然去重），但必须当成成功处理，否则用户会以为上传失败。
 */

const ENDPOINT = "https://sm.ms/api/v2/upload";

interface SmmsResponse {
  success?: boolean;
  message?: string;
  data?: { url?: string; delete?: string };
  images?: string | string[];
}

export async function uploadToSmms(blob: Blob, name: string, token: string): Promise<string> {
  const fd = new FormData();
  fd.append("smfile", blob, name);

  const headers: Record<string, string> = {};
  const t = token.trim();
  if (t) headers.Authorization = t;

  let res: Response;
  try {
    res = await fetch(ENDPOINT, { method: "POST", headers, body: fd });
  } catch {
    throw new Error("连不上 sm.ms：可能是网络不通，或者浏览器拦截了跨域请求（CORS）");
  }

  const json = (await res.json().catch(() => null)) as SmmsResponse | null;

  if (json?.success && json.data?.url) return json.data.url;

  // 重复上传：地址在 images 里（可能是字符串，也可能是数组）
  const existed = typeof json?.images === "string" ? json.images : json?.images?.[0];
  if (existed) return existed;

  if (json?.message) throw new Error(`SM.MS：${json.message}`);
  throw new Error(`SM.MS 上传失败（HTTP ${res.status}）`);
}
