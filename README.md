# 思考本 · handwriting-notebook（DSH 插件）

给 DeepSeek Harness 用的手写思考本：无限画布、笔记库、录音转写、AI 整理、右侧对话。

## 安装

```bash
# 桌面端
dsh plugin add github:jiazhencao20-prog/dsh-selfstudy-thinkingboard
```

插件页里也可以直接粘贴仓库地址安装。装完重启 DSH，新建会话就能看到「思考本」。

## 配置（录音 AI 整理）

`$DSH_HOME/handwriting-notebook/config.json`：

```json
{
  "ai": {
    "provider": "glm",
    "baseUrl": "https://open.bigmodel.cn/api/paas/v4",
    "model": "glm-4.7-flash",
    "organizeModel": "glm-4.7-flash",
    "apiKey": "你的 Key"
  }
}
```

`organizeModel` 只给「AI 整理」用，`glm-4.7-flash` 免费，撞限流会自动重试一次。

## 触屏 / 手写笔

- 手写笔书写；手指平移、双指缩放
- **单指双击撤销、单指三击重做**（仅「仅笔」模式下）；也支持双指双击撤销、三指双击重做
- 触屏工具按钮 40px，笔落笔后 1.2 秒内的触摸不计为点击（手掌抑制）

---
# 思考本 · AI 手写思考空间

一个 DSH 插件：打开就是一张纸，随手写、随手圈、随手问 AI。没有标题弹窗，没有模板选择，没有项目向导。

- 左侧：系统区、文件夹、搜索（可收起）
- 中间：无限画布，钢笔 / 圆珠笔 / 荧光笔 / 橡皮 / 套索 / 文字 / 平移
- 右侧：与当前笔记绑定的 DSH 对话（可收起）
- 全屏手写模式；平板横屏、竖屏都可用

原始笔迹、文字、图片、AI 对话分别存储；AI 默认只读取你主动提交的画布，不会改你的原始内容。

---

## 1. 安装

### 环境

- 已安装并可运行的 DSH（桌面版或 Web 版均可）
- DSH 版本需支持 `main` 面板插槽、`ctx.sessions` 与 `fileUpload` 会话 API（本项目在 DSH 0.2.x 上开发和验证）
- 插件目录：`<repo>/handwriting-notebook`

### 方式 A：插件管理器安装（推荐）

在 DSH 中打开插件管理，选择“从本地目录安装”，指向：

```
D:\dsh-work\chajian\handwriting-notebook
```

安装后重启 DSH。左侧栏会出现“思考本”，主区域会直接打开笔记本。

### 方式 B：手动加入 profile

以桌面 profile 为例（Windows）：

```text
C:\Users\<你>\.dsh\profiles\desktop\package.json
```

加入依赖：

```json
{
  "dependencies": {
    "@local/handwriting-notebook": "link:D:/dsh-work/chajian/handwriting-notebook"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@local/handwriting-notebook"
      ]
    }
  }
}
```

然后在 profile 目录执行安装，并重启 DSH：

```bash
cd ~/.dsh/profiles/desktop
pnpm install
```

macOS / Linux 把 `link:` 路径换成实际绝对路径即可。

### 鸿蒙 / DSHM

DSHM 是 ArkUI 外壳 + ArkWeb 加载官方 DSH Web UI，插件仍然运行在同一个 Web 前端里。因此不需要另做一套鸿蒙 UI：

1. 在 DSHM 使用的 profile 中按上面的方式加入本插件；
2. 重启 DSHM；
3. 打开“思考本”即可。

DSHM 的 profile 目录、文件选择器桥接和端口由移植版决定。请先确认该版本的实际 profile 路径，不要直接把桌面版目录整个覆盖过去。

### 录音转写：DSHM 原生 / 桌面小耳朵

录音本身不依赖转写。停止录音只会保存音频；点录音条目右侧的「转写」后，插件才把音频转成 16 kHz 单声道 WAV，交给同一个 DSH 进程的 `/api/handwriting-notebook/asr`，由 Host 自动选后端：`HW_ASR_BACKEND=hms|fish-ears|none` 可强制；`HW_ASR_FALLBACK=1` 等同于强制本机小耳朵。

