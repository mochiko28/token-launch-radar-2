import * as fs from 'node:fs';
import * as nodeModule from 'node:module';
import * as path from 'node:path';
const acorn = nodeModule.createRequire(import.meta.url)('internal/deps/acorn/acorn/dist/acorn');
// Feature limits are the observed counts in rw125 (40aedd60).
const allowance = new Map([
  ["base.css", new Map([
    [":has()", 2], [":is()", 10], [":where()", 1],
    ["nth-child of selector", 1], ["color-mix()", 2], ["CSS nesting", 16],
  ])],
  ["main.ts", new Map([
    [":has()", 34], [":is()", 31], ["CSS nesting", 4],
    ["Object.fromEntries", 9], ["??", 12], ["flatMap", 10],
    ["at", 4], ["replaceAll", 2], ["?.", 5],
    ["trimEnd", 1],
  ])],
  ["dashboard/1-launch.js", new Map([
    ["??", 2], ["flatMap", 5], ["Map.groupBy", 3],
  ])],
  ["dashboard/1-value.js", new Map([
    ["?.", 2], ["includes", 3], ["flatMap", 4],
    ["??", 1],
  ])],
  ["dashboard/2-farm.js", new Map([
    ["??", 10], ["includes", 2], ["numeric separator", 3],
    ["at", 3], ["flatMap", 3], ["Map.groupBy", 1],
    ["?.", 3], ["replaceAll", 2], ["flat", 1],
  ])],
  ["dashboard/4-value-inputs.js", new Map([
    ["Object.fromEntries", 1], ["flatMap", 1], ["??", 3],
    ["includes", 2],
  ])],
  ["dashboard/app.js", new Map([
    ["Object.fromEntries", 1], ["?.", 4], ["Object.hasOwn", 1],
    ["??", 4],
  ])],
  ["dashboard/model.js", new Map([
    ["includes", 11], ["Map.groupBy", 3], ["??", 3],
    ["flatMap", 5], ["?.", 4], ["flat", 2],
    ["at", 1],
  ])],
  ["lib/accounting.js", new Map([
    ["?.", 1],
  ])],
  ["lib/capital.js", new Map([
    ["numeric separator", 2], ["includes", 1], ["??=", 1],
  ])],
  ["lib/exit-reading.js", new Map([
    ["at", 1],
  ])],
  ["lib/page.js", new Map([
    [":has()", 3], [":is()", 3], ["CSS nesting", 4],
    ["??", 14], ["?.", 24], ["includes", 9],
    ["Object.hasOwn", 2], ["??=", 2], ["Object.fromEntries", 3],
    ["flatMap", 6], ["replaceAll", 1], ["trimEnd", 1],
    ["Map.groupBy", 3], ["at", 3], ["numeric separator", 1],
    ["findLast", 1],
  ])],
  ["lib/portfolio-exits.js", new Map([
    ["findLast", 1],
  ])],
]); // Instance methods are matched on any receiver.
const receiverMethods = new Set([
  "toReversed", "toSorted", "toSpliced", "with",
  "at", "findLast", "findLastIndex", "replaceAll",
  "flat", "flatMap", "includes", "matchAll",
  "trimStart", "trimEnd", "toWellFormed", "isWellFormed",
  "getOrInsert", "getOrInsertComputed", "intersection", "union",
  "difference", "symmetricDifference", "isSubsetOf", "isSupersetOf",
  "isDisjointFrom"
]); // Static members require an exact receiver and property match.
const staticMembers = new Set([
  "Object.hasOwn", "Object.fromEntries", "Object.groupBy", "Map.groupBy",
  "Array.fromAsync", "Promise.any", "Promise.allSettled", "Promise.withResolvers",
  "Promise.try", "RegExp.escape", "JSON.rawJSON", "AbortSignal.any",
  "AbortSignal.timeout", "Uint8Array.fromBase64", "Uint8Array.fromHex"
]); // Check these names both directly and through browser globals.
const globalNames = new Set(
  ('structuredClone queueMicrotask WeakRef FinalizationRegistry ' +
   'Iterator Temporal DisposableStack AsyncDisposableStack').split(' ')
);
const rangeCondition = /\([^()]*(?:[<>]=?|(?<![:=])=(?!=))[^()]*\)/;
const cssTokens = [
  [':has()', /:has\s*\(/gi],
  [':is()', /:is\s*\(/gi],
  [':where()', /:where\s*\(/gi],
  ['nth-child of selector', /:nth-(?:last-)?child[(]\s*[^()]*\bof\s/gi],
  ['color-mix()', /\bcolor-mix\s*\(/gi],
  ['light-dark()', /\blight-dark\s*\(/gi],
  ['CSS anchor positioning', /\banchor(?:-size)?\s*\(/gi],
  ['subgrid', /\bsubgrid\b/gi]
]; // These patterns preserve distinct limits for each selector feature.
const modernAtRules = new Set(['@scope', '@container', '@layer', '@starting-style']);
function visitStylesheet(source, emit) {
  const style = source.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
    literal => literal.replace(/[^\n]/g, ' '));
  for (const [feature, token] of cssTokens) {
    for (const hit of style.matchAll(token)) emit(feature, hit.index);
  } // Report each occurrence, including ones still inside the allowlist.
  // Ignore braces and semicolons in function arguments and attribute selectors.
  const enclosingRules = [];
  let boundary = 0, bracketDepth = 0;
  for (const hit of style.matchAll(/[()[\]{};]/g)) {
    const symbol = hit[0];
    if ('(['.includes(symbol)) bracketDepth++;
    if (')]'.includes(symbol)) bracketDepth--;
    if (bracketDepth !== 0 || !'{};'.includes(symbol)) continue;
    const position = hit.index;
    const startsRule = symbol === '{';
    if (startsRule) {
      const selector = style.substring(boundary, position).trim();
      const rule = selector.match(/^@[\w-]+/)?.[0].toLowerCase();
      const nested = enclosingRules[enclosingRules.length - 1];
      if (rule === '@media' && rangeCondition.test(selector)) emit('range media query', position);
      if (modernAtRules.has(rule)) emit(rule, position);
      if (nested) emit('CSS nesting', position);
      enclosingRules.push(Boolean(nested || !rule));
    }
    if (symbol === '}') enclosingRules.pop();
    boundary = position + 1;
  } // Advance the selector boundary only outside CSS functions.
} // Report events in stylesheet order after the token scan.
const nodeFeatures = {
  PrivateIdentifier: '#private',
  StaticBlock: 'static block',
  PropertyDefinition: 'class field',
  ImportExpression: 'dynamic import'
}; // These node types are gated regardless of their position.
const newOperators = new Set(['??', '??=', '||=', '&&=']);
const resourceKinds = new Set(['using', 'await using']);
const globalReceivers = new Set(['window', 'globalThis', 'self']);
function visitScript(source, emit) {
  const tree = acorn.parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
  function inspect(node, insideFunction) {
    const { type, operator, start } = node;
    const atNode = feature => emit(feature, start);
    if (node.optional === true) atNode('?.');
    if (newOperators.has(operator)) atNode(operator);
    if (Object.hasOwn(nodeFeatures, type)) atNode(nodeFeatures[type]);
    if (type === 'VariableDeclaration' && resourceKinds.has(node.kind)) atNode(node.kind);
    const isAwait = type === 'AwaitExpression' || (type === 'ForOfStatement' && node.await);
    if (isAwait && !insideFunction) atNode('top-level await');
    switch (type) {
      case 'Literal':
        if (typeof node.value === 'number' && node.raw.indexOf('_') !== -1) atNode('numeric separator');
        if ('bigint' in node) atNode('BigInt literal');
        break;
      case 'MemberExpression': {
        const { property: key, computed } = node;
        const property = computed ? key.value : key.name;
        const receiver = node.object.name;
        const member = `${receiver}.${property}`;
        if (staticMembers.has(member)) atNode(member);
        if (receiverMethods.has(property)) atNode(property);
        if (globalReceivers.has(receiver) && globalNames.has(property)) atNode(property);
        break;
      }
      case 'Identifier':
        if (globalNames.has(node.name)) atNode(node.name);
        break;
      case 'CallExpression':
        if (node.callee.property?.name === 'matchMedia') {
          const first = node.arguments[0];
          const query = first?.value ?? first?.quasis?.[0]?.value.cooked;
          if (typeof query === 'string' && rangeCondition.test(query)) atNode('range media query');
        }
        break;
    } // Properties and calls can record separate compatibility features.
    const childInFunction = insideFunction || /^(?:Arrow)?Function/.test(type);
    Object.values(node).flat().forEach(child => {
      if (child && typeof child.type === 'string') inspect(child, childInFunction);
    }); // Ignore scalar metadata when traversing the AST.
  } // Function scope only affects top-level await detection.
  inspect(tree, false);
} // Preserve source order for diagnostics on nested JavaScript.
const appExtension = /\.(css|html|[cm]?js|ts)$/;
function applicationFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) return applicationFiles(filename);
    return appExtension.test(filename) ? [filename] : [];
  }); // Preserve directory traversal order in the report.
} // Apply the same extension filter at every directory depth.
function scanEmbedded(source, pattern, scan, emit) {
  Array.from(source.matchAll(pattern)).forEach(hit => {
    const base = hit.index + hit[0].indexOf('>') + 1;
    scan(hit[1], (feature, position) => emit(feature, base + position));
  }); // Use the source offset of the embedded tag body.
} // Report embedded features against the containing file.
function lint(filename) {
  const source = fs.readFileSync(filename, 'utf8');
  const limits = allowance.get(filename);
  const countsByFeature = new Map();
  const diagnostics = [];
  const record = (feature, offset) => {
    const total = (countsByFeature.get(feature) || 0) + 1;
    const limit = limits?.get(feature) ?? 0;
    countsByFeature.set(feature, total);
    if (total <= limit) return;
    const line = source.substring(0, offset).split('\n').length;
    diagnostics.push(`${filename}:${line}: ${feature} (${total} uses, rw125 allows ${limit})`);
  }; // A missing file allowance has a zero-use limit.
  const ext = path.extname(filename);
  if (ext !== '.css') {
    scanEmbedded(source, /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, visitStylesheet, record);
  }
  switch (ext) {
    case '.css':
      visitStylesheet(source, record);
      break;
    case '.html':
      scanEmbedded(source, /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi, visitScript, record);
      break;
    default:
      visitScript(ext === '.ts' ? nodeModule.stripTypeScriptTypes(source) : source, record);
  }
  return diagnostics;
} // Report the limit and file for each excess occurrence.
const failures = ['base.css', 'main.ts', ...applicationFiles('dashboard'), ...applicationFiles('lib')].flatMap(lint);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exitCode = 1; // Fail the verifier when source usage exceeds the rw125 limits.
} else console.log('App compatibility tokens are within the rw125 ' + 'allowlist.');
