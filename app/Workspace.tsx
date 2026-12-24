"use client";

import { ContextDialog } from "./ContextDialog";
import { contextSummary } from "./contextSummary";
import { useHistoryPlan } from "./useHistoryPlan";
import type { ContextChoice } from "@/lib/historyPlan";
import { useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { NotebookCreator } from "./NotebookCreator";
import { Explorer } from "./Explorer";
import { NotebookBar, type NotebookBarEntry } from "./NotebookBar";
import {
  readRememberedNotebookId,
  rememberNotebookId,
} from "@/lib/notebookBar";
import { Composer } from "./Composer";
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
import { useDiscussionExecution } from "./useDiscussionExecution";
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
// The sidebar/main-panel split uses react-resizable-panels. (The
// composer/discussion-content split used it too until task U20a, which
// moved it to ComposerSplit.tsx: there the library's percentage sizes
// drifted with the iPad keyboard.) It uses react-resizable-panels (Group/Panel/Separator — this app's
// installed version, v4, renamed from the older PanelGroup/
// PanelResizeHandle names still shown in a lot of older docs/tutorials)
// rather than hand-rolled drag math: zero dependencies, 22M+ weekly
// downloads, published days before this was written. minSize/maxSize are
// plain pixel values — session-only, matching 3.13 decision 4's
// still-deferred persisted-UI-preference boundary (no localStorage/
// defaultLayout wiring here).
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
    <div style={{ height: "100%", overflowY: "auto", touchAction: "pan-y" }}>
      {children}
    </div>
  );
}

