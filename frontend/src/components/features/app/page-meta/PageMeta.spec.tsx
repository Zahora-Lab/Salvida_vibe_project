import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import PageMeta from './PageMeta';

describe('PageMeta (#105)', () => {
  beforeEach(() => {
    document.head.innerHTML =
      '<title>Salvida – Movilidad con Dignidad</title>' +
      '<meta name="description" content="landing">' +
      '<link rel="canonical" href="https://salvida.es/">';
  });

  it('sets title, description and canonical, and restores them on unmount', () => {
    const { unmount } = render(<PageMeta title="Contacto" description="Contacta" path="/contacto" />);

    expect(document.title).toBe('Contacto – Salvida');
    expect(document.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Contacta');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://salvida.es/contacto',
    );

    unmount();

    expect(document.title).toBe('Salvida – Movilidad con Dignidad');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('landing');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://salvida.es/');
  });

  it('adds a noindex tag only while mounted', () => {
    const { unmount } = render(<PageMeta noindex />);
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
    unmount();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });
});
