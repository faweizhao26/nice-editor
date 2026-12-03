import type { GithubConfig } from "./types";

/**
 * GitHub 仓库当图床：图片通过 Contents API 提交进仓库，再用 CDN 域名取图。
 *
 * 这是纯前端项目里最现实的一个「免费 + 可控」方案：
 *   - 不需要任何后端，浏览器直连 api.github.com（GitHub 的 CORS 是放开的）；
 *   - 图片进 git 历史，仓库即图库，随时能删能换；
 *   - 走 jsDelivr 取图（`cdn.jsdelivr.net/gh/…`）有全球 CDN 和浏览器缓存。
 *
 * 两个必须知道的坑：
 *   1. **token 存在浏览器 localStorage 里**。它是「只发给 api.github.com」的，
 *      但这个站点是公开的静态页，别把高权限 token 填进来 ——
 *      建议单独建一个仓库 + 只勾这一个仓库的 fine-grained token（Contents: Read and write）。
 *   2. **国内网络访问 raw.githubusercontent.com 很不稳定**，公众号文章里的图可能加载不出来。
 *      面向公众号写作时优先用 jsDelivr，或者干脆用自建图床（custom）。
 */

const API = "https://api.github.com";

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

/** 每段单独编码，但保留 `/` 作为路径分隔 */
function encodePath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
}

export function cleanDir(dir: string): string {
  return dir.replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
}

export function filePath(cfg: GithubConfig, name: string): string {
  const dir = cleanDir(cfg.dir);
  return dir ? `${dir}/${name}` : name;
}

/** 拼最终的图片地址 */
export function publicUrl(cfg: GithubConfig, path: string): string {
  const branch = cfg.branch || "main";
  const p = encodePath(path);
  switch (cfg.cdn) {
    case "raw":
      return `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${branch}/${p}`;
    case "custom":
      return `${(cfg.customCdn || "").replace(/\/+$/, "")}/${p}`;
    default:
      return `https://cdn.jsdelivr.net/gh/${cfg.owner}/${cfg.repo}@${branch}/${p}`;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => {
      const s = String(fr.result);
      const comma = s.indexOf(",");
      resolve(comma >= 0 ? s.slice(comma + 1) : s);
    };
    fr.onerror = () => reject(new Error("读取图片失败"));
    fr.readAsDataURL(blob);
  });
}

async function describeFailure(res: Response): Promise<string> {
  let detail = "";
  try {
    const j = (await res.json()) as { message?: string };
    detail = j.message ?? "";
  } catch {
    /* 不是 JSON 就算了 */
  }
  switch (res.status) {
    case 401:
      return "GitHub Token 无效或已过期（401），重新生成一个再填进来";
    case 403:
      return `GitHub 拒绝了这次上传（403）${detail ? `：${detail}` : ""}。Fine-grained token 需要 Contents: Read and write，classic token 需要 repo / public_repo 权限`;
    case 404:
      return "找不到仓库或分支（404）：检查 owner / repo / 分支名，也确认 token 有没有授权这个仓库";
    case 409:
      return "上传冲突（409），同一张图正在被重复提交，稍后重试即可";
    case 422:
      return `GitHub 返回 422${detail ? `：${detail}` : "（内容或分支不合法）"}`;
    default:
      return `GitHub 上传失败（HTTP ${res.status}）${detail ? `：${detail}` : ""}`;
  }
}

/** 上传一张图，返回可访问的图片地址 */
export async function uploadToGithub(blob: Blob, name: string, cfg: GithubConfig): Promise<string> {
  if (!cfg.token || !cfg.owner || !cfg.repo) {
    throw new Error("GitHub 图床还没配好：owner / repo / token 都得填");
  }
  const path = filePath(cfg, name);
  const api = `${API}/repos/${cfg.owner}/${cfg.repo}/contents/${encodePath(path)}`;
  const content = await blobToBase64(blob);
  const branch = cfg.branch || "main";

  const put = (sha?: string) =>
    fetch(api, {
      method: "PUT",
      headers: { ...headers(cfg.token), "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `upload: ${name}`,
        content,
        branch,
        ...(sha ? { sha } : {}),
      }),
    });

  let res = await put();

  /**
   * 文件名默认是内容哈希 —— 撞名意味着**字节完全一样**，属于重复上传。
   * GitHub 对已存在的文件要求带上旧的 sha 才能覆盖，所以这里补一次。
   */
  if (!res.ok && (res.status === 422 || res.status === 409)) {
    const existing = await fetch(`${api}?ref=${encodeURIComponent(branch)}`, {
      headers: headers(cfg.token),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ sha?: string }>) : null))
      .catch(() => null);
    if (existing?.sha) res = await put(existing.sha);
  }

  if (!res.ok) throw new Error(await describeFailure(res));
  return publicUrl(cfg, path);
}

/**
 * 连通性自检：不写任何文件，只确认 token 能读到这个仓库、而且有写权限。
 * 比「上传一张 1×1 测试图」干净 —— 不会往用户仓库里塞垃圾文件。
 */
export async function checkGithub(cfg: GithubConfig): Promise<string> {
  if (!cfg.token) throw new Error("先填 GitHub Token");
  if (!cfg.owner || !cfg.repo) throw new Error("先填 owner 和 repo");

  const res = await fetch(`${API}/repos/${cfg.owner}/${cfg.repo}`, { headers: headers(cfg.token) });
  if (!res.ok) throw new Error(await describeFailure(res));
  const repo = (await res.json()) as {
    full_name: string;
    private: boolean;
    default_branch: string;
    permissions?: { push?: boolean };
  };

  const branch = cfg.branch || "main";
  const br = await fetch(`${API}/repos/${cfg.owner}/${cfg.repo}/branches/${encodeURIComponent(branch)}`, {
    headers: headers(cfg.token),
  });
  if (!br.ok) {
    throw new Error(
      `仓库读到了（${repo.full_name}），但分支「${branch}」不存在（404）。默认分支是「${repo.default_branch}」`,
    );
  }

  const canPush = repo.permissions?.push;
  if (!canPush) {
    return `能读到 ${repo.full_name}，但**没有写权限**：这个 token 不能往仓库里提交文件`;
  }
  if (repo.private && cfg.cdn !== "custom") {
    return `连接正常：${repo.full_name}（私有），分支 ${branch}，有写权限。但私有仓库不能用 jsDelivr / raw 取图（拿到的地址在别人浏览器里打不开），公众号配图请换公开仓库或自定义域名`;
  }
  return `连接正常：${repo.full_name}${repo.private ? "（私有）" : ""}，分支 ${branch}，有写权限`;
}
