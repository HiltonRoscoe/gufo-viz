import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { NamedNode } from 'n3';
import { DOMParser, Node, type Document, type Element } from '@xmldom/xmldom';
import { isLiteral, isNamed, mergeStores, parseTurtleFile, QuadStore } from './parse.js';
import type { Term } from './parse.js';
import type { ClassSource, Diagram } from './diagram.js';

const require = createRequire(import.meta.url);
const xpath = require('xpath') as {
  useNamespaces(namespaces: Record<string, string>): (expression: string, node: unknown) => unknown;
};

/** Coverage and citation predicates. The viewer reads these IRIs and no others for the clause join. */
export const COVERAGE_NS = 'https://hiltonroscoe.com/ns/gufo/coverage#';
export const CITATION_NS = 'https://hiltonroscoe.com/ns/gufo/citation#';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const CLAUSE_NUMBER = `${COVERAGE_NS}clauseNumber`;
const LOCATOR = `${CITATION_NS}locator`;
const LOCATED_IN = `${CITATION_NS}locatedIn`;
const SOURCE_DIGEST = `${CITATION_NS}sourceDigest`;
const CACHE_PATH = `${CITATION_NS}cachePath`;
const CANONICAL_URL = `${CITATION_NS}canonicalUrl`;
const MEDIA_TYPE = `${CITATION_NS}mediaType`;
const EVALUATION_COPY = `${CITATION_NS}evaluationCopy`;
const XPATH_CONTEXT = `${CITATION_NS}xpathContext`;
const XML_MEDIA = new Set(['application/xml', 'application/xhtml+xml']);
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const CITATION_FILES = ['references.ttl', 'references-abox.ttl', 'citations.ttl'];
export const CACHE_MISMATCH = 'The cache does not match.';

export interface SourceOptions {
  /** Directory beside which `clauses.ttl` and the citation module are read. */
  inputRoot?: string;
  /** Repository root for `cit:cachePath`. Defaults to the parent of the input root. */
  cacheRoot?: string;
  /** Pages render: keep the digest, clause number, and canonical URL, and omit the section text. */
  omitSourceText?: boolean;
}

function values(store: QuadStore, subject: Term, predicate: string, named: boolean): string[] {
  return [...new Set(store.objects(subject, predicate)
    .filter(term => named ? isNamed(term) : isLiteral(term))
    .map(term => term.value))];
}

function one(store: QuadStore, subject: Term, predicate: string, named = false): string | undefined {
  const found = values(store, subject, predicate, named);
  return found.length === 1 ? found[0] : undefined;
}

function readSidecar(directory: string, name: string): QuadStore | undefined {
  const path = join(directory, name);
  if (!existsSync(path) || !statSync(path).isFile()) return undefined;
  return parseTurtleFile(path);
}

