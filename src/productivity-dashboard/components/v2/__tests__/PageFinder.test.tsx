import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { PageFinder } from '../PageFinder';
import { buildFinderIndex } from '../pageFinderIndex';
import type { EntityFinderEntry } from '../entityFinderIndex';
import { takeHelpQuery } from '../help/helpQueryHandoff';

// AppSidebar (the catalog's home) reads these; the index needs none of them.
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { config: { featureFlags: {} } } } }) }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../../../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark', setTheme: jest.fn() }) }));
jest.mock('../../../../lib/supabase', () => ({ supabase: null }));

describe('PageFinder', () => {
  const index = buildFinderIndex({ canManage: true });

  it('opens with the query box focused and every page listed', () => {
    render(<PageFinder open onClose={jest.fn()} index={index} onGo={jest.fn()} />);
    const box = screen.getByRole('combobox', { name: 'Find a page, role or person' });
    expect(document.activeElement).toBe(box);
    expect(screen.getAllByRole('option')).toHaveLength(index.length);
  });

  it('filters as you type and opens the highlighted result with Enter', () => {
    const onGo = jest.fn();
    const onClose = jest.fn();
    render(<PageFinder open onClose={onClose} index={index} onGo={onGo} />);
    const box = screen.getByRole('combobox', { name: 'Find a page, role or person' });
    fireEvent.change(box, { target: { value: 'declin' } });
    const options = screen.getAllByRole('option');
    expect(options[0].textContent).toContain('Offers');
    expect(options[0].textContent).toContain('Results');
    expect(options[0].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onClose).toHaveBeenCalled();
    expect(onGo).toHaveBeenCalledWith({ kind: 'page', id: 'offers' });
  });

  it('moves the highlight with the arrow keys', () => {
    const onGo = jest.fn();
    render(<PageFinder open onClose={jest.fn()} index={index} onGo={onGo} />);
    const box = screen.getByRole('combobox', { name: 'Find a page, role or person' });
    fireEvent.change(box, { target: { value: 'mapping' } });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    const options = screen.getAllByRole('option');
    expect(options[1].getAttribute('aria-selected')).toBe('true');
    expect(box.getAttribute('aria-activedescendant')).toBe(options[1].id);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onGo).toHaveBeenCalledWith(expect.objectContaining({ kind: 'settings' }));
  });

  it('searches Help for typed words without putting them in the address', () => {
    const onGo = jest.fn();
    render(<PageFinder open onClose={jest.fn()} index={index} onGo={onGo} />);
    const box = screen.getByRole('combobox', { name: 'Find a page, role or person' });
    fireEvent.change(box, { target: { value: ' Ada Lovelace ' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onGo).toHaveBeenCalledWith({ kind: 'path', path: '/help' });
    // Help reads the words once, from memory.
    expect(takeHelpQuery()).toBe('Ada Lovelace');
    expect(takeHelpQuery()).toBeNull();
  });

  it('says so when nothing matches', () => {
    render(<PageFinder open onClose={jest.fn()} index={index} onGo={jest.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Find a page, role or person' }), { target: { value: 'zzzz' } });
    expect(screen.getByRole('status').textContent).toMatch(/Nothing matches “zzzz”/);
  });

  describe('things by name', () => {
    const thing = (kind: EntityFinderEntry['kind'], id: string, name: string, fact: string, path: string): EntityFinderEntry => ({
      key: `entity:${kind}:${id}`, kind, name, fact, path, terms: [name.toLowerCase()], words: name.toLowerCase().split(' '), rank: 0,
    });
    const entities = [
      thing('role', 'r1', 'Offers Analyst', 'JR-1 · Finance · Open', '/open-req-status/r1'),
      thing('recruiter', 'p1', 'Quinn Example', '3 open roles', '/diagnose/recruiter/p1'),
      thing('department', 'Finance', 'Finance', '1 open role', '/leader?dept=Finance'),
    ];

    it('lists them below the pages, each naming its kind and one fact, before the Help line', () => {
      render(<PageFinder open onClose={jest.fn()} index={index} entities={entities} onGo={jest.fn()} />);
      fireEvent.change(screen.getByRole('combobox', { name: 'Find a page, role or person' }), { target: { value: 'offers' } });
      const texts = screen.getAllByRole('option').map(option => option.textContent ?? '');
      const offersPage = texts.findIndex(text => text.startsWith('Offers ·'));
      const role = texts.findIndex(text => text.includes('Offers Analyst · Role'));
      expect(offersPage).toBeGreaterThanOrEqual(0);
      expect(role).toBeGreaterThan(offersPage);
      expect(texts[role]).toContain('JR-1 · Finance · Open');
      expect(texts[texts.length - 1]).toContain('Search help for');
    });

    it('opens the thing’s page with Enter', () => {
      const onGo = jest.fn();
      render(<PageFinder open onClose={jest.fn()} index={index} entities={entities} onGo={onGo} />);
      const box = screen.getByRole('combobox', { name: 'Find a page, role or person' });
      fireEvent.change(box, { target: { value: 'quinn' } });
      const options = screen.getAllByRole('option');
      expect(options[0].textContent).toContain('Quinn Example · Recruiter');
      expect(options[0].textContent).toContain('3 open roles');
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(onGo).toHaveBeenCalledWith({ kind: 'path', path: '/diagnose/recruiter/p1' });
    });

    it('lists none before anything is typed, and says nothing matched only when nothing did', () => {
      render(<PageFinder open onClose={jest.fn()} index={index} entities={entities} onGo={jest.fn()} />);
      expect(screen.getAllByRole('option')).toHaveLength(index.length);
      fireEvent.change(screen.getByRole('combobox', { name: 'Find a page, role or person' }), { target: { value: 'quinn' } });
      expect(screen.queryByRole('status')).toBeNull();
    });
  });

  it('shows the keyboard shortcuts in place, with a way back to the search', () => {
    const onGo = jest.fn();
    render(<PageFinder open onClose={jest.fn()} index={index} onGo={onGo} />);
    const box = screen.getByRole('combobox', { name: 'Find a page, role or person' });
    fireEvent.change(box, { target: { value: 'keyboard' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onGo).not.toHaveBeenCalled();
    const list = screen.getByTestId('finder-shortcuts');
    expect(list.textContent).toContain('⌘K / Ctrl+K');
    expect(list.textContent).toContain('Customize navigation');
    fireEvent.click(screen.getByRole('button', { name: 'Back to search' }));
    expect(screen.getByRole('combobox', { name: 'Find a page, role or person' })).toBeTruthy();
  });
});
