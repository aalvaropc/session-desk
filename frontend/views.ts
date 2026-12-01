import type {
  Bootstrap,
  ChatMessage,
  ProjectActivity,
  ProjectDetail,
  ProjectSummary,
  ConversationSearch,
  ConversationState,
  DiagnosticsState,
  Filters,
  IndexProgress,
  Language,
  Memory,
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
  basename,
  escapeHTML as esc,
  stale,
  wikiParts,
  resolveMemoryLink,
  resolveOriginSession,
  commandFor,
} from "./state.js";
import { diagnosticSummary } from "./diagnostics.js";
import { icon, type Icon } from "./icons.js";
import { translate, type TextKey } from "./i18n.js";
import { matchesSearch, searchPattern } from "./search.js";
import {
  markedSource,
  searchExcerpt,
  transcriptMarkdown,
} from "./transcript.js";

export interface ViewState {
  catalog: Bootstrap;
  language: Language;
  theme: string;
  reviews: Record<string, Review>;
  view: View;
  filters: Filters;
  age: string;
  selected: Set<string>;
  detailId: string;
  detailTab: SessionTab;
  readingMode: boolean;
  mobileDetail: boolean;
  busy: boolean;
  notice: string;
  error: string;
  copied: boolean;
  copiedMessage?: number;
  activeSession?: Session;
  conversation?: ConversationState;
  conversationSearch?: ConversationSearch;
  targetMessage?: number;
  sessionPage?: SessionPage;
  pageOffset: number;
  listPending: boolean;
  indexProgress: IndexProgress;
  projects: ProjectSummary[];
  projectRoot?: string;
  projectQuery: string;
  projectPage?: ProjectDetail;
  projectOffset: number;
  projectNoteOffset: number;
  projectLoading: boolean;
  projectFailed: boolean;
  noteDraft?: NoteDraft;
  diagnostics?: DiagnosticsState;
  items: (Session | Memory | TrashEntry)[];
}

