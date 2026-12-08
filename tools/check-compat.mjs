import { readFileSync, readdirSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { extname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { parse } = require('internal/deps/acorn/acorn/dist/acorn');

// Maximum occurrences per file, measured at rw125 (40aedd60).
const allowance = {
  'base.css': {
    ':has()': 2, ':is()': 10, ':where()': 1, 'nth-child of selector': 1, 'color-mix()': 2, 'CSS nesting': 16
  },
  'main.ts': {
    ':has()': 34, ':is()': 31, 'CSS nesting': 4, 'Object.fromEntries': 9,
    '??': 12, flatMap: 10, at: 4, replaceAll: 2, '?.': 5, trimEnd: 1
  },
  'dashboard/1-launch.js': { '??': 2, flatMap: 5, 'Map.groupBy': 3 },
  'dashboard/1-value.js': { '?.': 2, includes: 3, flatMap: 4, '??': 1 },
  'dashboard/2-farm.js': {
    '??': 10, includes: 2, 'numeric separator': 3, at: 3, flatMap: 3, 'Map.groupBy': 1, '?.': 3, replaceAll: 2, flat: 1
  },
  'dashboard/4-value-inputs.js': { 'Object.fromEntries': 1, flatMap: 1, '??': 3, includes: 2 },
  'dashboard/app.js': { 'Object.fromEntries': 1, '?.': 4, 'Object.hasOwn': 1, '??': 4 },
  'dashboard/model.js': { includes: 11, 'Map.groupBy': 3, '??': 3, flatMap: 5, '?.': 4, flat: 2, at: 1 },
  'lib/accounting.js': { '?.': 1 },
  'lib/capital.js': { 'numeric separator': 2, includes: 1, '??=': 1 },
  'lib/exit-reading.js': { at: 1 },
  'lib/page.js': {
    ':has()': 3, ':is()': 3, 'CSS nesting': 4, '??': 14, '?.': 24, includes: 9,
    'Object.hasOwn': 2, '??=': 2, 'Object.fromEntries': 3, flatMap: 6, replaceAll: 1,
    trimEnd: 1, 'Map.groupBy': 3, at: 3, 'numeric separator': 1, findLast: 1
  },
  'lib/portfolio-exits.js': { findLast: 1 }
};

const methods = new Set([
  'toReversed', 'toSorted', 'toSpliced', 'with', 'at', 'findLast', 'findLastIndex',
  'replaceAll', 'flat', 'flatMap', 'includes', 'matchAll', 'trimStart', 'trimEnd',
  'toWellFormed', 'isWellFormed', 'getOrInsert', 'getOrInsertComputed',
  'intersection', 'union', 'difference', 'symmetricDifference',
  'isSubsetOf', 'isSupersetOf', 'isDisjointFrom'
]);
const staticApis = new Set([
  'Object.hasOwn', 'Object.fromEntries', 'Object.groupBy', 'Map.groupBy', 'Array.fromAsync',
  'Promise.any', 'Promise.allSettled', 'Promise.withResolvers', 'Promise.try',
  'RegExp.escape', 'JSON.rawJSON', 'AbortSignal.any', 'AbortSignal.timeout',
  'Uint8Array.fromBase64', 'Uint8Array.fromHex'
]);
const globals = new Set([
  'structuredClone', 'queueMicrotask', 'WeakRef', 'FinalizationRegistry', 'Iterator',
  'Temporal', 'DisposableStack', 'AsyncDisposableStack'
]);
const rangeQuery = /\([^()]*(?:<=?|>=?|(?<![:=])=(?!=))[^()]*\)/;
const cssFeatures = [
  [':has()', /:has\s*\(/gi], [':is()', /:is\s*\(/gi], [':where()', /:where\s*\(/gi],
  ['nth-child of selector', /:nth-(?:last-)?child\(\s*[^()]*\bof\s/gi],
  ['color-mix()', /\bcolor-mix\s*\(/gi], ['light-dark()', /\blight-dark\s*\(/gi],
  ['CSS anchor positioning', /\banchor(?:-size)?\s*\(/gi], ['subgrid', /\bsubgrid\b/gi]
];

function scanCSS(css, found, offset = 0) {
  const clean = css.replace(/\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
    value => value.replace(/[^\n]/g, ' '));
  for (const [feature, pattern] of cssFeatures) {
    for (const match of clean.matchAll(pattern)) found(feature, offset + match.index);
  }
  const groups = [];
  let start = 0;
  let brackets = 0;
  for (const { 0: symbol, index } of clean.matchAll(/[()[\]{};]/g)) {
    if (symbol === '(' || symbol === '[') brackets++;
    if (symbol === ')' || symbol === ']') brackets--;
    if (brackets) continue;
    if (symbol === '{') {
      const prelude = clean.slice(start, index).trim();
      const atRule = /^@[\w-]+/.exec(prelude)?.[0].toLowerCase();
      if (atRule === '@media' && rangeQuery.test(prelude)) found('range media query', offset + index);
      if (['@scope', '@container', '@layer', '@starting-style'].includes(atRule)) found(atRule, offset + index);
      if (groups.at(-1)) found('CSS nesting', offset + index);
      groups.push(groups.at(-1) || !atRule);
    } else if (symbol === '}') {
      groups.pop();
    }
    if (symbol === '{' || symbol === '}' || symbol === ';') start = index + 1;
  }
}

function scanJS(source, found, offset = 0) {
  const syntax = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });

  function visit(node, inFunction) {
    if (!node?.type) return;
    const record = feature => found(feature, offset + node.start);
    if (node.optional === true) record('?.');
    if (['??', '??=', '||=', '&&='].includes(node.operator)) record(node.operator);
    if (node.type === 'PrivateIdentifier') record('#private');
    if (node.type === 'StaticBlock') record('static block');
    if (node.type === 'PropertyDefinition') record('class field');
    if (node.type === 'ImportExpression') record('dynamic import');
    if (node.type === 'VariableDeclaration' && ['using', 'await using'].includes(node.kind)) record(node.kind);
    if (!inFunction && (node.type === 'AwaitExpression' || node.type === 'ForOfStatement' && node.await)) {
      record('top-level await');
    }
    if (node.type === 'Literal') {
      if (typeof node.value === 'number' && node.raw.includes('_')) record('numeric separator');
      if (node.bigint !== undefined) record('BigInt literal');
    }
    if (node.type === 'MemberExpression') {
      const property = node.computed ? node.property.value : node.property.name;
      const api = node.object.name + '.' + property;
      if (staticApis.has(api)) record(api);
      if (methods.has(property)) record(property);
      if (globals.has(property) && ['window', 'globalThis', 'self'].includes(node.object.name)) record(property);
    }
    if (node.type === 'Identifier' && globals.has(node.name)) record(node.name);
    if (node.type === 'CallExpression' && node.callee.property?.name === 'matchMedia') {
      const query = node.arguments[0]?.value ?? node.arguments[0]?.quasis?.[0]?.value.cooked;
      if (typeof query === 'string' && rangeQuery.test(query)) record('range media query');
    }
    const nested = inFunction || /^(?:Arrow)?Function/.test(node.type);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(item => visit(item, nested));
      else visit(child, nested);
    }
  }
  visit(syntax, false);
}

function* files(root) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const file = join(root, item.name);
    if (item.isDirectory()) yield* files(file);
    else if (/\.(?:css|html|[cm]?js|ts)$/.test(file)) yield file;
  }
}

function scan(file, source, found) {
  const ext = extname(file);
  if (ext === '.css') {
    scanCSS(source, found);
    return;
  }
  for (const match of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    scanCSS(match[1], found, match.index + match[0].indexOf('>') + 1);
  }
  if (ext === '.html') {
    for (const match of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
      scanJS(match[1], found, match.index + match[0].indexOf('>') + 1);
    }
  } else {
    scanJS(ext === '.ts' ? stripTypeScriptTypes(source) : source, found);
  }
}

const problems = [];
for (const file of ['base.css', 'main.ts', ...files('dashboard'), ...files('lib')]) {
  const source = readFileSync(file, 'utf8');
  const usageByFeature = new Map();
  scan(file, source, (feature, offset) => {
    const count = (usageByFeature.get(feature) || 0) + 1;
    usageByFeature.set(feature, count);
    const limit = allowance[file]?.[feature] ?? 0;
    if (count > limit) {
      const line = source.slice(0, offset).split('\n').length;
      problems.push(`${file}:${line}: ${feature} (${count} uses, rw125 allows ${limit})`);
    }
  });
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('App compatibility tokens are within the rw125 allowlist.');
}
