"use client";

import { ViewBar, type ContextAdvice } from "./ViewBar";
import { CopyToNotebookDialog, type CopyTarget } from "./CopyToNotebookDialog";
import { isQuickQuestionsNotebook } from "@/lib/quickQuestions";
import { useHistoryPlan } from "./useHistoryPlan";
import type { ContextChoice } from "@/lib/historyPlan";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { RowMenu, type RowMenuItem } from "./RowMenu";
import { controlWidth, movedIntoMore, type TopBarMovable } from "@/lib/topBar";
import { ExplorerUnit } from "./ExplorerUnit";
import { AboutDialog, type AboutBuild } from "./AboutDialog";
import { openReportProblem } from "@/lib/reportProblem";
import { Explorer } from "./Explorer";
import { NotebookBar, type NotebookBarEntry } from "./NotebookBar";
import { sortForNotebookBar, WAIT_FOR_RUN } from "@/lib/notebookBar";
import {
  isOwnNotebook,
  readStartMemory,
  rememberStart,
  resolveStart,
} from "@/lib/startNotebook";
import {
  Composer,
  QUICK_FOLLOW_UP_HINT_LEAD,
  QUICK_QUESTION_HINT_LEAD,
} from "./Composer";
import { ComposerSplit } from "./ComposerSplit";
import { ComposerHeader } from "./ComposerHeader";
import { DiscussionContent } from "./DiscussionContent";
import { SettingsDialog } from "./SettingsDialog";
import { AccountDialog } from "./AccountDialog";
import { RunKeyError } from "./RunKeyError";
import { rejectedKeyProvider } from "@/lib/rejectedKeyWords";
import type { LlmProviderId } from "@/lib/llmProviders";
import { ModelTierDialog } from "./ModelTierDialog";
import { useLlmChoice } from "./useLlmChoice";
import { LLM_PROVIDERS, isLlmProviderId } from "@/lib/llmProviders";
import { tierModel } from "@/lib/modelTiers";
import { NewNotebookDialog } from "./NewNotebookDialog";
import {
  useDiscussionExecution,
  type PastResponse,
} from "./useDiscussionExecution";
import { useVisibleViewportHeight } from "./useVisibleViewportHeight";
import { ImportStatus } from "./ImportStatus";
import { PactDropZone } from "./PactDropZone";
import {
  importPactFiles,
  pickPactFiles,
  summarizeImport,
  supportsOpenFilePicker,
  type ImportSummary,
} from "@/lib/pactImport";
import {
  docToPlainText,
  docToRecoveredText,
  isEmptyDoc,
} from "@/lib/richContent";
import { DISCUSSION_GONE, NOTEBOOK_GONE } from "@/lib/goneMessages";
import { withRunRemoved, withRunRestored } from "@/lib/runEdits";
import { useRunEdits } from "./useRunEdits";
import { EditView } from "./EditView";
import { GoneNotice, type GoneNoticeState } from "./GoneNotice";
import {
  extractFollowUpQuestion,
  followUpPlaceholder,
} from "@/lib/followUpQuestion";

// Fixed-layout shell — opens the structural half of Phase D's port,
// alongside Explorer's tree view: a left sidebar (Explorer, its own
// independent scroll), a fixed header toolbar, a fixed composer, and a
// scrolling middle region for the active discussion's content. Ports
// pact-mac's actual App.tsx shell structure (confirmed against a
// screenshot of the real app): the composer sits near the top of the
// main panel, directly below the header, above the scrolling content —
// not a bottom-pinned footer. Header toolbar buttons
// (New Notebook/Account/Model) exist in their real fixed position but
// stay disabled/unwired -- their dialogs/behavior are separate,
// not-yet-built work. Run and Import are wired (Run acts on the selected
// discussion, see execution.run(); Import handles .pact files, see
// handleImportFileSelected); Export lives on each notebook row in
// Explorer.tsx, not in this header. Settings opens SettingsDialog.tsx
// (task 33) -- the per-notebook system prompt editor, the first of these
// four to be wired.
//
// The sidebar/main-panel split used react-resizable-panels until task
// U31b, which made the Notebook bar and the Explorer one unit of fixed
// width that is shrunk away or brought back whole (ExplorerUnit.tsx), so
// there is no free width left to drag. (The composer/discussion-content
// split moved to ComposerSplit.tsx in task U20a.) The package is still
// listed in package.json; nothing in app/ imports it any more.
// Task 75 follow-up. react-resizable-panels gives every Panel inside a
// vertical Group `touch-action: pan-x` (react-resizable-panels.js, Panel
// and Group render, "see issues/662"), applied after our own style prop so
// it cannot be overridden. That Panel was the scroll container, so on an
// iPad a vertical finger drag was refused outright -- the transcript
// streamed but could not be scrolled. A mouse wheel ignores touch-action,
// which is why desktop never showed it.
//
// The browser only consults touch-action from the touched element up to
// the nearest scroll container, so making this inner div the scroller
// takes the library's value out of the chain -- no library patch needed.
// Used for every Panel in a vertical Group whose content scrolls.
function TouchScroll({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-transcript-scroll
      style={{ height: "100%", overflowY: "auto", touchAction: "pan-y" }}
    >
      {children}
    </div>
  );
}

const MOVED_LABEL: Record<TopBarMovable, string> = {
  import: "Import",
  settings: "Settings",
  help: "Help",
};

// Task U31i (9-D1): Help's two items, in the Help menu or, when the
// window is narrow, in More.
const REPORT_PROBLEM_LABEL = "Report a problem…";
const ABOUT_LABEL = "About pact-web";

// Task U31q: how long after this tab's own Run a lock report is taken as
// that Run's lock still being released (the Explorer polls every 3 s).
const OWN_LOCK_RELEASE_MS = 4000;

