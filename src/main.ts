import "./style.css";
import { api, errorMessage, reportError } from "./api";
import { icons } from "./icons";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

import { closeModal, confirmDialog, esc, fmtMs, openModal, spinner, toast } from "./ui";
import type {
  CellInput,
  ConnectionState,
  CreateConstraintInput,
  CreateIndexInput,
  CreateTableColumn,
  CreateTableTab,
  DbKind,
  EditColumn,
  FilterCondition,
  ForeignKeyRef,
  HistoryEntry,
  NewColumn,
  Profile,
  QueryTab,
  QueryResult,
  SettingsTab,
  SortColumn,
  StructureTab,
  TableColumn,
  TableTab,
  ViewTab,
} from "./types";

const app = document.querySelector<HTMLDivElement>("#app")!;

window.addEventListener("error", (event) => {
  reportError(
    event.error instanceof Error ? event.error.message : event.message,
    "Unhandled error",
  );
});

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  reportError(
    typeof reason === "string"
      ? reason
      : reason instanceof Error
        ? reason.message
        : String(reason),
    "Unhandled rejection",
  );
});

let profiles: Profile[] = [];
const conns = new Map<string, ConnectionState>();
const tabs: ViewTab[] = [];
let activeTabId: string | null = null;
let lastProfileId: string | null = null;
let querySeq = 1;

interface Secrets {
  password: string;
  sshSecret: string;
}

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function activeTab(): ViewTab | undefined {
  return tabs.find((tab) => tab.id === activeTabId);
}

function defaultPort(kind: DbKind): number {
  return kind === "postgres" ? 5432 : 3306;
}

function dbKindLabel(kind: DbKind): string {
  switch (kind) {
    case "postgres":
      return "PostgreSQL";
    case "mysql":
      return "MySQL";
    case "sqlite":
      return "SQLite";
  }
}

function dbKindBadge(kind: DbKind): string {
  switch (kind) {
    case "postgres":
      return "PG";
    case "mysql":
      return "MY";
    case "sqlite":
      return "LT";
  }
}

function profileTargetText(profile: Profile): string {
  if (profile.kind === "sqlite") {
    if (profile.sqliteRemote) {
      return profile.remoteUrl || "(no URL)";
    }
    return profile.filePath || ":memory:";
  }
  return `${profile.host}:${profile.port}${profile.database ? ` · ${profile.database}` : ""}`;
}

function connectionReadOnly(profileId: string): boolean {
  return conns.get(profileId)?.profile.readOnly === true;
}

function activeTableTarget(): { profileId: string; schema: string; table: string } | null {
  const tab = activeTab();
  if (!tab) return null;
  if (tab.type === "table" || tab.type === "structure") {
    return { profileId: tab.profileId, schema: tab.schema, table: tab.table };
  }
  return null;
}

function revealActiveTableInSidebar(): void {
  const target = activeTableTarget();
  const conn = target ? conns.get(target.profileId) : undefined;
  if (!target || !conn) return;
  if (!conn.expanded) conn.expanded = true;
  if (!conn.expandedSchemas.has(target.schema)) {
    conn.expandedSchemas.add(target.schema);
  }
  renderSidebar();
  const selector = `.tree-row[data-action="open-table"][data-id="${CSS.escape(target.profileId)}"][data-schema="${CSS.escape(target.schema)}"][data-table="${CSS.escape(target.table)}"]`;
  document
    .querySelector<HTMLElement>(selector)
    ?.scrollIntoView({ block: "nearest" });
}

/* ---------------------------------------------------------------- history */

const HISTORY_KEY = "chilldb.history";

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function pushHistory(entry: HistoryEntry): void {
  const entries = loadHistory();
  entries.unshift(entry);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, 100)));
  } catch {
    /* ignore */
  }
}

/* ----------------------------------------------------------------- updates */

let updateCheckBusy = false;

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function checkForUpdates(manual = false): Promise<void> {
  if (updateCheckBusy) return;
  if (!manual && document.querySelector(".modal-backdrop")) return;
  updateCheckBusy = true;

  try {
    const update = await check({ timeout: 15000 });
    if (!update) {
      if (manual) toast("ChillDB is up to date", "success");
      return;
    }

    const notes = update.body?.trim();
    const message = [
      `ChillDB ${update.version} is available (you have ${update.currentVersion}).`,
      notes ? `\n\n${notes}` : "",
      "\n\nDownload and install it now? ChillDB will restart.",
    ].join("");
    const confirmed = await confirmDialog(
      "Update available",
      message,
      "Install update",
      false,
    );
    if (!confirmed) {
      await update.close();
      return;
    }

    const backdrop = openModal(`
      <div class="modal small">
        <div class="modal-head">
          <h2>Installing ChillDB ${esc(update.version)}</h2>
        </div>
        <div class="modal-body">
          <p class="confirm-text" id="update-status">Downloading update…</p>
          <div class="update-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100">
            <span id="update-progress-bar"></span>
          </div>
        </div>
      </div>
    `);
    backdrop.removeAttribute("data-close");
    const status = byId<HTMLParagraphElement>("update-status");
    const bar = byId<HTMLSpanElement>("update-progress-bar");
    let downloaded = 0;
    let total = 0;

    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
        if (status && total > 0) {
          status.textContent = `Downloading ${formatBytes(total)}…`;
        }
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        if (status && total > 0) {
          const percent = Math.min(100, Math.round((downloaded / total) * 100));
          status.textContent = `Downloading update… ${percent}%`;
          if (bar) bar.style.width = `${percent}%`;
        }
      } else if (event.event === "Finished") {
        if (status) status.textContent = "Installing update and restarting…";
        if (bar) bar.style.width = "100%";
      }
    });

    await relaunch();
  } catch (error) {
    closeModal();
    if (manual) {
      toast(errorMessage(error), "error");
    } else {
      console.warn("Update check failed:", error);
    }
  } finally {
    updateCheckBusy = false;
  }
}

/* ------------------------------------------------------------------ shell */

