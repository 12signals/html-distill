import { describe, expect, it, vi } from 'vitest';
import { cleanEmailHtml } from '../src/index.js';

describe('cleanEmailHtml web-version extraction', () => {
  describe('recognized web-version notices', () => {
    it('extracts and removes a German “Online anzeigen” notice', () => {
      const onWebVersion = vi.fn();
      const html = `
        <p>Editorial introduction.</p>
        <div><a href="https://view.example.test/issues/42">Online anzeigen</a></div>
        <p>Issue content.</p>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith('https://view.example.test/issues/42');
      expect(cleaned).toContain('Editorial introduction.');
      expect(cleaned).toContain('Issue content.');
      expect(cleaned).not.toContain('Online anzeigen');
      expect(cleaned).not.toContain('https://view.example.test/issues/42');
      expect(cleaned).not.toContain('<div');
    });

    it('recognizes an English label assembled from nested child nodes', () => {
      const onWebVersion = vi.fn();
      const html = `
        <div>
          <a href="http://view.example.test/issues/43">
            <span>View <em>in</em> <strong>browser</strong></span>
          </a>
        </div>
        <p>Release notes follow.</p>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith('http://view.example.test/issues/43');
      expect(cleaned).toContain('Release notes follow.');
      expect(cleaned).not.toContain('View');
      expect(cleaned).not.toContain('browser');
      expect(cleaned).not.toContain('http://view.example.test/issues/43');
    });

    it('recognizes “Zur Webseitensicht” nested in a span', () => {
      const onWebVersion = vi.fn();
      const html = `
        <section>
          <p>Die Einleitung bleibt erhalten.</p>
          <a href="https://view.example.test/issues/48"><span>Zur Webseitensicht</span></a>
          <p><a href="https://example.test/articles/48">Den vollständigen Artikel lesen</a></p>
        </section>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith('https://view.example.test/issues/48');
      expect(cleaned).not.toContain('Zur Webseitensicht');
      expect(cleaned).not.toContain('https://view.example.test/issues/48');
      expect(cleaned).toContain('Die Einleitung bleibt erhalten.');
      expect(cleaned).toContain('href="https://example.test/articles/48"');
      expect(cleaned).toContain('Den vollständigen Artikel lesen');
    });

    it('removes a nested display hint and its preceding root title', () => {
      const onWebVersion = vi.fn();
      const html = `
        Example Online View
        <div>
          <span>Wenn diese E-Mail nicht richtig angezeigt wird, bitte <a href="https://view.example.test/messages/49">hier</a> klicken.</span>
        </div>
        <p>Der Newsletter-Inhalt bleibt erhalten.</p>
        <p><a href="https://example.test/archive/49">Zum Newsletter-Archiv</a></p>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith('https://view.example.test/messages/49');
      expect(cleaned).not.toContain('Example Online View');
      expect(cleaned).not.toContain('Wenn diese E-Mail nicht richtig angezeigt wird');
      expect(cleaned).not.toContain('bitte');
      expect(cleaned).not.toContain('https://view.example.test/messages/49');
      expect(cleaned).toContain('Der Newsletter-Inhalt bleibt erhalten.');
      expect(cleaned).toContain('href="https://example.test/archive/49"');
      expect(cleaned).toContain('Zum Newsletter-Archiv');
    });

    it('removes a complete German hint when only “hier” is linked', () => {
      const onWebVersion = vi.fn();
      const html = `
        <p>Wird diese E-Mail nicht richtig dargestellt? Klicken Sie <a href="https://view.example.test/messages/abc">hier</a>.</p>
        <p>Die eigentliche Nachricht bleibt erhalten.</p>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith('https://view.example.test/messages/abc');
      expect(cleaned).toContain('Die eigentliche Nachricht bleibt erhalten.');
      expect(cleaned).not.toContain('Wird diese E-Mail nicht richtig dargestellt?');
      expect(cleaned).not.toContain('Klicken Sie');
      expect(cleaned).not.toContain('https://view.example.test/messages/abc');
    });

    it('removes only the web-version action from a block that also contains unsubscribe', () => {
      const onWebVersion = vi.fn();
      const html = `
        <footer>
          <a href="https://view.example.test/issues/44">View in browser</a>
          <span> · </span>
          <a href="https://example.test/unsubscribe?token=keep-me">Unsubscribe</a>
        </footer>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith('https://view.example.test/issues/44');
      expect(cleaned).not.toContain('View in browser');
      expect(cleaned).not.toContain('https://view.example.test/issues/44');
      expect(cleaned).toContain('href="https://example.test/unsubscribe?token=keep-me"');
      expect(cleaned).toContain('>Unsubscribe</a>');
    });

    it('passes the web-version URL with its query string unchanged', () => {
      const onWebVersion = vi.fn();
      const html = `
        <a href="https://view.example.test/render?utm_source=newsletter&amp;token=a%2Bb%3D%3D&amp;edition=2026-12">
          View in browser
        </a>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith(
        'https://view.example.test/render?utm_source=newsletter&token=a%2Bb%3D%3D&edition=2026-12',
      );
      expect(cleaned).not.toContain('view.example.test/render');
    });

    it('uses the first safe absolute HTTP(S) URL among multiple candidates', () => {
      const onWebVersion = vi.fn();
      const html = `
        <p><a href="/archive/current">View in browser</a></p>
        <p><a href="https://first.example.test/issues/45">Online anzeigen</a></p>
        <p><a href="http://second.example.test/issues/45">View in browser</a></p>
        <main>Newsletter body.</main>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith('https://first.example.test/issues/45');
      expect(cleaned).toContain('Newsletter body.');
      expect(cleaned).not.toContain('https://first.example.test/issues/45');
      expect(cleaned).not.toContain('http://second.example.test/issues/45');
    });
  });

  describe('safety and false-positive prevention', () => {
    it.each([
      ['a non-HTTP(S) URL', 'mailto:preview@example.test'],
      ['a relative URL', '/newsletters/46'],
      ['a protocol-relative URL', '//view.example.test/newsletters/46'],
    ])('does not extract %s', (_description, href) => {
      const onWebVersion = vi.fn();
      const cleaned = cleanEmailHtml(`<p><a href="${href}">View in browser</a></p>`, {
        onWebVersion,
      });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(cleaned).toContain('View in browser');
    });

    it('keeps ordinary content links and quoted mentions of web-version labels', () => {
      const onWebVersion = vi.fn();
      const html = `
        <article>
          <h2>Email interface terminology</h2>
          <p>Our style guide quotes “View in browser” and “Online anzeigen” as interface labels.</p>
          <p><a href="https://docs.example.test/email/browser-links">Read the browser-link guide</a></p>
        </article>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(cleaned).toContain('“View in browser”');
      expect(cleaned).toContain('“Online anzeigen”');
      expect(cleaned).toContain('href="https://docs.example.test/email/browser-links"');
      expect(cleaned).toContain('Read the browser-link guide');
    });

    it('keeps ordinary links labeled “Bitte hier klicken”', () => {
      const onWebVersion = vi.fn();
      const html = `
        <article>
          <p><a href="https://example.test/reports/50">Bitte hier klicken</a>, um den Bericht zu öffnen.</p>
          <p>Weitere Informationen bleiben ebenfalls erhalten.</p>
        </article>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(cleaned).toContain('href="https://example.test/reports/50"');
      expect(cleaned).toContain('>Bitte hier klicken</a>');
      expect(cleaned).toContain('um den Bericht zu öffnen.');
      expect(cleaned).toContain('Weitere Informationen bleiben ebenfalls erhalten.');
    });

    it('keeps display hints and “hier” links for purposes other than the web version', () => {
      const onWebVersion = vi.fn();
      const html = `
        <article>
          <p>Wenn die Karte nicht richtig angezeigt wird, bitte <a href="https://example.test/map/51">hier</a> klicken.</p>
          <p>Für Hilfe bei der Anmeldung <a href="https://example.test/support/51">hier</a> klicken.</p>
          <p><a href="https://example.test/news/51">Weitere Nachrichten lesen</a></p>
        </article>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(cleaned).toContain('Wenn die Karte nicht richtig angezeigt wird');
      expect(cleaned).toContain('href="https://example.test/map/51"');
      expect(cleaned).toContain('Für Hilfe bei der Anmeldung');
      expect(cleaned).toContain('href="https://example.test/support/51"');
      expect(cleaned).toContain('href="https://example.test/news/51"');
      expect(cleaned).toContain('Weitere Nachrichten lesen');
    });

    it('keeps the previous output, including the web-version link, without opt-in', () => {
      const html = `
        <p><a href="https://view.example.test/issues/47">View in browser</a></p>
        <p>Newsletter body.</p>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('href="https://view.example.test/issues/47"');
      expect(cleaned).toContain('>View in browser</a>');
      expect(cleaned).toContain('Newsletter body.');
    });
  });
});