- **DSHM（平板）**：Host 检测到 `$DSH_HOME/speech-to-text/hms-bridge` 时，把 WAV 写入 DSHM 自带的原生 CoreSpeechKit 识别队列，等原生结果返回。不需要小耳朵，也不需要访问 `127.0.0.1:8771`。需要 DSHM 版本已包含 `HmsSpeechBridge`；目前系统只提供普通话 `zh-CN`，粤语识别不了。转写耗时大致与录音时长相当，录音先保存，转写后补上。
- **桌面**：没有原生队列时，Host 转发给本机 `dsh-fish-ears`。安装后选 **low / Paraformer 小**（约 82 MB），填好 `ffmpeg.exe` 绝对路径，打开本机接口，默认 `127.0.0.1:8771`。用 `ears_status` 或 `http://127.0.0.1:8771/health` 确认在听。

默认走同源 Host 代理，平板上（包括通过 DSH Mobile 连到电脑的浏览器）不需要任何配置，也不会去访问平板自己的 `127.0.0.1`。只有在想让浏览器**直接**访问别的机器/端口时才覆盖地址（DSHM 沙箱里通常不通，正常不要设）：

```js
localStorage.setItem('dsh.hw.asr', 'http://192.168.1.10:8771')
```

清掉则回到同源代理。服务不可用时录音照常保存，转写留空，可手动补写。桌面端想要粤语，可把 fish-ears 切到 **mid / SenseVoice**（约 228 MB，模型支持粤语）；DSHM 原生接口仍然只有普通话。

---

## 2. 使用

### 直接写

打开即创建/恢复最近一篇笔记。手写笔直接落笔，不需要先命名。

- **钢笔 / 圆珠笔**：压感控制粗细
- **荧光笔**：半透明叠加
- **橡皮**：划过即删除整条笔迹
- **套索**：圈住笔迹 / 文字 / 图片；在选区里拖动可移动；底部出现“与 AI 讨论 / 咨询 / 删除”
- **文字**：点画布输入，失焦或 Ctrl+Enter 提交
- **图片**：工具栏图片按钮，插入后随画布缩放
- **平移**：单指拖动；**双指**捏合缩放。缩放/平移时先移动已渲染的画面，松手后再重绘笔迹，避免拖动时反复重画全部内容
- **撤销 / 重做**：`Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z`（或 `Ctrl+Y`）；触屏上**单指双击撤销、单指三击重做**（0.2.18），也支持双指双击撤销 / 三指双击重做
- **仅笔模式**（默认）：手写笔写字，手指只用来平移/缩放；按钮显示“仅笔”。切换成“手指”后才允许手指书写。笔在写时手掌落下会被忽略；手掌先落在画布、随后笔尖落笔时，会取消手掌手势并立即开始书写，不会漏掉第一笔
- **录音与转写**：右上角顶栏的「录音」按钮开始/停止（不放在可横向滚动的底部工具栏里，避免平板上被挤出屏幕），单段上限 8 MB，最长 10 分钟。点录音名可重命名。停止后只保存录音；右侧录音条目点「转写」，浏览器才把录音解成 16 kHz 单声道 WAV，发给同一个 DSH 进程的 `/api/handwriting-notebook/asr`：DSHM 里走系统原生 CoreSpeechKit，桌面上转给本机 `dsh-fish-ears`，不经过 DSH AI。ArkWeb 若录成 `audio/mp4`，先尝试用 Web Audio 解成 16 kHz WAV 再转写；解不了则保留原录音并提示，不伪造结果。转写写在录音下方，可点「重新转写」覆盖，也可点文字手动修改；后端没开、超时或识别失败时录音照常保存，只是没有文字。DSHM 原生转写大致与录音时长相当，按钮会显示「转写中…」。右侧播放器自绘播放/暂停、时间、删除，不依赖原生 `<audio>` 控件
- 纸张：空白 / 横线 / 方格
- 右上角可切换全屏手写；系统拒绝 Fullscreen API 时自动切到铺满模式（`.hw-fs-fallback`），再次点退出

### 与 AI 讨论

右下是一个统一的 AI 输入框：直接写字，或点「+ 上下文」把材料加进来。

