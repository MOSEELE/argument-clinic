"use strict";

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[ch]));
const fmt = value => value ? new Date(value).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "尚无记录";
const TYPE = { evidence_missing: "缺少证据", evidence_weak: "证据不足", reasoning_gap: "推理跳跃", counterargument: "缺少反方考虑", concept_unclear: "概念不清" };
const STATE = { open: "待回应", responded: "已有回应", not_detected: "本轮未再检出", ignored: "暂不处理" };
const SEVERITY = { 1: "提示", 2: "重要", 3: "关键" };
const state = {
  route: "dashboard", projects: [], currentProjectId: Number(localStorage.getItem("currentProjectId")) || null,
  currentProject: null, settings: null, appInfo: null, issueFilter: "active", selectedIssueId: null,
  selectedRunId: null, auditVersionId: null, auditText: "", auditScopeTitle: "全文", auditStatus: null
};

function toast(message, kind = "") {
  const node = document.createElement("div"); node.className = "toast " + kind; node.textContent = message;
  $("#toastRoot").appendChild(node); setTimeout(() => node.remove(), 4200);
}
function closeModal() { $("#modalRoot").innerHTML = ""; }
function showModal(html) {
  $("#modalRoot").innerHTML = `<div class="modal-backdrop"><div class="modal">${html}</div></div>`;
  document.querySelectorAll(".modal-close,[data-close]").forEach(button => button.addEventListener("click", closeModal));
  $("#modalRoot .modal-backdrop").addEventListener("mousedown", event => { if (event.target.classList.contains("modal-backdrop")) closeModal(); });
}
function confirmAction(title, text, confirmLabel = "确认", danger = false) {
  return new Promise(resolve => {
    showModal(`<div class="modal-head"><h2>${esc(title)}</h2><button class="modal-close">×</button></div><p>${esc(text)}</p><div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn ${danger ? "danger" : "primary"}" id="confirmOk">${esc(confirmLabel)}</button></div>`);
    $("#confirmOk").onclick = () => { closeModal(); resolve(true); };
    document.querySelectorAll("[data-close],.modal-close").forEach(button => button.addEventListener("click", () => resolve(false)));
  });
}
function loading(show, text) { $("#loadingCurtain").hidden = !show; if (text) $("#loadingText").textContent = text; }

async function init() {
  const [dashboard, settings, appInfo] = await Promise.all([window.clinic.dashboard(), window.clinic.getSettings(), window.clinic.appInfo()]);
  state.projects = dashboard.projects; state.settings = settings; state.appInfo = appInfo;
  if (!state.currentProjectId || !state.projects.some(project => project.id === state.currentProjectId)) state.currentProjectId = state.projects[0]?.id || null;
  $("#appVersion").textContent = appInfo.version;
  await loadCurrentProject();
  bindNavigation(); bindQuickNew(); await render();
  if (!settings.onboardingDone) showOnboarding();
}
async function refreshProjects() { state.projects = await window.clinic.listProjects(); refreshNavCount(); }
async function refreshNavCount() {
  const dashboard = await window.clinic.dashboard(); const count = dashboard.stats?.active || 0;
  $("#issueNavCount").textContent = count; $("#issueNavCount").hidden = !count;
}
async function loadCurrentProject() {
  if (!state.currentProjectId) { state.currentProject = null; $("#contextName").textContent = "尚未选择论文"; return; }
  try {
    state.currentProject = await window.clinic.getProject(state.currentProjectId);
    localStorage.setItem("currentProjectId", String(state.currentProjectId));
    $("#contextName").textContent = state.currentProject.project.name;
  } catch { state.currentProject = null; state.currentProjectId = null; }
}
function bindNavigation() {
  document.querySelectorAll("[data-route]").forEach(button => button.addEventListener("click", async () => {
    state.route = button.dataset.route; state.auditStatus = null; await render();
  }));
}
function bindQuickNew() { $("#quickNew").addEventListener("click", () => openProjectModal()); }

const HEAD = {
  dashboard: ["工作台", "让每个结论都经得起追问"],
  projects: ["论文库", "管理论文与修改版本"],
  audit: ["AI 论证体检", "把问题定位到原句"],
  issues: ["修改闭环", "从发现问题到补充证据"],
  reports: ["体检档案", "看见每一轮修改的变化"],
  settings: ["设置与帮助", "透明说明数据与模型边界"]
};
async function render() {
  document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.route === state.route));
  $("#pageEyebrow").textContent = HEAD[state.route][0]; $("#pageTitle").textContent = HEAD[state.route][1];
  if (!["projects"].includes(state.route) && !state.currentProject && state.currentProjectId) await loadCurrentProject();
  try {
    if (state.route === "dashboard") await renderDashboard();
    else if (state.route === "projects") await renderProjects();
    else if (state.route === "audit") await renderAudit();
    else if (state.route === "issues") await renderIssues();
    else if (state.route === "reports") await renderReports();
    else await renderSettings();
  } catch (error) { $("#view").innerHTML = `<div class="card empty"><div class="empty-mark">!</div><h3>这一页暂时没有加载成功</h3><p>${esc(error.message || error)}</p><button class="btn primary" onclick="location.reload()">重新载入</button></div>`; }
}

