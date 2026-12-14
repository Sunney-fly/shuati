# Shuati — an ad-free flashcard / quiz app for Android

Import your own question bank (one JSON object per line) and practice offline: single/multiple choice,
true-false, short answer and coding questions; wrong-answer book, progress stats, per-subject management,
optional cloud backup with 8-character share codes, and in-app updates.

- Download (Android 7.0+): <https://nanmount-r-ain.cn/quiz/app/shuati-1.7.apk>
- Feedback: <https://nanmount-r-ain.cn/quiz/feedback.html> or GitHub Issues
- License: MIT

**No question bank is bundled.** The app ships as code only; the author's personal banks are not public
and are shared only through private share codes. Everything you import stays on your device unless you
explicitly upload it to your own account.

Build: `cd android && ./gradlew assembleDebug` after copying `app/index.html` and `app/sw.js` into
`android/app/src/main/assets/`. See [README.md](README.md) (Chinese) for full details.
