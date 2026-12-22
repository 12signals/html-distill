// @12signals/html-distill
// Structure-preserving HTML normalizer for LLM input.

export { cleanHtml, cleanEmailHtml } from './clean.js';

export {
  defaultPolicy,
  defaultLinkParams,
  defaultStrippedTags,
  buildSanitizeSchema,
  buildEmailSanitizeSchema,
  sanitizeSchema,
} from './policy.js';

export {
  // pre-sanitize
  removeDocumentHeadArtifacts,
  removeEmailHiddenNodes,
  normalizeEmailImageDimensions,
  removeHiddenNodes,
  removeCookieConsentBanners,
  removePublisherUtilityWidgets,
  removeSerializedStrippedTags,
  removeJsonCodeBlocks,
  detectHeroFromAttributesAndStyles,
  convertEmailLayoutTables,
  // post-sanitize
  normalizeHeadingBreaks,
  removeEmptyEmailDecorations,
  flattenHeadingLists,
  demoteOverlongHeadings,
  filterClassNames,
  emailRoleForAttributes,
  stripLinkTrackingParams,
  unwrapRedundantDivs,
  demoteKickerHeadings,
  // document assembly + helpers
  wrapDocument,
  extractMetadata,
  textContent,
} from './transforms.js';
