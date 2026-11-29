import test from "node:test";
import assert from "node:assert/strict";
import {
  readReview,
  readPreference,
  filterSessions,
  visibleSelection,
  isInteractive,
  normalizedProjectPath,
  projectContains,
  wikiParts,
} from "../.compiled/state.mjs";
import { activityCalendar, localProject } from "../.compiled/analysis.mjs";
const storage = (value) => ({ getItem: () => value });
test("corrupt and structurally invalid review storage resets safely", () => {
  for (const value of ["{bad", "null", "[]", '"value"'])
    assert.deepEqual(readReview(storage(value)), {});
  assert.deepEqual(
    readReview(storage('{"one":"keep","two":"pending","three":true}')),
    { one: "keep", two: "pending" },
  );
});
test("invalid preferences fall back to the supplied supported default", () => {
  assert.equal(
    readPreference(storage('"fr"'), "language", ["en", "es"], "es"),
    "es",
  );
  assert.equal(
    readPreference(storage('"en"'), "language", ["en", "es"], "es"),
    "en",
  );
});
test("search and filters compose across title, conversation and project", () => {
  const sessions = [
    {
      id: "1",
      provider: "claude",
      title: "Checkout",
      first_message: "",
      project_path: "/work/store",
      messages: [{ text: "race condition" }],
      timestamp: 3,
    },
    {
      id: "2",
      provider: "codex",
      title: "Checkout",
      first_message: "",
      project_path: "/work/docs",
      messages: [],
      timestamp: 4,
    },
  ];
  assert.deepEqual(
    filterSessions(
      sessions,
      {
        query: "race",
        provider: "claude",
        project: "",
        review: "all",
        sort: "updated",
        ascending: false,
      },
      { 1: "keep" },
    ).map((s) => s.id),
    ["1"],
  );
  assert.equal(
    filterSessions(
      sessions,
      {
        query: "",
        provider: "all",
        project: "",
        review: "pending",
        sort: "updated",
        ascending: false,
      },
      { 1: "keep" },
    ).length,
    1,
  );
});
test("filter changes remove invisible selections before bulk actions", () => {
  assert.deepEqual(
    [...visibleSelection(new Set(["1", "2"]), [{ id: "2" }])],
    ["2"],
  );
});
test("keyboard shortcut guards include native and contenteditable controls", () => {
  for (const selector of [
    "INPUT",
    "BUTTON",
    "SELECT",
    "TEXTAREA",
    "A",
    "SUMMARY",
  ])
    assert.equal(
      isInteractive({
        closest: (query) =>
          query.includes(selector.toLowerCase()) ? {} : null,
      }),
      true,
    );
});
test("wikilinks preserve readable aliases and filenames for lookup", () => {
  assert.deepEqual(
    wikiParts("Read [[architecture|the plan]] and [[missing.md]]."),
    [
      { text: "Read " },
      { text: "the plan", target: "architecture" },
      { text: " and " },
      { text: "missing.md", target: "missing.md" },
      { text: "." },
    ],
  );
});
test("memory links resolve inside their project even when filenames repeat", async () => {
  const { resolveMemoryLink } = await import("../.compiled/state.mjs");
  const memories = [
    {
      id: "one",
      name: "Guidelines",
      file_path: "/a/guidelines.md",
      project_path: "/a",
    },
    {
      id: "two",
      name: "Guidelines",
      file_path: "/b/guidelines.md",
      project_path: "/b",
    },
  ];
  assert.equal(resolveMemoryLink(memories, "guidelines.md", "/b")?.id, "two");
  assert.equal(
    resolveMemoryLink(memories, "guidelines", "/missing"),
    undefined,
  );
});
test("memory origins use the same provider and project when native IDs repeat", async () => {
  const { resolveOriginSession } = await import("../.compiled/state.mjs");
  const memory = {
    origin_session_id: "native",
    provider: "claude",
    project_path: "/correct",
  };
  const sessions = [
    {
      id: "wrong-project",
      session_id: "native",
      provider: "claude",
      project_path: "/other",
    },
    {
      id: "wrong-provider",
      session_id: "native",
      provider: "codex",
      project_path: "/correct",
    },
    {
      id: "correct",
      session_id: "native",
      provider: "claude",
      project_path: "/correct",
    },
  ];
  assert.equal(resolveOriginSession(sessions, memory)?.id, "correct");
  assert.equal(
    resolveOriginSession(sessions, { ...memory, project_path: "/missing" }),
    undefined,
  );
});

test("project paths normalize Windows copies and dotted subdirectories", () => {
  assert.equal(
    normalizedProjectPath(String.raw`C:\Repos\App\.`),
    "c:/repos/app",
  );
  assert.equal(
    projectContains(String.raw`C:\Repos\App`, "c:/repos/app/worktrees/fix"),
    true,
  );
  assert.equal(projectContains("/repos/app", "/repos/app-tools"), false);
  assert.equal(projectContains("/repos/app", "/repos/app/../app-tools"), false);
});

test("project charts match the list across midnight and a shortened local day", () => {
  const old = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const boundaries = activityCalendar(new Date(2026, 2, 9, 11), 7);
    assert.equal(boundaries.length, 8);
    assert.ok(
      boundaries.some(
        (start, index) => boundaries[index + 1] - start === 23 * 3600,
      ),
    );
    const date = boundaries[6];
    const sessions = [
      {
        id: "a",
        project_path: "/repo",
        provider: "antigravity",
        timestamp: date,
        messages: [],
        activity_source: "file",
      },
      {
        id: "b",
        project_path: "/repo/sub",
        provider: "antigravity",
        timestamp: date - 1,
        messages: [],
        activity_source: "recorded",
      },
      {
        id: "c",
        project_path: "/repo",
        provider: "codex",
        timestamp: boundaries[7],
        messages: [],
        activity_source: "recorded",
      },
      {
        id: "d",
        project_path: "/repo-tools",
        provider: "claude",
        timestamp: date,
        messages: [],
        activity_source: "file",
      },
    ];
    const page = localProject(sessions, [], "/repo", 0, 0, {
      boundaries,
      day: date,
      provider: "antigravity",
    });
    assert.deepEqual(
      page.activity.days.map(({ count }) => count),
      [0, 0, 0, 0, 0, 1, 1],
    );
    assert.equal(page.activity.total, 2);
    assert.equal(page.activity.file_dates, 1);
    assert.deepEqual(
      page.sessions.items.map(({ id }) => id),
      ["a"],
    );
    assert.equal(page.latest.id, "c");
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
});