async function renderDashboard() {
  const data = await window.clinic.dashboard(); state.projects = data.projects; refreshNavCount();
  const latest = data.projects[0]; const stats = data.stats;
  $("#view").innerHTML = `
    <section class="hero"><div class="hero-copy"><div class="hero-kicker">FINAL THESIS · EVIDENCE & REASONING</div><h2>好论证，不只要写得顺<br>更要经得起追问</h2><p>从毕业论文中定位缺少证据、推理跳跃与概念模糊之处。AI 只做审稿人与追问者，修改权始终在你手中。</p><div class="toolbar"><button class="btn primary" id="heroAudit">开始一轮体检 <span>→</span></button>${latest ? `<button class="btn outline" id="heroOpen">打开最近论文</button>` : ""}</div></div><div class="hero-stamp"><div><strong>论证</strong><small>EVIDENCE · LOGIC · REVISION</small></div></div></section>
    <div class="stats-grid"><div class="card stat"><div><span>论文项目</span><strong>${stats.projects || 0}</strong></div><div class="stat-icon">▤</div></div><div class="card stat"><div><span>文稿版本</span><strong>${stats.versions || 0}</strong></div><div class="stat-icon">◫</div></div><div class="card stat"><div><span>体检次数</span><strong>${stats.runs || 0}</strong></div><div class="stat-icon" style="background:var(--gold-pale);color:var(--gold)">◎</div></div><div class="card stat"><div><span>正在追踪的问题</span><strong>${stats.active || 0}</strong></div><div class="stat-icon" style="background:var(--rust-pale);color:var(--rust)">◇</div></div></div>
    <div class="dashboard-grid"><div class="card panel"><div class="panel-head"><h3>最近的论文</h3><button class="link" id="allProjects">查看全部 →</button></div>${data.projects.length ? data.projects.map(project => `<div class="project-row" data-project="${project.id}"><div class="paper-icon">文</div><div class="row-main"><div class="row-title">${esc(project.name)}</div><div class="row-sub">${esc(project.latest_version || "尚无版本")} · ${project.active_issue_count} 个待处理问题 · ${fmt(project.last_audit_at)}</div></div><span class="pill ${project.active_issue_count ? "gold" : "green"}">${project.active_issue_count ? "修改中" : project.run_count ? "待复查" : "待体检"}</span></div>`).join("") : `<div class="empty"><p>还没有论文项目，先创建第一个。</p></div>`}</div>
    <div class="card panel"><div class="panel-head"><h3>三步形成修改闭环</h3></div><div class="guide-list"><div class="guide-step"><span class="guide-num">1</span><div><strong>导入或保存论文版本</strong><small>整篇保存在本机，历史稿不会被覆盖</small></div></div><div class="guide-step"><span class="guide-num">2</span><div><strong>选择章节并做论证体检</strong><small>只发送脱敏后的所选文字，AI 不代写</small></div></div><div class="guide-step"><span class="guide-num">3</span><div><strong>回应追问，再复查</strong><small>补充证据并保留记录，比较问题变化</small></div></div></div></div></div>`;
  $("#heroAudit").onclick = async () => { state.route = "audit"; await render(); };
  if ($("#heroOpen")) $("#heroOpen").onclick = async () => { state.currentProjectId = latest.id; await loadCurrentProject(); state.route = "projects"; await render(); };
  $("#allProjects").onclick = async () => { state.route = "projects"; await render(); };
  document.querySelectorAll("[data-project]").forEach(node => node.onclick = async () => { state.currentProjectId = Number(node.dataset.project); await loadCurrentProject(); state.route = "projects"; await render(); });
}

