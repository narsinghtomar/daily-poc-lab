'use strict';

const SCHEMA_KEYS = ['type', 'properties', 'required', 'additionalProperties'];

const isString = (value) => typeof value === 'string';

/** One rule per JSON Schema keyword the tools use. Each returns an error message, or false when the value is fine. */
const RULES = {
  type: (value, type) =>
    !(type === 'string' ? isString(value) : Number.isInteger(value)) &&
    `must be ${type === 'string' ? 'a string' : 'a whole number'}`,
  enum: (value, allowed) => !allowed.includes(value) && `must be one of: ${allowed.join(', ')}`,
  pattern: (value, pattern) => !new RegExp(pattern, 'u').test(value) && `must match the pattern ${pattern}`,
  // Counts like the API does, so a value approved here is not refused there for its length.
  maxLength: (value, max) => value.length > max && `must be at most ${max} characters`,
  minimum: (value, min) => value < min && `must be at least ${min}`,
  maximum: (value, max) => value > max && `must be at most ${max}`,
};

/** Throws on a schema this file cannot fully enforce, so a rule is never skipped without anyone noticing. */
function assertSupported(schema) {
  const fail = (what) => { throw new Error(`Unsupported tool schema: ${what}`); };

  if (schema.type !== 'object' || schema.additionalProperties !== false) {
    fail('it must be an object with additionalProperties: false');
  }
  for (const key of Object.keys(schema)) if (!SCHEMA_KEYS.includes(key)) fail(key);
  for (const [field, rules] of Object.entries(schema.properties)) {
    if (!['string', 'integer'].includes(rules.type)) fail(`${field} has type ${rules.type}`);
    for (const key of Object.keys(rules)) {
      if (key !== 'description' && !Object.hasOwn(RULES, key)) fail(`${field} uses ${key}`);
    }
  }
}

function fieldError(value, rules) {
  // Type first: the other rules rely on it.
  const { type, description, ...rest } = rules;
  for (const [key, expected] of Object.entries({ type, ...rest })) {
    const message = RULES[key](value, expected);
    if (message) return message;
  }
  return null;
}

/**
 * Turns a tool's JSON Schema into a check: args in, list of { field, message } out.
 * Covers only the flat schemas the tools use. The errors have the same shape as the API's `details`.
 */
function createArgsCheck(schema) {
  assertSupported(schema);
  const { properties, required = [] } = schema;
  const allowed = Object.keys(properties);

  return (args) => {
    const errors = [];
    for (const field of required) {
      if (!Object.hasOwn(args, field)) errors.push({ field, message: 'is required' });
    }
    for (const [field, value] of Object.entries(args)) {
      const message = Object.hasOwn(properties, field)
        ? fieldError(value, properties[field])
        : `unknown field, allowed: ${allowed.join(', ')}`;
      if (message) errors.push({ field, message });
    }
    return errors;
  };
}

module.exports = { createArgsCheck };