function renderShell(): void {
  app.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <span class="brand-mark">${icons.database}</span>
          <span class="brand-text">
            <span class="brand-title">
              <strong>ChillDB</strong>
              <span class="version-badge">v${__APP_VERSION__}</span>
            </span>
            <small>PostgreSQL · MySQL · MariaDB</small>
          </span>
        </div>
        <span class="spacer"></span>
        <button class="btn ghost" data-action="check-updates" title="Check for updates">${icons.refresh} Updates</button>
        <button class="btn ghost" data-action="history">${icons.history} History</button>
        <button class="btn ghost" data-action="new-query">${icons.terminal} New query</button>
        <button class="btn primary" data-action="add-connection">${icons.plus} New connection</button>
        <button class="icon-btn" data-action="open-settings" title="Settings">${icons.gear}</button>
      </header>
      <div class="body">
        <aside class="sidebar" id="sidebar">
          <div class="sidebar-resizer" id="sidebar-resizer" title="Drag to resize"></div>
          <div class="sidebar-head">
            <span>Connections</span>
            <button class="icon-btn" title="New connection" data-action="add-connection">${icons.plus}</button>
          </div>
          <div class="sidebar-search">
            <span class="sidebar-search-icon">${icons.search}</span>
            <input id="table-search" type="search" placeholder="Connect to search tables" autocomplete="off" spellcheck="false" disabled />
            <div id="table-search-results" class="table-search-results" hidden></div>
          </div>
          <div id="connection-list" class="connection-list"></div>
          <div class="sidebar-foot" id="sidebar-status"></div>
        </aside>
        <main class="main">
          <div id="tabbar" class="tabbar"></div>
          <div id="workspace" class="workspace"></div>
        </main>
      </div>
    </div>
  `;
  initSidebarResizer();
}

const SIDEBAR_WIDTH_KEY = "chilldb.sidebar-width";

function initSidebarResizer(): void {
  const sidebar = byId<HTMLElement>("sidebar");
  const resizer = byId<HTMLElement>("sidebar-resizer");
  if (!sidebar || !resizer || resizer.dataset.bound) return;
  resizer.dataset.bound = "true";

  const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
  if (Number.isFinite(saved) && saved >= 200 && saved <= 560) {
    sidebar.style.setProperty("--sidebar-width", `${saved}px`);
  }

  resizer.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    resizer.classList.add("dragging");
    resizer.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = sidebar.getBoundingClientRect().width;

    const onMove = (move: PointerEvent) => {
      const next = Math.min(560, Math.max(200, startWidth + move.clientX - startX));
      sidebar.style.setProperty("--sidebar-width", `${next}px`);
    };
    const onUp = () => {
      resizer.classList.remove("dragging");
      resizer.removeEventListener("pointermove", onMove);
      const current = sidebar.getBoundingClientRect().width;
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(Math.round(current)));
      } catch {
        /* ignore */
      }
    };
    resizer.addEventListener("pointermove", onMove);
    resizer.addEventListener("pointerup", onUp, { once: true });
    resizer.addEventListener("pointercancel", onUp, { once: true });
  });
}

/* ---------------------------------------------------------------- sidebar */

function renderSidebar(): void {
  const list = byId<HTMLDivElement>("connection-list");
  if (!list) return;

  if (profiles.length === 0) {
    list.innerHTML = `
      <div class="empty-connections">
        <span class="empty-icon">${icons.database}</span>
        <p>No connections yet.</p>
        <button class="btn primary" data-action="add-connection">${icons.plus} Add a connection</button>
      </div>
    `;
  } else {
    list.innerHTML = profiles.map(profileRow).join("");
  }

  const status = byId<HTMLDivElement>("sidebar-status");
  if (status) {
    const count = conns.size;
    status.textContent =
      count === 0
        ? "No active connections"
        : `${count} active connection${count > 1 ? "s" : ""}`;
  }
  updateTableSearchState();
}

let tableSearchTimer: number | undefined;
let tableSearchSeq = 0;
let searchConnectionId: string | null = null;

function activeProfileId(): string | undefined {
  const tab = activeTab();
  return tab && tab.type !== "settings" ? tab.profileId : undefined;
}

function searchConnection(): ConnectionState | undefined {
  return (
    (activeProfileId() ? conns.get(activeProfileId()!) : undefined) ||
    (lastProfileId ? conns.get(lastProfileId) : undefined) ||
    [...conns.values()][0]
  );
}

function updateTableSearchState(): void {
  const input = byId<HTMLInputElement>("table-search");
  if (!input) return;
  const conn = searchConnection();
  const id = conn?.session.id ?? null;
  input.disabled = !conn;
  input.placeholder = conn
    ? `Search tables in ${conn.session.database || conn.profile.name}`
    : "Connect to search tables";
  if (id !== searchConnectionId) {
    searchConnectionId = id;
    if (input.value) clearTableSearch();
    else hideTableSearch();
  }
}

function hideTableSearch(): void {
  const panel = byId<HTMLDivElement>("table-search-results");
  if (!panel) return;
  panel.hidden = true;
  panel.innerHTML = "";
}

function clearTableSearch(): void {
  window.clearTimeout(tableSearchTimer);
  tableSearchSeq += 1;
  const input = byId<HTMLInputElement>("table-search");
  if (input) input.value = "";
  hideTableSearch();
}

function scheduleTableSearch(): void {
  window.clearTimeout(tableSearchTimer);
  const input = byId<HTMLInputElement>("table-search");
  const query = input?.value.trim() ?? "";
  if (!query) {
    tableSearchSeq += 1;
    hideTableSearch();
    return;
  }
  tableSearchTimer = window.setTimeout(() => {
    void runTableSearch(query);
  }, 180);
}

async function runTableSearch(query: string): Promise<void> {
  const conn = searchConnection();
  const panel = byId<HTMLDivElement>("table-search-results");
  if (!conn || !panel) return;
  const seq = ++tableSearchSeq;
  panel.hidden = false;
  panel.innerHTML = `<div class="table-search-empty">${spinner("Searching…")}</div>`;

  try {
    const results = await api.searchTables(conn.session.id, query);
    if (seq !== tableSearchSeq || searchConnection()?.session.id !== conn.session.id) {
      return;
    }
    panel.innerHTML =
      results.length === 0
        ? `<div class="table-search-empty">No tables match "${esc(query)}".</div>`
        : results
            .map((table) => {
              const view = isViewKind(table.kind);
              return `
                <button type="button" class="table-search-item"
                  data-search-profile="${esc(conn.profile.id)}"
                  data-search-schema="${esc(table.schema)}"
                  data-search-table="${esc(table.name)}"
                  data-search-kind="${esc(table.kind)}">
                  <span class="tree-icon">${view ? icons.view : icons.table}</span>
                  <span class="table-search-name">${esc(table.name)}</span>
                  <span class="table-search-schema">${esc(table.schema)}</span>
                  ${view ? '<span class="tag">view</span>' : ""}
                </button>
              `;
            })
            .join("");
  } catch (error) {
    if (seq !== tableSearchSeq) return;
    panel.innerHTML = `<div class="table-search-empty error">${esc(errorMessage(error))}</div>`;
  }
}

function profileRow(profile: Profile): string {
  const conn = conns.get(profile.id);
  const connected = Boolean(conn);
  const expanded = connected && conn!.expanded;

  return `
    <div class="conn ${connected ? "is-connected" : ""}">
      <div class="conn-row">
        <button class="conn-main" data-action="toggle-profile" data-id="${esc(profile.id)}">
          <span class="chev ${expanded ? "open" : ""}">${icons.chevron}</span>
          <span class="conn-text">
            <span class="conn-name">
              ${esc(profile.name)}
              ${profile.ssl || profile.sslMode && profile.sslMode !== "disable" ? `<span class="badge-tag ssl" title="SSL/TLS enabled">${icons.shield} SSL</span>` : ""}
              ${profile.readOnly ? `<span class="badge-tag readonly" title="Read-only mode">${icons.lock} RO</span>` : ""}
            </span>
            <span class="conn-meta">${esc(profileTargetText(profile))}</span>
          </span>
          ${connected ? '<span class="status-dot" title="Connected"></span>' : ""}
        </button>
        <div class="conn-actions">
          ${
            connected
              ? `<button class="icon-btn" title="Disconnect" data-action="disconnect" data-id="${esc(profile.id)}">${icons.unplug}</button>`
              : `<button class="icon-btn" title="Connect" data-action="connect" data-id="${esc(profile.id)}">${icons.plug}</button>`
          }
          <button class="icon-btn" title="Edit" data-action="edit" data-id="${esc(profile.id)}">${icons.edit}</button>
          <button class="icon-btn danger" title="Delete" data-action="delete" data-id="${esc(profile.id)}">${icons.trash}</button>
        </div>
      </div>
      ${conn?.error ? `<div class="conn-error">${esc(conn.error)}</div>` : ""}
      ${expanded ? treeHtml(profile, conn!) : ""}
    </div>
  `;
}

function isViewKind(kind: string): boolean {
  return kind.toUpperCase().includes("VIEW");
}

function treeHtml(profile: Profile, conn: ConnectionState): string {
  if (conn.loadingSchemas) {
    return `<div class="tree"><div class="tree-loading">${spinner("Loading objects…")}</div></div>`;
  }
  const schemas = conn.schemas;
  if (!schemas) return "";

  const schemaSection = schemasSectionHtml(profile, conn, schemas);
  if (profile.kind === "postgres") {
    return `<div class="tree">${databasesHtml(conn, schemaSection)}</div>`;
  }
  return `<div class="tree">${schemaSection}</div>`;
}

function schemasSectionHtml(
  profile: Profile,
  conn: ConnectionState,
  schemas: string[],
): string {
  const label = profile.kind === "postgres" ? "schema" : "database";
  if (schemas.length === 0) {
    return `<div class="tree-loading">No ${label}s found</div>`;
  }
  const caption =
    profile.kind === "sqlite"
      ? profile.sqliteRemote
        ? "Remote (URL)"
        : "Local file"
      : `${schemas.length} ${label}${schemas.length > 1 ? "s" : ""}`;

  return `
    <div class="tree-caption">
      <span>${caption}</span>
      <span class="spacer"></span>
      <button class="icon-btn tiny" title="Refresh ${label}s" data-action="refresh-schemas" data-id="${esc(profile.id)}">${icons.refresh}</button>
      ${
        profile.kind === "mysql"
          ? `<button class="icon-btn tiny" title="New database" data-action="create-database" data-id="${esc(profile.id)}">${icons.plus}</button>`
          : ""
      }
      ${
        profile.kind === "sqlite"
          ? `<span class="tag">${profile.sqliteRemote ? "url" : "db"}</span>`
          : ""
      }
    </div>
    ${schemas
      .map((schema) => {
        const open = conn.expandedSchemas.has(schema);
        return `
          <div class="tree-node">
            <div class="tree-line">
              <button class="tree-row" data-action="toggle-schema" data-id="${esc(profile.id)}" data-schema="${esc(schema)}">
                <span class="chev ${open ? "open" : ""}">${icons.chevron}</span>
                <span class="tree-icon">${icons.folder}</span>
                <span class="tree-name">${esc(schema)}</span>
              </button>
              <button class="icon-btn tiny" title="Refresh tables in ${esc(schema)}" data-action="refresh-tables" data-id="${esc(profile.id)}" data-schema="${esc(schema)}">${icons.refresh}</button>
              <button class="icon-btn tiny" title="New table" data-action="create-table" data-id="${esc(profile.id)}" data-schema="${esc(schema)}">${icons.plus}</button>
            </div>
            ${open ? tablesHtml(profile, conn, schema) : ""}
          </div>
        `;
      })
      .join("")}
  `;
}

function databasesHtml(
  conn: ConnectionState,
  schemaSection: string,
): string {
  if (conn.loadingDatabases && !conn.databases) {
    return `<div class="tree-loading">${spinner("Loading databases…")}</div>`;
  }
  const databases = conn.databases;
  if (!databases) return "";

  return `
    <div class="tree-group">
      <div class="tree-caption">
        <span>${databases.length} database${databases.length === 1 ? "" : "s"}</span>
        <span class="spacer"></span>
        <button class="icon-btn tiny" title="Refresh databases" data-action="refresh-databases" data-id="${esc(conn.profile.id)}">${icons.refresh}</button>
        <button class="icon-btn tiny" title="New database" data-action="create-database" data-id="${esc(conn.profile.id)}">${icons.plus}</button>
      </div>
      ${databases
        .map((database) => {
          const current = database === conn.session.database;
          return `
        <div class="tree-node">
          <div class="tree-line db-line ${current ? "current" : ""}">
            <button class="tree-row ${current ? "static" : ""}" title="${
              current ? "Current database" : `Open database ${esc(database)}`
            }" ${
              current
                ? 'type="button"'
                : `type="button" data-action="switch-database" data-id="${esc(conn.profile.id)}" data-database="${esc(database)}"`
            }>
              <span class="chev ${current ? "open" : ""}">${icons.chevron}</span>
              <span class="tree-icon">${icons.database}</span>
              <span class="tree-name">${esc(database)}</span>
              ${current ? '<span class="tag">current</span>' : ""}
            </button>
            <button class="icon-btn tiny" title="New schema in ${esc(database)}" data-action="create-schema" data-id="${esc(conn.profile.id)}" data-database="${esc(database)}">${icons.plus}</button>
          </div>
          ${
            current
              ? `<div class="tree-children">${schemaSection}</div>`
              : ""
          }
        </div>
      `;
        })
        .join("")}
    </div>
  `;
}

function tablesHtml(
  profile: Profile,
  conn: ConnectionState,
  schema: string,
): string {
  if (conn.loadingTables.has(schema)) {
    return `<div class="tree-loading nested">${spinner("Loading objects…")}</div>`;
  }
  const tables = conn.tables[schema] ?? [];

  if (tables.length === 0) {
    return `<div class="tree-loading nested">No tables</div>`;
  }

  return `
    <div class="tree-children">
      ${tables
        .map((table) => {
          const isView = isViewKind(table.kind);
          const target = activeTableTarget();
          const isActive = !!target &&
            target.profileId === profile.id &&
            target.schema === table.schema &&
            target.table === table.name;
          return `
            <div class="tree-line">
              <button class="tree-row nested${isActive ? " active" : ""}" data-action="open-table"
                data-id="${esc(profile.id)}" data-schema="${esc(table.schema)}"
                data-table="${esc(table.name)}" data-kind="${esc(table.kind)}">
                <span class="tree-icon">${isView ? icons.view : icons.table}</span>
                <span class="tree-name">${esc(table.name)}</span>
                ${isView ? '<span class="tag">view</span>' : ""}
              </button>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

/* ----------------------------------------------------------------- tabbar */

function renderTabbar(): void {
  const bar = byId<HTMLDivElement>("tabbar");
  if (!bar) return;

  if (tabs.length === 0) {
    bar.innerHTML = `<span class="tabbar-empty">No open tabs</span>`;
    return;
  }

  bar.innerHTML = tabs
    .map(
      (tab) => `
      <div class="tab ${tab.id === activeTabId ? "active" : ""}" data-action="activate-tab" data-tab-id="${tab.id}">
        <span class="tab-icon">${
          tab.type === "query"
            ? icons.terminal
            : tab.type === "table"
              ? icons.table
              : tab.type === "structure"
                ? icons.columns
                : tab.type === "settings"
                  ? icons.gear
                  : icons.plus
        }</span>
        <span class="tab-title">
          ${esc(tab.title)}
          ${tab.type !== "settings" && conns.get(tab.profileId)?.profile.readOnly ? `<span class="badge-tag readonly" title="Read-only mode">${icons.lock} RO</span>` : ""}
        </span>
        <button class="tab-close" title="Close" data-action="close-tab" data-tab-id="${tab.id}">${icons.x}</button>
      </div>
    `,
    )
    .join("");
}

/* -------------------------------------------------------------- workspace */

function renderWorkspace(): void {
  const ws = byId<HTMLDivElement>("workspace");
  if (!ws) return;

  const tab = activeTab();
  if (!tab) {
    ws.innerHTML = `
      <div class="welcome">
        <span class="welcome-mark">${icons.bolt}</span>
        <h1>ChillDB <span class="version-badge welcome-badge">v${__APP_VERSION__}</span></h1>
        <p>Connect to a PostgreSQL or MySQL/MariaDB database, then open a table or write a query.</p>
        <div class="welcome-actions">
          <button class="btn primary" data-action="add-connection">${icons.plus} New connection</button>
          <button class="btn ghost" data-action="new-query">${icons.terminal} New query</button>
        </div>
      </div>
    `;
    return;
  }

  if (tab.type === "query") renderQueryTab(ws, tab);
  else if (tab.type === "table") renderTableTab(ws, tab);
  else if (tab.type === "structure") renderStructureTab(ws, tab);
  else if (tab.type === "settings") renderSettingsTab(ws, tab);
  else renderCreateTableTab(ws, tab);
}

function connectionOptions(selectedId: string): string {
  const options = [...conns.values()].map(
    (conn) =>
      `<option value="${esc(conn.session.id)}" ${conn.session.id === selectedId ? "selected" : ""}>${esc(conn.profile.name)} (${esc(conn.profile.database || conn.session.database || conn.profile.host)})</option>`,
  );
  if (!conns.has(selectedId) && ![...conns.values()].some((c) => c.session.id === selectedId)) {
    options.unshift(`<option value="${esc(selectedId)}" selected>(disconnected)</option>`);
  }
  return options.join("");
}

function renderQueryTab(ws: HTMLDivElement, tab: QueryTab): void {
  const readOnly = connectionReadOnly(tab.profileId);
  ws.innerHTML = `
    <div class="view">
      <div class="view-toolbar">
        <span class="view-label">${icons.terminal} Query</span>
        <select class="select" id="query-conn-select" title="Connection">${connectionOptions(tab.connectionId)}</select>
        <span class="spacer"></span>
        <span class="hint"><kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Enter</kbd> to run selection</span>
        <button class="btn primary" id="btn-run" ${readOnly ? 'title="Read-only connection: only SELECT-style statements run"' : ""}>${icons.play} Run</button>
      </div>
      <div class="editor-wrap">
        <textarea id="sql-editor" spellcheck="false" placeholder="SELECT * FROM users LIMIT 50;">${esc(tab.sql)}</textarea>
      </div>
      <div class="result-panel" id="result-panel">${resultPanelHtml(tab)}</div>
    </div>
  `;

  const editor = byId<HTMLTextAreaElement>("sql-editor");
  editor?.addEventListener("input", () => {
    tab.sql = editor.value;
  });
  editor?.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void runQuery(tab);
    }
  });

  byId<HTMLSelectElement>("query-conn-select")?.addEventListener("change", (event) => {
    const select = event.target as HTMLSelectElement;
    const conn = [...conns.values()].find((c) => c.session.id === select.value);
    if (conn) {
      tab.connectionId = conn.session.id;
      tab.profileId = conn.profile.id;
      tab.result = undefined;
      tab.error = undefined;
      updateResultPanel(tab);
    }
  });

  byId<HTMLButtonElement>("btn-run")?.addEventListener("click", () => {
    void runQuery(tab);
  });

  editor?.focus();
}

function filterRowHtml(
  f: FilterCondition,
  i: number,
  cols: TableColumn[],
): string {
  return `
      <div class="filter-row" data-filter-index="${i}">
        <select class="select small filter-col" data-idx="${i}">
          ${cols
            .map(
              (c) =>
                `<option value="${esc(c.name)}" ${c.name === f.column ? "selected" : ""}>${esc(c.name)}</option>`,
            )
            .join("")}
        </select>
        <select class="select small filter-op" data-idx="${i}">
          ${[
            { op: "=", label: "=" },
            { op: "!=", label: "!=" },
            { op: "<", label: "<" },
            { op: "<=", label: "<=" },
            { op: ">", label: ">" },
            { op: ">=", label: ">=" },
            { op: "LIKE", label: "contains" },
            { op: "ILIKE", label: "ilike" },
            { op: "STARTS_WITH", label: "starts with" },
            { op: "ENDS_WITH", label: "ends with" },
            { op: "IS NULL", label: "is null" },
            { op: "IS NOT NULL", label: "is not null" },
          ]
            .map(
              (o) =>
                `<option value="${o.op}" ${o.op === f.op ? "selected" : ""}>${o.label}</option>`,
            )
            .join("")}
        </select>
        ${
          f.op === "IS NULL" || f.op === "IS NOT NULL"
            ? `<input class="filter-val" disabled value="" style="visibility:hidden;width:120px;" />`
            : `<input class="filter-val" data-idx="${i}" placeholder="value" value="${esc(f.value)}" autocomplete="off" />`
        }
        <button type="button" class="icon-btn small filter-del" data-idx="${i}" title="Remove filter">${icons.x}</button>
      </div>
    `;
}

function filterBarHtml(tab: TableTab): string {
  if (!tab.filterOpen) return "";
  const cols = tab.columns ?? [];
  const rowList = tab.filters.map((f, i) => filterRowHtml(f, i, cols));
  const firstRow = rowList.length > 0
    ? rowList[0]
    : `
      <div class="filter-row" data-filter-index="-1">
        <select class="select small filter-col" disabled>
          <option>\u2014</option>
        </select>
        <select class="select small filter-op" disabled>
          <option>=</option>
        </select>
        <input class="filter-val" disabled value="" placeholder="Add a condition first" />
      </div>
    `;
const restRows = rowList.slice(1).join("");
  return `
    <div class="filter-bar">
      <div class="filter-rows-list">
        <div class="filter-row filter-combined-row">
          <div class="filter-first-slot">${firstRow}</div>
          <span class="spacer"></span>
          <button type="button" class="btn ghost small filter-add-btn" id="btn-add-filter" title="Add condition">${icons.plus}</button>
          <button type="button" class="btn primary small filter-run-btn" id="btn-apply-filters" title="Apply filters">${icons.search}</button>
          <button type="button" class="btn warn small" id="btn-clear-filters">Clear</button>
        </div>
        ${restRows}
      </div>
    </div>
  `;
}

function columnConfigHtml(tab: TableTab): string {
  if (!tab.columnConfigOpen) return "";
  const allCols = tab.result?.columns ?? [];
  const colOrder = tab.columnOrder.length > 0
    ? tab.columnOrder
    : allCols.map((c) => c.name);

  // Re-order based on colOrder
  const orderedList = [...colOrder];
  for (const c of allCols) {
    if (!orderedList.includes(c.name)) orderedList.push(c.name);
  }

  const items = orderedList
    .map((name, i) => {
      const isHidden = tab.hiddenColumns.has(name);
      return `
      <div class="col-config-item" draggable="true" data-col-name="${esc(name)}" data-col-idx="${i}" title="Drag to reorder, click eye to toggle visibility">
        <span class="col-drag-handle">${icons.grip}</span>
        <button type="button" class="icon-btn tiny toggle-vis-btn ${isHidden ? "hidden-col" : ""}" data-col="${esc(name)}" title="${isHidden ? "Show column" : "Hide column"}">
          ${isHidden ? icons.eyeOff : icons.eye}
        </button>
        <span class="col-config-name ${isHidden ? "muted-strike" : ""}">${esc(name)}</span>
      </div>
    `;
    })
    .join("");

  return `
    <div class="col-config-panel">
      <div class="col-config-header">
        <span>Columns (${orderedList.length - tab.hiddenColumns.size}/${orderedList.length} visible)</span>
        <span class="col-config-hint">· Drag chip to reorder</span>
        <span class="spacer"></span>
        <button type="button" class="btn ghost tiny" id="btn-reset-columns">Reset</button>
        <button type="button" class="icon-btn tiny" id="btn-close-col-config">${icons.x}</button>
      </div>
      <div class="col-config-list" id="col-config-drag-list">${items}</div>
    </div>
  `;
}

function rowActionsHtml(tab: TableTab): string {
  if (tab.isView || connectionReadOnly(tab.profileId)) return `<span class="tag">view</span>`;
  if (tab.draftNewRow != null) {
    return `
      <button class="btn primary" data-action="submit-draft-row" title="Submit new row (Ctrl+Enter)">${icons.check} Submit</button>
      <button class="btn ghost" data-action="cancel-draft-row" title="Discard draft row (Esc)">${icons.x} Cancel</button>
      <button class="btn danger" id="btn-delete-row" data-action="delete-row">${icons.trash} Delete</button>
      <span class="toolbar-sep"></span>`;
  }
  return `
    <button class="btn" data-action="insert-row">${icons.plus} Add row</button>
    <button class="btn danger" id="btn-delete-row" data-action="delete-row">${icons.trash} Delete</button>
    <span class="toolbar-sep"></span>`;
}

function renderTableTab(ws: HTMLDivElement, tab: TableTab): void {
  const conn = conns.get(tab.profileId);
  const kind = conn?.profile.kind ?? "postgres";
  const hasColConfigActive = tab.hiddenColumns.size > 0 || tab.columnOrder.length > 0;

  ws.innerHTML = `
    <div class="view">
      <div class="view-toolbar">
        <span class="view-label">${icons.table}
          <span class="crumb">${esc(tab.schema)}</span>.<strong>${esc(tab.table)}</strong>
        </span>
        <div class="table-quick-search-wrap">
          <span class="search-icon">${icons.search}</span>
          <input
            id="table-data-search"
            class="table-data-search"
            type="text"
            placeholder="Quick search data…"
            value="${esc(tab.search)}"
            autocomplete="off"
            spellcheck="false"
          />
          ${
            tab.search
              ? `<button type="button" class="icon-btn small clear-search-btn" id="btn-clear-search">${icons.x}</button>`
              : ""
          }
        </div>
        <button class="btn" id="btn-toggle-filter" title="Filter builder">
          ${icons.filter} Filter
        </button>
        <button class="btn ${tab.columnConfigOpen || hasColConfigActive ? "active" : ""}" id="btn-toggle-col-config" title="Columns order & visibility">
          ${icons.columns} Columns${tab.hiddenColumns.size > 0 ? ` (-${tab.hiddenColumns.size})` : ""}
        </button>
        ${tab.sort.length > 0 ? `<button class="btn ghost small" id="btn-clear-sort" title="Clear sorting">Reset Sort (${tab.sort.length})</button>` : ""}
        <span class="spacer"></span>
        <span id="row-actions">
          ${rowActionsHtml(tab)}
        </span>
        <button class="btn" id="btn-refresh" data-action="refresh-table">${icons.refresh} Refresh</button>
      </div>
      <div class="table-col-config-container" id="table-col-config-container">${columnConfigHtml(tab)}</div>
      <div class="table-filter-container" id="table-filter-container">${filterBarHtml(tab)}</div>
      <div class="result-panel" id="result-panel">${resultPanelHtml(tab)}</div>
      <div class="table-bar">
        <span id="table-count" class="table-count"></span>
        <span class="spacer"></span>
        <button class="btn ghost small" id="btn-prev">Prev</button>
        <span id="page-info" class="page-info"></span>
        <button class="btn ghost small" id="btn-next">Next</button>
        <select class="select small" id="page-size" title="Rows per page">
          ${[100, 200, 500, 1000]
            .map(
              (size) =>
                `<option value="${size}" ${size === tab.pageSize ? "selected" : ""}>${size} / page</option>`,
            )
            .join("")}
        </select>
        <span class="db-kind-tag">${dbKindLabel(kind)}</span>
      </div>
    </div>
  `;

  // Quick search input handler
  let searchTimer: number | undefined;
  const searchInput = byId<HTMLInputElement>("table-data-search");
  searchInput?.addEventListener("input", (e) => {
    const val = (e.target as HTMLInputElement).value;
    tab.search = val;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      tab.page = 1;
      tab.selectedRow = null;
      void loadPreview(tab);
    }, 350);
  });

  byId<HTMLButtonElement>("btn-clear-search")?.addEventListener("click", () => {
    tab.search = "";
    tab.page = 1;
    tab.selectedRow = null;
    void loadPreview(tab);
    renderWorkspace();
  });

  // Filter toggle handler
  byId<HTMLButtonElement>("btn-toggle-filter")?.addEventListener("click", () => {
    tab.filterOpen = !tab.filterOpen;
    if (tab.filterOpen && tab.filters.length === 0 && tab.columns && tab.columns.length > 0) {
      tab.filters = [{ column: tab.columns[0].name, op: "=", value: "" }];
    }
    const container = byId<HTMLDivElement>("table-filter-container");
    if (container) container.innerHTML = filterBarHtml(tab);
    attachFilterEvents(tab);
    updateTableToolbar(tab);
  });

  // Column config toggle handler
  byId<HTMLButtonElement>("btn-toggle-col-config")?.addEventListener("click", () => {
    tab.columnConfigOpen = !tab.columnConfigOpen;
    const container = byId<HTMLDivElement>("table-col-config-container");
    if (container) container.innerHTML = columnConfigHtml(tab);
    attachColumnConfigEvents(tab);
  });

  byId<HTMLButtonElement>("btn-clear-sort")?.addEventListener("click", () => {
    tab.sort = [];
    tab.page = 1;
    tab.selectedRow = null;
    tab.selectedRows.clear();
    void loadPreview(tab);
    renderWorkspace();
  });

  attachFilterEvents(tab);
  attachColumnConfigEvents(tab);

  byId<HTMLButtonElement>("btn-refresh")?.addEventListener("click", () => {
    tab.selectedRow = null;
    void loadPreview(tab);
  });

  byId<HTMLButtonElement>("btn-prev")?.addEventListener("click", () => {
    if (tab.page <= 1 || tab.loading) return;
    tab.page -= 1;
    tab.selectedRow = null;
    void loadPreview(tab);
  });

  byId<HTMLButtonElement>("btn-next")?.addEventListener("click", () => {
    if (tab.loading) return;
    const totalPages = pageCount(tab);
    if (tab.page >= totalPages) return;
    tab.page += 1;
    tab.selectedRow = null;
    void loadPreview(tab);
  });

  byId<HTMLSelectElement>("page-size")?.addEventListener("change", (event) => {
    const select = event.target as HTMLSelectElement;
    tab.pageSize = Number(select.value) || 200;
    tab.page = 1;
    tab.selectedRow = null;
    void loadPreview(tab);
  });

  updateTableToolbar(tab);
}

function attachFilterEvents(tab: TableTab): void {
  const container = byId<HTMLDivElement>("table-filter-container");
  if (!container || !tab.filterOpen) return;

  byId<HTMLButtonElement>("btn-add-filter")?.addEventListener("click", () => {
    const firstCol = tab.columns?.[0]?.name ?? tab.result?.columns?.[0]?.name ?? "";
    tab.filters.push({ column: firstCol, op: "=", value: "" });
    container.innerHTML = filterBarHtml(tab);
    attachFilterEvents(tab);
  });

  byId<HTMLButtonElement>("btn-apply-filters")?.addEventListener("click", () => {
    // Read current input values
    container.querySelectorAll<HTMLDivElement>(".filter-row").forEach((row) => {
      const idx = Number(row.dataset.filterIndex);
      if (Number.isFinite(idx) && tab.filters[idx]) {
        const colEl = row.querySelector<HTMLSelectElement>(".filter-col");
        const opEl = row.querySelector<HTMLSelectElement>(".filter-op");
        const valEl = row.querySelector<HTMLInputElement>(".filter-val");
        if (colEl) tab.filters[idx].column = colEl.value;
        if (opEl) tab.filters[idx].op = opEl.value;
        if (valEl) tab.filters[idx].value = valEl.value;
      }
    });
    tab.page = 1;
    tab.selectedRow = null;
    void loadPreview(tab);
    renderWorkspace();
  });

  byId<HTMLButtonElement>("btn-clear-filters")?.addEventListener("click", () => {
    tab.filters = [];
    tab.page = 1;
    tab.selectedRow = null;
    void loadPreview(tab);
    renderWorkspace();
  });

  container.querySelectorAll<HTMLSelectElement>(".filter-op").forEach((select) => {
    select.addEventListener("change", (e) => {
      const el = e.target as HTMLSelectElement;
      const idx = Number(el.dataset.idx);
      if (Number.isFinite(idx) && tab.filters[idx]) {
        tab.filters[idx].op = el.value;
        container.innerHTML = filterBarHtml(tab);
        attachFilterEvents(tab);
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>(".filter-del").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const el = (e.currentTarget as HTMLElement);
      const idx = Number(el.dataset.idx);
      if (Number.isFinite(idx)) {
        tab.filters.splice(idx, 1);
        container.innerHTML = filterBarHtml(tab);
        attachFilterEvents(tab);
      }
    });
  });
}

function attachColumnConfigEvents(tab: TableTab): void {
  const container = byId<HTMLDivElement>("table-col-config-container");
  if (!container || !tab.columnConfigOpen) return;

  const allCols = tab.result?.columns ?? [];
  if (tab.columnOrder.length === 0) {
    tab.columnOrder = allCols.map((c) => c.name);
  }

  byId<HTMLButtonElement>("btn-close-col-config")?.addEventListener("click", () => {
    tab.columnConfigOpen = false;
    container.innerHTML = "";
  });

  byId<HTMLButtonElement>("btn-reset-columns")?.addEventListener("click", () => {
    tab.hiddenColumns.clear();
    tab.columnOrder = allCols.map((c) => c.name);
    container.innerHTML = columnConfigHtml(tab);
    attachColumnConfigEvents(tab);
    updateResultPanel(tab);
  });

  container.querySelectorAll<HTMLButtonElement>(".toggle-vis-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const col = btn.dataset.col;
      if (!col) return;
      if (tab.hiddenColumns.has(col)) {
        tab.hiddenColumns.delete(col);
      } else {
        tab.hiddenColumns.add(col);
      }
      container.innerHTML = columnConfigHtml(tab);
      attachColumnConfigEvents(tab);
      updateResultPanel(tab);
    });
  });

  // Drag and drop reordering
  let draggedCol: string | null = null;
  container.querySelectorAll<HTMLElement>(".col-config-item").forEach((item) => {
    item.addEventListener("dragstart", (e) => {
      draggedCol = item.dataset.colName ?? null;
      item.classList.add("dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", draggedCol ?? "");
      }
    });

    item.addEventListener("dragend", () => {
      item.classList.remove("dragging");
      container.querySelectorAll(".col-config-item").forEach((el) => el.classList.remove("drag-over"));
    });

    item.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      item.classList.add("drag-over");
    });

    item.addEventListener("dragleave", () => {
      item.classList.remove("drag-over");
    });

    item.addEventListener("drop", (e) => {
      e.preventDefault();
      item.classList.remove("drag-over");
      const targetCol = item.dataset.colName;
      if (!draggedCol || !targetCol || draggedCol === targetCol) return;

      const fromIdx = tab.columnOrder.indexOf(draggedCol);
      const toIdx = tab.columnOrder.indexOf(targetCol);
      if (fromIdx !== -1 && toIdx !== -1) {
        tab.columnOrder.splice(fromIdx, 1);
        tab.columnOrder.splice(toIdx, 0, draggedCol);
        container.innerHTML = columnConfigHtml(tab);
        attachColumnConfigEvents(tab);
        updateResultPanel(tab);
      }
    });
  });
}

function pageCount(tab: TableTab): number {
  const total = tab.result?.totalRows;
  if (total === null || total === undefined) return 1;
  return Math.max(1, Math.ceil(total / tab.pageSize));
}

function updateTableToolbar(tab: TableTab): void {
  if (activeTab() !== tab) return;

  const count = byId<HTMLSpanElement>("table-count");
  if (count) {
    const total = tab.result?.totalRows;
    if (tab.loading) {
      count.textContent = "Loading…";
    } else if (total === null || total === undefined) {
      count.textContent = "";
    } else {
      const ms = tab.result ? fmtMs(tab.result.durationMs) : "";
      count.innerHTML = `<strong>${total.toLocaleString()}</strong> row${total === 1 ? "" : "s"} <span class="dot">·</span> ${esc(ms)}`;
    }
  }

  const info = byId<HTMLSpanElement>("page-info");
  if (info) {
    const totalPages = pageCount(tab);
    info.textContent = `Page ${Math.min(tab.page, totalPages)} of ${totalPages}`;
  }

  const prev = byId<HTMLButtonElement>("btn-prev");
  if (prev) prev.disabled = tab.loading || tab.page <= 1;
  const next = byId<HTMLButtonElement>("btn-next");
  if (next) next.disabled = tab.loading || tab.page >= pageCount(tab);

  const del = byId<HTMLButtonElement>("btn-delete-row");
  if (del) {
    const selCount = tab.selectedRows.size > 0 ? tab.selectedRows.size : (tab.selectedRow !== null ? 1 : 0);
    del.disabled = tab.loading || selCount === 0;
    del.innerHTML = `${icons.trash} Delete${selCount > 1 ? ` (${selCount})` : ""}`;
  }

  const toggleFilter = byId<HTMLButtonElement>("btn-toggle-filter");
  if (toggleFilter) {
    const hasFilterActive = tab.filters.length > 0;
    toggleFilter.classList.toggle("active", tab.filterOpen || hasFilterActive);
    toggleFilter.innerHTML = `${icons.filter} Filter${hasFilterActive ? ` (${tab.filters.length})` : ""}`;
  }
}

function openCreateSchemaModal(profileId: string, database: string): void {
  const conn = conns.get(profileId);
  if (!conn) return;

  const backdrop = openModal(`
    <form class="modal small" id="create-schema-form" novalidate>
      <div class="modal-head">
        <div>
          <h2>New schema</h2>
          <small class="modal-subtitle">${esc(database)}</small>
        </div>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body">
        <label class="field wide">
          <span>Schema name</span>
          <input name="schemaName" placeholder="my_schema" autocomplete="off" spellcheck="false" required />
        </label>
        <div class="form-status wide" id="create-schema-status"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-close="true">Cancel</button>
        <span class="spacer"></span>
        <button type="submit" class="btn primary">${icons.plus} Create schema</button>
      </div>
    </form>
  `);

  const form = backdrop.querySelector<HTMLFormElement>(
    "#create-schema-form",
  )!;
  const status = backdrop.querySelector<HTMLDivElement>(
    "#create-schema-status",
  )!;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const name = String(data.get("schemaName") ?? "").trim();
    if (!name) {
      status.className = "form-status wide error";
      status.textContent = "A schema name is required.";
      return;
    }
    const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    submit.disabled = true;
    status.className = "form-status wide info";
    status.innerHTML = spinner("Creating schema…");
    try {
      await api.createSchema(conn.session.id, database, name);
      closeModal();
      if (database === conn.session.database) {
        conn.schemas = await api.listSchemas(conn.session.id);
        conn.expandedSchemas.add(name);
        delete conn.tables[name];
        renderSidebar();
        void loadTables(profileId, name);
        toast(`Schema "${name}" created`, "success");
      } else {
        toast(`Schema "${name}" created in "${database}"`, "success");
      }
    } catch (error) {
      submit.disabled = false;
      status.className = "form-status wide error";
      status.textContent = errorMessage(error);
    }
  });
}

function openCreateDatabaseModal(profileId: string): void {
  const conn = conns.get(profileId);
  if (!conn) return;

  const backdrop = openModal(`
    <form class="modal small" id="create-database-form" novalidate>
      <div class="modal-head">
        <div>
          <h2>New database</h2>
          <small class="modal-subtitle">${esc(conn.profile.name)}</small>
        </div>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body">
        <label class="field wide">
          <span>Database name</span>
          <input name="databaseName" placeholder="my_database" autocomplete="off" spellcheck="false" required />
        </label>
        <div class="form-status wide" id="create-database-status"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-close="true">Cancel</button>
        <span class="spacer"></span>
        <button type="submit" class="btn primary">${icons.plus} Create database</button>
      </div>
    </form>
  `);

  const form = backdrop.querySelector<HTMLFormElement>(
    "#create-database-form",
  )!;
  const status = backdrop.querySelector<HTMLDivElement>(
    "#create-database-status",
  )!;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const name = String(data.get("databaseName") ?? "").trim();
    if (!name) {
      status.className = "form-status wide error";
      status.textContent = "A database name is required.";
      return;
    }
    const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    submit.disabled = true;
    status.className = "form-status wide info";
    status.innerHTML = spinner("Creating database…");
    try {
      await api.createDatabase(conn.session.id, name);
      if (conn.profile.kind === "postgres") {
        conn.databases = await api.listDatabases(conn.session.id);
      } else {
        conn.schemas = await api.listSchemas(conn.session.id);
        conn.expandedSchemas.add(name);
        delete conn.tables[name];
      }
      closeModal();
      renderSidebar();
      if (conn.profile.kind === "mysql") void loadTables(profileId, name);
      toast(`Database "${name}" created`, "success");
    } catch (error) {
      submit.disabled = false;
      status.className = "form-status wide error";
      status.textContent = errorMessage(error);
    }
  });
}

function openCreateTableTab(profileId: string, schema: string): void {
  const conn = conns.get(profileId);
  if (!conn) return;

  const existing = tabs.find(
    (tab): tab is CreateTableTab =>
      tab.type === "create-table" &&
      tab.profileId === profileId &&
      tab.schema === schema,
  );
  if (existing) {
    activeTabId = existing.id;
    renderTabbar();
    renderWorkspace();
    return;
  }

  const kind = conn.profile.kind;
  const tab: CreateTableTab = {
    id: crypto.randomUUID(),
    type: "create-table",
    title: `New table · ${schema}`,
    profileId,
    connectionId: conn.session.id,
    schema,
    tableName: "",
    columns: [
      {
        name: "",
        dataType: columnTypes(kind)[0],
        nullable: true,
        primaryKey: false,
        defaultValue: "",
        enumValues: "",
      },
    ],
  };
  tabs.push(tab);
  activeTabId = tab.id;
  lastProfileId = profileId;
  renderTabbar();
  renderWorkspace();
}

function createTableRowHtml(
  kind: DbKind,
  column: CreateTableColumn,
  index: number,
  enumTypes: string[],
): string {
  return `
    <div class="create-column with-default" data-create-row="${index}">
      <input data-create-field="name" value="${esc(column.name)}" placeholder="column_name" autocomplete="off" spellcheck="false" />
      <select data-create-field="type">${typeOptionsHtml(kind, column.dataType, enumTypes)}</select>
      <input data-create-field="default" value="${esc(column.defaultValue ?? "")}" placeholder="0, 'text', CURRENT_TIMESTAMP" autocomplete="off" spellcheck="false" />
      <label class="check"><input type="checkbox" data-create-field="nullable" ${column.nullable ? "checked" : ""} /><span>NULL</span></label>
      <label class="check"><input type="checkbox" data-create-field="pk" ${column.primaryKey ? "checked" : ""} /><span>PK</span></label>
      <button type="button" class="icon-btn tiny danger" data-remove-column title="Remove column">${icons.x}</button>
      ${
        kind === "mysql"
          ? `<input class="create-enum-values" data-create-field="enumValues" value="${esc(column.enumValues ?? "")}" placeholder="Enum values, comma separated" autocomplete="off" spellcheck="false" ${column.dataType === "enum" ? "" : "hidden"} />`
          : ""
      }
    </div>
  `;
}

function renderCreateTableTab(ws: HTMLDivElement, tab: CreateTableTab): void {
  const conn = conns.get(tab.profileId);
  const kind = conn?.profile.kind ?? "postgres";
  const enumTypes = kind === "postgres" ? (conn?.enumTypes ?? []) : [];

  ws.innerHTML = `
    <div class="view">
      <div class="view-toolbar">
        <span class="view-label">${icons.plus}
          <span class="crumb">${esc(tab.schema)}</span>.<strong>New table</strong>
        </span>
        <span class="spacer"></span>
        <button class="btn ghost" id="btn-cancel-create">Cancel</button>
        <button class="btn primary" id="btn-create-table" type="submit" form="create-table-form">
          ${icons.plus} Create table
        </button>
      </div>
      <div class="structure-panel">
        <form class="create-table-form" id="create-table-form" novalidate>
          <label class="field wide">
            <span>Table name</span>
            <input name="tableName" value="${esc(tab.tableName)}" placeholder="my_table" autocomplete="off" spellcheck="false" required />
          </label>
          <div class="create-columns-head">
            <span>Columns</span>
            <span class="spacer"></span>
            <button type="button" class="btn ghost small" id="btn-add-column">${icons.plus} Add column</button>
          </div>
          <div class="create-columns" id="create-columns">
            <div class="create-column with-default create-column-head">
              <span>Name</span>
              <span>Type</span>
              <span>Default</span>
              <span>Nullable</span>
              <span>PK</span>
              <span></span>
            </div>
            ${tab.columns
              .map((column, index) =>
                createTableRowHtml(kind, column, index, enumTypes),
              )
              .join("")}
          </div>
          <div class="form-status wide" id="create-table-status"></div>
        </form>
      </div>
    </div>
  `;

  const form = ws.querySelector<HTMLFormElement>("#create-table-form")!;
  const status = ws.querySelector<HTMLDivElement>("#create-table-status")!;
  const tableNameInput =
    ws.querySelector<HTMLInputElement>('[name="tableName"]')!;
  tableNameInput.addEventListener("input", () => {
    tab.tableName = tableNameInput.value;
  });

  ws.querySelectorAll<HTMLElement>("[data-create-row]").forEach((row) => {
    const index = Number(row.dataset.createRow);
    const column = tab.columns[index];
    if (!column) return;

    row
      .querySelector<HTMLInputElement>('[data-create-field="name"]')
      ?.addEventListener("input", (event) => {
        column.name = (event.target as HTMLInputElement).value;
      });
    const enumInput = row.querySelector<HTMLInputElement>(
      '[data-create-field="enumValues"]',
    );
    row
      .querySelector<HTMLSelectElement>('[data-create-field="type"]')
      ?.addEventListener("change", (event) => {
        column.dataType = (event.target as HTMLSelectElement).value;
        if (enumInput) enumInput.hidden = column.dataType !== "enum";
      });
    enumInput?.addEventListener("input", () => {
      column.enumValues = enumInput.value;
    });
    row
      .querySelector<HTMLInputElement>('[data-create-field="default"]')
      ?.addEventListener("input", (event) => {
        column.defaultValue = (event.target as HTMLInputElement).value;
      });
    row
      .querySelector<HTMLInputElement>('[data-create-field="nullable"]')
      ?.addEventListener("change", (event) => {
        column.nullable = (event.target as HTMLInputElement).checked;
      });
    row
      .querySelector<HTMLInputElement>('[data-create-field="pk"]')
      ?.addEventListener("change", (event) => {
        column.primaryKey = (event.target as HTMLInputElement).checked;
      });
    row
      .querySelector<HTMLButtonElement>("[data-remove-column]")
      ?.addEventListener("click", () => {
        if (tab.columns.length <= 1) {
          toast("A table needs at least one column", "error");
          return;
        }
        tab.columns.splice(index, 1);
        renderWorkspace();
      });
  });

  ws.querySelector<HTMLButtonElement>("#btn-add-column")?.addEventListener(
    "click",
    () => {
      tab.columns.push({
        name: "",
        dataType: columnTypes(kind)[0],
        nullable: true,
        primaryKey: false,
        defaultValue: "",
        enumValues: "",
      });
      renderWorkspace();
    },
  );

  ws.querySelector<HTMLButtonElement>("#btn-cancel-create")?.addEventListener(
    "click",
    () => closeTab(tab.id),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const tableName = tab.tableName.trim();
    if (!tableName) {
      status.className = "form-status wide error";
      status.textContent = "A table name is required.";
      return;
    }

    const missing = tab.columns.findIndex(
      (column) => !column.name.trim(),
    );
    if (missing !== -1) {
      status.className = "form-status wide error";
      status.textContent = `Column ${missing + 1} needs a name.`;
      return;
    }
    const names = tab.columns.map((column) => column.name.trim());
    if (new Set(names).size !== names.length) {
      status.className = "form-status wide error";
      status.textContent = "Column names must be unique.";
      return;
    }

    const invalidEnum = tab.columns.findIndex(
      (column) =>
        column.dataType === "enum" &&
        !(column.enumValues ?? "")
          .split(",")
          .some((value) => value.trim()),
    );
    if (invalidEnum !== -1) {
      status.className = "form-status wide error";
      status.textContent = `Column ${invalidEnum + 1} needs at least one enum value.`;
      return;
    }

    const columns: NewColumn[] = tab.columns.map((column) => ({
      name: column.name.trim(),
      dataType:
        column.dataType === "enum"
          ? mysqlEnumType(column.enumValues ?? "")
          : column.dataType,
      nullable: column.nullable,
      primaryKey: column.primaryKey,
      defaultValue: (column.defaultValue ?? "").trim() || null,
    }));

    const submit = ws.querySelector<HTMLButtonElement>("#btn-create-table")!;
    submit.disabled = true;
    status.className = "form-status wide info";
    status.innerHTML = spinner("Creating table…");
    try {
      await api.createTable(
        tab.connectionId,
        tab.schema,
        tableName,
        columns,
      );
      const conn = conns.get(tab.profileId);
      if (conn) {
        delete conn.tables[tab.schema];
        conn.expandedSchemas.add(tab.schema);
      }
      closeTab(tab.id);
      renderSidebar();
      void loadTables(tab.profileId, tab.schema);
      openTableTab(tab.profileId, tab.schema, tableName, "BASE TABLE");
      toast(`Table "${tableName}" created`, "success");
    } catch (error) {
      submit.disabled = false;
      status.className = "form-status wide error";
      status.textContent = errorMessage(error);
    }
  });
}

function columnTypes(kind: DbKind): string[] {
  if (kind === "postgres") {
    return [
      "integer",
      "bigint",
      "smallint",
      "serial",
      "bigserial",
      "numeric(12,2)",
      "real",
      "double precision",
      "boolean",
      "text",
      "varchar(255)",
      "char(1)",
      "date",
      "time",
      "timestamp",
      "timestamptz",
      "uuid",
      "json",
      "jsonb",
      "bytea",
    ];
  }
  if (kind === "sqlite") {
    return [
      "integer",
      "bigint",
      "real",
      "double",
      "numeric",
      "boolean",
      "text",
      "varchar(255)",
      "char(1)",
      "date",
      "time",
      "datetime",
      "timestamp",
      "blob",
      "json",
    ];
  }
  return [
    "int",
    "bigint",
    "smallint",
    "tinyint",
    "decimal(12,2)",
    "float",
    "double",
    "boolean",
    "varchar(255)",
    "char(1)",
    "text",
    "longtext",
    "date",
    "time",
    "datetime",
    "timestamp",
    "json",
    "enum",
    "blob",
    "binary(16)",
  ];
}

function typeOptionsHtml(
  kind: DbKind,
  selected?: string,
  enumTypes: string[] = [],
): string {
  const types = [...columnTypes(kind), ...(kind === "postgres" ? enumTypes : [])];
  if (selected && !types.includes(selected)) types.unshift(selected);
  return types
    .map(
      (type) =>
        `<option value="${esc(type)}" ${type === selected ? "selected" : ""}>${esc(type)}</option>`,
    )
    .join("");
}

function mysqlEnumType(values: string): string {
  const items = values
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return `enum(${items
    .map((value) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`)
    .join(",")})`;
}

function parseMysqlEnum(typeName: string): string | null {
  if (!/^enum\(/i.test(typeName.trim())) return null;
  const inner = typeName.trim().slice(5, -1);
  const values: string[] = [];
  const pattern = /'((?:[^']|'')*)'/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(inner))) {
    values.push(match[1].replace(/''/g, "'").replace(/\\\\/g, "\\"));
  }
  return values.join(", ");
}

/* -------------------------------------------------------- table structure */

function renderStructureTab(ws: HTMLDivElement, tab: StructureTab): void {
  const conn = conns.get(tab.profileId);
  const kind = conn?.profile.kind ?? "postgres";
  const readOnly = connectionReadOnly(tab.profileId);
  const enumTypes = kind === "postgres" ? (conn?.enumTypes ?? []) : [];
  const activeSection = tab.activeSection ?? "columns";

  const columnsCount = tab.columns ? tab.columns.length : 0;
  const indexesCount = tab.indexes ? tab.indexes.length : 0;
  const constraintsCount = tab.constraints ? tab.constraints.length : 0;

  ws.innerHTML = `
    <div class="view">
      <div class="view-toolbar">
        <span class="view-label">${icons.columns}
          <span class="crumb">${esc(tab.schema)}</span>.<strong>${esc(tab.table)}</strong>
        </span>
        <button class="btn ghost small" id="btn-rename-table" title="Rename table" ${readOnly ? "disabled" : ""}>
          ${icons.edit} Rename table
        </button>
        <span class="spacer"></span>
        ${readOnly ? `<span class="tag ro">read-only</span>` : ""}
        <button class="btn" id="btn-refresh-structure">${icons.refresh} Refresh</button>
        <span class="db-kind-tag">${dbKindLabel(kind)}</span>
      </div>
      <div class="structure-panel">
        <div class="structure-tabs">
          <button type="button" class="structure-tab-btn ${activeSection === "columns" ? "active" : ""}" data-section="columns">
            ${icons.columns} Columns <span class="badge">${columnsCount}</span>
          </button>
          <button type="button" class="structure-tab-btn ${activeSection === "indexes" ? "active" : ""}" data-section="indexes">
            ${icons.bolt} Indexes <span class="badge">${indexesCount}</span>
          </button>
          <button type="button" class="structure-tab-btn ${activeSection === "constraints" ? "active" : ""}" data-section="constraints">
            ${icons.link} Constraints & Foreign Keys <span class="badge">${constraintsCount}</span>
          </button>
        </div>
        ${structureSectionHtml(tab, kind, enumTypes)}
      </div>
    </div>
  `;

  byId<HTMLButtonElement>("btn-rename-table")?.addEventListener("click", () => {
    openRenameTableModal(tab);
  });
  byId<HTMLButtonElement>("btn-refresh-structure")?.addEventListener(
    "click",
    () => void loadStructure(tab),
  );

  ws.querySelectorAll<HTMLButtonElement>(".structure-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      tab.activeSection = (btn.dataset.section as "columns" | "indexes" | "constraints") ?? "columns";
      renderStructureTab(ws, tab);
    });
  });

  if (activeSection === "columns") {
    ws.querySelectorAll<HTMLButtonElement>("[data-field-action]").forEach(
      (button) => {
        button.addEventListener("click", () => {
          const column = tab.columns?.[Number(button.dataset.fieldIndex)];
          if (!column) return;
          if (button.dataset.fieldAction === "edit") {
            openEditFieldModal(tab, column);
          } else {
            void deleteField(tab, column);
          }
        });
      },
    );

    const form = ws.querySelector<HTMLFormElement>("#add-field-form");
    const typeSelect = form?.querySelector<HTMLSelectElement>('[name="type"]');
    const enumField = form?.querySelector<HTMLElement>("#add-enum-field");
    const syncEnumField = () => {
      if (!enumField) return;
      enumField.hidden = kind !== "mysql" || typeSelect?.value !== "enum";
    };
    typeSelect?.addEventListener("change", syncEnumField);
    syncEnumField();
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      void addField(tab, form);
    });
  } else if (activeSection === "indexes") {
    ws.querySelectorAll<HTMLButtonElement>("[data-index-drop]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idxName = btn.dataset.indexDrop;
        if (idxName) void deleteIndexAction(tab, idxName);
      });
    });

    const form = ws.querySelector<HTMLFormElement>("#add-index-form");
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      void addIndexAction(tab, form);
    });
  } else if (activeSection === "constraints") {
    ws.querySelectorAll<HTMLButtonElement>("[data-constraint-drop]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cName = btn.dataset.constraintDrop;
        const cType = btn.dataset.constraintType ?? "FOREIGN KEY";
        if (cName) void deleteConstraintAction(tab, cName, cType);
      });
    });

    const form = ws.querySelector<HTMLFormElement>("#add-constraint-form");
    const typeSel = form?.querySelector<HTMLSelectElement>('[name="constraintType"]');
    const syncConstraintFields = () => {
      const type = typeSel?.value;
      const fkFields = form?.querySelector<HTMLElement>("#constraint-fk-fields");
      const checkFields = form?.querySelector<HTMLElement>("#constraint-check-fields");
      const colFields = form?.querySelector<HTMLElement>("#constraint-cols-fields");
      if (fkFields) fkFields.hidden = type !== "FOREIGN KEY";
      if (checkFields) checkFields.hidden = type !== "CHECK";
      if (colFields) colFields.hidden = type === "CHECK";
    };
    typeSel?.addEventListener("change", syncConstraintFields);
    syncConstraintFields();

    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      void addConstraintAction(tab, form);
    });
  }
}

