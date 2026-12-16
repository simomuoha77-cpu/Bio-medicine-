/* Builds a real .docx (Office Open XML) in the browser — no server needed.
   BMDocx.build({ project, sections, includeEmpty }) -> Uint8Array      (sections = outline sections with .draft added) */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.BMDocx = factory(); })(typeof self !== "undefined" ? self : globalThis, function () {
  var enc = new TextEncoder();
  var esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };

  // ───────── zip (stored) ─────────
  var T = (function () { var t = [], c; for (var n = 0; n < 256; n++) { c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) {
    var parts = [], central = [], off = 0;
    var w16 = function (a, v) { a.push(v & 255, (v >> 8) & 255); }, w32 = function (a, v) { a.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255); };
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data), h = [];
      w32(h, 0x04034b50); w16(h, 20); w16(h, 0x0800); w16(h, 0); w16(h, 0); w16(h, 0x21); w32(h, crc); w32(h, data.length); w32(h, data.length); w16(h, name.length); w16(h, 0);
      parts.push(new Uint8Array(h), name, data);
      var ch = []; w32(ch, 0x02014b50); w16(ch, 20); w16(ch, 20); w16(ch, 0x0800); w16(ch, 0); w16(ch, 0); w16(ch, 0x21); w32(ch, crc); w32(ch, data.length); w32(ch, data.length);
      w16(ch, name.length); w16(ch, 0); w16(ch, 0); w16(ch, 0); w16(ch, 0); w32(ch, 0); w32(ch, off);
      central.push(new Uint8Array(ch), name);
      off += h.length + name.length + data.length;
    });
    var csize = central.reduce(function (s, p) { return s + p.length; }, 0), end = [];
    w32(end, 0x06054b50); w16(end, 0); w16(end, 0); w16(end, files.length); w16(end, files.length); w32(end, csize); w32(end, off); w16(end, 0);
    var all = parts.concat(central, [new Uint8Array(end)]), total = all.reduce(function (s, p) { return s + p.length; }, 0), out = new Uint8Array(total), pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  // ───────── paragraphs ─────────
  var PLACEHOLDER = /(\[ADD:[^\]]*\])/g;
  function runs(text, rpr) {
    rpr = rpr || "";
    return String(text).split(PLACEHOLDER).map(function (part) {
      if (!part) return "";
      var hl = /^\[ADD:/.test(part) ? '<w:highlight w:val="yellow"/>' : "";
      return '<w:r><w:rPr>' + rpr + hl + '</w:rPr><w:t xml:space="preserve">' + esc(part) + "</w:t></w:r>";
    }).join("");
  }
  function para(text, opt) {
    opt = opt || {};
    var ppr = (opt.style ? '<w:pStyle w:val="' + opt.style + '"/>' : "") + (opt.pageBreakBefore ? "<w:pageBreakBefore/>" : "") + (opt.keepNext ? "<w:keepNext/>" : "") +
      (opt.spacing ? '<w:spacing ' + opt.spacing + "/>" : "") + (opt.ind ? '<w:ind ' + opt.ind + "/>" : "") + (opt.jc ? '<w:jc w:val="' + opt.jc + '"/>' : "");
    var lines = String(text).split("\n");
    var body = lines.map(function (l, i) { return (i ? "<w:r><w:br/></w:r>" : "") + runs(l, opt.rpr); }).join("");
    return "<w:p>" + (ppr ? "<w:pPr>" + ppr + "</w:pPr>" : "") + body + "</w:p>";
  }
  function bodyParas(text, opt) {
    return String(text || "").replace(/\r/g, "").split(/\n\s*\n/).map(function (p) { return p.trim(); }).filter(Boolean).map(function (p) { return para(p, opt); }).join("");
  }
  var blank = function (n) { var s = ""; for (var i = 0; i < n; i++) s += "<w:p/>"; return s; };

  var CHAPTER_TITLES = { ch1: "CHAPTER ONE: INTRODUCTION", ch2: "CHAPTER TWO: LITERATURE REVIEW", ch3: "CHAPTER THREE: RESEARCH METHODOLOGY" };

  function build(o) {
    var p = o.project || {}, prof = p.profile || {}, secs = o.sections || [], includeEmpty = o.includeEmpty !== false;
    var title = (p.title || "UNTITLED RESEARCH PROJECT").toUpperCase();
    var month = new Date().toLocaleString("en-GB", { month: "long", year: "numeric" });
    var by = {}; secs.forEach(function (s) { by[s.id] = s; });
    var x = "";

    // title page
    x += blank(3) + para(title, { jc: "center", spacing: 'w:after="480" w:line="360" w:lineRule="auto"', rpr: '<w:b/><w:sz w:val="32"/>' });
    x += para("A research " + (p.path === "document" ? "project" : "proposal") + (prof.programme ? " submitted in partial fulfilment of the requirements for the award of " + prof.programme + (prof.level ? " (" + prof.level + ")" : "") : ""), { jc: "center", spacing: 'w:after="480"' });
    x += para(prof.fullName || "[ADD: your full name]", { jc: "center", rpr: "<w:b/>" });
    x += para(prof.regNo ? "Registration No: " + prof.regNo : "[ADD: registration number]", { jc: "center" });
    if (prof.supervisor) x += para("Supervisor: " + prof.supervisor, { jc: "center", spacing: 'w:before="240"' });
    x += para(prof.institution || "[ADD: institution]", { jc: "center", spacing: 'w:before="480"', rpr: "<w:b/>" });
    x += para(month, { jc: "center" });
    if (by.title_page && by.title_page.draft && by.title_page.draft.trim()) x += bodyParas(by.title_page.draft, { jc: "center" });

    // preliminary pages
    var prelim = [["declaration", "DECLARATION"], ["dedication", "DEDICATION"], ["acknowledgement", "ACKNOWLEDGEMENT"], ["abstract", "ABSTRACT"], ["toc", "TABLE OF CONTENTS"], ["list_tables", "LIST OF TABLES"], ["list_figures", "LIST OF FIGURES"], ["abbreviations", "LIST OF ABBREVIATIONS"]];
    prelim.forEach(function (pr) {
      var s = by[pr[0]], has = s && s.draft && s.draft.trim();
      if (pr[0] === "toc") {
        x += para(pr[1], { style: "PrelimHeading", pageBreakBefore: true });
        x += '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Right-click here and choose "Update Field" to build the table of contents.</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';
        return;
      }
      if (!has && ["dedication", "list_tables", "list_figures"].indexOf(pr[0]) >= 0) return;
      x += para(pr[1], { style: "PrelimHeading", pageBreakBefore: true });
      x += has ? bodyParas(s.draft) : para("[ADD: " + pr[1].toLowerCase() + "]");
    });

    // chapters
    var curCh = null;
    secs.forEach(function (s) {
      if (!s.milestone || (s.milestone !== "ch1" && s.milestone !== "ch2" && s.milestone !== "ch3")) return;
      if (s.milestone !== curCh) { curCh = s.milestone; x += para(CHAPTER_TITLES[curCh], { style: "Heading1", pageBreakBefore: true }); }
      var has = s.draft && s.draft.trim();
      if (!has && !includeEmpty) return;
      x += para((s.num ? s.num + " " : "") + s.title, { style: "Heading2" });
      x += has ? bodyParas(s.draft) : para("[ADD: write the " + s.title.toLowerCase() + "]");
    });

    // references
    var refs = by.references;
    x += para("REFERENCES", { style: "Heading1", pageBreakBefore: true });
    var rl = refs && refs.draft ? refs.draft.replace(/\r/g, "").split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean) : [];
    x += rl.length ? rl.map(function (l) { return para(l, { ind: 'w:left="720" w:hanging="720"', spacing: 'w:after="120"' }); }).join("") : para("[ADD: your references]");

    var sect = '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1800" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
    var NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    var doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + NS + "><w:body>" + x + sect + "</w:body></w:document>";

    var font = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" w:eastAsia="Times New Roman"/>';
    var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr>' + font + '<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="240"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:caps/><w:sz w:val="28"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:customStyle="1" w:styleId="PrelimHeading"><w:name w:val="Prelim Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style></w:styles>';
    var footer = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ' + NS + '><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>';
    var xmlh = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    return zip([
      { name: "[Content_Types].xml", data: xmlh + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
      { name: "_rels/.rels", data: xmlh + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
      { name: "word/_rels/document.xml.rels", data: xmlh + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>' },
      { name: "word/document.xml", data: doc }, { name: "word/styles.xml", data: styles }, { name: "word/footer1.xml", data: footer },
      { name: "word/settings.xml", data: xmlh + '<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:updateFields w:val="true"/></w:settings>' },
      { name: "docProps/core.xml", data: xmlh + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + esc(p.title || "Research document") + "</dc:title><dc:creator>" + esc(prof.fullName || "") + "</dc:creator></cp:coreProperties>" },
    ]);
  }
  return { build: build, _crc32: crc32 };
});
