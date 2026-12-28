import type { SavedScenarioRecord } from '../utils/scenarioLibrary';

export interface LibraryModalCallbacks {
  readonly onSaveCurrent: (title: string, notes: string) => void;
  readonly onLoadRecord: (record: SavedScenarioRecord) => void;
  readonly onRenameRecord: (id: string, newTitle: string) => void;
  readonly onDuplicateRecord: (id: string) => void;
  readonly onDeleteRecord: (id: string) => void;
  readonly onExportLibrary: () => void;
  readonly onImportLibrary: (jsonText: string) => void;
}

/**
 * Zero-backend Local Scenario Library modal with Save/Load/Rename/Duplicate/Delete,
 * JSON library Export/Import, and 3 built-in curated Starter Studies.
 */
export class ScenarioLibraryModal {
  readonly element: HTMLElement;
  private readonly callbacks: LibraryModalCallbacks;
  private readonly titleInput: HTMLInputElement;
  private readonly notesInput: HTMLInputElement;
  private readonly userListEl: HTMLElement;
  private readonly starterListEl: HTMLElement;
  private readonly countBadgeEl: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private openState = false;

  constructor(callbacks: LibraryModalCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('div');
    this.element.id = 'library-modal';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-labelledby', 'library-modal-title');
    this.element.className =
      'fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm';

    const dialog = document.createElement('div');
    dialog.className =
      'tactical-surface w-full max-w-lg max-h-[88dvh] rounded-2xl border border-slate-700/70 shadow-2xl shadow-black/70 flex flex-col overflow-hidden';

    // Header
    const header = document.createElement('div');
    header.className =
      'flex items-center justify-between gap-2 px-4 py-3 border-b panel-divider shrink-0';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'flex items-center gap-2 min-w-0';
    const h2 = document.createElement('h2');
    h2.id = 'library-modal-title';
    h2.className = 'text-sm font-semibold text-slate-100 truncate';
    h2.textContent = 'Scenario Library';
    this.countBadgeEl = document.createElement('span');
    this.countBadgeEl.className =
      'font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 shrink-0';
    this.countBadgeEl.textContent = '0 saved';
    titleWrap.append(h2, this.countBadgeEl);

    const closeBtn = document.createElement('button');
    closeBtn.id = 'library-close-btn';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close Scenario Library');
    closeBtn.className =
      'min-w-[40px] min-h-[40px] rounded-lg text-slate-400 hover:text-white hover:bg-white/10 text-lg leading-none cursor-pointer';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => this.close());
    header.append(titleWrap, closeBtn);

    // Scrollable body
    const body = document.createElement('div');
    body.className = 'tactical-scroll flex-1 overflow-y-auto p-4 space-y-4';

    // 1. Save Current Scenario Form
    const saveCard = document.createElement('form');
    saveCard.className = 'rounded-xl bg-slate-900/80 border border-slate-700/50 p-3 space-y-2';
    const saveHead = document.createElement('div');
    saveHead.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-300';
    saveHead.textContent = 'Save Current Scenario';

    this.titleInput = document.createElement('input');
    this.titleInput.id = 'library-save-title';
    this.titleInput.type = 'text';
    this.titleInput.maxLength = 60;
    this.titleInput.placeholder = 'Scenario title (e.g. Chabua 3-Tier Ambush)';
    this.titleInput.className =
      'w-full min-h-[40px] rounded-lg bg-[#0b0f14] border border-slate-600/50 px-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/70';

    this.notesInput = document.createElement('input');
    this.notesInput.id = 'library-save-notes';
    this.notesInput.type = 'text';
    this.notesInput.maxLength = 240;
    this.notesInput.placeholder = 'Optional tactical notes…';
    this.notesInput.className =
      'w-full min-h-[38px] rounded-lg bg-[#0b0f14] border border-slate-600/50 px-2.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/70';

    const saveBtnRow = document.createElement('div');
    saveBtnRow.className = 'flex items-center gap-1.5';