function structureSectionHtml(tab: StructureTab, kind: DbKind, enumTypes: string[]): string {
  if (tab.loading) {
    return `<div class="panel-state">${spinner("Loading structure…")}</div>`;
  }
  if (tab.error) {
    return `
      <div class="panel-state error">
        <div class="error-title">Could not load structure</div>
        <pre>${esc(tab.error)}</pre>
      </div>
    `;
  }

  const readOnly = connectionReadOnly(tab.profileId);
  const section = tab.activeSection ?? "columns";
  if (section === "indexes") {
    return indexesHtml(tab, kind, readOnly);
  }
  if (section === "constraints") {
    return constraintsHtml(tab, readOnly);
  }

  return columnsHtml(tab, kind, enumTypes, readOnly);
}

function columnsHtml(tab: StructureTab, kind: DbKind, enumTypes: string[], readOnly = false): string {
  const columns = tab.columns ?? [];
  if (columns.length === 0) {
    return `<div class="panel-state muted">This table has no fields.</div>`;
  }

  const rows = columns
    .map(
      (column, index) => `
      <tr>
        <td>
          <span class="structure-field-name">${esc(column.name)}</span>
          ${column.primaryKey ? '<span class="tag pk">PK</span>' : ""}
        </td>
        <td class="structure-type">${esc(column.typeName)}</td>
        <td>${column.nullable ? "YES" : "NO"}</td>
        <td class="structure-default">${
          column.defaultValue === null
            ? "—"
            : esc(column.defaultValue)
        }</td>
        <td>${column.autoIncrement ? "auto increment" : ""}</td>
        <td class="structure-actions-cell">
          <span class="structure-row-actions">
            <button class="icon-btn tiny" data-field-action="edit" data-field-index="${index}" title="Edit field" ${readOnly ? "disabled" : ""}>${icons.edit}</button>
            <button class="icon-btn tiny danger" data-field-action="delete" data-field-index="${index}" title="Delete field" ${readOnly ? "disabled" : ""}>${icons.trash}</button>
          </span>
        </td>
      </tr>
    `,
    )
    .join("");

  return `
    <div class="structure-grid-wrap">
      <table class="grid structure-grid">
        <thead>
          <tr>
            <th>Field</th>
            <th>Type</th>
            <th>Nullable</th>
            <th>Default</th>
            <th>Extra</th>
            <th class="structure-actions-head"></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <form class="add-field" id="add-field-form" novalidate ${readOnly ? "hidden" : ""}>
      <div class="add-field-title">Add field</div>
      <div class="add-field-grid">
        <label class="field">
          <span>Name</span>
          <input name="name" placeholder="new_column" autocomplete="off" spellcheck="false" required />
        </label>
        <label class="field">
          <span>Type</span>
          <select name="type">${typeOptionsHtml(kind, undefined, enumTypes)}</select>
        </label>
        <label class="field" id="add-enum-field" hidden>
          <span>Enum values</span>
          <input name="enumValues" placeholder="active, inactive" autocomplete="off" spellcheck="false" />
        </label>
        <label class="field">
          <span>Default</span>
          <input name="default" placeholder="0, 'text', CURRENT_TIMESTAMP" autocomplete="off" spellcheck="false" />
        </label>
        <label class="check">
          <input type="checkbox" name="nullable" checked />
          <span>Nullable</span>
        </label>
        <button class="btn primary" type="submit">${icons.plus} Add field</button>
      </div>
      <div class="form-status" id="add-field-status"></div>
    </form>
  `;
}

function indexesHtml(tab: StructureTab, kind: string, readOnly = false): string {
  const indexes = tab.indexes ?? [];
  const colOptions = (tab.columns ?? [])
    .map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`)
    .join("");

  const rows = indexes.length === 0
    ? `<tr><td colspan="5" class="empty-state-cell">No indexes found on this table.</td></tr>`
    : indexes
        .map(
          (idx) => `
        <tr>
          <td>
            <strong>${esc(idx.name)}</strong>
            ${idx.primary ? '<span class="tag pk">PRIMARY</span>' : ""}
            ${idx.unique && !idx.primary ? '<span class="tag">UNIQUE</span>' : ""}
          </td>
          <td>${esc(idx.columns.join(", "))}</td>
          <td><span class="structure-type">${esc(idx.indexType)}</span></td>
          <td>${idx.unique ? "YES" : "NO"}</td>
          <td class="structure-actions-cell">
            ${
              idx.primary
                ? '<span class="faint">Primary</span>'
                : `<button class="icon-btn tiny danger" data-index-drop="${esc(idx.name)}" title="Drop index" ${readOnly ? "disabled" : ""}>${icons.trash}</button>`
            }
          </td>
        </tr>
      `,
        )
        .join("");

  const typeOptions = kind === "postgres"
    ? `
      <option value="BTREE">BTREE</option>
      <option value="HASH">HASH</option>
      <option value="GIN">GIN</option>
      <option value="GIST">GIST</option>
      <option value="BRIN">BRIN</option>
    `
    : `
      <option value="BTREE">BTREE</option>
      <option value="HASH">HASH</option>
      <option value="FULLTEXT">FULLTEXT</option>
      <option value="SPATIAL">SPATIAL</option>
    `;

  return `
    <div class="structure-grid-wrap">
      <table class="grid structure-grid">
        <thead>
          <tr>
            <th>Index Name</th>
            <th>Columns</th>
            <th>Type</th>
            <th>Unique</th>
            <th class="structure-actions-head"></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>

    <form class="add-field" id="add-index-form" novalidate ${readOnly ? "hidden" : ""}>
      <div class="add-field-title">Create Index</div>
      <div class="add-field-grid">
        <label class="field">
          <span>Index name (optional)</span>
          <input name="name" placeholder="idx_${esc(tab.table)}_col" autocomplete="off" spellcheck="false" />
        </label>
        <label class="field">
          <span>Columns (comma separated or select)</span>
          <input name="columns" placeholder="col1, col2" autocomplete="off" spellcheck="false" required list="table-cols-list" />
          <datalist id="table-cols-list">${colOptions}</datalist>
        </label>
        <label class="field">
          <span>Index Type</span>
          <select name="indexType">${typeOptions}</select>
        </label>
        <label class="check">
          <input type="checkbox" name="unique" />
          <span>Unique</span>
        </label>
        <button class="btn primary" type="submit">${icons.plus} Create Index</button>
      </div>
      <div class="form-status" id="add-index-status"></div>
    </form>
  `;
}

function constraintsHtml(tab: StructureTab, readOnly = false): string {
  const constraints = tab.constraints ?? [];
  const colOptions = (tab.columns ?? [])
    .map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`)
    .join("");

  const rows = constraints.length === 0
    ? `<tr><td colspan="5" class="empty-state-cell">No constraints found on this table.</td></tr>`
    : constraints
        .map((c) => {
          let detail = esc(c.columns.join(", "));
          if (c.constraintType === "FOREIGN KEY" && c.foreignTable) {
            detail = `${esc(c.columns.join(", "))} ➔ ${esc(c.foreignTable)}(${esc((c.foreignColumns ?? []).join(", "))})`;
            if (c.onDelete) detail += ` [DEL: ${esc(c.onDelete)}]`;
            if (c.onUpdate) detail += ` [UPD: ${esc(c.onUpdate)}]`;
          } else if (c.constraintType === "CHECK" && c.checkClause) {
            detail = `CHECK (${esc(c.checkClause)})`;
          }

          return `
            <tr>
              <td><strong>${esc(c.name)}</strong></td>
              <td><span class="tag ${c.constraintType === "PRIMARY KEY" ? "pk" : ""}">${esc(c.constraintType)}</span></td>
              <td>${detail}</td>
              <td class="structure-actions-cell">
                <button class="icon-btn tiny danger" data-constraint-drop="${esc(c.name)}" data-constraint-type="${esc(c.constraintType)}" title="Drop constraint" ${readOnly ? "disabled" : ""}>${icons.trash}</button>
              </td>
            </tr>
          `;
        })
        .join("");

  return `
    <div class="structure-grid-wrap">
      <table class="grid structure-grid">
        <thead>
          <tr>
            <th>Constraint Name</th>
            <th>Type</th>
            <th>Definition / Target</th>
            <th class="structure-actions-head"></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>

    <form class="add-field" id="add-constraint-form" novalidate ${readOnly ? "hidden" : ""}>
      <div class="add-field-title">Add Constraint / Foreign Key</div>
      <div class="add-field-grid">
        <label class="field">
          <span>Constraint Name (optional)</span>
          <input name="name" placeholder="fk_${esc(tab.table)}_target" autocomplete="off" spellcheck="false" />
        </label>
        <label class="field">
          <span>Constraint Type</span>
          <select name="constraintType">
            <option value="FOREIGN KEY">FOREIGN KEY</option>
            <option value="UNIQUE">UNIQUE</option>
            <option value="CHECK">CHECK</option>
          </select>
        </label>
        <label id="constraint-cols-fields" class="field">
          <span>Local Columns</span>
          <input name="columns" placeholder="user_id" autocomplete="off" spellcheck="false" list="table-cols-list-2" />
          <datalist id="table-cols-list-2">${colOptions}</datalist>
        </label>
        <div id="constraint-fk-fields" class="add-field-grid" style="width: 100%; margin-top: 6px;">
          <label class="field">
            <span>Foreign Table</span>
            <input name="foreignTable" placeholder="users" autocomplete="off" spellcheck="false" />
          </label>
          <label class="field">
            <span>Foreign Columns</span>
            <input name="foreignColumns" placeholder="id" autocomplete="off" spellcheck="false" />
          </label>
          <label class="field">
            <span>On Delete</span>
            <select name="onDelete">
              <option value="">NO ACTION (DEFAULT)</option>
              <option value="CASCADE">CASCADE</option>
              <option value="SET NULL">SET NULL</option>
              <option value="RESTRICT">RESTRICT</option>
            </select>
          </label>
          <label class="field">
            <span>On Update</span>
            <select name="onUpdate">
              <option value="">NO ACTION (DEFAULT)</option>
              <option value="CASCADE">CASCADE</option>
              <option value="SET NULL">SET NULL</option>
              <option value="RESTRICT">RESTRICT</option>
            </select>
          </label>
        </div>
        <label id="constraint-check-fields" class="field wide" hidden style="width: 100%; margin-top: 6px;">
          <span>Check Expression</span>
          <input name="checkClause" placeholder="age >= 18 AND status != 'banned'" autocomplete="off" spellcheck="false" />
        </label>
        <button class="btn primary" type="submit" style="margin-top: 10px;">${icons.plus} Add Constraint</button>
      </div>
      <div class="form-status" id="add-constraint-status"></div>
    </form>
  `;
}

