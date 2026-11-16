// A small JSON Schema validator: just the keywords schemas.json uses, so the schemas can be checked with no dependency.
// Supported: type, enum, const, required, properties, additionalProperties (false or a schema), items, minItems,
// maxItems, minLength, maxLength, pattern, minimum, maximum, anyOf, oneOf, allOf, not, $ref (to "#/$defs/…").
'use strict';
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const isType = (v, t) => { const a = typeOf(v); return a === t || (t === 'number' && a === 'integer'); };
function check(schema, v, root, path, errs) {
  if (schema === true || schema == null) return; if (schema === false) { errs.push(path + ': not allowed'); return; }
  if (schema.$ref) { const name = schema.$ref.replace('#/$defs/', ''); const s = root.$defs && root.$defs[name]; if (!s) { errs.push(path + ': unknown $ref ' + schema.$ref); return; } check(s, v, root, path, errs); }
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some((t) => isType(v, t))) { errs.push(`${path}: expected ${schema.type}, got ${typeOf(v)}`); return; }
  if (schema.enum && !schema.enum.some((e) => e === v)) errs.push(`${path}: ${JSON.stringify(v)} is not one of ${JSON.stringify(schema.enum)}`);
  if ('const' in schema && schema.const !== v) errs.push(`${path}: expected ${JSON.stringify(schema.const)}`);
  if (typeof v === 'string') {
    if (schema.minLength != null && v.length < schema.minLength) errs.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength != null && v.length > schema.maxLength) errs.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) errs.push(`${path}: does not match ${schema.pattern}`);
  }
  if (typeof v === 'number') {
    if (schema.minimum != null && v < schema.minimum) errs.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum != null && v > schema.maximum) errs.push(`${path}: above ${schema.maximum}`);
  }
  if (Array.isArray(v)) {
    if (schema.minItems != null && v.length < schema.minItems) errs.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems != null && v.length > schema.maxItems) errs.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.items) v.forEach((x, i) => check(schema.items, x, root, `${path}[${i}]`, errs));
  }
  if (typeOf(v) === 'object') {
    (schema.required || []).forEach((k) => { if (!(k in v)) errs.push(`${path}: missing ${k}`); });
    const props = schema.properties || {};
    Object.keys(v).forEach((k) => { if (props[k]) check(props[k], v[k], root, `${path}.${k}`, errs); else if (schema.additionalProperties === false) errs.push(`${path}: unexpected ${k}`); else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') check(schema.additionalProperties, v[k], root, `${path}.${k}`, errs); });
  }
  const passes = (s) => { const e = []; check(s, v, root, path, e); return !e.length; };
  if (schema.allOf) schema.allOf.forEach((s) => check(s, v, root, path, errs));
  if (schema.anyOf && !schema.anyOf.some(passes)) errs.push(`${path}: matches none of anyOf`);
  if (schema.oneOf && schema.oneOf.filter(passes).length !== 1) errs.push(`${path}: must match exactly one of oneOf`);
  if (schema.not && passes(schema.not)) errs.push(`${path}: matches what it must not`);
}
// name: a key of schemas.json's $defs → the list of problems (empty when the value is valid)
function validate(name, value, root = require('./schemas.json')) { const errs = []; const s = root.$defs && root.$defs[name]; if (!s) return ['unknown schema ' + name]; check(s, value, root, name, errs); return errs; }
module.exports = { validate, check };