- **整张画布**：发送时把当前画布渲染成白底 PNG；最多加一张
- **当前选区**：先用手写套索圈一块，再点「+ 上下文 → 当前选区」。加入后选区会清空，可以接着圈第二块、第三块；最多 4 张
- **录音转写**：点 **新录音** 会直接开始录音；停后自动转写并把这段录音加入当前对话，不需要先去右侧列表找。已有录音也可点一条加入。发送时只把**转写文字**交给 AI，不传音频；最多 4 段
- 上下文会显示成可删除的标签；发送时和输入的文字一起组成一条消息，复用当前笔记的 DSH session
- **连续思考**：同一篇笔记最多复用 2 轮 DSH session（0.2.17 起；之前是 4 轮）；之后再提交会新建 session，但会把最近 3 条对话（每条 120 字）压成摘要带进新会话，避免历史图片和工具结果无限重读
- **超时**：软超时 300 秒只提示“仍在生成”，继续接收；硬超时 900 秒才停止接收，并明确标注“已停止接收、原任务可能还在后台”。不再 180 秒静默截断
- **图片**：默认长边 768 JPEG（q=0.7），不上采样，单图估算 588–784 token；气泡下“高清重发”用同一次上下文按长边 1600 PNG 重发。控制台会打印真实像素、KB 和估算 image tokens
- **回复元信息**：AI 气泡下显示耗时、步数、输入/输出/缓存 token，方便判断慢和贵在哪里
- **默认短回答**：提示词要求先交流、1–3 段约 300 字内；默认要求不调工具、不搜索、不裁剪放大图片。需要长答时用 `deep` 选项（界面暂不暴露）
- **零工具预设**：0.2.14 起默认用 `notebook` 预设（只有 persona，没有文件/终端/搜索/子代理/技能/计划工具）。预设管不到 Host 层注册的全局工具，所以插件还会在 notebook agent 作用域用 `tools.restrict` 把这些全局工具全部 deny；standard/minimal 不受影响。右侧顶部显示灰字 `预设 notebook · 0 工具`。`dsh.bundle.patch` 同时加载 `./cordis.patch.yml` 和 `./presets/notebook.patch.yml`；如果当前 DSH 版本不认数组写法，再把 `presets/notebook.patch.yml` 的 `- insert:` 那一段追加到当前 profile 的 `cordis.patch.yml`。
- **预设回退**：`notebook` 创建失败才依次回退 `minimal` → `standard`；回退时右侧显示橙字，说明“可能调用工具并产生额外费用”，并把实际 `ai.agentPreset`、请求的预设和回退原因写进笔记。`localStorage.setItem('dsh.hw.agentPreset','minimal')` 可临时切回 minimal；`does-not-exist` 可复现橙色回退提示。
- **隔离失效提示**：消息 `meta` 记 `preset` 和 `tools`；若 `preset=notebook` 但本轮出现 `tool/call`，气泡下会显示橙字“隔离失效：调用了 N 次工具”，控制台也 warn。
- **主动交流**：默认关闭。开启后，停笔约 18 秒且距上次主动发言超过 90 秒，才可能说一句；没有新笔迹不会持续打扰
- **插入画布**：AI 气泡下的按钮，把回复作为可编辑文字放到画布，不覆盖原笔迹
- **录音整理成要点**：录音条目有「原话写入」和「AI 整理」两个动作。前者只按句号/问号切句，不改写；后者只把这段转写文字发给宿主 `/api/handwriting-notebook/ai/organize`，由宿主直连 GLM，不创建 DSH 会话，不带画布、图片或工具。固定提示词整理成 1 个标题 + 3–6 行短句，写到当前内容下方 40px；标题 19.2px（比正文大 20%），每行一个文本块，块间距 8px，整组一次撤销。成功后对话流追加「（整理这段录音）」和结果；失败只提示中文原因，不写画布、不兜底。无转写时两个按钮置灰，点击提示先转写。
- **GLM 配置**：两种方式。① 顶栏**齿轮 → AI 设置**，直接填 Key / organizeModel / model / baseUrl（宿主写盘，界面只回显 Key 后四位）——平板（DSHM）上只能用这一种；② 手写 `$DSH_HOME/handwriting-notebook/config.json`：`{"ai":{"provider":"glm","baseUrl":"https://open.bigmodel.cn/api/paas/v4","model":"glm-4.7-flash","organizeModel":"glm-4.5-flash","apiKey":"..."}}`，也可用 `HW_GLM_API_KEY` / `HW_AI_MODEL` / `HW_AI_ORGANIZE_MODEL` / `HW_AI_BASE_URL` 覆盖。`model` 给笔记问答用，`organizeModel` 只给「AI 整理」用（默认 `glm-4.5-flash`，比主模型便宜）。没配 Key 时「AI 整理」置灰，点按只提示；不会回退到 DSH 会话。
- **为什么会「返回空内容」**：`glm-5.3-flash` 这类模型是「始终思考」的，`reasoning_content` 也吃 `max_tokens`。原来只给 512，思考就把额度烧完，`content` 为空且 `finish_reason=length`，前端只能看到「空内容」。0.2.16 起：整理链路改走 `organizeModel`、请求显式带 `thinking:{type:"disabled"}`（模型拒绝时自动退回默认思考并把预算翻倍到 2048）、超时 12s → 20s（429 自动退避 2 秒重试一次，前端另有 45 秒硬超时）；`finish_reason=length` 报 `TRUNCATED` 而不是含糊的 `EMPTY`；小模型写成一整段时按句切回多行，仍不成格式才报 `FORMAT`。

