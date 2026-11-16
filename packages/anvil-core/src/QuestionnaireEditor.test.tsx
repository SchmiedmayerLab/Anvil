import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Questionnaire } from 'fhir/r4';
import { QuestionnaireEditor } from './QuestionnaireEditor';
import { createQuestionnaire } from './model';
import type { EditorPlugin } from './extensions';

function Harness({
  initial = createQuestionnaire(),
  plugins = [],
}: {
  initial?: Questionnaire;
  plugins?: readonly EditorPlugin[];
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <QuestionnaireEditor value={value} onChange={setValue} plugins={plugins} />
      <pre data-testid="document-state" hidden>
        {JSON.stringify(value)}
      </pre>
    </>
  );
}
const current = (): Questionnaire =>
  JSON.parse(screen.getByTestId('document-state').textContent ?? '{}');
const outline = () => screen.getByRole('navigation', { name: 'Items' });
const selectItem = (name: string) =>
  fireEvent.click(
    within(outline()).getByRole('button', {
      name: (accessibleName) =>
        accessibleName.includes(name) && !accessibleName.startsWith('Drag '),
    }),
  );
function dragTransfer(): DataTransfer {
  const data = new Map<string, string>();
  return {
    setData: vi.fn((format: string, value: string) => {
      data.set(format, value);
    }),
    getData: vi.fn((format: string) => data.get(format) ?? ''),
    effectAllowed: 'all',
    dropEffect: 'none',
    get types() {
      return [...data.keys()];
    },
  } as unknown as DataTransfer;
}
function startDrag(name: string) {
  const handle = within(outline()).getByRole('button', { name: `Drag ${name}` });
  const dataTransfer = dragTransfer();
  fireEvent.dragStart(handle, { dataTransfer });
  return { handle, dataTransfer };
}
function dragEvent(
  target: HTMLElement,
  type: 'dragenter' | 'dragover' | 'drop',
  dataTransfer: DataTransfer,
  clientY: number,
) {
  // jsdom may not expose DragEvent, so assign the pointer coordinate explicitly.
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    dataTransfer: { value: dataTransfer },
    clientY: { value: clientY },
  });
  fireEvent(target, event);
  return event;
}
function dropOnRow(path: string, dataTransfer: DataTransfer, clientY: number) {
  const row = outline().querySelector<HTMLElement>(`.outline-row[data-item-path="${path}"]`);
  expect(row).not.toBeNull();
  vi.spyOn(row!, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 100,
    right: 100,
    width: 100,
    height: 100,
    toJSON: () => ({}),
  });
  dragEvent(row!, 'dragover', dataTransfer, clientY);
  dragEvent(row!, 'drop', dataTransfer, clientY);
}
const addItem = (type: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: new RegExp(type) }),
  );
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('QuestionnaireEditor integration', () => {
  it.each(['__proto__', 'constructor', 'toString'])(
    'keeps an imported invalid item type %s editable and reports its validation error',
    (type) => {
      render(<Harness />);
      fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
      fireEvent.change(screen.getByLabelText('Or paste JSON'), {
        target: {
          value: JSON.stringify({
            resourceType: 'Questionnaire',
            status: 'draft',
            title: 'Repairable questionnaire',
            item: [{ linkId: 'repairable', type, text: 'Imported question' }],
          }),
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Import questionnaire' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
        'Repairable questionnaire',
      );
      expect(current().item?.[0]?.type).toBe(type);
      fireEvent.click(screen.getByRole('tab', { name: /Validation/ }));
      fireEvent.click(screen.getByRole('button', { name: /Choose a valid FHIR R4 item type/ }));
      expect(screen.getByLabelText('Item type')).toHaveValue(type);
      fireEvent.change(screen.getByLabelText('Item type'), { target: { value: 'string' } });
      expect(current().item?.[0]?.type).toBe('string');
      fireEvent.click(screen.getByRole('tab', { name: /Validation/ }));
      expect(screen.queryByText('Choose a valid FHIR R4 item type.')).not.toBeInTheDocument();
    },
  );

  it('rejects malformed imports, then imports a document without losing metadata or unknown fields', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Import JSON' }));
    fireEvent.change(screen.getByLabelText('Or paste JSON'), { target: { value: '{ invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import questionnaire' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid JSON');
    expect(current().title).toBe('Untitled questionnaire');
    const imported = {
      resourceType: 'Questionnaire',
      status: 'active',
      id: 'imported',
      title: 'Imported questionnaire',
      publisher: 'Example publisher',
      meta: { versionId: '12' },
      customProperty: { retain: true },
      extension: [{ url: 'urn:example:questionnaire', valueString: 'keep' }],
      item: [
        {
          linkId: 'q1',
          type: 'string',
          text: 'Imported question',
          modifierExtension: [{ url: 'urn:example:modifier', valueBoolean: true }],
        },
      ],
    };
    fireEvent.change(screen.getByLabelText('Or paste JSON'), {
      target: { value: JSON.stringify(imported) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import questionnaire' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(current()).toEqual(imported);
    expect(screen.getByLabelText('Publisher')).toHaveValue('Example publisher');
    expect(screen.getByLabelText('Title')).toHaveValue('Imported questionnaire');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Edited title' } });
    expect(current()).toEqual({ ...imported, title: 'Edited title' });
  });

  it('exports the current FHIR JSON using a browser download and releases the blob URL', async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:test-questionnaire');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
    let anchor: HTMLAnchorElement | undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      anchor = this;
    });
    const initial: Questionnaire = {
      resourceType: 'Questionnaire',
      status: 'draft',
      id: 'questionnaire-one',
      extension: [{ url: 'urn:example', valueInteger: 4 }],
      item: [{ linkId: 'q', type: 'integer', text: 'A number' }],
    };
    render(<Harness initial={initial} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(anchor?.download).toBe('questionnaire-one.json');
    expect(anchor?.href).toBe('blob:test-questionnaire');
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob | undefined;
    expect(blob?.type).toBe('application/fhir+json');
    vi.runOnlyPendingTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-questionnaire');
    vi.useRealTimers();
    const content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(blob!);
    });
    expect(JSON.parse(content)).toEqual(initial);
  });

  it('adds nested items, edits them, and preserves undo and redo history', () => {
    render(<Harness />);
    addItem('Group');
    expect(current().item?.[0]?.type).toBe('group');
    addItem('Short text');
    expect(current().item?.[0]?.item?.[0]?.type).toBe('string');
    fireEvent.change(screen.getByLabelText('Question text'), {
      target: { value: 'What is the preferred name?' },
    });
    expect(current().item?.[0]?.item?.[0]?.text).toBe('What is the preferred name?');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(current().item?.[0]?.item?.[0]?.text).toBe('New question');
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(current().item?.[0]?.item?.[0]?.text).toBe('What is the preferred name?');
  });

  it('reorders siblings and reparents an item to another group', () => {
    render(
      <Harness
        initial={{
          resourceType: 'Questionnaire',
          status: 'draft',
          item: [
            {
              linkId: 'a',
              type: 'group',
              text: 'Group A',
              item: [
                { linkId: 'first', type: 'string', text: 'First question' },
                { linkId: 'second', type: 'string', text: 'Second question' },
              ],
            },
            {
              linkId: 'b',
              type: 'group',
              text: 'Group B',
              item: [{ linkId: 'third', type: 'string', text: 'Third question' }],
            },
          ],
        }}
      />,
    );
    selectItem('Second question');
    fireEvent.click(screen.getByRole('button', { name: 'Move item up' }));
    expect(current().item?.[0]?.item?.map((item) => item.linkId)).toEqual(['second', 'first']);
    fireEvent.change(screen.getByLabelText('Item parent'), { target: { value: '1' } });
    expect(current().item?.[0]?.item?.map((item) => item.linkId)).toEqual(['first']);
    expect(current().item?.[1]?.item?.map((item) => item.linkId)).toEqual(['third', 'second']);
    expect(screen.getByLabelText('Link ID')).toHaveValue('second');
  });

  it('can move a nested item directly to an ancestor group', () => {
    render(
      <Harness
        initial={{
          resourceType: 'Questionnaire',
          status: 'draft',
          item: [
            {
              linkId: 'outer',
              type: 'group',
              text: 'Outer group',
              item: [
                {
                  linkId: 'inner',
                  type: 'group',
                  text: 'Inner group',
                  item: [{ linkId: 'leaf', type: 'string', text: 'Leaf question' }],
                },
              ],
            },
          ],
        }}
      />,
    );
    selectItem('Leaf question');
    const parent = screen.getByLabelText('Item parent');
    expect(within(parent).getByRole('option', { name: 'Outer group' })).toBeInTheDocument();
    fireEvent.change(parent, { target: { value: '0' } });
    expect(current().item?.[0]?.item?.map((item) => item.linkId)).toEqual(['inner', 'leaf']);
    expect(current().item?.[0]?.item?.[0]?.item).toBeUndefined();
  });

  it('applies source JSON safely and makes the update undoable', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: 'JSON' }));
    const source = screen.getByLabelText('Questionnaire JSON');
    fireEvent.change(source, { target: { value: '{' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid JSON');
    const imported = {
      resourceType: 'Questionnaire',
      status: 'draft',
      title: 'From source',
      extension: [{ url: 'urn:example', valueBoolean: false }],
    };
    fireEvent.change(source, { target: { value: JSON.stringify(imported) } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(current()).toEqual(imported);
    expect(screen.getByRole('button', { name: 'Apply changes' })).toBeDisabled();
    fireEvent.click(screen.getByRole('tab', { name: 'Editor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(current().title).toBe('Untitled questionnaire');
  });

  it('prevents inspector changes from competing with unapplied source edits', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('tab', { name: 'JSON' }));
    fireEvent.change(screen.getByLabelText('Questionnaire JSON'), {
      target: {
        value: JSON.stringify({
          resourceType: 'Questionnaire',
          status: 'draft',
          title: 'Pending source title',
        }),
      },
    });
    const title = screen.queryByLabelText('Title');
    if (title) expect(title).toBeDisabled();
    expect(current().title).toBe('Untitled questionnaire');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('tab', { name: 'Editor' }));
    expect(confirm).toHaveBeenCalledWith('Discard unapplied JSON edits?');
    expect((screen.getByLabelText('Questionnaire JSON') as HTMLTextAreaElement).value).toContain(
      'Pending source title',
    );
  });

  it('injects resource and item panels and runs plugin validation with item navigation', () => {
    const plugin: EditorPlugin = {
      id: 'review',
      questionnairePanels: [
        {
          id: 'publisher',
          title: 'Review metadata',
          component: ({ onChange }) => (
            <button type="button" onClick={() => onChange({ publisher: 'Review organization' })}>
              Set review publisher
            </button>
          ),
        },
      ],
      itemPanels: [
        {
          id: 'label',
          title: 'Review item',
          component: ({ onChange }) => (
            <button type="button" onClick={() => onChange({ text: 'Reviewed item' })}>
              Mark item reviewed
            </button>
          ),
        },
      ],
      validate: (questionnaire) =>
        questionnaire.item?.[0]?.text === 'Reviewed item'
          ? []
          : [
              {
                severity: 'error',
                code: 'review-required',
                message: 'The item needs review',
                path: 'Questionnaire.item[0]',
                itemPath: [0],
              },
            ],
    };
    render(
      <Harness
        initial={{
          resourceType: 'Questionnaire',
          status: 'draft',
          item: [{ linkId: 'q', type: 'string', text: 'Original question' }],
        }}
        plugins={[plugin]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Set review publisher' }));
    expect(current().publisher).toBe('Review organization');
    fireEvent.click(screen.getByRole('tab', { name: /Validation/ }));
    fireEvent.click(screen.getByRole('button', { name: /The item needs review/ }));
    expect(screen.getByLabelText('Link ID')).toHaveValue('q');
    fireEvent.click(screen.getByRole('button', { name: 'Mark item reviewed' }));
    expect(current().item?.[0]?.text).toBe('Reviewed item');
    fireEvent.click(screen.getByRole('tab', { name: /Validation/ }));
    expect(screen.queryByText('The item needs review')).not.toBeInTheDocument();
  });

  it('contains plugin validation errors without losing the editable questionnaire', () => {
    render(
      <Harness
        plugins={[
          {
            id: 'broken',
            validate: () => {
              throw new Error('Unexpected plugin failure');
            },
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: /Validation/ }));
    expect(
      screen.getByText('An extension validator failed. Check the extension configuration.'),
    ).toBeInTheDocument();
    expect(current().resourceType).toBe('Questionnaire');
  });

  describe('drag and drop', () => {
    const ordered: Questionnaire = {
      resourceType: 'Questionnaire',
      status: 'draft',
      item: [
        { linkId: 'first', type: 'string', text: 'First question' },
        { linkId: 'second', type: 'string', text: 'Second question' },
        { linkId: 'third', type: 'string', text: 'Third question' },
      ],
    };

    it('accepts dragenter on a valid target so native browsers permit the drop', () => {
      render(<Harness initial={ordered} />);
      const drag = startDrag('First question');
      const target = outline().querySelector<HTMLElement>('.outline-row[data-item-path="2"]')!;
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: 100,
        right: 100,
        width: 100,
        height: 100,
        toJSON: () => ({}),
      });
      const entered = dragEvent(target, 'dragenter', drag.dataTransfer, 90);
      expect(entered.defaultPrevented).toBe(true);
      expect(drag.dataTransfer.dropEffect).toBe('move');
      expect(current()).toEqual(ordered);
      fireEvent.dragEnd(drag.handle, { dataTransfer: drag.dataTransfer });
    });

    it('moves siblings forward and backward, follows selection, and supports undo', () => {
      render(<Harness initial={ordered} />);
      const forward = startDrag('First question');
      dropOnRow('2', forward.dataTransfer, 90);
      expect(current().item?.map((item) => item.linkId)).toEqual(['second', 'third', 'first']);
      expect(screen.getByLabelText('Link ID')).toHaveValue('first');
      expect(screen.queryByLabelText('Move to questionnaire root')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(current()).toEqual(ordered);
      const backward = startDrag('Third question');
      dropOnRow('0', backward.dataTransfer, 10);
      expect(current().item?.map((item) => item.linkId)).toEqual(['third', 'first', 'second']);
      expect(screen.getByLabelText('Link ID')).toHaveValue('third');
    });

    it('nests a question in a different group when dropped in its middle', () => {
      render(
        <Harness
          initial={{
            resourceType: 'Questionnaire',
            status: 'draft',
            item: [
              {
                linkId: 'a',
                type: 'group',
                text: 'Group A',
                item: [
                  { linkId: 'first', type: 'string', text: 'First question' },
                  { linkId: 'second', type: 'string', text: 'Second question' },
                ],
              },
              {
                linkId: 'b',
                type: 'group',
                text: 'Group B',
                item: [{ linkId: 'third', type: 'string', text: 'Third question' }],
              },
            ],
          }}
        />,
      );
      const drag = startDrag('First question');
      dropOnRow('1', drag.dataTransfer, 50);
      expect(current().item?.[0]?.item?.map((item) => item.linkId)).toEqual(['second']);
      expect(current().item?.[1]?.item?.map((item) => item.linkId)).toEqual(['third', 'first']);
      expect(screen.getByLabelText('Link ID')).toHaveValue('first');
      expect(screen.getByLabelText('Item parent')).toHaveValue('1');
    });

    it('rejects dropping a group into its own descendant', () => {
      const nested: Questionnaire = {
        resourceType: 'Questionnaire',
        status: 'draft',
        item: [
          {
            linkId: 'outer',
            type: 'group',
            text: 'Outer group',
            item: [
              {
                linkId: 'inner',
                type: 'group',
                text: 'Inner group',
                item: [{ linkId: 'leaf', type: 'string', text: 'Leaf question' }],
              },
            ],
          },
        ],
      };
      render(<Harness initial={nested} />);
      const drag = startDrag('Outer group');
      dropOnRow('0.0', drag.dataTransfer, 50);
      expect(current()).toEqual(nested);
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    });

    it('ignores external drags and canceled drags', () => {
      render(<Harness initial={ordered} />);
      const external = dragTransfer();
      external.setData('text/plain', '0');
      dropOnRow('2', external, 90);
      expect(current()).toEqual(ordered);
      const canceled = startDrag('First question');
      fireEvent.dragEnd(canceled.handle, { dataTransfer: canceled.dataTransfer });
      expect(screen.queryByLabelText('Move to questionnaire root')).not.toBeInTheDocument();
      dropOnRow('2', canceled.dataTransfer, 90);
      expect(current()).toEqual(ordered);
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    });

    it('moves a nested question to the questionnaire root drop zone', () => {
      render(
        <Harness
          initial={{
            resourceType: 'Questionnaire',
            status: 'draft',
            item: [
              {
                linkId: 'group',
                type: 'group',
                text: 'A group',
                item: [{ linkId: 'leaf', type: 'string', text: 'Leaf question' }],
              },
            ],
          }}
        />,
      );
      const drag = startDrag('Leaf question');
      const zone = within(
        screen.getByRole('complementary', { name: 'Questionnaire outline' }),
      ).getByLabelText('Move to questionnaire root');
      dragEvent(zone, 'dragover', drag.dataTransfer, 50);
      dragEvent(zone, 'drop', drag.dataTransfer, 50);
      expect(current().item?.map((item) => item.linkId)).toEqual(['group', 'leaf']);
      expect(current().item?.[0]?.item).toBeUndefined();
      expect(screen.getByLabelText('Link ID')).toHaveValue('leaf');
      expect(screen.getByLabelText('Item parent')).toHaveValue('');
    });
  });
});
