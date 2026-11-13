'use strict';
// A small JSON Schema validator, enough for the schemas in ../../schemas (draft 2020-12 subset), so the suite runs
// with Node alone. Keywords: type, enum, const, properties, required, additionalProperties, items, prefixItems,
// contains, minItems, maxItems, uniqueItems, minLength, maxLength, pattern, minimum, maximum, format (date-time),
// allOf, anyOf, oneOf, if/then/else, $ref to another schema file. Anything else in a schema is an error, not ignored.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'schemas');
const KNOWN = new Set(['$schema', '$id', 'title', 'description', 'type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'items', 'prefixItems',
  'contains', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'format', 'allOf', 'anyOf', 'oneOf', 'if', 'then', 'else', '$ref']);
const cache = new Map();
function load(name) {
  const file = name.endsWith('.schema.json') ? name : name + '.schema.json';
  if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8')));
  return cache.get(file);
}
const names = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.schema.json')).map((f) => f.replace('.schema.json', '')).sort();

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v, t) => { const a = typeOf(v); return a === t || (t === 'number' && a === 'integer'); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const chars = (s) => [...s].length; // length in code points, as JSON Schema counts

// → list of error strings (empty when valid)
function check(schema, v, at = '$') {
  const errs = [];
  const bad = (msg) => errs.push(`${at}: ${msg}`);
  const sub = (s, val, where = at) => check(s, val, where);
  for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error(`schema keyword not supported by this validator: ${k}`);
  if (schema.$ref) errs.push(...sub(load(schema.$ref), v));
  if (schema.type !== undefined) { const ts = [].concat(schema.type); if (!ts.some((t) => isType(v, t))) bad(`expected ${ts.join(' or ')}, got ${typeOf(v)}`); }
  if (schema.enum && !schema.enum.some((e) => same(e, v))) bad(`${JSON.stringify(v)} is not one of ${JSON.stringify(schema.enum)}`);
  if ('const' in schema && !same(schema.const, v)) bad(`expected ${JSON.stringify(schema.const)}, got ${JSON.stringify(v)}`);
  if (typeof v === 'string') {
    if (schema.minLength !== undefined && chars(v) < schema.minLength) bad(`shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && chars(v) > schema.maxLength) bad(`longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(v)) bad(`does not match ${schema.pattern}`);
    if (schema.format === 'date-time' && !(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/i.test(v) && !Number.isNaN(Date.parse(v)))) bad('not an RFC 3339 date-time');
  }
  if (typeof v === 'number') {
    if (schema.minimum !== undefined && v < schema.minimum) bad(`below ${schema.minimum}`);
    if (schema.maximum !== undefined && v > schema.maximum) bad(`above ${schema.maximum}`);
  }
  if (Array.isArray(v)) {
    if (schema.minItems !== undefined && v.length < schema.minItems) bad(`fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && v.length > schema.maxItems) bad(`more than ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) bad('items are not unique');
    const pre = schema.prefixItems || [];
    v.forEach((x, i) => { const s = i < pre.length ? pre[i] : schema.items; if (s) errs.push(...sub(s, x, `${at}[${i}]`)); });
    if (schema.contains && !v.some((x) => !sub(schema.contains, x).length)) bad('no item matches "contains"');
  }
  if (typeOf(v) === 'object') {
    const props = schema.properties || {};
    for (const r of schema.required || []) if (!(r in v)) bad(`missing "${r}"`);
    for (const [k, val] of Object.entries(v)) {
      if (k in props) errs.push(...sub(props[k], val, `${at}.${k}`));
      else if (schema.additionalProperties === false) bad(`unexpected field "${k}"`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errs.push(...sub(schema.additionalProperties, val, `${at}.${k}`));
    }
  }
  for (const s of schema.allOf || []) errs.push(...sub(s, v));
  if (schema.anyOf && !schema.anyOf.some((s) => !sub(s, v).length)) bad('matches none of "anyOf"');
  if (schema.oneOf && schema.oneOf.filter((s) => !sub(s, v).length).length !== 1) bad('does not match exactly one of "oneOf"');
  if (schema.if) { const branch = sub(schema.if, v).length ? schema.else : schema.then; if (branch) errs.push(...sub(branch, v)); }
  return errs;
}

const validate = (name, value) => check(load(name), value);
module.exports = { validate, check, load, names };