### 笔记与数据

- 左上角“思考本”标题右侧是收起按钮；收起后从顶栏左侧的“笔记列表”图标打开，不再有悬浮在画布边缘的把手
- 自动保存：停笔约 2 秒后落盘一次；连续书写时最多每 15 秒强制落盘一次；切笔记、新建、页面关闭前仍立即保存
- 左侧「活动」是近 140 天的真实写入/改动日历：每格是一天，颜色越深表示当天新建或改动的笔记越多；空白格也会显示浅色轨道。数据来自宿主笔记的 `createdAt/updatedAt`，不是前端造数；没有任何记录时显示空提示
- 标题默认取画布中第一段已插入文字；也可手动重命名，手动标题不会被自动覆盖
- 多层级文件夹：新建、重命名、删除（子项移到父级）、移动笔记
- 笔记只出现在一个位置：**系统区**（不属于任何文件夹）或某个**文件夹**；不再有“最近”重复列表
- 文件夹行上的 `+` 直接在该文件夹新建笔记；选中文件夹后，顶栏“新笔记/新文件夹”也会以它为父级；文件夹行会高亮显示当前新建位置
- 打开文件夹里的笔记会自动切到该文件夹上下文；点“系统区”可回到未分组
- 删除后会同时清理搜索结果与本地缓存，并重新读取宿主索引，避免留下点不开的残影
- 全文搜索（标题、文字、AI 对话、OCR 字段）
- 导出 / 导入整个工作区 JSON（含笔迹、图片、对话）；导出用同源 fetch 生成 Blob 下载，不依赖 `window.open`
- 自动备份（0.2.23 起）：宿主启动时备份一次，之后每 30 分钟检查；同一天只留一个文件、按小时刷新覆盖，保留最近 14 天，路径 `/handwriting-notebook/backup/daily/daily-YYYY-MM-DD.json`。工具栏「备份」按钮可随时立刻备份，toast 会显示篇数、体积与落盘路径
- AI 不可用或断网时，书写和本地缓存不受影响；同步失败会显示“离线”

### 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 撤销 | `Ctrl/Cmd + Z` |
| 重做 | `Ctrl/Cmd + Shift + Z` 或 `Ctrl + Y` |
| 单指双击（触屏/笔尖） | 撤销（0.2.22 起笔尖连点两下也可以，掌压不再吞掉轻点） |
| 单指三击（触屏） | 重做 |
| 双指双击（触屏） | 撤销 |
| 三指双击（触屏） | 重做 |
| 删除选区 | `Delete` / `Backspace` |
| 取消选区 | `Escape` |
| 发送对话 | 输入框内 `Enter` |

---

## 3. 数据与架构

### 存储位置

宿主端保存在 DSH 数据目录：

```text
$DSH_HOME/handwriting-notebook/
  index.json                 # 元数据缓存，可从 notes/ 重建
  notes/<note-id>.json       # 每篇笔记完整 JSON
```