function openProjectModal(project = null) {
  const editing = Boolean(project);
  showModal(`<div class="modal-head"><h2>${editing ? "编辑论文信息" : "新建论文项目"}</h2><button class="modal-close">×</button></div><p>${editing ? "修改论文的基本研究信息，不会改变已有版本与体检历史。" : "先建立一个论文项目。初稿可以在下一步粘贴或从 DOCX、TXT、Markdown 导入。"}</p><div class="form-group"><label>项目简称</label><input type="text" id="projectName" value="${esc(project?.name || "")}" placeholder="例如：乡村旅游中的青年参与研究"></div><div class="form-group"><label>论文题目（可选）</label><input type="text" id="thesisTitle" value="${esc(project?.thesis_title || "")}" placeholder="填写完整论文题目"></div><div class="form-group"><label>学科类型</label><select id="discipline"><option>人文社科 / 管理 / 教育</option><option>社会学 / 公共管理</option><option>教育学 / 心理学</option><option>经济管理 / 商科</option></select></div><div class="form-group"><label>核心研究问题（可选）</label><textarea id="researchQuestion" placeholder="这篇论文试图回答什么？">${esc(project?.research_question || "")}</textarea></div>${editing ? "" : `<div class="form-group"><label>初稿正文（可选）</label><textarea id="initialContent" placeholder="可以直接粘贴摘要、绪论或完整初稿；也可以创建后导入文件。"></textarea><div class="hint">初稿会保存在本机 SQLite 数据库，不会自动上传。</div></div>`}<div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="saveProject">${editing ? "保存修改" : "创建论文"}</button></div>`);
  if (editing) $("#discipline").value = project.discipline;
  $("#saveProject").onclick = async () => {
    const data = { name: $("#projectName").value.trim(), thesisTitle: $("#thesisTitle").value.trim(), discipline: $("#discipline").value, researchQuestion: $("#researchQuestion").value.trim() };
    if (!data.name) return toast("请填写项目简称", "warn");
    try {
      if (editing) await window.clinic.updateProject(project.id, data);
      else { data.content = $("#initialContent").value.trim(); data.label = "初稿"; await window.clinic.createProject(data); }
      closeModal(); await refreshProjects(); if (!state.currentProjectId && state.projects[0]) state.currentProjectId = state.projects[0].id;
      await loadCurrentProject(); state.route = "projects"; await render(); toast(editing ? "论文信息已更新" : "论文项目已创建");
    } catch (error) { toast(error.message, "error"); }
  };
}
function openVersionModal(projectId, version = null) {
  const editing = Boolean(version);
  showModal(`<div class="modal-head"><h2>${editing ? "编辑论文版本" : "保存新版本"}</h2><button class="modal-close">×</button></div><p>${editing ? "修改当前版本的内容。若这是体检依据，建议用“保存新版本”保留修改前后对照。" : "修改不会覆盖旧稿。新版本可只粘贴一个修改后的章节。"}</p><div class="form-group"><label>版本名称</label><input type="text" id="versionLabel" value="${esc(version?.label || "修改稿")}" placeholder="例如：补充文献证据后的二稿"></div><div class="form-group"><label>正文</label><textarea id="versionContent" style="min-height:260px;font-family:SimSun,serif" placeholder="粘贴论文正文…">${esc(version?.content || "")}</textarea></div><div class="toolbar"><button class="btn secondary small" id="importVersion">从文件导入</button><span class="small-text muted" id="importName">${esc(version?.source_name || "支持 DOCX / TXT / Markdown")}</span></div><div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="saveVersion">${editing ? "保存版本" : "创建版本"}</button></div>`);
  $("#importVersion").onclick = async () => { try { const item = await window.clinic.importFile(); if (item) { $("#versionContent").value = item.text; $("#importName").textContent = item.name; } } catch (error) { toast(error.message, "error"); } };
  $("#saveVersion").onclick = async () => {
    const data = { label: $("#versionLabel").value.trim() || "未命名版本", content: $("#versionContent").value.trim(), source_name: editing ? version.source_name : ($("#importName").textContent.startsWith("支持") ? "手动输入" : $("#importName").textContent) };
    if (!data.content) return toast("请粘贴或导入正文", "warn");
    try {
      if (editing) await window.clinic.updateVersion(version.id, data); else await window.clinic.createVersion(projectId, data);
      closeModal(); state.currentProjectId = projectId; await refreshProjects(); await loadCurrentProject(); await render(); toast(editing ? "版本已保存" : "新版本已保存在本机");
    } catch (error) { toast(error.message, "error"); }
  };
}
async function renderProjects() {
  await refreshProjects();
  if (!state.currentProjectId && state.projects[0]) state.currentProjectId = state.projects[0].id;
  await loadCurrentProject();
  const project = state.currentProject?.project, versions = state.currentProject?.versions || [], latest = state.currentProject?.latestRun;
  $("#view").innerHTML = `<div class="view-head"><div><h2>论文与版本</h2><p>每次较大的修改都保存成新版本，才能看清论证如何变好。</p></div><button class="btn primary" id="newProject">＋ 新建论文</button></div>
    <div class="split"><div class="card project-list">${state.projects.length ? state.projects.map(item => `<div class="project-list-item ${item.id === state.currentProjectId ? "active" : ""}" data-pick="${item.id}"><strong>${esc(item.name)}</strong><small>${item.version_count} 个版本 · ${item.active_issue_count} 个待处理</small></div>`).join("") : `<div class="empty"><p>还没有论文项目</p></div>`}</div>
    <div class="card project-detail">${project ? `<div class="detail-title"><div><h2>${esc(project.thesis_title || project.name)}</h2><div class="meta-line">${esc(project.discipline)} · 创建于 ${fmt(project.created_at)}</div></div><button class="btn secondary small" id="editProject">编辑信息</button></div><div class="info-grid"><div class="info-box"><span>项目简称</span><strong>${esc(project.name)}</strong></div><div class="info-box"><span>核心研究问题</span><strong>${esc(project.research_question || "尚未填写，可在“编辑信息”中补充")}</strong></div></div><div class="panel-head"><h3>文稿版本</h3><button class="btn primary small" id="newVersion">＋ 保存新版本</button></div>${versions.length ? versions.map(version => `<div class="version-row"><div class="paper-icon">稿</div><div class="row-main"><div class="row-title">${esc(version.label)} <span class="pill">${version.word_count} 字</span></div><div class="row-sub">${esc(version.source_name)} · ${fmt(version.updated_at)}</div></div><button class="btn ghost small" data-audit-version="${version.id}">去体检</button><button class="btn ghost small icon" data-edit-version="${version.id}" title="编辑">✎</button><button class="btn ghost small icon" data-delete-version="${version.id}" title="删除">删</button></div>`).join("") : `<div class="empty"><div class="empty-mark">稿</div><h3>还没有文稿版本</h3><p>粘贴论文初稿或从 Word 文档导入，正文会完整保存在这台电脑。</p><button class="btn primary" id="emptyVersion">添加第一版</button></div>`}<div class="toolbar" style="margin-top:20px"><button class="btn ghost small" id="deleteProject">删除这个项目</button><span class="small-text muted">最近一次体检：${fmt(latest?.created_at)}</span></div>` : `<div class="empty"><div class="empty-mark">文</div><h3>还没有论文项目</h3><p>创建第一个项目，开始记录毕业论文的论证改进过程。</p><button class="btn primary" id="emptyProject">新建论文</button></div>`}</div></div>`;
  $("#newProject").onclick = () => openProjectModal(); if ($("#emptyProject")) $("#emptyProject").onclick = () => openProjectModal();
  document.querySelectorAll("[data-pick]").forEach(node => node.onclick = async () => { state.currentProjectId = Number(node.dataset.pick); await loadCurrentProject(); await render(); });
  if (project) {
    $("#editProject").onclick = () => openProjectModal(project); $("#newVersion").onclick = () => openVersionModal(project.id);
    if ($("#emptyVersion")) $("#emptyVersion").onclick = () => openVersionModal(project.id);
    document.querySelectorAll("[data-edit-version]").forEach(node => node.onclick = () => openVersionModal(project.id, versions.find(v => v.id === Number(node.dataset.editVersion))));
    document.querySelectorAll("[data-audit-version]").forEach(node => node.onclick = async () => { state.auditVersionId = Number(node.dataset.auditVersion); state.auditText = ""; state.route = "audit"; await render(); });
    document.querySelectorAll("[data-delete-version]").forEach(node => node.onclick = async () => { if (!await confirmAction("删除这个版本？", "该版本相关的体检报告和问题回应也会一并删除，且无法恢复。", "删除版本", true)) return; try { await window.clinic.deleteVersion(Number(node.dataset.deleteVersion)); await refreshProjects(); await loadCurrentProject(); await render(); toast("版本已删除"); } catch (error) { toast(error.message, "error"); } });
    $("#deleteProject").onclick = async () => { if (!await confirmAction("删除整篇论文？", "论文的全部版本、体检报告和证据记录都会被删除，且无法恢复。", "永久删除", true)) return; try { await window.clinic.deleteProject(project.id); state.currentProjectId = null; await refreshProjects(); state.currentProjectId = state.projects[0]?.id || null; await loadCurrentProject(); await render(); toast("论文项目已删除"); } catch (error) { toast(error.message, "error"); } };
  }
}

