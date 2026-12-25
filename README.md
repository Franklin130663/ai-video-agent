# AI-system 练习仓库

这是一个用于熟悉 Git 基本工作流的练习项目。

## 目的

- 练习 `git init` / `add` / `commit` / `log` / `status` 等基础命令
- 熟悉"工作区 → 暂存区 → 提交"的三段式流程
- 养成提交前检查变更内容的习惯

## 目录约定

| 位置 | 用途 |
| --- | --- |
| `README.md` | 项目说明 |
| `.gitignore` | 排除密钥、缓存与大文件 |
| `docs/` | 练习笔记与命令备忘 |

## 注意事项

- 本仓库仅用于练习，不存放任何真实密钥或凭据
- 提交前用 `git status` 和 `git diff --staged` 确认将要提交的内容

## auto-video 应用

本仓库同时包含短视频自动生成应用，入口与完整说明见 [auto-video/README.md](auto-video/README.md)。

- CLI 入口：`auto-video/run-pipeline.mjs`（本地模式已跑通，成片在 `auto-video/projects/minimal-sample/final/minimal-sample.mp4`）。
- 路径兜底：ffmpeg / ffprobe 默认 `E:\AI-system\bin\ffmpeg.exe`、`ffprobe.exe`；渲染浏览器默认 `C:\Program Files\Google\Chrome\Application\chrome.exe`（可用 `AUTO_VIDEO_FFMPEG` / `AUTO_VIDEO_FFPROBE` / `AUTO_VIDEO_BROWSER` 覆盖）。详见 `auto-video/src/config.mjs` 与 `auto-video/README.md`。
- 已知限制：本地 Web 工作台尚未完成（缺 `public/app.js`）；HappyWan 仅保留占位与 403 `API-Key restrictions` 说明，不实际调用；未配置可用百炼 Key，远程适配器未联调。
