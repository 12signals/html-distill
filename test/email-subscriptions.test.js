import { describe, expect, it, vi } from 'vitest';
import { cleanEmailHtml } from '../src/index.js';

describe('cleanEmailHtml subscription extraction', () => {
  describe('recognized subscription actions', () => {
    it('extracts “Newsletter abonnieren” as subscribe', () => {
      const onSubscription = vi.fn();
      const href = 'https://mail.example.test/subscribe/list-a';
      const html = `
        <p><a href="${href}">Newsletter abonnieren</a></p>
        <p>Die nächste Ausgabe erscheint am Freitag.</p>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith('subscribe', href);
      expect(cleaned).not.toContain('Newsletter abonnieren');
      expect(cleaned).not.toContain(href);
      expect(cleaned).toContain('Die nächste Ausgabe erscheint am Freitag.');
    });

    it.each([
      ['Abmelden', 'https://mail.example.test/unsubscribe/de'],
      ['Unsubscribe', 'https://mail.example.test/unsubscribe/en'],
      ['Abbestellen', 'https://mail.example.test/unsubscribe/alternate'],
    ])('extracts “%s” as unsubscribe', (label, href) => {
      const onSubscription = vi.fn();
      const html = `
        <footer><a href="${href}">${label}</a></footer>
        <main>Redaktioneller Inhalt.</main>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith('unsubscribe', href);
      expect(cleaned).not.toContain(label);
      expect(cleaned).not.toContain(href);
      expect(cleaned).toContain('Redaktioneller Inhalt.');
    });

    it('extracts “Subscribe now” as subscribe', () => {
      const onSubscription = vi.fn();
      const href = 'https://mail.example.test/subscribe/weekly';
      const html = `
        <aside><a href="${href}"><span>Subscribe <strong>now</strong></span></a></aside>
        <article>Weekly notes.</article>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith('subscribe', href);
      expect(cleaned).not.toContain('Subscribe');
      expect(cleaned).not.toContain(href);
      expect(cleaned).toContain('Weekly notes.');
    });

    it('reports identical direct duplicates for the same target only once and removes all of them', () => {
      const onSubscription = vi.fn();
      const href = 'https://mail.example.test/unsubscribe/duplicate';
      const html = `
        <div>
          <a href="${href}">Abmelden</a>
          <a href="${href}">Abmelden</a>
        </div>
        <p>Der Inhalt bleibt erhalten.</p>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith('unsubscribe', href);
      expect(cleaned).not.toContain('Abmelden');
      expect(cleaned).not.toContain(href);
      expect(cleaned).toContain('Der Inhalt bleibt erhalten.');
    });

    it('removes only the subscription link from a shared web-version and imprint row', () => {
      const onSubscription = vi.fn();
      const unsubscribeHref = 'https://mail.example.test/unsubscribe/shared-row';
      const html = `
        <footer>
          <a href="https://view.example.test/issues/17">View in browser</a>
          <span> · </span>
          <a href="${unsubscribeHref}">Unsubscribe</a>
          <span> · </span>
          <a href="https://legal.example.test/imprint">Impressum</a>
        </footer>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith('unsubscribe', unsubscribeHref);
      expect(cleaned).not.toContain('>Unsubscribe</a>');
      expect(cleaned).not.toContain(unsubscribeHref);
      expect(cleaned).toContain('href="https://view.example.test/issues/17"');
      expect(cleaned).toContain('>View in browser</a>');
      expect(cleaned).toContain('href="https://legal.example.test/imprint"');
      expect(cleaned).toContain('>Impressum</a>');
    });

    it('passes the complete subscription URL query string unchanged', () => {
      const onSubscription = vi.fn();
      const html = `
        <a href="https://mail.example.test/unsubscribe?list=weekly&amp;token=a%2Bb%3D%3D&amp;source=email#footer">
          Abbestellen
        </a>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith(
        'unsubscribe',
        'https://mail.example.test/unsubscribe?list=weekly&token=a%2Bb%3D%3D&source=email#footer',
      );
      expect(cleaned).not.toContain('mail.example.test/unsubscribe');
      expect(cleaned).not.toContain('Abbestellen');
    });

    it('recognizes and fully removes a contextual newsletter opt-out sentence', () => {
      const onSubscription = vi.fn();
      const href = 'https://mail.example.test/unsubscribe/contextual';
      const html = `
        <p>Wenn Sie diesen Newsletter nicht mehr erhalten möchten, klicken Sie <a href="${href}">hier</a>.</p>
        <p>Die Kontaktadresse bleibt sichtbar.</p>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith('unsubscribe', href);
      expect(cleaned).not.toContain('Wenn Sie diesen Newsletter nicht mehr erhalten möchten');
      expect(cleaned).not.toContain('klicken Sie');
      expect(cleaned).not.toContain('>hier</a>');
      expect(cleaned).not.toContain(href);
      expect(cleaned).toContain('Die Kontaktadresse bleibt sichtbar.');
    });
  });

  describe('safety and false-positive prevention', () => {
    it('keeps the previous output, including the subscription link, without opt-in', () => {
      const href = 'https://mail.example.test/unsubscribe/no-callback';
      const html = `
        <p><a href="${href}">Abmelden</a></p>
        <p>Monatliche Notizen.</p>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain(`href="${href}"`);
      expect(cleaned).toContain('>Abmelden</a>');
      expect(cleaned).toContain('Monatliche Notizen.');
    });

    it('keeps ordinary links and unlinked subscription words in normal prose', () => {
      const onSubscription = vi.fn();
      const html = `
        <article>
          <p>Die Wörter Abmelden, Abbestellen und Subscribe now werden hier nur beschrieben.</p>
          <p><a href="https://docs.example.test/delivery-options">Hinweise zu Zustelloptionen lesen</a></p>
          <p><a href="https://articles.example.test/subscriptions">Bericht über Newsletter abonnieren</a></p>
        </article>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).not.toHaveBeenCalled();
      expect(cleaned).toContain('Die Wörter Abmelden, Abbestellen und Subscribe now werden hier nur beschrieben.');
      expect(cleaned).toContain('href="https://docs.example.test/delivery-options"');
      expect(cleaned).toContain('>Hinweise zu Zustelloptionen lesen</a>');
      expect(cleaned).toContain('href="https://articles.example.test/subscriptions"');
      expect(cleaned).toContain('>Bericht über Newsletter abonnieren</a>');
    });

    it('keeps subscription actions inside blockquotes and does not report them', () => {
      const onSubscription = vi.fn();
      const href = 'https://mail.example.test/unsubscribe/quoted';
      const html = `
        <blockquote>
          <p>Quoted footer: <a href="${href}">Unsubscribe</a></p>
        </blockquote>
        <p>Kommentar zur zitierten Nachricht.</p>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).not.toHaveBeenCalled();
      expect(cleaned).toContain('<blockquote>');
      expect(cleaned).toContain(`href="${href}"`);
      expect(cleaned).toContain('>Unsubscribe</a>');
      expect(cleaned).toContain('Kommentar zur zitierten Nachricht.');
    });

    it.each([
      ['a non-HTTP(S) URL', 'mailto:unsubscribe@example.test'],
      ['a relative URL', '/unsubscribe/current'],
      ['a protocol-relative URL', '//mail.example.test/unsubscribe/current'],
    ])('keeps %s and does not report it', (_description, href) => {
      const onSubscription = vi.fn();
      const cleaned = cleanEmailHtml(`<p><a href="${href}">Unsubscribe</a></p>`, {
        onSubscription,
      });

      expect(onSubscription).not.toHaveBeenCalled();
      expect(cleaned).toContain(`href="${href}"`);
      expect(cleaned).toContain('>Unsubscribe</a>');
    });
  });
});
