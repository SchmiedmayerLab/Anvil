import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { AnvilEditor, createEditorStore, toQuestionnaire, walkItems, type Questionnaire } from '../src';

afterEach(cleanup);

const q: Questionnaire = {
  resourceType: 'Questionnaire',
  status: 'draft',
  title: 'Check-in',
  item: [
    { linkId: 'mood', type: 'string', text: 'Mood?' },
    {
      linkId: 'sleep',
      type: 'group',
      text: 'Sleep',
      item: [{ linkId: 'hours', type: 'decimal', text: 'Hours?' }],
    },
  ],
};

function setup() {
  const store = createEditorStore(q);
  const utils = render(<AnvilEditor store={store} />);
  const uids = new Map<string, string>();
  walkItems(store.getState().document.items, (i) => void uids.set(i.data.linkId, i.uid));
  const row = (linkId: string) => utils.container.querySelector<HTMLElement>(`.anvil-row-item[data-uid="${uids.get(linkId)}"]`)!;
  const linkIds = () => toQuestionnaire(store.getState().document).item!.map((i) => i.linkId);
  return { ...utils, store, uids, row, linkIds };
}

describe('outline context menu', () => {
  it('opens on right-click, selects the item and runs an action', () => {
    const { getByRole, queryByRole, store, uids, row, linkIds } = setup();
    fireEvent.contextMenu(row('mood'), { clientX: 40, clientY: 60 });
    expect(store.getState().selection).toBe(uids.get('mood'));
    const menu = getByRole('menu', { name: 'Actions for “Mood?”' });
    expect(within(menu).getByRole('menuitem', { name: /Move up/ })).toHaveProperty('disabled', true);
    expect(within(menu).getByRole('menuitem', { name: /Move out of group/ })).toHaveProperty('disabled', true);

    fireEvent.click(within(menu).getByRole('menuitem', { name: /Move down/ }));
    expect(linkIds()).toEqual(['sleep', 'mood']);
    expect(queryByRole('menu')).toBeNull();
  });

  it('adds items from a submenu of templates', () => {
    const { getByRole, row, store } = setup();
    fireEvent.contextMenu(row('sleep'));
    const menu = getByRole('menu', { name: 'Actions for “Sleep”' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Add item inside' }));
    fireEvent.click(within(getByRole('menu', { name: 'Add item inside' })).getByRole('menuitem', { name: 'Boolean' }));
    const group = toQuestionnaire(store.getState().document).item![1]!;
    expect(group.item!.map((i) => i.type)).toEqual(['decimal', 'boolean']);
  });

  it('works from the keyboard and gives focus back to the row', () => {
    const { getByRole, queryByRole, row, store, uids } = setup();
    act(() => store.select(uids.get('hours')!));
    row('hours').focus();
    fireEvent.keyDown(row('hours'), { key: 'F10', shiftKey: true });
    const menu = getByRole('menu', { name: 'Actions for “Hours?”' });
    const first = within(menu).getAllByRole('menuitem')[0]!;
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Add item inside' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    const sub = getByRole('menu', { name: 'Add item inside' });
    expect(sub.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(queryByRole('menu', { name: 'Add item inside' })).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(row('hours'));
  });

  it('copies the link ID and asks before deleting', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { getByRole, row, linkIds } = setup();
    fireEvent.contextMenu(row('mood'));
    await act(async () => fireEvent.click(within(getByRole('menu')).getByRole('menuitem', { name: 'Copy link ID' })));
    expect(writeText).toHaveBeenCalledWith('mood');

    fireEvent.contextMenu(row('mood'));
    await act(async () => fireEvent.click(within(getByRole('menu')).getByRole('menuitem', { name: /Delete/ })));
    expect(document.querySelector('dialog[aria-label="Delete “Mood?”?"]')).not.toBeNull();
    expect(linkIds()).toEqual(['mood', 'sleep']);
  });

  it('closes on a click outside', () => {
    const { getByRole, queryByRole, row } = setup();
    fireEvent.contextMenu(row('mood'));
    expect(getByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(queryByRole('menu')).toBeNull();
  });

  it('collapses and expands everything from the questionnaire row', () => {
    const { container, getByRole, queryByRole } = setup();
    const root = container.querySelector<HTMLElement>('.anvil-row-root')!;
    fireEvent.contextMenu(root);
    fireEvent.click(within(getByRole('menu', { name: 'Questionnaire actions' })).getByRole('menuitem', { name: 'Collapse all' }));
    expect(queryByRole('treeitem', { name: /Hours\?/ })).toBeNull();
    fireEvent.contextMenu(root);
    fireEvent.click(within(getByRole('menu')).getByRole('menuitem', { name: 'Expand all' }));
    expect(getByRole('treeitem', { name: /Hours\?/ })).toBeTruthy();
  });
});
