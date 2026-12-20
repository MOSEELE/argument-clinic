const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require("electron");
const path = require("path");
const fs = require("fs");
const initSqlJs = require("sql.js");
const mammoth = require("mammoth");
const { normalizeItems, matchIssues, maskSensitive, mockAudit } = require("./core");

let SQL;
let db;
let dbPath;
let mainWindow;
let appConfig = {};

const now = () => new Date().toISOString();
const rows = result => {
  if (!result.length) return [];
  const { columns, values } = result[0];
  return values.map(value => Object.fromEntries(columns.map((column, i) => [column, value[i]])));
};
const one = result => rows(result)[0] || null;
const get = (sql, params = []) => one(db.exec(sql, params));
const all = (sql, params = []) => rows(db.exec(sql, params));
const run = (sql, params = []) => db.run(sql, params);

function persist() {
  const temp = dbPath + ".tmp";
  fs.writeFileSync(temp, Buffer.from(db.export()));
  fs.copyFileSync(temp, dbPath);
  try { fs.unlinkSync(temp); } catch {}
}

function transaction(work) {
  db.run("BEGIN IMMEDIATE");
  try {
    const value = work();
    db.run("COMMIT");
    persist();
    return value;
  } catch (error) {
    try { db.run("ROLLBACK"); } catch {}
    throw error;
  }
}

