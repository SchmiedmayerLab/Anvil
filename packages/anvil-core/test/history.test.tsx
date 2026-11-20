//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { produce } from 'immer';
import {
  AnvilEditor,
  createEditorStore,
  describeChange,
  editorActions,
  focusOfChange,
  fromQuestionnaire,
  moveItem,
  removeItem,
  renameLinkIdReferences,
  setExtensionValue,
  toQuestionnaire,
  type EditorDocument,
  type Questionnaire,
} from '../src';

afterEach(cleanup);

const q: Questionnaire = {
  resourceType: 'Questionnaire',
  status: 'draft',
  title: 'Check-in',
  item: [
    { linkId: 'mood', type: 'string', text: 'How do you feel?' },
    {
      linkId: 'group',
      type: 'group',
      text: 'More',
      item: [
        { linkId: 'sleep', type: 'boolean', text: 'Slept well?' },
        {
          linkId: 'why',
          type: 'string',
          text: 'Why not?',
          enableWhen: [{ question: 'sleep', operator: '=', answerBoolean: false }],
        },
      ],
    },
  ],
};

const doc = fromQuestionnaire(q);
const change = (recipe: (d: EditorDocument) => void) => produce(doc, (d) => void recipe(d as EditorDocument));

describe('describing changes', () => {
  it('names the field and the item', () => {
    expect(
      describeChange(
        doc,
        change((d) => void (d.items[0]!.data.text = 'Mood?')),
      ),
    ).toBe('Changed text of “Mood?”');
    expect(
      describeChange(
        doc,
        change((d) => {
          d.items[0]!.data.text = 'Mood?';
          d.items[0]!.data.prefix = '1.';
        }),
      ),
    ).toBe('Changed text and prefix of “Mood?”');
    expect(
      describeChange(
        doc,
        change((d) => void (d.data.title = 'Other')),
      ),
    ).toBe('Changed title of the questionnaire');
  });

  it('describes structure changes', () => {
    expect(
      describeChange(
        change((d) => void removeItem(d, d.items[0]!.uid)),
        doc,
      ),
    ).toBe('Added “How do you feel?”');
    expect(
      describeChange(
        doc,
        change((d) => void removeItem(d, d.items[1]!.uid)),
      ),
    ).toBe('Deleted “More”');
    expect(
      describeChange(
        doc,
        change((d) => void moveItem(d, d.items[0]!.uid, { parentUid: d.items[1]!.uid, index: 2 })),
      ),
    ).toBe('Moved “How do you feel?”');
  });

  it('ignores the conditions a rename updates, and names extensions', () => {
    const renamed = change((d) => {
      d.items[1]!.children[0]!.data.linkId = 'slept';
      renameLinkIdReferences(d, 'sleep', 'slept');
    });
    expect(describeChange(doc, renamed)).toBe('Changed link ID of “Slept well?”');
    const url = 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden';
    const hidden = change((d) => setExtensionValue(d.items[0]!.data, url, 'Boolean', true));
    expect(describeChange(doc, hidden, { extensionLabel: (u) => (u === url ? 'Hidden' : undefined) })).toBe(
      'Changed hidden of “How do you feel?”',
    );
  });

  it('points at what changed', () => {
    const edited = change((d) => void (d.items[1]!.children[1]!.data.text = 'Why?'));
    const why = doc.items[1]!.children[1]!.uid;
    expect(focusOfChange(doc, edited)).toEqual({
      select: why,
      elements: ['text'],
      extensionUrls: [],
      paths: [`${why}/text`],
      rows: [why],
    });
    // Undoing an "add": the item is gone, so point at its group.
    const removed = change((d) => void removeItem(d, d.items[1]!.children[0]!.uid));
    expect(focusOfChange(doc, removed)).toMatchObject({ select: doc.items[1]!.uid, rows: [doc.items[1]!.uid] });
    expect(
      focusOfChange(
        doc,
        change((d) => void (d.data.title = 'x')),
      ),
    ).toMatchObject({ select: null, elements: ['title'] });
  });
});

