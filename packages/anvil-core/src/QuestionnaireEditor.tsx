import { useMemo, useRef, useState, useEffect, useId, type ReactNode, type DragEvent } from 'react';
import type { Questionnaire, QuestionnaireItem } from 'fhir/r4';
import {
  createQuestionnaire,
  createItem,
  duplicateItem,
  flattenItems,
  getItem,
  insertItem,
  ITEM_TYPES,
  moveItem,
  parseQuestionnaire,
  removeItem,
  renameLinkId,
  relocateItem,
  serializeQuestionnaire,
  updateItem,
  type ItemPath,
  type ItemType,
} from './model';
import { createExtensionRegistry, type EditorPlugin } from './extensions';
import { validateQuestionnaire, type ValidationIssue } from './validation';
import { ItemProperties } from './ItemProperties';

export interface QuestionnaireEditorProps {
  value: Questionnaire;
  onChange: (questionnaire: Questionnaire) => void;
  plugins?: readonly EditorPlugin[];
  applicationName?: string;
}
const NO_PLUGINS: readonly EditorPlugin[] = [];
const labels: Record<string, string> = {
  group: 'Group',
  display: 'Display text',
  boolean: 'Yes / No',
  decimal: 'Decimal',
  integer: 'Integer',
  date: 'Date',
  dateTime: 'Date & time',
  time: 'Time',
  string: 'Short text',
  text: 'Long text',
  url: 'URL',
  choice: 'Choice',
  'open-choice': 'Open choice',
  attachment: 'Attachment',
  reference: 'Reference',
  quantity: 'Quantity',
};
const symbols: Record<string, string> = {
  group: '▤',
  display: '¶',
  boolean: '☑',
  decimal: '#',
  integer: '#',
  date: '▦',
  dateTime: '▦',
  time: '◷',
  string: 'T',
  text: '≡',
  url: '↗',
  choice: '◉',
  'open-choice': '◉',
  attachment: '↥',
  reference: '↗',
  quantity: '#',
};
const lookup = (map: Record<string, string>, key: string): string | undefined =>
  Object.hasOwn(map, key) ? map[key] : undefined;
const samePath = (a: ItemPath | null, b: ItemPath) => a?.join('.') === b.join('.');
const patchResource = (q: Questionnaire, patch: Partial<Questionnaire>): Questionnaire => {
  const result = { ...q, ...patch };
  for (const key of Object.keys(patch))
    if (patch[key as keyof Questionnaire] === undefined)
      delete (result as unknown as Record<string, unknown>)[key];
  return result;
};

function Icon({
  name,
}: {
  name: 'upload' | 'download' | 'undo' | 'redo' | 'check' | 'plus' | 'code';
}) {
  const paths = {
    upload: 'M12 16V3m0 0-5 5m5-5 5 5M4 15v5h16v-5',
    download: 'M12 3v13m0 0-5-5m5 5 5-5M4 17v4h16v-4',
    undo: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12',
    redo: 'm15 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12',
    check: 'm5 12 4 4L19 6',
    plus: 'M12 5v14M5 12h14',
    code: 'm8 5-6 7 6 7m8-14 6 7-6 7m-3-16-2 18',
  };
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className="anvil-dialog"
      onCancel={onClose}
      onClose={onClose}
    >
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}>
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}

function AnswerPreview({ item }: { item: QuestionnaireItem }) {
  if (item.type === 'group' || item.type === 'display') return null;
  const options = item.answerOption;
  if (item.type === 'boolean')
    return (
      <div className="answer-placeholder choices">
        <span>○ Yes</span>
        <span>○ No</span>
      </div>
    );
  if (item.type === 'choice' || item.type === 'open-choice')
    return (
      <div className="answer-placeholder choices">
        {options?.length ? (
          options.map((option, index) => (
            <span key={index}>
              ○{' '}
              {option.valueCoding?.display ??
                option.valueCoding?.code ??
                option.valueString ??
                option.valueInteger ??
                option.valueDate ??
                option.valueTime ??
                option.valueReference?.display ??
                `Option ${index + 1}`}
            </span>
          ))
        ) : (
          <span>Select an answer…</span>
        )}
      </div>
    );
  return (
    <div className={`answer-placeholder ${item.type === 'text' ? 'multiline' : ''}`}>
      {lookup(
        {
          string: 'Short text answer',
          text: 'Long text answer',
          date: 'dd / mm / yyyy',
          dateTime: 'Date and time',
          time: 'hh : mm',
          integer: '0',
          decimal: '0.0',
          quantity: 'Value · unit',
          attachment: 'Choose a file',
          url: 'https://',
          reference: 'Resource reference',
        },
        item.type,
      ) || 'Answer'}
    </div>
  );
}

