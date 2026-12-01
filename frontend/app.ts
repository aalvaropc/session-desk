import { workspaceMarkup } from "./views.js";
import { diagnosticsText } from "./diagnostics.js";
import type {
  ActivityProvider,
  ActivityRange,
  Bootstrap,
  ProjectDetail,
  ProjectPeriod,
  ProjectSummary,
  ConversationPage,
  ConversationMatch,
  ConversationSearch,
  ConversationState,
  DiagnosticsReport,
  DiagnosticsState,
  Filters,
  IndexProgress,
  Language,
  Memory,
  Note,
  NoteDraft,
  Review,
  Session,
  SessionPage,
  SessionTab,
  TrashEntry,
  View,
} from "./types.js";
import { projectPageSize, sessionTabs } from "./types.js";
import {
  filterSessions,
  isInteractive,
  persist,
  projectContains,
  readPreference,
  readReview,
  stale,
  visibleSelection,
  commandFor,
} from "./state.js";
import { translate, type TextKey } from "./i18n.js";
import {
  activityCalendar,
  contextMarkdown,
  embeddedConversation,
  localProject,
  localProjects,
  noteMarkdown,
} from "./analysis.js";
import { matchesSearch, searchPattern } from "./search.js";

const root = document.querySelector<HTMLDivElement>("#app")!;
let bootstrap: Bootstrap;
try {
  const parsed = JSON.parse(
    document.querySelector("#app-data")?.textContent ?? "{}",
  ) as Bootstrap;
  if (
    !Array.isArray(parsed.sessions) ||
    !Array.isArray(parsed.memories) ||
    !Array.isArray(parsed.trash) ||
    !["demo", "local", "static"].includes(parsed.mode)
  )
    throw new Error("Invalid workspace");
  bootstrap = parsed;
} catch {
  root.textContent =
    "The workspace could not be loaded. / No se pudo cargar el espacio.";
  throw new Error("Invalid Session Desk bootstrap");
}
const original = structuredClone(bootstrap);
let catalog = structuredClone(bootstrap);
const safeStorage = {
  getItem: (key: string): string | null => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
};
let language: Language = readPreference(
  safeStorage,
  "language",
  ["en", "es"],
  navigator.language.startsWith("es") ? "es" : "en",
);
let theme = readPreference(
  safeStorage,
  "theme",
  ["light", "dark"],
  matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
);
let reviews: Record<string, Review> = readReview(safeStorage);
let view: View = "sessions";
let filters: Filters = {
  query: "",
  provider: "all",
  project: "",
  review: "all",
  sort: "updated",
  ascending: false,
};
let age = "all";
let selected = new Set<string>();
let detailId = catalog.sessions[0]?.id ?? "";
let detailTab: SessionTab = "conversation";
let readingMode = false;
let listScroll = 0;
let mobileDetail = false;
let busy = false;
let notice = "";
let error = "";
let copied = false;
let copiedMessage: number | undefined;
let sessionPage: SessionPage | undefined;
let pageOffset = 0;
let listPending = !!catalog.paged;
let indexProgress: IndexProgress = { phase: "idle" };
let indexMonitor = 0;
let openInitialSession = true;
let listRequest = 0;
let searchTimer: number | undefined;
let activeSession: Session | undefined;
let conversation: ConversationState | undefined;
let conversationSearch: ConversationSearch | undefined;
let conversationSearchTimer: number | undefined;
let targetMessage: number | undefined;
let sessionRequest = 0;
let projects: ProjectSummary[] = [];
let projectRoot: string | undefined;
let projectQuery = "";
let projectPage: ProjectDetail | undefined;
let projectRange: ActivityRange = 7;
let projectDay: number | null = null;
let projectProvider: ActivityProvider = "all";
let activityChartScroll: { range: string; left: number } | undefined;
let activityTableOpen = false;
let projectOffset = 0;
let projectNoteOffset = 0;
let projectRequest = 0;
let projectLoading = false;
let projectFailed = false;
let projectIndexScroll = 0;
let projectDetailScroll = 0;
const projectWindowScroll = { index: 0, detail: 0 };
let projectReaderOrigin: string | undefined;
let noteDraft: NoteDraft | undefined;
let diagnostics: DiagnosticsState | undefined;
const conversationCache = new Map<string, ConversationPage>();
const demoRemoved = new Map<string, Session | Memory>();
const t = (key: TextKey): string => translate(language, key);
const referenceTime = (): number =>
  Math.max(
    Date.parse(catalog.generated_at) / 1000 || 0,
    ...catalog.memories.map((item) => item.timestamp),
  );