function headings(text) {
  const lines = String(text || "").split(/\r?\n/); const pattern = /^(?:#{1,4}\s+|(?:第[一二三四五六七八九十\d]+[章节部分]\s*)|(?:[一二三四五六七八九十]+、\s*)|(?:\d+(?:\.\d+)*\s+[^\d]))/; const out = [];
  lines.forEach((line, index) => { const value = line.trim(); if (value.length >= 2 && value.length <= 45 && pattern.test(value)) out.push({ index, title: value.replace(/^#{1,4}\s+/, "").slice(0, 45) }); });
  if (out.length && out[0].index !== 0) out.unshift({ index: 0, title: "开头与摘要" });
  return out.map((item, i) => ({ title: item.title, text: lines.slice(item.index, i + 1 < out.length ? out[i + 1].index : lines.length).join("\n").trim() }));
}
async function renderAudit() {
  state.settings = await window.clinic.getSettings();
  if (!state.currentProjectId) { location.hash = ""; $("#view").innerHTML = `<div class="card empty"><div class="empty-mark">检</div><h3>先创建一篇论文</h3><p>有正文后才能开始论证体检。</p><button class="btn primary" id="auditNew">新建论文</button></div>`; $("#auditNew").onclick = () => openProjectModal(); return; }
  await loadCurrentProject(); const versions = state.currentProject?.versions || [];
  if (!versions.length) { $("#view").innerHTML = `<div class="card empty"><div class="empty-mark">稿</div><h3>还没有可体检的正文</h3><p>先在当前论文中保存一个初稿版本。</p><button class="btn primary" id="auditAddVersion">添加初稿</button></div>`; $("#auditAddVersion").onclick = () => openVersionModal(state.currentProjectId); return; }
  let version = versions.find(item => item.id === state.auditVersionId); if (!version) { version = versions[0]; state.auditVersionId = version.id; state.auditText = version.content; state.auditScopeTitle = "全文"; }
  if (!state.auditText) { state.auditText = version.content; state.auditScopeTitle = "全文"; }
  const sections = headings(version.content), status = state.auditStatus;
  const remaining = Math.max(0, (state.settings?.usageLimit || 3) - (state.settings?.usageCount || 0));
  $("#view").innerHTML = `<div class="view-head"><div><h2>AI 论证体检</h2><p>先选范围，再让 AI 只针对原文中的证据与推理提出问题。</p></div><span class="pill ${state.settings?.hasApiKey ? "green" : "gold"}">${state.settings?.hasApiKey ? `API 已配置 · 剩余 ${remaining}/3 次` : "API 待配置"}</span></div>
    <div class="audit-layout"><div class="card editor-card"><div class="editor-tools"><div class="select-row"><label class="field-label">论文版本</label><select id="auditVersion">${versions.map(v => `<option value="${v.id}" ${v.id === version.id ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select><label class="field-label">体检范围</label><select id="auditSection"><option value="__all">全文（上限 16000 字）</option>${sections.map((section, index) => `<option value="${index}" ${section.title === state.auditScopeTitle ? "selected" : ""}>${esc(section.title)}</option>`).join("")}</select></div><span class="pill"><span id="charCount">${state.auditText.length}</span> 字符</span></div><textarea class="editor-text" id="auditText" spellcheck="false">${esc(state.auditText)}</textarea><div class="editor-foot"><span>可直接在文本框内缩小范围；这里的编辑不会覆盖已保存版本。</span><button class="link" id="resetAuditText">恢复所选范围原文</button></div></div>
    <aside class="audit-side"><div class="card guide-card"><h3>AI 会怎样审阅</h3><div class="privacy-line"><i>1</i><span><b>看证据：</b>结论前是否已有数据、文献或案例支撑。</span></div><div class="privacy-line"><i>2</i><span><b>看推理：</b>前提与结论之间是否存在未说明的跳跃。</span></div><div class="privacy-line"><i>3</i><span><b>只追问：</b>定位原句并提问，不替你重写论文。</span></div></div><div class="card guide-card"><h3>隐私与边界</h3><p class="small-text muted">全文留在本机。体检时只把下方文字发送给你配置的模型服务，发送前会自动遮盖姓名、学号、学校、导师、电话与邮箱。</p><p class="small-text muted">真实模型每个本地用户累计限 3 次询问；每次调用无论成功与否都会计数。演示分析不计数。</p></div>${status ? `<div class="status-card ${status.kind}"><strong>${esc(status.title)}</strong>${esc(status.message)}</div>` : `<div class="status-card"><strong>${remaining > 0 ? "准备就绪" : "本用户询问额度已用完"}</strong>当前范围 ${state.auditText.length} 字符。剩余真实询问 ${remaining}/3 次，演示分析不计次数。</div>`}<button class="btn primary suggest-button" id="runLive" ${remaining <= 0 ? "disabled" : ""}>${remaining > 0 ? "开始真实 AI 体检 →" : "三次真实询问已用完"}</button>${state.settings?.allowDemo ? `<button class="btn gold suggest-button" id="runDemo">使用演示分析（非真实 AI）</button>` : ""}<div class="small-text muted" style="padding:0 4px">API Key 加密保存在本机。若限速、断网或超时，本次询问会计数，但草稿与已有记录不会丢失。</div></aside></div>`;
  const textarea = $("#auditText");
  textarea.addEventListener("input", () => { state.auditText = textarea.value; $("#charCount").textContent = state.auditText.length; });
  $("#auditVersion").onchange = () => { state.auditVersionId = Number($("#auditVersion").value); state.auditText = ""; state.auditStatus = null; renderAudit(); };
  $("#auditSection").onchange = () => { const value = $("#auditSection").value; if (value === "__all") { state.auditText = version.content; state.auditScopeTitle = "全文"; } else { state.auditText = sections[Number(value)].text; state.auditScopeTitle = sections[Number(value)].title; } state.auditStatus = null; renderAudit(); };
  $("#resetAuditText").onclick = () => { state.auditText = version.content; state.auditScopeTitle = "全文"; renderAudit(); };
  $("#runLive").onclick = () => executeAudit(false);
  if ($("#runDemo")) $("#runDemo").onclick = () => executeAudit(true);
}
async function executeAudit(forceDemo) {
  if (state.auditText.trim().length < 80) return toast("请至少提供 80 个字符的正文", "warn");
  if (state.auditText.length > 16000) return toast("当前文字超过 16000 字符，请缩小范围或分章节体检", "warn");
  state.auditStatus = null; loading(true, forceDemo ? "正在生成本地演示结果…" : "正在发送脱敏后的所选章节，并等待模型逐条定位…"); $("#runLive").disabled = true;
  try {
    const run = await window.clinic.audit({ projectId: state.currentProjectId, versionId: state.auditVersionId, text: state.auditText.trim(), scopeTitle: state.auditScopeTitle, forceDemo });
    state.settings = await window.clinic.getSettings();
    loading(false); toast(`体检完成：新增 ${run.new_count} 项，持续 ${run.retained_count} 项${run.not_detected_count ? `，${run.not_detected_count} 项本轮未再检出` : ""}`);
    state.selectedIssueId = null; state.issueFilter = "active"; state.route = "issues"; await refreshNavCount(); await render();
  } catch (error) {
    loading(false); const rawMessage = error.message || "体检失败，请稍后重试"; const message = rawMessage.replace(/^Error invoking remote method '[^']+': Error:\s*/, ""); const missing = message.includes("尚未配置 API Key"); state.auditStatus = { kind: "error", title: missing ? "尚未配置 API Key" : "本轮体检没有完成", message: message + "。当前文字仍保留在输入框中。" }; await renderAudit(); if ($("#runLive")) $("#runLive").disabled = false; toast(message, "error");
  }
}

async function evidenceModal(issueId, item = null) {
  const editing = Boolean(item);
  showModal(`<div class="modal-head"><h2>${editing ? "编辑回应或证据" : "记录回应或证据"}</h2><button class="modal-close">×</button></div><p>这里保存的是你准备补充或已经找到的依据。它不会自动修改论文，也不会被当作已核实事实。</p><div class="form-group"><label>记录类型</label><select id="evKind"><option>证据笔记</option><option>文献摘录</option><option>数据说明</option><option>案例材料</option><option>修改思路</option><option>暂不采纳理由</option></select></div><div class="form-group"><label>内容</label><textarea id="evContent" placeholder="写下具体数据、文献观点、访谈线索，或你准备怎样补足推理…">${esc(item?.content || "")}</textarea></div><div class="form-group"><label>来源或位置（可选）</label><input type="text" id="evSource" value="${esc(item?.source || "")}" placeholder="例如：访谈记录 A-03；或 草稿第二部分第 2 段"></div><div class="modal-actions"><button class="btn ghost" data-close>取消</button><button class="btn primary" id="saveEvidence">${editing ? "保存修改" : "保存回应"}</button></div>`);
  if (editing) $("#evKind").value = item.kind;
  $("#saveEvidence").onclick = async () => { const data = { kind: $("#evKind").value, content: $("#evContent").value.trim(), source: $("#evSource").value.trim() }; if (!data.content) return toast("请填写回应或证据内容", "warn"); try { if (editing) await window.clinic.updateEvidence(item.id, data); else await window.clinic.addEvidence(issueId, data); closeModal(); await refreshNavCount(); await renderIssues(); toast(editing ? "记录已更新" : "回应已保存，可继续修改论文后复查"); } catch (error) { toast(error.message, "error"); } };
}
async function renderIssues() {
  if (!state.currentProjectId) { $("#view").innerHTML = `<div class="card empty"><div class="empty-mark">◇</div><h3>还没有可追踪的问题</h3><p>完成一次论证体检后，AI 发现的问题会保存在这里。</p></div>`; return; }
  const filters = [["active","待处理"],["all","全部"],["open","待回应"],["responded","已有回应"],["not_detected","本轮未再检出"],["ignored","暂不处理"]];
  const issues = await window.clinic.listIssues(state.currentProjectId, state.issueFilter);
  if (!issues.some(item => item.id === state.selectedIssueId)) state.selectedIssueId = issues[0]?.id || null;
  const selected = issues.find(item => item.id === state.selectedIssueId);
  $("#view").innerHTML = `<div class="view-head"><div><h2>问题与回应</h2><p>问题不会因为点了“已解决”而消失；请补证据、改原文，再通过复查验证。</p></div><button class="btn secondary" id="goAudit">返回体检</button></div><div class="filter-bar">${filters.map(([key,label]) => `<button class="filter-btn ${state.issueFilter === key ? "active" : ""}" data-filter="${key}">${label}</button>`).join("")}</div>${issues.length ? `<div class="issue-layout"><div class="issue-list">${issues.map(issue => `<article class="card issue-card severity-${issue.severity} ${issue.id === state.selectedIssueId ? "selected" : ""}" data-issue="${issue.id}"><div class="issue-top"><div><div class="issue-badges"><span class="pill ${issue.severity === 3 ? "rust" : issue.severity === 2 ? "gold" : "green"}">${SEVERITY[issue.severity]}</span><span class="pill blue">${TYPE[issue.type] || issue.type}</span><span class="pill">${STATE[issue.state]}</span></div><div class="issue-title">${esc(issue.title)}</div></div><span class="small-text muted">${issue.evidence_count ? `${issue.evidence_count} 条记录` : "尚无回应"}</span></div>${issue.quote ? `<div class="quote">“${esc(issue.quote)}”</div>` : ""}<div class="issue-label">诊断</div><div class="issue-text">${esc(issue.diagnosis)}</div><div class="issue-actions"><button class="btn primary small" data-add-ev="${issue.id}">＋ 回应或补证据</button>${issue.state === "ignored" ? `<button class="btn secondary small" data-restore="${issue.id}">恢复追踪</button>` : `<button class="btn ghost small" data-ignore="${issue.id}">暂不处理</button>`}<button class="btn ghost small" data-delete-issue="${issue.id}">删除误报</button></div></article>`).join("")}</div><aside class="card detail-panel">${selected ? `<h3>${esc(selected.title)}</h3><div class="issue-badges"><span class="pill">${esc(selected.section)}</span><span class="pill">首次发现 ${fmt(selected.created_at)}</span></div><p class="small-text muted">这个追问希望你把论证从“有态度”推进到“有依据”：</p><div class="issue-text"><b>${esc(selected.question)}</b></div><div class="issue-label">建议补充的材料</div><div class="issue-text">${esc(selected.evidence_tip)}</div><div class="section-label" style="margin-top:20px">我的回应与证据</div>${selected.evidence?.length ? selected.evidence.map(item => `<div class="evidence-item"><strong>${esc(item.kind)}${item.source ? ` · ${esc(item.source)}` : ""}</strong><p>${esc(item.content)}</p><div class="toolbar"><button class="link" data-edit-ev="${item.id}">编辑</button><button class="link" style="color:var(--rust)" data-delete-ev="${item.id}">删除</button></div></div>`).join("") : `<div class="status-card">还没有记录。你可以写下准备补充的证据；如果认为 AI 误读，也可以记录理由并暂不处理。</div>`}<button class="btn secondary small" style="width:100%;margin-top:9px" data-add-ev="${selected.id}">＋ 添加记录</button>` : ""}</aside></div>` : `<div class="card empty"><div class="empty-mark">◇</div><h3>${state.issueFilter === "active" ? "当前没有待处理问题" : "这个分类里没有记录"}</h3><p>${state.issueFilter === "active" ? "你可以开始下一次体检，或查看全部历史问题。" : "切换上方筛选条件查看其他问题。"}</p></div>`}`;
  $("#goAudit").onclick = async () => { state.route = "audit"; state.auditStatus = null; await render(); };
  document.querySelectorAll("[data-filter]").forEach(node => node.onclick = async () => { state.issueFilter = node.dataset.filter; state.selectedIssueId = null; await renderIssues(); });
  document.querySelectorAll("[data-issue]").forEach(node => node.onclick = event => { if (event.target.closest("button")) return; state.selectedIssueId = Number(node.dataset.issue); renderIssues(); });
  document.querySelectorAll("[data-add-ev]").forEach(node => node.onclick = event => { event.stopPropagation(); evidenceModal(Number(node.dataset.addEv)); });
  document.querySelectorAll("[data-edit-ev]").forEach(node => node.onclick = () => { const found = issues.find(i => i.id === state.selectedIssueId)?.evidence?.find(e => e.id === Number(node.dataset.editEv)); if (found) evidenceModal(found.issue_id, found); });
  document.querySelectorAll("[data-delete-ev]").forEach(node => node.onclick = async () => { if (!await confirmAction("删除这条回应记录？", "删除后，问题会回到“待回应”状态。", "删除", true)) return; try { await window.clinic.deleteEvidence(Number(node.dataset.deleteEv)); await renderIssues(); toast("回应记录已删除"); } catch (error) { toast(error.message, "error"); } });
  document.querySelectorAll("[data-ignore]").forEach(node => node.onclick = async event => { event.stopPropagation(); try { await window.clinic.updateIssue(Number(node.dataset.ignore), { state: "ignored" }); await refreshNavCount(); await renderIssues(); toast("已设为暂不处理，仍可在“全部”中找到"); } catch (error) { toast(error.message, "error"); } });
  document.querySelectorAll("[data-restore]").forEach(node => node.onclick = async event => { event.stopPropagation(); try { const issue = issues.find(i => i.id === Number(node.dataset.restore)); await window.clinic.updateIssue(issue.id, { state: issue.evidence?.length ? "responded" : "open" }); await refreshNavCount(); await renderIssues(); } catch (error) { toast(error.message, "error"); } });
  document.querySelectorAll("[data-delete-issue]").forEach(node => node.onclick = async event => { event.stopPropagation(); if (!await confirmAction("删除这条 AI 发现？", "如果这是误报，可以删除；也可以选择“暂不处理”以保留审阅记录。", "删除发现", true)) return; try { await window.clinic.deleteIssue(Number(node.dataset.deleteIssue)); await refreshNavCount(); await renderIssues(); toast("已删除这条发现"); } catch (error) { toast(error.message, "error"); } });
}

async function renderReports() {
  if (!state.currentProjectId) { $("#view").innerHTML = `<div class="card empty"><div class="empty-mark">▥</div><h3>还没有体检报告</h3><p>完成一次论证体检后，这里会保存可导出的报告。</p></div>`; return; }
  const runs = await window.clinic.listRuns(state.currentProjectId);
  if (!runs.length) { $("#view").innerHTML = `<div class="card empty"><div class="empty-mark">▥</div><h3>还没有体检报告</h3><p>先选择论文版本并完成一轮论证体检。报告会保存在本机，并支持导出 PDF。</p><button class="btn primary" id="reportToAudit">去做第一次体检</button></div>`; $("#reportToAudit").onclick = async () => { state.route = "audit"; await render(); }; return; }
  if (!runs.some(run => run.id === state.selectedRunId)) state.selectedRunId = runs[0].id;
  const detail = await window.clinic.getRun(state.selectedRunId); const run = detail.audit;
  $("#view").innerHTML = `<div class="view-head"><div><h2>体检报告</h2><p>每轮结果独立留存；“未再检出”不等于问题已被证明解决，请结合实际修改判断。</p></div><button class="btn primary" id="exportPdf">导出本轮 PDF</button></div><div class="report-grid"><div class="card run-list">${runs.map(item => `<div class="run-item ${item.id === state.selectedRunId ? "active" : ""}" data-run="${item.id}"><strong>${esc(item.scope_title)} · ${item.mode === "live" ? "真实模型" : "演示分析"}</strong><small>${fmt(item.created_at)} · 新增 ${item.new_count} / 持续 ${item.retained_count}</small></div>`).join("")}</div><article class="card report-sheet"><div class="pill ${run.mode === "live" ? "green" : "gold"}">${run.mode === "live" ? `真实模型 · ${esc(run.model || "云端模型")}` : "演示分析 · 非真实 AI"}</div><h2 class="report-title" style="margin-top:12px">${esc(state.currentProject.project.thesis_title || state.currentProject.project.name)}</h2><div class="meta-line">${esc(run.scope_title)} · ${fmt(run.created_at)}${run.masked_count ? " · 发送前已在本机脱敏" : ""}</div><div class="report-stats"><div class="report-stat"><span>本轮新增</span><strong>${run.new_count}</strong></div><div class="report-stat"><span>与上轮持续</span><strong>${run.retained_count}</strong></div><div class="report-stat"><span>上轮问题本轮未再检出</span><strong>${run.not_detected_count}</strong></div></div><p class="small-text muted">说明：报告只基于本次提交文本进行论证提示，不代表事实核验，也不能保证发现全部问题。AI 不提供论文代写或虚构文献。</p>${detail.issues.length ? detail.issues.map((issue, index) => `<div class="report-issue"><strong>${index + 1}. ${esc(issue.title)}</strong> <span class="pill">${TYPE[issue.type] || issue.type}</span>${issue.quote ? `<div class="quote">“${esc(issue.quote)}”</div>` : ""}<div class="issue-text">${esc(issue.diagnosis)}</div><div class="issue-text"><b>追问：</b>${esc(issue.question)}</div></div>`).join("") : `<div class="status-card success" style="margin-top:18px"><strong>本轮没有发现可定位的问题</strong>这只是一次局部文本判断，请结合导师意见继续检查。</div>`}<div class="toolbar" style="margin-top:22px"><button class="btn ghost small" id="deleteRun">删除这份报告</button></div></article></div>`;
  if (detail.notDetected?.length) {
    const old = document.createElement("div"); old.className = "status-card"; old.style.marginTop = "18px";
    old.innerHTML = `<strong>上轮问题中本轮未再检出（不等于已经证明解决）</strong>${detail.notDetected.map((issue, index) => `${index + 1}. ${esc(issue.title)}`).join("；")}`;
    const foot = $(".report-sheet .toolbar"); if (foot) foot.parentElement.insertBefore(old, foot);
  }
  document.querySelectorAll("[data-run]").forEach(node => node.onclick = async () => { state.selectedRunId = Number(node.dataset.run); await renderReports(); });
  $("#exportPdf").onclick = async () => { try { loading(true, "正在排版并导出 PDF…"); const file = await window.clinic.exportReport(run.id); loading(false); if (file) toast("PDF 已导出：" + file); } catch (error) { loading(false); toast(error.message, "error"); } };
  $("#deleteRun").onclick = async () => { if (!await confirmAction("删除这份报告？", "本轮首次发现的问题及其回应会一并删除；后续复查仍保留的问题可能保留。此操作不可恢复。", "删除报告", true)) return; try { await window.clinic.deleteRun(run.id); state.selectedRunId = null; await refreshNavCount(); await renderReports(); toast("报告已删除"); } catch (error) { toast(error.message, "error"); } };
}

async function renderSettings() {
  state.settings = await window.clinic.getSettings(); state.appInfo = await window.clinic.appInfo();
  const remaining = Math.max(0, state.settings.usageLimit - state.settings.usageCount);
  $("#view").innerHTML = `<div class="view-head"><div><h2>设置与帮助</h2><p>在这里填入已有模型 API。API Key 只在 Windows 本机加密保存，界面不会回显明文。</p></div></div><div class="settings-grid"><div class="card settings-card wide"><h3>已有 API 配置</h3><p class="small-text muted">当前版本直接连接服务商，无需部署 Cloudflare。真实模型询问按本机用户累计限制 3 次；每次发出请求即计数，失败或超时也计入，演示分析不计数。</p><div class="form-group"><label>API 基础地址</label><input type="text" id="apiBaseUrl" value="${esc(state.settings.apiBaseUrl)}" placeholder="https://api.siliconflow.cn/v1"><div class="hint">硅基流动默认为 https://api.siliconflow.cn/v1。必须填写到 /v1 对应的基础路径，末尾不需要斜杠。</div></div><div class="form-group"><label>模型 ID</label><input type="text" id="apiModel" value="${esc(state.settings.apiModel)}" placeholder="填写服务商控制台中的完整模型 ID"><div class="hint">默认值仅在服务商仍提供该模型时使用；请以你账户中的免费或已授权模型为准。</div></div><div class="form-group"><label>API Key</label><input type="password" id="apiKeyInput" value="" autocomplete="new-password" spellcheck="false" placeholder="${state.settings.hasApiKey ? "已安全保存；留空表示保持原密钥" : "粘贴已有 API Key"}"><div class="hint">${state.settings.hasApiKey ? "本机已有密钥。新输入的密钥会替换旧密钥；应用不会显示已保存明文。" : "密钥使用 Windows 系统加密后写入本机设置，不进入论文数据库、截图或报告。"}</div></div><div class="form-group"><label class="check-line"><input type="checkbox" id="allowDemo" ${state.settings.allowDemo ? "checked" : ""}><span><b>允许“演示分析”按钮</b><br>用本地规则展示完整界面流程，结果会明确标注“非真实 AI”。演示不消耗三次真实询问额度。</span></label></div><div class="toolbar"><button class="btn primary" id="saveSettings">保存 API 设置</button><button class="btn secondary" id="testApi">检查连接</button>${state.settings.hasApiKey ? `<button class="btn ghost" id="clearApiKey">清除已保存 Key</button>` : ""}<span class="small-text muted" id="apiResult"></span></div></div><div class="card settings-card"><h3>本机数据</h3><table class="info-table"><tr><td>保存位置</td><td style="word-break:break-all">${esc(state.appInfo.dataPath)}</td></tr><tr><td>应用版本</td><td>v${esc(state.appInfo.version)} · Windows x64</td></tr><tr><td>数据库</td><td>SQLite · 7 张业务表</td></tr><tr><td>真实询问</td><td>已用 ${state.settings.usageCount} / ${state.settings.usageLimit} 次，剩余 ${remaining} 次</td></tr><tr><td>密钥状态</td><td>${state.settings.hasApiKey ? "已使用 Windows 安全存储加密保存" : "尚未保存"}</td></tr></table><button class="btn secondary small" style="margin-top:15px" id="openFolder">打开数据文件夹</button></div><div class="card settings-card"><h3>使用边界</h3><p class="small-text muted">应用只检查论文内部论证，不联网查文献，不判断外部事实真伪，不生成参考文献，不自动改写正文。</p><p class="small-text muted">三次限制是本机产品额度，不是服务商计费系统：删除全部应用数据或重装可重置计数。请勿用重置方式绕过自己设定的额度。</p><button class="btn secondary small" id="showOnboarding">重新查看使用引导</button></div><div class="card settings-card wide"><h3>故障排查</h3><table class="info-table"><tr><td>尚未配置 Key</td><td>在上方粘贴已有 API Key，保存后再检查连接。</td></tr><tr><td>Key 无效或无权限</td><td>核对 Key、模型 ID 与账户可用模型；错误请求也会消耗一次额度。</td></tr><tr><td>已用完三次</td><td>真实体检按钮会停用；仍可查看已有报告、修改论文或使用明确标注的演示分析。</td></tr><tr><td>模型结果为空</td><td>确认文本不少于 80 字，且当前模型支持 JSON 输出与中文。</td></tr></table></div></div>`;
  $("#saveSettings").onclick = async () => {
    const apiBaseUrl = $("#apiBaseUrl").value.trim().replace(/\/$/, ""); const apiModel = $("#apiModel").value.trim(); const apiKey = $("#apiKeyInput").value.trim();
    if (!/^https?:\/\//i.test(apiBaseUrl)) return toast("API 地址必须以 http:// 或 https:// 开头", "warn"); if (!apiModel) return toast("请填写模型 ID", "warn");
    try { state.settings = await window.clinic.saveSettings({ apiBaseUrl, apiModel, apiKey, allowDemo: $("#allowDemo").checked }); toast(apiKey ? "API 设置与加密密钥已保存" : "API 设置已保存"); await renderSettings(); } catch (error) { toast(error.message, "error"); }
  };
  $("#testApi").onclick = async () => { if (!$("#apiKeyInput").value.trim() && !state.settings.hasApiKey) return toast("请先填写并保存 API Key", "warn"); const result = $("#apiResult"); result.textContent = "正在检查…"; try { const check = await window.clinic.testApi(); result.textContent = check.message; } catch (error) { result.textContent = error.message || "连接检查失败"; } };
  if ($("#clearApiKey")) $("#clearApiKey").onclick = async () => { if (!await confirmAction("清除已保存的 API Key？", "清除后不能进行真实模型体检，三次使用记录不会因此减少。", "清除密钥", true)) return; await window.clinic.saveSettings({ clearApiKey: true }); toast("已清除本机密钥"); await renderSettings(); };
  $("#openFolder").onclick = () => window.clinic.openDataFolder();
  $("#showOnboarding").onclick = showOnboarding;
}
function showOnboarding() {
  showModal(`<div class="modal-head"><h2>欢迎使用论文论证体检台</h2><button class="modal-close">×</button></div><p>它不替你写论文，而是把你的论点、证据和推理摊开来看，让每一个重要结论都能回答“依据是什么”。</p><div class="onboard-grid"><div class="onboard-step"><b>STEP 01 · 保存原稿</b><span>在“论文与版本”中粘贴或导入 DOCX。修改后另存新版本，旧稿不会被覆盖。</span></div><div class="onboard-step"><b>STEP 02 · 选择范围</b><span>进入“论证体检”，选择章节。全文先留在本机，发送前会遮盖身份信息。</span></div><div class="onboard-step"><b>STEP 03 · 补证复查</b><span>在“问题与回应”记录证据和思路，修改原文成新版本，再次体检并比较变化。</span></div></div><p class="small-text muted">应用内置一份明确标注为虚构的示例初稿。正式演示请导入或粘贴你自己的论文片段。模板中的演示分析不是真实 AI。</p><div class="modal-actions"><button class="btn primary" id="finishOnboard">知道了，开始使用</button></div>`);
  $("#finishOnboard").onclick = async () => { await window.clinic.saveSettings({ onboardingDone: true }); state.settings.onboardingDone = true; closeModal(); toast("已创建虚构示例项目，可先体验完整流程"); };
}

const renderSettingsBase = renderSettings;
renderSettings = async function () {
  await renderSettingsBase();
  const base = $("#apiBaseUrl"); const model = $("#apiModel");
  if (base) {
    base.placeholder = "https://api.deepseek.com/v1";
    base.nextElementSibling.textContent = "DeepSeek 官方 OpenAI 兼容基础地址为 https://api.deepseek.com/v1，末尾不需要斜杠。";
  }
  if (model) {
    model.placeholder = "deepseek-chat";
    model.nextElementSibling.textContent = "默认使用 deepseek-chat，支持 JSON 输出；请确认 DeepSeek 账户有可用余额。";
  }
  document.querySelectorAll(".settings-card p").forEach(p => {
    if (p.textContent.includes("真实模型询问按本机用户累计限制")) p.textContent = "当前版本直接连接服务商，无需部署 Cloudflare。真实模型不设本机询问次数上限；实际费用、余额与限流由 DeepSeek 账户及平台规则决定。";
    if (p.textContent.includes("三次限制是本机产品额度")) p.textContent = "真实模型不设本机调用次数上限。每次调用都会产生服务商侧费用或消耗账户额度，请自行管理 DeepSeek 账户余额。";
  });
  document.querySelectorAll(".check-line span").forEach(span => {
    if (span.textContent.includes("演示不消耗三次")) span.innerHTML = "<b>允许“演示分析”按钮</b><br>用本地规则展示完整界面流程，结果会明确标注“非真实 AI”。演示不调用 DeepSeek，也不产生服务商费用。";
  });
  document.querySelectorAll(".info-table tr").forEach(row => {
    const cells = row.querySelectorAll("td"); if (cells.length < 2) return;
    if (cells[0].textContent.trim() === "真实询问") cells[1].textContent = "不限制次数（仅保留本地调用日志）";
    if (cells[0].textContent.includes("已用完三次")) { cells[0].textContent = "没有本机次数上限"; cells[1].textContent = "真实模型可持续调用，具体以 DeepSeek 账户余额与平台限流为准。"; }
    if (cells[1].textContent.includes("错误请求也会消耗一次额度")) cells[1].textContent = "核对 Key、模型 ID 与账户余额；本应用不设次数上限。";
  });
  if ($("#clearApiKey")) $("#clearApiKey").onclick = async () => {
    if (!await confirmAction("清除已保存的 API Key？", "清除后无法继续真实模型体检，已有论文、报告和回应不会删除。", "清除密钥", true)) return;
    await window.clinic.saveSettings({ clearApiKey: true }); toast("已清除本机密钥"); await renderSettings();
  };
};
const renderAuditBase = renderAudit;
renderAudit = async function () {
  await renderAuditBase();
  const topPill = $(".view-head > .pill");
  if (topPill && state.settings?.hasApiKey) topPill.textContent = "API 已配置 · 不限制本机次数";
  const cards = document.querySelectorAll(".guide-card");
  if (cards[1]) {
    const note = cards[1].querySelectorAll("p")[1];
    if (note) note.textContent = "真实模型不设本机询问次数上限；实际费用、余额与限流由 DeepSeek 账户及平台规则决定。演示分析不调用真实 API。";
  }
  const status = $(".audit-side .status-card:not(.error):not(.success)");
  if (status && (status.textContent.includes("准备就绪") || status.textContent.includes("询问额度已用完"))) {
    status.innerHTML = `<strong>准备就绪</strong>当前范围 ${state.auditText.length} 字符。真实模型不设本机调用次数上限，实际费用由 DeepSeek 账户决定；演示分析不调用 API。`;
  }
  const liveButton = $("#runLive");
  if (liveButton) { liveButton.disabled = false; liveButton.textContent = "开始真实 AI 体检 →"; }
  const foot = $(".audit-side > .small-text.muted");
  if (foot) foot.textContent = "API Key 加密保存在本机。请求失败不会删除草稿；是否计费、限流及可用模型以 DeepSeek 平台规则为准。";
};
document.addEventListener("keydown", event => { if (event.key === "Escape") closeModal(); });
window.addEventListener("error", event => toast(event.message || "界面出现未预期错误", "error"));
init().catch(error => { document.body.innerHTML = `<pre style="padding:30px;white-space:pre-wrap">启动失败：${esc(error.stack || error)}</pre>`; });
