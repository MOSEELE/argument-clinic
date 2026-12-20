"use strict";

const TYPES = {
  evidence_missing: "缺少证据",
  evidence_weak: "证据不足",
  reasoning_gap: "推理跳跃",
  counterargument: "缺少反方考虑",
  concept_unclear: "概念不清"
};

const SEVERITY = { 1: "提示", 2: "重要", 3: "关键" };

function cleanJson(raw) {
  if (raw && typeof raw === "object") return raw;
  let text = String(raw || "").trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  return JSON.parse(text);
}

function normalizeItems(payload, sourceText) {
  const data = cleanJson(payload);
  const items = Array.isArray(data) ? data : data.items || data.issues || [];
  const normalized = [];
  for (const item of items.slice(0, 10)) {
    if (!item || !TYPES[item.type]) continue;
    let quote = String(item.quote || "").trim().slice(0, 160);
    if (quote && !sourceText.includes(quote)) {
      const short = quote.replace(/[“”"「」]/g, "").slice(0, Math.min(28, quote.length));
      if (short && sourceText.includes(short)) quote = short;
      else quote = "";
    }
    normalized.push({
      type: item.type,
      severity: Math.max(1, Math.min(3, Number(item.severity) || 2)),
      quote,
      section: String(item.section || "未标注章节").trim().slice(0, 40),
      title: String(item.title || TYPES[item.type]).trim().slice(0, 80),
      diagnosis: String(item.diagnosis || "该处论证需要进一步说明。").trim().slice(0, 500),
      question: String(item.question || "你能否补充更具体的依据或说明？").trim().slice(0, 300),
      evidence_tip: String(item.evidence_tip || item.evidenceTip || "补充可追溯的数据、文献或案例细节。").trim().slice(0, 300)
    });
  }
  return normalized;
}

function normalizeForMatch(text) {
  return String(text || "").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();
}

function bigrams(text) {
  const value = normalizeForMatch(text);
  const result = new Set();
  if (value.length < 2) {
    if (value) result.add(value);
    return result;
  }
  for (let i = 0; i < value.length - 1; i++) result.add(value.slice(i, i + 2));
  return result;
}

function similarity(a, b) {
  const left = bigrams(a);
  const right = bigrams(b);
  if (!left.size || !right.size) return 0;
  let hit = 0;
  for (const token of left) if (right.has(token)) hit++;
  return hit / Math.max(left.size, right.size);
}

function matchIssues(previous, current) {
  const used = new Set();
  return current.map(item => {
    let best = null;
    let bestScore = 0;
    for (const old of previous) {
      if (used.has(old.id) || old.type !== item.type) continue;
      const quoteScore = similarity(old.quote, item.quote);
      const titleScore = similarity(old.title, item.title);
      const score = quoteScore > 0 && item.quote ? quoteScore : titleScore;
      if (score > bestScore) {
        best = old;
        bestScore = score;
      }
    }
    if (best && bestScore >= 0.38) {
      used.add(best.id);
      return { ...item, matched_id: best.id };
    }
    return { ...item, matched_id: null };
  });
}

function maskSensitive(input) {
  let text = String(input || "");
  const rules = [
    [/((?:作者|学生|姓名|申请人)\s*[：:]\s*)([^\s，,。；;\n]{2,20})/g, "$1[姓名已脱敏]"],
    [/((?:指导教师|指导老师|导师)\s*[：:]\s*)([^\s，,。；;\n]{2,20})/g, "$1[导师姓名已脱敏]"],
    [/((?:学院|学校|院系|专业班级)\s*[：:]\s*)([^\n，,。；;]{2,35})/g, "$1[院校信息已脱敏]"],
    [/((?:学号|学生编号)\s*[：:]?\s*)(\d{6,20})/g, "$1[学号已脱敏]"],
    [/(?<!\d)1[3-9]\d{9}(?!\d)/g, "[手机号已脱敏]"],
    [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[邮箱已脱敏]"],
    [/(?<!\d)\d{17}[\dXx](?!\d)/g, "[证件号已脱敏]"]
  ];
  for (const [pattern, replacement] of rules) text = text.replace(pattern, replacement);
  return text;
}

function segmentHeadings(text) {
  const lines = String(text || "").split(/\r?\n/);
  const headings = [];
  const pattern = /^(?:#{1,4}\s+|(?:第[一二三四五六七八九十\d]+[章节部分]\s*)|(?:[一二三四五六七八九十]+、\s*)|(?:\d+(?:\.\d+)*\s+[^\d]))/;
  lines.forEach((line, index) => {
    const value = line.trim();
    if (value.length >= 2 && value.length <= 45 && pattern.test(value)) {
      headings.push({ index, title: value.replace(/^#{1,4}\s+/, "").slice(0, 45) });
    }
  });
  if (headings.length && headings[0].index !== 0) headings.unshift({ index: 0, title: "开头与摘要" });
  return headings.map((heading, i) => ({
    index: heading.index,
    title: heading.title,
    next: i + 1 < headings.length ? headings[i + 1].index : lines.length
  }));
}

function sectionText(text, start, end) {
  return String(text || "").split(/\r?\n/).slice(start, end).join("\n").trim();
}

function mockAudit(text) {
  const candidates = String(text || "").split(/\n+/).map(s => s.trim()).filter(s => s.length >= 18);
  const rules = [
    { type: "reasoning_gap", severity: 3, words: ["因此", "由此可见", "证明了", "必然"], title: "结论推进较快", diagnosis: "段落由前面的描述直接推进到较强结论，中间缺少排除其他解释或说明作用机制的推理。", question: "在结论之前，能否说明为什么现有材料足以推出这一判断？", evidence_tip: "补充连接前提与结论的中间推理，并考虑一种替代解释。" },
    { type: "evidence_missing", severity: 2, words: ["显著提高", "明显改善", "普遍认为", "很多研究"], title: "概括性判断缺少依据", diagnosis: "该句使用了较强的概括或效果判断，但当前摘录中没有给出可追溯的数据、文献或案例证据。", question: "这个判断具体依据哪项数据、文献或访谈材料？", evidence_tip: "补充样本范围、数据结果或可定位的文献观点。" },
    { type: "evidence_weak", severity: 2, words: ["例如", "比如", "以某"], title: "案例与论点之间的连接不足", diagnosis: "案例被用来支持一般性结论，但二者的联系主要通过并列呈现，尚未说明该案例为何具有代表性。", question: "这个案例能说明一般规律的原因是什么？它的边界在哪里？", evidence_tip: "说明案例选择依据、关键细节及其与论点的对应关系。" }
  ];
  const items = [];
  for (const rule of rules) {
    const paragraph = candidates.find(p => rule.words.some(w => p.includes(w)));
    if (!paragraph) continue;
    const word = rule.words.find(w => paragraph.includes(w));
    const at = paragraph.indexOf(word);
    const quote = paragraph.slice(Math.max(0, at - 16), Math.min(paragraph.length, at + word.length + 30));
    items.push({ ...rule, quote, section: "演示体检范围" });
  }
  if (!items.length && candidates[0]) {
    items.push({
      type: "concept_unclear", severity: 1, title: "核心概念需要操作化",
      quote: candidates[0].slice(0, Math.min(70, candidates[0].length)),
      section: "演示体检范围",
      diagnosis: "当前段落提出了需要讨论的概念，但尚未说明它在研究中如何观察或衡量。",
      question: "你在论文中准备用哪些可观察的指标界定这一概念？",
      evidence_tip: "增加概念定义，并说明对应的观察指标或分析维度。"
    });
  }
  return { items, mode: "demo" };
}

module.exports = { TYPES, SEVERITY, cleanJson, normalizeItems, similarity, matchIssues, maskSensitive, segmentHeadings, sectionText, mockAudit };