const isStale = (memory: Memory): boolean => stale(memory, referenceTime());
function visibleItems(): (Session | Memory | TrashEntry)[] {
  if (view === "sessions")
    return catalog.paged
      ? catalog.sessions
      : filterSessions(catalog.sessions, filters, reviews);
  const query = filters.query.toLocaleLowerCase().trim();
  if (view === "activity") return [];
  if (view === "trash")
    return catalog.trash
      .filter((item) =>
        `${item.title} ${item.project_path}`
          .toLocaleLowerCase()
          .includes(query),
      )
      .sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  return catalog.memories
    .filter(
      (item) =>
        (filters.provider === "all" || item.provider === filters.provider) &&
        (!filters.project ||
          projectContains(filters.project, item.project_path)) &&
        (age === "all" || (age === "stale") === isStale(item)) &&
        `${item.name} ${item.description} ${item.body} ${item.project_path}`
          .toLocaleLowerCase()
          .includes(query),
    )
    .sort(
      (a, b) =>
        (filters.sort === "title"
          ? a.name.localeCompare(b.name)
          : a.timestamp - b.timestamp) * (filters.ascending ? 1 : -1),
    );
}
function render(): void {
  if (noteDraft && root.querySelector<HTMLDialogElement>("#note-dialog")?.open)
    return;
  const diagnosticScroll =
    root.querySelector("#diagnostics-dialog")?.scrollTop ?? 0;
  const active = document.activeElement as HTMLInputElement | null;
  const focusId = active?.id;
  const focusTest = active?.dataset.testid;
  const focusAction = active?.dataset.action;
  const focusPosition = active?.dataset.position;
  const focusContext = active?.dataset.contextSummary;
  const contextStates = new Map(
    [
      ...root.querySelectorAll<HTMLDetailsElement>("details.loaded-context"),
    ].map((item) => [
      item.dataset.contextKey,
      { open: item.open, match: item.dataset.contextMatch },
    ]),
  );
  const focusOpen = active?.dataset.open;
  const focusSelect = active?.dataset.select;
  const selectionStart =
    active?.tagName === "INPUT" && active.type === "search"
      ? active.selectionStart
      : null;
  const projectScroll = root.querySelector<HTMLElement>(".project-scroll");
  if (projectScroll?.dataset.stage === "index") {
    projectIndexScroll = projectScroll.scrollTop;
    projectWindowScroll.index = window.scrollY;
  }
  if (projectScroll?.dataset.stage === "detail") {
    projectDetailScroll = projectScroll.scrollTop;
    projectWindowScroll.detail = window.scrollY;
  }
  const previousActivityDays =
    root.querySelector<HTMLElement>(".activity-days");
  if (previousActivityDays?.dataset.range)
    activityChartScroll = {
      range: previousActivityDays.dataset.range,
      left: previousActivityDays.scrollLeft,
    };
  const previousTable = root.querySelector<HTMLDetailsElement>(
    "#project-activity-values",
  );
  if (previousTable) activityTableOpen = previousTable.open;
  const previousList = root.querySelector(".list-scroll");
  if (previousList?.getClientRects().length)
    listScroll = previousList.scrollTop;
  const previousDetail = root.querySelector(".detail-content");
  const detailScroll =
    previousDetail?.getAttribute("aria-labelledby") === `tab-${detailTab}` ||
    view === "memories"
      ? (previousDetail?.scrollTop ?? 0)
      : 0;
  const items = visibleItems();
  selected = visibleSelection(selected, items);
  if (
    detailId &&
    view !== "activity" &&
    activeSession?.id !== detailId &&
    !items.some((item) => item.id === detailId)
  ) {
    detailId = "";
    readingMode = false;
    mobileDetail = false;
  }
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = theme;
  root.innerHTML = workspaceMarkup({
    catalog,
    language,
    theme,
    reviews,
    view,
    filters,
    age,
    selected,
    detailId,
    detailTab,
    readingMode,
    mobileDetail,
    busy,
    notice,
    error,
    copied,
    copiedMessage,
    activeSession,
    conversation,
    conversationSearch,
    targetMessage,
    sessionPage,
    pageOffset,
    listPending,
    indexProgress,
    projects,
    projectRoot,
    projectQuery,
    projectPage,
    projectOffset,
    projectNoteOffset,
    projectLoading,
    projectFailed,
    noteDraft,
    diagnostics,
    items,
  });
  const activityTable = root.querySelector<HTMLDetailsElement>(
    "#project-activity-values",
  );
  if (activityTable && activityTableOpen) activityTable.open = true;
  for (const item of root.querySelectorAll<HTMLDetailsElement>(
    "details.loaded-context",
  )) {
    const previous = contextStates.get(item.dataset.contextKey);
    if (
      previous &&
      (!item.dataset.contextMatch ||
        item.dataset.contextMatch === previous.match)
    )
      item.open = previous.open;
  }
  const all = root.querySelector<HTMLInputElement>("#select-all");
  if (all)
    all.indeterminate =
      selected.size > 0 && selected.size < selectableItems().length;
  const diagnosticDialog = root.querySelector<HTMLDialogElement>(
    "#diagnostics-dialog",
  );
  if (diagnosticDialog) {
    diagnosticDialog.showModal();
    diagnosticDialog.scrollTop = diagnosticScroll;
  }
  const focusTarget = focusId
    ? document.getElementById(focusId)
    : focusContext
      ? root.querySelector<HTMLElement>(
          `[data-context-summary="${CSS.escape(focusContext)}"]`,
        )
      : focusOpen
        ? root.querySelector<HTMLElement>(
            `[data-open="${CSS.escape(focusOpen)}"]`,
          )
        : focusSelect
          ? root.querySelector<HTMLElement>(
              `[data-select="${CSS.escape(focusSelect)}"]`,
            )
          : focusAction
            ? root.querySelector<HTMLElement>(
                `[data-action="${CSS.escape(focusAction)}"]${focusPosition === undefined ? "" : `[data-position="${CSS.escape(focusPosition)}"]`}`,
              )
            : focusTest
              ? root.querySelector<HTMLElement>(
                  `[data-testid="${CSS.escape(focusTest)}"]`,
                )
              : null;
  focusTarget?.focus({ preventScroll: true });
  if (selectionStart !== null && focusTarget instanceof HTMLInputElement)
    focusTarget.setSelectionRange(selectionStart, selectionStart);
  const currentProjectScroll =
    root.querySelector<HTMLElement>(".project-scroll");
  if (currentProjectScroll?.dataset.stage === "index") {
    currentProjectScroll.scrollTop = projectIndexScroll;
    window.scrollTo(0, projectWindowScroll.index);
  }
  if (currentProjectScroll?.dataset.stage === "detail") {
    currentProjectScroll.scrollTop = projectDetailScroll;
    window.scrollTo(0, projectWindowScroll.detail);
  }
  const activityDays = root.querySelector<HTMLElement>(".activity-days");
  if (activityDays)
    activityDays.scrollLeft =
      activityChartScroll &&
      activityChartScroll.range === activityDays.dataset.range
        ? activityChartScroll.left
        : activityDays.scrollWidth;
  const listElement = root.querySelector(".list-scroll");
  if (listElement) listElement.scrollTop = listScroll;
  const detailElement = root.querySelector(".detail-content");
  if (detailElement) detailElement.scrollTop = detailScroll;
}
function selectableItems(): (Session | Memory | TrashEntry)[] {
  return visibleItems().filter((item) => item.provider !== "antigravity");
}
function clearFilters(): void {
  filters = {
    ...filters,
    query: "",
    provider: "all",
    project: "",
    review: "all",
  };
  age = "all";
  selected.clear();
}
function closeDetail(): void {
  sessionRequest++;
  activeSession = undefined;
  conversation = undefined;
  conversationSearch = undefined;
  targetMessage = undefined;
  detailId = "";
  readingMode = false;
  mobileDetail = false;
}
function openItem(
  id: string,
  position?: number,
  noteId?: string,
  version?: string,
): void {
  const request = ++sessionRequest;
  detailId = id;
  mobileDetail = true;
  copied = false;
  copiedMessage = undefined;
  detailTab = "conversation";
  activeSession =
    (view === "sessions" || view === "activity") && !noteId && !version
      ? catalog.sessions.find((item) => item.id === id)
      : undefined;
  conversation = undefined;
  conversationSearch =
    view === "sessions" && !noteId && filters.query.trim()
      ? { query: filters.query, index: 0, loading: true }
      : undefined;
  targetMessage = position ?? activeSession?.hit?.position;
  render();
  root.querySelector(".detail-content")?.scrollTo(0, 0);
  if (view !== "sessions" && view !== "activity") return;
  if (activeSession) {
    openConversation();
  } else if (catalog.paged) {
    const params = new URLSearchParams();
    if (noteId) {
      params.set("note", noteId);
      params.set("position", String(position));
    }
    if (version) params.set("version", version);
    const query = params.size ? `?${params}` : "";
    void api(`/api/sessions/${encodeURIComponent(id)}${query}`)
      .then((result) => {
        if (request !== sessionRequest) return;
        detailId = id;
        activeSession = result as Session;
        mobileDetail = true;
        if (activeSession.review) reviews[id] = activeSession.review;
        openConversation();
      })
      .catch((failure: unknown) => {
        if (request === sessionRequest) {
          if (view === "activity") {
            closeProjectReader();
            void refreshProjects();
          }
          showError(failure);
        }
      });
  }
}
function openConversation(): void {
  void loadConversation();
  if (conversationSearch?.query && activeSession?.has_transcript !== false)
    findInConversation(conversationSearch.query);
}

