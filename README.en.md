# Shuati — an ad-free flashcard / quiz app for Android

Import your own question bank (one JSON object per line) and practice offline: single/multiple choice,
true-false, short answer and coding questions; wrong-answer book, progress stats, per-subject management,
optional cloud backup with 8-character share codes, and in-app updates.

- Download (Android 7.0+): <https://nanmount-r-ain.cn/quiz/app/shuati-2.4.3.apk>
- Feedback: <https://nanmount-r-ain.cn/quiz/feedback.html> or GitHub Issues
- License: MIT

**No question bank is bundled.** The app ships as code only. A free account is required to enter the app.
Public encrypted banks unlock automatically after login; the author's personal banks are excluded from all
public ciphertexts, manifests and download endpoints. Everything you import stays on your device unless
you explicitly upload it to your own account.

Build: `cd android && ./gradlew assembleDebug` after copying `app/index.html` and `app/sw.js` into
`android/app/src/main/assets/`. See [README.md](README.md) (Chinese) for full details.