describe('store history', () => {
  it('lists steps with labels and undoes or redoes several at once', () => {
    const store = createEditorStore(q);
    const uid = store.getState().document.items[0]!.uid;
    store.updateItem(uid, (d) => void (d.text = 'A'));
    editorActions.moveDown(store, uid);
    store.updateRoot((d) => void (d.title = 'T'), { label: 'Renamed the questionnaire' });

    const { undo } = store.getHistory();
    expect(undo.map((s) => s.label)).toEqual(['Renamed the questionnaire', 'Moved “A” down', undefined]);
    expect(describeChange(undo[2]!.before, undo[2]!.after)).toBe('Changed text of “A”');

    store.undo(2);
    expect(toQuestionnaire(store.getState().document).title).toBe('Check-in');
    expect(store.getState().document.items[0]!.uid).toBe(uid);
    expect(store.getState().lastHistoryMove).toMatchObject({
      kind: 'undo',
      steps: [{ label: 'Moved “A” down' }, { label: 'Renamed the questionnaire' }],
    });
    expect(store.getHistory().redo.map((s) => s.label)).toEqual(['Moved “A” down', 'Renamed the questionnaire']);

    store.redo(5);
    expect(toQuestionnaire(store.getState().document).title).toBe('T');
    expect(store.getState().canRedo).toBe(false);
    store.updateRoot((d) => void (d.title = 'U'));
    expect(store.getState().lastHistoryMove).toBeUndefined();
  });

  it('keeps one label for coalesced edits', () => {
    const store = createEditorStore(q);
    const uid = store.getState().document.items[0]!.uid;
    for (const text of ['H', 'Hi']) store.updateItem(uid, (d) => void (d.text = text), { coalesce: 'text' });
    expect(store.getHistory().undo).toHaveLength(1);
    store.load({ resourceType: 'Questionnaire', status: 'draft' }, 'Loaded the example');
    expect(store.getHistory().undo[0]!.label).toBe('Loaded the example');
  });
});