async function loadStructure(tab: StructureTab): Promise<void> {
  tab.loading = true;
  tab.error = undefined;
  if (activeTab() === tab) renderWorkspace();

  try {
    const [cols, idxs, constrs] = await Promise.all([
      api.describeTable(tab.connectionId, tab.schema, tab.table),
      api.listIndexes(tab.connectionId, tab.schema, tab.table).catch(() => []),
      api.listConstraints(tab.connectionId, tab.schema, tab.table).catch(() => []),
    ]);
    tab.columns = cols;
    tab.indexes = idxs;
    tab.constraints = constrs;
  } catch (error) {
    tab.error = errorMessage(error);
  } finally {
    tab.loading = false;
    if (activeTab() === tab) renderWorkspace();
  }
}

async function addIndexAction(tab: StructureTab, form: HTMLFormElement): Promise<void> {
  const status = form.querySelector<HTMLElement>("#add-index-status");
  const data = new FormData(form);
  const name = String(data.get("name") ?? "").trim();
  const colsStr = String(data.get("columns") ?? "").trim();
  const indexType = String(data.get("indexType") ?? "BTREE");
  const unique = data.get("unique") !== null;

  const columns = colsStr
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (columns.length === 0) {
    if (status) {
      status.className = "form-status error";
      status.textContent = "Please specify at least one column.";
    }
    return;
  }

  if (status) {
    status.className = "form-status info";
    status.textContent = "Creating index…";
  }

  try {
    const input: CreateIndexInput = {
      name,
      columns,
      indexType,
      unique,
    };
    await api.createIndex(tab.connectionId, tab.schema, tab.table, input);
    toast("Index created successfully", "success");
    form.reset();
    if (status) status.textContent = "";
    await loadStructure(tab);
  } catch (error) {
    if (status) {
      status.className = "form-status error";
      status.textContent = errorMessage(error);
    }
  }
}

async function deleteIndexAction(tab: StructureTab, indexName: string): Promise<void> {
  const confirmed = await confirmDialog(
    "Drop index",
    `Drop index "${indexName}" on table "${tab.table}"?`,
    "Drop index",
    true,
  );
  if (!confirmed) return;

  toast(`Dropping index ${indexName}…`, "info");
  try {
    await api.dropIndex(tab.connectionId, tab.schema, tab.table, indexName);
    toast(`Index "${indexName}" dropped successfully`, "success");
    await loadStructure(tab);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function addConstraintAction(tab: StructureTab, form: HTMLFormElement): Promise<void> {
  const status = form.querySelector<HTMLElement>("#add-constraint-status");
  const data = new FormData(form);
  const name = String(data.get("name") ?? "").trim();
  const constraintType = String(data.get("constraintType") ?? "FOREIGN KEY");
  const colsStr = String(data.get("columns") ?? "").trim();
  const checkClause = String(data.get("checkClause") ?? "").trim();
  const foreignTable = String(data.get("foreignTable") ?? "").trim();
  const foreignColsStr = String(data.get("foreignColumns") ?? "").trim();
  const onDelete = String(data.get("onDelete") ?? "").trim() || undefined;
  const onUpdate = String(data.get("onUpdate") ?? "").trim() || undefined;

  const columns = colsStr
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const foreignColumns = foreignColsStr
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (constraintType !== "CHECK" && columns.length === 0) {
    if (status) {
      status.className = "form-status error";
      status.textContent = "Please specify local column(s).";
    }
    return;
  }
  if (constraintType === "CHECK" && !checkClause) {
    if (status) {
      status.className = "form-status error";
      status.textContent = "Please specify a CHECK expression.";
    }
    return;
  }
  if (constraintType === "FOREIGN KEY" && !foreignTable) {
    if (status) {
      status.className = "form-status error";
      status.textContent = "Please specify the foreign referenced table.";
    }
    return;
  }

  if (status) {
    status.className = "form-status info";
    status.textContent = "Adding constraint…";
  }

  try {
    const input: CreateConstraintInput = {
      name,
      constraintType,
      columns,
      checkClause: constraintType === "CHECK" ? checkClause : undefined,
      foreignTable: constraintType === "FOREIGN KEY" ? foreignTable : undefined,
      foreignColumns: foreignColumns.length > 0 ? foreignColumns : undefined,
      onDelete,
      onUpdate,
    };
    await api.createConstraint(tab.connectionId, tab.schema, tab.table, input);
    toast("Constraint created successfully", "success");
    form.reset();
    if (status) status.textContent = "";
    await refreshAfterStructureChange(tab);
  } catch (error) {
    if (status) {
      status.className = "form-status error";
      status.textContent = errorMessage(error);
    }
  }
}

async function deleteConstraintAction(
  tab: StructureTab,
  constraintName: string,
  constraintType: string,
): Promise<void> {
  const confirmed = await confirmDialog(
    "Drop constraint",
    `Drop constraint "${constraintName}" on table "${tab.table}"?`,
    "Drop constraint",
    true,
  );
  if (!confirmed) return;

  toast(`Dropping constraint ${constraintName}…`, "info");
  try {
    await api.dropConstraint(
      tab.connectionId,
      tab.schema,
      tab.table,
      constraintName,
      constraintType,
    );
    toast(`Constraint "${constraintName}" dropped successfully`, "success");
    await refreshAfterStructureChange(tab);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function refreshAfterStructureChange(tab: StructureTab): Promise<void> {
  for (const other of tabs) {
    if (
      other.type === "table" &&
      other.profileId === tab.profileId &&
      other.schema === tab.schema &&
      other.table === tab.table
    ) {
      other.columns = undefined;
      other.result = undefined;
      void loadPreview(other);
    }
  }
  await loadStructure(tab);
}

function openRenameTableModal(tab: StructureTab): void {
  const backdrop = openModal(`
    <form class="modal small" id="rename-table-form" novalidate>
      <div class="modal-head">
        <div>
          <h2>Rename table</h2>
          <small class="modal-subtitle"><span class="crumb">${esc(tab.schema)}</span>.${esc(tab.table)}</small>
        </div>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body">
        <div class="form-grid">
          <label class="field wide">
            <span>New table name</span>
            <input name="tableName" value="${esc(tab.table)}" autocomplete="off" spellcheck="false" required />
          </label>
        </div>
        <div class="form-status wide" id="rename-table-status"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-close="true">Cancel</button>
        <span class="spacer"></span>
        <button type="submit" class="btn primary">${icons.edit} Rename</button>
      </div>
    </form>
  `);

  const form = backdrop.querySelector<HTMLFormElement>("#rename-table-form")!;
  const status = backdrop.querySelector<HTMLDivElement>("#rename-table-status")!;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const newName = String(data.get("tableName") ?? "").trim();
    if (!newName) {
      status.className = "form-status wide error";
      status.textContent = "A new table name is required.";
      return;
    }
    if (newName === tab.table) {
      closeModal();
      return;
    }

    const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    submit.disabled = true;
    status.className = "form-status wide info";
    status.innerHTML = spinner("Renaming table…");
    try {
      await api.renameTable(
        tab.connectionId,
        tab.schema,
        tab.table,
        newName,
      );
      closeModal();
      applyTableRename(tab, newName);
      toast(`Table renamed to ${newName}`, "success");
    } catch (error) {
      submit.disabled = false;
      status.className = "form-status wide error";
      status.textContent = errorMessage(error);
    }
  });
}

function applyTableRename(tab: StructureTab, newName: string): void {
  const oldName = tab.table;
  const conn = conns.get(tab.profileId);
  const cached = conn?.tables[tab.schema];
  if (conn && cached) {
    conn.tables[tab.schema] = cached.map((table) =>
      table.name === oldName ? { ...table, name: newName } : table,
    );
  }

  for (const other of tabs) {
    if (other.type !== "table" && other.type !== "structure") continue;
    if (
      other.profileId !== tab.profileId ||
      other.schema !== tab.schema ||
      other.table !== oldName
    ) {
      continue;
    }
    other.table = newName;
    other.title = `${other.schema}.${newName}`;
    if (other.type === "table") {
      other.columns = undefined;
      other.result = undefined;
      void loadPreview(other);
    }
  }

  renderSidebar();
  renderTabbar();
  renderWorkspace();
}

function editableDefault(column: TableColumn, kind: DbKind): string {
  if (column.defaultValue === null) return "";
  if (kind === "postgres") return column.defaultValue;

  const value = column.defaultValue.trim();
  const upper = value.toUpperCase();
  const expression =
    value.startsWith("(") ||
    upper.startsWith("CURRENT_TIMESTAMP") ||
    upper.startsWith("CURRENT_DATE") ||
    upper.startsWith("CURRENT_TIME") ||
    upper === "NULL";
  if (expression) return value;
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
}

function openEditFieldModal(tab: StructureTab, column: TableColumn): void {
  const conn = conns.get(tab.profileId);
  const kind = conn?.profile.kind ?? "postgres";
  const enumTypes = kind === "postgres" ? (conn?.enumTypes ?? []) : [];
  const originalEnumValues = kind === "mysql" ? parseMysqlEnum(column.typeName) : null;
  const originalDefault = editableDefault(column, kind);
  const backdrop = openModal(`
    <form class="modal small" id="edit-field-form" novalidate>
      <div class="modal-head">
        <div>
          <h2>Edit field</h2>
          <small class="modal-subtitle"><span class="crumb">${esc(tab.schema)}</span>.${esc(tab.table)}</small>
        </div>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body">
        <p class="row-hint">Renaming or changing a field runs an ALTER TABLE statement. Primary key and auto increment attributes are preserved when the database supports it.</p>
        <div class="form-grid">
          <label class="field">
            <span>Name</span>
            <input name="name" value="${esc(column.name)}" autocomplete="off" spellcheck="false" required />
          </label>
          <label class="field">
            <span>Type</span>
            <select name="type">${typeOptionsHtml(
              kind,
              originalEnumValues !== null ? "enum" : column.typeName,
              enumTypes,
            )}</select>
          </label>
          <label class="field" id="edit-enum-field" ${originalEnumValues === null ? "hidden" : ""}>
            <span>Enum values</span>
            <input name="enumValues" value="${esc(originalEnumValues ?? "")}" placeholder="active, inactive" autocomplete="off" spellcheck="false" />
          </label>
          <label class="field wide">
            <span>Default</span>
            <input name="default" value="${esc(originalDefault)}" placeholder="0, 'text', CURRENT_TIMESTAMP" autocomplete="off" spellcheck="false" />
            <small>Leave blank to remove the default. Use a SQL expression.</small>
          </label>
          <label class="check wide">
            <input type="checkbox" name="nullable" ${column.nullable ? "checked" : ""} />
            <span>Nullable</span>
          </label>
        </div>
        <div class="form-status wide" id="edit-field-status"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-close="true">Cancel</button>
        <span class="spacer"></span>
        <button type="submit" class="btn primary">${icons.edit} Save field</button>
      </div>
    </form>
  `);

  const form = backdrop.querySelector<HTMLFormElement>("#edit-field-form")!;
  const status = backdrop.querySelector<HTMLDivElement>("#edit-field-status")!;
  const typeSelect = form.querySelector<HTMLSelectElement>('[name="type"]');
  const enumField = form.querySelector<HTMLElement>("#edit-enum-field");
  const syncEnumField = () => {
    if (!enumField) return;
    enumField.hidden = kind !== "mysql" || typeSelect?.value !== "enum";
  };
  typeSelect?.addEventListener("change", syncEnumField);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    let dataType = String(data.get("type") ?? "").trim();
    const edit: EditColumn = {
      name: column.name,
      newName: String(data.get("name") ?? "").trim(),
      dataType,
      nullable: data.get("nullable") === "on",
      defaultValue: String(data.get("default") ?? "").trim() || null,
    };

    if (!edit.newName || !edit.dataType) {
      status.className = "form-status wide error";
      status.textContent = "A field name and type are required.";
      return;
    }
    if (dataType === "enum") {
      const values = String(data.get("enumValues") ?? "").trim();
      if (!values.split(",").some((value) => value.trim())) {
        status.className = "form-status wide error";
        status.textContent = "Enter at least one enum value.";
        return;
      }
      dataType = mysqlEnumType(values);
      edit.dataType = dataType;
    }
    if (
      edit.newName === column.name &&
      edit.dataType === column.typeName &&
      edit.nullable === column.nullable &&
      edit.defaultValue === (originalDefault.trim() || null)
    ) {
      status.className = "form-status wide info";
      status.textContent = "No changes to save.";
      return;
    }

    const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    submit.disabled = true;
    status.className = "form-status wide info";
    status.innerHTML = spinner("Saving field…");
    try {
      await api.editColumn(
        tab.connectionId,
        tab.schema,
        tab.table,
        edit,
      );
      closeModal();
      toast("Field updated", "success");
      await refreshAfterStructureChange(tab);
    } catch (error) {
      submit.disabled = false;
      status.className = "form-status wide error";
      status.textContent = errorMessage(error);
    }
  });
}

async function addField(
  tab: StructureTab,
  form: HTMLFormElement,
): Promise<void> {
  const data = new FormData(form);
  const name = String(data.get("name") ?? "").trim();
  let dataType = String(data.get("type") ?? "").trim();
  const nullable = data.get("nullable") === "on";
  const defaultValue = String(data.get("default") ?? "").trim() || null;
  const status = form.querySelector<HTMLDivElement>("#add-field-status")!;
  if (!name || !dataType) {
    status.className = "form-status error";
    status.textContent = "A field name and type are required.";
    return;
  }
  if (dataType === "enum") {
    const values = String(data.get("enumValues") ?? "").trim();
    if (!values.split(",").some((value) => value.trim())) {
      status.className = "form-status error";
      status.textContent = "Enter at least one enum value.";
      return;
    }
    dataType = mysqlEnumType(values);
  }

  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  submit.disabled = true;
  status.className = "form-status info";
  status.innerHTML = spinner("Adding field…");
  try {
    await api.addColumn(tab.connectionId, tab.schema, tab.table, {
      name,
      dataType,
      nullable,
      primaryKey: false,
      defaultValue,
    });
    form.reset();
    status.className = "form-status success";
    status.textContent = `Field "${name}" added.`;
    toast(`Field "${name}" added`, "success");
    await refreshAfterStructureChange(tab);
  } catch (error) {
    submit.disabled = false;
    status.className = "form-status error";
    status.textContent = errorMessage(error);
  }
}

