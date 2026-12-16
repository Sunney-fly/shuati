# 刷题 · 无广告刷题本（Android）

把「刷题」这件事做到没有多余的东西：**导入你自己的题库**，离线刷、看错题、看进度。没有广告，没有签到，不收集个人信息。

- 下载（安卓）：<https://nanmount-r-ain.cn/quiz/app/shuati-2.1.1.apk>（官网 <https://nanmount-r-ain.cn/quiz/>）
- 提需求 / 报问题：<https://nanmount-r-ain.cn/quiz/feedback.html> 或 [GitHub Issues](https://github.com/Sunney-fly/shuati/issues/new/choose)
- 许可证：[MIT](LICENSE)

<p>
  <img src="docs/screenshots/home.png" width="200" alt="首页">
  <img src="docs/screenshots/quiz.png" width="200" alt="作答">
  <img src="docs/screenshots/wrong.png" width="200" alt="错题本">
  <img src="docs/screenshots/manage.png" width="200" alt="题库管理">
</p>

## 它是什么

一个**只做安卓**的本地刷题 App：WebView 壳 + 单文件前端（`app/index.html`），题库是**一行一个 JSON 的文本文件**（`.jsonl / .json / .txt`），不依赖任何题库服务也能用。

**安装包里没有任何预置题库**。题从哪来？

1. **自己导入**：把你整理的题目（或 AI 帮你整理的）导出成 JSONL，在「题库管理 → 导入题库」里选文件即可；
2. **朋友的分享码**：对方把题库上传到自己的云端账号并开分享，生成 8 位分享码，你在「我的云端题库 → 用分享码导入」里输入即可；
3. **示例题**：首次打开可以点「先试 10 道」，载入内置的 10 道示例题体验。

> 作者的**个人题库（期末复习、课程真题等）不在安装包、不在本仓库、不对公众开放**。作者只会用分享码手动分享给指定的人；分享码可以随时关掉，关掉后新的下载会被拒绝（已下载到对方手机上的无法收回）。

## 功能

| 模块 | 你能做什么 |
|---|---|
| 五种题型 | 单选、多选、判断（对/错）、简答、编程、综合；大题按要点自评打勾 |
| 错题本 | 做错的自动进错题本，可只刷错题 |
| 进度统计 | 今日目标、连续天数、总进度、本周正确率柱状图 |
| 按相关度刷 / 模拟考试 | 按你的历史掌握度排题；限定题量与时间 |
| 题库管理 | 搜索、按分类/题型筛选、编辑、复制、删除；分页 |
| 分库管理 | 按分类「更新」（用服务器这一版整体替换该分类，旧题不残留）或「删除」，答题记录按题号保留 |
| 导入导出 | 导入/合并导入 JSONL、按分类导出、清空；导入后可选择分类预览后传云端，并决定是否生成分享码 |
| 云端题库 | 只存本机，或存到自己账号下（换手机不丢）；上传前可选分类、默认不全传；8 位分享码分享给同学，关闭后新下载被拒但已下载收不回；可删除云端题库 |
| 自动更新 | 启动静默检查（12 小时一次）+ 手动「检查更新」，下载进度 + MD5 校验，直接安装 |
| 深色模式 | 跟随系统深浅色；弹层、选中态、判分卡与对错选项在深色下保持可读 |

## 快速开始（用编译好的 APK）

1. 手机（Android 7.0+）打开 <https://nanmount-r-ain.cn/quiz/app/shuati-2.1.1.apk> 下载安装（首次需允许「安装未知应用」）。
2. 打开 App：
   - 「先试 10 道（不用激活）」——直接用内置示例题体验；
   - 或注册一个免费账号登录（只用一个用户名 + 密码，用于云端题库与解锁加密题库）；
   - 或从「题库管理 → 导入题库」导入你自己的 JSONL。
3. 想只刷自己的题：注册/登录后进入「题库管理 → 导入题库」，选你的文件即可；不需要任何激活码。

## 题目格式

