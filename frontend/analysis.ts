import type {
  ActivityRange,
  ContextMessage,
  ConversationPage,
  Note,
  ProjectActivity,
  ProjectDetail,
  ProjectPeriod,
  ProjectSummary,
  Session,
} from "./types.js";
import { projectPageSize } from "./types.js";
import { normalizedProjectPath, projectContains } from "./state.js";
import { translate, type TextKey } from "./i18n.js";

export function embeddedConversation(session: Session): ConversationPage {
  const messages = session.messages;
  const context: ConversationPage["context"] = {};
  messages.forEach((message, position) => {
    if (message.context_kind) return;
    context[message.role] = {
      text: message.presentation?.text ?? message.text,
      position,
    };
  });
  return { messages, total: messages.length, offset: 0, context };
}

export function contextMarkdown(
  session: Session,
  context: Partial<Record<"user" | "assistant", ContextMessage>>,
  language: "en" | "es",
): string {
  const t = (key: TextKey): string => translate(language, key);
  const fields = [
    session.project_path && `- ${t("project")}: ${session.project_path}`,
    session.branch && `- ${t("branch")}: ${session.branch}`,
  ].filter(Boolean);
  const sections = [
    context.user && `## ${t("lastRequest")}\n\n${context.user.text}`,
    context.assistant && `## ${t("lastReply")}\n\n${context.assistant.text}`,
  ].filter(Boolean);
  return (
    [
      `# ${session.title || session.first_message || session.session_id}`,
      fields.join("\n"),
      ...sections,
    ]
      .filter(Boolean)
      .join("\n\n") + "\n"
  );
}

const compareSessions = (a: Session, b: Session): number =>
  b.timestamp - a.timestamp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const projectMatches = (root: string, path: string): boolean =>
  root ? projectContains(root, path) : !path;

export function localProjects(
  sessions: Session[],
  notes: Note[],
): ProjectSummary[] {
  const roots = new Map<string, string | null>(
    sessions.map((session) => [
      normalizedProjectPath(session.project_path),
      null,
    ]),
  );
  for (const note of notes) {
    const path = normalizedProjectPath(note.project_path ?? "");
    if (path && !roots.has(path)) roots.set(path, null);
  }
  for (const session of [...sessions].sort(compareSessions)) {
    const path = normalizedProjectPath(session.project_path);
    if (!roots.get(path)) roots.set(path, session.updated_at);
    let parent = path;
    while (parent.includes("/")) {
      parent = parent.slice(0, parent.lastIndexOf("/"));
      const root = /^[a-z]:$/i.test(parent) ? parent + "/" : parent || "/";
      if (roots.has(root) && !roots.get(root) && projectContains(root, path))
        roots.set(root, session.updated_at);
    }
  }
  return [...roots]
    .map(([path, updated_at]) => ({ path, updated_at: updated_at ?? "" }))
    .sort(
      (a, b) =>
        (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0),
    );
}

export function activityCalendar(
  reference: Date,
  days: ActivityRange,
): number[] {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  const first = reference.getDate() - days + 1;
  return Array.from(
    { length: days + 1 },
    (_, index) => new Date(year, month, first + index).getTime() / 1000,
  );
}

function summarizeProject(rows: Session[], period: ProjectPeriod) {
  const days = period.boundaries
    .slice(0, -1)
    .map((start) => ({ start, count: 0 }));
  const activity: ProjectActivity = {
    days,
    providers: { claude: 0, codex: 0, antigravity: 0 },
    file_dates: 0,
    total: 0,
    selected_day: period.day,
    selected_provider: period.provider,
  };
  const sessions = rows.filter((session) => {
    const index = days.findIndex(
      (day, index) =>
        day.start <= session.timestamp &&
        session.timestamp < period.boundaries[index + 1],
    );
    if (index < 0) return false;
    const day = days[index];
    day.count++;
    activity.total++;
    activity.providers[session.provider]++;
    if (session.activity_source !== "recorded") activity.file_dates++;
    return (
      (period.day === null || day.start === period.day) &&
      (period.provider === "all" || session.provider === period.provider)
    );
  });
  return { activity, sessions };
}

export function localProject(
  sessions: Session[],
  notes: Note[],
  root: string,
  offset: number,
  noteOffset: number,
  period: ProjectPeriod,
): ProjectDetail {
  const rows = sessions
    .filter((session) => projectMatches(root, session.project_path))
    .sort(compareSessions);
  const latest = rows[0] ?? null;
  const context = latest ? embeddedConversation(latest).context : {};
  for (const item of Object.values(context)) {
    if (item && item.text.length > 600)
      item.text = item.text.slice(0, 600) + "…";
  }
  const byId = new Map(rows.map((item) => [item.id, item]));
  const projectNotes = notes
    .filter(
      (note) =>
        root &&
        projectMatches(
          root,
          note.project_path ?? byId.get(note.session_id)?.project_path ?? "",
        ),
    )
    .sort((a, b) => b.updated_at - a.updated_at || a.id.localeCompare(b.id));
  const { activity, sessions: matching } = summarizeProject(rows, period);
  return {
    activity,
    latest,
    readable:
      latest?.has_transcript === false
        ? (rows.find(
            (session) =>
              session.has_transcript !== false && session.messages.length,
          ) ?? null)
        : null,
    context,
    sessions: {
      items: matching.slice(offset, offset + projectPageSize),
      total: matching.length,
    },
    notes: {
      items: projectNotes
        .slice(noteOffset, noteOffset + projectPageSize)
        .map((note) => ({
          ...note,
          body:
            note.body.length > 240 ? note.body.slice(0, 240) + "…" : note.body,
          source_available: note.source_available && byId.has(note.session_id),
        })),
      total: projectNotes.length,
    },
  };
}

export function noteMarkdown(note: Note): string {
  return `# ${note.title.replace(/\s+/g, " ")}\n\n${note.body}\n\nSource: ${note.session_id} / message ${note.position + 1}\n`;
}
