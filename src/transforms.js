import { unified } from 'unified';
import rehypeParse from 'rehype-parse';
import { defaultPolicy, defaultLinkParams, defaultStrippedTags, emailClassRules } from './policy.js';

/**
 * Every transform in this file is a unified/rehype plugin factory: calling it
 * returns an attacher `() => (tree) => void` you can pass to `.use(...)`.
 * They are exported individually so you can assemble your own pipeline. The
 * ordering constraints (which run before vs after `rehype-sanitize`) are
 * documented in the README and encoded in `cleanHtml`.
 */

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** @param {any} node @returns {string} */
export function textContent(node) {
  if (!node) return '';
  if (node.type === 'element' && node.tagName === 'br') return ' ';
  if (node.type === 'text') return node.value || '';
  const children = node.children || [];
  return children.map(textContent).join('');
}

function toClassList(props) {
  const raw = props?.className ?? props?.class;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') return raw.split(/\s+/g);
  return [];
}

/** Shared alias resolution for website classes and email attribute hints. */
function matchClass(value, rules) {
  const lower = String(value).trim().toLowerCase();
  for (const [canonical, patterns] of rules) {
    if (patterns.some(pattern => pattern.test(lower))) return canonical;
  }
}

const mailAliases = Object.entries(emailClassRules);

/** Works with HTML parser attributes and rehype properties. Never copy raw names into the UI.
 * @param {Record<string, any>} props
 * @returns {string | undefined}
 */
export function emailRoleForAttributes(props) {
  const hints = [...toClassList(props), props.id, props.dataTestid, props['data-testid'],
    props.dataRole, props['data-role'], props.ariaLabel, props['aria-label']];
  const roles = new Set();
  for (const hint of hints) {
    if (typeof hint !== 'string' || !hint || hint.length > 128) continue;
    const token = hint.replace(/([a-z])([A-Z])/g, '$1-$2').replace(/[_\s]+/g, '-');
    const role = matchClass(token, mailAliases);
    if (role) roles.add(role);
  }
  if (roles.size === 1) return roles.values().next().value;
  if (roles.size > 1) {
    const actions = [...roles].filter(role => ['subscribe', 'unsubscribe', 'webversion'].includes(role));
    if (actions.length === 1) return actions[0];
  }
}

/** Harvest class and ID signals before structural transforms strip attributes. */
export function collectEmailRoles() {
  return () => tree => visitElementsPostOrder(tree, node => {
    const props = node.properties;
    const role = emailRoleForAttributes(props);
    if (role) props.dataMailRole = role;
    delete props.className;
    delete props.id;
  });
}

/**
 * Remove matching descendants without duplicating mutation-safe traversal.
 * A removed node's entire subtree is removed.
 *
 * @param {any} node
 * @param {(node: any) => boolean} shouldRemove
 */
function removeNodes(node, shouldRemove) {
  if (!node || !Array.isArray(node.children)) return;
  const next = [];
  for (const child of node.children) {
    if (shouldRemove(child)) continue;
    removeNodes(child, shouldRemove);
    next.push(child);
  }
  node.children = next;
}

/**
 * Visit elements after their descendants so nested structures are classified
 * before an ancestor can rewrite them.
 *
 * @param {any} node
 * @param {(node: any) => void} visitor
 */
function visitElementsPostOrder(node, visitor) {
  if (!node || !Array.isArray(node.children)) return;
  for (const child of node.children) {
    visitElementsPostOrder(child, visitor);
    if (child?.type === 'element') visitor(child);
  }
}

const BREAKPOINT_VARIANT = /^(?:max-)?(?:sm|md|lg|xl|2xl)$/;

/**
 * True when `token` is the given Tailwind utility applied to the element's own
 * resting state — bare, or behind breakpoint variants only. Pseudo-element and
 * interaction variants (`before:`, `after:`, `hover:`, `group-hover:`, ...)
 * return false: they describe a different box or a different moment.
 *
 * @param {string} token - single lowercased class token
 * @param {string} utility - the utility to match, e.g. 'opacity-0'
 * @returns {boolean}
 */
function isOwnStateUtility(token, utility) {
  const parts = token.split(':');
  if (parts.pop() !== utility) return false;
  return parts.every((variant) => BREAKPOINT_VARIANT.test(variant));
}

/**
 * Remove nodes that are visually hidden: the `hidden` attribute, presentation
 * clones, and hidden utility classes (`hidden`, `invisible`, `opacity-0`,
 * `d-none`, ...). Screen-reader-only content, `inert` subtrees and
 * responsively-shown / animated nodes are deliberately kept.
 *
 * Run BEFORE sanitize (needs the original class names).
 * @returns {() => (tree: any) => void}
 */
export function removeHiddenNodes() {
  return () => {
    const shouldSkip = (node) => {
      if (!node || node.type !== 'element') return false;
      const props = node.properties || {};
      const classList = toClassList(props);
      const hasScreenReaderClass = classList.some((cls) => /sr-only|visually-hidden/i.test(cls || ''));
      // opacity-0 with an animate class = CSS animation (starts invisible, fades in), not hidden
      const hasAnimateClass = classList.some((cls) => /animate/i.test(cls || ''));
      // Responsive Tailwind: element with `hidden xl:block` is visible at xl, not permanently hidden
      const hasResponsiveShow = classList.some((cls) => {
        const token = String(cls || '').trim().toLowerCase();
        return /^(sm|md|lg|xl|2xl):(?:block|flex|grid|inline|table|contents)/.test(token);
      });
      const hasHiddenUtilityClass = !hasResponsiveShow && classList.some((cls) => {
        const token = String(cls || '').trim().toLowerCase();
        if (!token || /sr-only|visually-hidden/.test(token)) return false;
        if (token === 'hidden' || token === 'invisible') return true;
        if (token.includes(':hidden')) return true; // tailwind utilities like lg:hidden
        // `opacity-0` only means invisible when it applies to the element itself.
        // `before:opacity-0` styles a ::before overlay, `hover:opacity-0` applies
        // on interaction — neither says anything about the element's resting
        // state. Matching them by substring deleted whole app roots that merely
        // carried a scrim (staffbase.com, 2026-08-08).
        if (isOwnStateUtility(token, 'opacity-0') && !hasAnimateClass) return true;
        if (token.includes('display-none')) return true;
        if (token.includes('d-none')) return true;
        return false;
      });

      // Dead branch: hast normalizes the attribute to `ariaHidden`, so this
      // lookup never resolves. Left inactive on purpose — enabling it would
      // newly delete every aria-hidden subtree, including the modal backdrops
      // that the `inert` case above showed to be visible content.
      const ariaHiddenRaw = props['aria-hidden'];
      const ariaHidden = typeof ariaHiddenRaw === 'string'
        ? ariaHiddenRaw.toLowerCase() === 'true'
        : ariaHiddenRaw === true;
      // `inert` is NOT hidden: it marks a subtree non-interactive while a modal
      // is open. The content stays fully visible, so treating it as hidden
      // deletes the entire page behind any consent/login dialog and leaves only
      // the dialog itself.
      const hasBooleanHidden = 'hidden' in props;
      const role = typeof props.role === 'string' ? props.role.toLowerCase() : '';
      const tabIndexRaw = props.tabindex ?? props.tabIndex;
      const tabIndex = typeof tabIndexRaw === 'string' ? tabIndexRaw.trim() : tabIndexRaw;
      const isPresentationClone = role === 'presentation' && (tabIndex === -1 || tabIndex === '-1');

      const shouldRemove = ariaHidden || hasBooleanHidden || isPresentationClone || hasHiddenUtilityClass;
      return shouldRemove && !hasScreenReaderClass;
    };

    return (tree) => removeNodes(tree, shouldSkip);
  };
}