一行一个 JSON 对象（JSONL），最少要有 `id / cat / qtype / q / answer`：

```json
{"id":"os-001","cat":"操作系统","sub":"单选题","qtype":"choice","q":"进程和线程的主要区别是？","options":["进程是资源分配单位，线程是调度单位","线程有独立地址空间","进程不能并发","线程不能共享内存"],"answer":"A","a":"进程拥有独立地址空间，线程共享所在进程的地址空间。","tags":["进程"],"kp":"进程与线程"}
```

- `qtype`: `choice`（单选/多选/判断）或 `qa`（简答/编程/综合）
- `answer`: 选择题写字母（`A` 或 `AC`）；判断题 `options` 写 `["对","错"]`、答案写 `A`/`B`；`qa` 写参考答案文本
- `a`: 解析，可省略
- 也兼容纯文本格式（`【单选】… A. … 答案：B`），见 App 内「编辑题目 → 格式说明」

内置示例：`app/mock-qbank.jsonl`。

## 隐私与数据

- **题库与答题记录默认只存在这台手机上**（IndexedDB / WebView 本地存储）。不登录、不上传，完全离线可用。
- 只有这些动作会联网：注册/登录、上传云端题库、用分享码取题库、下载加密题库、检查更新、提交反馈。
- 没有统计 SDK、没有广告 SDK、不读取通讯录/位置/相册。
- 反馈表单：正文 + 可选联系方式 + App 版本，只用于作者阅读，不公开展示。

## 从源码构建

环境：JDK 17+、Android SDK（compileSdk 34）、Gradle Wrapper 已随仓库提供（Gradle 9.x）。

```powershell
# 同步前端到 Android assets，然后构建
Copy-Item app\index.html  android\app\src\main\assets\index.html -Force
Copy-Item app\sw.js       android\app\src\main\assets\sw.js -Force
cd android
.\gradlew.bat assembleDebug
# 产物：android\app\build\outputs\apk\debug\app-debug.apk
```

更细的版本号/资源/签名说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 自建服务端（可选）

App 默认连作者维护的公共服务端（`nanmount-r-ain.cn`，源码里是 `app/index.html` 顶部的几处常量）。**你完全可以不连它**：不登录、不上传，只用本地题库。

想用云端题库 / 分享码 / 加密题库，需要自己搭一套后端，接口清单与数据格式见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。把 `app/index.html` 里的 `UPDATE_URL`、`CLOUD_API`、`CAT_BASE`、`ENC_BASE`、`FEEDBACK_URL`、`REPO_URL` 等常量换成你的地址即可（约 8 处）。

## 目录结构

```
app/                    前端（单文件 index.html + sw.js + manifest + 图标 + 示例题库）
android/                Android 壳工程（WebView + assets 直供 + 更新桥）
docs/screenshots/       README 用截图
docs/ARCHITECTURE.md    架构、接口、数据格式、发版流程
.github/ISSUE_TEMPLATE 反馈模板
CHANGELOG.md            版本记录
```

## 已知限制

- 只在 Android 上发布（`minSdk 24`）；电脑端没有安装包，浏览器打开 `app/index.html` 也能用（需要 HTTP 服务，且部分 WebView 桥不支持）。
- 加密题库（`.enc`）只能通过官方服务端 + 激活码/账号解锁；本仓库**不包含**任何题库内容。
- 云端题库限制单份 8 MB / 50000 行，名称 ≤ 40 字。
- 自动更新需要联网；离线时只在手动「检查更新」时提示失败，不影响本地功能。
- 题目格式的容错有限：有问题的行会被跳过并计数，不会让整份导入失败。

## 反馈渠道

「他们想要什么都可以提」——两个入口都会看：

1. 网页表单（不用注册）：<https://nanmount-r-ain.cn/quiz/feedback.html>
2. GitHub Issues：<https://github.com/Sunney-fly/shuati/issues/new/choose>（Bug / 新功能 / 题库格式）

## License

MIT © 2026 Sunney-fly