Windows 默认 `C:\Users\<你>\.dsh\handwriting-notebook\`。

浏览器端另有 localStorage 缓存（索引和最近笔记），宿主不可用时用于打开与离线兜底。

### 笔记格式（version 1）

```json
{
  "version": 1,
  "id": "n-...",
  "title": "随手写 · 12月5日 23:37",
  "titleEdited": false,
  "folderId": "",
  "createdAt": "...",
  "updatedAt": "...",
  "openedAt": "...",
  "paper": "blank | lined | grid",
  "canvas": {
    "strokes": [
      {
        "id": "s-...",
        "tool": "pen | ballpoint | highlighter | eraser",
        "color": "#262626",
        "width": 2.4,
        "points": [{ "x": 0, "y": 0, "p": 0.5 }]
      }
    ],
    "texts": [{ "id": "t-...", "x": 0, "y": 0, "text": "...", "size": 22, "color": "#262626", "width": 360 }],
    "images": [{ "id": "i-...", "x": 0, "y": 0, "w": 320, "h": 240, "src": "data:image/png;base64,..." }],
    "view": { "x": 0, "y": 0, "scale": 1 }
  },
  "audio": [
    { "id": "a-...", "title": "可选：录音名", "mime": "audio/webm", "src": "data:audio/webm;base64,...", "duration": 3.2, "createdAt": "...", "transcript": "可选：本机/DSHM 转写，可手动修改" }
  ],
  "ai": {
    "sessionId": "session-...",
    "messages": [
      { "id": "m-...", "role": "user | assistant", "text": "...", "at": "...", "kind": "composer | whole | selection | chat | proactive", "contexts": [{ "kind": "canvas | selection | recording", "label": "整张画布 / 选区 1 / 录音《标题》", "count": 1 }] }
    ]
  },
  "ocr": { "text": "", "updatedAt": null }
}
```

- `strokes` 是可继续编辑的原始点集，不是图片。
- 用户手写、用户文字、用户观点、AI 输出分别存放；AI 消息带 `role` 和 `kind`。`contexts` 只存标签、不重复存图片/音频；图片和录音仍各自在 `canvas.images`、`audio` 里。
- 图片、录音都以 data URL 存在笔记 JSON 内，单篇笔记上限约 24 MB；插入图片会先压到最长边 1400 px，录音单段上限 8 MB。
- `ocr` 字段已预留，本项目暂不生成 OCR 文本。

### AI 调用链

```
手写笔迹（原始点）
  → Board.captureBlob() 白底 PNG（整张或选区，最长边 1600）
  → DSH session.prompt([
       { type: 'text', text: 你的问题/固定讨论提示 },
       { type: 'image', mediaType: 'image/png', data: base64 }
     ])
  → 当前笔记的 DSH session
  → assistant/live-chunk 流式文本 + assistant/message 最终文本
  → 保存到 note.ai.messages
```

录音的「AI 整理」是独立轻量链路，不走 DSH session：

```
录音转写文字
  → POST /api/handwriting-notebook/ai/organize（body 只有 { text }）
  → 宿主读取 config.json / HW_GLM_API_KEY，POST GLM /chat/completions
       model = ai.organizeModel（默认 glm-4.5-flash，可单独配便宜模型）
       system=固定整理提示，user=转写文字；无 tools、无 image
       thinking={type:"disabled"}；模型拒绝(1210)时退回默认思考 + max_tokens 2048
  → 解析首行标题 + 3–6 行正文（单段输出按句切行；不足 2 行报 FORMAT）
  → 画布文本块（一次 undo）
```

- 一篇笔记一个 DSH session，存在 `ai.sessionId`，切换笔记再回来仍续用。
- 不单独保存模型密钥，不绕过 DSH 的模型、Agent、上下文和多模态能力。
- AI 请求失败只影响对话，不影响书写和本地保存。

### 宿主 API

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/handwriting-notebook/index?q=` | 索引 / 搜索 |
| GET | `/api/handwriting-notebook/note?id=` | 读取笔记 |
| POST | `/api/handwriting-notebook/save` | 原子保存 |
| POST | `/api/handwriting-notebook/op` | 文件夹、移动、重命名、删除、touch |
| GET | `/api/handwriting-notebook/export` | 导出工作区 |
| POST | `/api/handwriting-notebook/import` | 导入工作区 |
| GET | `/api/handwriting-notebook/ai/status` | 返回 `{configured, model, baseUrl}`，不含 Key |
| POST | `/api/handwriting-notebook/ai/organize` | 直连 GLM 整理转写，body `{text}` |

宿主还注册了 Agent 工具 `notebook_history`，支持 `list / search / read`。DSH 只有在获得该工具的调用权限后才能读取历史；这属于 DSH 工具权限，不是插件自行绕过。

---

## 4. 已验证 / 未验证

验证环境：

- DSH Web，通过独立 `verify` profile 启动（端口 52111）
- Chrome 158 headless，CDP 合成 Pointer / Touch / 键盘事件
- 真实宿主文件写入 `C:\Users\Administrator\.dsh\handwriting-notebook`
- 真实 DSH 会话与模型（多模态图片输入）

### 已实现且已验证

