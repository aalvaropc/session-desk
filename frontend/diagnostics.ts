import { translate, type TextKey } from "./i18n.js";
import type {
  DiagnosticProvider,
  DiagnosticsReport,
  Language,
  Provider,
} from "./types.js";

const providerNames: Record<Provider, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

const providerMessages: Record<DiagnosticProvider["state"], TextKey> = {
  missing: "diagnosticMissing",
  unreadable: "diagnosticUnreadable",
  empty: "diagnosticEmpty",
  unscanned: "diagnosticPending",
  no_sessions: "diagnosticNoSessions",
  empty_transcripts: "diagnosticEmptyFiles",
  opaque: "diagnosticOpaque",
  indexed: "diagnosticIndexed",
};

export function diagnosticSummary(
  report: DiagnosticsReport,
  language: Language,
) {
  const t = (key: TextKey): string => translate(language, key);
  const phases: Record<DiagnosticsReport["index"]["phase"], TextKey> = {
    unscanned: "diagnosticPending",
    idle: "diagnosticReady",
    scan: "scanningHistory",
    index: "indexingHistory",
    error: "indexFailed",
  };
  const format = new Intl.NumberFormat(language);
  const lastScan = report.index.last_completed_at;
  const completed = report.index.completed;
  const total = report.index.total;
  const progress =
    completed == null
      ? ""
      : ` · ${format.format(completed)}${total ? ` / ${format.format(total)}` : ""}`;
  return {
    server: t(
      report.server.managed ? "diagnosticManaged" : "diagnosticForeground",
    ),
    index: t(phases[report.index.phase]) + progress,
    lastScan: lastScan
      ? new Intl.DateTimeFormat(language, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(lastScan))
      : t("diagnosticUnavailable"),
    warningCount:
      report.warning_count === null
        ? t("diagnosticUnavailable")
        : format.format(report.warning_count),
    providers: report.providers.map((provider) => ({
      name: providerNames[provider.provider],
      root: provider.root,
      status: t(providerMessages[provider.state]),
      count:
        provider.readable === null || provider.metadata_only === null
          ? t("diagnosticCountUnavailable")
          : `${format.format(provider.readable)} ${t("diagnosticReadable")} · ${format.format(provider.metadata_only)} ${t("diagnosticMetadataOnly")}${provider.empty_transcripts ? ` · ${format.format(provider.empty_transcripts)} ${t("diagnosticWithoutMessages")}` : ""}`,
    })),
  };
}

export function diagnosticsText(
  report: DiagnosticsReport,
  language: Language,
): string {
  const t = (key: TextKey): string => translate(language, key);
  const summary = diagnosticSummary(report, language);
  return [
    t("diagnostics"),
    summary.server,
    summary.index,
    `${t("diagnosticLastScan")} · ${summary.lastScan}`,
    `${t("diagnosticWarnings")} · ${summary.warningCount}`,
    ...(report.index.partial ? [t("diagnosticPartial")] : []),
    ...(report.index.scoped ? [t("diagnosticScoped")] : []),
    ...summary.providers.flatMap((provider) => [
      "",
      provider.name,
      provider.status,
      provider.count,
    ]),
  ].join("\n");
}