async function deleteField(
  tab: StructureTab,
  column: TableColumn,
): Promise<void> {
  const confirmed = await confirmDialog(
    "Delete field",
    `Delete field "${column.name}" from "${tab.table}"? This cannot be undone.`,
  );
  if (!confirmed) return;

  try {
    await api.dropColumn(tab.connectionId, tab.schema, tab.table, column.name);
    toast(`Field "${column.name}" deleted`, "success");
    await refreshAfterStructureChange(tab);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

/* ------------------------------------------------------------ result view */

function resultPanelHtml(tab: QueryTab | TableTab): string {
  if (tab.type === "query" && tab.running) {
    return `<div class="panel-state">${spinner("Running query…")}</div>`;
  }
  if (tab.type === "table" && tab.loading) {
    return `<div class="panel-state">${spinner("Loading rows…")}</div>`;
  }
  if (tab.error) {
    return `
      <div class="panel-state error">
        <div class="error-title">Query failed</div>
        <pre>${esc(tab.error)}</pre>
      </div>
    `;
  }
  if (!tab.result) {
    return `<div class="panel-state muted">${tab.type === "query" ? "Run a query to see results here." : ""}</div>`;
  }
  if (tab.type === "table") {
    return gridHtml(
      tab.result,
      tab.selectedRow,
      (tab.page - 1) * tab.pageSize,
      tab.sort,
      tab.selectedRows,
      tab.hiddenColumns,
      tab.columnOrder,
      tab.foreignKeys ?? [],
      tab.draftNewRow,
      false,
    );
  }
  return gridHtml(tab.result, null);
}

function getOrderedColumns(
  allColumns: QueryResult["columns"],
  columnOrder: string[],
  hiddenColumns: Set<string>,
): { column: QueryResult["columns"][0]; originalIndex: number }[] {
  const map = new Map<string, { column: QueryResult["columns"][0]; originalIndex: number }>();
  allColumns.forEach((c, i) => map.set(c.name, { column: c, originalIndex: i }));

  const result: { column: QueryResult["columns"][0]; originalIndex: number }[] = [];
  const added = new Set<string>();

  for (const name of columnOrder) {
    if (map.has(name) && !hiddenColumns.has(name) && name !== "__rowid") {
      result.push(map.get(name)!);
      added.add(name);
    }
  }

  allColumns.forEach((c, i) => {
    if (!added.has(c.name) && !hiddenColumns.has(c.name) && c.name !== "__rowid") {
      result.push({ column: c, originalIndex: i });
    }
  });

  return result;
}

function gridHtml(
  result: QueryResult,
  selectedRow: number | null,
  rowOffset = 0,
  sortList: SortColumn[] = [],
  selectedRows: Set<number> = new Set(),
  hiddenColumns: Set<string> = new Set(),
  columnOrder: string[] = [],
  foreignKeys: ForeignKeyRef[] = [],
  draftNewRow: Record<string, string> | null = null,
  showFooter = true,
): string {
  const affected = result.rowsAffected;
  const meta = showFooter
    ? `
    <div class="result-footer">
      ${
        affected === null
          ? ""
          : `<span><strong>${affected}</strong> row${affected === 1 ? "" : "s"} affected</span>
      <span class="dot">·</span>`
      }
      <span>${fmtMs(result.durationMs)}</span>
    </div>
  `
    : "";

  if (result.columns.length === 0) {
    return `<div class="panel-state muted">Statement executed. No result set.</div>${meta}`;
  }

  const activeCols = getOrderedColumns(result.columns, columnOrder, hiddenColumns);
  const allSelected = result.rows.length > 0 && selectedRows.size === result.rows.length;

  const fkMap = new Map<string, ForeignKeyRef>();
  for (const fk of foreignKeys) {
    fkMap.set(fk.column, fk);
  }

  const head = activeCols
    .map(({ column }) => {
      const sortIdx = sortList.findIndex((s) => s.column === column.name);
      let sortIndicator = "";
      if (sortIdx !== -1) {
        const s = sortList[sortIdx];
        const badge = sortList.length > 1 ? `<span class="sort-badge">${sortIdx + 1}</span>` : "";
        sortIndicator = `<span class="sort-icon ${s.desc ? "desc" : "asc"}">${s.desc ? icons.sortDesc : icons.sortAsc}${badge}</span>`;
      }
      const fk = fkMap.get(column.name);
      const fkBadge = fk
        ? `<span class="fk-col-badge" title="Foreign key to ${esc(fk.foreignTable)}.${esc(fk.foreignColumn)}">${icons.link}</span>`
        : "";

      return `<th class="sortable-th" data-col-name="${esc(column.name)}" title="${esc(column.name)} (${esc(column.typeName)})"><div class="th-content"><span class="col-name">${esc(column.name)}${fkBadge}</span>${sortIndicator}</div></th>`;
    })
    .join("");

  const body = result.rows
    .map(
      (row, index) => {
        const isSelected = selectedRows.has(index) || selectedRow === index;
        return `
      <tr class="${isSelected ? "selected" : ""}" data-row-index="${index}">
        <td class="select-cell" data-select-row="${index}">
          <input type="checkbox" class="row-checkbox" data-row="${index}" ${selectedRows.has(index) ? "checked" : ""} />
        </td>
        <td class="rownum">${rowOffset + index + 1}</td>
        ${activeCols.map(({ originalIndex, column }) => cellHtml(row[originalIndex], originalIndex, fkMap.get(column.name))).join("")}
      </tr>
    `;
      },
    )
    .join("");

  let draftRowHtml = "";
  if (draftNewRow !== null) {
    const draftCells = activeCols
      .map(({ column }) => {
        const val = draftNewRow[column.name] ?? "";
        const inputKind = getFieldInputKind(column.typeName);
        const enumOpts = inputKind === "enum" ? parseEnumOptions(column.typeName) : [];

        if (inputKind === "enum" && enumOpts.length > 0) {
          const optsHtml = ['<option value="">-- NULL --</option>', ...enumOpts.map((o) => `<option value="${esc(o)}" ${val === o ? "selected" : ""}>${esc(o)}</option>`)].join("");
          return `<td class="cell draft-cell"><select class="draft-input" data-draft-col="${esc(column.name)}">${optsHtml}</select></td>`;
        }
        if (inputKind === "date" || inputKind === "time" || inputKind === "datetime-local") {
          let valFmt = val;
          if (inputKind === "datetime-local" && valFmt.includes(" ")) {
            valFmt = valFmt.replace(" ", "T").slice(0, 19);
          }
          return `<td class="cell draft-cell"><input type="${inputKind}" class="draft-input" data-draft-col="${esc(column.name)}" value="${esc(valFmt)}" /></td>`;
        }

        return `<td class="cell draft-cell"><input class="draft-input" data-draft-col="${esc(column.name)}" value="${esc(val)}" placeholder="value / NULL" autocomplete="off" spellcheck="false" /></td>`;
      })
      .join("");

    draftRowHtml = `
      <tr class="draft-row">
        <td class="select-cell draft-actions-cell" title="Save row (Ctrl+Enter)">
          <button type="button" class="icon-btn tiny primary" id="btn-save-draft-row">${icons.plus}</button>
        </td>
        <td class="rownum draft-cancel-cell" title="Cancel (Esc)">
          <div style="display: flex; align-items: center; justify-content: center; gap: 2px;">
            <button type="button" class="icon-btn tiny" id="btn-fake-draft-row" title="Fill with fake / mock data">${icons.sparkles}</button>
            <button type="button" class="icon-btn tiny danger" id="btn-cancel-draft-row" title="Cancel (Esc)">${icons.x}</button>
          </div>
        </td>
        ${draftCells}
      </tr>
    `;
  }

  return `
    <div class="grid-scroll">
      <table class="grid">
        <thead>
          <tr>
            <th class="select-all-th"><input type="checkbox" class="select-all-checkbox" ${allSelected ? "checked" : ""} title="Select all rows on page" /></th>
            <th class="rownum">#</th>
            ${head}
          </tr>
        </thead>
        <tbody>
          ${draftRowHtml}
          ${body}
        </tbody>
      </table>
    </div>
    ${meta}
  `;
}

function formatXml(xml: string): string {
  let formatted = "";
  let indent = 0;
  const tab = "  ";
  xml.split(/>\s*</).forEach((node) => {
    if (node.match(/^\/\w/)) indent = Math.max(0, indent - 1);
    formatted += tab.repeat(indent) + "<" + node + ">\n";
    if (node.match(/^<?\w[^>]*[^\/]$/)) indent++;
  });
  return formatted.substring(1, formatted.length - 2);
}

function openViewerModal(title: string, rawText: string, format: "json" | "xml" | "text"): void {
  let formatted = rawText;
  if (format === "json") {
    try {
      const parsed = JSON.parse(rawText);
      formatted = JSON.stringify(parsed, null, 2);
    } catch {
      formatted = rawText;
    }
  } else if (format === "xml") {
    try {
      formatted = formatXml(rawText);
    } catch {
      formatted = rawText;
    }
  }

  const backdrop = openModal(`
    <div class="modal medium" id="viewer-modal">
      <div class="modal-head">
        <div>
          <h2>${esc(title)} Viewer</h2>
          <small class="modal-subtitle">${rawText.length.toLocaleString()} characters</small>
        </div>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body" style="padding: 0; display: flex; flex-direction: column;">
        <div class="viewer-toolbar">
          <span class="tag ${format === "json" ? "pk" : ""}">${format.toUpperCase()}</span>
          <span class="spacer"></span>
          <button type="button" class="btn ghost small" id="btn-copy-viewer">${icons.copy} Copy</button>
        </div>
        <textarea class="viewer-content" id="viewer-textarea" readonly spellcheck="false">${esc(formatted)}</textarea>
      </div>
      <div class="modal-foot">
        <span class="spacer"></span>
        <button type="button" class="btn primary" data-close="true">Close</button>
      </div>
    </div>
  `);

  backdrop.querySelector<HTMLButtonElement>("#btn-copy-viewer")?.addEventListener("click", () => {
    void navigator.clipboard.writeText(formatted).then(() => {
      toast("Copied to clipboard", "success");
    });
  });
}

function cellHtml(value: unknown, columnIndex: number, fk?: ForeignKeyRef): string {
  const attrs = `data-col-index="${columnIndex}"`;
  let fkAction = "";
  if (fk && value !== null && value !== undefined && value !== "") {
    const valStr = String(value);
    fkAction = `<button type="button" class="fk-jump-btn" data-fk-schema="${esc(fk.foreignSchema)}" data-fk-table="${esc(fk.foreignTable)}" data-fk-col="${esc(fk.foreignColumn)}" data-fk-val="${esc(valStr)}" title="Jump to ${esc(fk.foreignTable)} where ${esc(fk.foreignColumn)} = ${esc(valStr)}">${icons.link}</button>`;
  }

  if (value === null || value === undefined) {
    return `<td class="cell null" ${attrs}>NULL</td>`;
  }
  if (typeof value === "number") {
    return `<td class="cell num" ${attrs}>${esc(value)}${fkAction}</td>`;
  }
  if (typeof value === "boolean") {
    return `<td class="cell bool" ${attrs}>${value ? "true" : "false"}</td>`;
  }
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === "") {
    return `<td class="cell empty" ${attrs}>empty</td>`;
  }
  const trimmed = text.trim();
  const isJson = (trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"));
  const isXml = trimmed.startsWith("<") && trimmed.endsWith(">");
  let viewAction = "";
  if (isJson || isXml || text.length > 80) {
    const kind = isJson ? "json" : isXml ? "xml" : "text";
    viewAction = `<button type="button" class="cell-view-btn" data-viewer-kind="${kind}" title="Preview in ${kind.toUpperCase()} viewer">${icons.code}</button>`;
  }

  return `<td class="cell" ${attrs} title="${esc(text.slice(0, 2000))}"><span class="cell-text">${esc(text)}</span>${fkAction}${viewAction}</td>`;
}

function updateResultPanel(tab: ViewTab): void {
  if (tab.type === "structure" || tab.type === "create-table" || tab.type === "settings") return;
  if (activeTab() !== tab) return;
  const panel = byId<HTMLDivElement>("result-panel");
  if (panel) panel.innerHTML = resultPanelHtml(tab);
}

function updateRowActions(tab: TableTab): void {
  if (activeTab() !== tab) return;
  const el = byId<HTMLSpanElement>("row-actions");
  if (el) el.innerHTML = rowActionsHtml(tab);
}

function setRunButton(running: boolean): void {
  const button = byId<HTMLButtonElement>("btn-run");
  if (!button) return;
  button.disabled = running;
  button.innerHTML = running ? spinner("Running…") : `${icons.play} Run`;
}

/* -------------------------------------------------------------- query flow */

async function runQuery(tab: QueryTab): Promise<void> {
  if (tab.running) return;

  const editor = byId<HTMLTextAreaElement>("sql-editor");
  let sql = tab.sql;
  if (editor) {
    const { selectionStart, selectionEnd } = editor;
    if (selectionStart !== selectionEnd) {
      sql = editor.value.slice(selectionStart, selectionEnd);
    } else {
      sql = editor.value;
    }
  }

  if (!sql.trim()) {
    toast("Nothing to run", "error");
    return;
  }

  const conn = [...conns.values()].find((c) => c.session.id === tab.connectionId);
  if (!conn) {
    tab.error = "This query tab is not connected to a database anymore.";
    updateResultPanel(tab);
    return;
  }

  tab.running = true;
  tab.error = undefined;
  setRunButton(true);
  updateResultPanel(tab);

  try {
    const result = await api.runQuery(tab.connectionId, sql);
    tab.result = result;
    pushHistory({
      at: Date.now(),
      connection: conn.profile.name,
      sql,
      durationMs: result.durationMs,
      ok: true,
    });
    if (conn.profile.kind === "postgres") void refreshEnumTypes(conn.profile.id);
  } catch (error) {
    const message = errorMessage(error);
    tab.error = message;
    reportError(message, "Query run failed");
    pushHistory({
      at: Date.now(),
      connection: conn.profile.name,
      sql,
      durationMs: 0,
      ok: false,
    });
  } finally {
    tab.running = false;
    setRunButton(false);
    updateResultPanel(tab);
  }
}

async function loadPreview(tab: TableTab): Promise<void> {
  if (tab.loading) return;
  const conn = [...conns.values()].find((c) => c.session.id === tab.connectionId);
  if (!conn) {
    tab.error = "This connection is closed.";
    updateResultPanel(tab);
    return;
  }

  tab.loading = true;
  tab.error = undefined;
  tab.selectedRow = null;
  tab.selectedRows.clear();
  updateResultPanel(tab);
  updateTableToolbar(tab);

  try {
    if (!tab.columns) {
      void api.describeTable(tab.connectionId, tab.schema, tab.table).then((cols) => {
        tab.columns = cols;
        const container = byId<HTMLDivElement>("table-filter-container");
        if (container && tab.filterOpen) {
          container.innerHTML = filterBarHtml(tab);
          attachFilterEvents(tab);
        }
      }).catch(() => undefined);
    }
    if (!tab.foreignKeys) {
      void api.listForeignKeys(tab.connectionId, tab.schema, tab.table).then((fks) => {
        tab.foreignKeys = fks;
        updateResultPanel(tab);
      }).catch(() => undefined);
    }
    tab.result = await api.tablePage(
      tab.connectionId,
      tab.schema,
      tab.table,
      tab.page,
      tab.pageSize,
      tab.sort,
      tab.filters,
      tab.search,
    );
    const totalPages = pageCount(tab);
    if (tab.page > totalPages) {
      tab.page = totalPages;
      tab.result = await api.tablePage(
        tab.connectionId,
        tab.schema,
        tab.table,
        tab.page,
        tab.pageSize,
        tab.sort,
        tab.filters,
        tab.search,
      );
    }
  } catch (error) {
    const message = errorMessage(error);
    tab.error = message;
    reportError(message, "Table preview failed");
  } finally {
    tab.loading = false;
    updateResultPanel(tab);
    updateTableToolbar(tab);
  }
}

/* --------------------------------------------------------------- row CRUD */

function cellToText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function cellToInput(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return cellToText(value);
}

function isLongTextField(typeName: string): boolean {
  const type = typeName.toLowerCase();
  return type === "json" || type === "jsonb" || type.includes("text");
}

function getFieldInputKind(typeName: string): "date" | "time" | "datetime-local" | "enum" | "text" {
  const t = typeName.toLowerCase().trim();
  if (t === "date") return "date";
  if (t === "time" || t.startsWith("time(") || t.startsWith("time without") || t.startsWith("time with")) return "time";
  if (t.includes("timestamp") || t === "datetime" || t.startsWith("datetime(")) return "datetime-local";
  if (t.startsWith("enum(") || t === "enum") return "enum";
  return "text";
}

function parseEnumOptions(typeName: string): string[] {
  const parsed = parseMysqlEnum(typeName);
  if (parsed) {
    return parsed.split(",").map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

function generateFakeValue(colName: string, typeName: string): string {
  const name = colName.toLowerCase();
  const type = typeName.toLowerCase();

  // Name / Person
  if (name.includes("first_name") || name === "firstname") {
    const list = ["Alex", "Jordan", "Taylor", "Morgan", "Sam", "Chris", "Budi", "Siti"];
    return list[Math.floor(Math.random() * list.length)];
  }
  if (name.includes("last_name") || name === "lastname") {
    const list = ["Smith", "Johnson", "Williams", "Santoso", "Wijaya", "Pratama", "Kurniawan"];
    return list[Math.floor(Math.random() * list.length)];
  }
  if (name.includes("name") || name.includes("author") || name.includes("user")) {
    const list = ["John Doe", "Jane Doe", "Ahmad Kholil", "Budi Santoso", "Dewi Lestari", "Rian Pratama"];
    return list[Math.floor(Math.random() * list.length)];
  }

  // Email
  if (name.includes("email") || name.includes("mail")) {
    const domains = ["example.com", "mail.test", "chilldb.dev", "company.org"];
    const rand = Math.floor(Math.random() * 899) + 100;
    const domain = domains[Math.floor(Math.random() * domains.length)];
    return `user${rand}@${domain}`;
  }

  // Phone
  if (name.includes("phone") || name.includes("telp") || name.includes("mobile")) {
    const num = Math.floor(Math.random() * 89999999) + 10000000;
    return `+62812${num}`;
  }

  // UUID
  if (type.includes("uuid") || name.includes("uuid") || name.includes("guid")) {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  // Dates & Times
  const now = new Date();
  if (type === "date" || name.includes("date") || name.includes("dob") || name.includes("birth")) {
    return now.toISOString().slice(0, 10);
  }
  if (type.includes("time") && !type.includes("timestamp")) {
    return now.toTimeString().slice(0, 8);
  }
  if (type.includes("timestamp") || type === "datetime" || type.startsWith("datetime(")) {
    return now.toISOString().slice(0, 19).replace("T", " ");
  }

  // Address & City
  if (name.includes("city") || name.includes("kota")) {
    const cities = ["Jakarta", "Surabaya", "Bandung", "Yogyakarta", "Semarang", "Singapore", "Tokyo"];
    return cities[Math.floor(Math.random() * cities.length)];
  }
  if (name.includes("country") || name.includes("negara")) {
    const countries = ["Indonesia", "Singapore", "Malaysia", "Japan", "United States"];
    return countries[Math.floor(Math.random() * countries.length)];
  }
  if (name.includes("address") || name.includes("alamat")) {
    const streets = ["Jl. Sudirman No.", "Jl. Thamrin No.", "Jl. Gatot Subroto No.", "Main St."];
    return `${streets[Math.floor(Math.random() * streets.length)]} ${Math.floor(Math.random() * 120) + 1}`;
  }

  // Title / Subject / Description
  if (name.includes("title") || name.includes("judul") || name.includes("subject")) {
    const titles = ["Project Alpha Update", "Monthly Report", "New Feature Proposal", "System Maintenance Notice"];
    return titles[Math.floor(Math.random() * titles.length)];
  }
  if (name.includes("desc") || name.includes("bio") || name.includes("notes") || name.includes("content")) {
    return "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore.";
  }

  // URLs
  if (name.includes("url") || name.includes("website") || name.includes("link") || name.includes("avatar")) {
    return `https://example.com/item-${Math.floor(Math.random() * 100)}`;
  }

  // Enums
  const enumOpts = parseEnumOptions(typeName);
  if (enumOpts.length > 0) {
    return enumOpts[Math.floor(Math.random() * enumOpts.length)];
  }

  // Boolean
  if (type === "bool" || type === "boolean" || name.startsWith("is_") || name.startsWith("has_")) {
    return Math.random() > 0.5 ? "true" : "false";
  }

  // Numbers / Currency / Amounts
  if (name.includes("price") || name.includes("amount") || name.includes("salary") || name.includes("total")) {
    return (Math.floor(Math.random() * 500) * 1000 + 50000).toString();
  }
  if (name.includes("age") || name.includes("umur")) {
    return (Math.floor(Math.random() * 45) + 18).toString();
  }
  if (type.includes("int") || type.includes("num") || type.includes("decimal") || type.includes("float")) {
    return (Math.floor(Math.random() * 90) + 10).toString();
  }

  return `Sample ${colName} ${Math.floor(Math.random() * 900) + 100}`;
}

function selectedRow(tab: TableTab): unknown[] | null {
  if (tab.selectedRow === null) return null;
  return tab.result?.rows[tab.selectedRow] ?? null;
}

function rowByColumn(
  tab: TableTab,
  row: unknown[],
): Map<string, unknown> {
  const values = new Map<string, unknown>();
  tab.result?.columns.forEach((column, index) => {
    values.set(column.name, row[index]);
  });
  return values;
}

function sqliteRowId(tab: TableTab, row: unknown[]): string | null {
  const conn = conns.get(tab.profileId);
  if (conn?.profile.kind !== "sqlite") return null;
  const idx = tab.result?.columns.findIndex((c) => c.name === "__rowid") ?? -1;
  if (idx < 0 || !row) return null;
  const v = row[idx];
  return v === null || v === undefined ? null : String(v);
}


function openRowEditor(tab: TableTab, mode: "insert" | "edit"): void {
  if (tab.isView) {
    toast("Views are read-only", "error");
    return;
  }

  const original = mode === "edit" ? selectedRow(tab) : null;
  if (mode === "edit" && !original) {
    toast("Select a row first", "error");
    return;
  }

  const current = rowByColumn(tab, original ?? []);

  void (async () => {
    let columns: TableColumn[];
    try {
      columns = await api.describeTable(
        tab.connectionId,
        tab.schema,
        tab.table,
      );
    } catch (error) {
      toast(errorMessage(error), "error");
      return;
    }

    const connKind = conns.get(tab.profileId)?.profile.kind;
    const rowIdKind = connKind === "sqlite";
    const modalRowId = mode === "edit" && rowIdKind && !columns.some((column) => column.primaryKey)
      ? sqliteRowId(tab, original ?? [])
      : null;
    if (mode === "edit" && !columns.some((column) => column.primaryKey) && modalRowId === null) {
      toast("This table has no primary key, so rows cannot be edited safely", "error");
      return;
    }

    const fields = columns
      .map((column, index) => {
        const isAuto = mode === "insert" && column.autoIncrement;
        const isKey = mode === "edit" && column.primaryKey;
        const locked = isAuto || isKey;
        const value = current.get(column.name);
        const isNull =
          mode === "edit" && (value === null || value === undefined);
        const placeholder = isAuto
          ? "auto-generated"
          : column.defaultValue
            ? `default: ${column.defaultValue}`
            : column.nullable
              ? "NULL"
              : column.typeName;
        const longText = isLongTextField(column.typeName);
        const inputKind = getFieldInputKind(column.typeName);
        const enumOpts = inputKind === "enum" ? parseEnumOptions(column.typeName) : [];
        const fieldValue = isAuto ? "" : cellToText(value);
        let controlHtml = "";

        if (locked) {
          controlHtml = `<input data-row-field="${index}" value="${esc(fieldValue)}" placeholder="${esc(placeholder)}" disabled />`;
        } else if (longText) {
          controlHtml = `<textarea data-row-field="${index}" placeholder="${esc(placeholder)}" spellcheck="false">${esc(fieldValue)}</textarea>`;
        } else if (inputKind === "enum" && enumOpts.length > 0) {
          controlHtml = `
            <select data-row-field="${index}">
              ${column.nullable ? '<option value="">-- NULL --</option>' : ""}
              ${enumOpts
                .map(
                  (opt) =>
                    `<option value="${esc(opt)}" ${fieldValue === opt ? "selected" : ""}>${esc(opt)}</option>`,
                )
                .join("")}
            </select>
          `;
        } else if (inputKind === "date" || inputKind === "time" || inputKind === "datetime-local") {
          let valFmt = fieldValue;
          if (inputKind === "datetime-local" && valFmt.includes(" ")) {
            valFmt = valFmt.replace(" ", "T").slice(0, 19);
          }
          controlHtml = `<input type="${inputKind}" data-row-field="${index}" value="${esc(valFmt)}" placeholder="${esc(placeholder)}" />`;
        } else {
          controlHtml = `<input data-row-field="${index}" value="${esc(fieldValue)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" />`;
        }

        return `
          <label class="row-field ${locked ? "locked" : ""} ${longText ? "long" : ""}">
            <span class="row-field-head">
              <span class="row-field-name">${esc(column.name)}</span>
              <span class="row-field-type">${esc(column.typeName)}</span>
              ${column.primaryKey ? '<span class="tag pk">PK</span>' : ""}
              ${column.autoIncrement ? '<span class="tag">auto</span>' : ""}
            </span>
            <span class="row-field-control">
              ${controlHtml}
              ${
                column.nullable && !locked
                  ? `<label class="null-check"><input type="checkbox" data-null-field="${index}" ${isNull ? "checked" : ""} /> NULL</label>`
                  : ""
              }
            </span>
            ${
              column.defaultValue
                ? `<small class="row-field-default">default: ${esc(column.defaultValue)}</small>`
                : ""
            }
          </label>
        `;
      })
      .join("");

    const backdrop = openModal(`
      <form class="modal row-modal" id="row-form" novalidate>
        <div class="modal-head">
          <div>
            <h2>${mode === "insert" ? "Add row" : "Edit row"}</h2>
            <small class="modal-subtitle"><span class="crumb">${esc(tab.schema)}</span>.${esc(tab.table)}</small>
          </div>
          <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
        </div>
        <div class="modal-body">
          <p class="row-hint">
            ${
              mode === "insert"
                ? "Blank fields with a default use that default. Other blank text inserts an empty string; check NULL for a SQL NULL value."
                : "Primary key columns are used to identify the row and cannot be changed. Blank text updates the column to an empty string."
            }
          </p>
          <div class="row-editor">${fields}</div>
          <div class="form-status" id="row-status"></div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn ghost" data-close="true">Cancel</button>
          ${
            mode === "insert"
              ? `<button type="button" class="btn ghost" id="btn-modal-faker">${icons.sparkles} Fill fake data</button>`
              : ""
          }
          <span class="spacer"></span>
          <button type="submit" class="btn primary">
            ${mode === "insert" ? `${icons.plus} Add row` : `${icons.edit} Save changes`}
          </button>
        </div>
      </form>
    `);

    const form = backdrop.querySelector<HTMLFormElement>("#row-form")!;
    const status = backdrop.querySelector<HTMLDivElement>("#row-status")!;

    backdrop
      .querySelectorAll<HTMLInputElement>("[data-null-field]")
      .forEach((box) => {
        const index = Number(box.dataset.nullField);
        const input = form.querySelector<
          HTMLInputElement | HTMLTextAreaElement
        >(`[data-row-field="${index}"]`);
        if (!input) return;
        const sync = () => {
          input.disabled = box.checked;
          if (box.checked) input.value = "";
        };
        box.addEventListener("change", sync);
        sync();
      });

    backdrop.querySelector<HTMLButtonElement>("#btn-modal-faker")?.addEventListener("click", () => {
      columns.forEach((column, index) => {
        if (column.autoIncrement) return;
        const input = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          `[data-row-field="${index}"]`,
        );
        const nullBox = form.querySelector<HTMLInputElement>(`[data-null-field="${index}"]`);
        if (nullBox) {
          nullBox.checked = false;
          if (input) input.disabled = false;
        }
        if (input) {
          input.value = generateFakeValue(column.name, column.typeName);
        }
      });
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;

      const cells: CellInput[] = [];
      for (let index = 0; index < columns.length; index++) {
        const column = columns[index];
        if (mode === "insert" && column.autoIncrement) continue;
        if (mode === "edit" && column.primaryKey) continue;

        const input = form.querySelector<
          HTMLInputElement | HTMLTextAreaElement
        >(`[data-row-field="${index}"]`);
        if (!input) continue;

        const nullBox = form.querySelector<HTMLInputElement>(
          `[data-null-field="${index}"]`,
        );
        const value = nullBox?.checked ? null : input.value;

        if (
          mode === "insert" &&
          value === "" &&
          column.defaultValue !== null &&
          column.defaultValue !== undefined
        ) {
          continue;
        }

        if (mode === "edit") {
          const oldValue = current.get(column.name);
          const oldText =
            oldValue === null || oldValue === undefined
              ? null
              : cellToText(oldValue);
          if (value === oldText) continue;
        }
        cells.push({ column: column.name, value });
      }

      if (mode === "edit" && cells.length === 0) {
        status.className = "form-status info";
        status.textContent = "No changes to save.";
        return;
      }

      const keys: CellInput[] = columns.some((column) => column.primaryKey)
        ? columns
            .filter((column) => column.primaryKey)
            .map((column) => ({
              column: column.name,
              value:
                mode === "edit"
                  ? cellToInput(current.get(column.name))
                  : null,
            }))
        : modalRowId !== null
          ? [{ column: "rowid", value: modalRowId }]
          : [];

      if (
        mode === "edit" &&
        keys.some((key) => key.value === null)
      ) {
        status.className = "form-status error";
        status.textContent =
          "This row has a NULL primary key value and cannot be changed safely.";
        return;
      }

      submit.disabled = true;
      status.className = "form-status info";
      status.innerHTML = spinner(mode === "insert" ? "Adding row…" : "Saving…");

      try {
        const result =
          mode === "insert"
            ? await api.insertRow(
                tab.connectionId,
                tab.schema,
                tab.table,
                cells,
              )
            : await api.updateRow(
                tab.connectionId,
                tab.schema,
                tab.table,
                cells,
                keys,
              );

        const count = result.rowsAffected ?? 1;
        closeModal();
        if (count === 0) {
          toast("No rows were changed. The row may have been modified or deleted.", "error");
        } else {
          toast(
            `${count} row${count === 1 ? "" : "s"} ${mode === "insert" ? "added" : "updated"}`,
            "success",
          );
        }
        tab.selectedRow = null;
        await loadPreview(tab);
      } catch (error) {
        submit.disabled = false;
        status.className = "form-status error";
        status.textContent = errorMessage(error);
      }
    });
  })();
}

async function saveDraftRow(tab: TableTab): Promise<void> {
  if (!tab.draftNewRow) return;
  const cols = await tableColumns(tab);
  const cells: CellInput[] = [];

  for (const col of cols) {
    const rawVal = tab.draftNewRow[col.name];
    if (rawVal === undefined || rawVal === null || rawVal.trim() === "") {
      if (col.defaultValue || col.autoIncrement) {
        continue;
      }
      if (col.nullable) {
        cells.push({ column: col.name, value: null });
        continue;
      }
    }
    const val = rawVal?.trim() ?? "";
    cells.push({ column: col.name, value: val === "NULL" ? null : val });
  }

  toast("Adding row…", "info");
  try {
    const res = await api.insertRow(tab.connectionId, tab.schema, tab.table, cells);
    const count = res.rowsAffected ?? 1;
    toast(`${count} row added`, "success");
    tab.draftNewRow = null;
    updateRowActions(tab);
    await loadPreview(tab);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function tableColumns(tab: TableTab): Promise<TableColumn[]> {
  if (tab.columns) return tab.columns;
  tab.columns = await api.describeTable(
    tab.connectionId,
    tab.schema,
    tab.table,
  );
  return tab.columns;
}

async function beginInlineEdit(
  tab: TableTab,
  cell: HTMLTableCellElement,
  rowIndex: number,
  columnIndex: number,
): Promise<void> {
  if (tab.isView) {
    toast("Views are read-only", "error");
    return;
  }
  if (cell.classList.contains("editing")) return;

  const row = tab.result?.rows[rowIndex];
  const resultColumn = tab.result?.columns[columnIndex];
  if (!row || !resultColumn) return;

  let columns: TableColumn[];
  try {
    columns = await tableColumns(tab);
  } catch (error) {
    toast(errorMessage(error), "error");
    return;
  }
  if (!cell.isConnected) return;

  const column = columns.find((item) => item.name === resultColumn.name);
  if (!column) return;
  if (column.primaryKey) {
    toast("Primary key columns cannot be edited inline", "error");
    return;
  }
  const inlineRowId = !columns.some((item) => item.primaryKey)
    ? sqliteRowId(tab, row)
    : null;
  if (!columns.some((item) => item.primaryKey) && inlineRowId === null) {
    toast(
      "This table has no primary key, so rows cannot be edited safely",
      "error",
    );
    return;
  }

  const values = rowByColumn(tab, row);
  const keys: CellInput[] = columns.some((item) => item.primaryKey)
    ? columns
        .filter((item) => item.primaryKey)
        .map((item) => ({
          column: item.name,
          value: cellToInput(values.get(item.name)),
        }))
    : [{ column: "rowid", value: inlineRowId }];
  if (keys.some((key) => key.value === null)) {
    toast(
      "This row has a NULL primary key value and cannot be changed safely",
      "error",
    );
    return;
  }

  const originalValue = row[columnIndex];
  const originalText = cellToText(originalValue);
  const originalHtml = cell.innerHTML;
  const originalClass = cell.className;
  const inputKind = getFieldInputKind(column.typeName);
  const enumOpts = inputKind === "enum" ? parseEnumOptions(column.typeName) : [];
  let inputEl: HTMLElement;

  if (inputKind === "enum" && enumOpts.length > 0) {
    const sel = document.createElement("select");
    sel.className = "cell-input";
    if (column.nullable) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "-- NULL --";
      sel.appendChild(opt);
    }
    for (const o of enumOpts) {
      const opt = document.createElement("option");
      opt.value = o;
      opt.textContent = o;
      if (originalText === o) opt.selected = true;
      sel.appendChild(opt);
    }
    inputEl = sel;
  } else {
    const input = document.createElement("input");
    input.className = "cell-input";
    if (inputKind === "date" || inputKind === "time" || inputKind === "datetime-local") {
      input.type = inputKind;
      let valFmt = originalText;
      if (inputKind === "datetime-local" && valFmt.includes(" ")) {
        valFmt = valFmt.replace(" ", "T").slice(0, 19);
      }
      input.value = valFmt;
    } else {
      input.value = originalText;
      input.autocomplete = "off";
      input.spellcheck = false;
    }
    inputEl = input;
  }

  let done = false;

  const restore = () => {
    if (!cell.isConnected) return;
    cell.className = originalClass;
    cell.innerHTML = originalHtml;
  };

  const cancel = () => {
    if (done) return;
    done = true;
    restore();
  };

  const commit = async () => {
    if (done) return;
    const value = (inputEl as HTMLInputElement | HTMLSelectElement).value;
    if (value === originalText) {
      cancel();
      return;
    }
    if (
      (originalValue === null || originalValue === undefined) &&
      value === ""
    ) {
      cancel();
      return;
    }
    done = true;
    (inputEl as HTMLInputElement | HTMLSelectElement).disabled = true;
    cell.classList.add("saving");

    try {
      const result = await api.updateRow(
        tab.connectionId,
        tab.schema,
        tab.table,
        [{ column: column.name, value: value === "" && column.nullable ? null : value }],
        keys,
      );
      const count = result.rowsAffected ?? 1;
      if (count === 0) {
        toast(
          "No rows were changed. The row may have been modified or deleted.",
          "error",
        );
        restore();
        return;
      }
      toast("Row updated", "success");
      await loadPreview(tab);
    } catch (error) {
      toast(errorMessage(error), "error");
      restore();
    }
  };

  cell.classList.add("editing");
  cell.textContent = "";
  cell.appendChild(inputEl);
  inputEl.focus();

  if (inputEl instanceof HTMLInputElement && (inputKind === "text")) {
    inputEl.select();
  }

  inputEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  });

  inputEl.addEventListener("blur", () => {
    void commit();
  });
}

async function deleteSelectedRow(tab: TableTab): Promise<void> {
  if (tab.isView) {
    toast("Views are read-only", "error");
    return;
  }

  // Check if multiple rows selected
  const indices = tab.selectedRows.size > 0
    ? [...tab.selectedRows]
    : tab.selectedRow !== null
      ? [tab.selectedRow]
      : [];

  if (indices.length === 0) {
    toast("Select row(s) first", "error");
    return;
  }

  try {
    const columns = await api.describeTable(
      tab.connectionId,
      tab.schema,
      tab.table,
    );
    const keys = columns.filter((column) => column.primaryKey);
    const kindNow = conns.get(tab.profileId)?.profile.kind;
    const isSqliteKeyless = keys.length === 0 && kindNow === "sqlite";
    if (keys.length === 0 && !isSqliteKeyless) {
      toast("This table has no primary key, so rows cannot be deleted safely", "error");
      return;
    }

    const rowsKeys: CellInput[][] = [];
    for (const idx of indices) {
      const r = tab.result?.rows[idx];
      if (!r) continue;
      const current = rowByColumn(tab, r);
      const rowKeyCells: CellInput[] = isSqliteKeyless
        ? (() => {
            const v = sqliteRowId(tab, r);
            return v === null ? [] : [{ column: "rowid", value: v }];
          })()
        : keys.map((col) => ({
            column: col.name,
            value: cellToInput(current.get(col.name)),
          }));
      if (rowKeyCells.some((k) => k.value === null)) {
        toast("One of the selected rows has a NULL primary key and cannot be deleted safely", "error");
        return;
      }
      rowsKeys.push(rowKeyCells);
    }

    if (rowsKeys.length === 0) return;

    const message = rowsKeys.length === 1
      ? "Delete the selected row? This cannot be undone."
      : `Delete ${rowsKeys.length} selected rows? This cannot be undone.`;

    const confirmed = await confirmDialog(
      `Delete ${rowsKeys.length} row${rowsKeys.length === 1 ? "" : "s"}`,
      message,
      "Delete",
    );
    if (!confirmed) return;

    const result = await api.deleteRows(
      tab.connectionId,
      tab.schema,
      tab.table,
      rowsKeys,
    );
    const count = result.rowsAffected ?? rowsKeys.length;
    toast(`${count} row${count === 1 ? "" : "s"} deleted`, "success");
    tab.selectedRow = null;
    tab.selectedRows.clear();
    await loadPreview(tab);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

/* ------------------------------------------------------------- tab actions */

const ACCENT_KEY = "chilldb.accent";
const THEME_KEY = "chilldb.theme";

export type AppTheme = "dark" | "light";

export function themeChoice(): AppTheme {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(theme: AppTheme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* ignore */
  }
}

export const ACCENT_PRESETS: { name: string; bg: string; soft: string }[] = [
  { name: "Amber", bg: "#f0b24a", soft: "rgba(240, 178, 74, 0.14)" },
  { name: "Blue", bg: "#6ea8fe", soft: "rgba(110, 168, 254, 0.16)" },
  { name: "Green", bg: "#63c68f", soft: "rgba(99, 198, 143, 0.15)" },
  { name: "Red", bg: "#ef6b6b", soft: "rgba(239, 107, 107, 0.15)" },
  { name: "Violet", bg: "#9d8cff", soft: "rgba(157, 140, 255, 0.16)" },
];

export function accentChoice(): string {
  try {
    return localStorage.getItem(ACCENT_KEY) ?? ACCENT_PRESETS[0].bg;
  } catch {
    return ACCENT_PRESETS[0].bg;
  }
}

export function applyAccent(bg: string): void {
  const hex = bg.trim();
  const preset = ACCENT_PRESETS.find((p) => p.bg.toLowerCase() === hex.toLowerCase());
  const soft = preset?.soft ?? "rgba(240, 178, 74, 0.14)";
  document.documentElement.style.setProperty("--accent", hex);
  document.documentElement.style.setProperty("--accent-soft", soft);
  try {
    localStorage.setItem(ACCENT_KEY, hex);
  } catch {
    /* ignore */
  }
}

function openSettingsTab(): void {
  const existing = tabs.find((tab): tab is SettingsTab => tab.type === "settings");
  if (existing) {
    activeTabId = existing.id;
    renderTabbar();
    renderWorkspace();
    return;
  }
  const tab: SettingsTab = {
    id: crypto.randomUUID(),
    type: "settings",
    title: "Settings",
  };
  tabs.push(tab);
  activeTabId = tab.id;
  renderTabbar();
  renderWorkspace();
}

function renderSettingsTab(ws: HTMLDivElement, tab: SettingsTab): void {
  void tab;
  const current = accentChoice();
  const theme = themeChoice();
  ws.innerHTML = `
    <div class="view settings-view">
      <div class="view-toolbar">
        <span class="view-label">${icons.gear} Settings</span>
      </div>
      <div class="settings-panel">
        <section class="settings-section">
          <h3>Theme</h3>
          <p class="settings-hint">Switch between dark and light appearance.</p>
          <div class="accent-swatches" role="radiogroup" aria-label="Theme">
            <button type="button" class="accent-swatch theme-dark ${theme === "dark" ? "selected" : ""}"
              data-theme="dark" title="Dark mode">
              ${theme === "dark" ? '<span class="accent-check">✓</span>' : ""}
              <span class="accent-name">Dark</span>
            </button>
            <button type="button" class="accent-swatch theme-light ${theme === "light" ? "selected" : ""}"
              data-theme="light" title="Light mode">
              ${theme === "light" ? '<span class="accent-check">✓</span>' : ""}
              <span class="accent-name">Light</span>
            </button>
          </div>
        </section>
        <section class="settings-section">
          <h3>Accent color</h3>
          <p class="settings-hint">Applies to highlights, active states, and primary buttons.</p>
          <div class="accent-swatches">
            ${ACCENT_PRESETS.map(
              (p) => `
              <button type="button" class="accent-swatch ${p.bg.toLowerCase() === current.toLowerCase() ? "selected" : ""}"
                data-accent="${p.bg}" title="${p.bg}" style="--swatch: ${p.bg}">
                ${p.bg.toLowerCase() === current.toLowerCase() ? '<span class="accent-check">✓</span>' : ""}
                <span class="accent-name">${p.name}</span>
              </button>`,
            ).join("")}
          </div>
        </section>
      </div>
    </div>
  `;
  ws.querySelectorAll<HTMLButtonElement>("[data-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyTheme(btn.dataset.theme === "light" ? "light" : "dark");
      renderWorkspace();
    });
  });
  ws.querySelectorAll<HTMLButtonElement>("[data-accent]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyAccent(btn.dataset.accent ?? ACCENT_PRESETS[0].bg);
      renderWorkspace();
    });
  });
}

