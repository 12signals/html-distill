import { describe, expect, it, vi } from 'vitest';
import { cleanEmailHtml, cleanHtml } from '../src/index.js';

it('runs sync and async email through the same normalization with isolated web semantics', async () => {
  const html = '<div class="footer-wrapper"><div class="email-footer"><p class="hero-image">Hello</p></div></div>';
  const email = cleanEmailHtml(html);
  expect(await cleanHtml(html, { profile: 'email' })).toBe(email);
  expect(email.match(/data-mail-role="footer"/g)).toHaveLength(1);
  expect(email).toContain('data-mail-role="banner"');
  const web = await cleanHtml(html);
  expect(web).not.toContain('data-mail-role');
  expect(web).toContain('hero');
});

const CLASS_ROLE_ALIASES = [
  ['view-in-browser', 'webversion'],
  ['mirror-link', 'webversion'],
  ['unsubscribe', 'unsubscribe'],
  ['opt-out', 'unsubscribe'],
  ['signup', 'subscribe'],
  ['subscribe-button', 'subscribe'],
  ['social-icons', 'social'],
  ['share-buttons', 'social'],
  ['email-footer', 'footer'],
  ['footer-wrapper', 'footer'],
  ['hero-image', 'banner'],
  ['banner', 'banner'],
];

describe('cleanEmailHtml semantic roles', () => {
  describe('role normalization', () => {
    it.each(CLASS_ROLE_ALIASES)('normalizes class alias “%s” to “%s”', (alias, role) => {
      const content = `Content for ${alias}`;
      const html = `<section class="${alias}" id="legacy-${alias}" style="color: red"><p>${content}</p></section>`;

      expect(cleanEmailHtml(html)).toBe(
        `<section data-mail-role="${role}"><p>${content}</p></section>`,
      );
    });

    it.each([
      ['id', 'mirror-link', 'webversion'],
      ['data-testid', 'subscribe-button', 'subscribe'],
    ])('recognizes “%s” aliases', (attribute, alias, role) => {
      const html = `<section ${attribute}="${alias}" style="color: red"><p>Semantic marker</p></section>`;

      expect(cleanEmailHtml(html)).toBe(
        `<section data-mail-role="${role}"><p>Semantic marker</p></section>`,
      );
    });
  });

  describe('generic action labels in semantic parents', () => {
    it('extracts “Link” from an unambiguous web-version parent', () => {
      const onWebVersion = vi.fn();
      const href = 'https://view.example.test/issues/semantic-link';
      const html = `
        <div class="view-in-browser"><a href="${href}">Link</a></div>
        <p>Issue body.</p>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).toHaveBeenCalledTimes(1);
      expect(onWebVersion).toHaveBeenCalledWith(href);
      expect(cleaned).not.toContain(href);
      expect(cleaned).not.toContain('>Link</a>');
      expect(cleaned).toContain('<p>Issue body.</p>');
    });

    it.each([
      ['signup', 'subscribe', 'https://mail.example.test/subscribe/semantic'],
      ['opt-out', 'unsubscribe', 'https://mail.example.test/unsubscribe/semantic'],
    ])('extracts “hier” from an unambiguous %s parent', (alias, kind, href) => {
      const onSubscription = vi.fn();
      const html = `
        <div class="${alias}"><a href="${href}">hier</a></div>
        <p>Newsletter body.</p>`;

      const cleaned = cleanEmailHtml(html, { onSubscription });

      expect(onSubscription).toHaveBeenCalledTimes(1);
      expect(onSubscription).toHaveBeenCalledWith(kind, href);
      expect(cleaned).not.toContain(href);
      expect(cleaned).not.toContain('>hier</a>');
      expect(cleaned).toContain('<p>Newsletter body.</p>');
    });
  });

  describe('false-positive prevention', () => {
    it('keeps both links in an ambiguous semantic parent', () => {
      const onWebVersion = vi.fn();
      const firstHref = 'https://view.example.test/issues/first';
      const secondHref = 'https://view.example.test/issues/second';
      const html = `
        <div class="view-in-browser">
          <a href="${firstHref}">Link</a>
          <a href="${secondHref}">hier</a>
        </div>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(cleaned).toContain(`href="${firstHref}"`);
      expect(cleaned).toContain(`href="${secondHref}"`);
      expect(cleaned).toContain('>Link</a>');
      expect(cleaned).toContain('>hier</a>');
    });

    it('does not treat a normal article with class “button” as an action parent', () => {
      const onWebVersion = vi.fn();
      const onSubscription = vi.fn();
      const href = 'https://articles.example.test/releases/button-patterns';
      const html = `
        <article class="button">
          <h2>Button patterns</h2>
          <a href="${href}">Link</a>
        </article>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion, onSubscription });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(onSubscription).not.toHaveBeenCalled();
      expect(cleaned).toContain('<h2>Button patterns</h2>');
      expect(cleaned).toContain(`href="${href}"`);
      expect(cleaned).toContain('>Link</a>');
    });

    it.each(['promotion', 'third-party-widget'])('ignores foreign data-mail-role value “%s”', (role) => {
      const onWebVersion = vi.fn();
      const onSubscription = vi.fn();
      const href = `https://example.test/${role}`;
      const html = `<div data-mail-role="${role}"><a href="${href}">Link</a></div>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion, onSubscription });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(onSubscription).not.toHaveBeenCalled();
      expect(cleaned).toContain(`href="${href}"`);
      expect(cleaned).toContain('>Link</a>');
    });

    it('keeps semantic actions inside blockquotes', () => {
      const onWebVersion = vi.fn();
      const onSubscription = vi.fn();
      const webHref = 'https://view.example.test/issues/quoted';
      const unsubscribeHref = 'https://mail.example.test/unsubscribe/quoted-semantic';
      const html = `
        <blockquote>
          <div class="view-in-browser"><a href="${webHref}">Link</a></div>
          <div class="opt-out"><a href="${unsubscribeHref}">hier</a></div>
          <p>Quoted newsletter footer.</p>
        </blockquote>`;

      const cleaned = cleanEmailHtml(html, { onWebVersion, onSubscription });

      expect(onWebVersion).not.toHaveBeenCalled();
      expect(onSubscription).not.toHaveBeenCalled();
      expect(cleaned).toContain('<blockquote>');
      expect(cleaned).toContain(`href="${webHref}"`);
      expect(cleaned).toContain(`href="${unsubscribeHref}"`);
      expect(cleaned).toContain('Quoted newsletter footer.');
    });
  });
});
