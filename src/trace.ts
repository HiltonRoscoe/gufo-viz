import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { DOMParser, type Document, type Element } from '@xmldom/xmldom';
import { NamedNode } from 'n3';
import { isLiteral, isNamed, Pred, QuadStore, parseTurtleFile, mergeStores, type Term } from './parse.js';

const require = createRequire(import.meta.url);
const xpath = require('xpath') as {
  select: (expression: string, node: Document) => unknown;
  useNamespaces: (namespaces: Record<string, string>) => (expression: string, node: Document) => unknown;
};

const CIT = 'https://hiltonroscoe.com/ns/gufo/citation#';
const COV = 'https://hiltonroscoe.com/ns/gufo/coverage#';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const CITATION_FILES = ['references.ttl', 'references-abox.ttl', 'citations.ttl'];
const DIGEST = /^sha256:[0-9a-f]{64}$/;

export interface SourceTrace {
  clauseNumber?: string;
  locator?: string;
  digest?: string;
  cachePath?: string;
  canonicalUrl?: string;
  sectionText?: string;
  note?: string;
}

interface SourceCopy {
  iri: string;
  digest: string;
  cachePath: string;
  canonicalUrl?: string;
  mediaType: string;
  evaluation: boolean;
  xpathContext?: string;
}

/** Directory beside which clauses.ttl and a citation module are sought. */
export function sidecarDirectory(inputRoot: string | undefined, files: string[]): string | undefined {
  if (inputRoot) return resolve(inputRoot);
  if (files.length === 0) return undefined;
  return dirname(resolve(files[0]!));
}

export function loadClassTraces(options: {
  classes: QuadStore;
  sidecarDir: string | undefined;
  cacheRoot: string;
  omitSourceText: boolean;
}): Record<string, SourceTrace> {
  const clauses = loadOptional(options.sidecarDir, 'clauses.ttl');
  const citations = loadCitations(options.sidecarDir);
  const copies = citations ? sourceCopies(citations) : new Map<string, SourceCopy>();
  const byNumber = clauses ? clausesByNumber(clauses) : new Map<string, NamedNode[]>();
  const cache = new CacheSession(options.cacheRoot);
  const traces: Record<string, SourceTrace> = {};
  for (const subject of options.classes.subjects(COV + 'clauseNumber')) {
    if (!isNamed(subject) || !options.classes.isA(subject, Pred.class)) continue;
    const trace = traceFor(subject, options.classes, byNumber, clauses, copies, cache, options.omitSourceText);
    if (trace) traces[subject.value] = trace;
  }
  return traces;
}

function traceFor(
  subject: NamedNode,
  classes: QuadStore,
  byNumber: Map<string, NamedNode[]>,
  clauses: QuadStore | undefined,
  copies: Map<string, SourceCopy>,
  cache: CacheSession,
  omitSourceText: boolean,
): SourceTrace | undefined {
  const numbers = classes.objects(subject, COV + 'clauseNumber').filter(isLiteral).map(term => term.value);
  if (numbers.length === 0) return undefined;
  const trace: SourceTrace = { clauseNumber: numbers.join(', ') };
  const matches = numbers.length === 1 ? byNumber.get(numbers[0]!) ?? [] : [];
  const clause = matches.length === 1 ? matches[0] : undefined;
  if (matches.length > 1) trace.note = 'More than one clause has this clause number.';
  if (clause && clauses) {
    const locator = oneLiteral(clauses, clause, CIT + 'locator');
    const locatedIn = oneIri(clauses, clause, CIT + 'locatedIn');
    if (locator) trace.locator = locator;
    const copy = locatedIn ? copies.get(locatedIn) : singleEvaluation(copies);
    if (copy) assignCopy(trace, copy);
    if (locator && copy) Object.assign(trace, cache.section(copy, locator, omitSourceText));
    else if (locator && locatedIn && !copy) trace.note = 'The locator is not on a recorded source copy.';
  }
  if (!trace.digest) {
    const copy = singleEvaluation(copies);
    if (copy) assignCopy(trace, copy);
  }
  return trace;
}

