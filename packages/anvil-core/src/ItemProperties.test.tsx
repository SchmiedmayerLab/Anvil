import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Questionnaire, QuestionnaireItem } from 'fhir/r4';
import { ItemProperties } from './ItemProperties';
import { ITEM_CONTROL_URL, STANDARD_ITEM_CONTROLS, type EditorPlugin } from './extensions';

afterEach(cleanup);

function setup(
  item: QuestionnaireItem,
  extra: { questionnaire?: Questionnaire; plugins?: readonly EditorPlugin[] } = {},
) {
  const onChange = vi.fn();
  const onRenameLinkId = vi.fn();
  render(
    <ItemProperties
      questionnaire={
        extra.questionnaire ?? { resourceType: 'Questionnaire', status: 'draft', item: [item] }
      }
      item={item}
      path={[0]}
      onChange={onChange}
      onRenameLinkId={onRenameLinkId}
      plugins={extra.plugins}
    />,
  );
  return { onChange, onRenameLinkId };
}

describe('ItemProperties', () => {
  it('patches one property without silently removing fields during type changes', () => {
    const { onChange, onRenameLinkId } = setup({
      linkId: 'question',
      type: 'choice',
      text: 'Pick one',
      answerOption: [{ valueString: 'A' }],
      extension: [{ url: 'https://example.org/custom', valueBoolean: true }],
    });
    fireEvent.change(screen.getByLabelText('Item type'), { target: { value: 'integer' } });
    expect(onChange).toHaveBeenCalledWith({ type: 'integer' });
    fireEvent.change(screen.getByLabelText('Link ID'), { target: { value: 'renamed' } });
    expect(onRenameLinkId).toHaveBeenCalledWith('renamed');
  });

  it('preserves option metadata when editing a coding and removes empty option arrays', () => {
    const { onChange } = setup({
      linkId: 'question',
      type: 'choice',
      answerOption: [
        {
          id: 'stable-option',
          extension: [{ url: 'https://example.org/score', valueInteger: 1 }],
          valueCoding: { system: 'urn:example', code: 'a', display: 'A', version: '1' },
        },
      ],
    });
    fireEvent.change(screen.getByLabelText('Option 1 code'), { target: { value: 'b' } });
    expect(onChange).toHaveBeenLastCalledWith({
      answerOption: [
        {
          id: 'stable-option',
          extension: [{ url: 'https://example.org/score', valueInteger: 1 }],
          valueCoding: { system: 'urn:example', code: 'b', display: 'A', version: '1' },
        },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove answer option 1' }));
    expect(onChange).toHaveBeenLastCalledWith({ answerOption: undefined });
  });

  it('switches choice value types explicitly while keeping extensions', () => {
    const { onChange } = setup({
      linkId: 'question',
      type: 'choice',
      answerOption: [{ id: 'stable-option', valueString: 'A' }],
    });
    fireEvent.change(screen.getByLabelText('Option 1 type'), { target: { value: 'Integer' } });
    expect(onChange).toHaveBeenLastCalledWith({
      answerOption: [{ id: 'stable-option', valueInteger: 0 }],
    });
  });

  it('uses a boolean answer for exists and clears behavior with the last condition', () => {
    const item: QuestionnaireItem = {
      linkId: 'dependent',
      type: 'string',
      enableBehavior: 'all',
      enableWhen: [
        { id: 'stable-condition', question: 'source', operator: '=', answerString: 'yes' },
      ],
    };
    const { onChange } = setup(item, {
      questionnaire: {
        resourceType: 'Questionnaire',
        status: 'draft',
        item: [{ linkId: 'source', type: 'string' }, item],
      },
    });
    fireEvent.change(screen.getByLabelText('Condition 1 operator'), {
      target: { value: 'exists' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      enableWhen: [
        { id: 'stable-condition', question: 'source', operator: 'exists', answerBoolean: true },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove condition 1' }));
    expect(onChange).toHaveBeenLastCalledWith({ enableWhen: undefined, enableBehavior: undefined });
  });

  it('injects custom item controls and panels without depending on application code', () => {
    const plugin: EditorPlugin = {
      id: 'example',
      itemControls: [
        {
          system: 'urn:example:controls',
          code: 'special',
          label: 'Special control',
          itemTypes: ['string'],
        },
      ],
      itemPanels: [
        {
          id: 'example-details',
          title: 'Example details',
          component: ({ onChange }) => (
            <button type="button" onClick={() => onChange({ prefix: 'Example' })}>
              Set example prefix
            </button>
          ),
        },
      ],
    };
    const { onChange } = setup(
      { linkId: 'question', type: 'string', extension: [{ url: 'urn:other', valueBoolean: true }] },
      { plugins: [plugin] },
    );
    fireEvent.change(screen.getByLabelText('Item control'), {
      target: { value: JSON.stringify(['urn:example:controls', 'special']) },
    });
    const change = onChange.mock.calls.at(-1)?.[0];
    expect(change.extension).toContainEqual({ url: 'urn:other', valueBoolean: true });
    expect(change.extension).toContainEqual({
      url: ITEM_CONTROL_URL,
      valueCodeableConcept: {
        coding: [{ system: 'urn:example:controls', code: 'special', display: 'Special control' }],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Set example prefix' }));
    expect(onChange).toHaveBeenLastCalledWith({ prefix: 'Example' });
  });

  it('displays imported custom controls without rewriting them', () => {
    const { onChange } = setup({
      linkId: 'question',
      type: 'string',
      extension: [
        {
          url: ITEM_CONTROL_URL,
          valueCodeableConcept: {
            coding: [
              { system: 'urn:custom', code: 'unregistered', display: 'Unregistered control' },
            ],
          },
        },
      ],
    });
    expect(screen.getByRole('option', { name: 'Unregistered control (imported)' })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('offers standard item controls only when explicitly registered', () => {
    setup({ linkId: 'question', type: 'choice' });
    expect(screen.queryByRole('option', { name: 'Radio buttons' })).toBeNull();
    cleanup();
    setup(
      { linkId: 'question', type: 'choice' },
      { plugins: [{ id: 'standard-controls', itemControls: STANDARD_ITEM_CONTROLS }] },
    );
    expect(screen.getByRole('option', { name: 'Radio buttons' })).toBeTruthy();
  });
});
