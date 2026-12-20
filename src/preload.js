const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("clinic", {
  dashboard: () => ipcRenderer.invoke("db:dashboard"),
  listProjects: () => ipcRenderer.invoke("db:projects"),
  createProject: data => ipcRenderer.invoke("db:create-project", data),
  updateProject: (id, data) => ipcRenderer.invoke("db:update-project", { id, data }),
  deleteProject: id => ipcRenderer.invoke("db:delete-project", id),
  getProject: id => ipcRenderer.invoke("db:get-project", id),
  createVersion: (projectId, data) => ipcRenderer.invoke("db:create-version", { projectId, data }),
  updateVersion: (id, data) => ipcRenderer.invoke("db:update-version", { id, data }),
  deleteVersion: id => ipcRenderer.invoke("db:delete-version", id),
  listIssues: (projectId, filter) => ipcRenderer.invoke("db:list-issues", { projectId, filter }),
  updateIssue: (id, data) => ipcRenderer.invoke("db:update-issue", { id, data }),
  deleteIssue: id => ipcRenderer.invoke("db:delete-issue", id),
  addEvidence: (issueId, data) => ipcRenderer.invoke("db:add-evidence", { issueId, data }),
  updateEvidence: (id, data) => ipcRenderer.invoke("db:update-evidence", { id, data }),
  deleteEvidence: id => ipcRenderer.invoke("db:delete-evidence", id),
  listRuns: projectId => ipcRenderer.invoke("db:list-runs", projectId),
  getRun: id => ipcRenderer.invoke("db:get-run", id),
  deleteRun: id => ipcRenderer.invoke("db:delete-run", id),
  getSettings: () => ipcRenderer.invoke("db:get-settings"),
  saveSettings: data => ipcRenderer.invoke("db:save-settings", data),
  importFile: () => ipcRenderer.invoke("file:import"),
  audit: payload => ipcRenderer.invoke("ai:audit", payload),
  exportReport: id => ipcRenderer.invoke("report:export", id),
  openDataFolder: () => ipcRenderer.invoke("app:open-data"),
  appInfo: () => ipcRenderer.invoke("app:info")
});
