# 参与与反馈

## 提需求 / 报问题

两种方式，内容一样都会看：

1. **网页表单**（不用账号）：<https://nanmount-r-ain.cn/quiz/feedback.html>
2. **GitHub Issue**：<https://github.com/Sunney-fly/shuati/issues/new/choose>

提之前可以先看一眼已有 Issue，避免重复。Bug 请尽量带上：App 版本（管理页底部有）、机型/系统、复现步骤、导入的题库格式（不要发**含答案的真实试题**，发两行脱敏样本就行）。

## 关于题库

本仓库**不接受**、也不包含任何第三方课程题库 / 教材配套题库的提交。分享题库请用 App 内的「分享码」功能，不要把题库文件贴在 Issue 里。

## 改代码

1. Fork 并新建分支：`feat/xxx` 或 `fix/xxx`
2. 前端只有 `app/index.html` 一个文件，改完同步到 `android/app/src/main/assets/index.html`
3. 本地验证：`cd android && ./gradlew assembleDebug`；有源码改动时在 PR 里写明手动验证的步骤
4. PR 描述写清「改了什么 / 为什么 / 怎么验证的」，涉及版本号请说明是否要发版

## 发版约定（作者自己用）

`app/index.html` 顶部 `APP_VERSION`、`android/app/build.gradle` 的 `versionCode/versionName`、
`app/sw.js` 的 `VERSION` 三处必须一起改；APK 走官方站点发布，`version.json` 供 App 内自动更新使用。