    const saveBtn = document.createElement('button');
    saveBtn.id = 'library-save-btn';
    saveBtn.type = 'submit';
    saveBtn.textContent = 'Save to Browser';
    saveBtn.className =
      'flex-1 min-h-[42px] rounded-lg text-xs font-semibold bg-emerald-500/22 text-emerald-100 border border-emerald-400/50 hover:bg-emerald-500/32 cursor-pointer';

    const expBtn = document.createElement('button');
    expBtn.id = 'library-export-btn';
    expBtn.type = 'button';
    expBtn.textContent = 'Export JSON';
    expBtn.className =
      'min-h-[42px] px-2.5 rounded-lg font-mono-tabular text-[11px] font-medium text-slate-200 bg-slate-800 border border-slate-600/50 hover:text-white cursor-pointer';
    expBtn.addEventListener('click', () => this.callbacks.onExportLibrary());

    const impBtn = document.createElement('button');
    impBtn.id = 'library-import-btn';
    impBtn.type = 'button';
    impBtn.textContent = 'Import';
    impBtn.className =
      'min-h-[42px] px-2.5 rounded-lg font-mono-tabular text-[11px] font-medium text-slate-200 bg-slate-800 border border-slate-600/50 hover:text-white cursor-pointer';

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = '.json,application/json';
    this.fileInput.hidden = true;
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      if (!file) return;
      void file.text().then((txt) => {
        this.callbacks.onImportLibrary(txt);
        this.fileInput.value = '';
      });
    });
    impBtn.addEventListener('click', () => this.fileInput.click());

    saveBtnRow.append(saveBtn, expBtn, impBtn, this.fileInput);
    saveCard.append(saveHead, this.titleInput, this.notesInput, saveBtnRow);
    saveCard.addEventListener('submit', (e) => {
      e.preventDefault();
      this.callbacks.onSaveCurrent(this.titleInput.value, this.notesInput.value);
      this.notesInput.value = '';
    });

    // 2. Saved User Scenarios
    const userSec = document.createElement('div');
    userSec.className = 'space-y-2';
    const userHead = document.createElement('div');
    userHead.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400';
    userHead.textContent = 'Saved Scenarios (Local Browser Storage)';
    this.userListEl = document.createElement('div');
    this.userListEl.id = 'library-user-list';
    this.userListEl.className = 'space-y-2';
    userSec.append(userHead, this.userListEl);

    // 3. Built-in Curated Starter Studies
    const starterSec = document.createElement('div');
    starterSec.className = 'space-y-2';
    const starterHead = document.createElement('div');
    starterHead.className = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-indigo-300';
    starterHead.textContent = 'Curated Starter Studies (Read-Only)';
    this.starterListEl = document.createElement('div');
    this.starterListEl.id = 'library-starter-list';
    this.starterListEl.className = 'space-y-2';
    starterSec.append(starterHead, this.starterListEl);

    body.append(saveCard, userSec, starterSec);
    dialog.append(header, body);
    this.element.append(dialog);

    this.element.addEventListener('click', (e) => {
      if (e.target === this.element) {
        this.close();
      }
    });
  }

  isOpen(): boolean {
    return this.openState;
  }

  open(defaultTitle: string): void {
    this.openState = true;
    this.element.hidden = false;
    if (!this.titleInput.value.trim()) {
      this.titleInput.value = defaultTitle;
    }
  }

  close(): void {
    this.openState = false;
    this.element.hidden = true;
  }

  renderLists(
    userRecords: readonly SavedScenarioRecord[],
    starterStudies: readonly SavedScenarioRecord[],
  ): void {
    this.countBadgeEl.textContent = `${userRecords.length} saved`;

    // User scenarios
    const uFrag = document.createDocumentFragment();
    if (userRecords.length === 0) {
      const empty = document.createElement('div');
      empty.className =
        'rounded-xl bg-slate-900/50 border border-dashed border-slate-700/60 p-3 text-xs text-slate-400 text-center';
      empty.textContent = 'No custom scenarios saved yet. Save your active layout above or load a Starter Study below.';
      uFrag.append(empty);
    } else {
      for (const rec of userRecords) {
        uFrag.append(this.buildRecordCard(rec, false));
      }
    }
    this.userListEl.replaceChildren(uFrag);

    // Starter studies
    const sFrag = document.createDocumentFragment();
    for (const study of starterStudies) {
      sFrag.append(this.buildRecordCard(study, true));
    }
    this.starterListEl.replaceChildren(sFrag);
  }

  private buildRecordCard(rec: SavedScenarioRecord, isBuiltIn: boolean): HTMLElement {
    const card = document.createElement('div');
    card.dataset['libraryId'] = rec.id;
    card.className = isBuiltIn
      ? 'rounded-xl bg-indigo-950/25 border border-indigo-500/35 p-3 space-y-2'
      : 'rounded-xl bg-slate-900/75 border border-slate-700/55 p-3 space-y-2';

    const top = document.createElement('div');
    top.className = 'flex items-start justify-between gap-2';

    const textCol = document.createElement('div');
    textCol.className = 'min-w-0 flex-1 space-y-0.5';

    const titleEl = document.createElement('div');
    titleEl.className = 'text-xs font-semibold text-slate-100 truncate';
    titleEl.textContent = rec.title;
    textCol.append(titleEl);

    if (rec.badge) {
      const bEl = document.createElement('span');
      bEl.className =
        'inline-block font-mono-tabular text-[9px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200 border border-indigo-400/35';
      bEl.textContent = rec.badge;
      textCol.append(bEl);
    }

    if (rec.notes) {
      const notesEl = document.createElement('p');
      notesEl.className = 'text-[11px] leading-snug text-slate-400';
      notesEl.textContent = rec.notes;
      textCol.append(notesEl);
    }

    const loadBtn = document.createElement('button');
    loadBtn.id = `library-load-${rec.id}`;
    loadBtn.type = 'button';
    loadBtn.textContent = 'Load';
    loadBtn.className =
      'min-h-[38px] px-3 rounded-lg text-xs font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/45 hover:bg-emerald-500/30 shrink-0 cursor-pointer';
    loadBtn.addEventListener('click', () => {
      this.callbacks.onLoadRecord(rec);
      this.close();
    });

    top.append(textCol, loadBtn);
    card.append(top);

    if (!isBuiltIn) {
      const actions = document.createElement('div');
      actions.className = 'flex items-center gap-1.5 pt-1 border-t panel-divider';

      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.textContent = 'Rename';
      renBtn.className =
        'min-h-[32px] px-2 rounded-lg text-[10px] font-medium text-slate-300 bg-slate-800/80 border border-slate-700/50 hover:text-white cursor-pointer';
      renBtn.addEventListener('click', () => {
        const nextName = window.prompt('Rename scenario:', rec.title);
        if (nextName && nextName.trim().length > 0) {
          this.callbacks.onRenameRecord(rec.id, nextName);
        }
      });

      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.textContent = 'Duplicate';
      dupBtn.className =
        'min-h-[32px] px-2 rounded-lg text-[10px] font-medium text-slate-300 bg-slate-800/80 border border-slate-700/50 hover:text-white cursor-pointer';
      dupBtn.addEventListener('click', () => {
        this.callbacks.onDuplicateRecord(rec.id);
      });

      const delBtn = document.createElement('button');
      delBtn.id = `library-del-${rec.id}`;
      delBtn.type = 'button';
      delBtn.textContent = 'Delete';
      delBtn.className =
        'ml-auto min-h-[32px] px-2 rounded-lg text-[10px] font-medium text-red-300 bg-red-500/12 border border-red-500/35 hover:bg-red-500/24 cursor-pointer';
      delBtn.addEventListener('click', () => {
        this.callbacks.onDeleteRecord(rec.id);
      });

      actions.append(renBtn, dupBtn, delBtn);
      card.append(actions);
    }

    return card;
  }
}
