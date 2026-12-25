# 安全规范（密钥、日志与交付物）

## 1. 唯一密钥：只引用变量名

- 变量名：`DASHSCOPE_API_KEY`。用户说明位置：`E:\AI-system\.env`；HappyWan 生成脚本默认读 `.env.txt`，可用 `--env-file` / `HAPPYWAN_ENV_FILE` 传**路径**（不是值）。
- **任何输出渠道都不得出现明文或片段**：包括对话回复、`thinking`/说明文字、命令行（key 不能作为参数→会进进程列表/回显）、stdout/stderr 重定向日志、脚本源码、skill 文档、模板、交付说明、验收清单、JSON 报告、截图、子代理提示词。
- 不搜索、不猜测、不硬编码 key；不要写"前几位是…"这种提示。文档一律写变量名或占位符 `<从 .env 内部读取>`。
- 不要 `Get-Content .env` / `cat .env` / `type .env.txt` 后直接输出；需要确认存在性时只输出"已加载 / 缺失"。

## 2. 正确的读取方式

- **HappyWan 脚本**：`scripts/happywan_generate.py` 优先用环境变量，否则在内部解析 `.env.txt`（或 `--env-file` / `HAPPYWAN_ENV_FILE`）；不打印、不写日志、不进 URL/命令行参数；错误只保留 `code/message/request_id`；缺 key 立即退出码 2、不发请求。`scripts/happywan_probe.py` 同样内部读取，只打印白名单字段。
- **验收扫描**：`scripts/verify_delivery.mjs` 内部从 `.env` / `.env.txt` / 环境变量装载待检值，只输出"已加载 N 个待检值（不显示）""扫描 N 文件 M MiB 无命中"或命中的文件路径；**绝不输出密钥内容或片段**。扫描按完整密钥值匹配，片段泄漏无法由它证明，仍需遵守第 1 条。
- **自己写脚本**：从 `process.env.DASHSCOPE_API_KEY` 或内部读文件；错误信息先做替换/脱敏；不要把整个请求头/响应体 dump 出来（响应可能回显 Authorization 或带签名 URL）。

## 3. 各环节检查点

| 环节 | 要求 |
| --- | --- |
| 写脚本/文档 | 只出现变量名；示例用 `<从 .env 读取>`；检查 diff 再提交 |
| 运行命令 | 不在命令行参数里传 key；不 `echo $env:DASHSCOPE_API_KEY`；不开 `set -x`/verbose 网络日志 |
| 保存日志 | 只保存脚本 stdout（已是脱敏字段）；不要把调试用的原始 HTTP 请求/响应落盘 |
| 生成素材 | 输出到 `output/happywan/`，状态写 `state.json`，只记本地路径/任务 ID/ffprobe，不记 key |
| 交付 | 跑 `verify_delivery.mjs`（默认扫描开启），把 `security.*` 结果写进验收清单；扫描范围外的目录（见脚本 SKIP）人工确认不含密钥 |
| 分享 | 交付物只含成片/预览/总览图/文档/工程；不要把 `.env`、`.env.txt`、调试日志打包给用户以外的人 |

## 4. 泄漏应急处置

1. **立即停止**把疑似内容继续输出/复制；不要在对话里复述命中内容。
2. 定位泄漏载体（文件路径、日志、文档、脚本）；删除或改成占位符；若已进入 shell history/聊天记录，视为已暴露。
3. 通知用户轮换 key（只有用户能操作控制台）；本 skill 不尝试使用旧 key 验证。
4. 修复后重跑 `verify_delivery.mjs` 与人工检查，并把事件与修复写入进度记录；在用户确认前不继续做后续工作。

## 5. 其他敏感信息

- 除 `DASHSCOPE_API_KEY` 外，还可能存在平台账号/业务空间 ID（`HAPPYWAN_WORKSPACE_ID` 等）：文档可用占位符，不把真实账号配置写进 skill；交付说明只写"业务空间专属域名已验证"。
- 调研引用他人内容要注明来源；真实人物/品牌图只用有来源的占位卡或原创图形，不伪造截图/界面/真人照片。
- 素材版权：优先本地确定性合成 BGM/SFX 与原创图形；表情包/歌曲/比赛画面若未授权，改为原创示意或加注来源的占位卡。
