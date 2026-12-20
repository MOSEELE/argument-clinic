"use strict";

const assert = require("node:assert/strict");
const core = require("../src/core");

const sample = `作者：张三
学号：202312345678
学校：某某大学
联系方式：13812345678，zhang@example.com

# 一、绪论
短视频已经成为大学生获取信息的重要渠道，因此短视频使用必然降低大学生的学习能力。`;

const masked = core.maskSensitive(sample);
assert(!masked.includes("张三"), "姓名应被脱敏");
assert(!masked.includes("202312345678"), "学号应被脱敏");
assert(!masked.includes("某某大学"), "学校应被脱敏");
assert(!masked.includes("13812345678"), "手机号应被脱敏");
assert(!masked.includes("zhang@example.com"), "邮箱应被脱敏");
assert(masked.includes("[姓名已脱敏]"));

const headings = core.segmentHeadings(sample);
assert.equal(headings[0].title, "开头与摘要");
assert(headings.some(item => item.title.includes("一、绪论")));

const payload = `\`\`\`json
{"items":[{"type":"reasoning_gap","severity":3,"quote":"因此短视频使用必然降低大学生的学习能力","section":"绪论","title":"结论推进较快","diagnosis":"缺少中间推理","question":"为什么？","evidence_tip":"补充机制"}]}
\`\`\``;
const items = core.normalizeItems(payload, sample);
assert.equal(items.length, 1);
assert.equal(items[0].type, "reasoning_gap");
assert(items[0].quote.length > 8);
assert(core.normalizeItems('{"items":[{"type":"evidence_missing","quote":"不存在的句子","title":"测试"}]}', sample)[0].quote === "");

const previous = [{ id: 7, type: "reasoning_gap", quote: "因此短视频必然降低学习能力", title: "结论推进较快" }];
const matched = core.matchIssues(previous, [{ type: "reasoning_gap", quote: "因此短视频必然降低学习能力。", title: "结论推进较快" }]);
assert.equal(matched[0].matched_id, 7);

const demo = core.mockAudit(sample);
assert(demo.items.length >= 1);
assert(demo.items.some(item => item.type === "reasoning_gap"));
assert(demo.mode === "demo");

console.log("core tests passed: masking, headings, schema normalization, matching, demo audit");