export function workspaceMarkup(state: ViewState): string {
  const {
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
  } = state;
  const t = (key: TextKey): string => translate(language, key);
  const test = (name: string): string => `data-testid="${name}"`;
  const indexing =
    indexProgress.phase === "scan" || indexProgress.phase === "index";
  const disabled = (): string =>
    busy || indexing || catalog.mode === "static" ? "disabled" : "";
  const filesDisabled = (): string =>
    catalog.background_index && !catalog.index_ready ? "disabled" : disabled();
  const button = (
    action: string,
    label: string,
    glyph?: Icon,
    extra = "",
  ): string =>
    `<button type="button" data-action="${action}" ${extra}>${glyph ? icon(glyph) : ""}<span>${esc(label)}</span></button>`;
  const sessionTitle = (session: Session): string =>
    session.title ||
    session.first_message.split("\n")[0].slice(0, 140) ||
    t("untitled");
  const providerLabel = (provider: string): string =>
    provider === "claude"
      ? "Claude"
      : provider === "codex"
        ? "Codex"
        : "Antigravity";
  const providerBadge = (provider: string): string =>
    `<span class="provider provider-${esc(provider)}"><span class="provider-dot"></span>${providerLabel(provider)}</span>`;
  const isGuardianReview = (session: Session): boolean =>
    session.provider === "codex" && session.session_kind === "guardian_review";
  const guardianLabel = (session: Session): string =>
    isGuardianReview(session)
      ? `<span class="guardian-label">${t("guardianReview")}</span>`
      : "";
  const date = (value: string | number, full = false): string => {
    const parsed = new Date(typeof value === "number" ? value * 1000 : value);
    return Number.isNaN(parsed.getTime())
      ? "—"
      : new Intl.DateTimeFormat(
          language,
          full
            ? { dateStyle: "medium", timeStyle: "short" }
            : { month: "short", day: "numeric" },
        ).format(parsed);
  };
  const bytes = (value: number): string =>
    value >= 1048576
      ? `${(value / 1048576).toFixed(1)} MB`
      : `${Math.max(1, Math.round(value / 1024))} KB`;
  const referenceTime = (): number =>
    Math.max(
      Date.parse(catalog.generated_at) / 1000 || 0,
      ...catalog.memories.map((item) => item.timestamp),
    );
  const isStale = (memory: Memory): boolean => stale(memory, referenceTime());
  function selectOptions(
    values: { value: string; label: string }[],
    current: string,
  ): string {
    return values
      .map(
        (option) =>
          `<option value="${esc(option.value)}" ${current === option.value ? "selected" : ""}>${esc(option.label)}</option>`,
      )
      .join("");
  }
  const counts = {
    sessions: sessionPage?.catalog_total ?? catalog.sessions.length,
    memories: catalog.memories.length + (catalog.notes?.length ?? 0),
    trash: catalog.trash.length,
    activity: projects.length,
  };
  const projectOptions =
    sessionPage?.projects ??
    [
      ...new Set(catalog.sessions.map((session) => session.project_path)),
    ].sort();
  const providerOptions = [
    { value: "all", label: t("allProviders") },
    { value: "claude", label: "Claude" },
    { value: "codex", label: "Codex" },
    { value: "antigravity", label: "Antigravity" },
  ];
  function sidebar(): string {
    return `<aside class="sidebar"><a href="#" class="brand" data-action="home" aria-label="Session Desk">${icon("pages")}<span>Session Desk</span></a><div class="workspace-label">${t("workspace")}</div><nav aria-label="${t("workspace")}">${(["sessions", "activity", "memories", "trash"] as View[]).map((name) => button(`view-${name}`, t(name), name === "sessions" ? "sessions" : name === "memories" ? "memory" : name === "activity" ? "clock" : "trash", `class="nav-item ${view === name ? "active" : ""}" ${test(`nav-${name}`)} ${view === name ? 'aria-current="page"' : ""}`).replace("</button>", `${name === "activity" ? "" : `<span class="nav-count">${counts[name]}</span>`}</button>`)).join("")}</nav><div class="sidebar-bottom"><div class="workspace-mode"><span class="mode-indicator"></span><strong>${t(catalog.mode)}</strong><p>${t(catalog.mode === "demo" ? "demoDescription" : catalog.mode === "local" ? "localDescription" : "staticDescription")}</p></div><div class="preferences"><label class="language-control"><span class="sr-only">${t("language")}</span><select ${test("language-select")} id="language" aria-label="${t("language")}">${selectOptions(
      [
        { value: "en", label: "English" },
        { value: "es", label: "Español" },
      ],
      language,
    )}</select></label>${button("theme", t(theme === "light" ? "dark" : "light"), theme === "light" ? "moon" : "sun", `class="icon-button" ${test("theme-toggle")} aria-label="${t(theme === "light" ? "dark" : "light")}"`)}</div><div class="rail-footer">${icon("shield")}<span>${t("privacy")}</span></div></div></aside>`;
  }
  function toolbar(): string {
    const projects =
      view === "memories"
        ? [...new Set(catalog.memories.map((item) => item.project_path))].sort()
        : projectOptions;
    return `<div class="toolbar"><label class="search-box">${icon("search")}<input id="search" ${test("search")} type="search" maxlength="500" autocomplete="off" placeholder="${t(view === "sessions" ? "searchSessions" : view === "memories" ? "searchMemories" : "searchTrash")}" aria-label="${t("shortcuts")}" ${view === "sessions" ? `title="${esc(t("searchExactHint"))}"` : ""} value="${esc(filters.query)}"><kbd>/</kbd></label>${
      view !== "trash"
        ? `<div class="filters"><label><span class="sr-only">${t("provider")}</span><select id="provider" ${test("provider-filter")} aria-label="${t("provider")}">${selectOptions(
            view === "memories" ? providerOptions.slice(0, 2) : providerOptions,
            filters.provider,
          )}</select></label><label class="project-filter"><span class="sr-only">${t("project")}</span><select id="project" ${test("project-filter")} aria-label="${t("project")}">${selectOptions([{ value: "", label: t("allProjects") }, ...projects.map((path) => ({ value: path, label: basename(path) || t("unknownProject") }))], filters.project)}</select></label><label><span class="sr-only">${t(view === "sessions" ? "review" : "stale")}</span><select id="${view === "sessions" ? "review" : "age"}" ${test(view === "sessions" ? "review-filter" : "stale-filter")} aria-label="${t(view === "sessions" ? "review" : "stale")}">${
            view === "sessions"
              ? selectOptions(
                  [
                    { value: "all", label: t("allReviews") },
                    { value: "pending", label: t("pending") },
                    { value: "keep", label: t("keep") },
                  ],
                  filters.review,
                )
              : selectOptions(
                  [
                    { value: "all", label: t("allMemories") },
                    { value: "stale", label: t("staleOnly") },
                    { value: "fresh", label: t("freshOnly") },
                  ],
                  age,
                )
          }</select></label></div>`
        : ""
    }</div>`;
  }
  const sessionSearch =
    view === "sessions" ? searchPattern(filters.query) : undefined;
  const searchFields = {
    title: "title",
    first_message: "firstMessage",
    project_path: "project",
    branch: "branch",
    session_id: "sessionId",
  } as const;

  function rowPreview(item: Session | Memory): string {
    if (!("session_id" in item))
      return `<span class="row-preview">${esc(item.description)}</span>`;
    let hit = item.hit;
    if (!catalog.paged && sessionSearch) {
      const message = item.messages.find((message) =>
        matchesSearch(message.text, sessionSearch),
      );
      if (message)
        hit = { snippet: searchExcerpt(message.text, sessionSearch) };
      else {
        const fields = Object.keys(
          searchFields,
        ) as (keyof typeof searchFields)[];
        const field = fields.find((field) =>
          matchesSearch(item[field], sessionSearch),
        );
        if (field)
          hit = { field, snippet: searchExcerpt(item[field], sessionSearch) };
      }
    }
    if (!hit)
      return `<span class="row-preview">${esc(item.first_message)}</span>`;
    return `<span class="row-preview row-match">${hit.field ? `<span class="row-match-field">${t(searchFields[hit.field])} · </span>` : ""}${markedSource(hit.snippet, sessionSearch)}</span>`;
  }
  function row(item: Session | Memory): string {
    const session = "session_id" in item;
    const title = session ? sessionTitle(item) : item.name;
    const readOnly = session && item.provider === "antigravity";
    return `<article class="item-row ${detailId === item.id ? "is-open" : ""} ${selected.has(item.id) ? "is-selected" : ""}" data-id="${esc(item.id)}" ${test(session ? "session-row" : "memory-row")}><label class="row-check"><input type="checkbox" data-select="${esc(item.id)}" ${test("row-select")} aria-label="${esc(t("selectItem") + ": " + title)}" ${selected.has(item.id) ? "checked" : ""} ${readOnly || (listPending && session) ? "disabled" : filesDisabled()}></label><button type="button" class="row-open" data-open="${esc(item.id)}" ${test("row-open")} aria-expanded="${detailId === item.id}" aria-controls="detail-panel"><span class="row-top"><span class="row-origin">${providerBadge(item.provider)}${session ? guardianLabel(item) : ""}</span><time datetime="${esc(item.updated_at)}">${date(item.updated_at)}</time></span><span class="row-title">${esc(title)}</span>${rowPreview(item)}<span class="row-bottom"><span class="row-project">${icon("folder")}${esc(basename(item.project_path) || t("unknownProject"))}</span>${session ? `<span class="message-count">${item.has_transcript === false ? t("metadataOnlyLabel") : item.message_count === null ? t("unknownCount") : item.message_count + " " + t("messages")}</span><span class="review-badge ${(reviews[item.id] ?? "pending") === "keep" ? "kept" : ""}">${icon(reviews[item.id] === "keep" ? "check" : "clock")}${t(reviews[item.id] === "keep" ? "keep" : "pending")}</span>` : `<span class="memory-type">${esc(item.memory_type)}</span>${isStale(item) ? `<span class="stale-badge">${t("stale")}</span>` : ""}`}</span></button></article>`;
  }
  function emptyState(filtered: boolean): string {
    return `<div class="empty-state">${icon(view === "sessions" ? "sessions" : view === "memories" ? "memory" : "trash")}<h2>${t(filtered ? "noResults" : "empty")}</h2><p>${t(filtered ? "noResultsDescription" : view === "sessions" ? "emptySessions" : view === "memories" ? "emptyMemories" : "emptyTrash")}</p>${filtered ? button("clear-filters", t("clearFilters"), undefined, 'class="secondary"') : ""}</div>`;
  }
  function pagination(): string {
    if (view !== "sessions" || !sessionPage || sessionPage.total <= 50)
      return "";
    return `<div class="page-controls">${button("page-previous", t("previous"), "back", `class="secondary" ${!pageOffset || listPending ? "disabled" : ""}`)}<span>${pageOffset + 1}–${Math.min(pageOffset + 50, sessionPage.total)} / ${sessionPage.total}</span>${button("page-next", t("next"), "arrow", `class="secondary" ${pageOffset + 50 >= sessionPage.total || listPending ? "disabled" : ""}`)}</div>`;
  }
  function list(items: (Session | Memory | TrashEntry)[]): string {
    const hasFilters = Boolean(
      filters.query ||
      filters.provider !== "all" ||
      filters.project ||
      filters.review !== "all" ||
      age !== "all",
    );
    if (view === "trash")
      return `<section class="trash-list" aria-label="${t("trash")}">${items.length ? (items as TrashEntry[]).map((item) => `<article class="trash-row" data-id="${esc(item.id)}">${icon(item.kind === "session" ? "sessions" : "memory")}<div><h2>${esc(item.title)}</h2><p>${providerLabel(item.provider)}<span>·</span>${esc(basename(item.project_path))}<span>·</span>${t("deleted")} ${date(item.deleted_at)}</p></div>${button("restore", t("restore"), "refresh", `${test("restore-item")} data-id="${esc(item.id)}" class="secondary" ${filesDisabled()}`)}</article>`).join("") : emptyState(hasFilters)}</section>`;
    const selectable = items.filter(
      (item) => item.provider !== "antigravity",
    ).length;
    return `<section class="item-list" aria-label="${t(view)}"><div class="list-heading"><label class="select-all"><input type="checkbox" ${test("select-all")} id="select-all" aria-label="${t("selectAll")}" ${selectable && selected.size === selectable ? "checked" : ""} ${!selectable || (view === "sessions" && listPending) ? "disabled" : filesDisabled()}></label><span>${view === "sessions" && listPending ? t("loadingSessions") : `${sessionPage && view === "sessions" ? sessionPage.total : items.length} ${t("visible")}`}</span><div class="sort-controls">${button("sort-title", t("title"), undefined, `class="sort-button ${filters.sort === "title" ? "current" : ""}" aria-label="${t("title")}, ${t(filters.ascending ? "ascending" : "descending")}"`)}${button("sort-updated", t("updated"), "sort", `class="sort-button ${filters.sort === "updated" ? "current" : ""}" ${test("sort-updated")} aria-label="${t("updated")}, ${t(filters.ascending ? "ascending" : "descending")}"`)}</div></div><div class="list-scroll">${view === "sessions" && listPending ? "" : items.length ? (items as (Session | Memory)[]).map(row).join("") : emptyState(hasFilters)}</div>${pagination()}<div class="list-footer">${icon("check")}<span>${t("selectToManage")}</span></div></section>`;
  }
  function metadata(items: [TextKey, string][]): string {
    return `<dl class="metadata">${items.map(([key, value]) => `<div><dt>${t(key)}</dt><dd>${esc(value || "—")}</dd></div>`).join("")}</dl>`;
  }
  const sessionVariant = (session: Session): string =>
    session.variant
      ? { cli: "CLI", app: "App", ide: "IDE" }[session.variant]
      : "";
  function messageMarkup(message: ChatMessage, active: boolean): string {
    const presentation = message.presentation;
    const pattern = active
      ? searchPattern(conversationSearch?.query ?? filters.query)
      : undefined;
    const text = presentation?.text ?? message.text;
    const markdown = transcriptMarkdown(text, pattern);
    const body = `<div class="message-text">${markdown}</div>`;
    const matches = (value: string): boolean =>
      !!pattern && matchesSearch(value, pattern);
    const sourceHit = !!pattern && !markdown.includes("<mark>");
    const original = () =>
      `<pre class="message-source-text">${markedSource(message.text, pattern)}</pre>`;
    if (!presentation) {
      return (
        body +
        (sourceHit
          ? `<details class="message-source" open><summary>${t("originalMessage")}</summary>${original()}</details>`
          : "")
      );
    }
    const providerHit = sourceHit && !matches(presentation.text);
    const showOriginal =
      sourceHit && !presentation.metadata.some(({ text }) => matches(text));
    return `${body}
      <details class="message-source" ${providerHit || showOriginal ? "open" : ""}>
        <summary>${t(presentation.metadata.length ? "providerMetadata" : "originalMessage")}</summary>
        ${presentation.metadata
          .map(
            (block) =>
              `<div class="message-metadata"><strong>${t(block.kind === "USER_SETTINGS_CHANGE" ? "settingsChange" : "additionalMetadata")}</strong>
            <pre class="message-source-text">${markedSource(block.text, pattern)}</pre></div>`,
          )
          .join("")}
        ${presentation.metadata.length ? `<details ${showOriginal ? "open" : ""}><summary>${t("originalMessage")}</summary>${original()}</details>` : original()}
      </details>`;
  }
  function conversationFindbar(): string {
    const state = conversationSearch;
    if (!state) return "";
    const result = state.match;
    const status = state.loading
      ? t("conversationFindLoading")
      : state.failure
        ? t(
            state.failure === "changed"
              ? "conversationFindChanged"
              : "conversationFindFailed",
          )
        : result?.total
          ? `${(state.index + 1).toLocaleString(language)} / ${result.total.toLocaleString(language)}`
          : result
            ? t("conversationFindEmpty")
            : "";
    const control = (
      direction: "previous" | "next",
      unavailable: boolean,
    ): string => {
      const label = t(
        direction === "previous"
          ? "conversationFindPrevious"
          : "conversationFindNext",
      );
      return button(
        `conversation-find-${direction}`,
        label,
        direction === "previous" ? "back" : "arrow",
        `class="icon-button" title="${esc(label)}" aria-disabled="${unavailable}"`,
      );
    };
    return `<div class="conversation-findbar" role="search" aria-label="${t("conversationFind")}">
      <label class="search-box">${icon("search")}<input id="conversation-find" type="search" maxlength="500" autocomplete="off" value="${esc(state.query)}" aria-label="${t("conversationFind")}" placeholder="${t("conversationFind")}"></label>
      <div class="conversation-find-controls">
        ${control("previous", state.loading || !!state.failure || !result?.total || !state.index)}
        ${control("next", state.loading || !!state.failure || !result?.total || state.index + 1 >= result.total)}
        ${button("conversation-find-close", t("conversationFindClose"), "close", `class="icon-button" title="${t("conversationFindClose")}"`)}
      </div>
      <span class="conversation-find-status" role="status" ${test("conversation-match-count")}>${status}</span>
      ${catalog.mode === "static" ? `<small>${t("conversationFindPreview")}</small>` : ""}
    </div>`;
  }
  function loadedContext(
    key: string,
    label: TextKey,
    name: string,
    body: string,
    match = "",
    position?: number,
  ): string {
    return `<details class="loaded-context" data-context-key="${esc(key)}" data-context-match="${esc(match)}" ${match ? "open" : ""}>
      <summary data-context-summary="${esc(key)}">${position === undefined ? "" : `<span class="message-number">#${position + 1}</span>`}<strong>${t(label)}</strong>${name ? ` <span class="loaded-context-name">${esc(name)}</span>` : ""}</summary>
      <div class="loaded-context-body">${body}</div>
    </details>`;
  }
  function conversationMarkup(session: Session): string {
    if (session.has_transcript === false)
      return `<p class="muted">${t("metadataOnly")}</p>`;
    const page = conversation?.page;
    const messages = page?.messages ?? session.messages;
    const offset = page?.offset ?? 0;
    const preview = catalog.mode === "static" || (!page && messages.length > 0);
    const status = conversation?.loading
      ? `<p class="muted" role="status">${t("loadingConversation")}</p>`
      : conversation?.failed
        ? `<div class="notice error" role="alert">${t("conversationError")}${button("conversation-retry", t("retry"), "refresh", 'class="secondary"')}</div>`
        : "";
    const markup = messages
      .map((message, index) => {
        const position = offset + index;
        const active = position === targetMessage;
        const didCopy = copiedMessage === position;
        const copyLabel = t(didCopy ? "messageCopied" : "copyMessage");
        const noteLabel = t("addNote");
        const key = `${session.id}/${session.version}/${position}`;
        const actions = `<div class="message-actions">${catalog.mode !== "static" ? button("note-add", noteLabel, "memory", `class="icon-button" title="${esc(noteLabel)}" data-position="${position}" ${disabled()}`) : ""}${button("copy-message", copyLabel, didCopy ? "check" : "copy", `class="icon-button" title="${esc(copyLabel)}" data-position="${position}"`)}</div>`;
        const body = messageMarkup(message, active);
        const context = message.context_kind;
        const skill = context === "skill";
        const name = skill
          ? basename(
              message.text
                .split("\n", 1)[0]
                .slice("Base directory for this skill: ".length)
                .trim(),
            )
          : "";
        const match = active
          ? (conversationSearch?.query ?? filters.query)
          : "";
        const memories = (after: boolean): string =>
          (message.loaded_memories ?? [])
            .map((memory, ordinal) =>
              memory.after === after
                ? `<div class="loaded-memory">${loadedContext(
                    `${key}/${ordinal}`,
                    "loadedMemory",
                    memory.name,
                    `<div class="message-text">${transcriptMarkdown(memory.text)}</div>`,
                  )} </div>`
                : "",
            )
            .join("");
        return `${memories(false)}<article class="message message-${context ? "loaded" : message.role}${active ? " message-hit" : ""}" data-position="${position}" tabindex="-1">
          ${
            context
              ? loadedContext(
                  key,
                  skill ? "loadedSkill" : "loadedContext",
                  name,
                  body,
                  match,
                  position,
                ) + actions
              : `<header><span class="message-number">#${position + 1}</span><strong>${message.role === "user" ? t(isGuardianReview(session) ? "guardianReviewContext" : "you") : providerLabel(session.provider)}</strong>${actions}</header>${body}`
          }
        </article>${memories(true)}`;
      })
      .join("");
    const navigation =
      catalog.paged && page && page.total > 40
        ? `<div class="page-controls">${button("conversation-page", t("previous"), "back", `class="secondary" data-offset="${Math.max(0, offset - 40)}" ${!offset ? "disabled" : ""}`)}<span>${offset + 1}–${offset + messages.length} / ${page.total}</span>${button("conversation-page", t("next"), "arrow", `class="secondary" data-offset="${offset + 40}" ${offset + messages.length >= page.total ? "disabled" : ""}`)}</div>`
        : "";
    return (
      status +
      (preview ? `<p class="muted">${t("previewConversation")}</p>` : "") +
      (markup || (status ? "" : `<p class="muted">${t("noMessages")}</p>`)) +
      navigation
    );
  }
  function sessionContext(): string {
    const context = conversation?.page?.context;
    if (!context?.user && !context?.assistant) {
      const message = conversation?.loading
        ? "loadingConversation"
        : conversation?.failed
          ? "conversationError"
          : "contextUnavailable";
      return `<p class="muted" role="status">${t(message)}</p>`;
    }
    return `<div class="session-context">${button("copy-context", t("copyContext"), "copy", 'class="secondary"')}${(
      ["user", "assistant"] as const
    )
      .map((role) => {
        const message = context[role];
        if (!message) return "";
        return `<section><h3>${t(role === "user" ? "lastRequest" : "lastReply")}</h3><p>${esc(message.text.length > 600 ? message.text.slice(0, 600) + "…" : message.text)}</p>${button("context-message", t("openMessage"), "arrow", `class="text-button" data-position="${message.position}" data-offset="${Math.floor(message.position / 40) * 40}"`)}</section>`;
      })
      .join("")}</div>`;
  }
  function sessionDetails(session: Session, count: number | null): string {
    const number = (value: number | null): string =>
      value == null ? "" : value.toLocaleString(language);
    const source = session.activity_source;
    return `<div class="session-details">
      <section><h3>${t("conversation")}</h3>${metadata([
        ["messageTotal", number(count)],
        ["prompts", number(session.prompt_count)],
        ["lastActivity", date(session.updated_at, true)],
        ...(source
          ? [
              [
                "activityDateSource",
                t(source === "file" ? "dateFromFile" : "recordedActivity"),
              ] as [TextKey, string],
            ]
          : []),
      ])}</section>
      <section><h3>${t("sessionSource")}</h3>${metadata([
        ["provider", providerLabel(session.provider)],
        ...(session.variant
          ? [["variant", sessionVariant(session)] as [TextKey, string]]
          : []),
        ["project", session.project_path],
        ["branch", session.branch],
        ["sessionId", session.session_id],
        ["file", session.file_path],
        ["size", bytes(session.size_bytes)],
      ])}</section>
    </div>`;
  }
  function sessionDetail(session: Session): string {
    const command = commandFor(session);
    const count =
      session.has_transcript === false
        ? null
        : conversation?.page && catalog.paged
          ? conversation.page.total
          : session.message_count;
    const content = {
      conversation: () => conversationMarkup(session),
      resumeContext: sessionContext,
      details: () => sessionDetails(session, count),
    }[detailTab]();
    const modeLabel = t(readingMode ? "exitReadingMode" : "readingMode");
    const titleTag = readingMode ? "h1" : "h2";
    const kept = reviews[session.id] === "keep";
    const hint = t(
      command
        ? "commandHint"
        : session.variant === "app"
          ? "appResumeHint"
          : "ideResumeHint",
    );
    return `<header class="session-header">
      <div class="session-heading">
        <div class="session-location">${providerBadge(session.provider)}${guardianLabel(session)}${session.variant ? `<span class="session-variant">${sessionVariant(session)}</span>` : ""}<span class="session-project">${icon("folder")}${esc(basename(session.project_path) || t("unknownProject"))}</span>${session.branch ? `<span class="session-branch">${icon("branch")}${esc(session.branch)}</span>` : ""}</div>
        <div class="session-header-actions">${view === "activity" ? button("close-detail", t("projectReaderBack"), "back", 'class="project-reader-back text-button"') : button("close-detail", t("backList"), "back", 'class="mobile-back text-button"')}${button("reading-mode", modeLabel, readingMode ? "contract" : "expand", `class="text-button reading-toggle" ${readingMode ? 'aria-keyshortcuts="Escape"' : ""}`)}${button("close-detail", t("closeDetail"), "close", `class="icon-button close-detail" title="${t("closeDetail")}"`)}</div>
        <${titleTag} title="${esc(sessionTitle(session))}">${esc(sessionTitle(session))}</${titleTag}>
        ${isGuardianReview(session) ? `<p class="guardian-description">${t("guardianReviewDescription")}</p>` : ""}
      </div>
      <div class="session-resume">
        ${command ? `<span class="session-command" title="${esc(hint + "\n" + command)}">${icon("terminal")}<code>${esc(command)}</code></span>` : `<p>${hint}</p>`}
        ${button("copy", t(copied ? "copied" : command ? "copyCommand" : "copyTitleId"), copied ? "check" : "copy", `class="secondary" ${test("copy-command")}`)}
      </div>
    </header>
    <div class="session-tabbar"><div class="detail-tabs" role="tablist" aria-label="${t("session")}">${sessionTabs
      .map((tab) =>
        button(
          `tab-${tab}`,
          t(tab),
          undefined,
          `role="tab" id="tab-${tab}" aria-selected="${detailTab === tab}" aria-controls="tab-content" tabindex="${detailTab === tab ? 0 : -1}" class="${detailTab === tab ? "active" : ""}"`,
        ),
      )
      .join(
        "",
      )}</div><div class="session-tab-actions">${session.has_transcript === false ? `<span class="session-message-count">${t("metadataOnlyLabel")}</span>` : count == null ? "" : `<span class="session-message-count">${count.toLocaleString(language)} ${t("messages")}</span>`}${detailTab === "conversation" && session.has_transcript !== false ? button("conversation-find-open", t("conversationFind"), "search", `class="icon-button" id="conversation-find-toggle" aria-expanded="${!!conversationSearch}" title="${t("conversationFind")}"`) : ""}</div></div>
    ${detailTab === "conversation" && session.has_transcript !== false ? conversationFindbar() : ""}
    <div class="detail-content session-content" id="tab-content" role="tabpanel" aria-labelledby="tab-${detailTab}" tabindex="0"><div class="session-reading-column">${content}</div></div>
    <div class="review-bar"><span>${t(session.provider === "antigravity" ? "antigravityReadOnly" : "review")}</span><div>
      ${button("review-keep", t("keep"), "check", `class="review-button ${kept ? "active" : ""}" ${test("review-keep")} aria-pressed="${kept}" aria-label="${t("markKeep")}" ${disabled()}`)}
      ${button("review-pending", t("pending"), "clock", `class="review-button ${!kept ? "active" : ""}" ${test("review-pending")} aria-pressed="${!kept}" aria-label="${t("markPending")}" ${disabled()}`)}
    </div></div>`;
  }
  function memoryDetail(memory: Memory): string {
    const origin =
      memory.origin_row_id ??
      resolveOriginSession(catalog.sessions, memory)?.id;
    const body = wikiParts(memory.body)
      .map((part) => {
        if (!part.target) return esc(part.text);
        const linked = resolveMemoryLink(
          catalog.memories,
          part.target,
          memory.project_path,
        );
        return linked
          ? `<button class="wiki-link" data-memory="${esc(linked.id)}" title="${t("linkedMemory")}">${esc(part.text)}</button>`
          : `<span class="broken-link" title="${t("brokenLink")}" data-testid="broken-link">${esc(part.text)} ${icon("link")}<span class="sr-only"> (${t("brokenLink")})</span></span>`;
      })
      .join("");
    return `<div class="detail-title">${providerBadge(memory.provider)}<h2>${esc(memory.name)}</h2><p class="memory-description">${esc(memory.description)}</p><div class="detail-meta"><span>${icon("folder")}${esc(basename(memory.project_path))}</span><span>${esc(memory.memory_type)}</span>${isStale(memory) ? `<span class="stale-badge">${t("stale")}</span>` : ""}</div></div><div class="memory-origin"><span>${icon("link")}${t("origin")}</span>${origin ? button("origin", t("openOrigin"), "arrow", `data-id="${esc(origin)}" class="text-button" ${test("open-origin")}`) : `<p>${t("missingOrigin")}</p>`}</div><div class="detail-content memory-content"><div class="memory-body">${body}</div>${metadata(
      [
        ["file", memory.file_path],
        ["modified", date(memory.updated_at, true)],
        ["size", bytes(memory.size_bytes)],
      ],
    )}</div>`;
  }
  function detail(): string {
    const item =
      view === "sessions" || view === "activity"
        ? (activeSession ??
          catalog.sessions.find((session) => session.id === detailId))
        : catalog.memories.find((memory) => memory.id === detailId);
    const content = item
      ? "session_id" in item
        ? sessionDetail(item)
        : `<div class="detail-topline">${button("close-detail", t("backList"), "back", 'class="mobile-back text-button"')}<span class="detail-section-label">${t("memory")}</span>${button("close-detail", t("closeDetail"), "close", `class="icon-button close-detail" aria-label="${t("closeDetail")}"`)}</div>${memoryDetail(item)}`
      : `<div class="detail-placeholder">${icon("pages")}<h2>${t(view === "sessions" ? "detailPrompt" : "memoryPrompt")}</h2><p>${t(view === "sessions" ? "detailDescription" : "memoryDescription")}</p></div>`;
    return `<aside class="detail-panel ${item ? "has-detail" : ""}" id="detail-panel" ${test("detail-panel")} aria-label="${t("details")}">${content}</aside>`;
  }
  function projectSessionButton(
    session: Session,
    label: string,
    key: string,
    position?: number,
    noteId?: string,
  ): string {
    return button(
      "project-session",
      label,
      "arrow",
      `class="text-button" id="project-${esc(key)}" data-id="${esc(session.id)}"${position === undefined ? "" : ` data-position="${position}" data-version="${esc(session.version)}"`}${noteId ? ` data-note="${esc(noteId)}"` : ""}`,
    );
  }
  function projectPager(action: string, offset: number, total: number): string {
    if (total <= projectPageSize) return "";
    return `<div class="page-controls">
      ${button(action, t("previous"), "back", `class="secondary" data-offset="${Math.max(0, offset - projectPageSize)}" ${offset === 0 || projectLoading ? "disabled" : ""}`)}
      <span>${offset + 1}–${Math.min(offset + projectPageSize, total)} / ${total}</span>
      ${button(action, t("next"), "arrow", `class="secondary" data-offset="${offset + projectPageSize}" ${offset + projectPageSize >= total || projectLoading ? "disabled" : ""}`)}
    </div>`;
  }
  function projectLatest(session: Session, page: ProjectDetail): string {
    const { user, assistant } = page.context;
    const unanswered =
      user !== undefined && (!assistant || user.position > assistant.position);
    const command = commandFor(session);
    return `<section class="project-latest" aria-labelledby="project-latest">
      <h3 id="project-latest">${t("projectLatest")}</h3>
      <h4>${esc(sessionTitle(session))}</h4>
      <div class="project-session-meta">${providerBadge(session.provider)}${session.variant ? `<span>${sessionVariant(session)}</span>` : ""}
        <time datetime="${esc(session.updated_at)}">${date(session.updated_at, true)}</time>
        <span>${t(session.activity_source === "recorded" ? "recordedActivity" : "dateFromFile")}</span>
        ${session.branch ? `<span>${icon("branch")}${esc(session.branch)}</span>` : ""}
      </div>
      ${!catalog.paged && (user || assistant) ? `<p class="muted">${t("previewConversation")}</p>` : ""}
      ${unanswered && catalog.mode !== "static" ? `<p class="muted">${t("projectUnanswered")}</p>` : ""}
      <div class="project-excerpts">${(["user", "assistant"] as const)
        .map((role) => {
          const message = page.context[role];
          if (!message) return "";
          const label = t(
            role === "user"
              ? "lastRequest"
              : unanswered
                ? "projectPreviousReply"
                : "lastReply",
          );
          return `<article><div><h5>${label}</h5>${projectSessionButton(session, t("openMessage"), role, message.position)}</div><p>${esc(message.text)}</p></article>`;
        })
        .join("")}</div>
      ${session.has_transcript === false ? `<p class="muted">${t("metadataOnly")}</p>` : !user && !assistant ? `<p class="muted">${t("contextUnavailable")}</p>` : ""}
      <div class="project-resume">
        <div><span>${t("project")}</span><code>${esc(session.project_path || t("unknownProject"))}</code>
        ${command ? `<code>${esc(command)}</code>` : session.variant ? `<p>${t(session.variant === "app" ? "appResumeHint" : "ideResumeHint")}</p>` : ""}</div>
        ${button("project-copy", t(command ? "copyCommand" : "copyTitleId"), "copy", 'class="secondary"')}
      </div>
      <div class="project-reader-links">${projectSessionButton(session, t("projectOpenSession"), "latest")}${page.readable ? projectSessionButton(page.readable, t("projectOpenReadable"), "readable") : ""}</div>
    </section>`;
  }
  function projectActivityMarkup(activity: ProjectActivity): string {
    const format = new Intl.NumberFormat(language);
    const tick = new Intl.DateTimeFormat(language, { day: "numeric" });
    const max = Math.max(1, ...activity.days.map((day) => day.count));
    const days = activity.days.length;
    const interval = `${date(activity.days[0].start)} – ${date(activity.days[days - 1].start)}`;
    const dayButtons = activity.days
      .map(({ start, count }) => {
        const label = `${date(start)} · ${format.format(count)} ${t("conversations")}`;
        return `<button type="button" id="activity-day-${start}" data-action="activity-day" data-day="${start}" aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${activity.selected_day === start}" ${count === 0 ? "disabled" : ""}>
        <span class="activity-bar-slot" aria-hidden="true"><progress class="activity-bar" max="${max}" value="${count}"></progress></span>
        <span aria-hidden="true">${tick.format(start * 1000)}</span>
      </button>`;
      })
      .join("");
    const totals = (["claude", "codex", "antigravity"] as const)
      .map(
        (provider) =>
          `<button type="button" id="activity-provider-${provider}" class="secondary" data-action="activity-provider" data-provider="${provider}" aria-pressed="${activity.selected_provider === provider}" ${activity.providers[provider] === 0 ? "disabled" : ""}>
        ${providerBadge(provider)}<strong>${format.format(activity.providers[provider])}</strong>
      </button>`,
      )
      .join("");
    return `<section class="project-activity" aria-labelledby="activity-metric">
      <div class="activity-controls">
        <h3 id="activity-metric">${t("activityMetric")}</h3>
        <div class="activity-filters" role="group" aria-label="${t("activityRange")}">${(
          [7, 30] as const
        )
          .map((range) =>
            button(
              "activity-range",
              t(range === 7 ? "days7" : "days30"),
              undefined,
              `class="secondary" id="activity-range-${range}" data-range="${range}" aria-pressed="${days === range}"`,
            ),
          )
          .join("")}</div>
      </div>
      <p class="activity-summary"><span>${interval}</span><span><strong>${format.format(activity.total)}</strong> ${t("conversations")}</span>
        <span>${format.format(activity.file_dates)} ${t("activityFileDates")}</span></p>
      <div class="activity-days" data-range="${days}" role="group" aria-label="${t("activityMetric")}">${dayButtons}</div>
      <div class="activity-controls activity-controls-secondary">
        ${button("activity-day", t("activityAllDays"), undefined, `class="secondary" id="activity-all-days" aria-pressed="${activity.selected_day === null}"`)}
        <div class="activity-filters" role="group" aria-label="${t("provider")}">
          ${button("activity-provider", t("allProviders"), undefined, `class="secondary" id="activity-all-providers" data-provider="all" aria-pressed="${activity.selected_provider === "all"}"`)}
          ${totals}
        </div>
      </div>
      <details id="project-activity-values">
        <summary>${t("activityDataTable")}</summary>
        <table aria-label="${t("activityMetric")}">
          <thead><tr><th scope="col">${t("activityDate")}</th><th scope="col">${t("projectRecent")}</th></tr></thead>
          <tbody>${activity.days
            .map(
              ({ start, count }) =>
                `<tr><th scope="row">${date(start)}</th><td>${format.format(count)}</td></tr>`,
            )
            .join("")}</tbody>
        </table>
      </details>
    </section>`;
  }
  function activityMarkup(): string {
    if (detailId)
      return `<div class="work-area project-reader">${activeSession ? detail() : `<div class="project-scroll" role="status">${button("close-detail", t("projectReaderBack"), "back", 'class="text-button"')}<p>${t("loadingConversation")}</p></div>`}</div>`;
    const status = projectFailed
      ? `<div class="notice error">${t("projectLoadFailed")}${button("project-retry", t("retry"), "refresh", 'class="secondary"')}</div>`
      : projectLoading
        ? `<p role="status" class="muted">${t("projectLoading")}</p>`
        : "";
    if (projectRoot === undefined) {
      const query = projectQuery.trim().toLocaleLowerCase();
      const visible = projects.filter(({ path }) =>
        (path || t("unknownProject")).toLocaleLowerCase().includes(query),
      );
      return `<div class="toolbar"><label class="search-box">${icon("search")}<input type="search" id="project-search" aria-label="${t("projectSearch")}" placeholder="${t("projectSearch")}" value="${esc(projectQuery)}"></label></div>
        <section class="project-scroll project-index" data-stage="index" aria-label="${t("projects")}">${status}
        ${visible
          .map(
            (
              { path, updated_at },
              index,
            ) => `<button type="button" id="project-entry-${index}" class="project-entry" data-action="project-open" data-id="${esc(path)}">
          ${icon("folder")}<span><strong>${esc(basename(path) || t("unknownProject"))}</strong>${path ? `<small>${esc(path)}</small>` : ""}</span>
          ${updated_at ? `<time datetime="${esc(updated_at)}">${date(updated_at)}</time>` : ""}${icon("arrow")}</button>`,
          )
          .join("")}
        ${!visible.length && !status ? `<p class="muted">${t(query ? "projectEmpty" : "noActivity")}</p>` : ""}</section>`;
    }
    const page = projectPage;
    return `<section class="project-scroll project-sheet" data-stage="detail" aria-labelledby="project-title">
      <header>${button("project-index", t("projectBack"), "back", 'class="text-button project-index-back"')}<h2 id="project-title" tabindex="-1">${esc(basename(projectRoot) || t("unknownProject"))}</h2>${projectRoot ? `<code>${esc(projectRoot)}</code>` : ""}</header>
      ${status}
      ${
        page
          ? `${page.latest ? projectLatest(page.latest, page) : `<p class="muted">${t("projectNoSessions")}</p>`}
      <section aria-labelledby="project-notes-page-heading"><h3 id="project-notes-page-heading" tabindex="-1">${t("notes")}</h3>
        ${
          page.notes.items.length
            ? `<ul class="project-rows">${page.notes.items
                .map(
                  (
                    note,
                  ) => `<li><div><strong>${esc(note.title)}</strong><p>${esc(note.body)}</p></div>
          ${note.source_available ? button("project-session", t("openMessage"), "arrow", `class="text-button" id="project-note-${esc(note.id)}" data-id="${esc(note.session_id)}" data-position="${note.position}" data-note="${esc(note.id)}"`) : `<span class="muted">${t("sourceUnavailable")}</span>`}</li>`,
                )
                .join("")}</ul>`
            : `<p class="muted">${t("projectNoNotes")}</p>`
        }
        ${projectPager("project-notes-page", projectNoteOffset, page.notes.total)}
      </section>
      ${page.activity ? projectActivityMarkup(page.activity) : ""}
      <section aria-labelledby="project-sessions-page-heading"><h3 id="project-sessions-page-heading" tabindex="-1">${t("projectRecent")} <span class="muted" aria-live="polite">${page.sessions.total.toLocaleString(language)}</span></h3>
        ${page.sessions.items.length ? "" : `<p class="muted">${t(page.activity ? "activityNoSessions" : "projectNoSessions")}</p>`}
        <ul class="project-rows">${page.sessions.items
          .map(
            (
              session,
            ) => `<li><div>${projectSessionButton(session, sessionTitle(session), `row-${session.id}`)}
          ${session.branch || session.project_path !== projectRoot ? `<p>${esc(session.project_path !== projectRoot ? session.project_path : session.branch)}</p>` : ""}</div>
          <div class="project-session-meta">${providerBadge(session.provider)}<time datetime="${esc(session.updated_at)}">${date(session.updated_at)}</time></div></li>`,
          )
          .join("")}</ul>
        ${projectPager("project-sessions-page", projectOffset, page.sessions.total)}
      </section>`
          : ""
      }</section>`;
  }
  function notesMarkup(): string {
    const query = filters.query.trim().toLocaleLowerCase();
    const notes =
      catalog.notes?.filter(
        (note) =>
          !query ||
          `${note.title} ${note.body}`.toLocaleLowerCase().includes(query),
      ) ?? [];
    if (!notes.length) return "";
    return `<section class="analysis-groups" aria-label="${t("notes")}"><h2>${t("notes")}</h2>${notes.map((note) => `<article class="analysis-group note"><h3>${esc(note.title)}</h3><p>${esc(note.body)}</p><div>${note.source_available ? button("origin", t("openMessage"), "arrow", `data-id="${esc(note.session_id)}" data-position="${note.position}" class="text-button"`) : `<span class="muted">${t("sourceUnavailable")}</span>`}${button("note-edit", t("editNote"), undefined, `data-id="${esc(note.id)}" class="secondary" ${disabled()}`)}${button("note-export", t("exportNote"), undefined, `data-id="${esc(note.id)}" class="secondary"`)}</div></article>`).join("")}</section>`;
  }
  function noteDialog(): string {
    if (!noteDraft) return "";
    return `<dialog id="note-dialog" class="note-dialog" aria-labelledby="note-heading"><form id="note-form"><h2 id="note-heading">${t(noteDraft.id ? "editNote" : "addNote")}</h2><label>${t("title")}<input name="title" maxlength="200" required autofocus value="${esc(noteDraft.title)}"></label><label>${t("noteBody")}<textarea name="body" rows="6" maxlength="50000" required>${esc(noteDraft.body)}</textarea></label><p role="alert" class="muted"></p><div class="dialog-actions">${button("cancel-note", t("cancel"), undefined, 'class="secondary"')}<button class="primary" type="submit">${t("save")}</button></div></form></dialog>`;
  }
  function diagnosticsDialog(): string {
    if (!diagnostics) return "";
    const report = diagnostics.report;
    const summary = report ? diagnosticSummary(report, language) : undefined;
    return `<dialog id="diagnostics-dialog" aria-labelledby="diagnostics-title">
      <header><h2 id="diagnostics-title">${t("diagnostics")}</h2>${button("diagnostics-close", t("diagnosticClose"), "close", 'class="icon-button"')}</header>
      ${diagnostics.loading ? `<p role="status">${t("diagnosticLoading")}</p>` : ""}
      ${diagnostics.failed ? `<p role="alert">${t("diagnosticLoadFailed")}</p>` : ""}
      ${
        summary && report
          ? `<div class="diagnostic-status">
        <strong>${esc(summary.server)}</strong><code>${esc(report.server.url ?? "")}</code>
        <p>${esc(summary.index)}</p>
        <p>${t("diagnosticLastScan")} · ${esc(summary.lastScan)}</p>
        <p>${t("diagnosticWarnings")} · ${esc(summary.warningCount)}</p>
        ${report.index.partial ? `<p>${t("diagnosticPartial")}</p>` : ""}
        ${report.index.scoped ? `<p>${t("diagnosticScoped")}</p>` : ""}
      </div><ul class="diagnostic-providers">${summary.providers
        .map(
          (item) => `<li>
        <strong>${esc(item.name)}</strong><code>${esc(item.root)}</code>
        <p>${esc(item.status)}</p><p>${esc(item.count)}</p>
      </li>`,
        )
        .join("")}</ul>`
          : ""
      }
      <p role="status" class="diagnostic-feedback">${diagnostics.copyStatus === "copied" ? t("diagnosticCopied") : diagnostics.copyStatus === "failed" ? t("clipboardError") : ""}</p>
      <div class="dialog-actions">
        ${button("diagnostics-refresh", t("diagnosticRefresh"), "refresh", `class="secondary" aria-disabled="${diagnostics.loading}"`)}
        ${button("diagnostics-copy", t("diagnosticCopy"), "copy", `class="primary" ${report ? "" : "disabled"}`)}
      </div>
    </dialog>`;
  }
  const indexStatus =
    indexProgress.phase === "scan"
      ? t("scanningHistory")
      : indexProgress.phase === "index"
        ? `${t("indexingHistory")} · ${indexProgress.completed.toLocaleString(language)}${indexProgress.total ? ` / ${indexProgress.total.toLocaleString(language)}` : ""}${indexProgress.available ? ` · ${indexProgress.available.toLocaleString(language)} ${t("sessionsAvailable")}` : ""}`
        : "";
  const descriptions = {
    sessions: "sessionsDescription",
    memories: "memoriesDescription",
    trash: "trashDescription",
    activity: "activityDescription",
  } as const;
  const layout =
    view === "activity"
      ? activityMarkup()
      : `${toolbar()}${selected.size ? `<div class="bulk-bar"><strong>${selected.size} ${t("selected")}</strong>${button("clear-selection", t("clearSelection"), undefined, 'class="text-button"')}${button("trash", t("moveTrash"), "trash", `class="danger-button" ${test("trash-selected")} ${filesDisabled()}`)}</div>` : ""}<div class="work-area ${view === "trash" ? "trash-area" : ""}">${list(items)}${view !== "trash" ? detail() : ""}</div>${view === "memories" ? notesMarkup() : ""}`;
  return `${sidebar()}<main class="workspace ${view === "sessions" || (view === "activity" && detailId) ? "sessions-workspace" : ""} ${readingMode && detailId ? "reader-expanded" : ""} ${mobileDetail ? "mobile-detail" : ""} ${view === "memories" && catalog.notes?.length ? "has-notes" : ""}"><header class="page-header"><div><h1>${t(view)}</h1><p>${t(descriptions[view])}</p></div><div class="header-actions">${catalog.mode === "local" ? button("refresh", t("refresh"), "refresh", `class="secondary" ${test("refresh")} ${busy || indexStatus ? "disabled" : ""}`) + button("diagnostics-open", t("diagnostics"), "search", `class="secondary" title="${t("diagnostics")}" aria-haspopup="dialog" ${test("diagnostics-open")}`) : ""}<span class="private-label">${icon("shield")}${t("privacy")}</span></div></header><div class="summary-strip"><span><strong>${counts[view]}</strong> ${t(view === "activity" ? "projects" : view === "sessions" ? "conversations" : view === "memories" ? "memoryCount" : "trashCount")}</span>${view === "sessions" ? `<span><strong>${projectOptions.length}</strong> ${t("projects")}</span><span class="summary-providers">Claude Code <span>·</span> Codex <span>·</span> Antigravity</span>` : ""}<span class="snapshot-date">${t("generated")} ${date(catalog.generated_at)}</span></div>${catalog.mode === "demo" ? `<div class="demo-banner"><span>${icon("terminal")}${t("demoBanner")}</span>${button("reset", t("resetDemo"), "refresh", `class="text-button" ${test("reset-demo")}`)}</div>` : catalog.mode === "static" ? `<div class="static-banner">${icon("shield")}${t("readOnly")}</div>` : ""}${error ? `<div class="notice error" role="alert"><span>${esc(error)}</span>${button("dismiss-error", t("dismiss"), "close", 'class="icon-button"')}</div>` : ""}${notice ? `<div class="notice success" role="status"><span>${esc(notice)}</span>${button("dismiss-notice", t("dismiss"), "close", 'class="icon-button"')}</div>` : ""}${indexProgress.phase === "error" ? `<p class="notice error" role="alert">${t("indexFailed")}</p>` : ""}${indexStatus ? `<p class="notice" role="status" data-testid="index-progress">${esc(indexStatus)}</p>` : ""}${catalog.warnings.length ? `<details class="warnings"><summary>${t("warnings")} (${catalog.warnings.length})</summary>${catalog.warnings.map((warning) => `<p>${esc(warning.message)}${warning.path ? `<code>${esc(warning.path)}</code>` : ""}</p>`).join("")}</details>` : ""}${layout}</main>${noteDialog()}${diagnosticsDialog()}<dialog id="trash-dialog" aria-labelledby="dialog-title"><form method="dialog"><div class="dialog-icon">${icon("trash")}</div><h2 id="dialog-title">${t("confirmTitle")}</h2><p>${selected.size} ${t("selected")}. ${t("confirmDescription")}</p><div class="dialog-actions"><button class="secondary" value="cancel" autofocus>${t("cancel")}</button><button type="button" data-action="confirm-trash" class="danger-button" ${test("confirm-trash")}>${t("confirmTrash")}</button></div></form></dialog>`;
}
