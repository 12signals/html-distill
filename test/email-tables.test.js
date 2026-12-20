import { describe, expect, it } from 'vitest';
import { cleanEmailHtml, cleanHtml } from '../src/index.js';

const TABLE_STRUCTURE = /<\/?(?:table|thead|tbody|tfoot|tr|th|td)\b/i;

function expectNoTableStructure(html) {
  expect(html).not.toMatch(TABLE_STRUCTURE);
}

function expectRecordsTable(html) {
  expect(html).toMatch(/<table\b[^>]*\bdata-table-kind="records"[^>]*>/i);
}

function countOpeningTags(html, tagName) {
  return html.match(new RegExp(`<${tagName}\\b`, 'gi'))?.length ?? 0;
}

function expectInOrder(html, values) {
  let previousIndex = -1;
  for (const value of values) {
    const index = html.indexOf(value);
    expect(index).toBeGreaterThan(previousIndex);
    previousIndex = index;
  }
}

describe('cleanEmailHtml table classification', () => {
  describe('layout tables', () => {
    it('converts a three-column newsletter layout with empty spacer cells to blocks', () => {
      const html = `
        <table width="100%" border="0" cellspacing="0" cellpadding="0">
          <tbody>
            <tr>
              <td width="30%" valign="top"><h2>Product updates</h2><p>New automation controls are available.</p></td>
              <td width="5%">&nbsp;</td>
              <td width="30%" valign="top"><h2>Customer stories</h2><p>See how Northwind shortened onboarding.</p></td>
              <td width="5%">&#x200B;&#x2060;</td>
              <td width="30%" valign="top"><h2>Upcoming events</h2><p>Join the live December workshop.</p></td>
            </tr>
          </tbody>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expectNoTableStructure(cleaned);
      expectInOrder(cleaned, [
        'Product updates',
        'New automation controls are available.',
        'Customer stories',
        'See how Northwind shortened onboarding.',
        'Upcoming events',
        'Join the live December workshop.',
      ]);
    });

    it('converts a one-column layout that uses th as its content cell', () => {
      const html = `
        <table width="100%" border="0" cellpadding="0" cellspacing="0">
          <tr>
            <th align="center" valign="top">
              <h1>December product briefing</h1>
              <p>Your monthly summary of releases and events.</p>
            </th>
          </tr>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expectNoTableStructure(cleaned);
      expect(cleaned).toContain('<h1>December product briefing</h1>');
      expect(cleaned).toContain('Your monthly summary of releases and events.');
    });

    it('keeps linked icons in one strip beside a logo, ignoring empty spacers', () => {
      const button = '<td><a href="https://example.test"><img src="api/attachment?id=1"></a></td>';
      const inner = `<table role="presentation"><tr>${button.repeat(3)}</tr></table>`;
      const cleaned = cleanEmailHtml(`<table><tr>${button}<td>&nbsp;</td><td>${inner}</td></tr></table>`);
      expectNoTableStructure(cleaned);
      expect(cleaned.match(/data-table-kind="actions"/g)).toHaveLength(2);
      expect(countOpeningTags(cleaned, 'a')).toBe(4);
      expect(countOpeningTags(cleaned, 'img')).toBe(4);
    });

    it('converts a logo-and-copy row while preserving its image and link', () => {
      const html = `
        <table width="100%" border="0" cellpadding="0" cellspacing="0">
          <tr>
            <td width="160" valign="middle">
              <img src="https://cdn.example.test/acme-logo.png" alt="Acme" title="Acme newsletter" loading="lazy">
            </td>
            <td valign="middle">
              <p>Acme Engineering Weekly</p>
              <a href="https://example.test/engineering/weekly" target="_blank">Read this week's edition</a>
            </td>
          </tr>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expectNoTableStructure(cleaned);
      expect(cleaned).toContain('src="https://cdn.example.test/acme-logo.png"');
      expect(cleaned).not.toContain('data-table-kind="actions"');
      expect(cleaned).toContain('alt="Acme"');
      expect(cleaned).toContain('title="Acme newsletter"');
      expect(cleaned).toContain('loading="lazy"');
      expect(cleaned).toContain('href="https://example.test/engineering/weekly"');
      expect(cleaned).toContain('target="_blank"');
      expectInOrder(cleaned, ['Acme', 'Acme Engineering Weekly', "Read this week's edition"]);
    });

    it('does not mistake long newsletter copy in multiple layout cells for records', () => {
      const html = `
        <table width="640" border="0" cellspacing="0" cellpadding="24">
          <tbody>
            <tr>
              <td width="50%" valign="top">
                <h2>Reliable releases without the late-night scramble</h2>
                <p>Our engineering team redesigned release approvals so every owner can inspect dependencies, compare deployment history, and coordinate a safe rollout before customers notice a change.</p>
              </td>
              <td width="50%" valign="top">
                <h2>A practical guide to cleaner customer data</h2>
                <p>The operations team explains how consistent naming, documented ownership, and lightweight review routines make reporting more trustworthy without creating another administrative bottleneck.</p>
              </td>
            </tr>
            <tr>
              <td colspan="2">
                <p>Continue with the complete newsletter for implementation notes, examples from three customer teams, and a checklist you can use during the next planning session.</p>
                <a href="https://example.test/newsletters/december">Read the complete December newsletter</a>
              </td>
            </tr>
          </tbody>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expectNoTableStructure(cleaned);
      expect(cleaned).toContain('Our engineering team redesigned release approvals');
      expect(cleaned).toContain('The operations team explains how consistent naming');
      expect(cleaned).toContain('href="https://example.test/newsletters/december"');
      expectInOrder(cleaned, [
        'Reliable releases without the late-night scramble',
        'A practical guide to cleaner customer data',
        'Continue with the complete newsletter',
        'Read the complete December newsletter',
      ]);
    });

    it('classifies nested tables independently and keeps only the inner records table', () => {
      const html = `
        <table role="presentation" width="100%" border="0" cellpadding="20">
          <tr>
            <td>
              <h2>Account activity</h2>
              <table>
                <thead><tr><th scope="col">Date</th><th scope="col">Event</th><th scope="col">Owner</th></tr></thead>
                <tbody>
                  <tr><td>2026-12-18</td><td>Plan upgraded</td><td>Mina</td></tr>
                  <tr><td>2026-12-19</td><td>Invoice paid</td><td>Jonas</td></tr>
                </tbody>
              </table>
            </td>
          </tr>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expect(countOpeningTags(cleaned, 'table')).toBe(1);
      expectRecordsTable(cleaned);
      expect(cleaned).toContain('<th scope="col">Date</th>');
      expect(cleaned).toContain('<td>Plan upgraded</td>');
      expect(cleaned).toContain('<td>Invoice paid</td>');
      expectInOrder(cleaned, ['Account activity', '2026-12-18', 'Plan upgraded', '2026-12-19', 'Invoice paid']);
    });
  });

  describe('data tables', () => {
    it('keeps a two-column key-value table without marking it as records', () => {
      const html = `
        <table>
          <tbody>
            <tr><td>Order number</td><td>ACME-1042</td></tr>
            <tr><td>Payment status</td><td>Paid</td></tr>
          </tbody>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expect(countOpeningTags(cleaned, 'table')).toBe(1);
      expect(cleaned).toContain('<td>Order number</td>');
      expect(cleaned).toContain('<td>ACME-1042</td>');
      expect(cleaned).toContain('<td>Payment status</td>');
      expect(cleaned).toContain('<td>Paid</td>');
      expect(cleaned).not.toContain('data-table-kind="records"');
    });

    it('marks a clear table with column headers as records', () => {
      const html = `
        <table>
          <thead>
            <tr><th scope="col">Invoice</th><th scope="col">Customer</th><th scope="col">Total</th></tr>
          </thead>
          <tbody>
            <tr><td>INV-1048</td><td>Northwind Labs</td><td>€1,240.00</td></tr>
            <tr><td>INV-1049</td><td>Contoso Retail</td><td>€860.00</td></tr>
          </tbody>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expect(countOpeningTags(cleaned, 'table')).toBe(1);
      expectRecordsTable(cleaned);
      expect(cleaned).toContain('<th scope="col">Customer</th>');
      expectInOrder(cleaned, ['INV-1048', 'Northwind Labs', '€1,240.00', 'INV-1049']);
    });

    it('marks three regular multi-column price rows without headers as records', () => {
      const html = `
        <table>
          <tbody>
            <tr><td>Starter plan</td><td>ST-100</td><td>€19.00</td></tr>
            <tr><td>Team plan</td><td>TM-200</td><td>€49.00</td></tr>
            <tr><td>Business plan</td><td>BS-300</td><td>€99.00</td></tr>
          </tbody>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expect(countOpeningTags(cleaned, 'table')).toBe(1);
      expect(countOpeningTags(cleaned, 'tr')).toBe(3);
      expectRecordsTable(cleaned);
      expectInOrder(cleaned, [
        'Starter plan', 'ST-100', '€19.00',
        'Team plan', 'TM-200', '€49.00',
        'Business plan', 'BS-300', '€99.00',
      ]);
    });

    it('preserves content, links, and images inside a retained records table', () => {
      const html = `
        <table>
          <thead><tr><th scope="col">Product</th><th scope="col">Details</th></tr></thead>
          <tbody>
            <tr>
              <td><img src="https://cdn.example.test/products/atlas.png" alt="Atlas device" title="Atlas" loading="lazy"></td>
              <td><a href="https://example.test/products/atlas" target="_blank" rel="noopener">Atlas hardware kit</a></td>
            </tr>
          </tbody>
        </table>`;

      const cleaned = cleanEmailHtml(html);

      expectRecordsTable(cleaned);
      expect(cleaned).toContain('src="https://cdn.example.test/products/atlas.png"');
      expect(cleaned).toContain('alt="Atlas device"');
      expect(cleaned).toContain('title="Atlas"');
      expect(cleaned).toContain('loading="lazy"');
      expect(cleaned).toContain('href="https://example.test/products/atlas"');
      expect(cleaned).toContain('target="_blank"');
      expect(cleaned).toContain('rel="noopener"');
      expect(cleaned).toContain('Atlas hardware kit');
    });
  });

  describe('default web profile isolation', () => {
    it('keeps implicit and explicit default cleaning identical and free of email table markers', async () => {
      const html = `
        <table>
          <thead><tr><th scope="col">Region</th><th scope="col">Subscribers</th></tr></thead>
          <tbody>
            <tr><td>Europe</td><td>18,420</td></tr>
            <tr><td>North America</td><td>14,105</td></tr>
          </tbody>
        </table>`;

      const emailHtml = cleanEmailHtml(html);
      const implicitDefault = await cleanHtml(html);
      const explicitDefault = await cleanHtml(html, { profile: 'default' });

      expectRecordsTable(emailHtml);
      expect(explicitDefault).toBe(implicitDefault);
      expect(implicitDefault).toMatch(/^<!doctype html>/i);
      expect(implicitDefault).toContain('<html>');
      expect(implicitDefault).toContain('<body>');
      expect(implicitDefault).toContain('<table>');
      expect(implicitDefault).not.toContain('data-table-kind="records"');
    });
  });
});