function assignCopy(trace: SourceTrace, copy: SourceCopy): void {
  trace.digest = copy.digest;
  trace.cachePath = copy.cachePath;
  if (copy.canonicalUrl) trace.canonicalUrl = copy.canonicalUrl;
}

function singleEvaluation(copies: Map<string, SourceCopy>): SourceCopy | undefined {
  const found = [...copies.values()].filter(copy => copy.evaluation);
  return found.length === 1 ? found[0] : undefined;
}

class CacheSession {
  private readonly hashes = new Map<string, string | undefined>();
  private readonly documents = new Map<string, Document | undefined>();

  constructor(private readonly cacheRoot: string) {}

  section(copy: SourceCopy, locator: string, omitSourceText: boolean): Pick<SourceTrace, 'sectionText' | 'note'> {
    const file = resolveCache(this.cacheRoot, copy.cachePath);
    if (!file) return { note: 'The cache path is not inside the cache root.' };
    const digest = this.hash(file);
    if (digest === undefined) return { note: 'The cache file is not in this checkout.' };
    if (!DIGEST.test(copy.digest) || digest !== copy.digest) {
      return { note: 'The cache does not match the recorded digest.' };
    }
    if (omitSourceText) return {};
    if (copy.mediaType !== 'application/xml' && copy.mediaType !== 'application/xhtml+xml') {
      return { note: 'The locator is not on an XML or XHTML evaluation copy.' };
    }
    const document = this.document(file);
    if (!document) return { note: 'The locator did not return one element.' };
    const found = locate(document, locator, copy.xpathContext);
    if (found.length !== 1) return { note: 'The locator did not return one element.' };
    const text = (found[0]!.textContent ?? '').trim();
    return text ? { sectionText: text } : {};
  }

  private hash(file: string): string | undefined {
    if (this.hashes.has(file)) return this.hashes.get(file);
    if (!existsSync(file)) {
      this.hashes.set(file, undefined);
      return undefined;
    }
    const digest = 'sha256:' + createHash('sha256').update(readFileSync(file)).digest('hex');
    this.hashes.set(file, digest);
    return digest;
  }

  private document(file: string): Document | undefined {
    if (this.documents.has(file)) return this.documents.get(file);
    try {
      const text = readFileSync(file, 'utf8');
      const errors: string[] = [];
      const document = new DOMParser({
        onError: (level, message) => {
          if (level === 'fatalError') errors.push(message);
        },
      }).parseFromString(text, 'application/xml');
      const parsed = errors.length === 0 ? document : undefined;
      this.documents.set(file, parsed);
      return parsed;
    } catch {
      this.documents.set(file, undefined);
      return undefined;
    }
  }
}

function locate(document: Document, locator: string, xpathContext: string | undefined): Element[] {
  try {
    if (locator.startsWith('element(') && locator.endsWith(')')) {
      const id = locator.slice('element('.length, -1);
      if (!id || /\s/.test(id)) return [];
      return elementsById(document, id);
    }
    if (locator.startsWith('xpath(') && locator.endsWith(')')) {
      const expression = locator.slice('xpath('.length, -1);
      if (!expression.trim()) return [];
      return xpathElements(document, expression, xpathContext);
    }
  } catch {
    return [];
  }
  return [];
}

function elementsById(document: Document, id: string): Element[] {
  const xml: Element[] = [];
  const plain: Element[] = [];
  const all = document.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const element = all.item(i);
    if (!element) continue;
    if (attribute(element, 'xml') === id) xml.push(element);
    else if (attribute(element, 'plain') === id) plain.push(element);
  }
  return xml.length > 0 ? xml : plain;
}