| 能力 | 验证方式 |
| --- | --- |
| 三栏工作区、自动新建/恢复笔记 | 实际渲染截图、宿主 JSON |
| 钢笔书写、压感粗细、平滑 | 61 点合成笔迹，压力值变化，落盘 61 点 |
| 自动保存、刷新重载 | 写入后 reload，笔迹与标题仍在 |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Y` 后宿主笔迹数变化 |
| 橡皮 | 擦除整条笔迹，撤销恢复 |
| 套索选择、移动、删除、讨论选区 | 选区框、拖动坐标变化、局部截图对话 |
| 整张画布提交 AI | 图片输入，模型用中文讨论正弦波草图 |
| 连续对话 | 同一 session，后续消息引用前文 |
| 主动交流 | 开启后停笔 18 秒，25 秒内出现一条追问 |
| 文字插入、自动标题、手动标题 | 文字落盘，标题更新，重命名生效 |
| 图片插入 | 48×48 PNG 落盘，尺寸保留 |
| 空白 / 横线 / 方格纸 | 点击后 `paper` 字段与画布重绘 |
| 双指缩放、单指平移 | 合成触摸事件，缩放 100%→201%，笔迹数不变；拖动中使用 CSS transform 预览 |
| 双指双击撤销 / 三指双击重做 | 合成触摸事件，笔迹数 87→88→87→88 |
| 掌托误触隔离 | 钢笔书写中插入 touch 指针，笔迹只保留笔的点，未被掌印污染或提前结束 |
| 掌托先落、笔尖接管 | touch 先平移出预览，随后 pen 落笔；预览清除、视图不漂移，只新增笔笔迹 |
| 录音、重载回放 | Chrome 虚拟麦克风录制 2.2 秒，`audio/webm` 写入笔记；刷新后自定义播放器显示时长；可信点击后 `currentTime` 前进 |
| 录音字段防丢 | 保存时缺 `audio` 字段则宿主保留旧录音；显式传 `[]` 才清空 |
| 录音播放器 | 数据 URL 转 Blob URL，自绘播放/暂停；WAV 与 MediaRecorder WebM 均在可信点击后播放 |
| 本机转写 | 安装 `dsh-fish-ears`（low 模型、ffmpeg、本机 8771）；停止只保存录音，点条目里的“转写”后 WAV 才发送，转写写入录音并落盘 |
| 录音重命名 | 播放器里点录音名改名，失焦保存；刷新后宿主 `audio.title` 仍为「猫的录音」 |
| 统一上下文输入 | 同一消息加入「选区 1 + 整张画布 + 录音《猫的录音》」，AI 回答出录音内容；消息 `contexts` 落盘为三个标签，发送后输入框和标签清空 |
| 纯文字发送 | 清空所有上下文标签后只发文字，user/assistant 消息仍走同一 session |
| 平板工具栏单行 | 820×1180、AI 栏展开时，画布剩余约 406 px；底部工具栏保持一行、高度 44 px，超出部分横向滚动，不换行、不压到对话栏 |
| 全屏回退 | 浏览器拒绝 `requestFullscreen` 后自动加 `.hw-fs-fallback`，`position:fixed` 铺满视口；退出后类名清除 |
| 导出回退 | 点击导出走同源 fetch + Blob 下载，不再依赖 `window.open`；Chrome 无头返回“已导出”提示 |
| 录音 MIME | MediaRecorder 得到 MP4/AAC 时先转 16 kHz WAV；无法解码则保留原录音并明确提示 |
| 设备自检 | 左侧「自检」按钮输出 Pointer/touch/麦克风/WebM/MP4/Fullscreen/wakeLock/safe-area 到控制台，并 toast 汇总 |
| Host 同源转发 | 平板页面不再直连自己的 `127.0.0.1`；Host 收到 `/api/handwriting-notebook/asr` 后转发。桌面经 fish-ears 返回文字，头信息与错误码均正常 |
| 鸿蒙原生队列（模拟） | 临时创建 `$DSH_HOME/speech-to-text/hms-bridge` 并模拟 `.done`，Host 返回“DSHM 模拟转写成功”，证明协议可走通 |
| 活动热力图 | `/api/handwriting-notebook/activity?days=140` 返回 2 个有记录日期，左侧渲染 140 天网格，空日期显示浅色轨道；计数来自宿主 `createdAt/updatedAt` |
| 一键录音上下文 | 在 `+ 上下文 → 新录音` 录音 1.8 秒并停止，自动生成录音标签，发送按钮可用；音频落盘 |
| AI 图片默认尺寸 | 1000×600 画布提交，日志 768×461 JPEG(q0.7)≈18 KB、约 476–588 image tokens；不再上采样到 1600 |
| AI 高清重发 | 同一上下文 maxEdge 1600 PNG，默认 768 JPEG；气泡下可见“高清重发” |
| AI 元信息 | assistant 消息持久化 `meta.elapsedMs/steps/usage`，气泡下显示耗时、步数、入/出/缓存 |
| AI 超时策略 | 300 秒软提示、900 秒硬停止；代码中无 180 秒自动退订 |
| 零工具预设注册 | 重启独立 verify profile 后，右栏显示 `预设 notebook · 0 工具`，未回退；`/index` 版本 0.2.13 |
| 预设回退提示 | 把 localStorage 设为 `does-not-exist` 后发送，右栏显示橙色“已回退 minimal；可能调用工具并产生额外费用”，并持久化 `ai.agentPreset=minimal` |
| 预设/工具计数 | 助手 `meta` 已写入 `preset/tools` 并显示在气泡元信息；notebook + tools>0 时显示橙字隔离告警（代码路径已验证；真实模型 0 tool 运行待桌面额度） |
| 侧栏收起 | 收起按钮在“思考本”标题右侧；收起后无 `.hw-edge-toggle.hw-left`，顶栏“笔记列表”可重新打开 |
| 笔记位置唯一 | 左侧只有「系统区」和「文件夹」，不再渲染“最近”重复列表 |
| 文件夹内新建 | 点文件夹行 `+`，系统区计数不变、该文件夹计数 +1，顶栏上下文显示该文件夹 |
| 删除一致性 | 删除后立即移除、自动打开下一篇；刷新后不再出现该行 |
| 平板竖屏布局 | 820×1180 视口，画布 764 px 宽，AI/笔记栏收起 |
| 多层级文件夹 | 数学 → 线性代数，新建/重命名/移动/删除 |
| 搜索 | 标题、文字、AI 对话命中 |
| 导出 / 导入 JSON | 导入后笔记、文件夹、纸张、对话保留 |
| 全屏手写 | Fullscreen API 可信点击进入，`fullscreenElement` 为 `.hw-root` |
| 离线兜底 | 保存失败进入 offline 状态，localStorage 缓存仍在 |

### 已实现、但只在桌面浏览器合成事件下验证

- Pointer Events 的笔/手指区分、1200 ms 防误触保护、掌托隔离
- 压感值（合成事件可给任意 pressure；真实笔的取值取决于浏览器/设备）
- 双指缩放、单指平移、双指/三指双击快捷键
- 录音（虚拟麦克风验证数据与落盘；真实设备麦克风权限、后台中断未测）
- 本机转写（桌面 Chrome + 小耳朵 low 模型已验证；“停止后手动点转写”已验证；DSH Mobile 真实平板通过 Host 转发、真实鸿蒙原生队列、长时间录音未测）
- 全屏 API（真实平板上的系统栏、安全区行为未测）
- 语音输入（使用浏览器 `SpeechRecognition`，无该 API 的设备会提示不可用；未做真机语音测试）
- 导出下载 / 导入文件选择（接口已验证；真实平板文件选择器未测）

### 必须在真实鸿蒙设备上验证

1. **ArkWeb 的 Pointer Events 压感**：是否提供有意义的 `pressure`，还是固定 0.5。
2. **手写笔 vs 手指**：`pointerType` 是否稳定为 `pen`；手掌接触是否被识别为 `touch`。
3. **防误触**：现有策略是笔输入后 1200 ms 内忽略触摸，且书写中忽略其他 pointerId；真实掌托、悬停、快速连笔是否够用。
4. **书写延迟**：ArkWeb 的 rAF、Canvas 2D、离屏画布在平板上的实际帧率。
5. **全屏与安全区**：全屏后系统手势区、刘海/挖孔、软键盘遮挡。
6. **文件选择与下载**：DSHM 的桥接是否支持 `<input type=file>`、`a[download]`、`window.open`。
7. **生命周期**：切后台、锁屏、杀进程时最后一次防抖保存是否落盘。
8. **DSHM profile 路径与插件加载**：确认插件出现在侧栏、`ctx.sessions` 与图片输入可用。

### 明确未实现

- 手写 OCR（字段已预留，没有识别引擎）
- 跨设备实时同步（只有手动导出/导入）
- 历史知识图谱、长期认知分析
- 鸿蒙原生手写/压感 API 适配（当前走 Web 标准）
- PDF 批注、课程管理、录音与笔迹时间轴对齐、富文本排版
- 协作、多用户权限

---

## 5. 隐私与边界

- 数据默认保存在本机 DSH 数据目录；插件不主动上传到第三方。
- 只有点击“读整张画布 / 讨论选区”或开启主动模式后，画布图片才会进入 DSH 会话，再由 DSH 发送给你配置的模型提供方。
- 笔记 JSON 不加密。若 DSH 通过局域网/公网暴露，同一 DSH 认证用户可能访问这些 API；请按 DSH 的访问控制使用。
- 录音转写走同一个 DSH 进程：桌面默认转发给本机 `dsh-fish-ears`（`127.0.0.1:8771`），DSHM 默认写入自带原生队列；都不经过 DSH AI，也不上传云端。小耳朵配置里关闭了云端和自动上传；若手动切到云端模式，则取决于该插件设置。
- `notebook_history` 是 Agent 工具，是否可读由 DSH 的工具权限控制。
- AI 输出默认只进入对话；点“插入画布”才会变成可编辑文字，且不会改你的原始笔迹。

---

## 6. 看不到新按钮 / 手势不响应

先确认你加载的是 **v0.2.21**：

- 左侧只有「系统区」和「文件夹」，没有“最近”；
- 收起按钮在左侧“思考本”标题右侧，不在画布边缘；
- 顶栏右侧应有「录音」按钮（不是只在底部工具栏里）；
- 录音后右侧会出现播放器；点录音名可改名；播放器下方有「转写」按钮，**不会在停止录音时自动转写**；
- 点「转写」后按钮显示「转写中…」，成功后文字出现，可点文字编辑或点「重新转写」；
- 转写没出现时，桌面看小耳朵是否在本机 8771 监听（`ears_status` 或 `http://127.0.0.1:8771/health`）；DSHM 看 `$DSH_HOME/speech-to-text/hms-bridge` 是否存在且原生桥在轮询；录音本身仍会保存；
- 看不到「+ 上下文」或旧版只有“读整张画布/讨论选区”两个按钮，说明浏览器仍加载旧前端：完全退出 DSH 再启动，或强制刷新；
- 平板上连续做两次双指轻点（两次间隔 700 ms 内），应出现“已撤销（双指双击）”提示；
- 插件版本在 `handwriting-notebook/package.json`，当前为 `0.2.21`。

