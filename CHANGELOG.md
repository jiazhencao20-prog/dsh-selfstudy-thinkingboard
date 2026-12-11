# Changelog

## 0.2.23
- 新增每日自动备份：宿主启动时先做一次，之后每 30 分钟检查一次；同一天只保留 **一个文件**，内容按小时刷新覆盖（`backup/daily/daily-YYYY-MM-DD.json`），只留最近 14 天。整份备份就是导出用的那份 payload（笔记 + 文件夹 + 图片/录音 base64），可直接拿去「导入数据」恢复。
- 备份写盘同样是「写 .tmp 再 rename」，中途断电不会留下半个文件；备份失败只写控制台警告，不影响正常书写。
- 新增 `POST /api/handwriting-notebook/backup`（立即备份，强制刷新当天文件）。
- 平板端会顺手把当天备份镜像到鸿蒙公共目录（`Docs` / `Documents` / `Download` 下的「思考本备份」文件夹），让文件管理里能直接看到；写不进去就只在沙箱里，并在返回值里报原因。
- 笔记库工具栏新增「备份」按钮：点一下立即备份，toast 直接显示笔记篇数、体积和落盘路径（成功落到文件管理就显示公共路径）。

## 0.2.22
- 撤回手势修好（之前「要等一会儿再双击才成功」的真因）：掌压抑制原来是「笔落笔后 1.2 秒内的手指触摸直接丢弃」，现在只拦拖动/缩放，短促轻点放行，窗口 1.2s → 400ms。
- 双击判定放宽：间隔 320ms → 380ms，落点半径 28px → 36px。
- 笔尖连点两下也能撤销：识别为轻点后不吃墨（两个墨点一并清掉），直接回退一笔真实笔画。
- 自动保存放缓：停笔防抖 800ms → 2s；连续书写节流 5s → 15s；切笔记/新建/关页面仍立即保存。
## 0.2.21
- 包名统一为 `@local/handwriting-notebook`（`package.json`、`cordis.patch.yml`、客户端 id 三处一致）。原因：DSHM 的 profile 里残留着一条旧启动条目 `name: @local/handwriting-notebook`，卸载不会清掉它；把包名对齐后，pnpm 会把包装到 `node_modules/@local/handwriting-notebook`，这条旧条目就能正常解析激活，不会再报 `Cannot find package '@local/handwriting-notebook'`。

## 0.2.20
- 修「从 GitHub 装到别的机器上导入失败」：`cordis.patch.yml` 里的插件名原为本地软链名 `@local/handwriting-notebook`，远程装成 `dsh-handwriting-notebook` 后解析不到（`Cannot find package '@local/handwriting-notebook'`）。现包名、cordis 条目名、客户端 id 三处统一为 `dsh-handwriting-notebook`。

## 0.2.19
- 新增插件内「AI 设置」面板（顶栏齿轮）：填 GLM Key、整理模型、问答模型、接口地址，由宿主写进 `config.json`。端侧（DSHM）没有文件系统入口，这是唯一能配 Key 的地方。
- 新端点 `POST /api/handwriting-notebook/ai/config`：只接受非空字段（空 = 不改），`clearApiKey: true` 可清除；`GET /ai/status` 增加 `keyHint`（只回显后四位）。
- Key 不回显、不落日志；保存后面板关闭并刷新「AI 整理」按钮状态。
- 新增 `scripts/check-ai-config.mjs`：写 Key、只改模型（Key 保留）、空提交、清 Key、不回显，5 组断言。

## 0.2.18
- 平板/手机手势补齐：**单指双击撤销、单指三击重做**（此前只有「双指/三指双击，且要连做两轮」，实际用不出来）。连击按 320ms 窗口 + 28px 落点聚集判断，平移/缩放拖拽不会误判。
- 手势只在「仅笔」模式下生效，手指书写模式下的点按保持是笔画，不会误撤销。
- 触屏工具目标 32 → 40px（`@media (pointer:coarse)`），顶栏 50 → 54px，触屏下隐藏纸张栏，减少误触。
- 手势回调带动作名（`undo`/`redo`），toast 区分单指/双指/三指来源。
- 保留笔优先与手掌抑制：笔落笔后 1200ms 内的手指触摸不计为点击。