/**
 * Remove email preheaders and subtrees that are explicitly hidden by email
 * markup or inline CSS. Unlike the web profile, email has no responsive-page
 * visibility heuristics: these checks target author-declared hidden content.
 *
 * Run BEFORE sanitize, while class, id, aria, and style attributes exist.
 * @returns {() => (tree: any) => void}
 */
export function removeEmailHiddenNodes() {
  return () => {
    const shouldSkip = (node) => {
      if (!node || node.type !== 'element') return false;
      const props = node.properties || {};
      const isPreheader = props.dataMailRole === 'preheader' ||
        (!props.dataMailRole && emailRoleForAttributes(props) === 'preheader');
      const ariaHidden = props.ariaHidden === true ||
        String(props.ariaHidden || '').toLowerCase() === 'true';
      const style = typeof props.style === 'string' ? props.style.toLowerCase() : '';
      const hasHiddenStyle =
        /(?:^|;)\s*display\s*:\s*none\s*(?:!important\s*)?(?:;|$)/.test(style) ||
        /(?:^|;)\s*visibility\s*:\s*hidden\s*(?:!important\s*)?(?:;|$)/.test(style) ||
        /(?:^|;)\s*mso-hide\s*:\s*all\s*(?:!important\s*)?(?:;|$)/.test(style) ||
        /(?:^|;)\s*opacity\s*:\s*0(?:\.0*)?\s*(?:!important\s*)?(?:;|$)/.test(style) ||
        (
          /(?:^|;)\s*max-height\s*:\s*0(?:[a-z%]+)?\s*(?:!important\s*)?(?:;|$)/.test(style) &&
          /(?:^|;)\s*overflow\s*:\s*hidden\s*(?:!important\s*)?(?:;|$)/.test(style)
        );

      return 'hidden' in props || ariaHidden || isPreheader || hasHiddenStyle;
    };

    return (tree) => removeNodes(tree, shouldSkip);
  };
}

const CSS_NON_NEGATIVE_NUMBER = /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/**
 * Read the effective inline declaration for each image dimension property.
 * Inline `!important` follows CSS precedence; equally important declarations
 * use the last value.
 *
 * @param {unknown} style
 * @returns {Record<string, {value: string, important: boolean}>}
 */
function emailImageStyleDeclarations(style) {
  const declarations = {};
  if (typeof style !== 'string') return declarations;
  for (const segment of style.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const match = /^\s*(width|height|max-width)\s*:\s*(.*?)\s*$/i.exec(segment);
    if (!match) continue;
    const property = match[1].toLowerCase();
    const importantMatch = /^(.*?)\s*!important\s*$/i.exec(match[2]);
    const important = Boolean(importantMatch);
    const value = (importantMatch?.[1] ?? match[2]).trim();
    if (declarations[property]?.important && !important) continue;
    declarations[property] = { value, important };
  }
  return declarations;
}

/**
 * @param {unknown} value
 * @returns {number | undefined}
 */
function parseHtmlPixelDimension(value) {
  const source = String(value ?? '').trim();
  if (!/^\d+$/.test(source)) return undefined;
  const number = Number(source);
  return Number.isSafeInteger(number) ? number : undefined;
}

/**
 * @param {string} value
 * @param {'px'|'%'} unit
 * @param {boolean} whole
 * @returns {number | undefined}
 */
function parseCssDimension(value, unit, whole = false) {
  const source = value.trim();
  if (!source.toLowerCase().endsWith(unit)) return undefined;
  const numericSource = source.slice(0, -unit.length).trim();
  if (!CSS_NON_NEGATIVE_NUMBER.test(numericSource)) return undefined;
  const number = Number(numericSource);
  if (!Number.isFinite(number) || number < 0 || number > Number.MAX_SAFE_INTEGER) return undefined;
  if (whole && !Number.isInteger(number)) return undefined;
  return number;
}

/** @param {any} image */
function normalizeEmailImage(image) {
  const props = image.properties || (image.properties = {});
  const htmlWidth = parseHtmlPixelDimension(props.width);
  const htmlHeight = parseHtmlPixelDimension(props.height);
  const declarations = emailImageStyleDeclarations(props.style);

  delete props.width;
  delete props.height;
  delete props.style;
  for (const name of Object.keys(props)) {
    if (name.startsWith('data') && name !== 'dataMailRole') delete props[name];
  }

  if (declarations.width) {
    const width = parseCssDimension(declarations.width.value, 'px', true);
    const percent = parseCssDimension(declarations.width.value, '%');
    if (width !== undefined) props.width = width;
    if (percent !== undefined && percent >= 1 && percent <= 100) {
      props.dataWidthPercent = percent;
    }
  } else if (htmlWidth !== undefined) {
    props.width = htmlWidth;
  }

  if (declarations.height) {
    const height = parseCssDimension(declarations.height.value, 'px', true);
    if (height !== undefined) props.height = height;
  } else if (htmlHeight !== undefined) {
    props.height = htmlHeight;
  }

  if (declarations['max-width']) {
    const maxWidth = parseCssDimension(declarations['max-width'].value, 'px');
    if (maxWidth !== undefined) props.dataMaxWidth = maxWidth;
  }
}

/**
 * Standardize trusted image sizing hints and remove obvious tracking pixels.
 * A CSS declaration overrides the matching HTML attribute even when its value
 * is `auto`, percentage-based, or unsupported. Run BEFORE table classification
 * so a removed 1x1 image cannot turn a layout row into an icon strip.
 *
 * @returns {() => (tree: any) => void}
 */
export function normalizeEmailImageDimensions() {
  return () => (tree) => removeNodes(tree, (node) => {
    if (node?.type !== 'element' || node.tagName !== 'img') return false;
    normalizeEmailImage(node);
    return node.properties.width === 1 && node.properties.height === 1;
  });
}

const TABLE_STRUCTURE_TAGS = new Set([
  'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
]);

/**
 * Visit the structural descendants belonging to one table. Nested tables form
 * a separate classification boundary.
 *
 * @param {any} table
 * @param {(node: any) => void} visitor
 */
function visitOwnTableStructure(table, visitor) {
  const visit = (node) => {
    for (const child of node.children || []) {
      if (child?.type !== 'element' || child.tagName === 'table') continue;
      visitor(child);
      visit(child);
    }
  };
  visit(table);
}

/** @param {any} row */
function occupiedCells(row) {
  return row.children.filter((child) =>
    (child.tagName === 'td' || child.tagName === 'th') && hasEmailContent(child));
}

/** A strip of linked icons may itself sit in a row beside a linked logo.
 * @param {any} row */
