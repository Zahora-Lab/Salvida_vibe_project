import { useEffect } from 'react';

/** Public origin used for canonical URLs (#105). */
export const SITE_URL = 'https://salvida.es';

export interface PageMetaProps {
  /** Page title, without the " – Salvida" suffix (added here). Omit it to keep the site title. */
  title?: string;
  /** Meta description of the page. Only for public pages. */
  description?: string;
  /** Canonical path, e.g. "/contacto". Only for public pages. */
  path?: string;
  /** Asks search engines not to index the page (login, private app). */
  noindex?: boolean;
}

/**
 * Replaces the content of a tag that `index.html` already has (description,
 * canonical) and restores it when the page unmounts. React 19 would add a
 * second <meta>/<link> instead of replacing the static one, and the crawlers
 * that don't run JavaScript need the static values for the landing.
 */
function useReplaceAttribute(selector: string, attribute: string, value: string | undefined) {
  useEffect(() => {
    if (value === undefined) return;
    const element = document.head.querySelector(selector);
    if (!element) return;
    const previous = element.getAttribute(attribute);
    element.setAttribute(attribute, value);
    return () => {
      if (previous === null) element.removeAttribute(attribute);
      else element.setAttribute(attribute, previous);
    };
  }, [selector, attribute, value]);
}

/**
 * #105 — Title, description, canonical URL and robots directive of a page.
 * The title and the `noindex` tag use React 19's native <title>/<meta>, which
 * are moved to <head> and removed on unmount; description and canonical
 * replace the static tags of `index.html` (see `useReplaceAttribute`).
 */
export default function PageMeta({ title, description, path, noindex = false }: PageMetaProps) {
  useReplaceAttribute('meta[name="description"]', 'content', description);
  useReplaceAttribute(
    'link[rel="canonical"]',
    'href',
    path === undefined ? undefined : `${SITE_URL}${path}`,
  );

  return (
    <>
      {title !== undefined && <title>{`${title} – Salvida`}</title>}
      {noindex && <meta name="robots" content="noindex, nofollow" />}
    </>
  );
}