## 0.2.17
- 问答省 token：会话轮数 4 → 2（第 3 轮起重建会话，避免历史画布截图反复重发）；`historyDigest` 6 条×300 字 → 3 条×120 字。
- 画布截图长边 1024 → 768（单图 token 1024 → 784），JPEG 质量 0.82 → 0.7；`highRes` 路线仍是 1600/PNG。
- 问答提示词去重：whole/selection/proactive/composer 各压缩 20–40 字，`noTools` 33 → 22 字；长度规则只在 prompt 里保留一份。
- 整理提示词 87 → 68 字；`max_tokens` 1024 → 320（思考型模型退回时用 2048）；转写进参上限 8000 → 1200 字，防误传整篇笔记。
- 实测一次整理：`in=152 out=54`，1.0 秒，输出仍是「1 标题 + 3–6 行」。
- 429 自动退避：免费档高峰期撞限流时等 2 秒自动重试一次，仍失败才提示「等 10 秒再点」。
- 前端整理请求加 45 秒硬超时（`AbortController`），超时提示「已取消」；重复点击不再静默 return，而是提示「上一条还在整理」。

## 0.2.16
- 修「AI 整理返回空内容」：整理链路改用 `ai.organizeModel`（默认 `glm-4.5-flash`），不再复用主模型；`model` / `HW_AI_MODEL` 只影响笔记问答。
- 请求带 `thinking:{type:"disabled"}`；遇到「始终思考」模型返回 1210 时自动退回默认思考并把 `max_tokens` 由 1024 提到 2048。
- 超时 12s → 20s；`finish_reason=length` 单独报 `TRUNCATED`（附 reasoning token 数），不再混成 `EMPTY`。
- 小模型把结果写成一整段时按句切回多行；仍不足 2 行报 `FORMAT`，前端给出中文提示而不是静默失败。
- 新增 `scripts/check-ai-organize.mjs`：覆盖正常、1210 重试、TRUNCATED、BAD_KEY、NO_KEY、单段切行、FORMAT 七种情况。

## 0.2.15
- AI 整理改为宿主直连 GLM：读 `$DSH_HOME/handwriting-notebook/config.json`，支持 `HW_GLM_API_KEY` / `HW_AI_MODEL` / `HW_AI_BASE_URL`；不再创建 DSH 会话，不发送工具或图片。
- 录音操作拆成「原话写入」和「AI 整理」；AI 失败只提示中文原因，不写画布、不静默兜底。
- 新增 `/api/handwriting-notebook/ai/organize` 与 `/ai/status`，12 秒超时，每次调用记录输入/输出 token。

## 0.2.14
- Add recording action 「整理成要点、写入画布」; gray with a transcribe-first hint when the recording has no transcript.
- Organize request sends only the transcript text: fixed 1-title + 3–6-line prompt, no canvas image, no images.
- Write title at 1.2× size plus one block per line, 40px below current content bounds, left aligned, 8px gaps, one undo step.
- Append 「（整理这段录音）」 and the organized text to the conversation before writing.
- AI unavailable or empty output: split the original transcript by sentence and toast 「已按原话写入」.
- Notebook preset now denies every global tool visible at agent creation, so the request carries no tools; standard/minimal unaffected.

## 0.2.13
- Add `presets/notebook.patch.yml`: persona-only zero-tool agent preset (`notebook`, order 4).
- Load presets via array `dsh.bundle.patch`; fallback documented for array-incompatible loaders.
- Default preset `notebook`; fallback order notebook → minimal → standard; persist actual preset and fallback reason.
- Show gray `预设 notebook · 0 工具`; orange warning when fallback or if notebook still calls tools.
- Persist assistant `meta.preset/tools`; add isolation warning.

## 0.2.12
- AI timeout: 300s soft notice, 900s hard stop; no silent 180s unsubscribe.
- Default image long edge 1024 JPEG (no upscale); high-res resend at 1600 PNG.
- Assistant meta persisted/displayed: elapsed, steps, input/output/cache tokens.
- Minimal agent preset + explicit no-tools/no-search/no-crop prompt; session rotation after 4 turns with digest.
- Image metrics logged: pixels, KB, estimated image tokens.

## 0.2.11
- Fix: desktop ASR defaults to local fish-ears again; `none` only for explicit disable or mobile without bridge.
- Add `HW_ASR_BACKEND=hms|fish-ears|none`; keep `HW_ASR_FALLBACK=1` as fish-ears alias.
- Map fish-ears connection failures to `本机 ASR 3 秒未响应`.
- Add pack-time version assertion.

## 0.2.10
- Activity heatmap from host timestamps.
- One-click recording context in AI composer.

## 0.2.9
- Internal version, not packaged.
