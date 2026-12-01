import { describe, it, expect, afterEach } from 'bun:test';
import { render, screen, cleanup } from '@testing-library/react';
import { SelectField } from './SelectField';
import { TextareaField } from './TextareaField';

describe('SelectField & TextareaField', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders SelectField with label, description, and error state', () => {
    render(
      <SelectField
        label="Kategori"
        required
        options={[
          { value: 'bug', label: 'Bug' },
          { value: 'feature', label: 'Fitur' },
        ]}
        value="bug"
        onChange={() => {}}
        error="Kategori wajib dipilih"
      />
    );

    expect(screen.getByText('Kategori')).toBeTruthy();
    expect(screen.getByText('Kategori wajib dipilih')).toBeTruthy();
  });

  it('renders TextareaField with label, value, and error state', () => {
    render(
      <TextareaField
        label="Catatan"
        required
        rows={3}
        value="Contoh catatan"
        onChange={() => {}}
        error="Catatan wajib diisi"
      />
    );

    expect(screen.getByText('Catatan')).toBeTruthy();
    expect(screen.getByText('Catatan wajib diisi')).toBeTruthy();
  });
});
