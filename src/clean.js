import { unified } from 'unified';
import rehypeParse from 'rehype-parse';
import rehypeSanitize from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import rehypeFormat from 'rehype-format';

import {
  defaultPolicy,
  defaultLinkParams,
  buildSanitizeSchema,
  buildEmailSanitizeSchema,
} from './policy.js';
import {
  removeDocumentHeadArtifacts,
  removeEmailHiddenNodes,
  normalizeEmailImageDimensions,
  removeHiddenNodes,
  removeCookieConsentBanners,
  removePublisherUtilityWidgets,
  removeSerializedStrippedTags,
  removeJsonCodeBlocks,
  detectHeroFromAttributesAndStyles,
  normalizeHeadingBreaks,
  flattenHeadingLists,
  demoteOverlongHeadings,
  filterClassNames,
  stripLinkTrackingParams,
  convertEmailLayoutTables,
  removeEmptyEmailDecorations,
  removeEmailSocialBlocks,
  unwrapRedundantDivs,
  demoteKickerHeadings,
  wrapDocument,
  extractMetadata,
} from './transforms.js';

/**
 * @typedef {Object} CleanOptions
 * @property {'default' | 'email'} [profile='default'] - Cleaning profile. `email` returns a fragment without webpage heuristics.
 * @property {import('./policy.js').DistillPolicy} [policy] - Class-filtering + hero-detection policy. Defaults to `defaultPolicy`.
 * @property {string[]} [linkParams] - Query params kept on `<a href>`. Defaults to `defaultLinkParams`.
 * @property {boolean} [removeSocialBlocks=true] - Hide grouped sharing actions in the email profile.
 * @property {Object} [schema] - rehype-sanitize schema. Defaults to the selected profile's built-in schema.
 * @property {boolean} [removeHeadArtifacts=true] - Drop document-head elements (title/meta/link) that fragment-parsing leaves floating in the body, so a leaked `<title>` never surfaces as body text. Set `false` to keep them.
 */

/**
 * Synchronous fragment renderer for UI consumers. Skip pretty-printing here:
 * code blocks and spaces between inline elements are part of the message.
 * @param {string} inputHtml
 * @param {CleanOptions} [options]
 * @returns {string}
 */
export function cleanEmailHtml(inputHtml, options = {}) {
  const processor = unified().use(rehypeParse, { fragment: true });
  if (options.removeHeadArtifacts !== false) processor.use(removeDocumentHeadArtifacts());
  processor
    .use(removeEmailHiddenNodes())
    .use(normalizeEmailImageDimensions())
    .use(convertEmailLayoutTables())
    .use(rehypeSanitize, options.schema || buildEmailSanitizeSchema());
  if (options.removeSocialBlocks !== false) processor.use(removeEmailSocialBlocks());
  return String(processor
    .use(removeEmptyEmailDecorations())
    .use(rehypeStringify, { closeSelfClosing: true })
    .processSync(inputHtml ?? '')).trim();
}

/**
 * Turn HTML into a stable, semantic representation. The default profile
 * normalizes real-world webpages and returns a complete HTML document. The
 * `email` profile removes email styling, preheaders, hidden content, layout
 * tables, and empty decoration while returning an HTML fragment.
 *
 * @param {string} inputHtml - Raw HTML.
 * @param {CleanOptions} [options]
 * @returns {Promise<string>} Cleaned, formatted HTML document or email fragment.
 */
export async function cleanHtml(inputHtml, options = {}) {
  if (options.profile === 'email') return cleanEmailHtml(inputHtml, options);
  const removeHeadArtifacts = options.removeHeadArtifacts !== false; // default on
  const processor = unified().use(rehypeParse, { fragment: true });

  if (removeHeadArtifacts) processor.use(removeDocumentHeadArtifacts());

  const policy = options.policy || defaultPolicy;
  const linkParams = options.linkParams || defaultLinkParams;
  const schema = options.schema || buildSanitizeSchema();
  const meta = extractMetadata(inputHtml || '');

  processor
    .use(removeHiddenNodes())
    .use(removeCookieConsentBanners())
    .use(removePublisherUtilityWidgets())
    .use(removeSerializedStrippedTags(schema.strip))
    .use(removeJsonCodeBlocks())
    .use(detectHeroFromAttributesAndStyles(policy))
    .use(rehypeSanitize, schema)
    .use(normalizeHeadingBreaks())
    .use(flattenHeadingLists())
    .use(demoteOverlongHeadings(policy.headingMaxLength))
    .use(filterClassNames(policy))
    .use(stripLinkTrackingParams(linkParams))
    .use(wrapDocument(meta))
    .use(unwrapRedundantDivs())
    .use(demoteKickerHeadings())
    .use(rehypeFormat)
    .use(rehypeStringify, { allowParseErrors: true, closeSelfClosing: true });

  const file = await processor.process(inputHtml ?? '');

  // Collapse excessive blank lines (3+ -> single blank line)
  return String(file).replace(/\n{3,}/g, '\n\n').trim();
}