function scrollToMessage(focus: boolean): void {
  if (targetMessage === undefined) return;
  const message = root.querySelector<HTMLElement>(
    `article[data-position="${targetMessage}"]`,
  );
  message?.scrollIntoView({ block: "nearest" });
  if (
    focus &&
    message &&
    (view === "activity" || document.activeElement?.closest(".detail-panel"))
  )
    message.focus({ preventScroll: true });
}
function cacheConversation(key: string, page: ConversationPage): void {
  if (conversationCache.size >= 12) {
    const oldest = conversationCache.keys().next().value;
    if (oldest) conversationCache.delete(oldest);
  }
  conversationCache.set(key, page);
}
async function loadConversation(
  offset = Math.floor((targetMessage ?? 0) / 40) * 40,
  focus = true,
): Promise<ConversationSearch["failure"]> {
  const session = activeSession;
  if (!session) return;
  const current: ConversationState = {
    id: session.id,
    version: session.version,
    offset,
    loading: false,
    failed: false,
  };
  conversation = current;
  if (!catalog.paged || session.has_transcript === false) {
    current.page = embeddedConversation(session);
    render();
    scrollToMessage(focus);
    return;
  }
  const key = `${session.id}/${session.version}/${offset}`;
  current.page = conversationCache.get(key);
  if (current.page) {
    render();
    scrollToMessage(focus);
    return;
  }
  current.loading = true;
  render();
  try {
    const params = new URLSearchParams({
      offset: String(offset),
      version: session.version,
    });
    const result = (await api(
      `/api/sessions/${encodeURIComponent(session.id)}/messages?${params}`,
    )) as ConversationPage;
    if (conversation !== current) return;
    current.page = result;
    cacheConversation(key, result);
  } catch (failure) {
    const changed =
      failure instanceof RequestError && [404, 409].includes(failure.status);
    if (conversation === current && view === "activity" && changed) {
      closeProjectReader();
      notice = t("projectConversationChanged");
      void refreshProjects();
    }
    current.failed = true;
    return changed ? "changed" : "unavailable";
  } finally {
    if (conversation === current) {
      current.loading = false;
      render();
      scrollToMessage(focus);
    }
  }
}
function findInConversation(query: string, index = 0, debounce = false): void {
  window.clearTimeout(conversationSearchTimer);
  const state: ConversationSearch = {
    query,
    index,
    loading: !!searchPattern(query),
  };
  conversationSearch = state;
  if (!index || !state.loading) targetMessage = undefined;
  render();
  if (!state.loading) return;
  if (debounce)
    conversationSearchTimer = window.setTimeout(
      () => void loadConversationMatch(state),
      160,
    );
  else void loadConversationMatch(state);
}

function closeConversationSearch(): void {
  window.clearTimeout(conversationSearchTimer);
  conversationSearch = undefined;
  targetMessage = undefined;
  render();
  document.getElementById("conversation-find-toggle")?.focus();
}