function isIconStrip(row) {
  const cells = occupiedCells(row);
  return cells.length >= 2 && cells.every((cell) => {
    if (textContent(cell).replace(ZERO_WIDTH_DECORATION, '').trim()) return false;
    let linkedImage = false;
    visitOwnTableStructure(cell, (node) => {
      if (node.tagName === 'a' && node.properties?.href && hasEmailContent(node)) linkedImage = true;
    });
    return linkedImage;
  });
}

/**
 * Count occupied cells, not spacer columns. Never remove individual cells
 * from a retained table: empty values and spans carry positional information.
 * @param {any} table
 * @returns {'layout'|'simple'|'records'}
 */
function emailTableKind(table) {
  const role = String(table.properties?.role || '').toLowerCase();
  if (role === 'presentation' || role === 'none') return 'layout';
  const rows = [];
  let hasHeader = false;
  let hasImage = false;
  let hasHeading = false;
  visitOwnTableStructure(table, (node) => {
    if (node.tagName === 'thead' || node.properties?.scope === 'col') hasHeader = true;
    if (node.tagName === 'img') hasImage = true;
    if (/^h[1-6]$/.test(node.tagName)) hasHeading = true;
    if (node.tagName !== 'tr') return;
    const cells = occupiedCells(node);
    if (cells.length === 0) return;
    if (cells.length > 1 && cells.every((cell) => cell.tagName === 'th')) hasHeader = true;
    rows.push(cells.map((cell) => textContent(cell).trim()));
  });

  if (rows.every((row) => row.length <= 1)) return 'layout';
  if (hasHeader && rows.length > 1) return 'records';
  if (['table', 'grid', 'treegrid'].includes(role)) return 'simple';

  // Compare the same column across rows, so isolated numbers in newsletter
  // copy do not count as a series of prices, dates or quantities.
  const regular = rows.length >= 3 && rows.every((row) => row.length === rows[0].length);
  const values = regular && rows[0].some((_, index) => rows.every((row) =>
    /^(?:[€$£]|[A-Z]{3}\s+)?\s*[-+]?\d[\d.,:/\s-]*(?:[%€$£]|[A-Z]{3})?$/u.test(row[index])));
  if (values) return 'records';
  if (hasHeading || rows.some((row) => row.some((value) => value.length > 140))) return 'layout';
  if (hasImage && (rows.length === 1 || rows.every((row) => row.some((value) => !value)))) return 'layout';
  return regular && rows[0].length >= 3 ? 'records' : 'simple';
}

/**
 * Convert layout tables into block containers. Retain the original cells
 * for simple key/value pairs and flag records for optional row separators.
 *
 * Run BEFORE sanitize so `role="presentation"` remains observable.
 * @returns {() => (tree: any) => void}
 */
export function convertEmailLayoutTables() {
  return () => (tree) => {
    visitElementsPostOrder(tree, (node) => {
      if (node.tagName !== 'table') return;
      const kind = emailTableKind(node);
      if (kind !== 'layout') {
        delete node.properties.dataTableKind;
        if (kind === 'records') node.properties.dataTableKind = kind;
        return;
      }
      node.tagName = 'div';
      delete node.properties.dataTableKind;
      visitOwnTableStructure(node, (descendant) => {
        if (!TABLE_STRUCTURE_TAGS.has(descendant.tagName)) return;
        const icons = descendant.tagName === 'tr' && isIconStrip(descendant);
        descendant.tagName = 'div';
        delete descendant.properties.dataTableKind;
        if (icons) descendant.properties.dataTableKind = 'actions';
      });
    });
  };
}