function schema() {
  db.run("PRAGMA foreign_keys = ON");
  db.run(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      thesis_title TEXT DEFAULT '',
      discipline TEXT DEFAULT '人文社科 / 管理 / 教育',
      research_question TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      content TEXT NOT NULL,
      source_name TEXT DEFAULT '手动输入',
      word_count INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version_id INTEGER REFERENCES versions(id) ON DELETE CASCADE,
      scope_title TEXT DEFAULT '全文',
      status TEXT DEFAULT 'success',
      mode TEXT DEFAULT 'live',
      model TEXT DEFAULT '',
      sent_text TEXT DEFAULT '',
      masked_count INTEGER DEFAULT 0,
      new_count INTEGER DEFAULT 0,
      retained_count INTEGER DEFAULT 0,
      not_detected_count INTEGER DEFAULT 0,
      result_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version_id INTEGER REFERENCES versions(id) ON DELETE CASCADE,
      first_run_id INTEGER NOT NULL REFERENCES audit_runs(id) ON DELETE CASCADE,
      last_seen_run_id INTEGER REFERENCES audit_runs(id) ON DELETE SET NULL,
      resolved_run_id INTEGER REFERENCES audit_runs(id) ON DELETE SET NULL,
      type TEXT NOT NULL,
      severity INTEGER DEFAULT 2,
      quote TEXT DEFAULT '',
      section TEXT DEFAULT '未标注章节',
      title TEXT NOT NULL,
      diagnosis TEXT DEFAULT '',
      question TEXT DEFAULT '',
      evidence_tip TEXT DEFAULT '',
      state TEXT DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
      kind TEXT DEFAULT '证据笔记',
      content TEXT NOT NULL,
      source TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ai_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT DEFAULT '',
      model TEXT DEFAULT '',
      status TEXT DEFAULT 'started',
      error_code TEXT DEFAULT '',
      used_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_versions_project ON versions(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_project ON audit_runs(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id, state, updated_at DESC);
  `);
}

const SAMPLE_TEXT = `# 摘要
短视频已经成为大学生获取信息的重要渠道，因此短视频使用必然降低大学生的深度学习能力。本研究以某高校学生为对象，探讨短视频使用与学习投入之间的关系。

# 一、绪论
随着移动互联网的发展，短视频在大学生群体中普遍流行。很多研究认为短视频会明显改善大学生的学习效率，因此有必要对这一现象进行系统讨论。已有研究为本研究提供了理论基础。

# 二、文献综述
已有研究主要从媒介使用、注意力和学习投入三个角度展开。部分研究认为碎片化内容会分散注意力，也有研究指出短视频能够提供便捷的知识获取渠道。由此可见，短视频对学习的影响已经被充分证明，剩下的问题只是如何让学生少看短视频。

# 三、研究设计
本研究采用问卷调查法，计划面向本校本科生发放问卷。问卷包括基本信息、短视频使用情况和学习投入三个部分。通过统计软件分析数据，可以判断短视频使用与学习投入之间的关系。

# 四、分析与讨论
例如，某位受访学生每天使用短视频三小时，期末成绩出现下降。因此，短视频使用是导致学习成绩下降的根本原因。为了提高学习效果，学校应当全面禁止学生在校园内使用短视频。

# 五、结论
综上所述，短视频使用必然降低大学生的学习投入，学校应当采取统一限制措施。本研究为高校制定媒介管理政策提供了重要依据。`;

function createProjectInternal(data) {
  const created = now();
  const name = String(data.name || data.thesisTitle || "未命名论文").trim().slice(0, 100);
  run("INSERT INTO projects(name,thesis_title,discipline,research_question,created_at,updated_at) VALUES(?,?,?,?,?,?)",
    [name, data.thesisTitle || name, data.discipline || "人文社科 / 管理 / 教育", data.researchQuestion || "", created, created]);
  const id = get("SELECT last_insert_rowid() AS id").id;
  if (data.content) createVersionInternal(id, { label: data.label || "初稿", content: data.content, source_name: data.sourceName || "手动输入" });
  return getProjectInternal(id);
}

function createVersionInternal(projectId, data) {
  const content = String(data.content || "").trim();
  if (!content) throw new Error("版本内容不能为空");
  if (content.length > 300000) throw new Error("单个版本最多保存 30 万字符");
  const created = now();
  run("INSERT INTO versions(project_id,label,content,source_name,word_count,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
    [projectId, String(data.label || "新版本").trim().slice(0, 60), content, String(data.source_name || "手动输入").slice(0, 100), content.replace(/\s/g, "").length, created, created]);
  run("UPDATE projects SET updated_at=? WHERE id=?", [created, projectId]);
  return get("SELECT * FROM versions WHERE id=last_insert_rowid()");
}

function listProjectsInternal() {
  return all(`SELECT p.*,
    (SELECT COUNT(*) FROM versions v WHERE v.project_id=p.id) AS version_count,
    (SELECT COUNT(*) FROM audit_runs r WHERE r.project_id=p.id) AS run_count,
    (SELECT COUNT(*) FROM issues i WHERE i.project_id=p.id AND i.state IN ('open','responded')) AS active_issue_count,
    (SELECT label FROM versions v WHERE v.project_id=p.id ORDER BY v.id DESC LIMIT 1) AS latest_version,
    (SELECT created_at FROM audit_runs r WHERE r.project_id=p.id ORDER BY r.id DESC LIMIT 1) AS last_audit_at
    FROM projects p ORDER BY p.updated_at DESC`);
}

function getProjectInternal(id) {
  const project = get("SELECT * FROM projects WHERE id=?", [id]);
  if (!project) throw new Error("论文项目不存在或已删除");
  const versions = all("SELECT * FROM versions WHERE project_id=? ORDER BY id DESC", [id]);
  const latestRun = get("SELECT * FROM audit_runs WHERE project_id=? ORDER BY id DESC LIMIT 1", [id]);
  return { project, versions, latestRun };
}

function listIssuesInternal(projectId, filter = "active") {
  let clause = "i.project_id=?";
  if (filter === "active") clause += " AND i.state IN ('open','responded')";
  else if (["open","responded","not_detected","ignored"].includes(filter)) clause += " AND i.state=?";
  const params = filter === "all" || filter === "active" ? [projectId] : [projectId, filter];
  const issues = all(`SELECT i.*, (SELECT COUNT(*) FROM evidence e WHERE e.issue_id=i.id) AS evidence_count
    FROM issues i WHERE ${clause} ORDER BY CASE i.state WHEN 'open' THEN 0 WHEN 'responded' THEN 1 WHEN 'not_detected' THEN 2 ELSE 3 END, i.severity DESC, i.updated_at DESC`, params);
  for (const issue of issues) issue.evidence = all("SELECT * FROM evidence WHERE issue_id=? ORDER BY id DESC", [issue.id]);
  return issues;
}

function getSettingsInternal() {
  const stored = Object.fromEntries(all("SELECT key,value FROM settings").map(r => [r.key, r.value]));
  return {
    apiBaseUrl: stored.apiBaseUrl || appConfig.apiBaseUrl || "https://api.deepseek.com/v1",
    apiModel: stored.apiModel || appConfig.apiModel || "deepseek-chat",
    hasApiKey: Boolean(stored.apiKeyEncrypted),
    usageCount: get("SELECT COUNT(*) AS count FROM ai_usage").count,
    usageLimit: 3,
    onboardingDone: stored.onboardingDone === "1",
    allowDemo: stored.allowDemo !== "0",
    dataPath: dbPath
  };
}

function saveSettingsInternal(data) {
  const allowed = ["apiBaseUrl", "apiModel", "onboardingDone", "allowDemo"];
  for (const key of allowed) if (Object.prototype.hasOwnProperty.call(data, key)) {
    run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key, typeof data[key] === "boolean" ? (data[key] ? "1" : "0") : String(data[key] || "").trim()]);
  }
  if (data.clearApiKey) run("DELETE FROM settings WHERE key='apiKeyEncrypted'");
  if (typeof data.apiKey === "string" && data.apiKey.trim()) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("当前系统无法使用 Windows 安全存储，密钥未保存");
    const encrypted = safeStorage.encryptString(data.apiKey.trim()).toString("base64");
    run("INSERT INTO settings(key,value) VALUES('apiKeyEncrypted',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [encrypted]);
  }
  return getSettingsInternal();
}

function getApiKeyInternal() {
  const stored = get("SELECT value FROM settings WHERE key='apiKeyEncrypted'");
  if (!stored?.value) throw Object.assign(new Error("尚未配置 API Key，请先到设置与帮助中填写"), { code: "NO_API_KEY" });
  if (!safeStorage.isEncryptionAvailable()) throw Object.assign(new Error("当前系统无法解密已保存的 API Key"), { code: "KEY_STORAGE_UNAVAILABLE" });
  try { return safeStorage.decryptString(Buffer.from(stored.value, "base64")); }
  catch { throw Object.assign(new Error("已保存的 API Key 无法解密，请清除后重新填写"), { code: "KEY_DECRYPT_FAILED" }); }
}

async function testApiConnection() {
  const settings = getSettingsInternal();
  const apiKey = getApiKeyInternal();
  if (!/^https?:\/\//i.test(settings.apiBaseUrl)) throw Object.assign(new Error("API 地址格式不正确"), { code: "BAD_API_URL" });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(settings.apiBaseUrl.replace(/\/$/, "") + "/models", { headers: { authorization: "Bearer " + apiKey }, signal: controller.signal });
    if (response.status === 401 || response.status === 403) return { ok: false, message: "API Key 无效或没有权限" };
    if (response.status === 429) return { ok: false, message: "服务已限速，请稍后再试；本次检查不计入三次询问" };
    if (!response.ok) return { ok: false, message: `服务返回 HTTP ${response.status}，请核对 API 地址` };
    return { ok: true, message: `连接成功；已配置模型 ${settings.apiModel}。本次检查不计入三次询问。` };
  } catch {
    return { ok: false, message: "无法连接 API 地址，请检查网络与服务商地址" };
  } finally { clearTimeout(timer); }
}

async function initDatabase() {
  SQL = await initSqlJs({ locateFile: file => path.join(app.getAppPath(), "node_modules", "sql.js", "dist", file) });
  dbPath = path.join(app.getPath("userData"), "argument-clinic.sqlite");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = fs.existsSync(dbPath) ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  schema();
  if (!get("SELECT COUNT(*) AS count FROM projects").count) {
    transaction(() => {
      createProjectInternal({
        name: "示例｜短视频使用与学习投入",
        thesisTitle: "短视频使用对大学生学习投入的影响研究",
        researchQuestion: "短视频使用如何影响本科生的学习投入？",
        label: "示例初稿",
        content: SAMPLE_TEXT,
        sourceName: "应用内置示例（虚构）"
      });
    });
  }
  persist();
}

function updateIssueState(issueId, state) {
  run("UPDATE issues SET state=?, updated_at=? WHERE id=?", [state, now(), issueId]);
}

const AUDIT_PROMPT = [
  "你是严谨的本科毕业论文审稿人，服务对象主要来自人文社科、管理、教育类本科专业。",
  "任务：只检查所给文本中可直接定位的论证问题，包括证据缺失、证据不足、推理跳跃、缺少反方考虑、核心概念不清。",
  "禁止代写正文，禁止补造文献、作者、数据、引文，禁止判断未提供的外部事实真伪。",
  "每条问题必须引用原文中的一小段连续文字，quote 必须是输入文本的逐字子串，不得改写或添加省略号。",
  "只报告最多 8 个最有价值的问题；如果没有足够依据，可以少报或不报。",
  "只输出一个 JSON 对象，不要 Markdown。格式：{\"items\":[{\"type\":\"evidence_missing|evidence_weak|reasoning_gap|counterargument|concept_unclear\",\"severity\":1,\"quote\":\"原文子串\",\"section\":\"章节名，未知则写未标注章节\",\"title\":\"短标题\",\"diagnosis\":\"具体指出缺失什么及为何影响论证\",\"question\":\"向作者提出一个可回答的追问\",\"evidence_tip\":\"作者应补充何种证据或说明\"}]}.",
  "severity: 1=提示，2=重要，3=关键。用中文回答。"
].join("\n");

async function callAudit(payload) {
  const project = get("SELECT * FROM projects WHERE id=?", [payload.projectId]);
  const version = get("SELECT * FROM versions WHERE id=? AND project_id=?", [payload.versionId, payload.projectId]);
  if (!project || !version) throw new Error("请选择有效的论文和版本");
  const original = String(payload.text || version.content || "").trim();
  if (original.length < 80) throw new Error("请至少提供 80 个字符的正文后再体检");
  if (original.length > 16000) throw new Error("单次体检最多 16000 个字符，请缩小体检范围");
  const masked = maskSensitive(original);
  const maskedCount = masked === original ? 0 : 1;
  const settings = getSettingsInternal();
  let result;
  let mode = payload.forceDemo ? "demo" : "live";
  let model = "";
  if (mode === "demo") {
    result = mockAudit(masked);
    model = "内置演示规则（非真实 AI）";
  } else {
    if (settings.usageCount >= settings.usageLimit) throw Object.assign(new Error(`当前用户已完成 ${settings.usageLimit} 次真实模型询问，额度已用完`), { code: "USAGE_LIMIT" });
    const apiKey = getApiKeyInternal();
    if (!/^https?:\/\//i.test(settings.apiBaseUrl)) throw Object.assign(new Error("API 地址必须以 http:// 或 https:// 开头"), { code: "BAD_API_URL" });
    model = settings.apiModel;
    const usageId = transaction(() => {
      run("INSERT INTO ai_usage(provider,model,status,used_at) VALUES(?,?,?,?)", [settings.apiBaseUrl, model, "started", now()]);
      return get("SELECT last_insert_rowid() AS id").id;
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    let upstreamStatus = 0;
    try {
      const response = await fetch(settings.apiBaseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json", authorization: "Bearer " + apiKey },
        body: JSON.stringify({
          model, temperature: 0.1, max_tokens: 2600,
          response_format: { type: "json_object" },
          messages: [{ role: "system", content: AUDIT_PROMPT }, { role: "user", content: "待体检论文文本：\n\n" + masked }]
        })
      });
      upstreamStatus = response.status;
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) throw Object.assign(new Error("API Key 无效或没有调用该模型的权限"), { code: "API_KEY_INVALID" });
      if (response.status === 429) throw Object.assign(new Error("模型服务已限速，本次请求已计数，请检查额度与限流说明"), { code: "UPSTREAM_RATE_LIMITED" });
      if (!response.ok) throw Object.assign(new Error(data?.error?.message || data?.message || `模型服务返回 ${response.status}`), { code: "UPSTREAM_ERROR" });
      result = data?.choices?.[0]?.message?.content;
      if (!result) throw Object.assign(new Error("模型没有返回可用内容"), { code: "EMPTY_MODEL_RESPONSE" });
      try { normalizeItems(result, masked); }
      catch { throw Object.assign(new Error("模型返回的结构化结果无法解析；本次询问已计数，请稍后重试"), { code: "MODEL_JSON_INVALID" }); }
      transaction(() => { run("UPDATE ai_usage SET status='success',error_code='' WHERE id=?", [usageId]); });
    } catch (error) {
      const code = error.name === "AbortError" ? "TIMEOUT" : error.code || "NETWORK_ERROR";
      const friendly = error.name === "AbortError" ? "模型响应超时；本次询问已计数，当前论文和设置均已保留" : "无法连接模型服务，请检查网络和 API 地址；本次询问已计数，当前文字已保留";
      transaction(() => { run("UPDATE ai_usage SET status='failed',error_code=? WHERE id=?", [code, usageId]); });
      if (error.name === "AbortError") throw Object.assign(new Error(friendly), { code });
      if (["API_KEY_INVALID", "UPSTREAM_RATE_LIMITED", "UPSTREAM_ERROR", "EMPTY_MODEL_RESPONSE", "MODEL_JSON_INVALID"].includes(error.code)) throw error;
      throw Object.assign(new Error(friendly), { code: "NETWORK_ERROR" });
    } finally { clearTimeout(timer); }
  }
  const items = normalizeItems(result, masked);
  return transaction(() => {
    const created = now();
    run("INSERT INTO audit_runs(project_id,version_id,scope_title,status,mode,model,sent_text,masked_count,result_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      [payload.projectId, payload.versionId, String(payload.scopeTitle || "全文").slice(0, 80), "success", mode, model, masked, maskedCount, JSON.stringify(result), created]);
    const runId = get("SELECT last_insert_rowid() AS id").id;
    const previous = all("SELECT * FROM issues WHERE project_id=? AND state IN ('open','responded')", [payload.projectId]);
    const matched = matchIssues(previous, items);
    let retained = 0;
    const matchedIds = new Set();
    for (const item of matched) {
      if (item.matched_id) {
        matchedIds.add(item.matched_id);
        retained++;
        run(`UPDATE issues SET version_id=?,last_seen_run_id=?,resolved_run_id=NULL,type=?,severity=?,quote=?,section=?,title=?,diagnosis=?,question=?,evidence_tip=?,updated_at=? WHERE id=?`,
          [payload.versionId, runId, item.type, item.severity, item.quote, item.section, item.title, item.diagnosis, item.question, item.evidence_tip, created, item.matched_id]);
      } else {
        run(`INSERT INTO issues(project_id,version_id,first_run_id,last_seen_run_id,type,severity,quote,section,title,diagnosis,question,evidence_tip,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [payload.projectId, payload.versionId, runId, runId, item.type, item.severity, item.quote, item.section, item.title, item.diagnosis, item.question, item.evidence_tip, "open", created, created]);
      }
    }
    let notDetected = 0;
    for (const old of previous) if (!matchedIds.has(old.id)) {
      notDetected++;
      run("UPDATE issues SET state='not_detected',resolved_run_id=?,updated_at=? WHERE id=?", [runId, created, old.id]);
    }
    const newCount = items.length - retained;
    run("UPDATE audit_runs SET new_count=?,retained_count=?,not_detected_count=? WHERE id=?", [newCount, retained, notDetected, runId]);
    run("UPDATE projects SET updated_at=? WHERE id=?", [created, payload.projectId]);
    const saved = get("SELECT * FROM audit_runs WHERE id=?", [runId]);
    return { ...saved, usage_used: get("SELECT COUNT(*) AS count FROM ai_usage").count, usage_limit: 3 };
  });
}