async function loadConversationMatch(state: ConversationSearch): Promise<void> {
  const session = activeSession;
  if (conversationSearch !== state || !session) return;
  try {
    let match: ConversationMatch;
    if (catalog.paged) {
      const params = new URLSearchParams({
        q: state.query,
        offset: String(state.index),
        version: session.version,
      });
      match = (await api(
        `/api/sessions/${encodeURIComponent(session.id)}/matches?${params}`,
      )) as ConversationMatch;
    } else {
      const pattern = searchPattern(state.query)!;
      let total = 0;
      let position = null;
      session.messages.forEach((message, index) => {
        if (!matchesSearch(message.text, pattern)) return;
        if (total === state.index) position = index;
        total++;
      });
      match = { total, position };
    }
    if (conversationSearch !== state) return;
    state.match = match;
    targetMessage = match.position ?? undefined;
    if (match.position != null)
      state.failure = await loadConversation(undefined, false);
  } catch (failure) {
    state.failure =
      failure instanceof RequestError && [404, 409].includes(failure.status)
        ? "changed"
        : "unavailable";
  } finally {
    state.loading = false;
    if (conversationSearch === state) render();
  }
}
function showError(failure: unknown): void {
  error = failure instanceof Error ? failure.message : t("requestFailed");
  render();
}
async function fetchSessions({ reset = false } = {}): Promise<void> {
  if (!catalog.paged || view !== "sessions") return;
  const request = ++listRequest;
  listPending = true;
  if (reset) {
    pageOffset = 0;
    selected.clear();
  }
  const query = filters.query.trim();
  const params = new URLSearchParams({
    q: query,
    provider: filters.provider,
    project: filters.project,
    review: filters.review,
    sort: filters.sort,
    ascending: filters.ascending ? "1" : "0",
    offset: String(pageOffset),
  });
  render();
  try {
    const data = (await api(
      `/api/${query ? "search" : "sessions"}?${params}`,
    )) as SessionPage;
    if (request !== listRequest || view !== "sessions") return;
    if (pageOffset > 0 && data.sessions.length === 0) {
      pageOffset = Math.max(0, Math.floor((data.total - 1) / 50) * 50);
      await fetchSessions();
      return;
    }
    sessionPage = data;
    catalog.sessions = data.sessions;
    for (const session of data.sessions)
      reviews[session.id] = session.review ?? "pending";
  } catch (failure) {
    if (request === listRequest) showError(failure);
  } finally {
    if (request === listRequest) {
      listPending = false;
      render();
    }
  }
}
function scheduleSearch(): void {
  window.clearTimeout(searchTimer);
  if (!catalog.paged || view !== "sessions") return;
  listRequest++;
  listPending = true;
  closeDetail();
  selected.clear();
  searchTimer = window.setTimeout(
    () => void fetchSessions({ reset: true }),
    160,
  );
}
function updateSessionFilters(): void {
  if (!catalog.paged || view !== "sessions") return;
  window.clearTimeout(searchTimer);
  closeDetail();
  void fetchSessions({ reset: true });
}
async function refreshProjects(): Promise<void> {
  const request = ++projectRequest;
  const selectedRoot = projectRoot;
  const params = new URLSearchParams({
    offset: String(projectOffset),
    note_offset: String(projectNoteOffset),
  });
  if (selectedRoot !== undefined) params.set("root", selectedRoot);
  projectLoading = true;
  projectFailed = false;
  render();
  try {
    const notes = catalog.notes ?? [];
    if (selectedRoot === undefined) {
      const result = catalog.paged
        ? ((await api("/api/projects")) as ProjectSummary[])
        : localProjects(catalog.sessions, notes);
      if (request === projectRequest) projects = result;
    } else {
      const snapshot = Date.parse(catalog.generated_at);
      const reference = new Date(
        catalog.mode === "local" || !Number.isFinite(snapshot)
          ? Date.now()
          : snapshot,
      );
      const boundaries = activityCalendar(reference, projectRange);
      if (projectDay !== null && !boundaries.slice(0, -1).includes(projectDay))
        projectDay = null;
      const period: ProjectPeriod = {
        boundaries,
        day: projectDay,
        provider: projectProvider,
      };
      params.set("calendar", boundaries.join(","));
      params.set("provider", period.provider);
      if (period.day !== null) params.set("day", String(period.day));
      const result = catalog.paged
        ? ((await api(`/api/projects?${params}`)) as ProjectDetail)
        : localProject(
            catalog.sessions,
            notes,
            selectedRoot,
            projectOffset,
            projectNoteOffset,
            period,
          );
      if (request === projectRequest) {
        const lastOffset = (total: number): number =>
          Math.max(
            0,
            Math.floor((total - 1) / projectPageSize) * projectPageSize,
          );
        if (
          projectOffset > lastOffset(result.sessions.total) ||
          projectNoteOffset > lastOffset(result.notes.total)
        ) {
          projectOffset = Math.min(
            projectOffset,
            lastOffset(result.sessions.total),
          );
          projectNoteOffset = Math.min(
            projectNoteOffset,
            lastOffset(result.notes.total),
          );
          await refreshProjects();
        } else {
          projectPage = result;
        }
      }
    }
  } catch (failure) {
    if (request === projectRequest) {
      projectFailed = true;
      showError(failure);
    }
  } finally {
    if (request === projectRequest) {
      projectLoading = false;
      if (view === "activity") render();
    }
  }
}
function closeProjectReader(): void {
  closeDetail();
  render();
  (
    document.getElementById(projectReaderOrigin ?? "") ??
    document.getElementById("project-title")
  )?.focus({ preventScroll: true });
  projectReaderOrigin = undefined;
}
function showNote(draft: NoteDraft): void {
  noteDraft = draft;
  render();
  root.querySelector<HTMLDialogElement>("#note-dialog")?.showModal();
}
function copyText(value: string): Promise<void> {
  return navigator.clipboard.writeText(value);
}
async function showDiagnostics(): Promise<void> {
  if (diagnostics?.loading) return;
  const state = { report: diagnostics?.report, loading: true, failed: false };
  diagnostics = state;
  render();
  try {
    state.report = (await api("/api/diagnostics")) as DiagnosticsReport;
  } catch {
    state.failed = true;
  } finally {
    state.loading = false;
    if (diagnostics === state) render();
  }
}

function closeDiagnostics(): void {
  diagnostics = undefined;
  render();
  root.querySelector<HTMLElement>('[data-action="diagnostics-open"]')?.focus();
}