function loadCitations(directory: string): QuadStore | undefined {
  const stores = CITATION_FILES
    .map(name => readSidecar(directory, name))
    .filter((store): store is QuadStore => store !== undefined);
  return stores.length ? mergeStores(stores) : undefined;
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Repository-relative forward-slash path. `..`, absolute paths, and links that leave the root are refused. */
function readCache(cacheRoot: string, cachePath: string): Buffer | 'absent' | 'rejected' {
  if (!cachePath || cachePath.includes('\\') || cachePath.includes('\0') || isAbsolute(cachePath)) return 'rejected';
  const parts = cachePath.split('/');
  if (parts.some(part => part === '' || part === '.' || part === '..' || part.includes(':'))) return 'rejected';
  if (!existsSync(cacheRoot)) return 'absent';
  let root: string;
  try {
    root = realpathSync(cacheRoot);
  } catch {
    return 'absent';
  }
  const candidate = resolve(root, ...parts);
  if (!isInside(root, candidate)) return 'rejected';
  if (!existsSync(candidate)) return 'absent';
  try {
    const real = realpathSync(candidate);
    if (!isInside(root, real) || !statSync(real).isFile()) return 'rejected';
    return readFileSync(real);
  } catch {
    return 'absent';
  }
}

function digestMatches(bytes: Buffer, digest: string): boolean {
  if (!DIGEST.test(digest)) return false;
  return digest === `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function xmlDocument(bytes: Buffer): Document | undefined {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  try {
    return new DOMParser({
      locator: false,
      onError(level) {
        if (level === 'fatalError') throw new Error('The cache XML could not be parsed.');
      },
    }).parseFromString(text, 'application/xml');
  } catch {
    return undefined;
  }
}

function descendants(doc: Document): Element[] {
  const found: Element[] = [];
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        found.push(child as Element);
        walk(child);
      }
    }
  };
  walk(doc);
  return found;
}

function xmlId(element: Element): string | undefined {
  const namespaced = element.getAttributeNS(XML_NS, 'id');
  if (namespaced) return namespaced;
  for (const attr of element.attributes) {
    if (attr.name === 'xml:id' && attr.value) return attr.value;
  }
  return undefined;
}

function bareId(element: Element): string | undefined {
  for (const attr of element.attributes) {
    if (attr.name === 'id' && (attr.namespaceURI === null || attr.namespaceURI === '') && attr.value) return attr.value;
  }
  return undefined;
}

/** `element(ncname)` resolves `xml:id`, then a no-namespace `id`. It does not consult a DTD. */
function elementById(doc: Document, id: string): Element | undefined {
  const elements = descendants(doc);
  const byXmlId = elements.filter(element => xmlId(element) === id);
  const chosen = byXmlId.length > 0 ? byXmlId : elements.filter(element => bareId(element) === id);
  return chosen.length === 1 ? chosen[0] : undefined;
}

function namespaces(context: string | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!context) return map;
  for (const pair of context.split(/\s+/)) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const prefix = pair.slice(0, eq);
    const iri = pair.slice(eq + 1);
    if (prefix && iri) map[prefix] = iri;
  }
  return map;
}

function xpathElements(doc: Document, expression: string, context: string | undefined): Element[] {
  const result = xpath.useNamespaces(namespaces(context))(expression, doc);
  if (!Array.isArray(result)) return [];
  return result.filter((node): node is Element =>
    typeof node === 'object' && node !== null && (node as { nodeType?: number }).nodeType === Node.ELEMENT_NODE);
}

function locatedElement(bytes: Buffer, locator: string, context: string | undefined): Element | undefined {
  const trimmed = locator.trim();
  const open = trimmed.indexOf('(');
  if (open < 1 || !trimmed.endsWith(')')) return undefined;
  const scheme = trimmed.slice(0, open);
  const body = trimmed.slice(open + 1, -1).trim();
  if (!body) return undefined;
  const doc = xmlDocument(bytes);
  if (!doc) return undefined;
  if (scheme === 'element') {
    if (/\s/.test(body)) return undefined;
    return elementById(doc, body);
  }
  if (scheme !== 'xpath') return undefined;
  try {
    const found = xpathElements(doc, body, context);
    return found.length === 1 ? found[0] : undefined;
  } catch {
    return undefined;
  }
}

function elementText(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function classSource(
  store: QuadStore,
  clauses: QuadStore | undefined,
  citations: QuadStore | undefined,
  iri: string,
  options: SourceOptions,
): ClassSource | undefined {
  const subject = new NamedNode(iri);
  const clauseNumber = one(store, subject, CLAUSE_NUMBER);
  if (!clauseNumber) return undefined;
  const source: ClassSource = { clauseNumber };
  if (!clauses) return source;
  const matches = clauses.subjects(CLAUSE_NUMBER)
    .filter(clause => values(clauses, clause, CLAUSE_NUMBER, false).includes(clauseNumber));
  if (matches.length !== 1) return source;
  const locator = one(clauses, matches[0], LOCATOR);
  const locatedIn = one(clauses, matches[0], LOCATED_IN, true);
  if (locator) source.locator = locator;
  if (!locatedIn || !citations) return source;
  const copy = new NamedNode(locatedIn);
  const digest = one(citations, copy, SOURCE_DIGEST);
  const cachePath = one(citations, copy, CACHE_PATH);
  const canonicalUrl = one(citations, copy, CANONICAL_URL);
  const mediaType = one(citations, copy, MEDIA_TYPE);
  const evaluationCopy = one(citations, copy, EVALUATION_COPY);
  const xpathContext = one(citations, copy, XPATH_CONTEXT);
  if (digest) source.digest = digest;
  if (cachePath) source.cachePath = cachePath;
  if (canonicalUrl) source.canonicalUrl = canonicalUrl;
  if (!options.cacheRoot || !cachePath || !digest) return source;
  const opened = readCache(options.cacheRoot, cachePath);
  if (opened === 'absent' || opened === 'rejected') return source;
  if (!digestMatches(opened, digest)) {
    source.note = CACHE_MISMATCH;
    return source;
  }
  if (options.omitSourceText || evaluationCopy !== 'true' || !mediaType || !XML_MEDIA.has(mediaType) || !locator) {
    return source;
  }
  const element = locatedElement(opened, locator, xpathContext);
  const text = element ? elementText(element) : '';
  if (text) source.section = text;
  return source;
}

/**
 * Join each class's clause number to `clauses.ttl` and the citation module beside the input root.
 * Sidecars are not added to the diagram. A missing sidecar leaves the drawing unchanged.
 */
export function annotateSources(diagram: Diagram, store: QuadStore, options: SourceOptions = {}): Diagram {
  const clauses = options.inputRoot ? readSidecar(options.inputRoot, 'clauses.ttl') : undefined;
  const citations = options.inputRoot ? loadCitations(options.inputRoot) : undefined;
  let changed = false;
  const nodes = diagram.nodes.map(node => {
    const source = classSource(store, clauses, citations, node.iri, options);
    if (!source) return node;
    changed = true;
    return { ...node, clause: source };
  });
  return changed ? { ...diagram, nodes } : diagram;
}