export function QuestionnaireEditor({
  value,
  onChange,
  plugins = NO_PLUGINS,
  applicationName = 'Questionnaire editor',
}: QuestionnaireEditorProps) {
  const editorId = useId();
  const [selected, setSelected] = useState<ItemPath | null>(null);
  const [tab, setTab] = useState<'editor' | 'json' | 'validation'>('editor');
  const [past, setPast] = useState<Questionnaire[]>([]);
  const [future, setFuture] = useState<Questionnaire[]>([]);
  const [dialog, setDialog] = useState<'import' | 'add' | null>(null);
  const [importText, setImportText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [json, setJson] = useState('');
  const [jsonError, setJsonError] = useState('');
  const [filter, setFilter] = useState('');
  const dragSource = useRef<{ path: ItemPath; questionnaire: Questionnaire } | null>(null);
  const [draggedPath, setDraggedPath] = useState<ItemPath | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    path: ItemPath;
    position: 'before' | 'after' | 'inside';
  } | null>(null);
  const [dragAnnouncement, setDragAnnouncement] = useState('');
  const registry = useMemo(() => createExtensionRegistry(plugins), [plugins]);
  const flat = useMemo(() => flattenItems(value), [value]);
  const issues = useMemo(() => {
    const result = validateQuestionnaire(value);
    for (const validate of registry.validators) {
      try {
        result.push(...validate(value));
      } catch {
        result.push({
          severity: 'error',
          code: 'plugin-validation',
          message: 'An extension validator failed. Check the extension configuration.',
          path: 'Questionnaire',
        });
      }
    }
    return result;
  }, [value, registry]);
  const errors = issues.filter((issue) => issue.severity === 'error');
  const item = selected ? getItem(value, selected) : undefined;
  const jsonDirty = tab === 'json' && json !== serializeQuestionnaire(value);
  useEffect(() => {
    if (!jsonDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [jsonDirty]);
  const commit = (next: Questionnaire) => {
    if (serializeQuestionnaire(next) === serializeQuestionnaire(value)) return;
    setPast((previous) => [...previous.slice(-99), value]);
    setFuture([]);
    onChange(next);
  };
  const changeTab = (next: typeof tab) => {
    if (jsonDirty && !window.confirm('Discard unapplied JSON edits?')) return;
    if (next === 'json') {
      setJson(serializeQuestionnaire(value));
      setJsonError('');
    }
    setTab(next);
  };
  const undo = () => {
    const previous = past.at(-1);
    if (!previous) return;
    setPast(past.slice(0, -1));
    setFuture([value, ...future]);
    onChange(previous);
    setSelected(null);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast([...past, value]);
    onChange(next);
    setSelected(null);
  };
  const select = (path: ItemPath | null) => {
    if (jsonDirty && !window.confirm('Discard unapplied JSON edits?')) return;
    setSelected(path);
    setTab('editor');
  };
  const add = (type: ItemType) => {
    const parent = item?.type === 'group' ? selected! : undefined;
    const index = parent ? (getItem(value, parent)?.item?.length ?? 0) : (value.item?.length ?? 0);
    commit(insertItem(value, createItem(value, type), parent));
    setSelected([...(parent ?? []), index]);
    setDialog(null);
    setTab('editor');
  };
  const exportJSON = () => {
    if (jsonDirty) {
      setNotice('Apply JSON changes before exporting.');
      return;
    }
    const url = URL.createObjectURL(
      new Blob([serializeQuestionnaire(value)], { type: 'application/fhir+json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(value.id || value.name || 'questionnaire').replace(/[^a-zA-Z0-9._-]/g, '-')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(
      errors.length
        ? `Exported with ${errors.length} validation ${errors.length === 1 ? 'error' : 'errors'}.`
        : 'Questionnaire exported.',
    );
  };
  const importJSON = () => {
    try {
      const next = parseQuestionnaire(importText);
      commit(next);
      setSelected(null);
      setDialog(null);
      setTab('editor');
      setNotice('Questionnaire imported.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import JSON.');
    }
  };
  const loadFile = async (file?: File) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError('Choose a JSON file smaller than 10 MB.');
      return;
    }
    try {
      setImportText(await file.text());
      setError('');
    } catch {
      setError('The file could not be read.');
    }
  };
  const relocate = (destination: string) => {
    if (!selected) return;
    const result = relocateItem(
      value,
      selected,
      destination ? destination.split('.').map(Number) : [],
    );
    if (!result) return;
    commit(result.questionnaire);
    setSelected(result.path);
  };
  const finishDrag = () => {
    dragSource.current = null;
    setDraggedPath(null);
    setDropTarget(null);
  };
  useEffect(() => {
    if (!draggedPath) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        finishDrag();
        setDragAnnouncement('Move canceled.');
      }
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [draggedPath]);
  const startDrag = (event: DragEvent<HTMLButtonElement>, path: ItemPath) => {
    if (tab !== 'editor') {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    dragSource.current = { path: [...path], questionnaire: value };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-anvil-questionnaire-item', path.join('.'));
    // A plain-text fallback also allows native WebKit drag sessions to negotiate the drop.
    event.dataTransfer.setData('text/plain', path.join('.'));
    const preview = event.currentTarget.closest<HTMLElement>('[data-item-path]');
    if (preview && event.dataTransfer.setDragImage)
      event.dataTransfer.setDragImage(preview, 20, 20);
    setDraggedPath(path);
    setSelected(path);
    setDragAnnouncement('Drag before or after an item, or into the center of a group.');
  };
  const findDrop = (event: DragEvent<HTMLElement>, path: ItemPath) => {
    const target = getItem(value, path);
    // Use the header of a card so a group's children do not distort its nesting target.
    const element =
      event.currentTarget.querySelector<HTMLElement>(':scope > .card-header') ??
      event.currentTarget;
    const bounds = element.getBoundingClientRect();
    const fraction = bounds.height > 0 ? (event.clientY - bounds.top) / bounds.height : 0.5;
    const position =
      target?.type === 'group' && fraction >= 0.25 && fraction <= 0.75
        ? 'inside'
        : fraction < 0.5
          ? 'before'
          : 'after';
    return { path, position } as const;
  };
  const moveForDrop = (target: { path: ItemPath; position: 'before' | 'after' | 'inside' }) => {
    const source = dragSource.current;
    if (!source || source.questionnaire !== value || tab !== 'editor') return;
    // Reject the whole dragged subtree, including relative drops onto its own root.
    if (target.path.length && source.path.every((part, i) => target.path[i] === part)) return;
    return target.position === 'inside'
      ? relocateItem(value, source.path, target.path)
      : relocateItem(
          value,
          source.path,
          target.path.slice(0, -1),
          target.path.at(-1)! + (target.position === 'after' ? 1 : 0),
        );
  };
  const hoverDrop = (event: DragEvent<HTMLElement>, path: ItemPath, root = false) => {
    event.stopPropagation();
    const target = root ? { path: [], position: 'inside' as const } : findDrop(event, path);
    if (!moveForDrop(target)) {
      setDropTarget(null);
      if (dragSource.current) event.dataTransfer.dropEffect = 'none';
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget((previous) =>
      previous?.position === target.position && samePath(previous.path, target.path)
        ? previous
        : target,
    );
  };
  const acceptDrop = (event: DragEvent<HTMLElement>, path: ItemPath, root = false) => {
    event.stopPropagation();
    if (!dragSource.current) return;
    event.preventDefault();
    const result = moveForDrop(root ? { path: [], position: 'inside' } : findDrop(event, path));
    if (result) {
      commit(result.questionnaire);
      setSelected(result.path);
      const moved = getItem(result.questionnaire, result.path);
      setDragAnnouncement(`Moved ${moved?.text || moved?.linkId || 'item'}.`);
    }
    finishDrag();
  };
  const dropClass = (path: ItemPath) =>
    `${samePath(draggedPath, path) ? 'is-dragging' : ''} ${dropTarget && samePath(dropTarget.path, path) ? `drop-${dropTarget.position}` : ''}`;
  const dragHandle = (entry: QuestionnaireItem, path: ItemPath) => (
    <button
      type="button"
      className="drag-handle"
      draggable={tab === 'editor'}
      disabled={tab !== 'editor'}
      aria-label={`Drag ${entry.text || entry.linkId || 'Untitled item'}`}
      aria-describedby={`${editorId}-drag-help`}
      title="Drag to move; click to select move controls"
      onClick={() => select(path)}
      onDragStart={(event) => startDrag(event, path)}
      onDragEnd={finishDrag}
    >
      <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden="true">
        <circle cx="3" cy="3" r="1.5" />
        <circle cx="9" cy="3" r="1.5" />
        <circle cx="3" cy="9" r="1.5" />
        <circle cx="9" cy="9" r="1.5" />
        <circle cx="3" cy="15" r="1.5" />
        <circle cx="9" cy="15" r="1.5" />
      </svg>
    </button>
  );
  const rootDropZone = draggedPath && (
    <div
      className={`root-drop-zone ${dropTarget?.path.length === 0 ? 'drop-inside' : ''}`}
      role="group"
      aria-label="Move to questionnaire root"
      onDragEnter={(event) => hoverDrop(event, [], true)}
      onDragOver={(event) => hoverDrop(event, [], true)}
      onDrop={(event) => acceptDrop(event, [], true)}
    >
      Move to questionnaire root
    </div>
  );
  const renderCards = (items: QuestionnaireItem[] | undefined, parent: ItemPath = []): ReactNode =>
    items?.map((entry, index) => {
      const path = [...parent, index];
      const active = samePath(selected, path);
      const count = issues.filter(
        (issue) => issue.itemPath && samePath(issue.itemPath, path),
      ).length;
      return (
        <article
          key={path.join('.')}
          className={`question-card ${entry.type === 'group' ? 'group-card' : ''} ${active ? 'selected' : ''} ${dropClass(path)}`}
          data-item-path={path.join('.')}
          onDragEnter={(event) => hoverDrop(event, path)}
          onDragOver={(event) => hoverDrop(event, path)}
          onDrop={(event) => acceptDrop(event, path)}
        >
          <div className="card-header">
            {dragHandle(entry, path)}
            <button
              type="button"
              className="question-heading"
              onClick={() => select(path)}
              aria-pressed={active}
            >
              <span className="type-icon">{lookup(symbols, entry.type) || '?'}</span>
              <span className="question-title">
                <span>
                  {entry.text || entry.linkId || 'Untitled item'}
                  {entry.required && <span className="required-mark"> *</span>}
                </span>
                <span className="question-subtitle">
                  {entry.linkId || 'Missing link ID'}
                  <span>·</span>
                  {lookup(labels, entry.type) || 'Missing type'}
                </span>
              </span>
              {!!count && <span className="issue-count">{count}</span>}
              {entry.type === 'group' && (
                <span className="count-badge">{entry.item?.length ?? 0} items</span>
              )}
            </button>
          </div>
          <div className="card-answer" aria-hidden="true">
            <AnswerPreview item={entry} />
            {entry.enableWhen?.length ? (
              <div className="condition-note">↳ Conditional question</div>
            ) : null}
          </div>
          {!!entry.item?.length && (
            <div className="nested-cards">{renderCards(entry.item, path)}</div>
          )}
        </article>
      );
    });

  return (
    <div className="anvil-editor" role="region" aria-label={applicationName}>
      <header className="document-bar">
        <div className="document-identity">
          <span className="document-symbol">▤</span>
          <div>
            <strong>{value.title || 'Untitled questionnaire'}</strong>
            <span>
              {value.id || 'New questionnaire'}
              <span className="status-pill">{value.status || 'No status'}</span>
            </span>
          </div>
        </div>
        <div className="document-actions">
          <div className="history-controls">
            <button
              type="button"
              className="icon-button"
              aria-label="Undo"
              title="Undo"
              disabled={!past.length || tab !== 'editor'}
              onClick={undo}
            >
              <Icon name="undo" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Redo"
              title="Redo"
              disabled={!future.length || tab !== 'editor'}
              onClick={redo}
            >
              <Icon name="redo" />
            </button>
          </div>
          <button
            type="button"
            className={`validation-status ${errors.length ? 'has-errors' : ''}`}
            onClick={() => changeTab('validation')}
          >
            <Icon name="check" />
            {errors.length
              ? `${errors.length} ${errors.length === 1 ? 'error' : 'errors'}`
              : 'Checks passed'}
            {!errors.length && issues.length ? ` · ${issues.length} warnings` : ''}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              if (jsonDirty && !window.confirm('Discard unapplied JSON edits?')) return;
              setImportText('');
              setError('');
              setDialog('import');
            }}
          >
            <Icon name="upload" />
            Import JSON
          </button>
          <button type="button" className="button primary" onClick={exportJSON}>
            <Icon name="download" />
            Export JSON
          </button>
        </div>
      </header>
      <div
        className="drag-announcement"
        role="status"
        aria-label="Item movement"
        aria-live="polite"
      >
        {dragAnnouncement}
      </div>
      <div className="studio-layout">
        <aside className="outline-panel" aria-label="Questionnaire outline">
          <div className="panel-heading">
            <h2>Structure</h2>
            <span className="count-badge">{flat.length}</span>
          </div>
          <label className="search-field">
            <span aria-hidden="true">⌕</span>
            <input
              aria-label="Find an item"
              placeholder="Find an item…"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
          <button
            type="button"
            className={`outline-document ${selected === null ? 'active' : ''}`}
            onClick={() => select(null)}
          >
            <span>▤</span>Questionnaire details
          </button>
          <p className="drag-help" id={`${editorId}-drag-help`}>
            Drag to reorder or into a group. Select an item for move controls.
          </p>
          <nav className="outline-items" aria-label="Items">
            {flat
              .filter((entry) =>
                `${entry.item.text} ${entry.item.linkId}`
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              )
              .map((entry) => (
                <div
                  key={entry.path.join('.')}
                  className={`outline-row ${dropClass(entry.path)}`}
                  style={{ paddingLeft: entry.depth * 16 }}
                  data-item-path={entry.path.join('.')}
                  onDragEnter={(event) => hoverDrop(event, entry.path)}
                  onDragOver={(event) => hoverDrop(event, entry.path)}
                  onDrop={(event) => acceptDrop(event, entry.path)}
                >
                  {dragHandle(entry.item, entry.path)}
                  <button
                    type="button"
                    className={`outline-item ${samePath(selected, entry.path) ? 'active' : ''}`}
                    onClick={() => select(entry.path)}
                    aria-pressed={samePath(selected, entry.path)}
                  >
                    <span className="outline-symbol">
                      {lookup(symbols, entry.item.type) || '?'}
                    </span>
                    <span>{entry.item.text || entry.item.linkId || 'Untitled item'}</span>
                    {entry.item.required && <span className="required-mark">*</span>}
                  </button>
                </div>
              ))}
            {!flat.length && <p className="outline-empty">Add a question to get started.</p>}
            {flat.length > 0 &&
              !flat.some((entry) =>
                `${entry.item.text} ${entry.item.linkId}`
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              ) && <p className="outline-empty">No matching items.</p>}
          </nav>
          {rootDropZone}
          <button
            type="button"
            className="add-outline"
            onClick={() => {
              if (jsonDirty && !window.confirm('Discard unapplied JSON edits?')) return;
              setDialog('add');
            }}
          >
            <Icon name="plus" />
            Add item
          </button>
          <div className="outline-footer">
            <span className="fhir-badge">FHIR R4</span>
            <span>4.0.1</span>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                if (
                  window.confirm(
                    jsonDirty
                      ? 'Discard unapplied JSON edits and start a new questionnaire?'
                      : 'Start a new questionnaire? The current document can be recovered with Undo.',
                  )
                ) {
                  commit(createQuestionnaire());
                  setSelected(null);
                  setTab('editor');
                }
              }}
            >
              New questionnaire
            </button>
          </div>
        </aside>
        <main className="main-panel">
          <div className="canvas-toolbar">
            <div className="tabs" role="tablist" aria-label="Editor views">
              {(['editor', 'json', 'validation'] as const).map((view) => (
                <button
                  type="button"
                  key={view}
                  role="tab"
                  id={`${editorId}-tab-${view}`}
                  aria-selected={tab === view}
                  aria-controls={`${editorId}-panel-${view}`}
                  onClick={() => changeTab(view)}
                >
                  {view === 'editor' ? (
                    'Editor'
                  ) : view === 'json' ? (
                    <>
                      <Icon name="code" />
                      JSON
                    </>
                  ) : (
                    <>
                      Validation
                      {issues.length > 0 && <span className="tab-count">{issues.length}</span>}
                    </>
                  )}
                </button>
              ))}
            </div>
            <span className="canvas-hint">
              {tab === 'editor' ? 'Select an item to edit' : 'FHIR R4 Questionnaire'}
            </span>
          </div>
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button
                type="button"
                className="icon-button"
                aria-label="Dismiss notification"
                onClick={() => setNotice('')}
              >
                ×
              </button>
            </div>
          )}
          {tab === 'editor' && (
            <div
              className="canvas"
              role="tabpanel"
              id={`${editorId}-panel-editor`}
              aria-labelledby={`${editorId}-tab-editor`}
            >
              <div className="canvas-page">
                <div className="page-eyebrow">QUESTIONNAIRE</div>
                <h1>{value.title || 'Untitled questionnaire'}</h1>
                {value.description && <p className="page-description">{value.description}</p>}
                <div className="page-meta">
                  <span>
                    {flat.filter((entry) => !['group', 'display'].includes(entry.item.type)).length}{' '}
                    questions
                  </span>
                  <span>·</span>
                  <span>{value.version ? `Version ${value.version}` : 'Draft in progress'}</span>
                </div>
                <div className="question-list">{renderCards(value.item)}</div>
                {rootDropZone}
                <button type="button" className="canvas-add" onClick={() => setDialog('add')}>
                  <Icon name="plus" />
                  {item?.type === 'group'
                    ? 'Add item to selected group'
                    : 'Add a question or group'}
                </button>
                <p className="canvas-footnote">
                  A live outline of the questionnaire. Answer fields are shown for layout only.
                </p>
              </div>
            </div>
          )}
          {tab === 'json' && (
            <div
              className="json-panel"
              role="tabpanel"
              id={`${editorId}-panel-json`}
              aria-labelledby={`${editorId}-tab-json`}
            >
              <div className="source-heading">
                <div>
                  <h2>Questionnaire JSON</h2>
                  <p>All FHIR fields are retained, including extensions without an editor.</p>
                </div>
                <button
                  type="button"
                  className="button primary"
                  disabled={!jsonDirty}
                  onClick={() => {
                    try {
                      const next = parseQuestionnaire(json);
                      commit(next);
                      setJson(serializeQuestionnaire(next));
                      setJsonError('');
                      setSelected(null);
                      setNotice('JSON changes applied.');
                    } catch (err) {
                      setJsonError(err instanceof Error ? err.message : 'Invalid JSON.');
                    }
                  }}
                >
                  Apply changes
                </button>
              </div>
              {jsonError && (
                <p className="error-message" role="alert">
                  {jsonError}
                </p>
              )}
              <textarea
                spellCheck={false}
                className="json-editor"
                aria-label="Questionnaire JSON"
                value={json}
                onChange={(event) => setJson(event.target.value)}
              />
              <p className="muted">
                {jsonDirty ? 'Unapplied changes' : 'JSON matches the editor'} · Changes can be
                undone after applying.
              </p>
            </div>
          )}
          {tab === 'validation' && (
            <div
              className="validation-panel"
              role="tabpanel"
              id={`${editorId}-panel-validation`}
              aria-labelledby={`${editorId}-tab-validation`}
            >
              <div className={`validation-summary ${errors.length ? 'invalid' : ''}`}>
                <span className="validation-summary-icon">{errors.length ? '!' : '✓'}</span>
                <div>
                  <h2>
                    {errors.length
                      ? `${errors.length} ${errors.length === 1 ? 'issue needs' : 'issues need'} attention`
                      : 'Questionnaire checks passed'}
                  </h2>
                  <p>
                    {errors.length} errors · {issues.length - errors.length} warnings
                  </p>
                </div>
              </div>
              <p className="validation-scope">
                Local checks cover supported R4 structure and Questionnaire rules. They do not
                certify profile conformance or resolve external terminology, ValueSets, or FHIRPath
                expressions.
              </p>
              {issues.map((issue: ValidationIssue, index) => (
                <button
                  type="button"
                  className={`validation-issue ${issue.severity}`}
                  key={`${issue.code}-${issue.path}-${index}`}
                  onClick={() => select(issue.itemPath ?? null)}
                >
                  <span className="severity-label">{issue.severity}</span>
                  <span>
                    <strong>{issue.message}</strong>
                    <code>
                      {issue.path} · {issue.code}
                    </code>
                  </span>
                  <span aria-hidden="true">↗</span>
                </button>
              ))}
              {!issues.length && (
                <div className="validation-empty">
                  No issues found by the built-in checks or registered extensions.
                </div>
              )}
            </div>
          )}
        </main>
        <aside className="properties-panel" aria-label="Properties">
          <div className="panel-heading">
            <h2>{item ? 'Item properties' : 'Questionnaire'}</h2>
            {item && <span className="count-badge">{lookup(labels, item.type) || 'Item'}</span>}
          </div>
          {tab !== 'editor' ? (
            <p className="inspector-intro inspector-section">
              Select the Editor tab to change properties.
            </p>
          ) : item && selected ? (
            <>
              <div className="item-actions">
                <button
                  type="button"
                  className="small-button"
                  disabled={selected.at(-1) === 0}
                  onClick={() => {
                    commit(moveItem(value, selected, -1));
                    setSelected([...selected.slice(0, -1), selected.at(-1)! - 1]);
                  }}
                  aria-label="Move item up"
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="small-button"
                  disabled={
                    selected.at(-1) ===
                    ((selected.length === 1
                      ? value.item
                      : getItem(value, selected.slice(0, -1))?.item
                    )?.length ?? 0) -
                      1
                  }
                  onClick={() => {
                    commit(moveItem(value, selected, 1));
                    setSelected([...selected.slice(0, -1), selected.at(-1)! + 1]);
                  }}
                  aria-label="Move item down"
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="small-button"
                  onClick={() => {
                    commit(duplicateItem(value, selected));
                    setSelected([...selected.slice(0, -1), selected.at(-1)! + 1]);
                  }}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="small-button danger"
                  onClick={() => {
                    if (
                      window.confirm('Delete this item and any nested items? This can be undone.')
                    ) {
                      commit(removeItem(value, selected));
                      setSelected(selected.length > 1 ? selected.slice(0, -1) : null);
                    }
                  }}
                >
                  Delete
                </button>
              </div>
              <div className="inspector-section">
                <label className="field">
                  Parent
                  <select
                    aria-label="Item parent"
                    value={selected.slice(0, -1).join('.')}
                    onChange={(event) => relocate(event.target.value)}
                  >
                    <option value="">Questionnaire root</option>
                    {flat
                      .filter(
                        (entry) =>
                          entry.item.type !== 'display' &&
                          !selected.every((part, i) => entry.path[i] === part),
                      )
                      .map((entry) => (
                        <option key={entry.path.join('.')} value={entry.path.join('.')}>
                          {entry.item.text || entry.item.linkId}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
              <ItemProperties
                key={selected.join('.')}
                questionnaire={value}
                item={item}
                path={selected}
                onChange={(patch) => commit(updateItem(value, selected, patch))}
                onRenameLinkId={(linkId) => commit(renameLinkId(value, selected, linkId))}
                plugins={plugins}
              />
            </>
          ) : (
            <div className="metadata-fields">
              <p className="inspector-intro">
                Give this questionnaire a name and define its identity.
              </p>
              {(['title', 'id', 'name', 'url', 'version', 'publisher'] as const).map((key) => (
                <label className="field" key={key}>
                  {
                    {
                      title: 'Title',
                      id: 'Resource ID',
                      name: 'Machine name',
                      url: 'Canonical URL',
                      version: 'Version',
                      publisher: 'Publisher',
                    }[key]
                  }
                  <input
                    value={value[key] || ''}
                    onChange={(event) =>
                      commit(patchResource(value, { [key]: event.target.value || undefined }))
                    }
                    placeholder={key === 'url' ? 'https://example.org/Questionnaire/…' : undefined}
                  />
                </label>
              ))}
              <label className="field">
                Status
                <select
                  value={value.status || ''}
                  onChange={(event) =>
                    commit(
                      patchResource(value, {
                        status: event.target.value as Questionnaire['status'],
                      }),
                    )
                  }
                >
                  {!['draft', 'active', 'retired', 'unknown'].includes(value.status) && (
                    <option value={value.status || ''}>{value.status || 'Choose status'}</option>
                  )}
                  {['draft', 'active', 'retired', 'unknown'].map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Description
                <textarea
                  rows={4}
                  value={value.description || ''}
                  onChange={(event) =>
                    commit(patchResource(value, { description: event.target.value || undefined }))
                  }
                />
              </label>
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={value.experimental ?? false}
                  onChange={(event) =>
                    commit(
                      patchResource(value, { experimental: event.target.checked || undefined }),
                    )
                  }
                />
                Experimental questionnaire
              </label>
              {registry.questionnairePanels.map((panel) => (
                <section className="inspector-section" key={panel.id}>
                  <h3 className="section-heading">{panel.title}</h3>
                  <panel.component
                    questionnaire={value}
                    onChange={(patch) => commit(patchResource(value, patch))}
                  />
                </section>
              ))}
              <div className="inspector-note">
                Additional FHIR fields can be edited in the JSON view.
              </div>
            </div>
          )}
        </aside>
      </div>
      {dialog === 'import' && (
        <Modal title="Import a questionnaire" onClose={() => setDialog(null)}>
          <p className="muted">
            Open a FHIR R4 Questionnaire JSON file or paste its contents. Import replaces the
            current document and can be undone.
          </p>
          <label className="file-drop">
            Choose a JSON file
            <input
              type="file"
              accept=".json,application/json,application/fhir+json"
              onChange={(event) => {
                void loadFile(event.target.files?.[0]);
              }}
            />
          </label>
          <label className="field">
            Or paste JSON
            <textarea
              className="import-json"
              spellCheck={false}
              rows={10}
              value={importText}
              onChange={(event) => {
                setImportText(event.target.value);
                setError('');
              }}
              placeholder={'{\n  "resourceType": "Questionnaire",\n  "status": "draft"\n}'}
            />
          </label>
          {error && (
            <p className="error-message" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="button" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="button primary"
              disabled={!importText.trim()}
              onClick={importJSON}
            >
              Import questionnaire
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'add' && (
        <Modal
          title={item?.type === 'group' ? 'Add to selected group' : 'Add an item'}
          onClose={() => setDialog(null)}
        >
          <p className="muted">Choose the kind of question or content to add.</p>
          <div className="item-palette">
            {ITEM_TYPES.map((type) => (
              <button type="button" key={type} onClick={() => add(type)}>
                <span className="type-icon">{lookup(symbols, type)}</span>
                <span>{lookup(labels, type)}</span>
                <span aria-hidden="true">+</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