function newQueryTab(sql = ""): void {
  const preferred =
    (activeProfileId() ? conns.get(activeProfileId()!) : undefined) ||
    (lastProfileId ? conns.get(lastProfileId) : undefined) ||
    [...conns.values()][0];

  if (!preferred) {
    toast("Connect to a database first", "error");
    return;
  }

  const tab: QueryTab = {
    id: crypto.randomUUID(),
    type: "query",
    title: `Query ${querySeq++}`,
    profileId: preferred.profile.id,
    connectionId: preferred.session.id,
    sql,
    running: false,
  };
  tabs.push(tab);
  activeTabId = tab.id;
  renderTabbar();
  renderWorkspace();
}

function openTableTab(
  profileId: string,
  schema: string,
  table: string,
  tableKind: string,
  initialFilter?: FilterCondition,
): void {
  const conn = conns.get(profileId);
  if (!conn) return;

  const existing = tabs.find(
    (tab): tab is TableTab =>
      tab.type === "table" &&
      tab.profileId === profileId &&
      tab.schema === schema &&
      tab.table === table,
  );

  if (existing) {
    activeTabId = existing.id;
    if (initialFilter) {
      existing.filters = [initialFilter];
      existing.page = 1;
      existing.selectedRow = null;
      existing.selectedRows.clear();
      existing.filterOpen = true;
    }
    renderTabbar();
    renderWorkspace();
    revealActiveTableInSidebar();
    void loadPreview(existing);
    return;
  }

  const tab: TableTab = {
    id: crypto.randomUUID(),
    type: "table",
    title: `${schema}.${table}`,
    profileId,
    connectionId: conn.session.id,
    schema,
    table,
    isView: isViewKind(tableKind),
    page: 1,
    pageSize: 200,
    selectedRow: null,
    selectedRows: new Set<number>(),
    sort: [],
    filters: initialFilter ? [initialFilter] : [],
    search: "",
    filterOpen: Boolean(initialFilter),
    columnConfigOpen: false,
    hiddenColumns: new Set<string>(),
    columnOrder: [],
    loading: false,
  };
  tabs.push(tab);
  activeTabId = tab.id;
  lastProfileId = profileId;
  renderTabbar();
  renderWorkspace();
  revealActiveTableInSidebar();
  void loadPreview(tab);
}

function openStructureTab(
  profileId: string,
  schema: string,
  table: string,
): void {
  const conn = conns.get(profileId);
  if (!conn) return;

  const existing = tabs.find(
    (tab): tab is StructureTab =>
      tab.type === "structure" &&
      tab.profileId === profileId &&
      tab.schema === schema &&
      tab.table === table,
  );
  if (existing) {
    activeTabId = existing.id;
    renderTabbar();
    renderWorkspace();
    revealActiveTableInSidebar();
    if (!existing.columns && !existing.loading) void loadStructure(existing);
    return;
  }

  const tab: StructureTab = {
    id: crypto.randomUUID(),
    type: "structure",
    title: `${schema}.${table}`,
    profileId,
    connectionId: conn.session.id,
    schema,
    table,
    activeSection: "columns",
    loading: false,
  };
  tabs.push(tab);
  activeTabId = tab.id;
  lastProfileId = profileId;
  renderTabbar();
  renderWorkspace();
  revealActiveTableInSidebar();
  void loadStructure(tab);
}

function closeTabsForTable(
  profileId: string,
  schema: string,
  table: string,
): void {
  const closing = tabs.filter(
    (tab) =>
      (tab.type === "table" || tab.type === "structure") &&
      tab.profileId === profileId &&
      tab.schema === schema &&
      tab.table === table,
  );
  if (closing.length === 0) return;

  const activeClosed = closing.some((tab) => tab.id === activeTabId);
  for (let index = tabs.length - 1; index >= 0; index--) {
    const tab = tabs[index];
    if (
      (tab.type === "table" || tab.type === "structure") &&
      tab.profileId === profileId &&
      tab.schema === schema &&
      tab.table === table
    ) {
      tabs.splice(index, 1);
    }
  }
  if (activeClosed) {
    const next = tabs[tabs.length - 1];
    activeTabId = next ? next.id : null;
  }
  renderTabbar();
  renderWorkspace();
}

function closeTabsForSchema(profileId: string, schema: string): void {
  const matches = (tab: ViewTab) =>
    (tab.type === "table" ||
      tab.type === "structure" ||
      tab.type === "create-table") &&
    tab.profileId === profileId &&
    tab.schema === schema;
  const closing = tabs.filter(matches);
  if (closing.length === 0) return;

  const activeClosed = closing.some((tab) => tab.id === activeTabId);
  for (let index = tabs.length - 1; index >= 0; index--) {
    if (matches(tabs[index])) tabs.splice(index, 1);
  }
  if (activeClosed) {
    activeTabId = tabs.length > 0 ? tabs[tabs.length - 1].id : null;
  }
}

function activateTab(id: string): void {
  if (activeTabId === id) return;
  activeTabId = id;
  renderTabbar();
  renderWorkspace();
  revealActiveTableInSidebar();
}

function tabHasUnsavedSql(tab: ViewTab): boolean {
  return tab.type === "query" && tab.sql.trim().length > 0;
}

async function confirmUnsavedTabs(ids: string[]): Promise<boolean> {
  const dirty = ids
    .map((id) => tabs.find((t) => t.id === id))
    .filter((t): t is ViewTab => !!t && tabHasUnsavedSql(t));
  if (dirty.length === 0) return true;
  return confirmDialog(
    "Close tabs",
    `Close ${dirty.length} query tab${dirty.length > 1 ? "s" : ""} with unsaved SQL? This cannot be undone.`,
  );
}

function closeTab(id: string): void {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  if (tabHasUnsavedSql(tab)) {
    void confirmUnsavedTabs([id]).then((ok) => {
      if (ok) closeTab(id);
    });
    return;
  }
  const index = tabs.findIndex((t) => t.id === id);
  tabs.splice(index, 1);
  if (activeTabId === id) {
    const next = tabs[Math.min(index, tabs.length - 1)];
    activeTabId = next ? next.id : null;
  }
  renderTabbar();
  renderWorkspace();
}

function closeAllTabs(): void {
  const ids = tabs.map((t) => t.id);
  if (ids.some((id) => tabHasUnsavedSql(tabs.find((t) => t.id === id)!))) {
    void confirmUnsavedTabs(ids).then((ok) => {
      if (ok) forceCloseAllTabs();
    });
    return;
  }
  forceCloseAllTabs();
}

function forceCloseAllTabs(): void {
  tabs.length = 0;
  activeTabId = null;
  renderTabbar();
  renderWorkspace();
}

function closeOtherTabs(id: string): void {
  const target = tabs.find((t) => t.id === id);
  if (!target) return;
  const others = tabs.filter((t) => t.id !== id).map((t) => t.id);
  if (others.some((oid) => tabHasUnsavedSql(tabs.find((t) => t.id === oid)!))) {
    void confirmUnsavedTabs(others).then((ok) => {
      if (!ok) return;
      tabs.length = 0;
      tabs.push(target);
      activeTabId = target.id;
      renderTabbar();
      renderWorkspace();
    });
    return;
  }
  tabs.length = 0;
  tabs.push(target);
  activeTabId = target.id;
  renderTabbar();
  renderWorkspace();
}

function closeTabsToLeft(id: string): void {
  const index = tabs.findIndex((t) => t.id === id);
  if (index <= 0) return;
  const closing = tabs.slice(0, index).map((t) => t.id);
  if (closing.some((cid) => tabHasUnsavedSql(tabs.find((t) => t.id === cid)!))) {
    void confirmUnsavedTabs(closing).then((ok) => {
      if (ok) closeTabsToLeft(id);
    });
    return;
  }
  tabs.splice(0, index);
  if (!tabs.some((t) => t.id === activeTabId)) {
    activeTabId = id;
  }
  renderTabbar();
  renderWorkspace();
}

function closeTabsToRight(id: string): void {
  const index = tabs.findIndex((t) => t.id === id);
  if (index === -1 || index >= tabs.length - 1) return;
  const closing = tabs.slice(index + 1).map((t) => t.id);
  if (closing.some((cid) => tabHasUnsavedSql(tabs.find((t) => t.id === cid)!))) {
    void confirmUnsavedTabs(closing).then((ok) => {
      if (ok) closeTabsToRight(id);
    });
    return;
  }
  tabs.splice(index + 1);
  if (!tabs.some((t) => t.id === activeTabId)) {
    activeTabId = id;
  }
  renderTabbar();
  renderWorkspace();
}

function closeTabsForProfile(profileId: string): void {
  for (let i = tabs.length - 1; i >= 0; i--) {
    const t = tabs[i];
    if (t.type !== "settings" && "profileId" in t && t.profileId === profileId) {
      tabs.splice(i, 1);
    }
  }
  if (!tabs.some((tab) => tab.id === activeTabId)) {
    activeTabId = tabs.length > 0 ? tabs[tabs.length - 1].id : null;
  }
}

function closeDataTabsForProfile(profileId: string): void {
  for (let i = tabs.length - 1; i >= 0; i--) {
    const t = tabs[i];
    if (t.type !== "settings" && "profileId" in t && t.profileId === profileId && t.type !== "query") {
      tabs.splice(i, 1);
    }
  }
  if (!tabs.some((tab) => tab.id === activeTabId)) {
    activeTabId = tabs.length > 0 ? tabs[tabs.length - 1].id : null;
  }
}

/* --------------------------------------------------------- connection flow */

async function connectProfile(profile: Profile, secrets: Secrets): Promise<void> {
  const existing = conns.get(profile.id);
  if (existing) {
    await api.disconnect(existing.session.id).catch(() => undefined);
    conns.delete(profile.id);
    closeTabsForProfile(profile.id);
  }

  const session = await api.connect(profile, secrets.password, secrets.sshSecret);
  conns.set(profile.id, {
    profile,
    session,
    schemas: null,
    databases: null,
    tables: {},
    routines: {},
    triggers: {},
    indexes: {},
    expandedSections: new Set(),
    expanded: true,
    expandedSchemas: new Set(),
    loadingSchemas: false,
    loadingDatabases: false,
    loadingTables: new Set(),
    enumTypes: [],
  });
  if (profile.kind === "postgres") await refreshEnumTypes(profile.id);
  lastProfileId = profile.id;
  renderSidebar();
  renderTabbar();
  renderWorkspace();
  void loadSchemas(profile.id);
  if (profile.kind === "postgres") void loadDatabases(profile.id);
}

async function refreshEnumTypes(profileId: string): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn || conn.profile.kind !== "postgres") return;
  try {
    conn.enumTypes = await api.listEnumTypes(conn.session.id);
  } catch {
    conn.enumTypes = [];
  }
}

async function switchDatabase(
  profileId: string,
  database: string,
): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn || database === conn.session.database) return;

  try {
    const session = await api.switchDatabase(conn.session.id, database);
    conn.session = session;
    conn.profile = { ...conn.profile, database: session.database };
    conn.schemas = null;
    conn.databases = null;
    conn.tables = {};
    conn.expandedSchemas.clear();
    conn.error = undefined;
    clearTableSearch();
    closeDataTabsForProfile(profileId);
    for (const tab of tabs) {
      if (tab.type === "query" && tab.profileId === profileId) {
        tab.connectionId = session.id;
        tab.result = undefined;
        tab.error = undefined;
      }
    }
    lastProfileId = profileId;
    renderSidebar();
    renderTabbar();
    renderWorkspace();
    await refreshEnumTypes(profileId);
    void loadSchemas(profileId);
    void loadDatabases(profileId);
    toast(`Opened database "${session.database}"`, "success");
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function disconnectProfile(profileId: string): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn) return;
  try {
    await api.disconnect(conn.session.id);
  } catch {
    /* ignore */
  }
  conns.delete(profileId);
  closeTabsForProfile(profileId);
  clearTableSearch();
  if (lastProfileId === profileId) {
    lastProfileId = conns.size > 0 ? [...conns.keys()][0] : null;
  }
  renderSidebar();
  renderTabbar();
  renderWorkspace();
}

async function loadSchemas(profileId: string): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn || conn.loadingSchemas) return;
  conn.loadingSchemas = true;
  conn.error = undefined;
  renderSidebar();
  try {
    conn.schemas = await api.listSchemas(conn.session.id);
    const preferred = conn.profile.database || conn.session.database;
    const target = (preferred && conn.schemas.includes(preferred))
      ? preferred
      : conn.schemas[0];
    if (target) {
      conn.expandedSchemas.add(target);
    }
  } catch (error) {
    const message = errorMessage(error);
    conn.error = message;
    reportError(message, "Load schemas failed");
  } finally {
    conn.loadingSchemas = false;
    renderSidebar();
    const preferred = conn.profile.database || conn.session.database;
    const first = (preferred && conn.schemas?.includes(preferred))
      ? preferred
      : conn.schemas?.[0];
    if (first) void loadTables(profileId, first);
  }
}

async function loadDatabases(profileId: string): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn || conn.loadingDatabases) return;
  conn.loadingDatabases = true;
  renderSidebar();
  try {
    conn.databases = await api.listDatabases(conn.session.id);
  } catch (error) {
    conn.error = errorMessage(error);
  } finally {
    conn.loadingDatabases = false;
    renderSidebar();
  }
}

async function loadTables(
  profileId: string,
  schema: string,
  force = false,
): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn || conn.loadingTables.has(schema)) return;
  if (!force && conn.tables[schema]) return;
  conn.loadingTables.add(schema);
  renderSidebar();
  try {
    const [tables, routines, triggers, indexes] = await Promise.all([
      api.listTables(conn.session.id, schema),
      api.listRoutines(conn.session.id, schema).catch(() => []),
      api.listTriggers(conn.session.id, schema).catch(() => []),
      api.listSchemaIndexes(conn.session.id, schema).catch(() => []),
    ]);
    conn.tables[schema] = tables;
    conn.routines[schema] = routines;
    conn.triggers[schema] = triggers;
    conn.indexes[schema] = indexes;
  } catch (error) {
    conn.error = errorMessage(error);
  } finally {
    conn.loadingTables.delete(schema);
    renderSidebar();
  }
}

/* ---------------------------------------------------------- saved secrets */

async function storeCredentials(
  profile: Profile,
  secrets: Secrets,
  wasSaved: boolean,
): Promise<void> {
  let merged = { ...secrets };
  if (wasSaved) {
    const previous = await api.loadCredentials(profile.id).catch(() => null);
    if (previous) {
      if (!merged.password) merged.password = previous.password;
      if (!merged.sshSecret) merged.sshSecret = previous.sshSecret;
    }
  }
  await api.saveCredentials(profile.id, merged.password, merged.sshSecret);
}

async function resolveSavedSecrets(
  profile: Profile,
  secrets: Secrets,
  wasSaved: boolean,
): Promise<Secrets> {
  if (!profile.savePassword || !wasSaved) return secrets;
  if (secrets.password && secrets.sshSecret) return secrets;
  const previous = await api.loadCredentials(profile.id).catch(() => null);
  if (!previous) return secrets;
  return {
    password: secrets.password || previous.password,
    sshSecret: secrets.sshSecret || previous.sshSecret,
  };
}

