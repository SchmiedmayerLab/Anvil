//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { AnvilEditor, createEditorStore, toQuestionnaire, type Questionnaire } from '../src';

afterEach(cleanup);

const SD = 'http://hl7.org/fhir/StructureDefinition';
const S = 'http://example.org/s';
const q: Questionnaire = {
  resourceType: 'Questionnaire',
  status: 'draft',
  contained: [
    {
      resourceType: 'ValueSet',
      id: 'vs',
      status: 'active',
      compose: { include: [{ system: S, concept: [{ code: 'x' }, { code: 'y' }, { code: 'z' }] }] },
    },
  ],
  item: [
    {
      linkId: 'c',
      type: 'choice',
      text: 'Pick',
      answerOption: [
        { valueCoding: { system: S, code: 'a' } },
        { valueCoding: { system: S, code: 'b' }, initialSelected: true },
        { valueCoding: { system: S, code: 'c' } },
      ],
    },
    { linkId: 'v', type: 'choice', text: 'From the value set', answerValueSet: '#vs' },
    {
      linkId: 'w',
      type: 'quantity',
      text: 'Weight',
      extension: [
        { url: `${SD}/questionnaire-unitOption`, valueCoding: { code: 'kg' } },
        { url: `${SD}/questionnaire-hidden`, valueBoolean: false },
        { url: `${SD}/questionnaire-unitOption`, valueCoding: { code: '[lb_av]' } },
      ],
    },
  ],
};

/** Drag a handle onto a row. jsdom has no layout, so the drop lands before the row. */
function drag(handle: HTMLElement, row: HTMLElement) {
  const dataTransfer = {
    setData: () => {},
    getData: () => '',
    types: [] as string[],
    effectAllowed: '',
    dropEffect: '',
  };
  fireEvent.dragStart(handle, { dataTransfer });
  fireEvent.dragOver(row, { dataTransfer });
  fireEvent.drop(row, { dataTransfer });
  fireEvent.dragEnd(handle, { dataTransfer });
}

function setup(index: number) {
  const store = createEditorStore(q);
  act(() => store.select(store.getState().document.items[index]!.uid));
  const utils = render(<AnvilEditor store={store} />);
  const item = () => toQuestionnaire(store.getState().document).item![index]!;
  return { ...utils, store, item };
}

describe('drag to reorder', () => {
  it('reorders answer options by their handles, with no up/down buttons left', () => {
    const { getByRole, queryByRole, item } = setup(0);
    expect(queryByRole('button', { name: /Move option up/ })).toBeNull();
    const handle = getByRole('button', { name: 'Move option 3' });
    drag(handle, handle.closest('ol')!.children[0] as HTMLElement);
    expect(item().answerOption!.map((o) => o.valueCoding!.code)).toEqual(['c', 'a', 'b']);
    // The whole option moves, including "initially selected".
    expect(item().answerOption![2]!.initialSelected).toBe(true);
  });

  it('moves a row with the arrow keys on its handle', () => {
    const { getByRole, item } = setup(0);
    fireEvent.keyDown(getByRole('button', { name: 'Move option 1' }), { key: 'ArrowDown' });
    expect(item().answerOption!.map((o) => o.valueCoding!.code)).toEqual(['b', 'a', 'c']);
    fireEvent.keyDown(getByRole('button', { name: 'Move option 1' }), { key: 'End' });
    expect(item().answerOption!.map((o) => o.valueCoding!.code)).toEqual(['a', 'c', 'b']);
    // Nothing happens past the ends.
    fireEvent.keyDown(getByRole('button', { name: 'Move option 1' }), { key: 'ArrowUp' });
    expect(item().answerOption!.map((o) => o.valueCoding!.code)).toEqual(['a', 'c', 'b']);
  });

  it('reorders the codes of a value set', () => {
    const { getByRole, store } = setup(1);
    const editor = within(getByRole('region', { name: 'Value set vs' }));
    const handle = editor.getByRole('button', { name: 'Move code 2' });
    drag(handle, handle.closest('ol')!.children[0] as HTMLElement);
    const vs = toQuestionnaire(store.getState().document).contained![0] as unknown as {
      compose: { include: Array<{ concept: Array<{ code: string }> }> };
    };
    expect(vs.compose.include[0]!.concept.map((c) => c.code)).toEqual(['y', 'x', 'z']);
  });

  it('reorders units without moving other extensions', () => {
    const { getByRole, item } = setup(2);
    const handle = getByRole('button', { name: 'Move unit 2' });
    drag(handle, handle.closest('ol')!.children[0] as HTMLElement);
    expect(item().extension!.map((e) => e.valueCoding?.code ?? e.url.split('-').at(-1))).toEqual([
      '[lb_av]',
      'hidden',
      'kg',
    ]);
  });
});