function attribute(element: Element, kind: 'xml' | 'plain'): string | undefined {
  const attrs = element.attributes;
  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs.item(i);
    if (!attr) continue;
    const name = attr.nodeName;
    const local = attr.localName || name;
    const ns = attr.namespaceURI || '';
    if (kind === 'xml' && (name === 'xml:id' || (ns === XML_NS && local === 'id'))) return attr.value;
    if (kind === 'plain' && ns === '' && local === 'id' && name !== 'xml:id') return attr.value;
  }
  return undefined;
}

function xpathElements(document: Document, expression: string, xpathContext: string | undefined): Element[] {
  const namespaces = prefixes(xpathContext);
  const select = Object.keys(namespaces).length > 0 ? xpath.useNamespaces(namespaces) : xpath.select;
  const selected = select(expression, document);
  if (!Array.isArray(selected)) return [];
  return selected.filter((node): node is Element => !!node && typeof node === 'object' && (node as Element).nodeType === 1);
}

function prefixes(context: string | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!context?.trim()) return map;
  for (const pair of context.trim().split(/\s+/)) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    map[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return map;
}

function resolveCache(cacheRoot: string, cachePath: string): string | undefined {
  if (!cachePath || cachePath.startsWith('/') || cachePath.includes('\\') || cachePath.includes('//')) return undefined;
  if (cachePath.split('/').some(segment => !segment || segment === '.' || segment === '..')) return undefined;
  const root = resolve(cacheRoot);
  const full = resolve(root, cachePath);
  const rel = relative(root, full);
  if (rel.startsWith('..') || isAbsolute(rel)) return undefined;
  return full;
}

function sourceCopies(store: QuadStore): Map<string, SourceCopy> {
  const copies = new Map<string, SourceCopy>();
  for (const subject of store.subjects(CIT + 'sourceDigest')) {
    if (!isNamed(subject)) continue;
    const digest = oneLiteral(store, subject, CIT + 'sourceDigest');
    const cachePath = oneLiteral(store, subject, CIT + 'cachePath');
    const mediaType = oneLiteral(store, subject, CIT + 'mediaType');
    if (!digest || !cachePath || !mediaType) continue;
    const canonicalUrl = oneLiteral(store, subject, CIT + 'canonicalUrl');
    const xpathContext = oneLiteral(store, subject, CIT + 'xpathContext');
    const evaluation = oneLiteral(store, subject, CIT + 'evaluationCopy') === 'true';
    copies.set(subject.value, {
      iri: subject.value,
      digest,
      cachePath,
      mediaType,
      evaluation,
      ...(canonicalUrl ? { canonicalUrl } : {}),
      ...(xpathContext ? { xpathContext } : {}),
    });
  }
  return copies;
}

function clausesByNumber(store: QuadStore): Map<string, NamedNode[]> {
  const byNumber = new Map<string, NamedNode[]>();
  for (const subject of store.subjects(COV + 'clauseNumber')) {
    if (!isNamed(subject)) continue;
    for (const number of store.objects(subject, COV + 'clauseNumber').filter(isLiteral)) {
      const list = byNumber.get(number.value) ?? [];
      list.push(subject);
      byNumber.set(number.value, list);
    }
  }
  return byNumber;
}

function loadCitations(dir: string | undefined): QuadStore | undefined {
  if (!dir) return undefined;
  const files = CITATION_FILES.map(name => resolve(dir, name)).filter(path => existsSync(path));
  if (files.length === 0) return undefined;
  return mergeStores(files.map(path => parseTurtleFile(path)));
}

function loadOptional(dir: string | undefined, name: string): QuadStore | undefined {
  if (!dir) return undefined;
  const path = resolve(dir, name);
  return existsSync(path) ? parseTurtleFile(path) : undefined;
}

function oneLiteral(store: QuadStore, subject: Term, predicate: string): string | undefined {
  const values = store.objects(subject, predicate).filter(isLiteral);
  return values.length === 1 ? values[0]!.value : undefined;
}

function oneIri(store: QuadStore, subject: Term, predicate: string): string | undefined {
  const values = store.objects(subject, predicate).filter(isNamed);
  return values.length === 1 ? values[0]!.value : undefined;
}