describe('undo and redo in the editor', () => {
  it('lists the undo stack on hover and undoes up to the clicked step', () => {
    const store = createEditorStore(q);
    const uid = store.getState().document.items[0]!.uid;
    store.updateItem(uid, (d) => void (d.text = 'A'));
    store.updateItem(uid, (d) => void (d.prefix = '1.'));
    const { getByRole, queryByRole } = render(<AnvilEditor store={store} />);

    const undoButton = getByRole('button', { name: 'Undo (⌘Z)' });
    expect(queryByRole('menu', { name: 'Undo history' })).toBeNull();
    fireEvent.mouseEnter(undoButton.parentElement!);
    const menu = getByRole('menu', { name: 'Undo history' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Changed prefix of “A”', 'Changed text of “A”']);

    fireEvent.click(items[1]!);
    expect(store.getState().document.items[0]!.data).toEqual({
      linkId: 'mood',
      type: 'string',
      text: 'How do you feel?',
    });
    expect(store.getState().canUndo).toBe(false);
  });

  it('selects, highlights and announces what an undo changed, and offers to redo it', () => {
    const store = createEditorStore(q);
    const why = store.getState().document.items[1]!.children[1]!.uid;
    store.updateItem(why, (d) => void (d.text = 'Why?'));
    const { container, getByRole, getByText } = render(<AnvilEditor store={store} />);

    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    expect(store.getState().selection).toBe(why);
    expect(getByText('Undid: Changed text of “Why?”')).toBeTruthy();
    expect(container.querySelector('[data-field="core.text"]')!.classList).toContain('anvil-flash');
    expect(container.querySelector(`.anvil-row-item[data-uid="${why}"]`)!.classList).toContain('anvil-flash');
    expect(container.querySelector('[data-field="core.linkId"]')!.classList).not.toContain('anvil-flash');

    fireEvent.click(getByRole('button', { name: 'Redo' }));
    expect(store.getState().document.items[1]!.children[1]!.data.text).toBe('Why?');
    expect(getByText('Redid: Changed text of “Why?”')).toBeTruthy();
  });

  it('shows questionnaire-level changes on the questionnaire', () => {
    const store = createEditorStore(q);
    act(() => store.select(store.getState().document.items[0]!.uid));
    store.updateRoot((d) => void (d.title = 'New title'));
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(container.querySelector('button[aria-label="Undo (⌘Z)"]')!);
    expect(store.getState().selection).toBeNull();
    expect(container.querySelector('[data-field="core.q.title"]')!.classList).toContain('anvil-flash');
  });
});

describe('highlighting the exact row an undo brings back', () => {
  const vsQ: Questionnaire = {
    resourceType: 'Questionnaire',
    status: 'draft',
    contained: [
      {
        resourceType: 'ValueSet',
        id: 'vs',
        status: 'active',
        compose: {
          include: [{ system: 'http://example.org/s', concept: [{ code: 'x' }, { code: 'y' }, { code: 'z' }] }],
        },
      },
    ],
    item: [
      { linkId: 'c', type: 'choice', text: 'Pick', answerValueSet: '#vs' },
      { linkId: 'o', type: 'choice', text: 'Options', answerOption: [{ valueString: 'a' }, { valueString: 'b' }] },
    ],
  };
  const removeCode = (d: EditorDocument) =>
    void (
      d.data.contained![0] as unknown as { compose: { include: Array<{ concept: unknown[] }> } }
    ).compose.include[0]!.concept.splice(1, 1);
  const flashed = (container: HTMLElement) =>
    [...container.querySelectorAll('.anvil-inspector .anvil-flash')].map(
      (el) => el.getAttribute('data-flash-path') ?? el.getAttribute('data-field'),
    );

  it('finds the path of an entry that came back', () => {
    const base = fromQuestionnaire(vsQ);
    const without = produce(base, (d) => removeCode(d as EditorDocument));
    expect(focusOfChange(without, base).paths).toEqual(['root/contained[0].compose.include[0].concept[1]']);
    // When an entry goes away, the list it was in.
    expect(focusOfChange(base, without).paths).toEqual(['root/contained[0].compose.include[0].concept']);
  });

  it('flashes the code row, not the whole value sets field', () => {
    const store = createEditorStore(vsQ);
    store.update((d) => removeCode(d as EditorDocument));
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(container.querySelector('button[aria-label="Undo (⌘Z)"]')!);
    expect(store.getState().selection).toBeNull();
    expect(flashed(container)).toEqual(['root/contained[0].compose.include[0].concept[1]']);
  });

  it('stays on the question whose value set changed and flashes the row there', () => {
    const store = createEditorStore(vsQ);
    const uid = store.getState().document.items[0]!.uid;
    act(() => store.select(uid));
    store.update((d) => removeCode(d as EditorDocument));
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(container.querySelector('button[aria-label="Undo (⌘Z)"]')!);
    expect(store.getState().selection).toBe(uid);
    expect(flashed(container)).toEqual(['root/contained[0].compose.include[0].concept[1]']);
  });

  it('flashes the answer option that came back', () => {
    const store = createEditorStore(vsQ);
    const uid = store.getState().document.items[1]!.uid;
    act(() => store.select(uid));
    store.updateItem(uid, (d) => void d.answerOption!.splice(0, 1));
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(container.querySelector('button[aria-label="Undo (⌘Z)"]')!);
    expect(flashed(container)).toEqual([`${uid}/answerOption[0]`]);
    // Redo removes it again: nothing row-sized to point at, so the whole field flashes.
    fireEvent.click(container.querySelector('button[aria-label="Redo (⇧⌘Z)"]')!);
    expect(flashed(container)).toEqual(['core.answerOption']);
  });
});

describe('naming value set changes', () => {
  it('names the value set an edit happened in', () => {
    const q2: Questionnaire = {
      resourceType: 'Questionnaire',
      status: 'draft',
      contained: [
        {
          resourceType: 'ValueSet',
          id: 'freq',
          status: 'active',
          compose: { include: [{ system: 's', concept: [{ code: 'a' }] }] },
        },
      ],
      item: [{ linkId: 'c', type: 'choice', answerValueSet: '#freq' }],
    };
    const base = fromQuestionnaire(q2);
    const edited = produce(
      base,
      (d) => void ((d.data.contained![0] as unknown as { title: string }).title = 'Frequency'),
    );
    expect(describeChange(base, edited)).toBe('Changed value set #freq');
  });
});

describe('highlighting codes', () => {
  it('flashes the code that came back on an item and on the questionnaire', () => {
    const q3: Questionnaire = {
      resourceType: 'Questionnaire',
      status: 'draft',
      code: [
        { system: 'http://loinc.org', code: '1' },
        { system: 'http://loinc.org', code: '2' },
      ],
      item: [
        {
          linkId: 'a',
          type: 'string',
          text: 'A',
          code: [
            { system: 'http://loinc.org', code: 'x' },
            { system: 'http://loinc.org', code: 'y' },
          ],
        },
      ],
    };
    const store = createEditorStore(q3);
    const uid = store.getState().document.items[0]!.uid;
    act(() => store.select(uid));
    store.updateItem(uid, (d) => void d.code!.splice(1, 1));
    store.updateRoot((d) => void d.code!.splice(0, 1));
    const { container } = render(<AnvilEditor store={store} />);
    const undo = () => fireEvent.click(container.querySelector('button[aria-label="Undo (⌘Z)"]')!);
    const flashed = () =>
      [...container.querySelectorAll('.anvil-inspector .anvil-flash')].map(
        (el) => el.getAttribute('data-flash-path') ?? el.getAttribute('data-field'),
      );

    undo();
    expect(flashed()).toEqual(['root/code[0]']);
    undo();
    expect(store.getState().selection).toBe(uid);
    expect(flashed()).toEqual([`${uid}/code[1]`]);
  });
});