async function importDocument() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "导入论文文字", properties: ["openFile"],
    filters: [{ name: "支持的文稿", extensions: ["docx", "txt", "md", "markdown"] }, { name: "所有文件", extensions: ["*"] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const file = result.filePaths[0];
  const ext = path.extname(file).toLowerCase();
  if (![".docx", ".txt", ".md", ".markdown"].includes(ext)) throw new Error("当前支持 DOCX、TXT 和 Markdown 文件");
  if (fs.statSync(file).size > 8 * 1024 * 1024) throw new Error("文稿文件超过 8 MB，请精简后再导入");
  let text;
  if (ext === ".docx") text = (await mammoth.extractRawText({ buffer: fs.readFileSync(file) })).value;
  else text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  text = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new Error("没有从文件中读取到文字");
  return { name: path.basename(file), text: text.slice(0, 300000) };
}

function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[ch])); }

function reportHtml(runId) {
  const audit = get("SELECT * FROM audit_runs WHERE id=?", [runId]);
  if (!audit) throw new Error("报告不存在");
  const project = get("SELECT * FROM projects WHERE id=?", [audit.project_id]);
  const issues = all("SELECT * FROM issues WHERE last_seen_run_id=? ORDER BY severity DESC,id", [runId]);
  const notDetected = all("SELECT * FROM issues WHERE resolved_run_id=? ORDER BY severity DESC,id", [runId]);
  const mode = audit.mode === "live" ? `真实模型：${audit.model || "云端模型"}` : "演示分析（非真实 AI，不用于正式结论）";
  const cards = issues.map((issue, index) => `<section class="issue"><div class="meta"><b>${index + 1}. ${escapeHtml(issue.title)}</b><span>${escapeHtml(issue.type)} · 严重度 ${issue.severity}</span></div><blockquote>${escapeHtml(issue.quote || "（未定位到原文片段）")}</blockquote><p><b>诊断：</b>${escapeHtml(issue.diagnosis)}</p><p><b>追问：</b>${escapeHtml(issue.question)}</p><p><b>建议补充：</b>${escapeHtml(issue.evidence_tip)}</p></section>`).join("");
  const oldCards = notDetected.map(issue => `<li>${escapeHtml(issue.title)}：${escapeHtml(issue.quote || "未定位原句")}</li>`).join("");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>@page{size:A4;margin:18mm 17mm}body{font-family:"Microsoft YaHei",sans-serif;color:#1d2924;line-height:1.75;font-size:10.5pt}h1{font-family:"SimSun",serif;font-size:22pt;margin:0 0 6px}p{margin:5px 0}.kicker{color:#176b5b;font-weight:700;letter-spacing:2px}.meta{display:flex;justify-content:space-between;border-bottom:1px solid #d4d9d5;padding-bottom:6px}.summary{background:#eef4f1;padding:10px 14px;margin:14px 0}.issue{break-inside:avoid;border:1px solid #d9dfdb;padding:10px 13px;margin:10px 0}blockquote{margin:8px 0;padding:7px 10px;background:#f6f4ee;border-left:3px solid #b88a45}.muted{color:#66726b;font-size:9pt}.resolved{margin:16px 0;padding:10px 16px;background:#f7f5ef;border:1px solid #dedbd1}footer{margin-top:18px;border-top:1px solid #d4d9d5;padding-top:8px;color:#66726b;font-size:9pt}</style><body><div class="kicker">ARGUMENT CLINIC · 论证体检报告</div><h1>${escapeHtml(project.thesis_title || project.name)}</h1><p>${escapeHtml(project.discipline)} · ${escapeHtml(audit.scope_title)} · ${escapeHtml(audit.created_at.slice(0,10))}</p><div class="summary"><b>本轮概览：</b>本轮共检出 ${issues.length} 项（新增 ${audit.new_count}，持续 ${audit.retained_count}），上轮问题中本轮未再检出 ${audit.not_detected_count} 项。<br><b>分析方式：</b>${escapeHtml(mode)}。${audit.masked_count ? "发送前已在本机进行隐私脱敏。" : ""}</div><p class="muted">说明：本报告只基于所提交文本进行论证提示，不代表事实真伪核验，也不能保证发现全部问题。AI 不提供论文代写或虚构文献。</p><h3>本轮检出的问题</h3>${cards || "<p>本次分析没有发现可定位的问题。</p>"}${notDetected.length ? `<div class="resolved"><b>上轮问题中本轮未再检出（不等于已经证明解决）</b><ul>${oldCards}</ul></div>` : ""}<footer>由论文论证体检台在本机生成 · 请结合导师意见与论文原文审慎判断</footer></body></html>`;
}

async function exportReport(runId) {
  const result = await dialog.showSaveDialog(mainWindow, { title: "导出体检报告", defaultPath: `论证体检报告-${new Date().toISOString().slice(0,10)}.pdf`, filters: [{ name: "PDF 文档", extensions: ["pdf"] }] });
  if (result.canceled || !result.filePath) return null;
  const report = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await report.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(reportHtml(runId)));
  const pdf = await report.webContents.printToPDF({ printBackground: true, pageSize: "A4", margins: { top: 0.5, bottom: 0.5, left: 0.4, right: 0.4 } });
  fs.writeFileSync(result.filePath, pdf);
  report.destroy();
  return result.filePath;
}