function exportNote(note: Note): void {
  const url = URL.createObjectURL(
    new Blob([noteMarkdown(note)], { type: "text/markdown;charset=UTF-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `session-desk-note-${note.id}.md`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function saveNote(event: SubmitEvent): Promise<void> {
  const form = event.target;
  if (
    !(form instanceof HTMLFormElement) ||
    form.id !== "note-form" ||
    !noteDraft
  )
    return;
  event.preventDefault();
  const fields = new FormData(form);
  const draft = {
    ...noteDraft,
    title: String(fields.get("title")).trim(),
    body: String(fields.get("body")).trim(),
  };
  if (!draft.title || !draft.body) return;
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const previousNote = catalog.notes?.find((note) => note.id === draft.id);
    const sourceSession = catalog.sessions.find(
      (session) => session.id === draft.session_id,
    );
    const saved =
      catalog.mode === "demo"
        ? {
            ...draft,
            id: draft.id ?? String(Date.now()),
            updated_at: Date.now() / 1000,
            source_available:
              !!sourceSession && (previousNote?.source_available ?? true),
            project_path:
              previousNote?.project_path ?? sourceSession?.project_path,
          }
        : ((await api("/api/notes", draft)) as Note);
    catalog.notes = [
      saved,
      ...(catalog.notes ?? []).filter((note) => note.id !== saved.id),
    ];
    noteDraft = undefined;
    notice = t("noteSaved");
    if (view === "activity") void refreshProjects();
    render();
  } catch {
    const message = form.querySelector<HTMLElement>("[role=alert]");
    if (message) message.textContent = t("requestFailed");
    if (submit) submit.disabled = false;
  }
}
class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

let panelToken = bootstrap.token;
let reconnecting: Promise<boolean> | undefined;

async function reconnectLocal(failedToken: string | null): Promise<boolean> {
  if (panelToken && panelToken !== failedToken) return true;
  reconnecting ??= (async () => {
    try {
      const response = await fetch("/", {
        cache: "no-store",
        mode: "same-origin",
        redirect: "error",
      });
      if (
        !response.ok ||
        !response.headers.get("Content-Type")?.startsWith("text/html")
      )
        return false;
      const doc = new DOMParser().parseFromString(
        await response.text(),
        "text/html",
      );
      const startup = JSON.parse(
        doc.getElementById("app-data")?.textContent ?? "{}",
      ) as Partial<Bootstrap>;
      if (
        startup.mode !== "local" ||
        !bootstrap.workspace_id ||
        startup.workspace_id !== bootstrap.workspace_id ||
        typeof startup.token !== "string" ||
        !startup.token ||
        startup.token === failedToken
      )
        return false;
      panelToken = startup.token;
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    reconnecting = undefined;
  });
  return reconnecting;
}

async function api(path: string, body?: unknown): Promise<unknown> {
  if (catalog.mode !== "local") throw new Error(t("readOnly"));
  const send = (token: string | null) =>
    fetch(path, {
      method: body ? "POST" : "GET",
      headers: {
        "X-Panel-Token": token ?? "",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const token = panelToken;
  let response = await send(token);
  let result = (await response.json()) as { error?: string; code?: string };
  if (
    !body &&
    response.status === 403 &&
    result.code === "unauthorized" &&
    (await reconnectLocal(token))
  ) {
    response = await send(panelToken);
    result = await response.json();
  }
  if (!response.ok)
    throw new RequestError(
      result.code === "unauthorized"
        ? t("localAccessExpired")
        : typeof result.error === "string"
          ? result.error
          : t("requestFailed"),
      response.status,
    );
  return result;
}
async function refresh(cached = false): Promise<void> {
  const value = await refreshCatalog(cached);
  if (
    !Array.isArray(value.sessions) ||
    !Array.isArray(value.memories) ||
    !Array.isArray(value.trash)
  )
    throw new Error(t("requestFailed"));
  catalog = value;
  conversationCache.clear();
  if (view === "sessions") {
    await fetchSessions();
    if (view === "sessions") {
      const previous = activeSession;
      const session = sessionPage?.sessions.find(
        (row) => row.id === previous?.id,
      );
      if (session && previous) {
        activeSession = session;
        if (session.version !== previous.version) {
          if (conversationSearch?.query)
            findInConversation(conversationSearch.query);
          else void loadConversation(conversation?.offset, false);
        }
      } else closeDetail();
      openFirstSession();
      render();
    }
  } else if (view === "activity") {
    await refreshProjects();
  } else closeDetail();
  if (catalog.background_index) void monitorBackgroundIndex();
}
function openFirstSession(): void {
  const first = catalog.sessions[0];
  if (!openInitialSession || !first || view !== "sessions") return;
  openInitialSession = false;
  if (!detailId && !filters.query) {
    openItem(first.id);
    mobileDetail = false;
    render();
  }
}
async function monitorBackgroundIndex(): Promise<void> {
  const monitor = ++indexMonitor;
  const poll = async (): Promise<void> => {
    try {
      const state = (await api("/api/progress")) as IndexProgress;
      if (monitor !== indexMonitor) return;
      indexProgress = state;
      if ((state.revision ?? 0) > (catalog.index_revision ?? 0)) {
        await refresh(true);
        return;
      }
      if (state.phase === "idle") {
        const migrated = await migrateLegacyReviews();
        if (monitor !== indexMonitor) return;
        if (migrated) {
          await refresh(true);
          return;
        }
      }
      if (state.phase === "scan" || state.phase === "index") {
        window.setTimeout(() => {
          if (monitor === indexMonitor) void poll();
        }, 1500);
      }
      render();
    } catch (failure) {
      if (monitor !== indexMonitor) return;
      indexProgress = { phase: "idle" };
      showError(failure);
    }
  };
  await poll();
}
async function refreshCatalog(cached: boolean): Promise<Bootstrap> {
  const path = cached ? "/api/catalog?cached=1" : "/api/catalog";
  if (catalog.background_index) return (await api(path)) as Bootstrap;
  let active = true;
  let timer: number;
  const poll = async (): Promise<void> => {
    try {
      const progress = (await api("/api/progress")) as IndexProgress;
      if (active && progress.phase !== "idle") {
        indexProgress = progress;
        render();
      }
    } catch {
      // The catalog request reports its own errors.
    }
    if (active) timer = window.setTimeout(() => void poll(), 2000);
  };
  timer = window.setTimeout(() => void poll(), 700);
  try {
    return (await api(path)) as Bootstrap;
  } finally {
    active = false;
    window.clearTimeout(timer);
    indexProgress = { phase: "idle" };
  }
}
async function mutate(kind: "trash" | "restore", ids: string[]): Promise<void> {
  if (
    busy ||
    catalog.mode === "static" ||
    !ids.length ||
    (kind === "trash" && view === "sessions" && listPending)
  )
    return;
  busy = true;
  error = "";
  notice = "";
  render();
  try {
    if (catalog.mode === "demo") {
      if (kind === "trash") {
        const entries =
          view === "sessions" ? catalog.sessions : catalog.memories;
        for (const item of entries.filter((entry) => ids.includes(entry.id))) {
          demoRemoved.set(item.id, item);
          catalog.trash.unshift({
            id: item.id,
            kind: view === "sessions" ? "session" : "memory",
            provider: item.provider,
            title: "title" in item ? item.title : item.name,
            project_path: item.project_path,
            deleted_at: new Date().toISOString(),
            size_bytes: item.size_bytes,
          });
        }
        catalog.sessions = catalog.sessions.filter(
          (item) => !ids.includes(item.id),
        );
        catalog.memories = catalog.memories.filter(
          (item) => !ids.includes(item.id),
        );
      } else {
        for (const id of ids) {
          const item = demoRemoved.get(id);
          if (!item) {
            error = t("requestFailed");
            continue;
          }
          if ("session_id" in item) catalog.sessions.push(item);
          else catalog.memories.push(item);
          catalog.trash = catalog.trash.filter((entry) => entry.id !== id);
          demoRemoved.delete(id);
        }
      }
    } else {
      const versions = Object.fromEntries(
        [...catalog.sessions, ...catalog.memories]
          .filter((item) => ids.includes(item.id))
          .map((item) => [item.id, item.version]),
      );
      const result = (await api(
        `/api/${kind}`,
        kind === "trash"
          ? { ids, versions, kind: view === "sessions" ? "session" : "memory" }
          : { ids },
      )) as { done: string[]; errors: { message: string }[] };
      await refresh(true);
      if (result.errors?.length)
        error = result.errors.map((item) => item.message).join(" ");
    }
    selected.clear();
    if (!error) notice = t(kind === "trash" ? "moved" : "restored");
  } catch (failure) {
    error = failure instanceof Error ? failure.message : t("requestFailed");
  } finally {
    busy = false;
    render();
  }
}
root.addEventListener("input", (event) => {
  const input = event.target as HTMLInputElement;
  if (input.id === "search") {
    filters.query = input.value;
    scheduleSearch();
    render();
  } else if (
    input.id === "conversation-find" &&
    !(event as InputEvent).isComposing
  ) {
    findInConversation(input.value, 0, true);
  } else if (input.id === "project-search") {
    projectQuery = input.value;
    projectIndexScroll = 0;
    root.querySelector(".project-scroll")?.scrollTo(0, 0);
    render();
  }
});
root.addEventListener("change", (event) => {
  const control = event.target as HTMLInputElement | HTMLSelectElement;
  if (control.closest("#note-form")) return;
  if (control.dataset.select) {
    if (listPending && view === "sessions") return;
    if ((control as HTMLInputElement).checked)
      selected.add(control.dataset.select);
    else selected.delete(control.dataset.select);
  } else if (control.id === "select-all")
    selected = (control as HTMLInputElement).checked
      ? new Set(selectableItems().map((item) => item.id))
      : new Set();
  else if (control.id === "language") {
    language = control.value as Language;
    persist("language", language);
  } else if (control.id === "provider") filters.provider = control.value;
  else if (control.id === "project") filters.project = control.value;
  else if (control.id === "review") filters.review = control.value;
  else if (control.id === "age") age = control.value;
  if (["provider", "project", "review"].includes(control.id))
    updateSessionFilters();
  render();
});
root.addEventListener("click", async (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>(
    "[data-action], [data-open], [data-memory]",
  );
  if (!target) return;
  if (target instanceof HTMLButtonElement && target.disabled) return;
  if (target.dataset.open) {
    openItem(target.dataset.open);
    return;
  }
  if (target.dataset.memory) {
    detailId = target.dataset.memory;
    clearFilters();
    openItem(detailId);
    return;
  }
  const action = target.dataset.action ?? "";
  if (action === "conversation-find-open") {
    conversationSearch ??= { query: "", index: 0, loading: false };
    render();
    document.getElementById("conversation-find")?.focus();
    return;
  }
  if (action === "conversation-find-close") {
    closeConversationSearch();
    return;
  }
  if (
    action === "conversation-find-previous" ||
    action === "conversation-find-next"
  ) {
    if (conversationSearch && target.getAttribute("aria-disabled") !== "true")
      findInConversation(
        conversationSearch.query,
        conversationSearch.index +
          (action === "conversation-find-previous" ? -1 : 1),
      );
    return;
  }
  if (action === "home" || action.startsWith("view-")) {
    event.preventDefault();
    view = action === "home" ? "sessions" : (action.slice(5) as View);
    clearFilters();
    closeDetail();
    listRequest++;
    window.clearTimeout(searchTimer);
    if (view === "sessions") void fetchSessions({ reset: true });
    if (view === "activity") void refreshProjects();
    notice = "";
    error = "";
    render();
    return;
  }
  if (action === "diagnostics-open" || action === "diagnostics-refresh") {
    await showDiagnostics();
    return;
  }
  if (action === "diagnostics-close") {
    closeDiagnostics();
    return;
  }
  if (action === "diagnostics-copy" && diagnostics?.report) {
    const state = diagnostics;
    try {
      await copyText(diagnosticsText(diagnostics.report, language));
      state.copyStatus = "copied";
    } catch {
      state.copyStatus = "failed";
    }
    if (diagnostics === state) render();
    return;
  }
  if (action === "theme") {
    theme = theme === "light" ? "dark" : "light";
    persist("theme", theme);
  } else if (action === "reset") {
    catalog = structuredClone(original);
    demoRemoved.clear();
    reviews = {};
    clearFilters();
    closeDetail();
    view = "sessions";
    if (catalog.sessions[0]) openItem(catalog.sessions[0].id);
    mobileDetail = false;
    notice = t("resetDone");
    error = "";
  } else if (action === "clear-filters") {
    clearFilters();
    updateSessionFilters();
  } else if (action === "clear-selection") selected.clear();
  else if (action === "dismiss-error") error = "";
  else if (action === "dismiss-notice") notice = "";
  else if (action === "close-detail") {
    if (view === "activity") {
      closeProjectReader();
      return;
    }
    const previous = detailId;
    closeDetail();
    render();
    root
      .querySelector<HTMLElement>(`[data-open="${CSS.escape(previous)}"]`)
      ?.focus({ preventScroll: true });
    return;
  } else if (action === "reading-mode") {
    readingMode = !readingMode;
    if (readingMode) mobileDetail = true;
  } else if (action.startsWith("sort-")) {
    const next = action.slice(5) as Filters["sort"];
    filters.ascending =
      filters.sort === next ? !filters.ascending : next === "title";
    filters.sort = next;
    updateSessionFilters();
  } else if (action.startsWith("tab-"))
    detailTab = action.slice(4) as SessionTab;
  else if (action.startsWith("review-") && catalog.mode !== "static") {
    reviews[detailId] = action.slice(7) as Review;
    if (catalog.paged) {
      try {
        await api("/api/reviews", {
          reviews: { [detailId]: reviews[detailId] },
        });
        if (filters.review !== "all") await fetchSessions();
      } catch (failure) {
        showError(failure);
        await fetchSessions();
      }
    }
  } else if (action === "trash") {
    (document.getElementById("trash-dialog") as HTMLDialogElement).showModal();
    return;
  } else if (action === "confirm-trash") {
    (document.getElementById("trash-dialog") as HTMLDialogElement).close();
    await mutate("trash", [...visibleSelection(selected, selectableItems())]);
    root.querySelector<HTMLElement>("#search")?.focus();
    return;
  } else if (action === "restore") {
    await mutate("restore", [target.dataset.id ?? ""]);
    return;
  } else if (action === "project-open" || action === "project-index") {
    const previousRoot = projectRoot;
    projectRoot = action === "project-open" ? target.dataset.id : undefined;
    projectPage = undefined;
    projectRange = 7;
    projectDay = null;
    projectProvider = "all";
    activityChartScroll = undefined;
    activityTableOpen = false;
    projectOffset = 0;
    projectNoteOffset = 0;
    projectDetailScroll = 0;
    projectWindowScroll.detail = 0;
    await refreshProjects();
    if (view === "activity") {
      if (projectRoot !== undefined) {
        document
          .getElementById("project-title")
          ?.focus({ preventScroll: true });
      } else {
        root
          .querySelector<HTMLElement>(
            `[data-action="project-open"][data-id="${CSS.escape(previousRoot ?? "")}"]`,
          )
          ?.focus({ preventScroll: true });
      }
    }
    return;
  } else if (
    action === "activity-range" ||
    action === "activity-day" ||
    action === "activity-provider"
  ) {
    if (action === "activity-range") {
      const range = Number(target.dataset.range) === 30 ? 30 : 7;
      if (projectRange === range) return;
      projectRange = range;
      projectDay = null;
    } else if (action === "activity-day") {
      const day =
        target.dataset.day === undefined ? null : Number(target.dataset.day);
      projectDay = projectDay === day ? null : day;
    } else {
      const provider = target.dataset.provider as ActivityProvider;
      projectProvider = projectProvider === provider ? "all" : provider;
    }
    projectOffset = 0;
    await refreshProjects();
    return;
  } else if (
    action === "project-sessions-page" ||
    action === "project-notes-page"
  ) {
    const offset = Number(target.dataset.offset);
    if (action === "project-sessions-page") projectOffset = offset;
    else projectNoteOffset = offset;
    await refreshProjects();
    if (view === "activity")
      document.getElementById(action + "-heading")?.focus();
    return;
  } else if (action === "project-retry") {
    await refreshProjects();
    return;
  } else if (action === "project-copy" && projectPage?.latest) {
    try {
      const session = projectPage.latest;
      await copyText(
        commandFor(session) || session.title || session.session_id,
      );
      notice = t(commandFor(session) ? "copied" : "projectIdentifierCopied");
    } catch {
      error = t("clipboardError");
    }
  } else if (action === "project-session") {
    projectReaderOrigin = target.id;
    openItem(
      target.dataset.id ?? "",
      target.dataset.position === undefined
        ? undefined
        : Number(target.dataset.position),
      catalog.paged ? target.dataset.note : undefined,
      catalog.paged ? target.dataset.version : undefined,
    );
    document
      .querySelector<HTMLElement>(".project-reader [data-action=close-detail]")
      ?.focus();
    return;
  } else if (action === "origin") {
    view = "sessions";
    clearFilters();
    void fetchSessions({ reset: true });
    openItem(
      target.dataset.id ?? "",
      target.dataset.position === undefined
        ? undefined
        : Number(target.dataset.position),
    );
    return;
  } else if (action === "page-next" || action === "page-previous") {
    closeDetail();
    selected.clear();
    pageOffset = Math.max(0, pageOffset + (action === "page-next" ? 50 : -50));
    await fetchSessions();
  } else if (action === "conversation-retry") {
    await loadConversation(conversation?.offset ?? 0);
  } else if (action === "conversation-page" || action === "context-message") {
    const sessionId = detailId;
    targetMessage =
      action === "context-message"
        ? Number(target.dataset.position)
        : undefined;
    detailTab = "conversation";
    await loadConversation(Number(target.dataset.offset));
    if (
      action === "context-message" &&
      detailId === sessionId &&
      detailTab === "conversation"
    ) {
      (
        root.querySelector<HTMLElement>(
          `article[data-position="${target.dataset.position}"]`,
        ) ?? document.getElementById("tab-conversation")
      )?.focus({ preventScroll: true });
    }
  } else if (action === "note-add") {
    const session =
      activeSession ?? catalog.sessions.find((item) => item.id === detailId);
    if (session) {
      const position = Number(target.dataset.position);
      const page = conversation?.page ?? embeddedConversation(session);
      const message = page.messages[position - page.offset];
      showNote({
        session_id: session.id,
        version: session.version,
        position,
        title: "",
        body: (message?.presentation?.text ?? message?.text ?? "").slice(
          0,
          50000,
        ),
      });
    }
    return;
  } else if (action === "note-edit" || action === "note-export") {
    const note = catalog.notes?.find((item) => item.id === target.dataset.id);
    if (note) {
      if (action === "note-edit") showNote(note);
      else exportNote(note);
    }
    return;
  } else if (action === "cancel-note") {
    noteDraft = undefined;
    root.querySelector<HTMLDialogElement>("#note-dialog")?.close();
    render();
    return;
  } else if (
    action === "copy" ||
    action === "copy-context" ||
    action === "copy-message"
  ) {
    const session =
      activeSession ?? catalog.sessions.find((item) => item.id === detailId);
    if (session) {
      try {
        if (action === "copy-context") {
          const page = conversation?.page ?? embeddedConversation(session);
          await copyText(contextMarkdown(session, page.context, language));
          notice = t("contextCopied");
        } else if (action === "copy-message") {
          const position = Number(target.dataset.position);
          const page = conversation?.page ?? embeddedConversation(session);
          const message = page.messages[position - page.offset];
          if (message) {
            await copyText(message.presentation?.text ?? message.text);
            if (detailId === session.id) copiedMessage = position;
          }
        } else {
          await copyText(
            commandFor(session) || session.title || session.session_id,
          );
          copied = true;
        }
      } catch {
        error = t(action === "copy" ? "copyFailed" : "clipboardError");
      }
    }
  } else if (action === "refresh") {
    busy = true;
    render();
    try {
      await refresh();
      if (!catalog.background_index) notice = t("refreshDone");
      error = "";
    } catch (failure) {
      error = failure instanceof Error ? failure.message : t("requestFailed");
    } finally {
      busy = false;
    }
  }
  render();
});
root.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement;
  if (event.key === "Escape" && target.closest(".conversation-findbar")) {
    event.stopPropagation();
    event.preventDefault();
    closeConversationSearch();
    return;
  }
  if (
    event.key === "Enter" &&
    !event.isComposing &&
    target.id === "conversation-find" &&
    conversationSearch
  ) {
    event.preventDefault();
    const state = conversationSearch;
    if (state.loading) return;
    const next = state.index + (event.shiftKey ? -1 : 1);
    if (state.failure) findInConversation(state.query, state.index);
    else if (state.match && next >= 0 && next < state.match.total)
      findInConversation(state.query, next);
    return;
  }
  if (
    target.getAttribute("role") === "tab" &&
    ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
  ) {
    event.preventDefault();
    const index = sessionTabs.indexOf(detailTab);
    const step = event.key === "ArrowLeft" ? -1 : 1;
    detailTab =
      event.key === "Home"
        ? "conversation"
        : event.key === "End"
          ? "details"
          : sessionTabs[
              (index + step + sessionTabs.length) % sessionTabs.length
            ];
    render();
    document.getElementById(`tab-${detailTab}`)?.focus();
  }
});
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    readingMode &&
    !event.defaultPrevented &&
    !root.querySelector("dialog[open]")
  ) {
    event.preventDefault();
    readingMode = false;
    render();
    root.querySelector<HTMLElement>('[data-action="reading-mode"]')?.focus();
    return;
  }
  if (
    event.key === "Escape" &&
    view === "activity" &&
    detailId &&
    !root.querySelector("dialog[open]")
  ) {
    event.preventDefault();
    closeProjectReader();
    return;
  }
  if (
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isInteractive(event.target instanceof Element ? event.target : null)
  )
    return;
  if (event.key === "/") {
    event.preventDefault();
    document.getElementById("search")?.focus();
  } else if (event.key === "Escape" && detailId) {
    closeDetail();
    render();
  } else if (
    ["j", "k"].includes(event.key) &&
    ["sessions", "memories"].includes(view)
  ) {
    const items = visibleItems();
    if (!items.length) return;
    const index = items.findIndex((item) => item.id === detailId);
    const next = Math.max(
      0,
      Math.min(items.length - 1, index + (event.key === "j" ? 1 : -1)),
    );
    event.preventDefault();
    openItem(items[next].id);
    root
      .querySelector(`[data-open="${CSS.escape(items[next].id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }
});
root.addEventListener(
  "cancel",
  (event) => {
    if (
      event.target instanceof HTMLDialogElement &&
      event.target.id === "diagnostics-dialog"
    ) {
      event.preventDefault();
      closeDiagnostics();
    }
  },
  true,
);
root.addEventListener("submit", (event) => void saveNote(event));
root.addEventListener(
  "cancel",
  (event) => {
    if (
      event.target instanceof HTMLDialogElement &&
      event.target.id === "note-dialog"
    )
      noteDraft = undefined;
  },
  true,
);
async function migrateLegacyReviews(): Promise<boolean> {
  const legacy = Object.entries(readReview(safeStorage)).filter(([id]) =>
    /^[a-z]+:[0-9a-f]{64}$/.test(id),
  );
  const migrationKey = `session-desk:review-migrated:v1:${catalog.workspace_id}`;
  if (!legacy.length || safeStorage.getItem(migrationKey)) return false;
  try {
    for (let offset = 0; offset < legacy.length; offset += 1000) {
      const batch = Object.fromEntries(legacy.slice(offset, offset + 1000));
      await api("/api/reviews", { reviews: batch, migrate: true });
    }
    localStorage.setItem(migrationKey, "true");
    return true;
  } catch {
    return false;
  }
}
async function initialize(): Promise<void> {
  render();
  if (!catalog.paged) {
    if (detailId) {
      activeSession = catalog.sessions[0];
      void loadConversation();
    }
    return;
  }
  try {
    await migrateLegacyReviews();
    await refresh(true);
  } catch (failure) {
    listPending = false;
    showError(failure);
  }
}
void initialize();