export function Workspace({
  initialDiscussionId,
  build,
}: {
  initialDiscussionId: string | null;
  // Task U31b, 1.2-D1: the version the old version line showed, for the
  // About window.
  build: AboutBuild;
}) {
  const [activeDiscussionId, setActiveDiscussionId] = useState<string | null>(
    initialDiscussionId,
  );
  // Which notebook "Add a discussion to this notebook" (NotebookCreator)
  // targets -- the single source of truth for that, driven by whatever
  // the user actually selected: clicking a notebook row directly, or a
  // discussion (whose own parent counts too, see handleDiscussionSelected
  // below), or a notebook this session just created (see
  // handleNotebookCreated). Previously NotebookCreator tracked this
  // itself, from its own create-notebook success only -- meaning the
  // panel always targeted whichever notebook was most recently *created*
  // through that one form, silently ignoring any notebook the user
  // actually clicked afterward once two or more existed.
  const [selectedNotebookId, setSelectedNotebookId] = useState<string | null>(
    null,
  );
  // Task U31a (redesign prototype). Area 10, the Notebook bar. chosen is
  // the notebook last chosen there (or by opening one of its discussions,
  // or by making it), remembered in this browser only (decision 8 of the
  // brief: no database change). The Explorer decides which notebook is
  // current from its own data and reports it back with the list.
  // Task U31j (12-D6): the start is the own notebook selected last
  // (lib/startNotebook.ts), settled once the Explorer's first load is in
  // (applyStart below).
  const [chosenNotebookId, setChosenNotebookId] = useState<string | null>(
    () => readStartMemory()?.notebookId ?? null,
  );
  const [barNotebooks, setBarNotebooks] = useState<NotebookBarEntry[] | null>(
    null,
  );
  const [currentNotebookId, setCurrentNotebookId] = useState<string | null>(
    null,
  );
  function chooseNotebook(notebookId: string) {
    userActedRef.current = true;
    setChosenNotebookId(notebookId);
  }
  // Task U31j (12-D6). Set by anything the user picks or makes; once set,
  // the first load no longer moves the selection.
  const userActedRef = useRef(false);
  const [startApplied, setStartApplied] = useState(false);
  function applyStart(
    notebooks: NotebookBarEntry[],
    discussions: { id: string; notebook_id: string }[],
  ) {
    setStartApplied(true);
    if (userActedRef.current) return;
    const start = resolveStart(notebooks, discussions, readStartMemory());
    // Only an own notebook is pinned. With none (Quick questions opens as
    // the fallback), nothing is: the Explorer's own fallback then lets a
    // notebook made or imported next become current, as before U31j.
    const startNotebook = notebooks.find((n) => n.id === start.notebookId);
    if (startNotebook && isOwnNotebook(startNotebook)) {
      setChosenNotebookId(startNotebook.id);
      setSelectedNotebookId(startNotebook.id);
    } else {
      setChosenNotebookId(null);
    }
    if (start.discussionId !== activeDiscussionId) {
      setActiveDiscussionId(start.discussionId);
    }
  }
  // Bumped whenever a discussion is created or a notebook is deleted, so
  // Explorer's effect refetches — it doesn't otherwise depend on anything
  // that changes here.
  const [discussionListRefetchToken, setDiscussionListRefetchToken] =
    useState(0);
  // Task 79: progress while files import, then one short summary.
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(
    null,
  );
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Task U31g (design part 12): the built-in Quick questions notebook.
  const quickNotebookId =
    barNotebooks?.find((n) => isQuickQuestionsNotebook(n))?.id ?? null;
  // Task U31k (12-D10): its discussions are threads (follow-ups).
  const execution = useDiscussionExecution(activeDiscussionId, quickNotebookId);

  // Task U31k (12-D15). Quick questions never holds an empty discussion.
  // "+ New quick question" makes one at once (its Composer needs it, for
  // pictures and the draft), but it is not listed until its first question
  // is sent; one left unsent is removed as soon as something else is
  // opened (the server removes it only if it still holds no turn).
  const quickDraftRef = useRef<string | null>(null);
  useEffect(() => {
    const draft = quickDraftRef.current;
    if (!draft || activeDiscussionId === draft) return;
    quickDraftRef.current = null;
    void fetch("/api/quick-questions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "discard", discussionId: draft }),
    }).catch(() => {});
  }, [activeDiscussionId]);

  // Task U31j (12-D6): remember the own notebook in use and the discussion
  // open in it, for the next start. Quick questions and Tutorials are
  // never written, so selecting one leaves the memory as it was. Not
  // before the start is settled, so the first frames cannot overwrite it.
  const openDiscussionNotebookId = execution.notebookId;
  useEffect(() => {
    if (!startApplied || !currentNotebookId || !barNotebooks) return;
    const notebook = barNotebooks.find((n) => n.id === currentNotebookId);
    if (!notebook || !isOwnNotebook(notebook)) return;
    rememberStart({
      notebookId: currentNotebookId,
      discussionId:
        activeDiscussionId && openDiscussionNotebookId === currentNotebookId
          ? activeDiscussionId
          : null,
    });
  }, [
    startApplied,
    currentNotebookId,
    barNotebooks,
    activeDiscussionId,
    openDiscussionNotebookId,
  ]);

  // Task D17i. Refine with AI's unsent message, held here so closing
  // Notebook settings (for example to fix a refused key in Account → Keys)
  // does not lose it. One notebook's at a time, in memory only: nothing is
  // written to the browser's storage or the server, so a reload or a sign
  // out (a full page load) drops it. Opening another notebook drops it
  // too; a notebook id briefly unknown while a discussion loads does not.
  // `seen` is the last notebook known to be open; the draft belongs to it.
  const [refine, setRefine] = useState<{
    seen: string | null;
    draft: { notebookId: string; text: string } | null;
  }>({ seen: null, draft: null });
  const openNotebookId = execution.notebookId;
  // Reset during render, as SettingsDialog does for its own state.
  if (openNotebookId !== null && openNotebookId !== refine.seen) {
    setRefine({
      seen: openNotebookId,
      draft: refine.draft?.notebookId === openNotebookId ? refine.draft : null,
    });
  }
  // Only for the notebook still open: an answer can arrive after the
  // dialog closed, even after another notebook was opened.
  function holdRefineDraft(notebookId: string, text: string, onlyIf?: string) {
    setRefine((held) => {
      if (held.seen !== notebookId) return held;
      const current =
        held.draft?.notebookId === notebookId ? held.draft.text : "";
      if (onlyIf !== undefined && current !== onlyIf) return held;
      return { ...held, draft: text ? { notebookId, text } : null };
    });
  }

  // Task 84. Set when a reload of the tree shows that the open discussion
  // (or, with none open, the selected notebook) is gone -- deleted in
  // another tab or window. The work area then shows only this notice in
  // place of the title line, the prompt box and the prompt and response
  // panel. Cleared by picking anything else.
  //
  // Task 95: and by any other action in the tree or New Notebook --
  // a delete, a rename, an add -- after which the work area looks as
  // on a fresh start. Nik saw it stay, old prompt and all, after
  // deleting the notebook that had held the vanished discussion.
  // Cancelling a dialog, or doing nothing, keeps it.
  const [goneNotice, setGoneNotice] = useState<GoneNoticeState | null>(null);
  // Task 91. How many notebooks the tree holds, reported by Explorer after
  // each load; null until the first load, so the no-discussion hint is not
  // shown (and cannot be the wrong one) while the tree is loading.
  const [notebookCount, setNotebookCount] = useState<number | null>(null);
  useVisibleViewportHeight();

  function handleDiscussionCreated(discussionId: string) {
    userActedRef.current = true;
    setGoneNotice(null);
    setActiveDiscussionId(discussionId);
    setDiscussionListRefetchToken((t) => t + 1);
  }

  // A newly created notebook becomes the selected one -- immediately the
  // target for "Add a discussion to this notebook", without requiring a
  // separate click on its own row first.
  function handleNotebookCreated(notebookId: string) {
    setGoneNotice(null);
    setSelectedNotebookId(notebookId);
    chooseNotebook(notebookId);
    setDiscussionListRefetchToken((t) => t + 1);
  }

  // Selecting a discussion also selects the notebook it lives in --
  // switching to a discussion inside Notebook B and then using "Add a
  // discussion" (without separately clicking B's own row) must target B,
  // not whatever was selected before.
  function handleDiscussionSelected(discussionId: string, notebookId: string) {
    setGoneNotice(null);
    setActiveDiscussionId(discussionId);
    setSelectedNotebookId(notebookId);
    chooseNotebook(notebookId);
  }

  // Task U31a. Choosing a notebook in the Notebook bar (area 10) makes it
  // current; the Explorer then shows only its row (2) and discussion rows
  // (3). An open discussion of another notebook is closed (its unsent
  // text is saved on the way out, as on any switch), so the work area
  // never shows a discussion the Explorer no longer lists -- except while
  // a prompt is running, when the discussion stays open until it ends.
  function handleNotebookChosenInBar(notebookId: string) {
    setGoneNotice(null);
    setSelectedNotebookId(notebookId);
    chooseNotebook(notebookId);
    if (
      notebookId !== currentNotebookId &&
      activeDiscussionId &&
      !execution.loading
    ) {
      setActiveDiscussionId(null);
    }
  }

  // Task 79. Imports one or more .pact files -- from the Import button,
  // the newer file chooser, or a drop onto the window -- one after another
  // through the existing /api/notebooks/import route, unchanged. Each
  // notebook stays all-or-nothing on the server, and one bad file never
  // stops the rest (lib/pactImport.ts). The tree refetches once at the end
  // if anything was imported.
  async function runImport(
    files: File[],
    { fromDrop = false }: { fromDrop?: boolean } = {},
  ) {
    if (!files.length || importProgress) return;
    // Task U31j (12-D6): an import before the first load is in counts as
    // the user's own action; the start no longer moves the selection.
    userActedRef.current = true;
    setImportSummary(null);
    setImportProgress({ done: 0, total: files.length });
    const outcomes = await importPactFiles(
      files,
      async (parsed) => {
        const response = await fetch("/api/notebooks/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed),
        });
        let body: unknown = null;
        try {
          body = await response.json();
        } catch {}
        return { status: response.status, body };
      },
      (done, total) => setImportProgress({ done, total }),
      { requirePactName: fromDrop },
    );
    setImportProgress(null);
    setImportSummary(summarizeImport(outcomes));
    if (outcomes.some((o) => o.ok)) {
      setDiscussionListRefetchToken((t) => t + 1);
    }
  }

  // Resets the input itself, so choosing the exact same files again still
  // fires onChange.
  function handleImportFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    void runImport(files);
  }

  // Task 79, part D. Where the browser has the newer file chooser (Chrome
  // and similar -- checked by feature, never by browser name), use it: it
  // reopens in the folder used last time. Safari and the iPad do not have
  // it and keep the plain file input exactly as before. Cancelling shows
  // nothing; if the newer chooser fails for any other reason, fall back to
  // the plain input.
  async function handleImportClick() {
    if (!supportsOpenFilePicker(window)) {
      importFileInputRef.current?.click();
      return;
    }
    try {
      void runImport(await pickPactFiles(window));
    } catch {
      importFileInputRef.current?.click();
    }
  }

  function handleNotebookDeleted(
    notebookId: string,
    deletedDiscussionIds: string[],
    remaining?: {
      notebooks: NotebookBarEntry[];
      discussions: { id: string; notebook_id: string }[];
    },
  ) {
    setGoneNotice(null);
    if (
      activeDiscussionId &&
      deletedDiscussionIds.includes(activeDiscussionId)
    ) {
      setActiveDiscussionId(null);
    }
    // Task U31l (12-D6): the current notebook deleted, the next one is the
    // one pact-web would start with (the memory aside): the own notebook
    // of the newest discussion outside Quick questions; else the newest
    // own notebook; Quick questions only with no own notebook left. No
    // discussion opens, as before (task 95's fresh start); the next start
    // opens that notebook's newest discussion. Before, the newest notebook
    // became current whatever its discussions, and was remembered as the
    // start.
    if (remaining && currentNotebookId === notebookId) {
      const next = resolveStart(
        remaining.notebooks,
        remaining.discussions,
        null,
      );
      const nextNotebook = remaining.notebooks.find(
        (n) => n.id === next.notebookId,
      );
      if (nextNotebook && isOwnNotebook(nextNotebook)) {
        setChosenNotebookId(nextNotebook.id);
        setSelectedNotebookId(nextNotebook.id);
        setActiveDiscussionId(null);
      } else {
        setChosenNotebookId(null);
        setActiveDiscussionId(null);
        if (selectedNotebookId === notebookId) setSelectedNotebookId(null);
      }
      setDiscussionListRefetchToken((t) => t + 1);
      return;
    }
    // The deleted notebook can't stay the selected target for "Add a
    // discussion to this notebook" -- NotebookCreator's own render-time
    // reset (keyed on selectedNotebookId itself) picks this up and clears
    // its input/error the instant this commits, before it could ever
    // submit against a notebook that no longer exists.
    if (selectedNotebookId === notebookId) {
      setSelectedNotebookId(null);
    }
    setDiscussionListRefetchToken((t) => t + 1);
  }

  function handleDiscussionDeleted(discussionId: string) {
    setGoneNotice(null);
    if (activeDiscussionId === discussionId) {
      setActiveDiscussionId(null);
    }
    setDiscussionListRefetchToken((t) => t + 1);
  }

  // Task 54. Explorer already updated its own row; this is only about
  // the header, which renders the ACTIVE discussion's name from the
  // execution hook's own copy (loaded with the discussion). Renaming
  // any other discussion changes nothing here, so this deliberately
  // does not bump the refetch token -- a full refetch would reload the
  // tree to apply a change the tree has already made.
  function handleNotebookSelected(notebookId: string) {
    setGoneNotice(null);
    setSelectedNotebookId(notebookId);
  }

  // Task 84. The same clearing a delete in THIS tab does (the open
  // discussion and the selection set to none -- useDiscussionExecution
  // then empties the title, the prompt box and the history), plus the
  // notice, which a delete in this tab does not need: the user just did it.
  //
  // Unsent text is kept for the notice to offer, read before the clear
  // empties it. "Unsent" means different from the last prompt actually
  // run: after a run the prompt box keeps that prompt, and offering it
  // back as unsent would be wrong.
  function handleOpenItemGone(kind: "discussion" | "notebook") {
    //
    // Task 93. The "is it unsent" comparison stays on docToPlainText,
    // the same text prompt_text was stored as; what is offered back has
    // its pictures numbered.
    let unsentText: string | null = null;
    let unsentPictureCount = 0;
    if (kind === "discussion" && !isEmptyDoc(execution.content)) {
      const text = docToPlainText(execution.content).trim();
      const lastRun = (execution.history.at(-1)?.prompt_text ?? "").trim();
      if (text && text !== lastRun) {
        const recovered = docToRecoveredText(execution.content);
        unsentText = recovered.text.trim();
        unsentPictureCount = recovered.pictureCount;
      }
    }
    setGoneNotice({
      message: kind === "discussion" ? DISCUSSION_GONE : NOTEBOOK_GONE,
      unsentText,
      unsentPictureCount,
    });
    setActiveDiscussionId(null);
    setSelectedNotebookId(null);
    // Task 88. An open Settings dialog belongs to what was just deleted.
    // Left open, it vanished a moment later (its notebookId emptied) but
    // stayed "open", and popped up again by itself on the next discussion.
    setShowSettings(false);
  }

  // Task 95. Nothing else shows a notebook's name outside the tree; a
  // notebook rename only has to clear the notice.
  function handleNotebookRenamed() {
    setGoneNotice(null);
  }

  // Task U31k: compared with the discussion open NOW, not the one open when
  // the rename started. A quick question's title arrives after its answer,
  // and by then another quick question can be open (seen in a test: the
  // old title replaced the new one's in the Discussion header).
  const openDiscussionIdRef = useRef(activeDiscussionId);
  useEffect(() => {
    openDiscussionIdRef.current = activeDiscussionId;
  }, [activeDiscussionId]);
  function handleDiscussionRenamed(discussionId: string, name: string) {
    setGoneNotice(null);
    if (openDiscussionIdRef.current === discussionId) {
      execution.setDiscussionName(name);
    }
  }

  // Task 49. The composer hint while replying to a specific response's
  // trailing question, and a counter used to ask the composer for focus.
  // Neither is persisted -- this only affects what is on screen.
  // Task 50: the Account and Model tier dialogs, both opened from the
  // header buttons that were placeholders until now.
  const [showNewNotebook, setShowNewNotebook] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  // Task U31b, 1.2-D1: the About window (pact-web's name and version).
  const [showAbout, setShowAbout] = useState(false);
  // New Notebook in the Top bar and, since task U31b (U31a-D9), the "+" at
  // the foot of the Notebook bar: the very same action. Task 95: it
  // clears the "deleted in another tab" notice too, even if the dialog is
  // then cancelled.
  function openNewNotebook() {
    setGoneNotice(null);
    setShowNewNotebook(true);
  }
  // Task D17k. Account opened from a refused key's "Open Account → Keys"
  // shows Keys; opened from the header it shows the tab it showed last.
  const [accountTab, setAccountTab] = useState<"keys" | undefined>(undefined);
  // Task D17k. The services a key was saved for while Account was open.
  const [keysSaved, setKeysSaved] = useState<LlmProviderId[]>([]);
  const [showModelTier, setShowModelTier] = useState(false);
  const [followUpHint, setFollowUpHint] = useState<string | null>(null);
  const [composerFocusToken, setComposerFocusToken] = useState(0);
  // Task U20a: the Composer box's height if sized to its content.
  const [composerNaturalHeight, setComposerNaturalHeight] = useState<
    number | null
  >(null);

  // A hint belongs to the discussion it was raised from. Reset during
  // render when the active discussion changes, the same pattern
  // useDiscussionExecution uses for its own per-discussion display state
  // (an effect calling setState in its body trips
  // react-hooks/set-state-in-effect).
  const [hintDiscussionId, setHintDiscussionId] = useState(activeDiscussionId);
  // Task 71 Stage 2. Which earlier turns go with the NEXT question only;
  // undefined is all of them, today's behaviour. Reset after a run and on
  // a discussion switch.
  const [contextChoice, setContextChoice] = useState<ContextChoice | undefined>(
    undefined,
  );
  // Task U31d (design part 11): the View bar's Context list, open or
  // closed, and the LLM's suggested ticks (Ask the LLM), which last until
  // the next Run, as the ticks do.
  const [contextOpen, setContextOpen] = useState(false);
  // Task U31e (11-D11): a Context line shows its answer at once, its
  // prompt at the top of the Transcript. The newest answer may be too
  // short to reach the top; then the Transcript scrolls as far as it can.
  const transcriptBox = useRef<HTMLDivElement>(null);
  // The Context line whose answer the Transcript last showed: a click on
  // a line, or (task U31f, U31e-D1) the newest answer after a Run, whether
  // the Context view is open or closed.
  const [shownTurnId, setShownTurnId] = useState<string | null>(null);
  // Asks the layout effect below to scroll; a new object each time, so the
  // same answer can be shown twice in a row.
  const [scrollRequest, setScrollRequest] = useState<{ id: string } | null>(
    null,
  );
  // Set when a Run succeeds: show the newest answer once it is in the
  // history, if it is a new one (a failed Run never sets this).
  const [showNewest, setShowNewest] = useState<{
    discussionId: string;
    before: string | null;
  } | null>(null);
  function showTurn(turnId: string) {
    setShownTurnId(turnId);
    setScrollRequest({ id: turnId });
  }
  // Task U31o (design 11.9): the Edit tab, open or closed (one of Context
  // and Edit at a time), and its deletes with Undo and Redo. After each
  // change the Discussion header's total and the Explorer's totals are
  // asked again (runEditToken); the Transcript, the Context list and the
  // Send line follow the history.
  const [editOpen, setEditOpen] = useState(false);
  const [runEditToken, setRunEditToken] = useState(0);
  const runEdits = useRunEdits({
    discussionId: activeDiscussionId,
    onRemoved: (discussionId, runId) => {
      execution.updateHistory(discussionId, (history) =>
        withRunRemoved(history, runId),
      );
      setShownTurnId((shown) => (shown === runId ? null : shown));
    },
    onRestored: (discussionId, run) => {
      execution.updateHistory(discussionId, (history) =>
        withRunRestored(history, run as unknown as PastResponse),
      );
    },
    onChanged: () => {
      setRunEditToken((t) => t + 1);
    },
  });
  function showTurnInTranscript(turnId: string) {
    const box = transcriptBox.current;
    const scroller = box?.querySelector<HTMLElement>(
      "[data-transcript-scroll]",
    );
    const entry = box?.querySelector<HTMLElement>(
      `[data-transcript-entry="${CSS.escape(turnId)}"]`,
    );
    if (!scroller || !entry) return;
    scroller.scrollTop +=
      entry.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }
  const [contextAdvice, setContextAdvice] = useState<ContextAdvice | null>(
    null,
  );
  if (activeDiscussionId !== hintDiscussionId) {
    setHintDiscussionId(activeDiscussionId);
    setFollowUpHint(null);
    setContextChoice(undefined);
    setContextAdvice(null);
    setShownTurnId(null);
    setShowNewest(null);
  }

  // Task 49. Clear the composer and point it at this response's own
  // follow-up question. Per response cell, so an older entry's Continue
  // surfaces that entry's question rather than the newest one.
  // Task 71 Stage 2. Continue, with the next question carrying only this
  // one earlier turn.
  function handleAskAbout(responseId: string, responseText: string) {
    setContextChoice({ turnIds: [responseId] });
    setContextAdvice(null);
    handleContinue(responseText);
  }

  // Task D17k. A Run refused for a rejected key: which service, or null.
  const runKeyProvider = execution.executionError
    ? rejectedKeyProvider(execution.executionErrorCode)
    : null;

  function openAccountKeys() {
    setAccountTab("keys");
    setShowAccount(true);
  }

  // Closing Account after saving a key for the service that refused the
  // last Run clears that error: the next Run uses the new key, and the
  // composer still holds the prompt.
  function closeAccount() {
    setShowAccount(false);
    setAccountTab(undefined);
    if (runKeyProvider && keysSaved.includes(runKeyProvider)) {
      execution.dismissExecutionError();
    }
    setKeysSaved([]);
  }

  function runWithChoice() {
    const discussionId = activeDiscussionId;
    const before = completedTurns.at(-1)?.id ?? null;
    const quick = openIsQuick;
    setShowNewest(null);
    // Task U31k (12-D11): a quick question sends its whole thread, under
    // the length limit; nothing is chosen there (no part 11, 12-D4).
    void execution.run(quick ? undefined : contextChoice).then((succeeded) => {
      if (succeeded) {
        setContextChoice(undefined);
        setContextAdvice(null);
        if (discussionId) setShowNewest({ discussionId, before });
        if (quick && discussionId) {
          // Sent and answered: no longer a draft to remove (12-D15).
          if (quickDraftRef.current === discussionId)
            quickDraftRef.current = null;
          // Task U31k (12-D9): titled from its first answer. Asked after
          // every answer: the server titles only one still called "New
          // quick question" (no model call otherwise), so a Run pressed
          // before the page knew the history cannot skip it.
          void nameQuickQuestion(discussionId);
          // The new follow-up's row (12-D17).
          setDiscussionListRefetchToken((t) => t + 1);
        }
      }
    });
  }

  async function nameQuickQuestion(discussionId: string) {
    try {
      const response = await fetch("/api/quick-questions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "name", discussionId }),
      });
      if (!response.ok) return;
      const { name } = (await response.json()) as { name: string };
      handleDiscussionRenamed(discussionId, name);
      setDiscussionListRefetchToken((t) => t + 1);
    } catch {
      // The quick question keeps its "New quick question" name.
    }
  }

  // Task U31g (12-D1): a new quick question, opened with an empty
  // Composer that has the keyboard.
  const [quickError, setQuickError] = useState<string | null>(null);
  // While one is being made, the buttons are off: the keyboard is still on
  // the button until the new quick question's Composer takes it, and a
  // space typed in that moment would press it again.
  const [quickBusy, setQuickBusy] = useState(false);
  const quickInFlight = useRef(false);
  async function newQuickQuestion() {
    if (quickInFlight.current) return;
    quickInFlight.current = true;
    setQuickBusy(true);
    setQuickError(null);
    try {
      const response = await fetch("/api/quick-questions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "new" }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        id?: string;
        notebook_id?: string;
        error?: string;
      };
      if (!response.ok || !body.id || !body.notebook_id) {
        setQuickError(
          body.error ?? "A new quick question could not be started.",
        );
        return;
      }
      // Task U31k (12-D15): opened, but not listed until it is sent.
      quickDraftRef.current = body.id;
      userActedRef.current = true;
      setGoneNotice(null);
      setActiveDiscussionId(body.id);
      setSelectedNotebookId(body.notebook_id);
      chooseNotebook(body.notebook_id);
      setComposerFocusToken((t) => t + 1);
    } catch {
      setQuickError("A new quick question could not be started. Try again.");
    } finally {
      quickInFlight.current = false;
      setQuickBusy(false);
    }
  }

  // Task U31k (12-D12, 12-D13): "New notebook from this". The notebook is
  // made at once, with the whole thread as its first discussion, and
  // opened there, ready to continue. The quick question stays.
  const notebookFromQuickInFlight = useRef(false);
  async function newNotebookFromQuick(discussionId: string) {
    if (notebookFromQuickInFlight.current) return;
    notebookFromQuickInFlight.current = true;
    setQuickError(null);
    try {
      const response = await fetch("/api/quick-questions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "notebook", discussionId }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        notebookId?: string;
        discussionId?: string;
        error?: string;
      };
      if (!response.ok || !body.notebookId || !body.discussionId) {
        setQuickError(
          body.error ??
            "A notebook could not be made from this quick question.",
        );
        return;
      }
      setDiscussionListRefetchToken((t) => t + 1);
      handleDiscussionSelected(body.discussionId, body.notebookId);
      setComposerFocusToken((t) => t + 1);
    } catch {
      setQuickError(
        "A notebook could not be made from this quick question. Try again.",
      );
    } finally {
      notebookFromQuickInFlight.current = false;
    }
  }

  // Task U31k (12-D17): a follow-up's row opens its quick question (which
  // makes it the current one, 12-D16) and shows that follow-up once the
  // thread is loaded.
  const [pendingTurnId, setPendingTurnId] = useState<string | null>(null);
  function handleFollowUpSelected(
    discussionId: string,
    notebookId: string,
    turnId: string,
  ) {
    handleDiscussionSelected(discussionId, notebookId);
    setPendingTurnId(turnId);
  }

  // Task U31k (12-D15): opening Quick questions removes the empty quick
  // questions earlier prototypes left (and any new one left unsent), but
  // never the one open here.
  const quickIsCurrent =
    quickNotebookId !== null && currentNotebookId === quickNotebookId;
  useEffect(() => {
    if (!quickIsCurrent) return;
    let cancelled = false;
    void fetch("/api/quick-questions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "tidy",
        keep: quickDraftRef.current ?? activeDiscussionId,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { removed?: string[] } | null) => {
        if (!cancelled && body?.removed?.length)
          setDiscussionListRefetchToken((t) => t + 1);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // Once each time Quick questions becomes current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickIsCurrent]);

  function handleContinue(responseText: string) {
    const question = extractFollowUpQuestion(responseText);
    // Null when nothing question-like was found, which restores the
    // standard hint rather than inventing one.
    setFollowUpHint(question ? followUpPlaceholder(question) : null);
    execution.clearComposerForFollowUp();
    setComposerFocusToken((t) => t + 1);
  }

  // Task 43 item 1: one gate, two triggers. The header Run button and the
  // composer's Cmd+Enter keymap both read this, so they cannot disagree
  // about whether a run is allowed -- the shortcut is inert in exactly
  // the cases the button is disabled, rather than being a second, subtly
  // different rule that drifts.
  // Task 71 Stage 2. The earlier turns a question can carry (completed
  // ones; never-run imports are never sent), and what the next question
  // would send, for the line under the prompt box.
  const completedTurns = execution.history.filter(
    (e) => (e.prompt_text ?? "").trim() && (e.response ?? "").trim(),
  );
  // Task U31g (design part 12): Quick questions takes no part in part 11
  // (12-D4): no View bar. Task U31k (12-D10): a quick question is a
  // thread, so an answered one takes follow-ups like any discussion.
  const openIsQuick =
    !!activeDiscussionId &&
    execution.notebookId !== null &&
    execution.notebookId === quickNotebookId;
  const ownNotebooks = sortForNotebookBar(
    (barNotebooks ?? []).filter((n) => !isQuickQuestionsNotebook(n)),
  );
  const [copyTarget, setCopyTarget] = useState<CopyTarget | null>(null);

  // Task U31f (U31e-D1): once the Run's answer is in the history, show it
  // at the top of the Transcript and mark its line. Derived during render
  // (not in an effect) as React asks; the scroll itself is the layout
  // effect below, after the new answer is in the page.
  const newestTurn = completedTurns.at(-1);
  if (
    showNewest &&
    showNewest.discussionId === activeDiscussionId &&
    newestTurn &&
    newestTurn.id !== showNewest.before
  ) {
    setShowNewest(null);
    showTurn(newestTurn.id);
  }
  if (pendingTurnId && completedTurns.some((t) => t.id === pendingTurnId)) {
    setPendingTurnId(null);
    showTurn(pendingTurnId);
  }
  useLayoutEffect(() => {
    if (scrollRequest) showTurnInTranscript(scrollRequest.id);
  }, [scrollRequest]);
  // Task 81 Stage 2: Claude or ChatGPT, and the tier.
  const llm = useLlmChoice();

  const historyPlan = useHistoryPlan(
    activeDiscussionId,
    execution.content,
    contextChoice,
    execution.history.length,
    true,
    `${llm.provider}:${llm.tier}`,
  );

  // Task U31c, 4-D4: which of Import, Settings and About are in the More
  // menu, from the Top bar's own width. Everything is shown until the
  // first measurement (and on the server, which has no width).
  const topBarRef = useRef<HTMLElement>(null);
  const [topBarWidth, setTopBarWidth] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const bar = topBarRef.current;
    if (!bar) return;
    const measure = () => {
      const style = getComputedStyle(bar);
      setTopBarWidth(
        bar.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  const moved = movedIntoMore(topBarWidth);
  // Task U31g: Quick questions has no Settings (no system prompt).
  const settingsDisabled =
    !activeDiscussionId || !execution.notebookId || openIsQuick;

  // Task U31m (2-D2): pact-web's own state, shown by the dot in the Run
  // button: running while a Run is going in this tab, or in another tab
  // or window (the execution lock, polled by the Explorer every 3
  // seconds). The lock is taken as released the moment this tab's own
  // Run ends, so the button does not stay "Running…" until the next poll.
  const [lockDiscussionId, setLockDiscussionId] = useState<string | null>(null);
  // Task U31q: the server releases the run lock just after it has sent
  // the answer (next/server's after()), so a poll answered in that moment
  // still reports this tab's own, ending Run. Taken as the red dot, it
  // disabled Run and locked the Context view (closing an open Answer
  // menu) until the next poll. For a few seconds after this tab's own Run
  // ends, a lock report is that Run's own lock still being released. A
  // Run started meanwhile elsewhere shows on the poll after; until then
  // its lock still refuses a second Run (409).
  const ownRunEndedAtRef = useRef(0);
  const wasLoadingRef = useRef(execution.loading);
  useEffect(() => {
    if (wasLoadingRef.current && !execution.loading) {
      ownRunEndedAtRef.current = Date.now();
    }
    wasLoadingRef.current = execution.loading;
  }, [execution.loading]);
  function lockSeen(discussionId: string | null) {
    if (
      discussionId !== null &&
      Date.now() - ownRunEndedAtRef.current < OWN_LOCK_RELEASE_MS
    ) {
      setLockDiscussionId(null);
      return;
    }
    setLockDiscussionId(discussionId);
  }
  const [ownRunSeen, setOwnRunSeen] = useState(execution.loading);
  if (ownRunSeen !== execution.loading) {
    setOwnRunSeen(execution.loading);
    if (!execution.loading) setLockDiscussionId(null);
  }
  const pactRunning = execution.loading || lockDiscussionId !== null;

  // Task U31q (U31p-D2): while the dot is red for a Run in another tab
  // or window (the run lock), the Run button and Command-Return start
  // nothing; both work again when the dot turns green.
  const canRun =
    !execution.loading &&
    lockDiscussionId === null &&
    // A provider switch is saved before the next run, so the run goes
    // where the dropdown says.
    !llm.saving &&
    !!activeDiscussionId &&
    !isEmptyDoc(execution.content);

  return (
    <>
      <SettingsDialog
        notebookId={execution.notebookId}
        provider={llm.provider}
        open={showSettings}
        onClose={() => setShowSettings(false)}
        refineDraft={
          refine.draft && refine.draft.notebookId === execution.notebookId
            ? refine.draft.text
            : ""
        }
        onRefineDraftChange={(text, onlyIf) => {
          const notebookId = execution.notebookId;
          if (notebookId) holdRefineDraft(notebookId, text, onlyIf);
        }}
        onOpenKeys={openAccountKeys}
      />
      <CopyToNotebookDialog
        running={pactRunning}
        target={copyTarget}
        notebooks={ownNotebooks}
        onCancel={() => setCopyTarget(null)}
        onCopied={() => setDiscussionListRefetchToken((t) => t + 1)}
        onOpen={(result) => {
          setCopyTarget(null);
          handleDiscussionSelected(result.discussionId, result.notebookId);
        }}
      />
      <NewNotebookDialog
        running={pactRunning}
        open={showNewNotebook}
        onClose={() => setShowNewNotebook(false)}
        onNotebookCreated={handleNotebookCreated}
        onDiscussionCreated={handleDiscussionCreated}
      />
      <AccountDialog
        open={showAccount}
        onClose={closeAccount}
        initialTab={accountTab}
        onKeySaved={(provider) =>
          setKeysSaved((saved) =>
            saved.includes(provider) ? saved : [...saved, provider],
          )
        }
      />
      <ModelTierDialog
        open={showModelTier}
        provider={llm.provider}
        onClose={() => {
          setShowModelTier(false);
          llm.reread();
        }}
      />
      {showAbout && (
        <AboutDialog build={build} onClose={() => setShowAbout(false)} />
      )}
      <PactDropZone
        onFiles={(files) => void runImport(files, { fromDrop: true })}
      />
      {/* Task 75: the visible height, not 100vh -- on an iPad 100vh
          ignores the on-screen keyboard. See useVisibleViewportHeight. */}
      {/* Task U31b (design article "pact-web redesign"): the Notebook bar
          (10) and the Explorer (1) are one unit of fixed width (1-D1),
          shrunk away together by dragging the Explorer's right edge to
          the left and brought back with the handle left behind (1-D2).
          The Explorer hint panel (1.1) is gone (1.1-D1): the Explorer
          takes the unit's whole height, and a long list of discussions
          scrolls inside it (3-D1). */}
      <div
        data-workspace
        style={{
          display: "flex",
          height: "var(--visible-height, 100dvh)",
        }}
      >
        <ExplorerUnit>
          {/* Task U31c, 1-D3: one "Explorer" heading over both left
              panels, the Notebook bar (10) and the Explorer (1). */}
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <h2 className="explorer-heading">Explorer</h2>
            <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
              <NotebookBar
                notebooks={barNotebooks}
                currentNotebookId={currentNotebookId}
                onChoose={handleNotebookChosenInBar}
                onNewNotebook={openNewNotebook}
                running={pactRunning}
              />
              <div
                data-explorer-column
                // Task U31j (1-D4): the Explorer takes what the divider
                // leaves beside the Notebook bar, down to nothing.
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  height: "100%",
                }}
              >
                <TouchScroll>
                  <Explorer
                    activeDiscussionId={activeDiscussionId}
                    selectedNotebookId={selectedNotebookId}
                    onSelect={handleDiscussionSelected}
                    onNotebookSelected={handleNotebookSelected}
                    onNotebookDeleted={handleNotebookDeleted}
                    onDiscussionDeleted={handleDiscussionDeleted}
                    onDiscussionRenamed={handleDiscussionRenamed}
                    onNotebookRenamed={handleNotebookRenamed}
                    onDiscussionCreated={handleDiscussionCreated}
                    isRunning={execution.loading}
                    refetchToken={discussionListRefetchToken}
                    rollupsToken={runEditToken}
                    onOpenItemGone={handleOpenItemGone}
                    onNotebookCountChange={setNotebookCount}
                    chosenNotebookId={chosenNotebookId}
                    onNewQuickQuestion={() => void newQuickQuestion()}
                    quickBusy={quickBusy}
                    onCopyToNotebook={(discussionId, name) =>
                      setCopyTarget({ discussionId, name })
                    }
                    onNewNotebookFromQuick={(discussionId) =>
                      void newNotebookFromQuick(discussionId)
                    }
                    onSelectFollowUp={handleFollowUpSelected}
                    onFirstLoad={applyStart}
                    onExecutingChange={lockSeen}
                    pactRunning={pactRunning}
                    onNotebooksChange={(notebooks, current) => {
                      setBarNotebooks(notebooks);
                      setCurrentNotebookId(current);
                    }}
                  />
                </TouchScroll>
              </div>
            </div>
          </div>
        </ExplorerUnit>
        <div
          data-work-area
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {/* Task 44 item C removed the visible "Switched in X.Xs" text --
              dev-era instrumentation that a user has no use for. The
              measurement itself stays, as a data attribute, because it
              was never only a display: nine E2E specs waited on that text
              as their "the discussion-switch effect has finished" signal
              (it is set at the very end of saveThenLoad, which is exactly
              what makes it a reliable one), and deleting it outright
              would have removed real synchronisation from those specs
              rather than the debug text they incidentally used.

              An attribute rather than visually-hidden text: hidden text
              would still be announced by a screen reader, which is the
              same problem in a less visible form. It carries the rounded
              duration rather than a bare boolean so
              switch-timing-indicator.spec.ts can still assert its actual
              invariant -- that the value updates on each subsequent
              switch -- instead of having that coverage deleted. */}
          {/* Task U31c (design article "pact-web redesign", part 4): the
              Top bar. One row of controls of the same width (4-D1), without
              the word PACT (4-D3), the Provider choice showing only Claude
              or ChatGPT (4-D2), and never a second row (4-D4): when the
              window is too narrow for all of them, Import, Settings and
              Help (About before U31i), in that order, move into the More menu at the right
              end (lib/topBar.ts). Messages that used to sit in the bar (an
              import's progress, a failed Provider change) are in a strip
              under it. */}
          <header
            ref={topBarRef}
            className="top-bar"
            data-top-bar
            style={
              {
                "--top-bar-control-width": `${Number.isFinite(topBarWidth) ? controlWidth(topBarWidth) : 100}px`,
              } as React.CSSProperties
            }
            data-switch-ms={
              execution.lastSwitchDurationMs === null
                ? undefined
                : Math.round(execution.lastSwitchDurationMs)
            }
          >
            {/* Task 95: pressing New Notebook clears the notice too,
                even if the dialog is then cancelled. */}
            {/* Task U31m (2-D3): during a Run the dialog still opens
                (Refine with AI works, task 98); its Create notebook waits
                until the Run ends (NewNotebookDialog.tsx). */}
            <button
              type="button"
              className="top-bar-control"
              onClick={openNewNotebook}
            >
              New Notebook
            </button>
            {/* Acts on whatever discussion is currently selected, using
                whatever content is in that discussion's composer. Disabled
                with no discussion selected or with nothing worth running —
                execution.content is the same live state the composer's
                editor is bound to. This is the sole run trigger — see
                Composer.tsx for why the composer has none of its own. */}
            {/* Task U31m (2-D2): the running/idle dot, before the word:
                green and "Run" when pact-web is idle, red and "Running…"
                while a Run is going, here or in another tab. Enabled and
                disabled as before (canRun); while this tab's own Run
                holds it disabled it is not dimmed, so the red dot reads
                as red (globals.css). */}
            <button
              type="button"
              className="top-bar-control top-bar-run"
              onClick={runWithChoice}
              disabled={!canRun}
              data-running={pactRunning ? "true" : undefined}
              title={pactRunning ? WAIT_FOR_RUN : undefined}
            >
              <span
                aria-hidden="true"
                className="run-status-dot"
                data-status-dot={pactRunning ? "running" : "idle"}
              />
              {pactRunning ? "Running…" : "Run"}
            </button>
            {/* The status in words for a screen reader, and the one
                role="status" on the main screen (it was on the Notebook
                row until task U31m). Visually hidden. */}
            <span
              role="status"
              data-pact-status={pactRunning ? "running" : "idle"}
              aria-label={
                pactRunning
                  ? "Running: a Run is going"
                  : "Idle: no Run is going"
              }
              className="visually-hidden"
            >
              {pactRunning ? "Running" : "Idle"}
            </span>
            {!moved.includes("import") && (
              <button
                type="button"
                className="top-bar-control"
                onClick={() => void handleImportClick()}
              >
                Import
              </button>
            )}
            <input
              ref={importFileInputRef}
              type="file"
              accept=".pact"
              multiple
              style={{ display: "none" }}
              onChange={handleImportFileSelected}
            />
            {/* Disabled with no active discussion: execution.notebookId is
                only set once a discussion's own load resolves (see
                useDiscussionExecution.ts). Task 88: activeDiscussionId too,
                as Run does, since it is cleared in the same render as Task
                84's "deleted in another tab" message. */}
            {!moved.includes("settings") && (
              <button
                type="button"
                className="top-bar-control"
                onClick={() => setShowSettings(true)}
                disabled={settingsDisabled}
              >
                Settings
              </button>
            )}
            <button
              type="button"
              className="top-bar-control"
              onClick={() => setShowAccount(true)}
            >
              Account
            </button>
            {/* Task 81 Stage 2: which service answers the next run. Claude
                is the default; the choice is saved on the user, like the
                tier. Task U31c (4-D2): the choice shows only the provider;
                the model the tier means there is shown by Model (its
                dialog, and both controls' tooltips). */}
            <button
              type="button"
              className="top-bar-control"
              title={`Model: ${tierModel(llm.tier, llm.provider)}`}
              onClick={() => setShowModelTier(true)}
            >
              Model
            </button>
            {/* Task 85: grey like the buttons beside it (globals.css). */}
            <span className="top-bar-control top-bar-select">
              <select
                className="toolbar-select"
                aria-label="Provider"
                title={`Provider: ${LLM_PROVIDERS[llm.provider].label} (${tierModel(llm.tier, llm.provider)})`}
                value={llm.provider}
                disabled={llm.saving}
                onChange={(e) => {
                  if (isLlmProviderId(e.target.value)) {
                    void llm.choose(e.target.value);
                  }
                }}
              >
                {(["anthropic", "openai"] as const).map((id) => (
                  <option key={id} value={id}>
                    {LLM_PROVIDERS[id].label}
                  </option>
                ))}
              </select>
            </span>
            {/* Task U31b, 1.2-D2: About, at the right end. Task U31i
                (9-D1): About is now Help, a small menu with Report a
                problem… and About pact-web, in the same place. */}
            {!moved.includes("help") && (
              <RowMenu
                label="Help"
                keepsFocus
                trigger={{
                  className: "top-bar-control top-bar-end",
                  title: "Help: report a problem, or about pact-web",
                  content: (
                    <>
                      Help <span aria-hidden="true">▾</span>
                    </>
                  ),
                }}
                items={[
                  {
                    label: REPORT_PROBLEM_LABEL,
                    icon: "report",
                    onSelect: openReportProblem,
                  },
                  {
                    label: ABOUT_LABEL,
                    icon: "about",
                    onSelect: () => setShowAbout(true),
                  },
                ]}
              />
            )}
            {moved.length > 0 && (
              <RowMenu
                label="More"
                keepsFocus={moved.includes("help")}
                trigger={{
                  // At the right end; after Help while Help is shown.
                  className: moved.includes("help")
                    ? "top-bar-control top-bar-end"
                    : "top-bar-control",
                  title: "More: " + moved.map((m) => MOVED_LABEL[m]).join(", "),
                  content: (
                    <>
                      More <span aria-hidden="true">▾</span>
                    </>
                  ),
                }}
                // Task U31i (9-D1): Help's two items go into More as they
                // are, not as a menu inside the menu.
                items={moved.flatMap((m): RowMenuItem[] =>
                  m === "import"
                    ? [
                        {
                          label: "Import",
                          icon: "import" as const,
                          onSelect: () => void handleImportClick(),
                        },
                      ]
                    : m === "settings"
                      ? [
                          {
                            label: "Settings",
                            icon: "settings" as const,
                            disabled: settingsDisabled,
                            onSelect: () => setShowSettings(true),
                          },
                        ]
                      : [
                          {
                            label: REPORT_PROBLEM_LABEL,
                            icon: "report" as const,
                            onSelect: openReportProblem,
                          },
                          {
                            label: ABOUT_LABEL,
                            icon: "about" as const,
                            onSelect: () => setShowAbout(true),
                          },
                        ],
                )}
              />
            )}
          </header>
          {(llm.error || importProgress || importSummary) && (
            <div className="top-bar-notices" data-top-bar-notices>
              {llm.error && (
                <span role="alert" style={{ color: "var(--danger)" }}>
                  {llm.error}
                </span>
              )}
              <ImportStatus
                progress={importProgress}
                summary={importSummary}
                onDismiss={() => setImportSummary(null)}
              />
            </div>
          )}
          {/* Task 37: pact-mac's discussion-name/run-status row, which sits
              directly above the composer. Deliberately a sibling ABOVE the
              vertical Group rather than a child of the composer's own
              Panel: inside that Panel it would eat into the composer's
              draggable 140px and could be dragged out of existence
              entirely, and it isn't itself resizable content. flexShrink
              comes from the component's own root. */}
          {goneNotice ? (
            <GoneNotice notice={goneNotice} notebookCount={notebookCount} />
          ) : (
            <>
              <ComposerHeader
                discussionId={activeDiscussionId}
                discussionName={execution.discussionName}
                // The same `loading` that already gates the Run button above,
                // so the status dot and the Run button can never disagree
                // about whether this discussion is running.
                isRunning={execution.loading}
                refreshToken={runEditToken}
              />
              {runKeyProvider && execution.executionError && (
                <RunKeyError
                  message={execution.executionError}
                  onOpenKeys={openAccountKeys}
                  onDismiss={execution.dismissExecutionError}
                />
              )}
              {quickError && (
                <p
                  role="alert"
                  style={{ color: "var(--danger)", margin: "4px 12px" }}
                >
                  {quickError}
                </p>
              )}
              {/* Task U20a: the composer and the discussion content, with a
              drag handle between them (ComposerSplit). The composer is as
              tall as its prompt, up to a cap, until the handle is dragged;
              the response panel takes the rest. This replaces a nested
              react-resizable-panels Group, whose percentage sizes drifted
              whenever the workspace changed height (the iPad keyboard),
              leaving Nik's iPad at a fixed 76/24 split. A dragged size
              lasts for this page only, as the sidebar split does --
              persisting layouts stays behind 3.13 decision 4. */}
              <ComposerSplit
                composerNaturalHeight={composerNaturalHeight}
                composer={
                  <Composer
                    discussionId={activeDiscussionId}
                    content={execution.content}
                    contentVersion={execution.contentVersion}
                    onContentChange={execution.setContent}
                    // Guarded by the same `canRun` as the Run button, so a
                    // Cmd+Enter with an empty composer, no discussion, or a
                    // run already in flight does nothing -- it does not queue
                    // a second run or fight the execution lock.
                    onSubmit={() => {
                      if (canRun) runWithChoice();
                    }}
                    placeholderOverride={followUpHint}
                    // Task U31j (12-D7): Quick questions' own hint.
                    placeholderLead={
                      !openIsQuick
                        ? null
                        : completedTurns.length > 0
                          ? QUICK_FOLLOW_UP_HINT_LEAD
                          : QUICK_QUESTION_HINT_LEAD
                    }
                    focusToken={composerFocusToken}
                    onNaturalHeightChange={setComposerNaturalHeight}
                  />
                }
                response={
                  <div
                    style={{
                      height: "100%",
                      display: "flex",
                      flexDirection: "column",
                    }}
                  >
                    {/* Task U31d (design part 11): the View bar, between
                        the Composer and the Transcript. */}
                    {!openIsQuick && (
                      <ViewBar
                        open={contextOpen}
                        onOpenChange={(open) => {
                          setContextOpen(open);
                          if (open) setEditOpen(false);
                        }}
                        editOpen={editOpen}
                        onEditOpenChange={(open) => {
                          setEditOpen(open);
                          if (open) setContextOpen(false);
                        }}
                        editLocked={pactRunning}
                        editPanel={
                          <EditView
                            turns={completedTurns}
                            edits={runEdits}
                            locked={pactRunning}
                            shownId={shownTurnId}
                            onShowTurn={showTurn}
                          />
                        }
                        turns={completedTurns}
                        choice={contextChoice}
                        onChoiceChange={setContextChoice}
                        plan={historyPlan}
                        discussionId={activeDiscussionId}
                        promptText={docToPlainText(execution.content)}
                        advice={contextAdvice}
                        onAdvice={setContextAdvice}
                        onOpenKeys={openAccountKeys}
                        runDisabled={execution.loading}
                        shownId={shownTurnId}
                        onShowTurn={showTurn}
                        // Task U31i (11-D13): Continue and "Ask about this
                        // answer only" start from an Answer line's menu.
                        onContinueFrom={(turn) =>
                          handleContinue(turn.response ?? "")
                        }
                        onAskAboutOnly={(turn) =>
                          handleAskAbout(turn.id, turn.response ?? "")
                        }
                      />
                    )}
                    <div ref={transcriptBox} style={{ flex: 1, minHeight: 0 }}>
                      <TouchScroll>
                        <DiscussionContent
                          discussionId={activeDiscussionId}
                          history={execution.history}
                          streamedResponse={execution.streamedResponse}
                          streamedResponseCreatedAt={
                            execution.streamedResponseCreatedAt
                          }
                          isStreaming={execution.isStreaming}
                          // Same `loading` as the Run button and ComposerHeader's
                          // status dot -- task 42 Part C reuses it rather than
                          // introducing a third source of truth for "is it running".
                          isRunning={execution.loading}
                          // Task D17k: a refused key is shown above the
                          // composer instead (RunKeyError), not here too.
                          executionError={
                            runKeyProvider ? null : execution.executionError
                          }
                          notebookCount={notebookCount}
                        />
                      </TouchScroll>
                    </div>
                  </div>
                }
              />
            </>
          )}
        </div>
      </div>
    </>
  );
}