async function connectSavedOrPrompt(profile: Profile): Promise<void> {
  if (profile.kind === "sqlite" && !profile.sqliteRemote) {
    try {
      await connectProfile(profile, { password: "", sshSecret: "" });
      toast(`Connected to ${profile.name}`, "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    }
    return;
  }
  if (profile.savePassword) {
    try {
      const saved = await api.loadCredentials(profile.id);
      if (saved) {
        try {
          await connectProfile(profile, saved);
          toast(`Connected to ${profile.name}`, "success");
          return;
        } catch (error) {
          toast(`Saved password failed: ${errorMessage(error)}`, "error");
        }
      }
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  }
  openConnectModal(profile);
}

/* ----------------------------------------------------------------- modals */

function readConnectionForm(form: HTMLFormElement): {
  profile: Profile;
  secrets: Secrets;
} {
  const data = new FormData(form);
  const kind = String(data.get("kind") ?? "postgres") as DbKind;
  return {
    profile: {
      id: String(data.get("id") ?? ""),
      name: String(data.get("name") ?? ""),
      kind,
      host: String(data.get("host") ?? ""),
      port: Number(data.get("port") ?? defaultPort(kind)),
      username: String(data.get("username") ?? ""),
      database: String(data.get("database") ?? ""),
      ssl: data.get("ssl") === "on",
      sslMode: String(data.get("sslMode") ?? ""),
      readOnly: data.get("readOnly") === "on",
      savePassword: data.get("savePassword") === "on",
      sshEnabled: data.get("sshEnabled") === "on",
      sshHost: String(data.get("sshHost") ?? ""),
      sshPort: Number(data.get("sshPort") ?? 22),
      sshUsername: String(data.get("sshUsername") ?? ""),
      sshAuth:
        data.get("sshAuth") === "key"
          ? "key"
          : ("password" as const),
      sshKeyPath: String(data.get("sshKeyPath") ?? ""),
      sshVerifyHost: data.get("sshVerifyHost") === "on",
      filePath: String(data.get("filePath") ?? ""),
      remoteUrl: String(data.get("remoteUrl") ?? ""),
      sqliteRemote: data.get("sqliteRemote") === "true",
    },
    secrets: {
      password:
        kind === "sqlite" && data.get("sqliteRemote") === "true"
          ? String(data.get("remoteToken") ?? "")
          : String(data.get("password") ?? ""),
      sshSecret: String(data.get("sshSecret") ?? ""),
    },
  };
}

function openConnectionModal(existing?: Profile): void {
  const profile: Profile =
    existing ?? {
      id: "",
      name: "",
      kind: "postgres",
      host: "localhost",
      port: 5432,
      username: "",
      database: "",
      ssl: false,
      sslMode: "require",
      readOnly: false,
      savePassword: false,
      sshEnabled: false,
      sshHost: "",
      sshPort: 22,
      sshUsername: "",
      sshAuth: "password",
      sshKeyPath: "",
      sshVerifyHost: true,
      filePath: "",
      remoteUrl: "",
      sqliteRemote: false,
    };

  const backdrop = openModal(`
    <form class="modal conn-modal" id="conn-form" novalidate>
      <div class="modal-head">
        <h2>${existing ? "Edit connection" : "New connection"}</h2>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body form-grid">
        <input type="hidden" name="id" value="${esc(profile.id)}" />
        <input type="hidden" name="sqliteRemote" value="false" />
        <label class="field wide">
          <span>Name</span>
          <input name="name" required value="${esc(profile.name)}" placeholder="My database" />
        </label>
        <label class="field">
          <span>Engine</span>
          <select name="kind">
            <option value="postgres" ${profile.kind === "postgres" ? "selected" : ""}>PostgreSQL</option>
            <option value="mysql" ${profile.kind === "mysql" ? "selected" : ""}>MySQL / MariaDB</option>
            <option value="sqlite" ${profile.kind === "sqlite" ? "selected" : ""}>SQLite</option>
          </select>
        </label>
        <div class="wide form-mode-switch" role="tablist" aria-label="Connection input mode">
          <button type="button" class="btn small form-mode-btn" id="mode-manual" role="tab" aria-selected="true">Manual</button>
          <button type="button" class="btn small form-mode-btn" id="mode-dsn" role="tab" aria-selected="false">Connection URL</button>
        </div>
        <label class="field wide" id="dsn-field" hidden>
          <span>Connection URL (DSN)</span>
          <div class="file-picker-row">
            <input name="dsn" value="${esc(profile.kind === "sqlite" && profile.sqliteRemote ? profile.remoteUrl : "")}" placeholder="postgres://user:pass@host:5432/db?sslmode=require" autocomplete="off" spellcheck="false" />
            <button type="button" class="btn" id="btn-fill-dsn" title="Fill the form from this URL">Fill form</button>
          </div>
          <small>Paste <code>postgres://</code>, <code>mysql://</code>, <code>sqlite://</code>, or <code>libsql://…?authToken=…</code>. Secrets stay in memory and are never saved.</small>
        </label>
        <label class="field wide" id="sqlite-file-field" hidden>
          <span>Database file</span>
          <div class="file-picker-row">
            <input name="filePath" value="${esc(profile.filePath ?? "")}" placeholder="/home/user/data/app.db or :memory:" autocomplete="off" spellcheck="false" />
            <button type="button" class="btn" id="btn-browse-sqlite" title="Browse for a database file">Browse…</button>
          </div>
          <small>Path to a .db / .sqlite file, or <code>:memory:</code> for a temporary database.</small>
        </label>
        <label class="field wide" id="sqlite-token-field" hidden>
          <span>Auth token</span>
          <input name="remoteToken" type="password" autocomplete="off" placeholder="••••••••" />
          <small>Session-only unless saved in the OS keychain.</small>
        </label>
        <label class="field" data-network-field>
          <span>Host</span>
          <input name="host" required value="${esc(profile.host)}" placeholder="localhost" />
        </label>
        <label class="field" data-network-field>
          <span>Port</span>
          <input name="port" type="number" min="1" max="65535" value="${profile.port}" />
        </label>
        <label class="field" data-network-field>
          <span>Database</span>
          <input name="database" value="${esc(profile.database)}" placeholder="${profile.kind === "postgres" ? "postgres (optional)" : "optional"}" />
        </label>
        <label class="field" data-network-field>
          <span>Username</span>
          <input name="username" value="${esc(profile.username)}" placeholder="postgres" />
        </label>
        <label class="field wide" data-network-field data-password-field>
          <span>Password</span>
          <input name="password" type="password" autocomplete="off" placeholder="${existing?.savePassword ? "Saved in the OS keychain — leave blank to keep it" : "••••••••"}" />
          <small>Used for this session only unless you save it in the OS keychain.</small>
        </label>
        <label class="check wide" id="save-keychain-field">
          <input type="checkbox" name="savePassword" ${profile.savePassword ? "checked" : ""} />
          <span>Save password in the OS keychain (GNOME Keyring, KWallet, or Windows Credential Manager)</span>
        </label>
        <label class="check wide" data-network-field data-ssl-field>
          <input type="checkbox" name="ssl" ${profile.ssl ? "checked" : ""} />
          <span>Require SSL/TLS</span>
        </label>
        <label class="field wide" data-network-field data-ssl-field>
          <span>SSL Mode</span>
          <select name="sslMode">
            <option value="require" ${profile.sslMode === "require" || !profile.sslMode ? "selected" : ""}>Require (verify CA if possible)</option>
            <option value="verify-ca" ${profile.sslMode === "verify-ca" ? "selected" : ""}>Verify CA</option>
            <option value="verify-full" ${profile.sslMode === "verify-full" ? "selected" : ""}>Verify Full / Identity</option>
            <option value="disable" ${profile.sslMode === "disable" ? "selected" : ""}>Disable</option>
          </select>
        </label>
        <label class="check wide">
          <input type="checkbox" name="readOnly" ${profile.readOnly ? "checked" : ""} />
          <span>Read-only mode (block INSERT, UPDATE, DELETE, and DDL queries)</span>
        </label>
        <label class="check wide" data-network-field data-ssh-field>
          <input type="checkbox" name="sshEnabled" id="ssh-enabled" ${profile.sshEnabled ? "checked" : ""} />
          <span>Connect through an SSH tunnel</span>
        </label>
        <div class="wide ssh-fields" id="ssh-fields" ${profile.sshEnabled ? "" : "hidden"}>
          <div class="ssh-grid">
            <label class="field">
              <span>SSH host</span>
              <input name="sshHost" value="${esc(profile.sshHost)}" placeholder="bastion.example.com" />
            </label>
            <label class="field">
              <span>SSH port</span>
              <input name="sshPort" type="number" min="1" max="65535" value="${profile.sshPort || 22}" />
            </label>
            <label class="field">
              <span>SSH username</span>
              <input name="sshUsername" value="${esc(profile.sshUsername)}" placeholder="deploy" />
            </label>
            <label class="field">
              <span>SSH authentication</span>
              <select name="sshAuth">
                <option value="password" ${profile.sshAuth === "password" ? "selected" : ""}>Password</option>
                <option value="key" ${profile.sshAuth === "key" ? "selected" : ""}>Private key</option>
              </select>
            </label>
            <label class="field wide" id="ssh-key-field" ${profile.sshAuth === "key" ? "" : "hidden"}>
              <span>Private key file</span>
              <input name="sshKeyPath" value="${esc(profile.sshKeyPath)}" placeholder="~/.ssh/id_ed25519" />
              <small>Leave blank to use the first default key in ~/.ssh.</small>
            </label>
            <label class="field wide">
              <span id="ssh-secret-label">${profile.sshAuth === "key" ? "Key passphrase" : "SSH password"}</span>
              <input name="sshSecret" type="password" autocomplete="off" placeholder="••••••••" />
              <small>Used for this session only, never written to disk.</small>
            </label>
            <label class="check wide">
              <input type="checkbox" name="sshVerifyHost" ${profile.sshVerifyHost ? "checked" : ""} />
              <span>Verify the SSH host key against ~/.ssh/known_hosts</span>
            </label>
          </div>
        </div>
        <div class="form-status wide" id="form-status"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-close="true">Cancel</button>
        <span class="spacer"></span>
        <button type="button" class="btn" id="btn-test">Test connection</button>
        <button type="submit" class="btn primary">${existing ? "Save & reconnect" : "Save & connect"}</button>
      </div>
    </form>
  `);

  const form = backdrop.querySelector<HTMLFormElement>("#conn-form")!;
  const status = backdrop.querySelector<HTMLDivElement>("#form-status")!;
  const kindSelect = form.querySelector<HTMLSelectElement>("[name=kind]")!;
  const portInput = form.querySelector<HTMLInputElement>("[name=port]")!;
  const databaseInput = form.querySelector<HTMLInputElement>("[name=database]")!;
  const sshEnabled = form.querySelector<HTMLInputElement>("[name=sshEnabled]")!;
  const sshFields = form.querySelector<HTMLDivElement>("#ssh-fields")!;
  const sshAuth = form.querySelector<HTMLSelectElement>("[name=sshAuth]")!;
  const sshKeyField = form.querySelector<HTMLElement>("#ssh-key-field")!;
  const sshSecretLabel = form.querySelector<HTMLElement>("#ssh-secret-label")!;

  const syncSsh = () => {
    sshFields.hidden = !sshEnabled.checked;
    sshKeyField.hidden = sshAuth.value !== "key";
    sshSecretLabel.textContent =
      sshAuth.value === "key" ? "Key passphrase" : "SSH password";
  };
  sshEnabled.addEventListener("change", syncSsh);
  sshAuth.addEventListener("change", syncSsh);
  syncSsh();

  let formMode: "manual" | "dsn" =
    profile.kind === "sqlite" && profile.sqliteRemote ? "dsn" : "manual";
  const manualBtn = form.querySelector<HTMLButtonElement>("#mode-manual")!;
  const dsnBtn = form.querySelector<HTMLButtonElement>("#mode-dsn")!;
  const dsnField = form.querySelector<HTMLElement>("#dsn-field")!;
  const remoteFlagInput = form.querySelector<HTMLInputElement>("[name=sqliteRemote]")!;
  const syncFormMode = () => {
    const dsn = formMode === "dsn";
    dsnField.hidden = !dsn;
    remoteFlagInput.value =
      kindSelect.value === "sqlite" && dsn ? "true" : "false";
    manualBtn.classList.toggle("active", !dsn);
    dsnBtn.classList.toggle("active", dsn);
    manualBtn.setAttribute("aria-selected", String(!dsn));
    dsnBtn.setAttribute("aria-selected", String(dsn));
  };
  manualBtn.addEventListener("click", () => { formMode = "manual"; syncFormMode(); syncKindVisibility(); });
  dsnBtn.addEventListener("click", () => { formMode = "dsn"; syncFormMode(); syncKindVisibility(); });
  const syncKindVisibility = () => {
    const kind = kindSelect.value as DbKind;
    const isSqlite = kind === "sqlite";
    const dsn = formMode === "dsn";
    const remote = isSqlite && dsn;
    remoteFlagInput.value = remote ? "true" : "false";
    form.querySelectorAll<HTMLElement>("[data-network-field]").forEach((el) => {
      el.hidden = isSqlite || (dsn && !el.hasAttribute("data-password-field"));
    });
    const fileField = form.querySelector<HTMLElement>("#sqlite-file-field");
    if (fileField) fileField.hidden = !isSqlite || dsn;
    const tokenField = form.querySelector<HTMLElement>("#sqlite-token-field");
    if (tokenField) tokenField.hidden = !remote;
    const keychainField = form.querySelector<HTMLElement>("#save-keychain-field");
    if (keychainField) keychainField.hidden = isSqlite && !remote;
    const hostInput = form.querySelector<HTMLInputElement>("[name=host]");
    if (hostInput) hostInput.required = !isSqlite && !dsn;
    const fileInput = form.querySelector<HTMLInputElement>("[name=filePath]");
    if (fileInput) fileInput.required = isSqlite && !dsn;
  };
  form
    .querySelector<HTMLButtonElement>("#btn-fill-dsn")
    ?.addEventListener("click", async () => {
      const input = form.querySelector<HTMLInputElement>("[name=dsn]");
      const raw = input?.value.trim() ?? "";
      if (!raw) {
        setStatus("Paste a connection URL first", "error");
        return;
      }
      try {
        const [parsed, password] = await api.parseDsn(raw);
        const set = (name: string, value: string) => {
          const el = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name=${name}]`);
          if (el) {
            el.value = value;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }
        };
        set("kind", parsed.kind);
        if (parsed.kind !== "sqlite") {
          set("host", parsed.host);
          set("port", String(parsed.port));
          set("username", parsed.username);
          set("database", parsed.database);
          if (parsed.sslMode) set("sslMode", parsed.sslMode);
        }
        if (parsed.kind === "sqlite") {
          if (parsed.sqliteRemote) {
            const tokenEl = form.querySelector<HTMLInputElement>("[name=remoteToken]");
            if (tokenEl) tokenEl.value = password;
            setStatus(
              password
                ? "Remote SQLite URL kept. Token placed in the auth token field."
                : "Remote SQLite URL kept. Add an auth token to connect.",
              password ? "success" : "info",
            );
          } else {
            set("filePath", parsed.host);
            setStatus("SQLite path filled from the URL.", "success");
          }
        } else if (password) {
          set("password", password);
          setStatus(
            parsed.hasPassword
              ? `Form filled from URL${parsed.sslMode ? ` (sslmode=${parsed.sslMode})` : ""}. Password placed in the password field.`
              : "Form filled from URL.",
            "success",
          );
        } else {
          setStatus("Form filled from URL.", "success");
        }
        profile.kind = parsed.kind;
        formMode = parsed.kind === "sqlite" && parsed.sqliteRemote ? "dsn" : "manual";
        syncFormMode();
        syncKindVisibility();
      } catch (error) {
        setStatus(esc(errorMessage(error)), "error");
      }
    });
  form
    .querySelector<HTMLButtonElement>("#btn-browse-sqlite")
    ?.addEventListener("click", async () => {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const selected = await open({
          multiple: false,
          directory: false,
          filters: [{ name: "SQLite database", extensions: ["db", "sqlite", "sqlite3", "db3"] }],
        });
        if (typeof selected === "string" && selected) {
          const input = form.querySelector<HTMLInputElement>("[name=filePath]");
          if (input) {
            input.value = selected;
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }
      } catch (error) {
        setStatus(esc(errorMessage(error)), "error");
      }
    });
  kindSelect.addEventListener("change", () => {
    const kind = kindSelect.value as DbKind;
    const previousDefault = defaultPort(profile.kind);
    if (portInput.value === String(previousDefault) || !portInput.value) {
      portInput.value = String(defaultPort(kind));
    }
    databaseInput.placeholder = kind === "postgres" ? "postgres (optional)" : "optional";
    profile.kind = kind;
    syncKindVisibility();
  });
  syncFormMode();
  syncKindVisibility();

  const setStatus = (html: string, kind: "info" | "success" | "error") => {
    status.className = `form-status wide ${kind}`;
    status.innerHTML = html;
  };

  const resolveCandidate = async (): Promise<{ profile: Profile; secrets: Secrets }> => {
    const { profile, secrets } = readConnectionForm(form);
    if (formMode !== "dsn") return { profile, secrets };
    const raw = form.querySelector<HTMLInputElement>("[name=dsn]")?.value.trim() ?? "";
    if (!raw) throw new Error("Paste a connection URL first");
    const [parsed, password] = await api.parseDsn(raw);
    if (parsed.kind === "sqlite") {
      const tokenEl = form.querySelector<HTMLInputElement>("[name=remoteToken]");
      const token = tokenEl?.value.trim() ?? "";
      const merged: Profile = parsed.sqliteRemote
        ? { ...profile, kind: "sqlite", sqliteRemote: true, remoteUrl: parsed.host }
        : { ...profile, kind: "sqlite", sqliteRemote: false, filePath: parsed.host };
      return {
        profile: merged,
        secrets: {
          password: parsed.sqliteRemote ? token || password || secrets.password : "",
          sshSecret: secrets.sshSecret,
        },
      };
    }
    const portEl = form.querySelector<HTMLInputElement>("[name=port]");
    const port = portEl?.value ? Number(portEl.value) : parsed.port;
    const merged: Profile = {
      ...profile,
      kind: parsed.kind,
      host: parsed.host,
      port,
      username: parsed.username || profile.username,
      database: parsed.database || profile.database,
      ssl: profile.ssl,
      sslMode: parsed.sslMode || profile.sslMode,
    };
    const mergedSecrets: Secrets = {
      password: password || secrets.password,
      sshSecret: secrets.sshSecret,
    };
    return { profile: merged, secrets: mergedSecrets };
  };
  const validateCandidate = async (candidate: Profile, secrets: Secrets): Promise<string | null> => {
    if (candidate.kind === "sqlite") {
      if (candidate.sqliteRemote) {
        if (!candidate.remoteUrl.trim()) return "Remote database URL is required";
        if (secrets.password.trim()) return null;
        const stored = await api.loadCredentials(candidate.id).catch(() => null);
        if (stored?.password) return null;
        return "Auth token is required";
      }
      return candidate.filePath.trim() ? null : "SQLite database file path is required";
    }
    return candidate.host ? null : "Host is required";
  };

  backdrop
    .querySelector<HTMLButtonElement>("#btn-test")
    ?.addEventListener("click", async () => {
      const button = backdrop.querySelector<HTMLButtonElement>("#btn-test")!;
      let candidate: Profile;
      let secrets: Secrets;
      try {
        ({ profile: candidate, secrets } = await resolveCandidate());
      } catch (error) {
        setStatus(esc(errorMessage(error)), "error");
        return;
      }
      const invalid = await validateCandidate(candidate, secrets);
      if (invalid) {
        setStatus(invalid, "error");
        return;
      }
      button.disabled = true;
      setStatus(spinner("Connecting…"), "info");
      try {
        const testSecrets = await resolveSavedSecrets(
          candidate,
          secrets,
          Boolean(existing?.savePassword),
        );
        const version = await api.testConnection(
          candidate,
          testSecrets.password,
          testSecrets.sshSecret,
        );
        setStatus(`Connected · ${esc(version)}`, "success");
      } catch (error) {
        setStatus(esc(errorMessage(error)), "error");
      } finally {
        button.disabled = false;
      }
    });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    let candidate: Profile;
    let secrets: Secrets;
    try {
      ({ profile: candidate, secrets } = await resolveCandidate());
    } catch (error) {
      setStatus(esc(errorMessage(error)), "error");
      return;
    }
    if (!candidate.name.trim()) {
      setStatus("Name is required", "error");
      return;
    }
    const invalid = await validateCandidate(candidate, secrets);
    if (invalid) {
      setStatus(invalid, "error");
      return;
    }

    const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    submit.disabled = true;
    setStatus(spinner("Saving…"), "info");

    const wasSaved = Boolean(existing?.savePassword);
    try {
      const saved = await api.saveProfile(candidate);
      try {
        if (saved.savePassword) {
          await storeCredentials(saved, secrets, wasSaved);
        } else if (wasSaved) {
          await api.deleteCredentials(saved.id);
        }
      } catch (error) {
        toast(`Password not saved: ${errorMessage(error)}`, "error");
      }

      profiles = await api.listProfiles();
      closeModal();
      renderSidebar();

      const connectSecrets = await resolveSavedSecrets(
        saved,
        secrets,
        wasSaved,
      ).catch(() => secrets);

      try {
        await connectProfile(saved, connectSecrets);
        toast(`Connected to ${saved.name}`, "success");
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    } catch (error) {
      submit.disabled = false;
      setStatus(esc(errorMessage(error)), "error");
    }
  });
}

function openConnectModal(profile: Profile): void {
  const backdrop = openModal(`
    <form class="modal small" id="connect-form">
      <div class="modal-head">
        <h2>Connect</h2>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body">
        <div class="connect-summary">
          <span class="db-badge ${profile.kind}">${dbKindBadge(profile.kind)}</span>
          <div>
            <strong>${esc(profile.name)}</strong>
            <small>${esc(profileTargetText(profile))}</small>
          </div>
        </div>
        <label class="field wide">
          <span>${profile.kind === "sqlite" && profile.sqliteRemote ? "Auth token" : "Database password"}</span>
          <input name="password" type="password" autocomplete="off" placeholder="••••••••" />
        </label>
        ${
          profile.sshEnabled
            ? `<label class="field wide">
                 <span>${profile.sshAuth === "key" ? "SSH key passphrase (optional)" : "SSH password"}</span>
                 <input name="sshSecret" type="password" autocomplete="off" placeholder="••••••••" />
               </label>`
            : ""
        }
        <label class="check wide">
          <input type="checkbox" name="savePassword" ${profile.savePassword ? "checked" : ""} />
          <span>Save ${profile.sshEnabled ? "database and SSH passwords" : "secret"} in the OS keychain</span>
        </label>
        <div class="form-status wide" id="form-status"></div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-close="true">Cancel</button>
        <span class="spacer"></span>
        <button type="submit" class="btn primary">${icons.plug} Connect</button>
      </div>
    </form>
  `);

  const form = backdrop.querySelector<HTMLFormElement>("#connect-form")!;
  const status = backdrop.querySelector<HTMLDivElement>("#form-status")!;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const secrets: Secrets = {
      password: String(data.get("password") ?? ""),
      sshSecret: String(data.get("sshSecret") ?? ""),
    };
    const save = data.get("savePassword") === "on";
    const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    submit.disabled = true;
    status.className = "form-status wide info";
    status.innerHTML = spinner(save ? "Saving password and connecting…" : "Connecting…");

    let updated = profile;
    let connectSecrets = secrets;
    try {
      connectSecrets = await resolveSavedSecrets(
        profile,
        secrets,
        profile.savePassword,
      );

      if (save !== profile.savePassword) {
        updated = await api.saveProfile({ ...profile, savePassword: save });
        profiles = await api.listProfiles();
      }

      if (save) {
        await storeCredentials(updated, connectSecrets, profile.savePassword);
      } else if (profile.savePassword) {
        await api.deleteCredentials(updated.id);
      }
    } catch (error) {
      toast(`Password not saved: ${errorMessage(error)}`, "error");
    }

    try {
      await connectProfile(updated, connectSecrets);
      closeModal();
      toast(`Connected to ${updated.name}`, "success");
    } catch (error) {
      submit.disabled = false;
      status.className = "form-status wide error";
      status.textContent = errorMessage(error);
    }
  });
}

function openHistoryModal(): void {
  const entries = loadHistory();
  const body =
    entries.length === 0
      ? `<div class="panel-state muted">No queries yet.</div>`
      : `<div class="history-list">${entries
          .map(
            (entry, index) => `
          <button class="history-item ${entry.ok ? "" : "failed"}" data-history-index="${index}">
            <span class="history-sql">${esc(entry.sql.replace(/\s+/g, " ").slice(0, 160))}</span>
            <span class="history-meta">
              <span>${esc(entry.connection)}</span>
              <span class="dot">·</span>
              <span>${new Date(entry.at).toLocaleString()}</span>
              <span class="dot">·</span>
              <span>${entry.ok ? fmtMs(entry.durationMs) : "failed"}</span>
            </span>
          </button>
        `,
          )
          .join("")}</div>`;

  const backdrop = openModal(`
    <div class="modal history-modal">
      <div class="modal-head">
        <h2>Query history</h2>
        <button type="button" class="icon-btn" data-close="true" aria-label="Close">${icons.x}</button>
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" id="btn-clear-history">Clear history</button>
        <span class="spacer"></span>
        <button type="button" class="btn" data-close="true">Close</button>
      </div>
    </div>
  `);

  backdrop.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const item = target.closest<HTMLElement>("[data-history-index]");
    if (item) {
      const entry = entries[Number(item.dataset.historyIndex)];
      const current = activeTab();
      closeModal();
      if (current?.type === "query") {
        current.sql = entry.sql;
        renderWorkspace();
      } else {
        newQueryTab(entry.sql);
      }
      return;
    }
    if (target.closest("#btn-clear-history")) {
      localStorage.removeItem(HISTORY_KEY);
      closeModal();
      toast("History cleared", "success");
    }
  });
}

/* ------------------------------------------------------------ row menu */

let rowMenu: HTMLDivElement | null = null;

function closeRowMenu(): void {
  rowMenu?.remove();
  rowMenu = null;
}

function showRowMenu(tab: TableTab, x: number, y: number): void {
  closeRowMenu();
  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.innerHTML = `<button type="button">${icons.edit}<span>Edit in modal</span></button>`;
  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  menu.querySelector("button")?.addEventListener("click", () => {
    closeRowMenu();
    openRowEditor(tab, "edit");
  });

  rowMenu = menu;
}

document.addEventListener("dblclick", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, select")) return;
  const cell = target.closest<HTMLTableCellElement>("td[data-col-index]");
  const rowEl = target.closest<HTMLElement>("tr[data-row-index]");
  const tab = activeTab();
  if (!cell || !rowEl || tab?.type !== "table") return;

  const rowIndex = Number(rowEl.dataset.rowIndex);
  const columnIndex = Number(cell.dataset.colIndex);
  if (!Number.isFinite(rowIndex) || !Number.isFinite(columnIndex)) return;
  void beginInlineEdit(tab, cell, rowIndex, columnIndex);
});

function downloadSqlFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/sql;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function exportTableSqlAction(
  profileId: string,
  schema: string,
  table: string,
): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn) return;
  toast(`Exporting ${table} to SQL…`, "info");
  try {
    const sql = await api.dumpTableSql(conn.session.id, schema, table);
    downloadSqlFile(`${table}_dump.sql`, sql);
    toast(`Exported ${table} to SQL successfully`, "success");
  } catch (err) {
    toast(errorMessage(err), "error");
  }
}

async function exportDatabaseSqlAction(
  profileId: string,
  schemaOrDb: string,
): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn) return;
  toast(`Exporting ${schemaOrDb} to SQL…`, "info");
  try {
    const sql = await api.dumpDatabaseSql(conn.session.id, schemaOrDb);
    downloadSqlFile(`${schemaOrDb}_dump.sql`, sql);
    toast(`Exported ${schemaOrDb} to SQL successfully`, "success");
  } catch (err) {
    toast(errorMessage(err), "error");
  }
}

function showSchemaMenu(
  profileId: string,
  schema: string,
  x: number,
  y: number,
): void {
  closeRowMenu();
  const menu = document.createElement("div");
  menu.className = "context-menu";
  const readOnly = connectionReadOnly(profileId);
  const conn = conns.get(profileId);
  const isSqlite = conn?.profile.kind === "sqlite";
  menu.innerHTML = `
    <button type="button" data-schema-menu="export">${icons.database}<span>Export to SQL Dump</span></button>
    ${readOnly || isSqlite ? "" : `
    <div class="context-sep"></div>
    <button type="button" class="danger" data-schema-menu="delete">${icons.trash}<span>Delete</span></button>
    `}
  `;
  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  menu
    .querySelector<HTMLButtonElement>('[data-schema-menu="export"]')
    ?.addEventListener("click", () => {
      closeRowMenu();
      void exportDatabaseSqlAction(profileId, schema);
    });
  menu
    .querySelector<HTMLButtonElement>('[data-schema-menu="delete"]')
    ?.addEventListener("click", () => {
      closeRowMenu();
      void deleteSchemaAction(profileId, schema);
    });

  rowMenu = menu;
}

function showTableMenu(
  profileId: string,
  schema: string,
  table: string,
  x: number,
  y: number,
): void {
  closeRowMenu();
  const menu = document.createElement("div");
  menu.className = "context-menu";
  const tableReadOnly = connectionReadOnly(profileId);
  menu.innerHTML = `
    <button type="button" data-table-menu="structure">${icons.columns}<span>Structure</span></button>
    <button type="button" data-table-menu="export">${icons.database}<span>Export to SQL Dump</span></button>
    ${tableReadOnly ? "" : `
    <div class="context-sep"></div>
    <button type="button" class="warn" data-table-menu="truncate">${icons.eraser}<span>Truncate</span></button>
    <button type="button" class="danger" data-table-menu="delete">${icons.trash}<span>Delete</span></button>
    `}
  `;
  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  menu
    .querySelector<HTMLButtonElement>('[data-table-menu="structure"]')
    ?.addEventListener("click", () => {
      closeRowMenu();
      openStructureTab(profileId, schema, table);
    });
  menu
    .querySelector<HTMLButtonElement>('[data-table-menu="export"]')
    ?.addEventListener("click", () => {
      closeRowMenu();
      void exportTableSqlAction(profileId, schema, table);
    });
  menu
    .querySelector<HTMLButtonElement>('[data-table-menu="truncate"]')
    ?.addEventListener("click", () => {
      closeRowMenu();
      void truncateTableAction(profileId, schema, table);
    });
  menu
    .querySelector<HTMLButtonElement>('[data-table-menu="delete"]')
    ?.addEventListener("click", () => {
      closeRowMenu();
      void deleteTableAction(profileId, schema, table);
    });

  rowMenu = menu;
}

function showTabContextMenu(tabId: string, x: number, y: number): void {
  closeRowMenu();
  const index = tabs.findIndex((t) => t.id === tabId);
  if (index === -1) return;

  const hasLeft = index > 0;
  const hasRight = index < tabs.length - 1;
  const hasOthers = tabs.length > 1;

  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.innerHTML = `
    <button type="button" data-tab-action="close">${icons.x}<span>Close</span></button>
    <button type="button" data-tab-action="close-others" ${!hasOthers ? "disabled" : ""}>${icons.x}<span>Close other tabs</span></button>
    <div class="context-sep"></div>
    <button type="button" data-tab-action="close-right" ${!hasRight ? "disabled" : ""}>${icons.arrowDown}<span>Close tabs to right</span></button>
    <button type="button" data-tab-action="close-left" ${!hasLeft ? "disabled" : ""}>${icons.arrowUp}<span>Close tabs to left</span></button>
    <div class="context-sep"></div>
    <button type="button" class="danger" data-tab-action="close-all">${icons.trash}<span>Close all tabs</span></button>
  `;
  document.body.appendChild(menu);

  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  menu.querySelector('[data-tab-action="close"]')?.addEventListener("click", () => {
    closeRowMenu();
    closeTab(tabId);
  });
  menu.querySelector('[data-tab-action="close-others"]')?.addEventListener("click", () => {
    closeRowMenu();
    closeOtherTabs(tabId);
  });
  menu.querySelector('[data-tab-action="close-right"]')?.addEventListener("click", () => {
    closeRowMenu();
    closeTabsToRight(tabId);
  });
  menu.querySelector('[data-tab-action="close-left"]')?.addEventListener("click", () => {
    closeRowMenu();
    closeTabsToLeft(tabId);
  });
  menu.querySelector('[data-tab-action="close-all"]')?.addEventListener("click", () => {
    closeRowMenu();
    closeAllTabs();
  });

  rowMenu = menu;
}

async function deleteSchemaAction(
  profileId: string,
  schema: string,
): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn) return;

  const label = conn.profile.kind === "postgres" ? "schema" : "database";
  const contents =
    conn.profile.kind === "postgres"
      ? " and all of its tables, views, and other objects"
      : "";
  const confirmed = await confirmDialog(
    `Delete ${label}`,
    `Drop ${label} "${schema}"${contents}? This cannot be undone.`,
  );
  if (!confirmed) return;

  try {
    await api.dropSchema(conn.session.id, schema);
    conn.schemas = (conn.schemas ?? []).filter((item) => item !== schema);
    conn.expandedSchemas.delete(schema);
    delete conn.tables[schema];
    closeTabsForSchema(profileId, schema);
    renderSidebar();
    renderTabbar();
    renderWorkspace();
    toast(`${label[0].toUpperCase()}${label.slice(1)} "${schema}" deleted`, "success");
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function truncateTableAction(
  profileId: string,
  schema: string,
  table: string,
): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn) return;

  const confirmed = await confirmDialog(
    "Truncate table",
    `Delete all rows from "${schema}.${table}"? This cannot be undone.`,
  );
  if (!confirmed) return;

  try {
    await api.truncateTable(conn.session.id, schema, table);
    toast("Table truncated", "success");
    for (const tab of tabs) {
      if (
        tab.type === "table" &&
        tab.profileId === profileId &&
        tab.schema === schema &&
        tab.table === table &&
        !tab.loading
      ) {
        void loadPreview(tab);
      }
    }
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function deleteTableAction(
  profileId: string,
  schema: string,
  table: string,
): Promise<void> {
  const conn = conns.get(profileId);
  if (!conn) return;

  const confirmed = await confirmDialog(
    "Delete table",
    `Drop "${schema}.${table}"? This cannot be undone.`,
  );
  if (!confirmed) return;

  try {
    await api.dropTable(conn.session.id, schema, table);
    const cached = conn.tables[schema];
    if (cached) {
      conn.tables[schema] = cached.filter((item) => item.name !== table);
    }
    closeTabsForTable(profileId, schema, table);
    renderSidebar();
    toast(`Table "${table}" deleted`, "success");
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

document.addEventListener("contextmenu", (event) => {
  const target = event.target as HTMLElement;

  const tabEl = target.closest<HTMLElement>(".tab");
  if (tabEl) {
    const tabId = tabEl.dataset.tabId;
    if (tabId) {
      event.preventDefault();
      showTabContextMenu(tabId, event.clientX, event.clientY);
      return;
    }
  }

  const dbRow = target.closest<HTMLElement>(
    '.tree-row[data-action="switch-database"], .tree-row.static',
  );
  if (dbRow) {
    const node = dbRow.closest(".tree-node");
    const idBtn = node?.querySelector<HTMLElement>("[data-id]");
    const id = idBtn?.dataset.id ?? "";
    const nameEl = dbRow.querySelector(".tree-name");
    const dbName = nameEl?.textContent?.trim() ?? "";
    if (id && dbName) {
      event.preventDefault();
      showSchemaMenu(id, dbName, event.clientX, event.clientY);
      return;
    }
  }

  const schemaRow = target.closest<HTMLElement>(
    '.tree-row[data-action="toggle-schema"]',
  );
  if (schemaRow) {
    event.preventDefault();
    showSchemaMenu(
      schemaRow.dataset.id ?? "",
      schemaRow.dataset.schema ?? "",
      event.clientX,
      event.clientY,
    );
    return;
  }

  const treeRow = target.closest<HTMLElement>(
    '.tree-row[data-action="open-table"]',
  );
  if (treeRow) {
    const kind = treeRow.dataset.kind ?? "";
    if (isViewKind(kind)) return;
    event.preventDefault();
    showTableMenu(
      treeRow.dataset.id ?? "",
      treeRow.dataset.schema ?? "",
      treeRow.dataset.table ?? "",
      event.clientX,
      event.clientY,
    );
    return;
  }

  const rowEl = target.closest<HTMLElement>("tr[data-row-index]");
  const tab = activeTab();
  if (rowEl && tab?.type === "table" && !tab.isView) {
    const index = Number(rowEl.dataset.rowIndex);
    if (!Number.isFinite(index)) return;
    event.preventDefault();

    tab.selectedRow = index;
    rowEl.parentElement
      ?.querySelectorAll("tr.selected")
      .forEach((row) => row.classList.remove("selected"));
    rowEl.classList.add("selected");
    updateTableToolbar(tab);
    showRowMenu(tab, event.clientX, event.clientY);
    return;
  }

  // Allow native context menu only inside editable text inputs/textareas (for Copy, Cut, Paste)
  const isTextInput = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
  if (!isTextInput) {
    event.preventDefault();
  }
});

document.addEventListener("scroll", closeRowMenu, true);
window.addEventListener("resize", closeRowMenu);

/* ------------------------------------------------------- global listeners */

document.addEventListener("change", (event) => {
  const target = event.target as HTMLElement;
  if (target.classList.contains("draft-input") && target.tagName === "SELECT") {
    const sel = target as HTMLSelectElement;
    const colName = sel.dataset.draftCol;
    const current = activeTab();
    if (current?.type === "table" && current.draftNewRow && colName) {
      current.draftNewRow[colName] = sel.value;
    }
  }
});

document.addEventListener("input", (event) => {
  const target = event.target as HTMLElement;
  if (target.id === "table-search") scheduleTableSearch();
  if (target.classList.contains("draft-input")) {
    const input = target as HTMLInputElement;
    const colName = input.dataset.draftCol;
    const current = activeTab();
    if (current?.type === "table" && current.draftNewRow && colName) {
      current.draftNewRow[colName] = input.value;
    }
  }
});

document.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement;
  if (target.classList.contains("draft-input")) {
    const current = activeTab();
    if (current?.type === "table") {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void saveDraftRow(current);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        current.draftNewRow = null;
        updateResultPanel(current);
        updateRowActions(current);
        return;
      }
    }
  }

  if (target.id !== "table-search") return;
  if (event.key === "Escape") {
    clearTableSearch();
    target.blur();
    return;
  }
  if (event.key === "Enter") {
    const first = byId<HTMLDivElement>("table-search-results")?.querySelector<
      HTMLButtonElement
    >("[data-search-table]");
    if (first) {
      event.preventDefault();
      first.click();
    }
  }
});

document.addEventListener("click", (event) => {
  closeRowMenu();
  const target = event.target as HTMLElement;

  const searchItem = target.closest<HTMLElement>("[data-search-table]");
  if (searchItem) {
    openTableTab(
      searchItem.dataset.searchProfile ?? "",
      searchItem.dataset.searchSchema ?? "",
      searchItem.dataset.searchTable ?? "",
      searchItem.dataset.searchKind ?? "",
    );
    clearTableSearch();
    return;
  }
  if (!target.closest(".sidebar-search")) hideTableSearch();

  const current = activeTab();

  // Save draft row click
  if (current?.type === "table" && target.closest("#btn-save-draft-row")) {
    event.stopPropagation();
    void saveDraftRow(current);
    return;
  }

  // Fake / mock data draft row click
  if (current?.type === "table" && target.closest("#btn-fake-draft-row")) {
    event.stopPropagation();
    void (async () => {
      const cols = await tableColumns(current);
      if (!current.draftNewRow) current.draftNewRow = {};
      for (const col of cols) {
        if (col.autoIncrement) continue;
        current.draftNewRow[col.name] = generateFakeValue(col.name, col.typeName);
      }
      updateResultPanel(current);
      toast("Draft row filled with mock data", "info");
    })();
    return;
  }

  // Cancel draft row click
  if (current?.type === "table" && target.closest("#btn-cancel-draft-row")) {
    event.stopPropagation();
    current.draftNewRow = null;
    updateResultPanel(current);
    updateRowActions(current);
    return;
  }

  // Foreign key jump click
  const fkJmp = target.closest<HTMLElement>(".fk-jump-btn");
  if (current?.type === "table" && fkJmp) {
    event.stopPropagation();
    const foreignSchema = fkJmp.dataset.fkSchema;
    const foreignTable = fkJmp.dataset.fkTable;
    const foreignCol = fkJmp.dataset.fkCol;
    const foreignVal = fkJmp.dataset.fkVal;
    if (foreignSchema && foreignTable && foreignCol && foreignVal !== undefined) {
      openTableTab(
        current.profileId,
        foreignSchema,
        foreignTable,
        "BASE TABLE",
        { column: foreignCol, op: "=", value: foreignVal },
      );
    }
    return;
  }

  // Viewer preview click
  const viewBtn = target.closest<HTMLElement>(".cell-view-btn");
  if ((current?.type === "table" || current?.type === "query") && viewBtn) {
    event.stopPropagation();
    const cell = viewBtn.closest<HTMLTableCellElement>("td[data-col-index]");
    const colIndex = Number(cell?.dataset.colIndex);
    const rowEl = viewBtn.closest<HTMLElement>("tr[data-row-index]");
    const rowIndex = Number(rowEl?.dataset.rowIndex);
    const kind = (viewBtn.dataset.viewerKind as "json" | "xml" | "text") ?? "text";
    if (Number.isFinite(rowIndex) && Number.isFinite(colIndex) && current.result?.rows[rowIndex]) {
      const rawVal = current.result.rows[rowIndex][colIndex];
      const colName = current.result.columns[colIndex]?.name ?? "Cell";
      const strVal = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
      openViewerModal(colName, strVal, kind);
    }
    return;
  }

  // Select all checkbox click
  const selectAll = target.closest<HTMLInputElement>(".select-all-checkbox");
  if (current?.type === "table" && selectAll) {
    const isChecked = selectAll.checked;
    if (isChecked) {
      const rowsLen = current.result?.rows.length ?? 0;
      current.selectedRows.clear();
      for (let i = 0; i < rowsLen; i++) current.selectedRows.add(i);
      current.selectedRow = rowsLen > 0 ? 0 : null;
    } else {
      current.selectedRows.clear();
      current.selectedRow = null;
    }
    updateResultPanel(current);
    updateTableToolbar(current);
    return;
  }

  // Row checkbox click
  const rowCheck = target.closest<HTMLInputElement>(".row-checkbox");
  if (current?.type === "table" && rowCheck) {
    const idx = Number(rowCheck.dataset.row);
    if (Number.isFinite(idx)) {
      if (rowCheck.checked) {
        current.selectedRows.add(idx);
        current.selectedRow = idx;
      } else {
        current.selectedRows.delete(idx);
        if (current.selectedRow === idx) {
          current.selectedRow = current.selectedRows.size > 0 ? [...current.selectedRows][0] : null;
        }
      }
      updateResultPanel(current);
      updateTableToolbar(current);
    }
    return;
  }

  const sortTh = target.closest<HTMLElement>("th.sortable-th");
  if (current?.type === "table" && sortTh) {
    const colName = sortTh.dataset.colName;
    if (colName) {
      const isMulti = event.shiftKey || event.ctrlKey || event.metaKey;
      const existingIdx = current.sort.findIndex((s) => s.column === colName);
      if (isMulti) {
        if (existingIdx !== -1) {
          if (!current.sort[existingIdx].desc) {
            current.sort[existingIdx].desc = true;
          } else {
            current.sort.splice(existingIdx, 1);
          }
        } else {
          current.sort.push({ column: colName, desc: false });
        }
      } else {
        if (existingIdx !== -1) {
          if (!current.sort[existingIdx].desc) {
            current.sort = [{ column: colName, desc: true }];
          } else {
            current.sort = [];
          }
        } else {
          current.sort = [{ column: colName, desc: false }];
        }
      }
      current.page = 1;
      current.selectedRow = null;
      void loadPreview(current);
      renderWorkspace();
    }
    return;
  }

  const rowEl = target.closest<HTMLElement>("tr[data-row-index]");

  if (current?.type === "table" && rowEl) {
    const index = Number(rowEl.dataset.rowIndex);
    if (Number.isFinite(index)) {
      current.selectedRow = index;
      rowEl.parentElement
        ?.querySelectorAll("tr.selected")
        .forEach((row) => row.classList.remove("selected"));
      rowEl.classList.add("selected");
      updateTableToolbar(current);
    }
    return;
  }

  const actionEl = target.closest<HTMLElement>("[data-action]");
  if (!actionEl) return;

  const action = actionEl.dataset.action;
  const id = actionEl.dataset.id ?? "";

  switch (action) {
    case "add-connection":
      openConnectionModal();
      break;
    case "check-updates":
      void checkForUpdates(true);
      break;
    case "history":
      openHistoryModal();
      break;
    case "new-query":
      newQueryTab();
      break;
    case "open-settings":
      openSettingsTab();
      break;
    case "insert-row": {
      const tab = activeTab();
      if (tab?.type === "table") {
        if (tab.draftNewRow !== undefined && tab.draftNewRow !== null) {
          tab.draftNewRow = null;
        } else {
          tab.draftNewRow = {};
        }
        updateResultPanel(tab);
        updateRowActions(tab);
        if (tab.draftNewRow) {
          const firstInput = document.querySelector<HTMLInputElement>(".draft-input");
          firstInput?.focus();
        }
      }
      break;
    }
    case "submit-draft-row": {
      const tab = activeTab();
      if (tab?.type === "table") void saveDraftRow(tab);
      break;
    }
    case "cancel-draft-row": {
      const tab = activeTab();
      if (tab?.type === "table") {
        tab.draftNewRow = null;
        updateResultPanel(tab);
        updateRowActions(tab);
      }
      break;
    }
    case "delete-row": {
      const tab = activeTab();
      if (tab?.type === "table") void deleteSelectedRow(tab);
      break;
    }
    case "connect": {
      const profile = profiles.find((p) => p.id === id);
      if (profile) void connectSavedOrPrompt(profile);
      break;
    }
    case "disconnect":
      void disconnectProfile(id);
      break;
    case "edit": {
      const profile = profiles.find((p) => p.id === id);
      if (profile) openConnectionModal(profile);
      break;
    }
    case "delete": {
      const profile = profiles.find((p) => p.id === id);
      if (!profile) break;
      void confirmDialog(
        "Delete connection",
        `Delete "${profile.name}"? This cannot be undone.`,
      ).then(async (confirmed) => {
        if (!confirmed) return;
        try {
          await api.deleteProfile(profile.id);
          await disconnectProfile(profile.id);
          profiles = await api.listProfiles();
          renderSidebar();
          toast("Connection deleted", "success");
        } catch (error) {
          toast(errorMessage(error), "error");
        }
      });
      break;
    }
    case "toggle-profile": {
      const profile = profiles.find((p) => p.id === id);
      if (!profile) break;
      const conn = conns.get(id);
      if (!conn) {
        void connectSavedOrPrompt(profile);
        break;
      }
      conn.expanded = !conn.expanded;
      renderSidebar();
      if (conn.expanded && !conn.schemas) void loadSchemas(id);
      break;
    }
    case "switch-database": {
      void switchDatabase(id, actionEl.dataset.database ?? "");
      break;
    }
    case "create-schema": {
      openCreateSchemaModal(id, actionEl.dataset.database ?? "");
      break;
    }
    case "refresh-databases": {
      void loadDatabases(id);
      break;
    }
    case "refresh-schemas": {
      void loadSchemas(id);
      break;
    }
    case "refresh-tables": {
      const schema = actionEl.dataset.schema ?? "";
      if (schema) void loadTables(id, schema, true);
      break;
    }
    case "create-database": {
      openCreateDatabaseModal(id);
      break;
    }
    case "create-table": {
      openCreateTableTab(id, actionEl.dataset.schema ?? "");
      break;
    }
    case "toggle-schema": {
      const conn = conns.get(id);
      const schema = actionEl.dataset.schema ?? "";
      if (!conn) break;
      if (conn.expandedSchemas.has(schema)) {
        conn.expandedSchemas.delete(schema);
      } else {
        conn.expandedSchemas.add(schema);
        if (!conn.tables[schema]) void loadTables(id, schema);
      }
      renderSidebar();
      break;
    }
    case "toggle-section": {
      const conn = conns.get(id);
      const section = actionEl.dataset.section ?? "";
      if (!conn || !section) break;
      const parts = section.split(":");
      const schema = parts[0];
      conn.expandedSections.add(`${schema}:init`);
      if (conn.expandedSections.has(section)) {
        conn.expandedSections.delete(section);
      } else {
        conn.expandedSections.add(section);
      }
      renderSidebar();
      break;
    }
    case "open-table": {
      openTableTab(
        id,
        actionEl.dataset.schema ?? "",
        actionEl.dataset.table ?? "",
        actionEl.dataset.kind ?? "",
      );
      break;
    }
    case "activate-tab":
      if (actionEl.dataset.tabId) activateTab(actionEl.dataset.tabId);
      break;
    case "close-tab":
      if (actionEl.dataset.tabId) closeTab(actionEl.dataset.tabId);
      break;
    default:
      break;
  }
});

async function init(): Promise<void> {
  applyAccent(accentChoice());
  applyTheme(themeChoice());
  renderShell();
  renderSidebar();
  renderTabbar();
  renderWorkspace();

  try {
    profiles = await api.listProfiles();
  } catch (error) {
    toast(errorMessage(error), "error");
  }
  renderSidebar();
  window.setTimeout(() => void checkForUpdates(), 5000);
}

void init();
