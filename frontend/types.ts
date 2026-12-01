export type Provider = "claude" | "codex" | "antigravity";
export type Review = "keep" | "pending";
export type View = "sessions" | "memories" | "trash" | "activity";
export const sessionTabs = [
  "conversation",
  "resumeContext",
  "details",
] as const;
export type SessionTab = (typeof sessionTabs)[number];
export type Language = "en" | "es";
export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  context_kind?: "skill" | "context";
  loaded_memories?: { name: string; text: string; after: boolean }[];
  presentation?: {
    text: string;
    metadata: {
      kind: "ADDITIONAL_METADATA" | "USER_SETTINGS_CHANGE";
      text: string;
    }[];
  };
}
export interface Session {
  id: string;
  session_id: string;
  provider: Provider;
  title: string;
  first_message: string;
  project_path: string;
  file_path: string;
  branch: string;
  updated_at: string;
  timestamp: number;
  size_bytes: number;
  message_count: number | null;
  prompt_count: number | null;
  messages: ChatMessage[];
  match: string;
  version: string;
  variant?: "cli" | "app" | "ide";
  session_kind?: "guardian_review" | null;
  has_transcript?: boolean;
  activity_source?: "recorded" | "file";
  hit?: {
    position?: number;
    snippet: string;
    field?:
      "title" | "first_message" | "project_path" | "branch" | "session_id";
  } | null;
  review?: Review;
}
export interface Memory {
  id: string;
  provider: Provider;
  name: string;
  description: string;
  memory_type: string;
  origin_session_id: string;
  origin_row_id?: string | null;
  body: string;
  project_path: string;
  file_path: string;
  updated_at: string;
  timestamp: number;
  size_bytes: number;
  version: string;
}
export interface TrashEntry {
  id: string;
  kind: "session" | "memory";
  provider: Provider;
  title: string;
  project_path: string;
  deleted_at: string;
  size_bytes: number;
}
export interface Bootstrap {
  sessions: Session[];
  paged?: boolean;
  workspace_id?: string;
  background_index?: boolean;
  index_revision?: number;
  index_ready?: boolean;
  notes?: Note[];
  memories: Memory[];
  trash: TrashEntry[];
  generated_at: string;
  mode: "local" | "demo" | "static";
  token: string | null;
  warnings: { code: string; message: string; path?: string }[];
}
export interface Filters {
  query: string;
  provider: string;
  project: string;
  review: string;
  sort: "updated" | "title";
  ascending: boolean;
}

export interface SessionPage {
  sessions: Session[];
  total: number;
  catalog_total: number;
  projects: string[];
}
export type IndexProgress =
  | { phase: "idle" | "scan" | "error"; revision?: number }
  | {
      phase: "index";
      completed: number;
      total: number;
      revision?: number;
      available?: number;
    };
export interface ContextMessage {
  position: number;
  text: string;
}
export interface ConversationPage {
  messages: ChatMessage[];
  total: number;
  offset: number;
  context: Partial<Record<ChatMessage["role"], ContextMessage>>;
}
export interface ConversationState {
  id: string;
  version: string;
  page?: ConversationPage;
  loading: boolean;
  failed: boolean;
  offset: number;
}
export interface ConversationMatch {
  total: number;
  position: number | null;
}
export interface ConversationSearch {
  query: string;
  index: number;
  match?: ConversationMatch;
  loading: boolean;
  failure?: "changed" | "unavailable";
}
export interface Note {
  id: string;
  session_id: string;
  position: number;
  title: string;
  body: string;
  updated_at: number;
  source_available: boolean;
  project_path?: string | null;
}
export interface NoteDraft {
  id?: string;
  version?: string;
  session_id: string;
  position: number;
  title: string;
  body: string;
}
export const projectPageSize = 10;
export interface ProjectSummary {
  path: string;
  updated_at: string;
}
export interface ProjectPage<T> {
  items: T[];
  total: number;
}
export type ActivityRange = 7 | 30;
export type ActivityProvider = Provider | "all";

export interface ProjectPeriod {
  boundaries: number[];
  day: number | null;
  provider: ActivityProvider;
}
export interface ProjectActivity {
  days: { start: number; count: number }[];
  providers: Record<Provider, number>;
  file_dates: number;
  total: number;
  selected_day: number | null;
  selected_provider: ActivityProvider;
}
export interface ProjectDetail {
  activity: ProjectActivity | null;
  latest: Session | null;
  readable: Session | null;
  context: ConversationPage["context"];
  sessions: ProjectPage<Session>;
  notes: ProjectPage<Note>;
}

export interface DiagnosticProvider {
  provider: Provider;
  root: string;
  state:
    | "missing"
    | "unreadable"
    | "empty"
    | "unscanned"
    | "no_sessions"
    | "empty_transcripts"
    | "opaque"
    | "indexed";
  readable: number | null;
  metadata_only: number | null;
  empty_transcripts: number | null;
}

export interface DiagnosticsReport {
  server: { running: boolean; managed: boolean; url: string | null };
  index: {
    phase: "unscanned" | "idle" | "scan" | "index" | "error";
    last_completed_at: string | null;
    partial: boolean;
    scoped: boolean;
    completed: number | null;
    total: number | null;
  };
  providers: DiagnosticProvider[];
  warning_count: number | null;
}

export interface DiagnosticsState {
  report?: DiagnosticsReport;
  loading: boolean;
  failed: boolean;
  copyStatus?: "copied" | "failed";
}