如果还是旧界面：

1. 完全退出 DSH（Windows 任务栏退出，不是只关窗口），再启动；
2. 浏览器版请强制刷新（Ctrl+Shift+R / 清缓存），或换新标签页打开；
3. 确认当前 profile 的 `package.json` 里确实有 `@local/handwriting-notebook`，且 `dsh.profile.bundles` 包含它；
4. 开发时运行的 `pnpm dev:web` HMR 只对开发构建生效，生产 bundle 必须重启。

手势只对真实 `pointerType === 'touch'` 生效，鼠标/触控板不会触发；画布必须使用双指轻点，而不是按住拖动。双指双击阈值已放宽到单次触摸 450 ms、两次间隔 700 ms、移动不超过 18 px。

---

## 7. 开发与文件

```text
handwriting-notebook/
  package.json          # DSH bundle + client 声明
  cordis.patch.yml      # 插入 @local/handwriting-notebook
  index.js              # 宿主：文件存储、HTTP API、notebook_history 工具
  client.js             # 构建产物（由 _part1..5 拼接）
  icon.svg
  README.md
  _part1.js             # 模块壳、常量、工具函数、图标
  _part2.js             # CSS
  _part3.js             # 绘制/命中/纸张/导出 PNG
  _part4.js             # Board 画布组件（Pointer、撤销、套索、缩放）
  _part5.js             # 三栏页面、笔记库、AI 会话、主动模式
```

重新构建：

```bash
cat _part1.js _part2.js _part3.js _part4.js _part5.js > client.js
node --check client.js
node --check index.js
```

修改后重启 DSH（生产环境通常不会自动热更新已安装的 bundle）。

---

## 8. 鸿蒙移植参考

- 视频：<https://www.bilibili.com/video/BV1q9sa6XE2r/>（DSHM，鸿蒙版 DSH）
- DSHM：<https://github.com/sol5766/dshm>
- 插件索引：<https://dsh.lewz.cn/sol5766-dshm>
- 其他移植：<https://github.com/fellow99/dsh-desktop-ark>、<https://github.com/QinpanWan/dsh-harmonyos-pc>

DSHM 的实际形态是：鸿蒙 ArkUI 外壳 + ArkWeb 全屏加载官方 DSH Web UI，本地 Node 宿主提供 `127.0.0.1` 服务。因此本插件按标准 DSH Web 插件开发即可复用；真正需要设备适配的是 ArkWeb 的笔输入、权限、文件桥接和生命周期，而不是重新写一套 UI。
