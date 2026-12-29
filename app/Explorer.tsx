"use client";

import { useEffect, useRef, useState } from "react";
import { resolveCurrentNotebookId } from "@/lib/notebookBar";
import {
  syncDataLoaderFeature,
  hotkeysCoreFeature,
  type TreeState,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import { RowMenu } from "./RowMenu";
import { NotebookBookIcon } from "./NotebookBookIcon";
import {
  NEW_QUICK_QUESTION_NAME,
  builtInLast,
  isQuickQuestionsNotebook,
  NEW_NOTEBOOK_FROM_THIS,
  followUpRowId,
  followUpRowName,
} from "@/lib/quickQuestions";
import { DiscussionIcon } from "./DiscussionIcon";
import { RenameDialog, type RenameTarget } from "./RenameDialog";
import { DeleteDialog, type DeleteTarget } from "./DeleteDialog";
import {
  AddDiscussionDialog,
  type AddDiscussionTarget,
} from "./AddDiscussionDialog";
import type { ActivityRollup } from "@/lib/activityRollup";
import { formatRollupTotal } from "@/lib/formatActivity";
import { downloadDiscussionExport } from "@/lib/downloadDiscussionExport";
import { saveOrShareFile } from "@/lib/saveOrShareFile";

// Phase D's real notebook tree — ports the core behavior of pact-mac's
// Explorer.tsx (reviewed in full per 3.13 development-plan §3.13; the
// 340-line version, not the older 279-line one also found on disk) rather
// than redesigning: per-notebook expand/collapse, discussions nested
// underneath, selecting a discussion drives the active discussionId, and
// the notebook containing the active discussion auto-expands so a
// restored selection is never hidden behind a collapsed row. Deliberately
// not ported: export/import, the isSystem lock icon and hardcoded
// tutorial/drafts notebook IDs (3.13 decision 3's access-rights model
// replaces that, not yet built), persisted expand/collapse state (3.13
// decision 4, deferred — session-only is correct for now), and the inline
// "+ New Discussion" row (NotebookCreator already covers creation).
//
// Follow-up to 220474c: the hand-rolled "▼"/"▶" text-triangle link was
// unusable for real evaluation — no real tree control, no keyboard nav,
// no visual hierarchy. Rather than hand-build a real one, this uses
// @headless-tree (core + react bindings) — evaluated against
// react-arborist (pulls in redux + react-dnd, unneeded weight for a
// drag-free 2-level tree), react-accessible-treeview (its own README
// opens with "SEEKING NEW MAINTAINERS" — not actually well-maintained
// despite download counts), and react-complex-tree (headless-tree is
// that library's own official successor, from the same author). Chosen
// for: zero runtime dependencies, genuinely headless (no imposed CSS —
// this project has no CSS framework), and active development. Its
// "beta" label is a real caveat, worth noting, but beta-and-actively-
// developed beat stable-but-orphaned here. Delete controls' visual
// treatment is still explicitly out of scope for this task.

interface Notebook {
  id: string;
  name: string | null;
  // Task U31g: the built-in Quick questions notebook (lib/quickQuestions).
  is_system?: boolean | null;
  category?: string | null;
}

interface Discussion {
  id: string;
  notebook_id: string;
  name: string | null;
}

type TreeNodeData =
  | { kind: "root" }
  | { kind: "notebook"; notebookId: string; name: string; builtIn: boolean }
  | {
      kind: "discussion";
      discussionId: string;
      notebookId: string;
      name: string;
      // Task U31g: a quick question (in the built-in notebook).
      quick: boolean;
      // Task U31k (12-D17): how many follow-ups it holds (its turns after
      // the first); each is an indented row under it.
      followUps: number;
    }
  | {
      // Task U31k (12-D17): a follow-up of a quick question, as an
      // indented row under the quick question's row.
      kind: "follow-up";
      discussionId: string;
      notebookId: string;
      turnId: string;
      name: string;
    }
  | { kind: "empty-placeholder" };

// Task U31k: one turn of a quick question (GET /api/quick-questions).
interface QuickTurn {
  id: string;
  discussion_id: string;
  prompt_text: string | null;
}

// Task U31g (design part 12): the built-in Quick questions notebook is
// made, if missing, before the tree's first load in this page, so that
// load already shows it -- no second load, which would race with
// everything a first load does. Once per page; a failure is retried on
// the next load.
let quickQuestionsEnsured: Promise<void> | null = null;
function ensureQuickQuestions(): Promise<void> {
  quickQuestionsEnsured ??= fetch("/api/quick-questions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "ensure" }),
  }).then(
    (response) => {
      if (!response.ok) quickQuestionsEnsured = null;
    },
    () => {
      quickQuestionsEnsured = null;
    },
  );
  return quickQuestionsEnsured;
}

function fetchNotebooks(): Promise<Notebook[]> {
  return ensureQuickQuestions()
    .then(() => fetch("/api/notebooks"))
    .then((response) => response.json());
}

function fetchDiscussions(): Promise<Discussion[]> {
  return fetch("/api/discussions").then((response) => response.json());
}

// Task U31k. Null when the turns could not be read: then no quick question
// is hidden as empty and none shows follow-up rows, rather than every one
// vanishing.
function fetchQuickTurns(): Promise<QuickTurn[] | null> {
  return fetch("/api/quick-questions")
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { turns?: QuickTurn[] } | null) =>
      Array.isArray(body?.turns) ? body.turns : null,
    )
    .catch(() => null);
}

const ROOT_ID = "__explorer_root__";

// Session-only expand/collapse persistence: survives a same-tab reload
// (this bug's actual bar — it didn't even do that before) without
// reaching for the database or surviving across tabs/devices, which
// stays out of scope per 3.13 decision 4. sessionStorage rather than
// localStorage specifically because it's scoped to the one tab/session.
const EXPANDED_ITEMS_STORAGE_KEY = "pact:explorer:expandedItems";

