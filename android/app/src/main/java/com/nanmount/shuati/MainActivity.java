package com.nanmount.shuati;

import android.app.Activity;
import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import androidx.core.content.FileProvider;

/**
 * 刷题 WebView 壳。
 *
 * 页面来源二选一（改 LOCAL_ORIGIN 一处即可）：
 *  - LOCAL_ORIGIN = true  : https://appassets.androidplatform.net/ ，由 shouldInterceptRequest
 *                           直接把 assets/ 里的字节喂给 WebView。origin 是真 https，
 *                           于是 IndexedDB / fetch('mock-qbank.jsonl') / Service Worker
 *                           全部和桌面浏览器里表现一致 —— 首次打开自动灌入示例题库。
 *  - LOCAL_ORIGIN = false : file:///android_asset/index.html 直载。功能也能跑，
 *                           但 file:// 下 fetch 被拦，示例题库不会自动载入，必须走「导入题库」。
 *
 * 只用 framework API，不引 androidx / AppCompat / Material / Kotlin。
 */
public class MainActivity extends Activity {

    private static final String TAG = "Shuati";

    /** true = 走 https://appassets.androidplatform.net/ 虚拟站点；false = 走 file:// 直载。 */
    private static final boolean LOCAL_ORIGIN = true;

    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String ASSET_ORIGIN = "https://" + ASSET_HOST;
    private static final String FILE_ENTRY = "file:///android_asset/index.html";

