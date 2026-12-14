# 架构与接口

## 组成

- **前端**：`app/index.html`（单文件，约 220 KB），原生 JavaScript，无框架、无构建步骤；路由用 hash（`#/home`、`#/quiz`）；数据在 IndexedDB（`questions` / `records` / `days` / `meta`）。
- **Android 壳**：`android/app/src/main/java/com/nanmount/shuati/MainActivity.java`，WebView + `WebViewAssetLoader` 把 `assets/` 映射成 `https://appassets.androidplatform.net/`，因此前端可以用 `fetch` 读本地资源。
- **更新桥**：`window.AppUpdater.install(url)`（Java 侧下载并拉起安装器）；前端 `checkAppUpdate()` 读 `version.json` 比对 `APP_VERSION`。
- **服务端（可选）**：作者自建，提供账号、云端题库、分享码、加密题库与更新清单；不需要云端功能时 App 完全离线可用。

## 数据格式

题库是 JSONL（一行一个对象），字段：

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | 全局唯一；同 id 视为同一题（合并导入时覆盖） |
| `cat` | ✅ | 分类，用于筛选与分库管理 |
| `qtype` | ✅ | `choice` / `qa` |
| `q` | ✅ | 题干 |
| `answer` | ✅ | 选择题字母（`A` / `AC`）；判断题 A=对、B=错；`qa` 为参考答案 |
| `options` | choice 必填 | 选项文本数组；判断题固定 `["对","错"]` |
| `a` | — | 解析 |
| `sub` | — | 题型标签（单选/多选/判断/简答/编程/综合） |
| `tags` / `kp` / `difficulty` / `source` | — | 检索与展示用 |

## 服务端接口（作者实现，供自建参考）

前缀 `https://<your-host>/quiz/`：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `register` / `login` | `{user, pass}` → `{ok, token}` |
| GET | `me` | 带 `X-Quiz-Token`，返回账号信息 |
| POST | `bank/upload` | `{name, text, public}` → 上传一份题库（≤8 MB / 50000 行） |
| GET | `bank/mine` | 我的云端题库列表 |
| POST | `bank/share` | `{id, public}` → 开/关分享，返回 8 位分享码 |
| GET | `bank/get?id=` / `?code=` | 取题库（分享码可匿名取） |
| POST | `bank/delete` | `{id}` 删除云端题库 |
| POST | `feedback` | `{text, contact?, kind?, version?}` → 公开反馈（5–1000 字，10 分钟同 IP 最多 5 条） |
| GET | `app/version.json` | 自动更新清单：`{version, versionCode, apk, size, md5, notes}` |
| GET | `enc/*.enc` | 加密题库：`salt(16) ‖ iv(12) ‖ AES-256-GCM 密文`，密钥由 PBKDF2-SHA256(口令, salt, 100000) 派生 |

**注意**：作者的个人题库只以 `.enc` 形式放在服务器上，且需要账号/激活码才能拿到解密口令；仓库与安装包里都没有题库明文。

## 发版流程

1. 改 `app/index.html`：`APP_VERSION`（顶部常量）
2. 改 `app/sw.js`：`const VERSION = 'shuati-vN'`
3. 同步 assets：把 `index.html` / `sw.js` / `manifest.json` / 图标复制到 `android/app/src/main/assets/`
4. 改 `android/app/build.gradle`：`versionCode` +1、`versionName` 同步
5. `cd android && ./gradlew assembleDebug`
6. 上传 APK，并更新 `version.json`（`version` / `versionCode` / `apk` / `size` / `md5` / `notes`）——App 内自动更新读的就是这个文件
7. 验证：下载地址 200、md5 与本地一致、`aapt2 dump badging` 版本号正确、解包 `assets/index.html` 里 `APP_VERSION` 是新值