function readPersistedExpandedItems(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(EXPANDED_ITEMS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function persistExpandedItems(expandedItems: string[]) {
  try {
    window.sessionStorage.setItem(
      EXPANDED_ITEMS_STORAGE_KEY,
      JSON.stringify(expandedItems),
    );
  } catch {
    // Best-effort — a full session store or disabled storage shouldn't
    // break the tree itself, just the persistence of its state.
  }
}

// Task U31c: see the tree's hotkeys below.
function focusIsOnRow(): boolean {
  return document.activeElement?.getAttribute("role") === "treeitem";
}

export function Explorer({
  activeDiscussionId,
  selectedNotebookId,
  onSelect,
  onNotebookSelected,
  onNotebookDeleted,
  onDiscussionDeleted,
  onDiscussionRenamed,
  onNotebookRenamed,
  onDiscussionCreated,
  isRunning,
  refetchToken,
  onOpenItemGone,
  onNotebookCountChange,
  chosenNotebookId,
  onNotebooksChange,
  onNewQuickQuestion,
  quickBusy,
  onCopyToNotebook,
  onNewNotebookFromQuick,
  onSelectFollowUp,
  onFirstLoad,
}: {
  activeDiscussionId: string | null;
  // The notebook NotebookCreator's "Add a discussion to this notebook"
  // currently targets (Workspace's own state, driven by whichever
  // notebook/discussion the user actually clicked) -- rendered here only
  // to give that selection a visible indicator in the tree itself, which
  // it previously had none of.
  selectedNotebookId: string | null;
  // notebookId is the discussion's own parent -- selecting a discussion
  // also selects the notebook it lives in, so "Add a discussion to this
  // notebook" targets the right one even if the user never separately
  // clicked the notebook row itself.
  onSelect: (discussionId: string, notebookId: string) => void;
  onNotebookSelected: (notebookId: string) => void;
  onNotebookDeleted: (
    notebookId: string,
    deletedDiscussionIds: string[],
    // Task U31l (12-D6): what is left, in the orders /api/notebooks and
    // /api/discussions give, so the next notebook follows the start rule.
    remaining?: { notebooks: Notebook[]; discussions: Discussion[] },
  ) => void;
  onDiscussionDeleted: (discussionId: string) => void;
  // Task 54. The header shows the active discussion's name, so a
  // discussion rename has to reach it; nothing outside this tree renders
  // a notebook's name (but see onNotebookRenamed, Task 95).
  onDiscussionRenamed: (discussionId: string, name: string) => void;
  // Task 95. A notebook rename still changes only this tree, but the
  // work area has to hear of it: like any action here, it clears the
  // "deleted in another tab" notice.
  onNotebookRenamed: (notebookId: string) => void;
  // Task 60. Adding a discussion moved into the row menu, so Explorer
  // now needs the same callback NotebookCreator used to own -- it
  // selects the new discussion and refetches the tree.
  onDiscussionCreated: (discussionId: string) => void;
  // Task 63. The same `loading` the Run button and ComposerHeader's
  // status dot already use. Not for rendering here -- purely so the
  // per-notebook rollups refetch when a run FINISHES, which is the one
  // moment they change and the one moment nothing told this tree.
  isRunning: boolean;
  refetchToken: number;
  // Task 84. Called when a reload of the tree no longer contains what the
  // work area shows: the open discussion, or -- with no discussion open --
  // the selected notebook. Usually deleted in another tab or window.
  onOpenItemGone: (kind: "discussion" | "notebook") => void;
  // Task 91. How many notebooks the tree holds, after each load; the
  // work area's hint for no discussion open depends on it.
  onNotebookCountChange: (count: number) => void;
  // Task U31a (redesign prototype). The notebook last chosen in the
  // Notebook bar (area 10), or by opening one of its discussions, or by
  // making it. The Explorer (area 1) shows only the current notebook's
  // row (2) and its discussion rows (3); which one is current is decided
  // here, from this tree's own data (resolveCurrentNotebookId), so the
  // tree never shows a frame of all notebooks first.
  chosenNotebookId: string | null;
  // Task U31a. After each load or local change: every notebook, for the
  // Notebook bar, and which one is current.
  onNotebooksChange: (
    notebooks: Notebook[],
    currentNotebookId: string | null,
  ) => void;
  // Task U31g (part 12): start a new quick question, and "Copy to
  // notebook…" from a quick question's menu (3.1).
  onNewQuickQuestion: () => void;
  // A new quick question is being made: its button is off meanwhile.
  quickBusy: boolean;
  onCopyToNotebook: (discussionId: string, name: string) => void;
  // Task U31k (12-D12): "New notebook from this" in a quick question's
  // menu; and a follow-up's row chosen (12-D17), which opens its quick
  // question at that follow-up.
  onNewNotebookFromQuick: (discussionId: string) => void;
  onSelectFollowUp: (
    discussionId: string,
    notebookId: string,
    turnId: string,
  ) => void;
  // Task U31j (12-D6): once, after the first successful load, every
  // notebook and discussion, so the work area can pick where to start.
  onFirstLoad?: (notebooks: Notebook[], discussions: Discussion[]) => void;
}) {
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [discussions, setDiscussions] = useState<Discussion[]>([]);
  const [quickTurns, setQuickTurns] = useState<QuickTurn[] | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  // Task 60. Which notebook the "Add discussion" dialog is open for.
  const [addTarget, setAddTarget] = useState<AddDiscussionTarget | null>(null);
  // Task 55c. Per-notebook rollups, keyed by notebook id. Fetched in one
  // request rather than one per row, and re-fetched on the same token
  // the tree itself uses -- a rollup is derived from discussions and
  // runs, so it is stale exactly when the tree is.
  const [notebookRollups, setNotebookRollups] = useState<
    Record<string, ActivityRollup>
  >({});
  // Which discussion (at most one -- execution_locks is keyed by user_id,
  // one lock per user, not per discussion) the signed-in user currently
  // has running, regardless of which discussion is active in Workspace --
  // a run left executing after switching away from it previously looked
  // identical to an idle discussion in this tree. Polled rather than tied
  // to refetchToken: a run starting/finishing doesn't bump that token
  // today, and adding that wiring through Workspace/useDiscussionExecution
  // would be a bigger change than this fix calls for.
  const [executingDiscussionId, setExecutingDiscussionId] = useState<
    string | null
  >(null);

  // Task 74. Bumped each time the user comes back to this page after
  // leaving it, so the tree refetches below. Task 63's isRunning only
  // sees runs in THIS tab: a run finished in another tab or window left
  // this tree stale until a reload (Task 55b keeps the rollups computed
  // per tab rather than synced). Coming back is when a stale tree would
  // be seen, so that is when it is refreshed.
  //
  // "Coming back" is either the tab becoming visible again (switching
  // tabs, un-minimising) or the window getting focus back (another
  // window or app was in front -- two windows side by side never hide
  // either one). A tab switch fires both, so a return counts only after
  // the page was actually left (`away`): one refetch per return, and
  // nothing at all while the user stays on the page. No polling.
  const [returnToken, setReturnToken] = useState(0);

  // Task 84. Counts completed loads of the tree, so the check below runs
  // once per load -- the normal one, task 63's after a run, task 74's on
  // coming back -- and never against the empty lists before the first
  // load has arrived.
  const [treeLoadVersion, setTreeLoadVersion] = useState(0);
  useEffect(() => {
    let away = false;
    function leave() {
      away = true;
    }
    function back() {
      if (!away) return;
      away = false;
      setReturnToken((token) => token + 1);
    }
    function onVisibilityChange() {
      if (document.visibilityState === "hidden") leave();
      else back();
    }
    window.addEventListener("blur", leave);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  // Task U31h. Which load the "still there?" check below may trust. Each
  // load is numbered as it starts; a selection made in this tab (a
  // notebook or discussion just created, a row picked) remembers the
  // newest number at that moment. A load numbered no higher was sent
  // before the selection existed, so it cannot say the selection is gone.
  // Seen once in CI: the tree's first load, sent just before New Notebook
  // created a notebook, arrived in the same render as "created" -- too
  // late to be cancelled by the refetch, so the check saw the new notebook
  // selected and missing from the old list, and said it was deleted in
  // another tab. Declared before the load effect, so a selection and the
  // refetch it starts in one render number that refetch as later.
  const loadSeqRef = useRef(0);
  const appliedLoadSeqRef = useRef(0);
  const selectionSeqRef = useRef(0);
  useEffect(() => {
    selectionSeqRef.current = loadSeqRef.current;
  }, [selectedNotebookId, activeDiscussionId]);

  useEffect(() => {
    let cancelled = false;
    const seq = ++loadSeqRef.current;

    Promise.all([fetchNotebooks(), fetchDiscussions(), fetchQuickTurns()]).then(
      ([notebooksBody, discussionsBody, quickTurnsBody]) => {
        if (!cancelled) {
          appliedLoadSeqRef.current = seq;
          setNotebooks(notebooksBody);
          setDiscussions(discussionsBody);
          setQuickTurns(quickTurnsBody);
          setTreeLoadVersion((v) => v + 1);
        }
      },
    );

    // Rollups are display-only: a failure here must leave the tree
    // working, so this neither blocks the fetch above nor surfaces an
    // error. A row simply shows no timing rather than the tree
    // refusing to render.
    fetch("/api/activity-rollups")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { notebooks?: Record<string, ActivityRollup> } | null) => {
        if (!cancelled && body?.notebooks) setNotebookRollups(body.notebooks);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // isRunning as well as refetchToken, and this is task 63's actual
    // fix. refetchToken bumps when the tree's STRUCTURE changes --
    // create, delete, import -- and a completed run changes none of
    // that. So the rollups were fetched once at page load and never
    // again: run three prompts and the tree still reported whatever
    // was true before you started, which for a fresh notebook is
    // "No runs yet".
    //
    // Reported as "rename breaks the rollup", and the rename was
    // innocent -- verified by rolling up the same notebook either side
    // of a PATCH and getting identical numbers. Renaming just drew the
    // eye to a row that had been stale since load.
    //
    // ComposerHeader already keyed its own rollup on isRunning for
    // exactly this reason (task 55c); the tree was left behind.
    //
    // returnToken (task 74): the same refetch when the user comes back
    // from another tab or window, where a run may have finished.
  }, [refetchToken, isRunning, returnToken]);

  // Task U31a. The current notebook (see chosenNotebookId above). Before
  // the first load there are no notebooks, so it is null and the tree is
  // empty anyway.
  // Task U31g: the built-in Quick questions notebook last here, so with
  // nothing chosen yet the first notebook is still one of the user's own.
  const currentNotebookId = resolveCurrentNotebookId(
    (Array.isArray(notebooks) ? builtInLast(notebooks) : []).map((n) => n.id),
    chosenNotebookId,
    discussions.find((d) => d.id === activeDiscussionId)?.notebook_id ?? null,
  );
  useEffect(() => {
    if (treeLoadVersion === 0 || !Array.isArray(notebooks)) return;
    onNotebooksChange(notebooks, currentNotebookId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebooks, treeLoadVersion, currentNotebookId]);

  // Task U31j (12-D6): the first load decides where pact-web starts.
  const firstLoadReported = useRef(false);
  useEffect(() => {
    if (treeLoadVersion === 0 || firstLoadReported.current) return;
    if (!Array.isArray(notebooks) || !Array.isArray(discussions)) return;
    firstLoadReported.current = true;
    onFirstLoad?.(notebooks, discussions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeLoadVersion]);

  // Task 91. After each load (and a local change), tell the work area how
  // many notebooks there are. Not before the first load: until then the
  // count is unknown, and the work area shows no hint.
  useEffect(() => {
    if (treeLoadVersion === 0 || !Array.isArray(notebooks)) return;
    // Task U31g: the built-in notebook is not one the user made.
    onNotebookCountChange(
      notebooks.filter((n) => !isQuickQuestionsNotebook(n)).length,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebooks, treeLoadVersion]);

  // Task 84. After each load: is what the work area shows still there?
  // Reuses the load above; no request of its own. Reads the current
  // props at that moment. A discussion created in this tab cannot be
  // reported missing by an older, in-flight load: creating one bumps
  // refetchToken, which cancels that load before it is applied.
  useEffect(() => {
    if (treeLoadVersion === 0) return;
    // A failed load (an error body, not a list) says nothing about what
    // exists, so it never counts as a deletion.
    if (!Array.isArray(discussions) || !Array.isArray(notebooks)) return;
    // A load sent before the current selection was made says nothing
    // about it (Task U31h, above); the refetch that selection started
    // will check.
    if (appliedLoadSeqRef.current <= selectionSeqRef.current) return;
    if (activeDiscussionId) {
      if (!discussions.some((d) => d.id === activeDiscussionId)) {
        onOpenItemGone("discussion");
      }
    } else if (
      selectedNotebookId &&
      !notebooks.some((n) => n.id === selectedNotebookId)
    ) {
      onOpenItemGone("notebook");
    }
    // Only a completed load triggers this check; a selection change on
    // its own is always to something the tree has just shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeLoadVersion]);

  // 3s poll: frequent enough that "still running" feels live without
  // hammering the DB for what's ultimately a single small row read,
  // scoped to the caller's own lock by RLS. Runs independently of
  // refetchToken/mount-only effects above -- this needs to keep noticing
  // a run finish even while nothing else about the tree changes.
  useEffect(() => {
    let cancelled = false;
    function poll() {
      fetch("/api/execution-locks")
        .then((response) => response.json())
        .then((body: { discussionId: string | null }) => {
          if (!cancelled) setExecutingDiscussionId(body.discussionId);
        })
        .catch(() => {
          // Best-effort -- a failed poll just leaves the last-known
          // state on screen until the next tick succeeds.
        });
    }
    poll();
    const interval = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Task 68: opens the in-app DeleteDialog instead of window.confirm.
  //
  // The count is computed BEFORE the dialog so the message can state the
  // blast radius (Task 61). "and all its discussions" was true but vague:
  // deleting a notebook with eleven discussions and one with none read
  // identically, and the number is the part that makes someone stop and
  // think.
  //
  // Counted from the tree's own loaded state, the same source
  // deleteNotebook below uses for deletedDiscussionIds. That can lag a
  // discussion added in another tab, so this is an honest indication of
  // scale rather than a guarantee -- the server deletes whatever is
  // actually there, via ON DELETE CASCADE.
  function handleDeleteNotebook(notebookId: string, name: string) {
    setDeleteError(null);
    setDeleteTarget({
      kind: "notebook",
      id: notebookId,
      name,
      discussionCount: discussions.filter((d) => d.notebook_id === notebookId)
        .length,
    });
  }

  async function deleteNotebook(notebookId: string, name: string) {
    const deletedDiscussionIds = discussions
      .filter((d) => d.notebook_id === notebookId)
      .map((d) => d.id);
    const response = await fetch(`/api/notebooks?id=${notebookId}`, {
      method: "DELETE",
    });

    if (response.ok) {
      setDeleteTarget(null);
      onNotebookDeleted(notebookId, deletedDiscussionIds, {
        notebooks: (Array.isArray(notebooks) ? notebooks : []).filter(
          (n) => n.id !== notebookId,
        ),
        discussions: discussions.filter((d) => d.notebook_id !== notebookId),
      });
      return null;
    }
    if (response.status === 409) {
      return `"${name}" can't be deleted right now — a discussion in it is actively executing. Try again once that finishes.`;
    }
    return `Failed to delete "${name}".`;
  }

  // Downloads the notebook as a .pact file -- a plain JSON file (ported
  // from pact-mac's export format, unsigned, minus desktop-only xmState)
  // that importNotebook() can turn back into a fully independent notebook
  // instance. The file itself is fetched and blobbed client-side rather
  // than navigated to directly, matching every other action in this
  // component being a fetch() call.
  // Task 54. Returns an error message for the dialog to show, or null
  // on success -- the dialog stays open and keeps what was typed when
  // the server rejects it, rather than closing and losing the edit.
  //
  // On success the row is updated in local state rather than by
  // refetching the whole tree: a refetch would rebuild every item and
  // collapse nothing visibly but cost a round trip to change one
  // string. The name is taken from the server's response, not from
  // what was typed, so the tree shows what was actually stored (the
  // route trims).
  async function handleRename(
    target: RenameTarget,
    newName: string,
  ): Promise<string | null> {
    const endpoint =
      target.kind === "notebook" ? "/api/notebooks" : "/api/discussions";
    let body: { name?: string | null; error?: string };
    try {
      const response = await fetch(`${endpoint}?id=${target.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: newName }),
      });
      body = await response.json();
      if (!response.ok) {
        return body.error || `Failed to rename "${target.name}".`;
      }
    } catch {
      return `Failed to rename "${target.name}" — please try again.`;
    }

    const stored = body.name ?? newName;
    if (target.kind === "notebook") {
      setNotebooks((current) =>
        current.map((notebook) =>
          notebook.id === target.id ? { ...notebook, name: stored } : notebook,
        ),
      );
      onNotebookRenamed(target.id);
    } else {
      setDiscussions((current) =>
        current.map((discussion) =>
          discussion.id === target.id
            ? { ...discussion, name: stored }
            : discussion,
        ),
      );
      // The header renders the active discussion's name from its own
      // state (useDiscussionExecution loads it with the discussion), so
      // renaming the one that's open has to reach it -- otherwise the
      // tree and the header disagree until the next switch.
      onDiscussionRenamed(target.id, stored);
    }
    setRenameTarget(null);
    return null;
  }

  async function handleExportNotebook(notebookId: string, name: string) {
    setExportError(null);
    const response = await fetch(`/api/notebooks/export?id=${notebookId}`);
    if (!response.ok) {
      setExportError(`Failed to export "${name}".`);
      return;
    }
    const pactExport = await response.json();
    // Same sanitization concern as any user-provided string ending up in
    // a filename -- strip anything that isn't safe across filesystems,
    // collapse the rest to single hyphens.
    const safeName = name
      .replace(/[^a-zA-Z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const file = new File(
      [JSON.stringify(pactExport, null, 2)],
      `${safeName || "notebook"}.pact`,
      { type: "application/json" },
    );
    // Task 100: share sheet on an iPad or iPhone, download elsewhere.
    try {
      await saveOrShareFile(file);
    } catch {
      setExportError(`Failed to export "${name}".`);
    }
  }

  // Task 65. Per-discussion export, and deliberately not a .pact file:
  // markdown, because a single discussion someone exports is usually
  // headed for an email or a doc rather than back into pact-web. The
  // download itself is in lib/downloadDiscussionExport.ts.
  async function handleExportDiscussion(discussionId: string, name: string) {
    setExportError(null);
    if (!(await downloadDiscussionExport(discussionId))) {
      setExportError(`Failed to export "${name}".`);
    }
  }

  // Per-discussion counterpart to handleDeleteNotebook above. The 409 it
  // can get back is about *this* discussion's own active execution lock
  // (DELETE /api/discussions), not the notebook-level "some discussion in
  // here is executing" check — deleting one discussion is never blocked
  // by a sibling's run.
  function handleDeleteDiscussion(discussionId: string, name: string) {
    setDeleteError(null);
    setDeleteTarget({ kind: "discussion", id: discussionId, name });
  }

  async function deleteDiscussion(discussionId: string, name: string) {
    const response = await fetch(`/api/discussions?id=${discussionId}`, {
      method: "DELETE",
    });

    if (response.ok) {
      setDeleteTarget(null);
      onDiscussionDeleted(discussionId);
      return null;
    }
    if (response.status === 409) {
      return `"${name}" can't be deleted right now — it's actively executing. Try again once that finishes.`;
    }
    return `Failed to delete "${name}".`;
  }

  // Tracks the tree's own last-seen state so setState below can resolve
  // the updater-function form of SetStateFn's Updater<T> union — in
  // practice @headless-tree/react always calls setState with a direct
  // value, never a function, but the declared type allows either.
  const lastTreeStateRef = useRef<Partial<TreeState<TreeNodeData>>>({});

  // Task U31k (12-D15, 12-D17). Each quick question's turns, oldest first.
  // A quick question with none is not listed (a new one shows once its
  // first question is sent, so while that first Run is going); its later
  // turns are its follow-up rows.
  const quickTurnsOf = new Map<string, QuickTurn[]>();
  for (const turn of quickTurns ?? []) {
    const list = quickTurnsOf.get(turn.discussion_id) ?? [];
    list.push(turn);
    quickTurnsOf.set(turn.discussion_id, list);
  }
  const isQuickDiscussion = (discussion: Discussion) =>
    isQuickQuestionsNotebook(
      notebooks.find((n) => n.id === discussion.notebook_id),
    );
  const isListed = (discussion: Discussion) =>
    quickTurns === null ||
    !isQuickDiscussion(discussion) ||
    (quickTurnsOf.get(discussion.id)?.length ?? 0) > 0 ||
    (isRunning && discussion.id === activeDiscussionId);

  const tree = useTree<TreeNodeData>({
    rootItemId: ROOT_ID,
    getItemName: (item) => {
      const data = item.getItemData();
      switch (data.kind) {
        case "notebook":
        case "discussion":
        case "follow-up":
          return data.name;
        case "empty-placeholder":
          return "No discussions yet.";
        default:
          return "";
      }
    },
    isItemFolder: (item) => {
      const data = item.getItemData();
      return (
        data.kind === "notebook" ||
        (data.kind === "discussion" && data.followUps > 0)
      );
    },
    dataLoader: {
      getItem: (itemId) => {
        if (itemId === ROOT_ID) return { kind: "root" };
        if (itemId.endsWith("::empty")) return { kind: "empty-placeholder" };
        if (itemId.includes("::turn::")) {
          const [discussionId, turnId] = itemId.split("::turn::");
          const discussion = discussions.find((d) => d.id === discussionId);
          const turn = quickTurnsOf
            .get(discussionId)
            ?.find((t) => t.id === turnId);
          if (discussion && turn) {
            return {
              kind: "follow-up",
              discussionId,
              notebookId: discussion.notebook_id,
              turnId,
              name: followUpRowName(turn.prompt_text),
            };
          }
          return { kind: "root" };
        }
        const notebook = notebooks.find((n) => n.id === itemId);
        if (notebook) {
          return {
            kind: "notebook",
            notebookId: notebook.id,
            // Falls back to a placeholder, never the raw id -- a
            // notebook's own uuid is meaningless to a user and was
            // previously shown here for anything imported from a .pact
            // file with an empty-string name (now rejected at import
            // validation, see lib/pactExport.ts, but this stays as a
            // display-layer guard regardless of how an empty name might
            // reach the database).
            name: notebook.name || "Untitled notebook",
            builtIn: isQuickQuestionsNotebook(notebook),
          };
        }
        const discussion = discussions.find((d) => d.id === itemId);
        if (discussion) {
          return {
            kind: "discussion",
            discussionId: discussion.id,
            notebookId: discussion.notebook_id,
            name: discussion.name || "Untitled discussion",
            quick: isQuickDiscussion(discussion),
            followUps: isQuickDiscussion(discussion)
              ? Math.max(0, (quickTurnsOf.get(discussion.id)?.length ?? 0) - 1)
              : 0,
          };
        }
        return { kind: "root" };
      },
      getChildren: (itemId) => {
        // Task U31a: only the current notebook (area 2), not every one.
        if (itemId === ROOT_ID)
          return currentNotebookId
            ? [currentNotebookId]
            : notebooks.map((n) => n.id);
        const isNotebook = notebooks.some((n) => n.id === itemId);
        if (!isNotebook) {
          // Task U31k (12-D17): a quick question's follow-ups, in order.
          const turns = quickTurnsOf.get(itemId) ?? [];
          return turns.slice(1).map((t) => followUpRowId(itemId, t.id));
        }
        // The API lists discussions oldest first. Task U31h (U31g-D3 b):
        // in Quick questions only, the newest comes first, right under
        // "+ New quick question"; every other notebook keeps oldest first.
        const inOrder = discussions.filter(
          (d) => d.notebook_id === itemId && isListed(d),
        );
        const childDiscussionIds = (
          isQuickQuestionsNotebook(notebooks.find((n) => n.id === itemId))
            ? inOrder.reverse()
            : inOrder
        ).map((d) => d.id);
        // A notebook with zero discussions still gets a row — a synthetic
        // placeholder child rather than an empty children array, since
        // this data model has no other way to render "No discussions
        // yet." under an expanded, empty notebook.
        return childDiscussionIds.length > 0
          ? childDiscussionIds
          : [`${itemId}::empty`];
      },
    },
    indent: 20,
    onPrimaryAction: (item) => {
      const data = item.getItemData();
      // Purely additive to whatever headless-tree's own default handling
      // of this same event already does for a folder item (the
      // expand/collapse toggle) -- nothing here replaces or needs to
      // coordinate with that.
      if (data.kind === "notebook") {
        onNotebookSelected(data.notebookId);
      } else if (data.kind === "discussion") {
        onSelect(data.discussionId, data.notebookId);
      } else if (data.kind === "follow-up") {
        onSelectFollowUp(data.discussionId, data.notebookId, data.turnId);
      }
    },
    // Seeds expandedItems from sessionStorage on mount (read once, via a
    // lazy initializer, not on every render), then persists it back on
    // every tree state change. This only observes and mirrors
    // expandedItems out to storage — it doesn't take over as the
    // source of truth the way a fully-controlled `state` prop would, so
    // the auto-expand effect below (and the tree's own internal click
    // handling) keep working exactly as before; they still just call
    // item.expand()/collapse() and this tags along.
    initialState: { expandedItems: readPersistedExpandedItems() },
    setState: (updaterOrValue) => {
      const state =
        typeof updaterOrValue === "function"
          ? updaterOrValue(lastTreeStateRef.current)
          : updaterOrValue;
      lastTreeStateRef.current = state;
      if (state.expandedItems) persistExpandedItems(state.expandedItems);
    },
    // Enter/Space fire the exact same primaryAction a click does, for
    // whichever row keyboard focus is currently on -- item.primaryAction()
    // is the same call onClick already makes (see itemInstance.getProps()
    // in @headless-tree/core's main feature), so this can't drift from
    // click behavior. Deliberately NOT also toggling expand/collapse the
    // way a click on a notebook does -- Arrow Left/Right already own
    // expand/collapse for keyboard users, and primaryAction() alone
    // doesn't touch it either, so doubling it up here isn't needed.
    // Two separate entries, not one: HotkeyConfig only matches a single
    // key (or Shift/Ctrl+key combo) per entry, not a list of alternatives.
    //
    // Task U31c: only while the focus is on a row itself. A row's "⋮"
    // button and its menu's items sit inside the row, and with these
    // keys taken (and their default prevented) by the tree, Enter and
    // Space never pressed them: the row menus worked only with a mouse.
    hotkeys: {
      customPrimaryActionEnter: {
        hotkey: "enter",
        isEnabled: focusIsOnRow,
        preventDefault: true,
        handler: (_e, tree) => {
          tree.getFocusedItem()?.primaryAction();
        },
      },
      customPrimaryActionSpace: {
        hotkey: "space",
        isEnabled: focusIsOnRow,
        preventDefault: true,
        handler: (_e, tree) => {
          tree.getFocusedItem()?.primaryAction();
        },
      },
    },
    // selectionFeature (Ctrl/Shift-click, Ctrl+A, Ctrl+Space, Shift+Arrow)
    // was removed -- it had no visible effect (nothing rendered
    // isSelected()) and its real bug was that a modifier-held click still
    // fired the same primaryAction a plain click does, silently switching
    // the active discussion/target notebook while the user thought they
    // were building a multi-selection. No replacement multi-select
    // feature is wanted (confirmed with Nik) -- a modifier-held click now
    // just does what mainFeature's own click handling already does
    // (focus + primaryAction, skipping the expand/collapse toggle when a
    // modifier is held, same as before), with no separate selection
    // side-effect layered on top.
    features: [syncDataLoaderFeature, hotkeysCoreFeature],
  });

  // The sync data loader retrieves item/children data once and caches it
  // internally — rebuildTree() is headless-tree's own documented way to
  // tell it the underlying data changed (a notebook/discussion created or
  // deleted) and it should recompute rather than keep showing stale data.
  useEffect(() => {
    tree.rebuildTree();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    notebooks,
    discussions,
    currentNotebookId,
    quickTurns,
    isRunning,
    activeDiscussionId,
  ]);

  // Task U31k (12-D17): the open quick question shows its follow-ups,
  // unfolded when it is opened and when a follow-up is added; folding it
  // with ▶ afterwards is left alone.
  const unfoldedForRef = useRef<string | null>(null);
  const activeFollowUps =
    activeDiscussionId && quickTurns
      ? Math.max(0, (quickTurnsOf.get(activeDiscussionId)?.length ?? 0) - 1)
      : 0;
  useEffect(() => {
    if (!activeDiscussionId || activeFollowUps === 0) return;
    const key = `${activeDiscussionId}:${activeFollowUps}`;
    if (unfoldedForRef.current === key) return;
    unfoldedForRef.current = key;
    const row = tree.getItemInstance(activeDiscussionId);
    if (row && !row.isExpanded()) row.expand();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDiscussionId, activeFollowUps]);

  // A restored/selected discussion must never be invisible behind a
  // collapsed row — ports pact-react-v3's fix for the same gap (first
  // applied in this app's b8ca74e). Split in two: which notebook needs
  // expanding is decided during render (the same "adjust state when a
  // prop changes" pattern used elsewhere in this app), but handed to the
  // effect via *state*, not a local variable — calling setState during
  // render makes React immediately discard and restart that render (its
  // documented behavior for this exact pattern), so a plain local
  // variable computed in the discarded render never survives to reach a
  // committed effect. pendingAutoExpandNotebookId is state specifically
  // so it survives the restart. The actual tree.expand() call is a
  // genuinely imperative call into an external, non-React-state library,
  // which a useEffect is the correct place for — not working around
  // react-hooks/set-state-in-effect, but a real "synchronize with an
  // external system" case. Not reset back to null afterward: the effect
  // is keyed on this value specifically, so it only re-fires when a new
  // auto-expand is genuinely due, whether or not the old value is cleared.
  const [autoExpandedForDiscussionId, setAutoExpandedForDiscussionId] =
    useState<string | null>(null);
  const [pendingAutoExpandNotebookId, setPendingAutoExpandNotebookId] =
    useState<string | null>(null);
  if (activeDiscussionId !== autoExpandedForDiscussionId) {
    const discussion = discussions.find((d) => d.id === activeDiscussionId);
    // discussions hasn't loaded yet — don't mark handled, so this retries
    // once it has (this render-time check re-runs on every render where
    // discussions has changed).
    if (discussion) {
      setAutoExpandedForDiscussionId(activeDiscussionId);
      setPendingAutoExpandNotebookId(discussion.notebook_id);
    }
  }

  // Task U31a. A notebook just made current shows its discussion rows
  // (3) at once: expanded once each time the current notebook changes,
  // and left alone after that, so the user can still collapse it.
  const [autoExpandedCurrentId, setAutoExpandedCurrentId] = useState<
    string | null
  >(null);
  if (currentNotebookId && currentNotebookId !== autoExpandedCurrentId) {
    setAutoExpandedCurrentId(currentNotebookId);
    setPendingAutoExpandNotebookId(currentNotebookId);
  }

  useEffect(() => {
    if (!pendingAutoExpandNotebookId) return;
    const notebookItem = tree.getItemInstance(pendingAutoExpandNotebookId);
    if (notebookItem && !notebookItem.isExpanded()) {
      notebookItem.expand();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAutoExpandNotebookId]);

  // Task U31c, 6-D1: the status dot (6) moves from the Discussion header
  // to the Notebook row (2), as the notebook's status: running while one
  // of its discussions is running, idle otherwise. Two sources, as the
  // Explorer already uses: this tab's own run of the open discussion
  // (isRunning, the same value as the Run button, so the two never
  // disagree), and the signed-in user's execution lock, polled above,
  // which also sees a run started in another tab or window.
  const notebookOf = (discussionId: string | null) =>
    discussionId
      ? (discussions.find((d) => d.id === discussionId)?.notebook_id ?? null)
      : null;
  function isNotebookRunning(notebookId: string): boolean {
    return (
      (isRunning && notebookOf(activeDiscussionId) === notebookId) ||
      notebookOf(executingDiscussionId) === notebookId
    );
  }
  const currentNotebookName =
    notebooks.find((n) => n.id === currentNotebookId)?.name ?? null;
  const currentNotebookRunning = currentNotebookId
    ? isNotebookRunning(currentNotebookId)
    : false;

  return (
    <section>
      {/* Task U31c, 1-D3: the "Explorer" heading is now over both left
          panels (Workspace). The Notebook row stays at the top while a
          long list of discussions scrolls (3-D1, globals.css). */}
      {/* The status as words, for a screen reader: the dot on the
          Notebook row is a picture, and text inside the row would change
          the row's name, by which the tree is navigated. Outside the
          tree, visually hidden, and the one role="status" on the main
          screen, as the dot's group was before. */}
      {currentNotebookId && (
        <span
          role="status"
          data-notebook-status={currentNotebookRunning ? "running" : "idle"}
          aria-label={`${currentNotebookRunning ? "Running" : "Idle"}: notebook ${currentNotebookName ?? ""}`}
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            overflow: "hidden",
            clipPath: "inset(50%)",
            whiteSpace: "nowrap",
          }}
        >
          {currentNotebookRunning ? "Running" : "Idle"}
        </span>
      )}
      {deleteError && <p>{deleteError}</p>}
      {exportError && <p>{exportError}</p>}
      <RenameDialog
        target={renameTarget}
        onCancel={() => setRenameTarget(null)}
        onRename={handleRename}
      />
      <DeleteDialog
        target={deleteTarget}
        onCancel={() => setDeleteTarget(null)}
        onDelete={(target) =>
          target.kind === "notebook"
            ? deleteNotebook(target.id, target.name)
            : deleteDiscussion(target.id, target.name)
        }
      />
      <AddDiscussionDialog
        target={addTarget}
        onCancel={() => setAddTarget(null)}
        onCreated={(discussionId) => {
          setAddTarget(null);
          onDiscussionCreated(discussionId);
        }}
      />
      {/* Task U31g (12-D1): in Quick questions, the plain way to start
          one. The new quick question opens with an empty Composer. */}
      {isQuickQuestionsNotebook(
        notebooks.find((n) => n.id === currentNotebookId),
      ) && (
        <div className="explorer-quick-new">
          <button
            type="button"
            data-new-quick-question
            disabled={quickBusy}
            onClick={onNewQuickQuestion}
          >
            + {NEW_QUICK_QUESTION_NAME}
          </button>
        </div>
      )}
      <div {...tree.getContainerProps("Explorer")}>
        {tree.getItems().map((item) => {
          const data = item.getItemData();
          const level = item.getItemMeta().level;
          const paddingLeft = 8 + level * 20;

          if (data.kind === "root") return null;

          if (data.kind === "empty-placeholder") {
            return (
              <div
                key={item.getId()}
                style={{
                  padding: `2px 8px 2px ${paddingLeft}px`,
                  color: "var(--text-faint)",
                }}
              >
                {isQuickQuestionsNotebook(
                  notebooks.find((n) => `${n.id}::empty` === item.getId()),
                )
                  ? "No quick questions yet."
                  : "No discussions yet."}
              </div>
            );
          }

          if (data.kind === "notebook") {
            const isExpanded = item.isExpanded();
            // Task U31l (3-D5): no highlight band here any more. The band
            // sits on the open discussion's row; the Notebook row (2) is
            // marked as the current notebook by its name and status dot.
            // Empty string when the rollup has not arrived yet, which
            // renders nothing rather than a flash of "No runs yet" that
            // then changes its mind.
            const rollupText = formatRollupTotal(
              notebookRollups[data.notebookId] ?? null,
            );
            return (
              <div
                key={item.getId()}
                {...item.getProps()}
                className="explorer-notebook-row"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: `4px 8px 4px ${paddingLeft}px`,
                  cursor: "pointer",
                  // Opaque, not transparent (task U31b): the row is
                  // sticky, and discussions scroll under it.
                  background: "var(--background)",
                }}
              >
                <span
                  aria-hidden="true"
                  style={{ width: "1em", fontSize: "0.75em" }}
                >
                  {isExpanded ? "▼" : "▶"}
                </span>
                {/* Task U31c, 2-D1: the same book as in the Notebook
                    bar, smaller, with no letters. Blue: this is the
                    current notebook, as its book in the bar. */}
                <NotebookBookIcon letters="" selected size={24} />
                {/* Name and rollup stacked, with the heading holding
                    ONLY the name. The rollup lived inside the <h3>
                    first, which made the heading's own text "Alpha\nNo
                    runs yet" -- caught immediately by
                    notebook-export-import.spec.ts reading h3 inner
                    text, and wrong regardless: the heading is the
                    notebook's title, not a place to park metadata. */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 7 }}
                  >
                    <h3
                      style={{
                        margin: 0,
                        fontSize: "1em",
                        minWidth: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {data.name}
                    </h3>
                    {/* Task U31c, 6-D1: the status dot, next to the
                        name. Read out by the status above. */}
                    {(() => {
                      const running = isNotebookRunning(data.notebookId);
                      return (
                        <span
                          aria-hidden="true"
                          className="notebook-status-dot"
                          data-status-dot={running ? "running" : "idle"}
                          title={running ? "Running" : "Idle"}
                          style={{
                            background: running
                              ? "var(--status-running)"
                              : "var(--status-idle)",
                          }}
                        />
                      );
                    })()}
                  </div>
                  {/* Task 55c. The notebook's measured total.

                      aria-hidden, and that is a real trade rather than
                      an oversight. A treeitem's accessible name is
                      computed from its contents, so text added here
                      lands in it -- and a dozen specs across this suite
                      locate rows with { name, exact: true }, as does
                      anyone navigating the tree by name. Hiding it
                      keeps row identity stable and keeps timing out of
                      the name a screen reader reads for navigation.
                      The cost is that this figure is visual-only; the
                      ACTIVE discussion's rollup is announced properly
                      in the status line, and title= gives it back on
                      hover. */}
                  {rollupText && (
                    <span
                      aria-hidden="true"
                      title={`Measured run time for this notebook: ${rollupText}`}
                      style={{
                        display: "block",
                        fontSize: "0.75em",
                        color: "var(--text-muted)",
                      }}
                    >
                      {rollupText}
                    </span>
                  )}
                </div>
                <RowMenu
                  label={`Actions for ${data.name}`}
                  items={
                    // Task U31g (12-D1): the built-in Quick questions
                    // notebook has no Rename and no Delete. Task U31i
                    // (12-D5): nor "New quick question" -- the button at
                    // the top of the Explorer is the only way to start one.
                    data.builtIn
                      ? [
                          {
                            label: "Export",
                            icon: "export",
                            onSelect: () =>
                              handleExportNotebook(data.notebookId, data.name),
                          },
                        ]
                      : [
                          {
                            // First: the one constructive action, ahead of
                            // three that act on what already exists. It also
                            // keeps Delete last, furthest from the pointer's
                            // resting place when the menu opens.
                            label: "Add discussion",
                            icon: "add-discussion",
                            onSelect: () =>
                              setAddTarget({
                                notebookId: data.notebookId,
                                notebookName: data.name,
                              }),
                          },
                          {
                            label: "Rename",
                            icon: "rename",
                            onSelect: () =>
                              setRenameTarget({
                                kind: "notebook",
                                id: data.notebookId,
                                name: data.name,
                              }),
                          },
                          {
                            label: "Export",
                            icon: "export",
                            onSelect: () =>
                              handleExportNotebook(data.notebookId, data.name),
                          },
                          {
                            label: "Delete notebook",
                            icon: "delete",
                            destructive: true,
                            onSelect: () =>
                              handleDeleteNotebook(data.notebookId, data.name),
                          },
                        ]
                  }
                />
              </div>
            );
          }

          if (data.kind === "follow-up") {
            return (
              <div
                key={item.getId()}
                {...item.getProps()}
                className="explorer-follow-up-row"
                data-follow-up-row={data.turnId}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  // Past the quick question's ▶ and speech bubbles, so
                  // the ↳ starts under its name and the follow-up's own
                  // words sit clearly further in.
                  padding: `2px 8px 2px ${paddingLeft + 28}px`,
                  cursor: "pointer",
                }}
              >
                <span aria-hidden="true" className="explorer-follow-up-mark">
                  ↳
                </span>
                <span
                  className="explorer-discussion-name explorer-follow-up-name"
                  data-follow-up-name
                  title={data.name}
                >
                  {data.name}
                </span>
              </div>
            );
          }

          // data.kind === "discussion"
          const isActive = data.discussionId === activeDiscussionId;
          const isExecuting = data.discussionId === executingDiscussionId;
          const rowProps = item.getProps();
          const hasFollowUps = data.followUps > 0;
          return (
            <div
              key={item.getId()}
              {...rowProps}
              // Task U31k (12-D17): a quick question with follow-ups is a
              // folder in the tree, but a click on its row only opens it;
              // its ▶ folds and unfolds (and Arrow Left and Right).
              onClick={
                hasFollowUps
                  ? () => {
                      item.setFocused();
                      item.primaryAction();
                    }
                  : rowProps.onClick
              }
              data-follow-ups={data.quick ? data.followUps : undefined}
              // Task U31l (3-D5): the open discussion's row (and in Quick
              // questions the open quick question's row) carries the
              // blue highlight band, as well as its bold name.
              data-open={isActive ? "true" : undefined}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: `2px 8px 2px ${paddingLeft}px`,
                cursor: "pointer",
                fontWeight: isActive ? "bold" : "normal",
                background: isActive ? "var(--selected)" : undefined,
              }}
            >
              {data.quick && (
                <span
                  aria-hidden="true"
                  data-fold-toggle={hasFollowUps ? "" : undefined}
                  className="explorer-fold-toggle"
                  onClick={
                    hasFollowUps
                      ? (e) => {
                          e.stopPropagation();
                          if (item.isExpanded()) item.collapse();
                          else item.expand();
                        }
                      : undefined
                  }
                >
                  {hasFollowUps ? (item.isExpanded() ? "▼" : "▶") : ""}
                </span>
              )}
              {/* Task U31c, 3-D2: two overlapping speech bubbles. */}
              <DiscussionIcon />
              {/* Task U31g, 3-D3: one step smaller than the notebook's
                  name on the Notebook row (2), bold when open, and cut
                  with "…" at the Explorer's fixed width, the whole name
                  on hover. */}
              <span
                className="explorer-discussion-name"
                data-discussion-name
                title={data.name}
              >
                {data.name}
              </span>
              {isExecuting && (
                <span
                  aria-label="Currently running"
                  style={{
                    fontSize: "0.75em",
                    fontWeight: "bold",
                    color: "var(--badge-text)",
                    background: "var(--badge-bg)",
                    borderRadius: 3,
                    padding: "1px 6px",
                  }}
                >
                  ● Running
                </span>
              )}
              <RowMenu
                label={`Actions for ${data.name}`}
                items={[
                  // Task U31g (12-D2): a quick question can be copied
                  // into one of the user's own notebooks.
                  ...(data.quick
                    ? [
                        // Task U31k (12-D12): a notebook made at once
                        // from this quick question, no dialog.
                        {
                          label: NEW_NOTEBOOK_FROM_THIS,
                          icon: "new-notebook" as const,
                          onSelect: () =>
                            onNewNotebookFromQuick(data.discussionId),
                        },
                        {
                          label: "Copy to notebook…",
                          icon: "copy" as const,
                          onSelect: () =>
                            onCopyToNotebook(data.discussionId, data.name),
                        },
                      ]
                    : []),
                  {
                    label: "Rename",
                    icon: "rename",
                    onSelect: () =>
                      setRenameTarget({
                        kind: "discussion",
                        id: data.discussionId,
                        name: data.name,
                      }),
                  },
                  {
                    // Task 65. Same position as Export in the notebook
                    // menu above -- between Rename and Delete -- so the
                    // two menus read the same way. This one emits
                    // markdown, not .pact.
                    label: "Export",
                    icon: "export",
                    onSelect: () =>
                      handleExportDiscussion(data.discussionId, data.name),
                  },
                  {
                    label: "Delete discussion",
                    icon: "delete",
                    destructive: true,
                    onSelect: () =>
                      handleDeleteDiscussion(data.discussionId, data.name),
                  },
                ]}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
