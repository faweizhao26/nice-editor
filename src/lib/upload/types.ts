/**
 * 图床（图片上传）的配置与数据模型。
 *
 * 这是一个**纯前端**项目（静态导出到 GitHub Pages，没有后端），所以「图床」
 * 只能是「浏览器直接调第三方的上传 API」：
 *
 *   - base64  把图片转成 data URI 塞进 Markdown。零配置、离线可用，
 *             但公众号/知乎会丢掉 data URI 图片，只适合自用预览和导出的 HTML。
 *   - github  用 GitHub Contents API 把图片提交进仓库，再走 jsDelivr / raw 取图。
 *             免费、可控，代价是图片进了 git 历史。
 *   - custom  任意 HTTP 接口（PicGo-Server、自建 API、SM.MS 这类都能用）。
 *   - smms    SM.MS 官方 API，注册拿 token 即用。
 *
 * 所有配置（含 token）只存在**本机浏览器的 localStorage** 里，除了目标图床的
 * API 之外不会被发到任何地方 —— 这个站点本身没有服务器可以收。
 */

export type UploaderId = "base64" | "github" | "custom" | "smms";

/** 上传后文件名的生成策略 */
export type NameMode = "hash" | "date" | "origin";

export interface GithubConfig {
  /** Personal Access Token。classic 需要 repo（公开仓库 public_repo），fine-grained 需要 Contents: Read and write */
  token: string;
  owner: string;
  repo: string;
  branch: string;
  /** 仓库内的目录，留空表示放在根目录 */
  dir: string;
  /** 取图地址用哪个域名 */
  cdn: "jsdelivr" | "raw" | "custom";
  /** cdn = custom 时的前缀，如 https://img.example.com */
  customCdn: string;
}

export interface CustomConfig {
  /** 上传接口地址 */
  url: string;
  /**
   * multipart：FormData 表单（PicGo-Server ≥2.4、SM.MS、多数自建接口）
   * picgo：PicGo-Server 的老协议，POST JSON `{ list: ["data:image/..."] }`
   */
  mode: "multipart" | "picgo";
  /** multipart 的字段名：PicGo 用 files，SM.MS 用 smfile，多数自建用 file */
  field: string;
  /** 额外请求头，JSON 文本，如 {"Authorization": "Bearer xxx"} */
  headers: string;
  /** 从返回 JSON 里取图片地址的路径，如 data.url / result.0 / url */
  resultPath: string;
}

export interface SmmsConfig {
  /** SM.MS 的 API token（https://sm.ms/home/apitoken）。留空则匿名上传，很容易被限流 */
  token: string;
}

export interface UploadSettings {
  uploader: UploaderId;
  /** 粘贴 / 拖拽图片时自动上传（关闭时只提示，不动正文） */
  autoUpload: boolean;
  /** 上传前压缩：等比缩到 maxWidth 再重新编码，能省一大半流量 */
  compress: boolean;
  /** 压缩后的最大宽度（px），超过才缩 */
  maxWidth: number;
  /** JPEG 质量，0.5 ~ 1 */
  quality: number;
  /** Markdown 的 alt 用原文件名，否则统一写「图片」 */
  altFromName: boolean;
  /** 上传后文件名的生成策略（base64 之外都适用） */
  nameMode: NameMode;
  github: GithubConfig;
  custom: CustomConfig;
  smms: SmmsConfig;
}

/** 一次成功上传的记录，存在本地，方便回头找地址 */
export interface UploadRecord {
  id: string;
  url: string;
  name: string;
  /** 实际上传的字节数（压缩后） */
  size: number;
  uploader: UploaderId;
  ts: number;
}
