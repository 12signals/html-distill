import { describe, expect, it } from 'vitest';
import { cleanEmailHtml, cleanHtml } from '../src/index.js';

describe('cleanEmailHtml image dimensions', () => {
  it('prefers whole-pixel CSS dimensions over HTML attributes', () => {
    const cleaned = cleanEmailHtml([
      '<img src="https://cdn.example.test/photo.png"',
      ' width="640" height="480"',
      ' style="width: 320px; height: 240px">',
    ].join(''));

    expect(cleaned).toContain('width="320"');
    expect(cleaned).toContain('height="240"');
    expect(cleaned).not.toContain('width="640"');
    expect(cleaned).not.toContain('height="480"');
    expect(cleaned).not.toContain('style=');
  });

  it('keeps strict whole-pixel HTML and CSS values and rejects other units or fractions', () => {
    const cleaned = cleanEmailHtml([
      '<img src="https://cdn.example.test/attributes.png" width="640" height="480">',
      '<img src="https://cdn.example.test/css.png" style="width:+320.0px;height:2.4e2px">',
      '<img src="https://cdn.example.test/invalid.png" width="75%" height="12.5"',
      ' style="width:20em;height:12.5px">',
    ].join(''));

    expect(cleaned).toContain('src="https://cdn.example.test/attributes.png" width="640" height="480"');
    expect(cleaned).toContain('src="https://cdn.example.test/css.png" width="320" height="240"');
    expect(cleaned).toMatch(/<img src="https:\/\/cdn\.example\.test\/invalid\.png"\s*\/>/);
  });

  it('lets CSS auto and unsupported CSS override and remove HTML dimensions', () => {
    const cleaned = cleanEmailHtml([
      '<img src="https://cdn.example.test/auto.png" width="640" height="480"',
      ' style="width:auto;height: auto !important">',
      '<img src="https://cdn.example.test/calc.png" width="600" height="400"',
      ' style="width:calc(100% - 20px);height:50%">',
    ].join(''));

    expect(cleaned).not.toMatch(/<img[^>]+(?:width|height)=/);
  });

  it('stores percentage CSS width separately without treating it as pixels', () => {
    const cleaned = cleanEmailHtml([
      '<img src="https://cdn.example.test/percent.png" width="600" height="300"',
      ' style="width: 62.5%; height: 25%">',
      '<img src="https://cdn.example.test/out-of-range.png" style="width:101%">',
      '<img src="https://cdn.example.test/min-percent.png" style="width:1%">',
      '<img src="https://cdn.example.test/max-percent.png" style="width:100%">',
      '<img src="https://cdn.example.test/zero-percent.png" style="width:0%">',
    ].join(''));

    expect(cleaned).toContain('src="https://cdn.example.test/percent.png" data-width-percent="62.5"');
    expect(cleaned).not.toMatch(/percent\.png"[^>]*\bwidth=/);
    expect(cleaned).not.toMatch(/percent\.png"[^>]*\bheight=/);
    expect(cleaned).not.toMatch(/out-of-range\.png"[^>]*data-width-percent=/);
    expect(cleaned).toMatch(/min-percent\.png" data-width-percent="1"/);
    expect(cleaned).toMatch(/max-percent\.png" data-width-percent="100"/);
    expect(cleaned).not.toMatch(/zero-percent\.png"[^>]*data-width-percent=/);
    expect(cleaned).not.toContain('width="62.5"');
  });

  it('derives data-max-width only from numeric CSS pixels and filters untrusted data attributes', () => {
    const cleaned = cleanEmailHtml([
      '<img src="https://cdn.example.test/valid.png" style="max-width:640.5px;color:red"',
      ' data-max-width="9999" data-width-percent="88" data-secret="token">',
      '<img src="https://cdn.example.test/invalid.png" style="max-width:80%"',
      ' data-max-width="700" data-width-percent="50" data-other="x">',
    ].join(''));

    expect(cleaned).toContain('src="https://cdn.example.test/valid.png" data-max-width="640.5"');
    expect(cleaned).not.toContain('9999');
    expect(cleaned).not.toContain('data-secret');
    expect(cleaned).not.toMatch(/invalid\.png"[^>]*data-max-width=/);
    expect(cleaned).not.toContain('data-width-percent="88"');
    expect(cleaned).not.toContain('data-width-percent="50"');
    expect(cleaned).not.toContain('data-other');
    expect(cleaned).not.toContain('style=');
  });

  it('removes obvious 1x1 images before icon-strip table classification', () => {
    const linkedImage = (source, dimensions) =>
      `<td><a href="https://example.test"><img src="${source}" ${dimensions}></a></td>`;
    const cleaned = cleanEmailHtml(`<table><tr>${[
      linkedImage('https://cdn.example.test/attribute-tracker.gif', 'width="1" height="1"'),
      linkedImage('https://cdn.example.test/css-tracker.gif', 'style="width:1px;height:1px"'),
      linkedImage('https://cdn.example.test/icon.png', 'width="24" height="24"'),
    ].join('')}</tr></table>`);

    expect(cleaned).not.toContain('attribute-tracker.gif');
    expect(cleaned).not.toContain('css-tracker.gif');
    expect(cleaned).toContain('src="https://cdn.example.test/icon.png" width="24" height="24"');
    expect(cleaned).not.toContain('data-table-kind="actions"');
  });

  it('leaves the default web profile unchanged', async () => {
    const html = '<img src="https://cdn.example.test/photo.png" width="640" height="480" style="width:50%;max-width:600px" data-secret="x">';
    const implicit = await cleanHtml(html);
    const explicit = await cleanHtml(html, { profile: 'default' });

    expect(explicit).toBe(implicit);
    expect(implicit).not.toContain('data-width-percent');
    expect(implicit).not.toContain('data-max-width');
  });
});
