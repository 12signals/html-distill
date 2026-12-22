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
  collectEmailRoles,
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
  extractEmailActions,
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
 * @property {(kind: 'subscribe' | 'unsubscribe', href: string) => void} [onSubscription] - Extract explicit subscription links without following them.
 * @property {(href: string) => void} [onWebVersion] - Move recognized browser links out of the email and report the first URL.
 * @property {boolean} [removeSocialBlocks=true] - Hide grouped sharing actions in the email profile.
 * @property {Object} [schema] - rehype-sanitize schema. Defaults to the selected profile's built-in schema.
 * @property {boolean} [removeHeadArtifacts=true] - Drop document-head elements (title/meta/link) that fragment-parsing leaves floating in the body, so a leaked `<title>` never surfaces as body text. Set `false` to keep them.
 */

/** Common pipeline. Profile-specific stages never bypass sanitization.
 * @param {string} inputHtml
 * @param {CleanOptions} options
 */
function processorFor(inputHtml, options) {
  const email = options.profile === 'email';
  const policy = options.policy || defaultPolicy;
  const schema = options.schema || (email ? buildEmailSanitizeSchema() : buildSanitizeSchema());
  const processor = unified().use(rehypeParse, { fragment: true });
  if (options.removeHeadArtifacts !== false) processor.use(removeDocumentHeadArtifacts());
  if (email) processor.use(collectEmailRoles());
  processor.use(email ? removeEmailHiddenNodes() : removeHiddenNodes());
  if (email) {
    processor.use(normalizeEmailImageDimensions()).use(convertEmailLayoutTables());
  } else {
    processor.use(removeCookieConsentBanners())
      .use(removePublisherUtilityWidgets())
      .use(removeSerializedStrippedTags(schema.strip))
      .use(removeJsonCodeBlocks())
      .use(detectHeroFromAttributesAndStyles(policy));
  }
  processor.use(rehypeSanitize, schema);
  if (!email) {
    processor.use(normalizeHeadingBreaks()).use(flattenHeadingLists())
      .use(demoteOverlongHeadings(policy.headingMaxLength));
  }
  processor.use(filterClassNames(policy, options.profile));
  if (email) {
    if (options.onWebVersion || options.onSubscription) processor.use(extractEmailActions(options));
    if (options.removeSocialBlocks !== false) processor.use(removeEmailSocialBlocks());
    processor.use(removeEmptyEmailDecorations());
  } else {
    processor.use(stripLinkTrackingParams(options.linkParams || defaultLinkParams))
      .use(wrapDocument(extractMetadata(inputHtml || '')))
      .use(unwrapRedundantDivs()).use(demoteKickerHeadings()).use(rehypeFormat);
  }
  return processor.use(rehypeStringify, { allowParseErrors: true, closeSelfClosing: true });
}

/** Synchronous UI entry point. @param {string} inputHtml @param {CleanOptions} [options] */
export function cleanEmailHtml(inputHtml, options = {}) {
  return String(processorFor(inputHtml, { ...options, profile: 'email' }).processSync(inputHtml ?? '')).trim();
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
  const result = String(await processorFor(inputHtml, options).process(inputHtml ?? '')).trim();
  // Whitespace in email code blocks is part of the message.
  return options.profile === 'email' ? result : result.replace(/\n{3,}/g, '\n\n');
}