    private static final int REQ_FILE_CHOOSER = 1001;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    /* 2026-12-09：App 内自动更新 —— 后台线程下载 APK，主线程装 */
    private final ExecutorService updateExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(0xFFFFFFFF);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        // 页面本身是 JS 单文件应用
        s.setJavaScriptEnabled(true);
        // localStorage / sessionStorage；IndexedDB 也依赖 WebView 的存储域开启
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        // 本地页面要能读 assets，也要能读用户通过文件选择器给的 content://
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        // 后续要从服务器拉题库：允许 https，且允许 https 页面发起的 http 混合请求
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!LOCAL_ORIGIN) return null;
                Uri url = request.getUrl();
                if (url == null || !ASSET_HOST.equals(url.getHost())) return null;
                return serveAsset(url.getPath(), request.getRequestHeaders());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // 应用是自包含的：站内（含 hash 路由）一律放行；
                // 只有明显的外链才丢给系统，避免把 WebView 顶掉。
                Uri u = request.getUrl();
                if (u == null) return false;
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
                if (LOCAL_ORIGIN && (scheme.equals("http") || scheme.equals("https"))
                        && !ASSET_HOST.equals(u.getHost())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, u));
                        return true;
                    } catch (ActivityNotFoundException ignore) {
                        return false;
                    }
                }
                if (!scheme.equals("http") && !scheme.equals("https")
                        && !scheme.equals("file") && !scheme.equals("about")
                        && !scheme.equals("javascript") && !scheme.equals("data")
                        && !scheme.equals("blob")) {
                    return true; // tel: / mailto: / intent: 之类直接吞掉
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // 只读探针：把 origin / IndexedDB 条数记到 logcat，供 adb 侧验收
                view.evaluateJavascript("(function(){"
                        + "var P=function(m){console.log('PROBE '+m)};"
                        + "P('proto='+location.protocol+' host='+location.host);"
                        + "try{var r=indexedDB.open('shuati',1);"
                        + "r.onerror=function(){P('idb=ERR '+(r.error&&r.error.name))};"
                        + "r.onsuccess=function(){var db=r.result;"
                        + "var t=['questions','records','days','meta'],o=[],left=t.length,done=false;"
                        + "var fin=function(){if(left===0&&!done){done=true;P('idb='+o.join(','))}};"
                        + "t.forEach(function(n,i){try{var q=db.transaction(n,'readonly').objectStore(n).count();"
                        + "q.onsuccess=function(){o[i]=n+'='+q.result;if(--left===0)fin()};"
                        + "q.onerror=function(){o[i]=n+'=ERR';if(--left===0)fin()};"
                        + "}catch(e){o[i]=n+'=ex';if(--left===0)fin()}});"
                        + "};"
                        + "}catch(e){P('idb=throw '+e.message)}})()", null);
            }
        });

        // 2026-12-09：把更新桥暴露给页面，JS 里用 window.AppUpdater.install(url)
        webView.addJavascriptInterface(new UpdateBridge(), "AppUpdater");
        // v2.0：导出 / 备份真落盘。页面里 downloadText() 优先调 window.AppFiles.saveText(name, text, mime)
        webView.addJavascriptInterface(new FileBridge(), "AppFiles");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view,
                                             ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                // 「导入题库」按钮走的正是这里
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                // 注意：不要用 params.createIntent()。
                // 页面里 <input accept=".jsonl,.json,.txt,application/json,text/plain"> 会被
                // WebView 翻成一个很窄的 MIME 白名单，而 .jsonl / .csv 这类扩展名在系统
                // MimeTypeMap 里查不到对应 MIME，DocumentsUI 会把文件全标灰、点不动 ——
                // 表现就是「文件选择器能弹出来但一个文件都选不了」。
                // 题库格式本来就靠页面自己解析校验，这里放开选所有文件。
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try {
                    startActivityForResult(Intent.createChooser(intent, "选择题库文件"), REQ_FILE_CHOOSER);
                } catch (ActivityNotFoundException e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.i(TAG, "[web] " + cm.message() + " @" + cm.lineNumber());
                return true;
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(LOCAL_ORIGIN ? ASSET_ORIGIN + "/index.html" : FILE_ENTRY);
        }
    }

    /** 把 assets 里的文件直接喂给 WebView，装配出一个本地 https 站点。 */
    private WebResourceResponse serveAsset(String path, Map<String, String> headers) {
        if (path == null || path.length() == 0 || "/".equals(path)) {
            path = "/index.html";
        }
        if (path.startsWith("/")) path = path.substring(1);
        String mime = mimeOf(path);
        boolean text = mime.startsWith("text/") || mime.contains("json")
                || mime.contains("javascript") || mime.contains("xml");
        try {
            InputStream is = getAssets().open(path);
            Map<String, String> respHeaders = new HashMap<>();
            respHeaders.put("Cache-Control", "no-cache");
            respHeaders.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse(mime, text ? "utf-8" : null, 200, "OK",
                    respHeaders, is);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    new HashMap<String, String>(),
                    new ByteArrayInputStream("404".getBytes()));
        }
    }

    private static String mimeOf(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        int dot = p.lastIndexOf('.');
        String ext = dot >= 0 ? p.substring(dot + 1) : "";
        switch (ext) {
            case "html":
            case "htm":
                return "text/html";
            case "js":
            case "mjs":
                return "application/javascript";
            case "css":
                return "text/css";
            case "json":
                return "application/json";
            case "jsonl":
            case "ndjson":
            case "txt":
            case "md":
                return "text/plain";
            case "png":
                return "image/png";
            case "jpg":
            case "jpeg":
                return "image/jpeg";
            case "svg":
                return "image/svg+xml";
            case "webp":
                return "image/webp";
            case "ico":
                return "image/x-icon";
            case "woff":
                return "font/woff";
            case "woff2":
                return "font/woff2";
            default:
                return "application/octet-stream";
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                    int n = data.getClipData().getItemCount();
                    results = new Uri[n];
                    for (int i = 0; i < n; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        final WebView wv = webView;
        // L2 复核修复：先问页面有没有弹层要关（window.__l2Back 返回 "1" = 已消费本次返回）。
        // 弹层自己的取消/关闭按钮被点击，走原有收尾逻辑；没有弹层才按原行为后退/退出。
        wv.evaluateJavascript(
                "(function(){try{return (window.__l2Back && window.__l2Back()) ? '1' : '0';}catch(e){return '0';}})()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if ("\"1\"".equals(value)) return;
                        if (wv.canGoBack()) {
                            wv.goBack();
                            return;
                        }
                        systemBack();
                    }
                });
    }

    /** 交给系统默认返回处理（Activity 退到后台）；供异步 JS 回调里调用。 */
    private void systemBack() {
        super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.setWebChromeClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /* ==================== App 内自动更新（2026-12-09） ==================== */
    /**
     * v1.8（G-02 / M-24）：更新桥只接受自家站点 /quiz/app/ 下的 https .apk。
     * 页面一旦被注入脚本，也不能把任意 URL 交给下载器/安装器。
     */
    static boolean isAllowedUpdateUrl(String u) {
        if (u == null) return false;
        Uri uri;
        try {
            uri = Uri.parse(u);
        } catch (Exception e) {
            return false;
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
        if (!"nanmount-r-ain.cn".equalsIgnoreCase(uri.getHost())) return false;
        if (uri.getUserInfo() != null) return false;
        int port = uri.getPort();
        if (port != -1 && port != 443) return false;
        String path = uri.getPath();
        if (path == null || !path.startsWith("/quiz/app/") || !path.endsWith(".apk")) return false;
        if (path.contains("..")) return false;
        return true;
    }

    /**
     * 页面侧调用：window.AppUpdater.install("https://.../app.apk")
     * 下载到 cache，然后交给系统安装器。
     */
    public class UpdateBridge {
        @JavascriptInterface
        public void install(final String apkUrl) {
            installChecked(apkUrl, "", 0);
        }

        /** v2.0（XC-09）：带完整性校验的更新。md5 为空 / size<=0 时退回只校验 URL。 */
        @JavascriptInterface
        public void installVerified(final String apkUrl, final String md5, final String size) {
            long n = 0;
            try { n = Long.parseLong(String.valueOf(size).trim()); } catch (Exception ignore) { n = 0; }
            installChecked(apkUrl, md5 == null ? "" : md5.trim().toLowerCase(Locale.ROOT), n);
        }

        private void installChecked(final String apkUrl, final String expectMd5, final long expectSize) {
            if (apkUrl == null || apkUrl.isEmpty()) return;
            if (!isAllowedUpdateUrl(apkUrl)) {
                Log.w(TAG, "update: rejected non-whitelisted url");
                notifyJs("error", "更新地址不在白名单内，已拒绝下载");
                return;
            }
            Log.i(TAG, "update: start download " + apkUrl + " md5=" + expectMd5 + " size=" + expectSize);
            updateExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        File dir = new File(getCacheDir(), "updates");
                        if (!dir.exists()) dir.mkdirs();
                        File apk = new File(dir, "shuati-update.apk");
                        HttpURLConnection conn = (HttpURLConnection) new URL(apkUrl).openConnection();
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(120000);
                        conn.setInstanceFollowRedirects(true);
                        conn.connect();
                        int code = conn.getResponseCode();
                        if (code != 200) throw new IOException("HTTP " + code);
                        // 跟随重定向后再核一次最终地址，防止被跳到别的域名
                        if (!isAllowedUpdateUrl(conn.getURL().toString())) {
                            throw new IOException("redirect to disallowed url");
                        }
                        InputStream in = conn.getInputStream();
                        FileOutputStream out = new FileOutputStream(apk);
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        out.flush(); out.close(); in.close();
                        conn.disconnect();
                        Log.i(TAG, "update: downloaded " + apk.length() + " bytes");
                        // v2.0（XC-09）：白名单只保证「从自家站拿」，不保证「拿到的是对的那一版」。
                        // 服务器给了 md5/size 就核；对不上直接拒装。
                        if (expectSize > 0 && apk.length() != expectSize) {
                            apk.delete();
                            throw new IOException("安装包大小不对（" + apk.length() + " ≠ " + expectSize + "），已放弃安装");
                        }
                        if (expectMd5 != null && expectMd5.length() == 32) {
                            String got = md5Of(apk);
                            if (!expectMd5.equals(got)) {
                                apk.delete();
                                throw new IOException("安装包校验失败（md5 " + got + "），已放弃安装");
                            }
                        }
                        mainHandler.post(new Runnable() {
                            @Override public void run() { doInstall(apk); }
                        });
                    } catch (final Exception e) {
                        Log.e(TAG, "update: download failed", e);
                        mainHandler.post(new Runnable() {
                            @Override public void run() {
                                notifyJs("error", String.valueOf(e.getMessage()));
                            }
                        });
                    }
                }
            });
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) { return "unknown"; }
        }
    }

    private static String md5Of(File f) throws Exception {
        java.security.MessageDigest md = java.security.MessageDigest.getInstance("MD5");
        InputStream in = new java.io.FileInputStream(f);
        try {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        } finally {
            in.close();
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format(Locale.ROOT, "%02x", b));
        return sb.toString();
    }

    private void doInstall(File apk) {
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
            Intent it = new Intent(Intent.ACTION_VIEW);
            it.setDataAndType(uri, "application/vnd.android.package-archive");
            it.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(it);
            notifyJs("ok", "安装器已打开，请点「安装」");
        } catch (ActivityNotFoundException e) {
            // 没有安装器权限时，导到系统「安装未知应用」设置页
            try {
                Intent st = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                st.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(st);
                notifyJs("error", "请在设置里允许本应用安装未知应用，然后再点更新");
            } catch (Exception e2) {
                notifyJs("error", "无法打开安装器：" + e.getMessage());
            }
        } catch (Exception e) {
            notifyJs("error", "安装失败：" + e.getMessage());
        }
    }

    /** 把结果回传给页面（页面侧 window.onUpdateResult） */
    private void notifyJs(final String status, final String msg) {
        if (webView == null) return;
        final String js = "window.onUpdateResult&&window.onUpdateResult(" +
                jsStr(status) + "," + jsStr(msg) + ")";
        webView.post(new Runnable() {
            @Override public void run() { webView.evaluateJavascript(js, null); }
        });
    }

    /* ==================== v2.0：导出 / 备份真落盘 ====================
       以前页面只用 Blob + <a download>，Android WebView 对 blob: 下载不会自动落盘，
       而页面照样提示「已备份 / 已导出」—— 备份是假成功。
       这里给页面一个最小桥：AppFiles.saveText(name, text, mime)，写到系统「下载」目录：
         · Android 10+（API 29+）：MediaStore.Downloads，不需要任何权限
         · Android 7–9（API 24–28）：/sdcard/Download/shuati/，需要 WRITE_EXTERNAL_STORAGE
       完成后回调 window.onFileSaved(status, name, where, msg)。 */
    private static final int REQ_PERM_SAVE = 1002;
    private String pendingSaveName = null, pendingSaveText = null, pendingSaveMime = null;

    private static String safeFileName(String name) {
        if (name == null || name.trim().isEmpty()) return "shuati-export.txt";
        String n = name.trim().replace('\\', '_').replace('/', '_').replace(':', '_');
        if (n.equals(".") || n.equals("..")) n = "shuati-export.txt";
        if (n.length() > 120) n = n.substring(0, 120);
        return n;
    }

    public class FileBridge {
        @JavascriptInterface
        public void saveText(final String name, final String text, final String mime) {
            if (text == null) { notifySaved("error", String.valueOf(name), "", "内容为空"); return; }
            if (Build.VERSION.SDK_INT < 29
                    && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                pendingSaveName = name; pendingSaveText = text; pendingSaveMime = mime;
                mainHandler.post(new Runnable() {
                    @Override public void run() {
                        requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_PERM_SAVE);
                    }
                });
                return;
            }
            writeInBackground(name, text, mime);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_PERM_SAVE) {
            if (grantResults != null && grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED && pendingSaveText != null) {
                writeInBackground(pendingSaveName, pendingSaveText, pendingSaveMime);
            } else {
                notifySaved("error", String.valueOf(pendingSaveName), "", "没有存储权限，无法保存到「下载」目录");
            }
            pendingSaveName = null; pendingSaveText = null; pendingSaveMime = null;
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    private void writeInBackground(final String name, final String text, final String mime) {
        updateExecutor.execute(new Runnable() {
            @Override public void run() {
                try {
                    String fn = safeFileName(name);
                    String mimeType = cleanMime(fn, mime);
                    String where;
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues cv = new ContentValues();
                        cv.put(MediaStore.Downloads.DISPLAY_NAME, fn);
                        cv.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                        cv.put(MediaStore.Downloads.IS_PENDING, 1);
                        Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                        if (uri == null) throw new IOException("无法在「下载」目录创建文件");
                        OutputStream os = getContentResolver().openOutputStream(uri);
                        if (os == null) {
                            getContentResolver().delete(uri, null, null);
                            throw new IOException("无法打开下载文件的写入流");
                        }
                        try {
                            os.write(text.getBytes(StandardCharsets.UTF_8));
                            os.flush();
                        } finally {
                            os.close();
                        }
                        cv.clear();
                        cv.put(MediaStore.Downloads.IS_PENDING, 0);
                        getContentResolver().update(uri, cv, null, null);
                        where = "下载";
                    } else {
                        File dir = new File(Environment.getExternalStoragePublicDirectory(
                                Environment.DIRECTORY_DOWNLOADS), "shuati");
                        if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建下载目录");
                        File f = new File(dir, fn);
                        FileOutputStream out = new FileOutputStream(f);
                        try {
                            out.write(text.getBytes(StandardCharsets.UTF_8));
                            out.flush();
                        } finally {
                            out.close();
                        }
                        where = "下载/shuati";
                    }
                    Log.i(TAG, "save: ok " + fn + " bytes=" + text.length() + " where=" + where);
                    notifySaved("ok", fn, where, "");
                } catch (final Exception e) {
                    Log.e(TAG, "save: failed", e);
                    notifySaved("error", String.valueOf(name), "", String.valueOf(e.getMessage()));
                }
            }
        });
    }

    /** 保存结果回传页面：window.onFileSaved(status, name, where, msg) */
    private void notifySaved(final String status, final String name, final String where, final String msg) {
        if (webView == null) return;
        final String js = "window.onFileSaved&&window.onFileSaved(" +
                jsStr(status) + "," + jsStr(name) + "," + jsStr(where) + "," + jsStr(msg) + ")";
        webView.post(new Runnable() {
            @Override public void run() { webView.evaluateJavascript(js, null); }
        });
    }

    private static String jsStr(String s) {
        if (s == null) return "''";
        return "'" + s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n") + "'";
    }

    /**
     * v2.0：页面传过来的 MIME 带参数（application/x-ndjson;charset=utf-8），
     * MediaStore 不认这种值，会按 text/plain 处理并给文件名补一个 .txt
     * （实测 shuati-backup-2026-12-15.json 变成 ...json.txt，用户「从备份恢复」时就选不到了）。
     * 这里按扩展名给稳定 MIME，并去掉参数。
     */
    private static String cleanMime(String name, String mime) {
        String m = mime == null ? "" : mime.trim();
        int semi = m.indexOf(';');
        if (semi >= 0) m = m.substring(0, semi).trim();
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".jsonl") || n.endsWith(".ndjson")) return "application/json";
        if (n.endsWith(".txt") || n.endsWith(".md")) return "text/plain";
        if (n.endsWith(".csv")) return "text/csv";
        if (m.isEmpty() || m.equals("application/x-ndjson")) return "text/plain";
        return m;
    }

}