export function Workspace({
  initialDiscussionId,
}: {
  initialDiscussionId: string | null;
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
  const [chosenNotebookId, setChosenNotebookId] = useState<string | null>(
    readRememberedNotebookId,
  );
  const [barNotebooks, setBarNotebooks] = useState<NotebookBarEntry[] | null>(
    null,
  );
  const [currentNotebookId, setCurrentNotebookId] = useState<string | null>(
    null,
  );
  function chooseNotebook(notebookId: string) {
    setChosenNotebookId(notebookId);
    rememberNotebookId(notebookId);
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

  const execution = useDiscussionExecution(activeDiscussionId);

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
  ) {
    setGoneNotice(null);
    if (
      activeDiscussionId &&
      deletedDiscussionIds.includes(activeDiscussionId)
    ) {
      setActiveDiscussionId(null);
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

  function handleDiscussionRenamed(discussionId: string, name: string) {
    setGoneNotice(null);
    if (activeDiscussionId === discussionId) {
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
  const [showContextDialog, setShowContextDialog] = useState(false);
  if (activeDiscussionId !== hintDiscussionId) {
    setHintDiscussionId(activeDiscussionId);
    setFollowUpHint(null);
    setContextChoice(undefined);
  }

  // Task 49. Clear the composer and point it at this response's own
  // follow-up question. Per response cell, so an older entry's Continue
  // surfaces that entry's question rather than the newest one.
  // Task 71 Stage 2. Continue, with the next question carrying only this
  // one earlier turn.
  function handleAskAbout(responseId: string, responseText: string) {
    setContextChoice({ turnIds: [responseId] });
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
    void execution.run(contextChoice).then((succeeded) => {
      if (succeeded) setContextChoice(undefined);
    });
  }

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

  const canRun =
    !execution.loading &&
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
      <NewNotebookDialog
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
      <ContextDialog
        open={showContextDialog}
        turns={completedTurns}
        choice={contextChoice}
        discussionId={activeDiscussionId}
        content={execution.content}
        onCancel={() => setShowContextDialog(false)}
        onDone={(choice) => {
          setContextChoice(choice);
          setShowContextDialog(false);
        }}
      />
      <ModelTierDialog
        open={showModelTier}
        provider={llm.provider}
        onClose={() => {
          setShowModelTier(false);
          llm.reread();
        }}
      />
      <PactDropZone
        onFiles={(files) => void runImport(files, { fromDrop: true })}
      />
      {/* Task 75: the visible height, not 100vh -- on an iPad 100vh
          ignores the on-screen keyboard. See useVisibleViewportHeight. */}
      {/* Task U31a: area 10, the Notebook bar, as a fixed column at the
          far left; the resizable Explorer and work area to its right are
          unchanged. */}
      <div
        style={{
          display: "flex",
          height: "var(--visible-height, 100dvh)",
        }}
      >
        <NotebookBar
          notebooks={barNotebooks}
          currentNotebookId={currentNotebookId}
          onChoose={handleNotebookChosenInBar}
        />
        <Group
          orientation="horizontal"
          style={{ height: "100%", flex: 1, minWidth: 0 }}
        >
          <Panel defaultSize={280} minSize={180} maxSize={560}>
            {/* Task 43 item 2. The Explorer/NotebookCreator boundary was a
              plain <hr />: the two shared the sidebar with no way to trade
              space between them, so a notebook list of any real length
              pushed the creator form off the bottom, and the tree still
              could not be grown to use the room it needed.

              Nested INSIDE the sidebar panel rather than added to the
              outer horizontal Group -- as siblings of the main panel these
              two would have become a third and fourth column, not a
              vertical split of the sidebar. The outer panel therefore
              drops its own overflowY; each inner panel scrolls itself, so
              the separator stays put instead of scrolling away with the
              tree. minHeight: 0 for the same reason the composer/content
              Group below needs it -- without it a flex child is floored at
              its content height and the Group cannot shrink. */}
            <Group
              orientation="vertical"
              style={{ height: "100%", minHeight: 0 }}
            >
              <Panel minSize={96}>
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
                    onOpenItemGone={handleOpenItemGone}
                    onNotebookCountChange={setNotebookCount}
                    chosenNotebookId={chosenNotebookId}
                    onNotebooksChange={(notebooks, current) => {
                      setBarNotebooks(notebooks);
                      setCurrentNotebookId(current);
                    }}
                  />
                </TouchScroll>
              </Panel>
              {/* Same 4px/#ccc treatment as the other two separators;
                row-resize because this Group stacks vertically. */}
              <Separator
                style={{
                  height: 4,
                  cursor: "row-resize",
                  background: "var(--divider)",
                }}
              />
              <Panel defaultSize={220} minSize={96}>
                <TouchScroll>
                  <NotebookCreator
                    selectedNotebookId={selectedNotebookId}
                    onNotebookCreated={handleNotebookCreated}
                    onDiscussionCreated={handleDiscussionCreated}
                  />
                </TouchScroll>
              </Panel>
            </Group>
          </Panel>
          <Separator
            style={{
              width: 4,
              cursor: "col-resize",
              background: "var(--divider)",
            }}
          />
          <Panel
            style={{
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
            {/* Task 85: a flex row with a real gap and a 12px inset, so the
              buttons stand apart (the old {" "} text spaces gave about 4px)
              and PACT lines up with the discussion name below it. It
              still wraps when the window is too narrow for one line. */}
            <header
              style={{
                flexShrink: 0,
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "6px 10px",
                padding: "6px 12px",
              }}
              data-switch-ms={
                execution.lastSwitchDurationMs === null
                  ? undefined
                  : Math.round(execution.lastSwitchDurationMs)
              }
            >
              <strong>PACT</strong>{" "}
              {/* Task 95: pressing New Notebook clears the notice too,
                even if the dialog is then cancelled. */}
              <button
                type="button"
                onClick={() => {
                  setGoneNotice(null);
                  setShowNewNotebook(true);
                }}
              >
                New Notebook
              </button>{" "}
              {/* Acts on whatever discussion is currently selected, using
                whatever content is in that discussion's composer. Disabled
                with no discussion selected (matching how the other header
                buttons gate on their own applicability) or with nothing
                worth running — execution.content is the same live state
                the composer's editor is bound to, so this reacts to every
                keystroke/image-insert and to a discussion switch's
                restored draft with no separate wiring. This is the sole
                run trigger — see Composer.tsx for why the composer no
                longer has one of its own. */}
              <button type="button" onClick={runWithChoice} disabled={!canRun}>
                {execution.loading ? "Running..." : "Run"}
              </button>{" "}
              <button type="button" onClick={() => void handleImportClick()}>
                Import
              </button>{" "}
              <input
                ref={importFileInputRef}
                type="file"
                accept=".pact"
                multiple
                style={{ display: "none" }}
                onChange={handleImportFileSelected}
              />{" "}
              {/* Disabled with no active discussion, matching the other
                header buttons' own gating -- execution.notebookId is only
                ever set once a discussion's own load resolves (see
                useDiscussionExecution.ts), so this can't be enabled ahead
                of there being a real notebook to edit.

                Task 88: activeDiscussionId too, as Run does. notebookId
                is emptied only after the outgoing draft save returns
                (one round trip), so on its own it left Settings clickable
                for about a second after Task 84's "deleted in another
                tab" message. activeDiscussionId is cleared in the same
                render as the message. */}
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                disabled={!activeDiscussionId || !execution.notebookId}
              >
                Settings
              </button>{" "}
              <button type="button" onClick={() => setShowAccount(true)}>
                Account
              </button>{" "}
              {/* Task 81 Stage 2. Which service answers the next run, with
                the model the tier means there, as in pact-mac's composer
                toolbar. Claude is the default; the choice is saved on the
                user, like the tier.

                Model and the dropdown are one unit that wraps as a whole
                (Nik's Preview test, 0675cf1): as plain inline siblings, a
                window under about 1,075px wide left Model at the end of the
                first line and moved the dropdown alone to the start of a
                second one, under PACT, where it was not found. The visible
                "Provider:" says what the box is. */}
              <span
                data-model-controls
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 10,
                  whiteSpace: "nowrap",
                  verticalAlign: "middle",
                }}
              >
                <button type="button" onClick={() => setShowModelTier(true)}>
                  Model
                </button>
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  Provider:
                  {/* Task 85: grey like the buttons beside it (globals.css). */}
                  <select
                    className="toolbar-select"
                    aria-label="Provider"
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
                        {LLM_PROVIDERS[id].label} · {tierModel(llm.tier, id)}
                      </option>
                    ))}
                  </select>
                </label>
              </span>{" "}
              {llm.error && (
                <span role="alert" style={{ color: "var(--danger)" }}>
                  {llm.error}
                </span>
              )}{" "}
              <ImportStatus
                progress={importProgress}
                summary={importSummary}
                onDismiss={() => setImportSummary(null)}
              />
            </header>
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
                />
                {runKeyProvider && execution.executionError && (
                  <RunKeyError
                    message={execution.executionError}
                    onOpenKeys={openAccountKeys}
                    onDismiss={execution.dismissExecutionError}
                  />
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
                      focusToken={composerFocusToken}
                      onNaturalHeightChange={setComposerNaturalHeight}
                    />
                  }
                  below={
                    historyPlan?.showHint && (
                      <div
                        data-context-line
                        style={{
                          display: "flex",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 8,
                          padding: "4px 8px",
                          fontSize: "0.85em",
                          color: "var(--text-secondary)",
                        }}
                      >
                        <span data-context-summary>
                          {contextChoice ? "Your choice. " : ""}
                          {contextSummary(historyPlan)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowContextDialog(true)}
                        >
                          Choose…
                        </button>
                        {contextChoice && (
                          <button
                            type="button"
                            onClick={() => setContextChoice(undefined)}
                          >
                            Send all turns
                          </button>
                        )}
                      </div>
                    )
                  }
                  response={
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
                        onContinue={handleContinue}
                        onAskAbout={handleAskAbout}
                        // Task D17k: a refused key is shown above the
                        // composer instead (RunKeyError), not here too.
                        executionError={
                          runKeyProvider ? null : execution.executionError
                        }
                        notebookCount={notebookCount}
                      />
                    </TouchScroll>
                  }
                />
              </>
            )}
          </Panel>
        </Group>
      </div>
    </>
  );
}