const SOCIAL_NETWORK = /(?:^|[^a-z0-9])(facebook|instagram|linkedin|youtube|twitter|whatsapp|mastodon|bluesky|pinterest|tiktok|threads|telegram|xing|reddit|x)(?=$|[^a-z0-9])/i;
const SOCIAL_HEADING = /^(?:follow (?:us|me)(?: on(?: social media)?)?|folg(?:e|t)? (?:uns|mir)(?: auf(?: social media)?)?|folgen sie uns(?: auf)?|share(?: this(?: post| article| newsletter)?)?(?: on)?|(?:diesen (?:beitrag|artikel|newsletter) )?teilen(?: auf)?|social media)\s*[:!]?$/i;
const SHARE_URL = /^https?:\/\/(?:www\.)?(?:facebook\.com\/(?:sharer|dialog\/share)|linkedin\.com\/(?:sharing\/share-offsite|shareArticle)|(?:x|twitter)\.com\/intent\/tweet|(?:api\.)?whatsapp\.com\/send|t\.me\/share\/url|bsky\.app\/intent\/compose|reddit\.com\/submit|pinterest\.com\/pin\/create)(?:[/?#.]|$)/i;

/** @param {any} anchor @param {string | null} previous */
function socialAction(anchor, previous) {
  const href = anchor.properties?.href || '';
  if (!/^https?:\/\//i.test(href) || /\/(?:messaging|notifications|mynetwork|unsubscribe|contact)(?:[/?#]|$)/i.test(href)) return null;
  if (SHARE_URL.test(href)) return 'share';
  const label = textContent(anchor).trim();
  // Substack renders the same compact controls with and without captions.
  // Require a small icon as well as a matching host, never just a link label.
  if (/^https?:\/\/(?:[\w-]+\.)*substack\.com\//i.test(href) && /^(?:like|comment|share|restack)?$/i.test(label)) {
    let control = null;
    visitOwnTableStructure(anchor, (node) => {
      if (node.tagName !== 'img' || !(node.properties.width > 0 && node.properties.width <= 24)) return;
      const src = String(node.properties.src || '');
      if (!/icon/i.test(src)) return;
      const action = src.match(/heart|like|comment|share|restack/i)?.[0]?.toLowerCase();
      if (action) control = `substack:${action}`;
      else if (!label && previous === 'substack:restack' && /arrow/i.test(src)) control = 'substack:more';
    });
    if (control) return control;
  }
  if (/\/(?:posts|watch|status|reel|feed|p)(?:[/?#]|$)/i.test(href)) return null;
  if (label && !/^(?:(?:share on|teilen auf|auf|follow us on) )?[a-z]+(?: teilen)?$/i.test(label)) return null;
  if (label) {
    const platform = label.match(SOCIAL_NETWORK)?.[1]?.toLowerCase();
    if (!platform) return null;
    // A linked caption following its matching icon can have a different tracking URL.
    if (platform !== previous && !/share|teilen|follow/i.test(label)) {
      try {
        if (new URL(href).hostname.match(SOCIAL_NETWORK)?.[1]?.toLowerCase() !== platform) return null;
      } catch { return null; }
    }
    return platform;
  }
  let network = null;
  visitOwnTableStructure(anchor, (node) => {
    if (node.tagName !== 'img') return;
    const { src, alt, title, width, height } = node.properties;
    if (width > 128 || height > 128) return;
    let path = String(src || '');
    try { path = decodeURIComponent(path); } catch { /* malformed URL */ }
    const filename = path.split('/').pop()?.split(/[?#]/)[0] || '';
    network = `${alt || ''} ${title || ''} ${filename || ''}`.match(SOCIAL_NETWORK)?.[1]?.toLowerCase() || null;
  });
  return network;
}

/** Remove only contiguous social actions, even across nested layout cells.
 * Prose, unknown links and functional images terminate a run. Data tables
 * and code are opaque. Preserve standalone links and adjacent legal text.
 * @returns {() => (tree: any) => void}
 */
export function removeEmailSocialBlocks() {
  return () => (tree) => {
    const discarded = new Set();
    let run = [];
    const flush = () => {
      const actions = run.filter(item => item.action);
      if (actions.length >= 2 && (new Set(actions.map(item => item.action)).size > 1 ||
          actions.every(item => item.action === 'share'))) {
        for (const { node } of run) discarded.add(node);
      }
      run = [];
    };
    const visit = (node) => {
      if (node.tagName === 'a') {
        const action = socialAction(node, run.findLast(item => item.action)?.action || null);
        if (action) run.push({ node, action });
        else flush();
      } else if (node.type === 'text') {
        const label = node.value.replace(ZERO_WIDTH_DECORATION, '').trim();
        if (SOCIAL_HEADING.test(label) || /^folgen sie (?:uns )?@[\w.-]{1,32}[:!]?$/i.test(label)) {
          flush();
          run.push({ node });
        } else if (/^[|·•\s]*$/.test(label)) run.push({ node });
        else flush();
      } else if (['br', 'hr'].includes(node.tagName)) run.push({ node });
      else if (['img', 'pre', 'code', 'table', 'blockquote'].includes(node.tagName)) flush();
      else for (const child of node.children || []) visit(child);
    };
    visit(tree);
    flush();
    if (discarded.size) {
      removeNodes(tree, node => discarded.has(node));
      removeNodes(tree, node => (HEADING_TAGS.has(node.tagName) || ['strong', 'b', 'li', 'ul', 'ol'].includes(node.tagName)) && !hasEmailContent(node));
    }
  };
}

const WEB_LABEL = /^(?:(?:(?:diese[nr]? |den )?(?:e-mail|mail|newsletter) )?(?:online|im (?:web)?browser|im web)(?: (?:anzeigen|ansehen|lesen|öffnen|anschauen|aufrufen|betrachten))?|(?:zur )?(?:(?:web|online|browser)[ -]?(?:version|ansicht|ausgabe)|webseiten?(?:an)?sicht)(?: (?:anzeigen|öffnen))?|(?:view|open|read|see)(?: (?:this |the )?(?:e-?mail|newsletter|message|issue))? (?:online|in (?:your |a |the )?(?:web )?browser)|(?:view )?(?:web|online) version)[.!›»→]*$/i;
const WEB_HINT = /^(?:(?:wird |sollte |wenn |falls )?(?:diese[rn]? |der |die )?(?:e-?mail|mail|newsletter) (?:wird )?nicht (?:richtig|korrekt|vollständig) (?:angezeigt|dargestellt)(?: werden| wird)?|(?:probleme bei der darstellung|darstellungsprobleme)|(?:having )?trouble (?:viewing|reading)(?: this (?:email|message))?|can['’]t (?:see|read|view) this (?:email|message))[?.:,! ]*/i;

const SUBSCRIBE = /^(?:(?:(?:jetzt|hier|kostenlos|kostenfrei|gratis) )*(?:(?:den |diesen )?newsletter )?(?:(?:kostenlos|kostenfrei|gratis) )?abonnieren|subscribe(?: now| here| for free| to (?:this |our |the )?newsletter)?)$/i;
const UNSUBSCRIBE = /^(?:(?:(?:hier |jetzt )?(?:(?:diesen |den |vom |vom aktuellen )?newsletter[ -])?(?:abbestellen|abmelden|austragen)|newsletter[ -]?abmeldung)|unsubscribe(?: here| from (?:this |our |the )?(?:newsletter|list|emails?))?)$/i;
const OPT_OUT = /^(?:(?:wenn|falls) sie (?:diesen newsletter|diese e-mails?) nicht mehr erhalten (?:möchten|wollen),? (?:klicken sie hier|bitte hier klicken)|(?:sie )?möchten (?:sie )?diesen newsletter nicht mehr erhalten\? ?(?:newsletter )?(?:abmelden|abbestellen)|(?:click here to unsubscribe|to unsubscribe,? click here))[.!]?$/i;

/** Extract only explicit actions. Keep the sender's URL verbatim, including signed queries.
 * @param {import('./clean.js').CleanOptions} options
 * @returns {() => (tree: any) => void}
 */
export function extractEmailActions({ onWebVersion, onSubscription }) {
  return () => (tree) => {
    const drop = new Set();
    const normalize = value => value.replace(ZERO_WIDTH_DECORATION, '').replace(/\s+/g, ' ').trim();
    let first;
    const actions = new Map();
    const visit = (node, block, roleHint = null) => {
      if (['blockquote', 'code', 'pre'].includes(node.tagName)) return;
      const role = node.properties?.dataMailRole;
      if (['subscribe', 'unsubscribe', 'webversion'].includes(role)) roleHint = node;
      if (['div', 'p', 'td', 'li', 'section', 'footer', 'header'].includes(node.tagName)) block = node;
      if (node.tagName !== 'a') {
        for (const child of node.children || []) visit(child, block, roleHint);
        return;
      }
      const href = node.properties?.href;
      if (!/^https?:\/\//i.test(href)) return;
      try {
        const url = new URL(href);
        if (url.username || url.password) return;
      } catch { return; }
      const label = normalize(textContent(node)) || normalize(node.properties.title || '');
      const caption = label.replace(/^[+›»→\s]+|[.!›»→\s]+$/g, '');
      const namedSignup = /^[+›»→]\s*[\p{L}\p{N}_.-]{2,40} abonnieren$/iu.test(label);
      let kind = SUBSCRIBE.test(caption) || namedSignup ? 'subscribe' : UNSUBSCRIBE.test(caption) ? 'unsubscribe' : null;
      const direct = WEB_LABEL.test(label) && !/^online[.!›»→]*$/i.test(label);
      const click = /^(?:dann )?(?:bitte )?(?:klicken sie |click )?(?:hier|here)(?: klicken)?[.!]?$/i;
      const generic = !!label && click.test(label);
      // A generic “Link” is only a browser action in a dedicated web-edition notice.
      const issueLink = /^link[.!]?$/i.test(label);
      const hint = roleHint && (generic || issueLink) && !hasOtherContent(roleHint, node)
        ? roleHint.properties.dataMailRole : undefined;
      if (!kind && !direct && !generic && !issueLink && !WEB_HINT.test(label) && !OPT_OUT.test(label)) return;
      const line = normalize(textContent(block));
      const action = line.replace(WEB_HINT, '');
      const webHint = (WEB_HINT.test(line) && (WEB_LABEL.test(action) || click.test(action))) ||
        (issueLink && /^(?:read|view) this (?:issue|edition|newsletter|email) as a web ?page[.:]?\s*link[.!]?$/i.test(line) && !hasOtherContent(block, node));
      const optOut = OPT_OUT.test(line) && !hasOtherContent(block, node);
      if (!webHint && !optOut && (hint === 'subscribe' || hint === 'unsubscribe')) kind = hint;
      if (onSubscription && (kind || optOut)) {
        const type = kind || 'unsubscribe';
        // Each action has one button. Keep other destinations in the message.
        if (actions.has(type) && actions.get(type) !== href) return;
        actions.set(type, href);
      } else if (onWebVersion && (direct || webHint || (!optOut && hint === 'webversion'))) {
        first ??= href;
      } else return;
      const notice = webHint || optOut;
      drop.add(node);
      // Do not discard other links, banners or editorial content in a shared wrapper.
      if (notice && !hasOtherContent(block, node)) {
        for (const child of block.children) drop.add(child);
      }
    };
    const hasOtherContent = (node, link) => node !== link &&
      (['img', 'a', 'table'].includes(node.tagName) || node.children?.some(child => hasOtherContent(child, link)));
    visit(tree, tree);
    if (!drop.size) return;
    // Some HTML fragments retain a short provider title before the first block.
    const title = tree.children[0];
    if (first && title?.type === 'text' && /^(?:[\w.-]{1,32} )?online view$/i.test(normalize(title.value))) drop.add(title);
    const prune = node => {
      if (!node.children) return;
      const separator = child => ['span', 'br'].includes(child.tagName) || child.type === 'text'
        ? /^[\s|·•]*$/.test(textContent(child)) && !hasOtherContent(child, null) : false;
      let afterLink = false;
      const kept = [];
      for (const child of node.children) {
        if (drop.has(child)) { afterLink = true; continue; }
        if (afterLink && separator(child)) continue;
        afterLink = false;
        prune(child);
        kept.push(child);
      }
      if (afterLink) while (kept.length && separator(kept[kept.length - 1])) kept.pop();
      node.children = kept;
    };
    prune(tree);
    if (first) onWebVersion?.(first);
    for (const [kind, url] of actions) onSubscription?.(kind, url);
  };
}

const EMPTY_DECORATIVE_TAGS = new Set(['div', 'span', 'p', 'img']);
const ZERO_WIDTH_DECORATION = /(?:\u200b|\u200c|\u200d|\u2060|\ufeff)/g;

/** @param {any} node @returns {boolean} */
function hasEmailContent(node) {
  if (node?.type === 'text') {
    return Boolean((node.value || '').replace(ZERO_WIDTH_DECORATION, '').trim());
  }
  if (node?.type !== 'element') return false;
  if (node.tagName === 'img') return Boolean(node.properties?.src);
  if (node.tagName === 'hr') return true;
  return (node.children || []).some(hasEmailContent);
}

/**
 * Remove empty styling wrappers, zero-width-space decoration, and images whose
 * source was rejected by the sanitizer.
 *
 * Run AFTER sanitize.
 * @returns {() => (tree: any) => void}
 */
export function removeEmptyEmailDecorations() {
  return () => (tree) => {
    // Unwrap styling spans rather than dropping spaces between words.
    visitElementsPostOrder(tree, (node) => {
      if (node.tagName === 'span' && !hasEmailContent(node) &&
          node.children.some((child) => child.type === 'text' && /[ \t]/.test(child.value))) {
        node.type = 'text';
        node.value = ' ';
        delete node.tagName;
        delete node.properties;
        delete node.children;
      }
    });
    removeNodes(tree, (node) =>
      node?.type === 'element' &&
      EMPTY_DECORATIVE_TAGS.has(node.tagName) &&
      !hasEmailContent(node));
  };
}

/**
 * Remove `<code>`/`<pre>` elements whose text content is a JSON data blob
 * (embedded SPA config/state that pollutes the content).
 * @returns {() => (tree: any) => void}
 */
export function removeJsonCodeBlocks() {
  const getText = (node) => {
    if (!node) return '';
    if (node.type === 'text') return node.value || '';
    if (node.children) return node.children.map(getText).join('');
    return '';
  };

  const looksLikeJson = (text) => {
    const trimmed = text.trim();
    if (trimmed.length < 50) return false;
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
    if (!trimmed.endsWith('}') && !trimmed.endsWith(']')) return false;
    if (!/["'][^"']+["']\s*:/.test(trimmed)) return false;
    return true;
  };

  return () => {
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      const next = [];
      for (const child of node.children) {
        if (child.type === 'element' && (child.tagName === 'code' || child.tagName === 'pre')) {
          if (looksLikeJson(getText(child))) continue;
        }
        if (child && child.children) walk(child);
        next.push(child);
      }
      node.children = next;
    };
    return (tree) => walk(tree);
  };
}

/**
 * Remove document-head elements (`head`, `title`, `base`, `meta`, `link`) and
 * their subtrees. When a full HTML document is parsed in fragment mode, a
 * stray `<title>` floats into the body and the sanitizer later unwraps it,
 * leaking the title string as body text. The real metadata is harvested
 * separately by `extractMetadata`, so dropping these here is safe.
 *
 * Run BEFORE sanitize.
 * @returns {() => (tree: any) => void}
 */
export function removeDocumentHeadArtifacts() {
  const HEAD_TAGS = new Set(['head', 'title', 'base', 'meta', 'link']);
  return () => {
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      const next = [];
      for (const child of node.children) {
        if (child.type === 'element' && HEAD_TAGS.has(child.tagName)) continue;
        if (child && child.children) walk(child);
        next.push(child);
      }
      node.children = next;
    };
    return (tree) => walk(tree);
  };
}

/**
 * Remove cookie-consent banners by class/ID patterns from popular consent
 * managers (CookieYes, OneTrust, Cookiebot, Klaro, Osano, Termly, ...).
 *
 * Class matching requires a non-alphanumeric boundary in front of each token
 * so consent tokens don't collide with utility-class fragments (e.g. `cky-`
 * inside Tailwind's `sticky-*`). ID matching is a plain substring (IDs are
 * camelCase like `CybotCookiebotDialog`). No text-density heuristic.
 *
 * Run BEFORE sanitize (needs original class names / IDs).
 * @returns {() => (tree: any) => void}
 */
export function removeCookieConsentBanners() {
  const CLASS_PATTERN = /(?:^|[^a-z0-9])(?:cookie|consent|gdpr|cky-|onetrust|cookiebot|klaro|osano|termly)/i;
  const ID_PATTERN = /cookie|consent|gdpr|cky-|onetrust|cookiebot|klaro|osano|termly/i;

  const isBanner = (node) => {
    if (node.type !== 'element') return false;
    const props = node.properties || {};
    const classes = Array.isArray(props.className)
      ? props.className.join(' ')
      : typeof props.className === 'string' ? props.className : '';
    const id = typeof props.id === 'string' ? props.id : '';
    if (classes && CLASS_PATTERN.test(' ' + classes)) return true;
    if (id && ID_PATTERN.test(id)) return true;
    return false;
  };

  return () => {
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      const next = [];
      for (const child of node.children) {
        if (child.type === 'element' && isBanner(child)) continue;
        if (child && child.children) walk(child);
        next.push(child);
      }
      node.children = next;
    };
    return (tree) => walk(tree);
  };
}

/**
 * Remove publisher utility widgets by structural markers. This covers social
 * sharing controls, related-post recommendations, and previous/next article
 * navigation. Matching uses element classes and semantic attributes only;
 * visible heading text never influences removal.
 *
 * Run BEFORE sanitize, while original classes and aria attributes still exist.
 * @returns {() => (tree: any) => void}
 */
export function removePublisherUtilityWidgets() {
  const CLASS_PATTERN = /^(?:sharedaddy|sd-sharing-enabled|sd-social(?:-.+)?|share-widget(?:__.+)?|jp-relatedposts(?:-.+)?|jp-related-posts(?:-.+)?|related-posts(?:-.+)?|td_block_related_posts|post-navigation(?:-.+)?|wp-block-post-navigation-link(?:-.+)?)$/i;

  const isUtilityWidget = (node) => {
    if (node.type !== 'element') return false;
    const classes = toClassList(node.properties || {}).map((value) => String(value));
    return classes.some((value) => CLASS_PATTERN.test(value));
  };

  return () => {
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      const next = [];
      for (const child of node.children) {
        if (isUtilityWidget(child)) continue;
        if (child && child.children) walk(child);
        next.push(child);
      }
      node.children = next;
    };
    return (tree) => walk(tree);
  };
}

/**
 * Remove `<div data-original-tag="...">` nodes that anti-bot proxies (e.g.
 * Firecrawl Cloud) leave behind after serializing stripped tags like iframe/
 * script/style into divs (and flattening cross-origin iframe DOM into them).
 *
 * Run BEFORE sanitize (which drops the data-original-tag attribute).
 * @param {string[]} [strippedTags]
 * @returns {() => (tree: any) => void}
 */
export function removeSerializedStrippedTags(strippedTags = defaultStrippedTags) {
  const stripSet = new Set(strippedTags.map((t) => String(t).toLowerCase()));
  return () => {
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      const next = [];
      for (const child of node.children) {
        if (child.type === 'element') {
          const orig = child.properties?.dataOriginalTag; // rehype parses data-original-tag as dataOriginalTag
          if (typeof orig === 'string' && stripSet.has(orig.toLowerCase())) continue;
        }
        if (child && child.children) walk(child);
        next.push(child);
      }
      node.children = next;
    };
    return (tree) => walk(tree);
  };
}

/**
 * Harvest hero signals from data-* attributes and inline font-size styles,
 * adding `class="hero"` so the hint survives sanitization.
 *
 * Run BEFORE sanitize (which strips data-* and inline styles).
 * @param {import('./policy.js').DistillPolicy} [policy]
 * @returns {() => (tree: any) => void}
 */
export function detectHeroFromAttributesAndStyles(policy = defaultPolicy) {
  const dataPatterns = policy.heroDataAttributePatterns || [];
  const minFontSize = policy.heroInlineFontSizeMin || 0;
  const fontSizeRe = /(?:^|;|\s)(?:--[\w-]+-)?font-size\s*:\s*(\d+(?:\.\d+)?)px/i;

  return () => {
    const walk = (node) => {
      if (!node) return;
      if (node.type === 'element') {
        const props = node.properties || {};
        let isHero = false;

        for (const { attr, pattern } of dataPatterns) {
          if (attr === '*') {
            // Wildcard: test every data-* attribute value.
            for (const [key, val] of Object.entries(props)) {
              if (/^data[A-Z0-9]/.test(key) && typeof val === 'string' && pattern.test(val)) {
                isHero = true;
                break;
              }
            }
          } else {
            const val = props[attr];
            if (typeof val === 'string' && pattern.test(val)) { isHero = true; break; }
          }
          if (isHero) break;
        }

        if (!isHero && minFontSize > 0) {
          const style = props.style;
          if (typeof style === 'string') {
            const m = fontSizeRe.exec(style);
            if (m && parseFloat(m[1]) >= minFontSize) isHero = true;
          }
        }

        if (isHero) {
          const existing = toClassList(props);
          if (!existing.includes('hero')) {
            node.properties.className = [...existing, 'hero'];
          }
        }
      }
      (node.children || []).forEach(walk);
    };
    return (tree) => walk(tree);
  };
}

/**
 * Convert `<br>` inside headings to a space (headings are single-line signals).
 * @returns {() => (tree: any) => void}
 */
export function normalizeHeadingBreaks() {
  const visit = (node) => {
    if (!node || !Array.isArray(node.children)) return;
    node.children = node.children.map((child) => {
      if (child?.type === 'element') {
        if (HEADING_TAGS.has(child.tagName)) {
          child.children = (child.children || []).map((gc) =>
            gc?.type === 'element' && gc.tagName === 'br' ? { type: 'text', value: ' ' } : gc);
        }
        visit(child);
      }
      return child;
    });
  };
  return () => (tree) => visit(tree);
}

/**
 * Flatten `<ul>`/`<ol>` inside headings into inline text joined by " / ".
 * Animated word rotators (HubSpot etc.) use lists inside `<h1>`; duplicate
 * items (added for seamless looping) are removed.
 * @returns {() => (tree: any) => void}
 */
export function flattenHeadingLists() {
  const flattenList = (listNode) => {
    const items = (listNode.children || [])
      .filter((li) => li.type === 'element' && li.tagName === 'li')
      .map((li) => textContent(li).trim())
      .filter(Boolean);
    const seen = new Set();
    const unique = items.filter((item) => (seen.has(item) ? false : (seen.add(item), true)));
    if (unique.length === 0) return null;
    return { type: 'text', value: unique.join(' / ') };
  };

  const visit = (node) => {
    if (!node || !Array.isArray(node.children)) return;
    for (const child of node.children) {
      if (child?.type === 'element' && HEADING_TAGS.has(child.tagName)) {
        const replaced = [];
        for (const gc of child.children || []) {
          if (gc?.type === 'element' && (gc.tagName === 'ul' || gc.tagName === 'ol')) {
            const flat = flattenList(gc);
            if (flat) replaced.push(flat);
          } else if (gc?.type === 'element' && gc.tagName === 'span') {
            const innerList = (gc.children || []).find(
              (n) => n?.type === 'element' && (n.tagName === 'ul' || n.tagName === 'ol'));
            if (innerList) {
              const flat = flattenList(innerList);
              if (flat) replaced.push(flat);
            } else {
              replaced.push(gc);
            }
          } else {
            replaced.push(gc);
          }
        }
        child.children = replaced;
      }
      visit(child);
    }
  };
  return () => (tree) => visit(tree);
}

/**
 * Demote headings (h1-h6) to `<p>` when their text exceeds `maxLength`
 * (misused heading tags wrapping paragraph-length text).
 * @param {number} [maxLength]
 * @returns {() => (tree: any) => void}
 */
export function demoteOverlongHeadings(maxLength = defaultPolicy.headingMaxLength) {
  return () => {
    const visit = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      for (const child of node.children) {
        if (child?.type === 'element' && HEADING_TAGS.has(child.tagName)) {
          if (textContent(child).trim().length > maxLength) child.tagName = 'p';
        }
        if (child?.children) visit(child);
      }
    };
    return (tree) => visit(tree);
  };
}

/**
 * Filter class names down to the semantic allowlist, rewrite large-font-size
 * classes to `hero`, drop classes already inherited from an ancestor.
 *
 * Run AFTER sanitize.
 * @param {import('./policy.js').DistillPolicy} [policy]
 * @param {'default' | 'email'} [profile]
 * @returns {() => (tree: any) => void}
 */
export function filterClassNames(policy = defaultPolicy, profile = 'default') {
  return () => (tree) => {
    const allowedNameList = (policy.allowedClassNames || [])
      .map((s) => (s || '').trim().toLowerCase()).filter(Boolean);
    const allowedNames = new Set(allowedNameList);
    const allowedPrefixes = (policy.allowedClassPrefixes || [])
      .map((s) => (s || '').trim().toLowerCase()).filter(Boolean);
    const expandHyphen = !!policy.expandHyphenVariants;
    const aliases = [['hero', policy.heroFontSizePatterns || []], ['kicker', policy.kickerClassPatterns || []]];

    const email = profile === 'email';
    const attribute = email ? 'dataMailRole' : 'className';
    const tokensFor = (name) => {
      const lower = name.toLowerCase();
      // Mail has already harvested aliases before losing the source attributes.
      if (email) return Object.hasOwn(emailClassRules, lower) ? [lower] : [];
      const alias = matchClass(lower, aliases);
      if (alias) return [alias];
      const tokens = allowedNames.has(lower) ? [lower] : [];
      if (expandHyphen) {
        for (const base of allowedNameList) if (lower.startsWith(base + '-')) tokens.push(base);
      }
      if (!tokens.length) {
        for (const token of allowedNameList) if (lower.includes(token)) tokens.push(token);
      }
      if (!tokens.length && allowedPrefixes.some(prefix => lower.startsWith(prefix))) tokens.push(name);
      return tokens;
    };
    const visit = (node, inherited = new Set()) => {
      if (!node) return;
      let nextAncestors = inherited;
      const props = node.properties;
      if (node.type === 'element' && props?.[attribute]) {
        const classes = email ? [props.dataMailRole] : toClassList(props);
        const kept = new Set();
        for (const cls of classes) {
          for (const token of tokensFor(String(cls || '').trim())) {
            if (!inherited.has(token)) kept.add(token);
          }
        }
        if (kept.size) {
          props[attribute] = email ? [...kept][0] : [...kept];
          nextAncestors = new Set([...inherited, ...kept]);
        } else delete props[attribute];
      }
      for (const child of node.children || []) visit(child, nextAncestors);
    };

    visit(tree, new Set());
  };
}

/**
 * Strip tracking query params from `<a href>`, keeping only `allowedParams`.
 * mailto:/tel:/# links pass through untouched.
 *
 * Run AFTER sanitize.
 * @param {string[]} [allowedParams]
 * @returns {() => (tree: any) => void}
 */
export function stripLinkTrackingParams(allowedParams = defaultLinkParams) {
  const allowSet = new Set(allowedParams.map((s) => String(s).toLowerCase()));
  const isHttpLike = (href) =>
    /^https?:\/\//i.test(href) || href.startsWith('/') || href.startsWith('./') ||
    href.startsWith('../') || href.startsWith('?');

  return () => (tree) => {
    const visit = (node) => {
      if (node.type === 'element' && node.tagName === 'a') {
        const href = node.properties?.href;
        if (typeof href === 'string') {
          const lower = href.toLowerCase();
          if (!(lower.startsWith('mailto:') || lower.startsWith('tel:') || lower.startsWith('#')) && isHttpLike(href)) {
            try {
              const base = 'http://local';
              const isAbsolute = /^https?:\/\//i.test(href);
              const u = new URL(href, base);
              const kept = new URLSearchParams();
              for (const [k, v] of u.searchParams.entries()) {
                if (allowSet.has(String(k).toLowerCase())) kept.append(k, v);
              }
              const query = kept.toString();
              const hash = u.hash || '';
              node.properties.href = isAbsolute
                ? u.origin + u.pathname + (query ? `?${query}` : '') + hash
                : u.pathname + (query ? `?${query}` : '') + hash;
            } catch {
              // leave href as-is on parse failure
            }
          }
        }
      }
      (node.children || []).forEach(visit);
    };
    visit(tree);
  };
}

/**
 * Collapse redundant nesting inside `<body>`: unwrap chains of identical
 * same-class divs and prop-less div/span wrappers, compact whitespace.
 *
 * Run AFTER `wrapDocument` (needs the html/body structure).
 * @returns {() => (tree: any) => void}
 */
export function unwrapRedundantDivs() {
  return () => (tree) => {
    const htmlEl = (tree.children || []).find((n) => n.type === 'element' && n.tagName === 'html');
    const bodyEl = htmlEl?.children?.find((n) => n.type === 'element' && n.tagName === 'body');

    const isEmptyText = (n) => n.type === 'text' && (!n.value || /^\s*$/.test(n.value));
    const hasNoProps = (node) => !node.properties || Object.keys(node.properties).length === 0;
    const getClassList = (node) => toClassList(node?.properties).map((s) => String(s || '').trim()).filter(Boolean);
    const sameClassList = (a, b) => {
      const ca = getClassList(a); const cb = getClassList(b);
      if (ca.length !== cb.length) return false;
      const sa = [...ca].sort(); const sb = [...cb].sort();
      return sa.every((val, idx) => val === sb[idx]);
    };
    const hasOnlyClassProps = (node) => {
      const props = node?.properties;
      if (!props) return true;
      const keys = Object.keys(props);
      return keys.length === 0 || (keys.length === 1 && keys[0] === 'className');
    };
    const getSingleElementChild = (node) => {
      if (!Array.isArray(node?.children)) return null;
      let candidate = null;
      for (const ch of node.children) {
        if (isEmptyText(ch)) continue;
        if (ch.type !== 'element') return null;
        if (candidate) return null;
        candidate = ch;
      }
      return candidate;
    };
    const collapseDuplicateChild = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      while (true) {
        const onlyChild = getSingleElementChild(node);
        if (onlyChild && onlyChild.tagName === node.tagName &&
          hasOnlyClassProps(node) && hasOnlyClassProps(onlyChild) && sameClassList(node, onlyChild)) {
          node.children = onlyChild.children || [];
        } else {
          break;
        }
      }
    };

    function unwrapIn(parent) {
      if (!parent || !Array.isArray(parent.children)) return;
      collapseDuplicateChild(parent);
      const next = [];
      for (const child of parent.children) {
        if (child.type === 'element') {
          unwrapIn(child);
          collapseDuplicateChild(child);
          if ((child.tagName === 'div' || child.tagName === 'span') && hasNoProps(child)) {
            const kids = child.children || [];
            const meaningfulText = kids.some((c) => c.type === 'text' && !/^\s*$/.test(c.value || ''));
            if (!meaningfulText) {
              if (kids.length === 0) continue;
              next.push(...kids);
              continue;
            }
          }
        }
        next.push(child);
      }
      const compact = [];
      for (const n of next) {
        if (isEmptyText(n)) {
          const prev = compact[compact.length - 1];
          if (!prev || isEmptyText(prev)) continue;
        }
        compact.push(n);
      }
      parent.children = compact;
      collapseDuplicateChild(parent);
    }

    if (bodyEl) unwrapIn(bodyEl);
  };
}

/**
 * Demote kicker headings to `<div class="kicker">` so eyebrow labels never
 * surface as h1:
 *
 * 1. any heading (h1-h6) that carries the `kicker` class (from
 *    `kickerClassPatterns`, e.g. MUI eyebrow typography) is demoted;
 * 2. an ALL-CAPS `<h1>` followed by an `<h2 class="hero">` is demoted
 *    (category label above the real claim);
 * 3. fallback when hero markers are missing: an ALL-CAPS `<h1>` followed by
 *    any heading whose text is longer (the real claim is a sentence, the
 *    eyebrow is a short label) is demoted.
 *
 * Run AFTER `filterClassNames` and `unwrapRedundantDivs`.
 * @returns {() => (tree: any) => void}
 */
export function demoteKickerHeadings() {
  const isAllCaps = (text) => {
    const letters = text.replace(/[^a-zA-ZÀ-ÖØ-öø-ÿ]/g, '');
    return letters.length >= 3 && letters === letters.toUpperCase();
  };
  const hasClass = (node, cls) =>
    Array.isArray(node.properties?.className) && node.properties.className.includes(cls);

  return () => (tree) => {
    const visit = (node) => {
      const children = node.children || [];
      for (let i = 0; i < children.length; i++) {
        const cur = children[i];
        if (cur.type !== 'element' || !HEADING_TAGS.has(cur.tagName)) continue;

        // 1. Kicker class always demotes, regardless of case or context.
        if (hasClass(cur, 'kicker')) {
          cur.tagName = 'div';
          cur.properties = { className: ['kicker'] };
          continue;
        }
        if (cur.tagName !== 'h1' || !isAllCaps(textContent(cur))) continue;

        let next = null;
        for (let j = i + 1; j < children.length; j++) {
          if (children[j].type === 'element') { next = children[j]; break; }
          if (children[j].type === 'text' && children[j].value?.trim()) break;
        }
        if (!next || !HEADING_TAGS.has(next.tagName) || hasClass(next, 'kicker')) continue;

        // 2. Explicit hero marker on the following h2.
        if (next.tagName === 'h2' && hasClass(next, 'hero')) {
          cur.tagName = 'div';
          cur.properties = { className: ['kicker'] };
          continue;
        }

        // 3. Fallback without hero markers: the next heading reads like the
        // real claim (longer text than the ALL-CAPS label).
        if (textContent(next).trim().length > textContent(cur).trim().length) {
          cur.tagName = 'div';
          cur.properties = { className: ['kicker'] };
        }
      }
      for (const child of children) visit(child);
    };
    visit(tree);
  };
}

/**
 * Normalize the tree into `<!doctype html><html><head>…</head><body>…</body>`:
 * lift body children, drop the original head, inject a minimal head built from
 * the extracted metadata.
 *
 * @param {{title?: string, description?: string}} metadata
 * @returns {() => (tree: any) => void}
 */
export function wrapDocument(metadata) {
  return function attacher() {
    return function transformer(tree) {
      const bodyChildren = [];
      const rootChildren = Array.isArray(tree?.children) ? tree.children : [];
      for (const child of rootChildren) {
        if (child.type === 'element' && child.tagName === 'html') {
          for (const hk of child.children || []) {
            if (hk.type === 'element' && hk.tagName === 'body') {
              (hk.children || []).forEach((n) => bodyChildren.push(n));
            }
          }
        } else if (child.type === 'element' && child.tagName === 'body') {
          (child.children || []).forEach((n) => bodyChildren.push(n));
        } else if (child.type === 'element' && child.tagName === 'head') {
          // ignore; metadata is injected explicitly
        } else {
          bodyChildren.push(child);
        }
      }

      const headChildren = [
        { type: 'element', tagName: 'meta', properties: { charset: 'utf-8' }, children: [] },
      ];
      if (metadata.title) {
        headChildren.push({ type: 'element', tagName: 'title', properties: {}, children: [{ type: 'text', value: metadata.title }] });
      }
      if (metadata.description) {
        headChildren.push({ type: 'element', tagName: 'meta', properties: { name: 'description', content: metadata.description }, children: [] });
      }

      tree.children = [
        { type: 'doctype', name: 'html' },
        {
          type: 'element', tagName: 'html', properties: {},
          children: [
            { type: 'element', tagName: 'head', properties: {}, children: headChildren },
            { type: 'element', tagName: 'body', properties: {}, children: bodyChildren },
          ],
        },
      ];
    };
  };
}

function decodeHtmlEntities(value) {
  if (!value || !value.includes('&')) return value || '';
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, token) => {
    if (token[0] === '#') {
      const hex = token[1].toLowerCase() === 'x';
      const num = parseInt(token.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(num) ? String.fromCodePoint(num) : match;
    }
    switch (token.toLowerCase()) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return '\'';
      case 'nbsp': return ' ';
      default: return match;
    }
  });
}

function parseTagAttributes(tagSource) {
  const attrs = {};
  const attrPattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let match;
  while ((match = attrPattern.exec(tagSource))) {
    const name = match[1].toLowerCase();
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

/**
 * Extract a title + description from raw HTML: `<title>` / `<meta name=description>`
 * / `og:description`, with fallbacks to the first `<h1>` / first `<p>`.
 *
 * @param {string} html
 * @returns {{title: string, description: string}}
 */
export function extractMetadata(html) {
  const source = html || '';
  let title = '';
  let description = '';
  let titleFound = false;
  let descriptionFound = false;

  const titleMatch = source.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) { titleFound = true; title = decodeHtmlEntities(titleMatch[1]); }

  const metaPattern = /<meta\b[^>]*>/gi;
  let metaMatch;
  while (!descriptionFound && (metaMatch = metaPattern.exec(source))) {
    const attrs = parseTagAttributes(metaMatch[0]);
    if ((attrs.name || '').toLowerCase() === 'description') {
      descriptionFound = true;
      description = decodeHtmlEntities(attrs.content || '');
    }
  }
  if (!descriptionFound) {
    metaPattern.lastIndex = 0;
    while (!descriptionFound && (metaMatch = metaPattern.exec(source))) {
      const attrs = parseTagAttributes(metaMatch[0]);
      if ((attrs.property || '').toLowerCase() === 'og:description') {
        descriptionFound = true;
        description = decodeHtmlEntities(attrs.content || '');
      }
    }
  }

  const tree = unified().use(rehypeParse, { fragment: true }).parse(source);
  const visit = (node, fn) => { fn(node); (node.children || []).forEach((c) => visit(c, fn)); };

  if (!titleFound || !descriptionFound) {
    visit(tree, (node) => {
      if (!titleFound && !title && node.type === 'element' && node.tagName === 'title') {
        title = textContent(node).trim();
      }
      if (!descriptionFound && !description && node.type === 'element' && node.tagName === 'meta') {
        const name = typeof node.properties?.name === 'string' ? node.properties.name.toLowerCase() : '';
        const property = typeof node.properties?.property === 'string' ? node.properties.property.toLowerCase() : '';
        if (name === 'description' || property === 'og:description') {
          const c = node.properties?.content;
          if (typeof c === 'string') description = c.trim();
        }
      }
    });
  }
  if (!titleFound && !title) {
    visit(tree, (node) => {
      if (!title && node.type === 'element' && node.tagName === 'h1') title = textContent(node).trim();
    });
  }
  if (!descriptionFound && !description) {
    visit(tree, (node) => {
      if (!description && node.type === 'element' && node.tagName === 'p') description = textContent(node).trim();
    });
  }
  if (!descriptionFound && description.length > 300) description = description.slice(0, 300).trim();
  return { title, description };
}
