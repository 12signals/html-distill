import { describe, expect, it } from 'vitest';
import { cleanEmailHtml, cleanHtml } from '../src/index.js';

describe('cleanEmailHtml social block removal', () => {
  describe('sharing and follow blocks', () => {
    it('groups separate tracked icons and captions under a publisher handle', () => {
      const strip = ['Facebook', 'LinkedIn', 'YouTube', 'Instagram', 'X'].map(name =>
        `<a href="https://click.test/1"><img width="24" src="api/attachment?id=1" alt="${name}"></a>` +
        `<a href="https://click.test/2">${name}</a>`).join(' ');
      const html = `<p>Folgen Sie uns @daily</p>${strip}<a href="https://click.test/out">Abmelden</a>`;
      expect(cleanEmailHtml(html)).toBe('<a href="https://click.test/out">Abmelden</a>');
    });

    it('removes Substack icon rows with and without captions, preserving article links', () => {
      const row = (icons, captions) => icons.map(icon =>
        `<a href="https://substack.com/p/example"><img src="api/remote-image?url=icon-${icon}.png" width="18">${captions ? icon : ''}</a>`).join('');
      const article = '<a href="https://substack.com/p/example">Read article</a>';
      const html = row(['heart', 'comment', 'share', 'restack', 'arrow'], false) + article + row(['like', 'comment', 'restack'], true);
      expect(cleanEmailHtml(html)).toBe(article);
      expect(cleanEmailHtml(html, { removeSocialBlocks: false })).toContain('icon-restack');
    });

    it('removes a pure two-link sharing block', () => {
      const html = `
        <p>Quarterly product update</p>
        <div>
          <a href="https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fexample.test%2Fupdates%2Fquarterly">Share on Facebook</a>
          <a href="https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fexample.test%2Fupdates%2Fquarterly">Share on LinkedIn</a>
        </div>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('Quarterly product update');
      expect(cleaned).not.toContain('facebook.com/sharer');
      expect(cleaned).not.toContain('linkedin.com/sharing/share-offsite');
      expect(cleaned).not.toContain('Share on Facebook');
      expect(cleaned).not.toContain('Share on LinkedIn');
    });

    it('removes an English follow block whose social icons use redirect links', () => {
      const html = `
        <p>Thanks for reading this edition.</p>
        <section>
          <p>Follow us</p>
          <a href="https://click.example.test/redirect?destination=https%3A%2F%2Fwww.facebook.com%2Fexample-studio">
            <img src="https://cdn.example.test/icons/channel-a.png" alt="Facebook">
          </a>
          <a href="https://click.example.test/redirect?destination=https%3A%2F%2Fwww.instagram.com%2Fexample-studio">
            <img src="https://cdn.example.test/icons/channel-b.png" alt="Instagram">
          </a>
        </section>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('Thanks for reading this edition.');
      expect(cleaned).not.toContain('Follow us');
      expect(cleaned).not.toContain('www.facebook.com%2Fexample-studio');
      expect(cleaned).not.toContain('www.instagram.com%2Fexample-studio');
      expect(cleaned).not.toContain('alt="Facebook"');
      expect(cleaned).not.toContain('alt="Instagram"');
    });

    it('removes a German follow block identified by social icon semantics', () => {
      const html = `
        <p>Bis zur nächsten Ausgabe.</p>
        <div>
          <strong>Folge uns auf</strong>
          <a href="https://links.example.test/c/7f31"><img src="https://cdn.example.test/icons/fb-mark.png" alt="Facebook"></a>
          <a href="https://links.example.test/c/8a42"><img src="https://cdn.example.test/icons/ig-mark.png" alt="Instagram"></a>
        </div>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('Bis zur nächsten Ausgabe.');
      expect(cleaned).not.toContain('Folge uns auf');
      expect(cleaned).not.toContain('links.example.test/c/7f31');
      expect(cleaned).not.toContain('links.example.test/c/8a42');
      expect(cleaned).not.toContain('alt="Facebook"');
      expect(cleaned).not.toContain('alt="Instagram"');
    });

    it('removes an opaque tracked icon strip using platform names in proxied image URLs', () => {
      const html = `
        <p>End of newsletter.</p>
        <div>
          <a href="https://click.example.test/r/a1"><img src="https://images.example.test/proxy/https%3A%2F%2Fassets.example.test%2Ffacebook.png" alt=""></a>
          <a href="https://click.example.test/r/b2"><img src="https://images.example.test/proxy/https%3A%2F%2Fassets.example.test%2Finstagram.png" alt=""></a>
          <a href="https://click.example.test/r/c3"><img src="https://images.example.test/proxy/https%3A%2F%2Fassets.example.test%2Flinkedin.png" alt=""></a>
        </div>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('End of newsletter.');
      expect(cleaned).not.toContain('click.example.test/r/a1');
      expect(cleaned).not.toContain('click.example.test/r/b2');
      expect(cleaned).not.toContain('click.example.test/r/c3');
      expect(cleaned).not.toContain('facebook.png');
      expect(cleaned).not.toContain('instagram.png');
      expect(cleaned).not.toContain('linkedin.png');
    });
  });

  describe('legitimate content preservation', () => {
    it('keeps unsubscribe and contact links', () => {
      const html = `
        <footer>
          <a href="https://example.test/newsletter/unsubscribe?token=sample-token">Unsubscribe</a>
          <a href="https://example.test/contact">Contact us</a>
        </footer>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('href="https://example.test/newsletter/unsubscribe?token=sample-token"');
      expect(cleaned).toContain('>Unsubscribe</a>');
      expect(cleaned).toContain('href="https://example.test/contact"');
      expect(cleaned).toContain('>Contact us</a>');
    });

    it('keeps a LinkedIn messaging link that is not a sharing action', () => {
      const html = '<a href="https://www.linkedin.com/messaging/thread/new/?recipients=example-studio">Message our team on LinkedIn</a>';

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('href="https://www.linkedin.com/messaging/thread/new/?recipients=example-studio"');
      expect(cleaned).toContain('Message our team on LinkedIn');
    });

    it('keeps editorial article links and prose in a normal content block', () => {
      const html = `
        <section>
          <h2>Engineering notes</h2>
          <p>Our editors explain how the release process changed and what teams learned.</p>
          <a href="https://example.test/articles/reliable-releases">Read the release report</a>
          <a href="https://example.test/articles/data-quality">Read the data quality guide</a>
        </section>`;

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('Our editors explain how the release process changed and what teams learned.');
      expect(cleaned).toContain('href="https://example.test/articles/reliable-releases"');
      expect(cleaned).toContain('Read the release report');
      expect(cleaned).toContain('href="https://example.test/articles/data-quality"');
      expect(cleaned).toContain('Read the data quality guide');
    });

    it('keeps a single social-network profile link', () => {
      const html = '<p><a href="https://www.linkedin.com/company/example-studio">Follow Example Studio on LinkedIn</a></p>';

      const cleaned = cleanEmailHtml(html);

      expect(cleaned).toContain('href="https://www.linkedin.com/company/example-studio"');
      expect(cleaned).toContain('Follow Example Studio on LinkedIn');
    });
  });

  describe('default web profile isolation', () => {
    it('keeps implicit and explicit default cleaning identical and retains social content', async () => {
      const html = `
        <div>
          <p>Follow us</p>
          <a href="https://www.facebook.com/example-studio"><img src="https://cdn.example.test/facebook.png" alt="Facebook"></a>
          <a href="https://www.instagram.com/example-studio"><img src="https://cdn.example.test/instagram.png" alt="Instagram"></a>
        </div>`;

      const implicitDefault = await cleanHtml(html);
      const explicitDefault = await cleanHtml(html, { profile: 'default' });

      expect(explicitDefault).toBe(implicitDefault);
      expect(implicitDefault).toContain('Follow us');
      expect(implicitDefault).toContain('href="https://www.facebook.com/example-studio"');
      expect(implicitDefault).toContain('alt="Facebook"');
      expect(implicitDefault).toContain('href="https://www.instagram.com/example-studio"');
      expect(implicitDefault).toContain('alt="Instagram"');
    });
  });
});