function registerIpc() {
  ipcMain.handle("db:dashboard", () => {
    const projects = listProjectsInternal();
    const stats = get("SELECT (SELECT COUNT(*) FROM projects) AS projects,(SELECT COUNT(*) FROM versions) AS versions,(SELECT COUNT(*) FROM audit_runs) AS runs,(SELECT COUNT(*) FROM issues WHERE state IN ('open','responded')) AS active,(SELECT COUNT(*) FROM issues WHERE state='responded') AS responded") || {};
    return { projects: projects.slice(0, 5), stats, settings: getSettingsInternal() };
  });
  ipcMain.handle("db:projects", () => listProjectsInternal());
  ipcMain.handle("db:create-project", (_, data) => transaction(() => createProjectInternal(data)));
  ipcMain.handle("db:update-project", (_, { id, data }) => transaction(() => {
    const current = get("SELECT * FROM projects WHERE id=?", [id]); if (!current) throw new Error("项目不存在");
    run("UPDATE projects SET name=?,thesis_title=?,discipline=?,research_question=?,updated_at=? WHERE id=?", [String(data.name ?? current.name).trim().slice(0,100), String(data.thesisTitle ?? current.thesis_title).trim().slice(0,200), String(data.discipline ?? current.discipline).trim().slice(0,80), String(data.researchQuestion ?? current.research_question).trim().slice(0,500), now(), id]);
    return getProjectInternal(id);
  }));
  ipcMain.handle("db:delete-project", (_, id) => transaction(() => { run("DELETE FROM projects WHERE id=?", [id]); return true; }));
  ipcMain.handle("db:get-project", (_, id) => getProjectInternal(id));
  ipcMain.handle("db:create-version", (_, { projectId, data }) => transaction(() => createVersionInternal(projectId, data)));
  ipcMain.handle("db:update-version", (_, { id, data }) => transaction(() => {
    const current = get("SELECT * FROM versions WHERE id=?", [id]); if (!current) throw new Error("版本不存在");
    const content = String(data.content ?? current.content).trim(); if (!content) throw new Error("版本内容不能为空");
    run("UPDATE versions SET label=?,content=?,word_count=?,updated_at=? WHERE id=?", [String(data.label ?? current.label).trim().slice(0,60), content, content.replace(/\s/g,"").length, now(), id]);
    return get("SELECT * FROM versions WHERE id=?", [id]);
  }));
  ipcMain.handle("db:delete-version", (_, id) => transaction(() => { run("DELETE FROM versions WHERE id=?", [id]); return true; }));
  ipcMain.handle("db:list-issues", (_, { projectId, filter }) => listIssuesInternal(projectId, filter));
  ipcMain.handle("db:update-issue", (_, { id, data }) => transaction(() => {
    const issue = get("SELECT * FROM issues WHERE id=?", [id]); if (!issue) throw new Error("问题不存在");
    if (data.state && ["open","responded","ignored"].includes(data.state)) updateIssueState(id, data.state);
    if (data.state === "open") run("UPDATE issues SET resolved_run_id=NULL WHERE id=?",[id]);
    return get("SELECT * FROM issues WHERE id=?", [id]);
  }));
  ipcMain.handle("db:delete-issue", (_, id) => transaction(() => { run("DELETE FROM issues WHERE id=?", [id]); return true; }));
  ipcMain.handle("db:add-evidence", (_, { issueId, data }) => transaction(() => {
    const content = String(data.content || "").trim(); if (!content) throw new Error("回应或证据内容不能为空");
    const issue = get("SELECT * FROM issues WHERE id=?", [issueId]); if (!issue) throw new Error("问题不存在");
    const t = now(); run("INSERT INTO evidence(issue_id,kind,content,source,created_at,updated_at) VALUES(?,?,?,?,?,?)", [issueId, String(data.kind || "证据笔记").slice(0,20), content, String(data.source || "").trim().slice(0,200), t, t]);
    if (issue.state !== "ignored") updateIssueState(issueId, "responded");
    return get("SELECT * FROM evidence WHERE id=last_insert_rowid()");
  }));
  ipcMain.handle("db:update-evidence", (_, { id, data }) => transaction(() => {
    const item = get("SELECT * FROM evidence WHERE id=?", [id]); if (!item) throw new Error("记录不存在");
    run("UPDATE evidence SET kind=?,content=?,source=?,updated_at=? WHERE id=?", [String(data.kind ?? item.kind).slice(0,20), String(data.content ?? item.content).trim(), String(data.source ?? item.source).trim().slice(0,200), now(), id]);
    return get("SELECT * FROM evidence WHERE id=?", [id]);
  }));
  ipcMain.handle("db:delete-evidence", (_, id) => transaction(() => {
    const item = get("SELECT issue_id FROM evidence WHERE id=?", [id]); if (!item) return true;
    run("DELETE FROM evidence WHERE id=?", [id]);
    const left = get("SELECT COUNT(*) AS count FROM evidence WHERE issue_id=?", [item.issue_id]).count;
    const issue = get("SELECT state FROM issues WHERE id=?", [item.issue_id]);
    if (!left && issue?.state === "responded") updateIssueState(item.issue_id, "open");
    return true;
  }));
  ipcMain.handle("db:list-runs", (_, projectId) => all("SELECT * FROM audit_runs WHERE project_id=? ORDER BY id DESC", [projectId]));
  ipcMain.handle("db:get-run", (_, id) => {
    const audit = get("SELECT * FROM audit_runs WHERE id=?", [id]); if (!audit) throw new Error("报告不存在");
    return {
      audit,
      issues: all("SELECT * FROM issues WHERE last_seen_run_id=? ORDER BY severity DESC,id", [id]),
      notDetected: all("SELECT * FROM issues WHERE resolved_run_id=? ORDER BY severity DESC,id", [id])
    };
  });
  ipcMain.handle("db:delete-run", (_, id) => transaction(() => { run("DELETE FROM issues WHERE first_run_id=?", [id]); run("DELETE FROM audit_runs WHERE id=?", [id]); return true; }));
  ipcMain.handle("db:get-settings", () => getSettingsInternal());
  ipcMain.handle("db:save-settings", (_, data) => transaction(() => saveSettingsInternal(data)));
  ipcMain.handle("api:test", () => testApiConnection());
  ipcMain.handle("file:import", importDocument);
  ipcMain.handle("ai:audit", (_, payload) => callAudit(payload));
  ipcMain.handle("report:export", (_, id) => exportReport(id));
  ipcMain.handle("app:open-data", () => shell.openPath(path.dirname(dbPath)));
  ipcMain.handle("app:info", () => ({ version: app.getVersion(), dataPath: dbPath, platform: process.platform }));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1160, minHeight: 720, show: false,
    backgroundColor: "#f4f1e9", title: "论文论证体检台",
    icon: path.join(__dirname, "..", "assets", "icon.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  mainWindow.setMenu(null);
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (process.env.CLINIC_SMOKE_OUTPUT) {
    mainWindow.webContents.once("did-finish-load", async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      try {
        await wait(1400);
        const output = process.env.CLINIC_SMOKE_OUTPUT;
        fs.mkdirSync(output, { recursive: true });
        const first = await mainWindow.webContents.capturePage();
        fs.writeFileSync(path.join(output, "01-welcome.png"), first.toPNG());
        await mainWindow.webContents.executeJavaScript("document.querySelector('#finishOnboard')?.click()");
        await wait(900);
        fs.writeFileSync(path.join(output, "02-dashboard.png"), (await mainWindow.webContents.capturePage()).toPNG());
        const flow = await mainWindow.webContents.executeJavaScript(`(async()=>{const liveUrl=${JSON.stringify(process.env.CLINIC_SMOKE_LIVE_URL || "")};const projects=await window.clinic.listProjects();const p=projects[0];const detail=await window.clinic.getProject(p.id);const v=detail.versions[0];const run=await window.clinic.audit({projectId:p.id,versionId:v.id,text:v.content,scopeTitle:"全文",forceDemo:true});const issues=await window.clinic.listIssues(p.id,"active");await window.clinic.saveSettings({apiKey:"sk-smoke-secret-must-not-leak",apiBaseUrl:liveUrl||"https://api.deepseek.com/v1",apiModel:"smoke-model"});const secured=await window.clinic.getSettings();let live=null;if(liveUrl){let ok=0;let fourth="";for(let i=0;i<3;i++){const r=await window.clinic.audit({projectId:p.id,versionId:v.id,text:v.content,scopeTitle:"全文",forceDemo:false});if(r.mode==="live")ok++;}try{await window.clinic.audit({projectId:p.id,versionId:v.id,text:v.content,scopeTitle:"全文",forceDemo:false});}catch(e){fourth=e.message||String(e);}const end=await window.clinic.getSettings();live={successfulCalls:ok,fourthBlocked:fourth.includes("额度已用完"),usageCount:end.usageCount};}return {project:p.id,version:v.id,run:run.id,newCount:run.new_count,issues:issues.length,title:document.title,keyStoredEncrypted:secured.hasApiKey&&!JSON.stringify(secured).includes("sk-smoke-secret-must-not-leak"),live,bodyText:document.body.innerText.slice(0,200)}})()`);
        fs.writeFileSync(path.join(output, "smoke-result.json"), JSON.stringify(flow, null, 2));
        await mainWindow.webContents.executeJavaScript("document.querySelector('[data-route=\"settings\"]').click()");
        await wait(900);
        fs.writeFileSync(path.join(output, "05-settings.png"), (await mainWindow.webContents.capturePage()).toPNG());
        await mainWindow.webContents.executeJavaScript("document.querySelector('[data-route=\"audit\"]').click()");
        await wait(900);
        fs.writeFileSync(path.join(output, "03-audit.png"), (await mainWindow.webContents.capturePage()).toPNG());
        await mainWindow.webContents.executeJavaScript("document.querySelector('[data-route=\"issues\"]').click()");
        await wait(900);
        fs.writeFileSync(path.join(output, "04-issues.png"), (await mainWindow.webContents.capturePage()).toPNG());
      } catch (error) {
        fs.mkdirSync(process.env.CLINIC_SMOKE_OUTPUT, { recursive: true });
        fs.writeFileSync(path.join(process.env.CLINIC_SMOKE_OUTPUT, "smoke-error.txt"), error.stack || String(error));
        process.exitCode = 1;
      } finally { app.quit(); }
    });
  }
}

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  if (process.env.CLINIC_SMOKE_USERDATA) app.setPath("userData", process.env.CLINIC_SMOKE_USERDATA);
  app.on("second-instance", () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    try { appConfig = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "src", "app.config.json"), "utf8")); } catch { appConfig = {}; }
    await initDatabase();
    registerIpc();
    createWindow();
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  }).catch(error => { dialog.showErrorBox("启动失败", error.stack || String(error)); app.quit(); });
}
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", () => { if (db) { try { persist(); db.close(); } catch {} } });
