/*!
 * docx-parser.js — 纯前端、零依赖的 .docx 题目解析模块
 * ---------------------------------------------------------------------------
 * 用途：浏览器里直接读用户选的 .docx（或 .txt/.md 文本）→ 题目数组。
 * 依赖：只用浏览器原生 API（Blob / ReadableStream / DecompressionStream / TextDecoder）。
 *       不依赖 JSZip，不需要打包器。
 *
 * 导出（两种用法都行）：
 *   1) <script src="docx-parser.js"></script>  →  window.DocxParser.parseDocx(...)
 *   2) const { parseDocx, parsePlainText } = require('./docx-parser.js')   // Node 18+
 *
 * API：
 *   await parseDocx(file)        File → Promise<Question[]>
 *   parsePlainText(text)         string(.txt/.md 内容) → Question[]
 *
 * @typedef {Object} Question
 * @property {'单选'|'多选'|'判断'|'问答'} qtype   题型（固定四种规范值）
 * @property {string} q                            题干（可含 \n）
 * @property {Array<{key:string, text:string}>} options  选项，如 [{key:'A',text:'选项一'}]
 * @property {string} answer                       答案（单选/多选为大写字母，判断为「对」/「错」，问答为原文）
 * @property {string} a                            解析/答案解析（没有则 ''）
 *
 * 支持的题目文本格式（也见 parsePlainText 的容错说明）：
 *   【单选】题干
 *   A. 选项一
 *   B. 选项二
 *   答案：B
 *   解析：xxx
 * ---------------------------------------------------------------------------
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.DocxParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* =======================================================================
   * 一、ZIP 读取（.docx 本质是 ZIP；这里手写中央目录解析）
   * ===================================================================== */

  var SIG_EOCD = 0x06054b50;      // End of Central Directory
  var SIG_CEN = 0x02014b50;       // Central Directory File Header
  var SIG_LOC = 0x04034b50;       // Local File Header
  var SIG_ZIP64_EOCD = 0x06064b50;
  var SIG_ZIP64_LOC = 0x07064b50;

  function u16(b, o) {
    return b[o] | (b[o + 1] << 8);
  }

  function u32(b, o) {
    // 用乘法避免 << 24 的符号位问题
    return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
  }

  function u64(b, o) {
    var lo = u32(b, o);
    var hi = u32(b, o + 4);
    return hi * 0x100000000 + lo; // 超过 2^53 的巨型 ZIP 不在此模块射程内
  }

  function decodeUtf8(bytes) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  /**
   * 从文件末尾往前搜 EOCD 签名（ZIP 结尾可能有最长 65535 字节的注释）。
   * 优先选「22 + 注释长度正好到文件尾」那条，避免把数据区里碰巧出现的签名当 EOCD。
   */
  function findEocd(bytes) {
    var len = bytes.length;
    if (len < 22) throw new Error('ZIP 结构无效：文件太小（' + len + ' 字节）');
    var stop = Math.max(0, len - 22 - 0xffff);
    var fallback = -1;
    for (var i = len - 22; i >= stop; i--) {
      if (u32(bytes, i) !== SIG_EOCD) continue;
      var commentLen = u16(bytes, i + 20);
      if (i + 22 + commentLen === len) return i;
      if (fallback < 0) fallback = i;
    }
    if (fallback >= 0) return fallback;
    throw new Error('不是有效的 ZIP/.docx：找不到 EOCD（End of Central Directory）');
  }

  /** 解析 zip64 extra（只处理本模块需要的三种被标记成 0xFFFFFFFF 的字段） */
  function readZip64Extra(bytes, off, len, need) {
    var p = off;
    var end = off + len;
    var out = {};
    while (p + 4 <= end) {
      var id = u16(bytes, p);
      var size = u16(bytes, p + 2);
      var data = p + 4;
      if (id === 0x0001) {
        var q = data;
        if (need.uncompSize && q + 8 <= data + size) { out.uncompSize = u64(bytes, q); q += 8; }
        if (need.compSize && q + 8 <= data + size) { out.compSize = u64(bytes, q); q += 8; }
        if (need.localOffset && q + 8 <= data + size) { out.localOffset = u64(bytes, q); q += 8; }
      }
      p = data + size;
    }
    return out;
  }

  /** 读整张中央目录 → [{name, method, compSize, uncompSize, localOffset, flags}] */
  function readCentralDirectory(bytes) {
    var eocd = findEocd(bytes);
    var total = u16(bytes, eocd + 10);
    var cdSize = u32(bytes, eocd + 12);
    var cdOffset = u32(bytes, eocd + 16);

    // zip64：条目数或偏移被顶到上限时，真正的值在 ZIP64 EOCD 里
    if (total === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      var locPos = eocd - 20;
      if (locPos >= 0 && u32(bytes, locPos) === SIG_ZIP64_LOC) {
        var z64Pos = u64(bytes, locPos + 8);
        if (z64Pos + 56 <= bytes.length && u32(bytes, z64Pos) === SIG_ZIP64_EOCD) {
          total = u64(bytes, z64Pos + 32);
          cdSize = u64(bytes, z64Pos + 40);
          cdOffset = u64(bytes, z64Pos + 48);
        }
      }
    }

    if (cdOffset === 0xffffffff || total === 0xffff) {
      throw new Error('ZIP64 结构不完整，无法定位中央目录');
    }
    if (cdOffset >= bytes.length) {
      throw new Error('ZIP 结构损坏：中央目录偏移越界');
    }

    var entries = [];
    var p = cdOffset;
    for (var i = 0; i < total; i++) {
      if (p + 46 > bytes.length) throw new Error('ZIP 结构损坏：中央目录条目越界（第 ' + (i + 1) + ' 条）');
      if (u32(bytes, p) !== SIG_CEN) {
        throw new Error('ZIP 结构损坏：中央目录第 ' + (i + 1) + ' 条签名不符');
      }
      var flags = u16(bytes, p + 8);
      var method = u16(bytes, p + 10);
      var compSize = u32(bytes, p + 20);
      var uncompSize = u32(bytes, p + 24);
      var nameLen = u16(bytes, p + 28);
      var extraLen = u16(bytes, p + 30);
      var commentLen = u16(bytes, p + 32);
      var localOffset = u32(bytes, p + 42);

      var nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);

      var need = {
        compSize: compSize === 0xffffffff,
        uncompSize: uncompSize === 0xffffffff,
        localOffset: localOffset === 0xffffffff
      };
      if (need.compSize || need.uncompSize || need.localOffset) {
        var z = readZip64Extra(bytes, p + 46 + nameLen, extraLen, need);
        if (z.compSize != null) compSize = z.compSize;
        if (z.uncompSize != null) uncompSize = z.uncompSize;
        if (z.localOffset != null) localOffset = z.localOffset;
      }

      entries.push({
        name: decodeUtf8(nameBytes),
        method: method,
        compSize: compSize,
        uncompSize: uncompSize,
        localOffset: localOffset,
        flags: flags
      });

      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  /**
   * 用浏览器原生 DecompressionStream('deflate-raw') 解 raw deflate。
   * ZIP 里的 method=8 就是「裸 deflate」，不带 zlib 头，所以必须 deflate-raw。
   */
  async function inflateRawRaw(u8) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前浏览器不支持 DecompressionStream（需要 Chrome 80+ / Edge 80+ / Firefox 113+），无法解压 .docx');
    }
    var ds;
    try {
      ds = new DecompressionStream('deflate-raw');
    } catch (e) {
      throw new Error('当前浏览器不支持 deflate-raw 解压格式：' + ((e && e.message) || e));
    }
    var pipe = new Blob([u8]).stream().pipeThrough(ds);
    var buf = await new Response(pipe).arrayBuffer();
    return new Uint8Array(buf);
  }

  /** 读一个条目的原始内容（按需解压） */
  async function readZipEntry(bytes, entry) {
    var lo = entry.localOffset;
    if (lo + 30 > bytes.length) throw new Error('ZIP 结构损坏：本地头越界（' + entry.name + '）');
    if (u32(bytes, lo) !== SIG_LOC) throw new Error('ZIP 结构损坏：本地文件头签名不符（' + entry.name + '）');

    // 注意：本地头自己的文件名/extra 长度可以和中央目录不同，数据起点必须用本地头的
    var localNameLen = u16(bytes, lo + 26);
    var localExtraLen = u16(bytes, lo + 28);
    var dataStart = lo + 30 + localNameLen + localExtraLen;

    var method = entry.method;
    var compSize = entry.compSize;
    if (compSize == null) compSize = bytes.length - dataStart;
    if (dataStart + compSize > bytes.length) {
      throw new Error('ZIP 结构损坏：数据越界（' + entry.name + '）');
    }
    var raw = bytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) return raw;                     // 不压缩
    if (method === 8) return await inflateRawRaw(raw); // deflate
    throw new Error('不支持的压缩方法 ' + method + '（' + entry.name + '）');
  }

  /** 在条目表里找 word/document.xml（容忍大小写与前导路径） */
  function pickDocumentEntry(entries) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].name === 'word/document.xml') return entries[i];
    }
    for (var j = 0; j < entries.length; j++) {
      var n = entries[j].name.toLowerCase();
      if (n === 'word/document.xml' || n === 'word/document2.xml' || /(^|\/)word\/document\.xml$/.test(n)) {
        return entries[j];
      }
    }
    return null;
  }

  /** .docx → document.xml 的字符串 */
  async function readDocumentXml(file) {
    if (!file) throw new Error('没有拿到文件');
    var ab = typeof file.arrayBuffer === 'function'
      ? await file.arrayBuffer()
      : (file instanceof ArrayBuffer ? file : new Uint8Array(file).buffer);
    var bytes = ab instanceof Uint8Array ? ab : new Uint8Array(ab);

    // 旧版 .doc 是 OLE 复合文档（D0 CF 11 E0），别给出误导性报错
    if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      throw new Error('这是旧版 .doc（OLE 复合文档）文件，不是 .docx。请用 Word 另存为 .docx 再导入');
    }
    if (!(bytes.length >= 4 && u32(bytes, 0) === SIG_LOC)) {
      // 不致命：有些 ZIP 前面有自解压前缀，EOCD 仍能找；只有完全找不到才在这里报错
      var probe = -1;
      for (var k = bytes.length - 22; k >= 0 && k >= bytes.length - 22 - 0xffff; k--) {
        if (u32(bytes, k) === SIG_EOCD) { probe = k; break; }
      }
      if (probe < 0) throw new Error('这个文件不是 ZIP/.docx（找不到任何 ZIP 结构）');
    }

    var entries = readCentralDirectory(bytes);
    var doc = pickDocumentEntry(entries);
    if (!doc) {
      throw new Error('ZIP 里没有 word/document.xml —— 可能不是 Word 文档（比如是 .xlsx / .pptx / 改了后缀的压缩包）');
    }
    var xmlBytes = await readZipEntry(bytes, doc);
    return decodeUtf8(xmlBytes);
  }

  /* =======================================================================
   * 二、document.xml → 纯文本行
   * ===================================================================== */

  // 只关心这几类 token：段落边界、文字、软换行、制表符。
  // <w:p= 只能用 \b 判断，靠「词字符边界」把 <w:pPr>/<w:pStyle> 等排除掉。
  var XML_TOKEN_RE = new RegExp([
    '<w:p\\b[^>]*\\/>',                 // 1. 空段落 <w:p/>
    '<\\/w:p>',                          // 2. 段落结束
    '<w:p\\b[^>]*>',                     // 3. 段落开始
    '<w:t\\b[^>]*>([\\s\\S]*?)<\\/w:t>', // 4. 文字（含 xml:space="preserve"）
    '<w:(?:br|cr)\\b[^>]*\\/>',          // 5. 软换行 <w:br/>
    '<w:tab\\b[^>]*\\/>'                 // 6. 制表符
  ].join('|'), 'g');

  function decodeXmlEntities(s) {
    if (s.indexOf('&') === -1) return s;
    return s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, function (m, e) {
      switch (e) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
      }
      if (e.charAt(0) === '#') {
        var code = e.charAt(1) === 'x' || e.charAt(1) === 'X'
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
        if (isFinite(code) && code > 0) {
          try { return String.fromCodePoint(code); } catch (err) { return m; }
        }
      }
      return m;
    });
  }

  /**
   * document.xml → 文本。
   * 段落之间、<w:br/> 处都插 \n；<w:tab/> 插 \t。
   * 只收 <w:t> 里的字，所以 <w:instrText>/<w:delText>/<w:proofErr> 等不会污染结果。
   */
  function extractTextFromXml(xml) {
    var src = String(xml || '');
    var lines = [];
    var cur = '';
    var m;
    XML_TOKEN_RE.lastIndex = 0;
    while ((m = XML_TOKEN_RE.exec(src)) !== null) {
      var tok = m[0];
      if (m[1] !== undefined) {            // 文字
        cur += decodeXmlEntities(m[1]);
        continue;
      }
      if (tok === '</w:p>' || tok.slice(0, 5) === '<w:p/' || /^<w:p\b/.test(tok)) {
        // 段落开始 / 结束 / 空段落：都当作换行（空段落产生空行，后面会被过滤）
        lines.push(cur);
        cur = '';
        continue;
      }
      if (tok.indexOf('<w:br') === 0 || tok.indexOf('<w:cr') === 0) { cur += '\n'; continue; }
      if (tok.indexOf('<w:tab') === 0) { cur += '\t'; continue; }
    }
    if (cur) lines.push(cur);
    return lines.join('\n');
  }

  /** 文本 → 干净行数组（去 NBSP、去首尾空白、丢空行） */
  function toLines(text) {
    if (!text) return [];
    var t = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var raw = t.split('\n');
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var line = raw[i].replace(/\u00a0/g, ' ').replace(/\u200b/g, '');
      line = line.trim();
      if (line) out.push(line);
    }
    return out;
  }

  /* =======================================================================
   * 三、切题
   * ===================================================================== */

  // 题型词 → 规范值
  var TYPE_MAP = {
    '单项选择': '单选', '单项': '单选', '单选': '单选', '选择题': '单选',
    '多项选择': '多选', '多项': '多选', '多选': '多选', '不定项': '多选', '不定项选择': '多选', '组合': '多选',
    '判断': '判断',
    '问答': '问答', '简答': '问答', '解答': '问答', '填空': '问答', '论述': '问答', '分析': '问答'
  };

  var TYPE_WORDS = Object.keys(TYPE_MAP).sort(function (a, b) { return b.length - a.length; }).join('|');

  // 【单选】/【单选题】/【单项选择】/ [单选] / (单选) / （判断题）
  var RE_BRACKET_HEAD = new RegExp(
    '^\\s*[【\\[（(]\\s*(' + TYPE_WORDS + ')\\s*(?:题)?\\s*[】\\]）)]\\s*(?:[.、．:：]\\s*)?'
  );
  // 单选：xxx  /  判断题：xxx
  var RE_BARE_COLON = new RegExp(
    '^\\s*(' + TYPE_WORDS + ')\\s*(?:题)?\\s*[:：]\\s*'
  );
  // 单选题 xxx / 判断题 xxx（必须有「题」字，避免误伤以「单选」开头的正文）
  var RE_BARE_QI = new RegExp(
    '^\\s*(' + TYPE_WORDS + ')\\s*(?:题)\\s*(?:[.、．:：]\\s*)?'
  );

  // 行首编号：1. / 1、/ （1）/ 一、   （后面紧跟数字的不算编号，避免吃掉「3.5 分」这种题干）
  var RE_NUM_PREFIX = new RegExp(
    '^\\s*(?:第\\s*)?\\d{1,3}\\s*(?:题)?\\s*[.、．)）]\\s*(?![0-9])' +
    '|^\\s*[（(]\\s*\\d{1,3}\\s*[)）]\\s*' +
    '|^\\s*[一二三四五六七八九十]{1,3}\\s*[、.．]\\s*'
  );
  var RE_NUM_START = /^\s*(?:\d{1,3}\s*[.、．)）]|[（(]\s*\d{1,3}\s*[)）])/;

  // 选项：A. / A、/ A) / （A）/ Ａ． / A：
  var RE_OPTION = /^\s*[（(]?\s*([A-Za-zＡ-Ｚａ-ｚ])\s*(?:([)）])|([.．、:：]))\s*([\s\S]*)$/;
  // 把分组统一成 [1]=键 [4]=正文，见 optionOf()

  // 答案：/ 【答案】/ 【答案】B（无冒号）/ 正确答案:
  var RE_ANSWER = /^\s*(?:[【\[]\s*)?(?:正确答案|参考答案|标准答案|答案|答)\s*(?:[】\]]\s*)?\s*[:：]\s*([\s\S]*)$/;
  var RE_ANSWER_BRACKET = /^\s*[【\[]\s*(?:正确答案|参考答案|标准答案|答案)\s*[】\]]\s*[:：]?\s*([\s\S]*)$/;
  // 解析：/ 【解析】/ 【解析】无冒号/ 答案解析:
  var RE_ANALYSIS = /^\s*(?:[【\[]\s*)?(?:答案解析|试题解析|解析|详解|分析|说明|点评)\s*(?:[】\]]\s*)?\s*[:：]\s*([\s\S]*)$/;
  var RE_ANALYSIS_BRACKET = /^\s*[【\[]\s*(?:答案解析|试题解析|解析|详解|分析|说明|点评)\s*[】\]]\s*[:：]?\s*([\s\S]*)$/;

  function stripNumbering(s) {
    var prev;
    var guard = 0;
    do {
      prev = s;
      s = s.replace(RE_NUM_PREFIX, '');
      guard++;
    } while (prev !== s && guard < 3);
    return s;
  }

  function normalizeLetter(ch) {
    // 全角字母 → 半角大写
    var code = ch.charCodeAt(0);
    if (code >= 0xff21 && code <= 0xff3a) return String.fromCharCode(code - 0xff21 + 65);
    if (code >= 0xff41 && code <= 0xff5a) return String.fromCharCode(code - 0xff41 + 65);
    return ch.toUpperCase();
  }

  /** 认题型头，返回 {qtype, rest} 或 null */
  function matchHeader(line) {
    var m = RE_BRACKET_HEAD.exec(line);
    if (m) return { qtype: TYPE_MAP[m[1]] || '问答', rest: line.slice(m[0].length) };
    m = RE_BARE_COLON.exec(line);
    if (m) return { qtype: TYPE_MAP[m[1]] || '问答', rest: line.slice(m[0].length) };
    m = RE_BARE_QI.exec(line);
    if (m) return { qtype: TYPE_MAP[m[1]] || '问答', rest: line.slice(m[0].length) };
    return null;
  }

  /** 「A. 正文」→ {key:'A', text:'正文'}；不像选项就返回 null */
  function optionOf(line) {
    var m = RE_OPTION.exec(line);
    if (!m) return null;
    return { key: normalizeLetter(m[1]), text: m[4] == null ? '' : m[4] };
  }

  /**
   * 一行里塞了多个选项（Excel / 微信复制常见）：
   *   "A. 甲 B. 乙 C. 丁 D. 戊"           → head='',      options=[A,B,C,D]
   *   "下列正确的是（ ） A. 甲 B. 乙"      → head='下列正确的是（ ）', options=[A,B]
   * 只在「第一个标记是 A」且至少 2 个标记时才拆，避免误伤正文。
   */
  function splitOptionRun(text) {
    var s = String(text || '');
    var re = /(?:^|[\s\u3000(（])([A-H])[\s]*[.．、)）:：][\s]*/g;
    var marks = [];
    var m;
    re.lastIndex = 0;
    while ((m = re.exec(s)) !== null) {
      marks.push({ key: m[1], start: m.index + m[0].indexOf(m[1]), end: m.index + m[0].length });
      if (marks.length > 12) break;
    }
    if (marks.length < 2 || marks[0].key !== 'A') return null;
    var head = s.slice(0, marks[0].start).trim();
    var options = [];
    for (var i = 0; i < marks.length; i++) {
      var end = i + 1 < marks.length ? marks[i + 1].start : s.length;
      options.push({ key: normalizeLetter(marks[i].key), text: s.slice(marks[i].end, end).trim() });
    }
    return { head: head, options: options };
  }

  var JUDGE_TRUE = /^(?:对|正确|是|√|✓|Ｔ|T|TRUE|yes|Y|是正确)$/i;
  var JUDGE_FALSE = /^(?:错|错误|否|×|✗|Ｆ|F|FALSE|no|N)$/i;

  function normalizeAnswer(qtype, raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    if (qtype === '单选' || qtype === '多选') {
      // 只保留字母：B / ABD / A、B、D / (A) 都能归一
      var letters = s.replace(/[^A-Za-zＡ-Ｚａ-ｚ]/g, '').split('').map(normalizeLetter);
      var uniq = [];
      for (var i = 0; i < letters.length; i++) {
        if (uniq.indexOf(letters[i]) === -1) uniq.push(letters[i]);
      }
      uniq.sort();
      if (uniq.length) return uniq.join('');
      return s; // 不是字母（比如「以上都对」），原样留着
    }
    if (qtype === '判断') {
      if (JUDGE_TRUE.test(s)) return '对';
      if (JUDGE_FALSE.test(s)) return '错';
      return s;
    }
    return s.replace(/\s*\n\s*/g, '\n');
  }

  function inferQtype(opts, answerText) {
    if (opts.length >= 2) {
      var letters = String(answerText || '').replace(/[^A-Za-z]/g, '');
      return letters.length >= 2 ? '多选' : '单选';
    }
    if (opts.length === 1) return '单选';
    if (JUDGE_TRUE.test(answerText) || JUDGE_FALSE.test(answerText)) return '判断';
    return '问答';
  }

  function finalizeBlock(blk) {
    if (!blk) return null;
    var q = blk.q.join('\n').replace(/[ \t]+\n/g, '\n').trim();
    var options = [];
    for (var i = 0; i < blk.options.length; i++) {
      var o = blk.options[i];
      var text = o.text.join('\n').trim();
      options.push({ key: o.key, text: text });
    }
    var answerRaw = blk.answer.join('\n').trim();
    var analysis = blk.a.join('\n').trim();
    var qtype = blk.qtype || inferQtype(options, answerRaw);
    var answer = normalizeAnswer(qtype, answerRaw);

    // 没题干、没选项、没答案 → 说明只是噪声（例如文档标题里的「【答案】」占位）
    if (!q && options.length === 0) return null;

    // 没有题型头、也没有选项/答案的块 = 文档开头的标题、说明、页眉残留（不算题）
    if (!blk.qtype && options.length === 0 && !answerRaw) return null;

    return { qtype: qtype, q: q, options: options, answer: answer, a: analysis };
  }

  /**
   * 行数组 → 题目数组（核心状态机）
   * 状态：cur 块 + last 表示「最后写到了哪个字段」，续行据此并入。
   */
  function parseLines(lines) {
    var out = [];
    var cur = null;
    var last = null; // 'q' | 'opt' | 'answer' | 'a'

    function flush() {
      var q = finalizeBlock(cur);
      if (q) out.push(q);
      cur = null;
      last = null;
    }

    function newBlock(qtype, text) {
      cur = { qtype: qtype || null, q: text ? [text] : [], options: [], answer: [], a: [] };
      last = text ? 'q' : null;
    }

    function pushOptions(opts) {
      if (!cur) newBlock(null, '');
      for (var k = 0; k < opts.length; k++) {
        cur.options.push({ key: opts[k].key, text: [opts[k].text] });
      }
      if (opts.length) last = 'opt';
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var numless = stripNumbering(line);

      // 1) 题型头（先剥行首编号，兼容「1、【单选】…」）
      var head = matchHeader(numless);
      if (head) {
        flush();
        var run0 = splitOptionRun(head.rest);
        if (run0) {
          newBlock(head.qtype, run0.head);
          pushOptions(run0.options);
        } else {
          newBlock(head.qtype, stripNumbering(head.rest));
        }
        continue;
      }

      // 2) 一行里塞了好几个选项
      var run = splitOptionRun(line);
      if (run && !run.head) {
        if (!cur) newBlock(null, '');
        pushOptions(run.options);
        continue;
      }

      // 3) 单个选项
      var opt = optionOf(line);
      if (opt) {
        if (!cur) newBlock(null, '');
        cur.options.push({ key: opt.key, text: [opt.text] });
        last = 'opt';
        continue;
      }

      // 4) 答案（含「答案：B 解析：…」一行流、【答案】B 无冒号）
      var am = RE_ANSWER.exec(line) || RE_ANSWER_BRACKET.exec(line);
      if (am) {
        if (!cur) newBlock(null, '');
        var rest = am[1] || '';
        // 同一行里还有「解析：」→ 拆开
        var inner = /(?:答案解析|试题解析|解析|详解|分析)\s*[:：]/.exec(rest);
        if (inner) {
          cur.answer.push(rest.slice(0, inner.index).trim());
          cur.a.push(rest.slice(inner.index + inner[0].length).trim());
          last = 'a';
        } else {
          cur.answer.push(rest);
          last = 'answer';
        }
        continue;
      }

      // 5) 解析
      var xm = RE_ANALYSIS.exec(line) || RE_ANALYSIS_BRACKET.exec(line);
      if (xm) {
        if (!cur) newBlock(null, '');
        cur.a.push(xm[1]);
        last = 'a';
        continue;
      }

      // 6) 无题型头的「1. 题干」：只有「下一行是选项」才认为真开了新题，
      //    否则当成上一条答案/解析的续行（"答案：1. xxx" 换行接 "2. xxx" 很常见）
      if (cur && last !== 'q' && RE_NUM_START.test(line)) {
        var nxt = stripNumbering(lines[i + 1] || '');
        if (optionOf(nxt)) {
          flush();
          newBlock(null, stripNumbering(line));
          continue;
        }
      }

      // 7) 续行：题干 / 某选项 / 答案 / 解析
      if (!cur) {
        // 文档开头的说明性文字：先攒成一块，真正的题型头出现时若它既无选项又无答案会被丢掉
        newBlock(null, stripNumbering(line));
        continue;
      }
      if (last === 'opt') {
        cur.options[cur.options.length - 1].text.push(line);
      } else if (last === 'answer') {
        cur.answer.push(line);
      } else if (last === 'a') {
        cur.a.push(line);
      } else {
        cur.q.push(line);
        last = 'q';
      }
    }
    flush();
    return out;
  }

  /* =======================================================================
   * 四、对外 API
   * ===================================================================== */

  /** .docx File → 题目数组 */
  async function parseDocx(file) {
    var xml = await readDocumentXml(file);
    var text = extractTextFromXml(xml);
    return parseLines(toLines(text));
  }

  /**
   * 纯文本（.txt / .md 的内容）→ 题目数组
   * 顺带做一点 Markdown 清理：去掉 **粗体**、__粗体__、行首 # / - / > / ``` 围栏。
   */
  function parsePlainText(text) {
    if (!text) return [];
    var t = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var src = t.split('\n');
    var cleaned = [];
    for (var i = 0; i < src.length; i++) {
      var line = src[i];
      if (/^\s*```/.test(line)) continue;                       // 代码围栏
      line = line.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1');
      line = line.replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?)/, ''); // 标题/列表/引用前缀
      cleaned.push(line);
    }
    return parseLines(toLines(cleaned.join('\n')));
  }

  return {
    parseDocx: parseDocx,
    parsePlainText: parsePlainText,
    // 以下为测试/调试用内部件，集成时可忽略
    internals: {
      findEocd: findEocd,
      readCentralDirectory: readCentralDirectory,
      readZipEntry: readZipEntry,
      readDocumentXml: readDocumentXml,
      extractTextFromXml: extractTextFromXml,
      toLines: toLines,
      parseLines: parseLines
    }
  };
});
