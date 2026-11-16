import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateQuestionnaire, type Questionnaire } from 'anvil-core';
import { App } from './App';
import { exampleQuestionnaire } from './example';

const STORAGE_KEY = 'anvil.questionnaire.r4.v1';
beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('Anvil browser drafts', () => {
  it('restores a valid draft without rewriting storage on load', () => {
    const saved: Questionnaire = {
      resourceType: 'Questionnaire',
      status: 'draft',
      title: 'Restored draft',
      item: [{ linkId: 'restored', type: 'string', text: 'A saved question' }],
      extension: [{ url: 'urn:example:draft', valueString: 'Preserved metadata' }],
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    const save = vi.spyOn(Storage.prototype, 'setItem');
    render(<App />);
    expect(screen.getByLabelText('Title')).toHaveValue('Restored draft');
    expect(screen.getByRole('status', { name: 'Draft storage' })).toHaveTextContent(
      'Draft restored from this browser',
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('persists ordinary edits to browser storage', () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Edited patient intake' },
    });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')).toEqual({
      ...exampleQuestionnaire,
      title: 'Edited patient intake',
    });
    expect(screen.getByRole('status', { name: 'Draft storage' })).toHaveTextContent(
      'All changes saved in this browser',
    );
  });

  it('keeps a malformed saved draft intact while allowing edits to the fallback document', () => {
    const damagedDraft = '{ malformed draft';
    localStorage.setItem(STORAGE_KEY, damagedDraft);
    const save = vi.spyOn(Storage.prototype, 'setItem');
    render(<App />);
    expect(screen.getByLabelText('Title')).toHaveValue(exampleQuestionnaire.title);
    expect(screen.getByRole('status', { name: 'Draft storage' })).toHaveTextContent(
      'The saved draft could not be loaded',
    );
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Unsaved recovery work' },
    });
    expect(screen.getByLabelText('Title')).toHaveValue('Unsaved recovery work');
    expect(localStorage.getItem(STORAGE_KEY)).toBe(damagedDraft);
    expect(save).not.toHaveBeenCalled();
  });

  it('reports storage quota failures without preventing further editing', () => {
    const previous = JSON.stringify({
      resourceType: 'Questionnaire',
      status: 'draft',
      title: 'Existing draft',
    });
    localStorage.setItem(STORAGE_KEY, previous);
    const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is full', 'QuotaExceededError');
    });
    render(<App />);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'First unsaved edit' } });
    expect(screen.getByLabelText('Title')).toHaveValue('First unsaved edit');
    expect(screen.getByRole('status', { name: 'Draft storage' })).toHaveTextContent(
      'Browser storage is unavailable or full. Export JSON to keep changes.',
    );
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Second unsaved edit' } });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Second unsaved edit');
    expect(save).toHaveBeenCalledOnce();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
  });

  it('starts with an example that passes the supported R4 validation checks', () => {
    expect(
      validateQuestionnaire(exampleQuestionnaire).filter((issue) => issue.severity === 'error'),
    ).toEqual([]);
    render(<App />);
    expect(screen.getByLabelText('Title')).toHaveValue(exampleQuestionnaire.title);
    expect(screen.getByRole('button', { name: 'Checks passed' })).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
