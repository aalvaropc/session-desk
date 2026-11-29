# Session Desk visual system

Session Desk is a reading desk for developer conversations. The overlapping-page
mark, quiet blue selections and ruled surfaces support dense, frequent use.
Titles, conversation text and the next action get the strongest emphasis.

## Foundations

Use bundled IBM Plex Sans at weights 400, 500 and 600, system monospace for
paths and commands, 14px body text and 12px metadata where space is tight. Use
tabular figures for counts and timestamps that are compared side by side.

Light mode uses a near-white ground, a white working surface and blue
`#255cbd` for key actions and selections. Dark mode uses neutral charcoal
surfaces and blue `#8db4ff`. Red signals errors and destructive actions.
Green signals successful operations. Separate surfaces with thin rules or
a single step in tone.

## Workspace

- Desktop uses a 181px navigation rail and a flexible workspace. In **Sessions**,
  a compact catalog sits beside the larger conversation reader. **Reading mode**
  gives the reader the workspace and Escape restores the prior layout.
- In **Activity**, the project index displays both names and paths so people can
  distinguish similarly named projects. The project sheet leads with the latest
  session and its context. It follows with notes, daily activity and a filtered
  session list. The reader returns to the same project, filters and source
  control.
- The activity chart uses one accent, with counts by provider and a daily table
  in the same section. Selected filters have a visible and programmatic pressed
  state. The chart can scroll within its own region on narrow screens.
- The narrow layout opens one pane at a time. On phones the workspace
  navigation moves to the top. Keep wide paths and message text within the
  reading column.

## Interaction and content

Use the existing 1.65px outline icon family and give icon-only actions
accessible names. Keep visible focus, useful disabled states and generous hit
areas. In the reader, arrow keys move between tabs and Home and End move to the
first and last tabs. Restore focus after returning from a message or dialog.

Show message numbers where they help locate a source. Keep provider technical
blocks in a collapsed disclosure beneath the readable request. Highlight a
matching block when search lands on a technical detail. Use a compact set of
counts and controls for activity, with the table providing exact values.
Keep feedback and both language dictionaries consistent with the action labels.
