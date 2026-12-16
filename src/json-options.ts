/**
 * Client-side checks for the 'json' format and its `jsonOptions`, mirroring the
 * server's limits so mistakes fail before any request is made, plus the
 * conversion of Zod schemas to the JSON Schema subset Maxun accepts.
 */

import { JSON_OPTIONS_LIMITS, JsonOptions } from './types';

const JSON_OPTION_KEYS = ['prompt', 'schema'];

/** Keywords the server accepts in a JSON Schema (see `JsonSchema`). */
const SCHEMA_KEYWORDS = ['type', 'properties', 'items', 'required', 'enum', 'description', 'title', 'format', 'additionalProperties'];

function isPlainObject(value: unknown): value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** True for a Zod schema (v3 or v4). */
export function isZodSchema(value: unknown): boolean {
  return !!value && typeof value === 'object' && typeof (value as any).safeParse === 'function' && ('_def' in (value as any) || '_zod' in (value as any));
}

function tryRequire(name: string): any {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require(name);
  } catch {
    return undefined;
  }
}

/** Turn a Zod schema into JSON Schema with whichever converter is installed. */
function zodToJsonSchema(schema: any, field: string): Record<string, any> {
  if ('_zod' in schema) {
    // Zod 4 (or the zod/v4 build shipped with zod 3.25+) has its own converter.
    for (const name of ['zod', 'zod/v4', 'zod/v4/core']) {
      const toJSONSchema = tryRequire(name)?.toJSONSchema;
      if (typeof toJSONSchema === 'function') return toJSONSchema(schema, { unrepresentable: 'any' });
    }
  }
  const converter = tryRequire('zod-to-json-schema');
  const convert = converter?.zodToJsonSchema || converter?.default;
  if (typeof convert === 'function') return convert(schema, { $refStrategy: 'none', target: 'jsonSchema7' });
  throw new TypeError(
    `${field} is a Zod schema, but no converter is installed. Install zod-to-json-schema (Zod 3) or zod 4, ` +
      'or pass a plain JSON Schema object.'
  );
}

/**
 * Reduce a generated JSON Schema (from Zod) to the subset the server accepts:
 * `$ref`s are inlined, nullable unions become `type: [..., 'null']`, `const`
 * becomes `enum`, and keywords the server does not support (`default`,
 * `minimum`, `pattern`, ...) are dropped. Unions of different shapes cannot be
 * expressed and throw.
 */
export function simplifySchema(schema: Record<string, any>, field = 'jsonOptions.schema'): Record<string, any> {
  const defs: Record<string, any> = { ...(schema.definitions || {}), ...(schema.$defs || {}) };

  const typesOf = (node: Record<string, any>): string[] =>
    Array.isArray(node.type) ? node.type : node.type ? [node.type] : [];

  const walk = (node: any, path: string, seen: string[]): any => {
    if (!isPlainObject(node)) return node;
    let current: Record<string, any> = node;

    if (typeof current.$ref === 'string') {
      const match = /^#\/(?:\$defs|definitions)\/(.+)$/.exec(current.$ref);
      const name = match ? decodeURIComponent(match[1]) : '';
      if (!match || !(name in defs)) throw new TypeError(`${path} has a $ref (${current.$ref}) that cannot be resolved.`);
      if (seen.includes(name)) throw new TypeError(`${path} is recursive (${name}); recursive schemas are not supported.`);
      const { $ref, ...rest } = current;
      return walk({ ...defs[name], ...rest }, path, [...seen, name]);
    }
    if (Array.isArray(current.allOf) && current.allOf.length === 1) {
      const { allOf, ...rest } = current;
      return walk({ ...allOf[0], ...rest }, path, seen);
    }
    const union = current.anyOf || current.oneOf;
    if (Array.isArray(union)) {
      const { anyOf, oneOf, ...rest } = current;
      const branches = union.map((branch: any) => walk(branch, path, seen));
      const isNull = (b: any) => isPlainObject(b) && typesOf(b).length === 1 && typesOf(b)[0] === 'null' && Object.keys(b).length === 1;
      const others = branches.filter((b: any) => !isNull(b));
      const nullable = others.length < branches.length;
      let merged: Record<string, any>;
      if (others.length === 1) {
        merged = { ...others[0] };
      } else if (others.every((b: any) => isPlainObject(b) && Object.keys(b).every((k) => k === 'type'))) {
        merged = { type: Array.from(new Set(others.flatMap((b: any) => typesOf(b)))) };
      } else {
        throw new TypeError(`${path} is a union of different shapes (anyOf/oneOf), which Maxun's JSON Schema subset cannot express.`);
      }
      if (nullable) {
        const types = typesOf(merged);
        if (types.length && !types.includes('null')) merged.type = [...types, 'null'];
      }
      return walk({ ...merged, ...rest, ...(merged.type ? { type: merged.type } : {}) }, path, seen);
    }

    const out: Record<string, any> = {};
    if (current.const !== undefined && current.enum === undefined) current = { ...current, enum: [current.const] };
    if (current.nullable === true) {
      const types = typesOf(current);
      if (types.length && !types.includes('null')) current = { ...current, type: [...types, 'null'] };
    }
    for (const key of SCHEMA_KEYWORDS) {
      if (current[key] === undefined) continue;
      if (key === 'properties' && isPlainObject(current.properties)) {
        out.properties = Object.fromEntries(
          Object.entries(current.properties).map(([name, child]) => [name, walk(child, `${path}.properties.${name}`, seen)])
        );
      } else if (key === 'items') {
        if (Array.isArray(current.items)) throw new TypeError(`${path}.items is a tuple, which is not supported.`);
        out.items = walk(current.items, `${path}.items`, seen);
      } else if (key === 'additionalProperties') {
        if (typeof current.additionalProperties === 'boolean') out.additionalProperties = current.additionalProperties;
      } else if (key === 'type' && Array.isArray(current.type) && current.type.length === 1) {
        out.type = current.type[0];
      } else {
        out[key] = current[key];
      }
    }
    if (Array.isArray(out.required) && out.properties) {
      out.required = out.required.filter((name: string) => name in out.properties);
      if (!out.required.length) delete out.required;
    }
    return out;
  };

  return walk(schema, field, []);
}

/** Turn `jsonOptions.schema` (a JSON Schema object or a Zod schema) into a plain JSON Schema and check its shape. */
export function resolveJsonSchema(value: unknown, field = 'jsonOptions.schema'): Record<string, any> | undefined {
  if (value === undefined || value === null) return undefined;
  let schema: Record<string, any>;
  if (isZodSchema(value)) {
    schema = simplifySchema(zodToJsonSchema(value, field), field);
  } else if (isPlainObject(value)) {
    schema = value;
  } else {
    throw new TypeError(
      `${field} must be a JSON Schema object (or a Zod schema), e.g. { type: 'object', properties: { price: { type: 'number' } } }.`
    );
  }
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : schema.properties ? ['object'] : [];
  if (!types.includes('object') || types.some((t: string) => t !== 'object' && t !== 'null')) {
    throw new TypeError(`${field} must have type "object" at the top level.`);
  }
  if (!isPlainObject(schema.properties) || Object.keys(schema.properties).length === 0) {
    throw new TypeError(`${field} must list at least one property under "properties".`);
  }
  let size: number;
  try {
    size = Buffer.byteLength(JSON.stringify(schema), 'utf8');
  } catch {
    throw new TypeError(`${field} must be plain JSON.`);
  }
  if (size > JSON_OPTIONS_LIMITS.schemaMaxBytes) {
    throw new TypeError(`${field} must be at most ${JSON_OPTIONS_LIMITS.schemaMaxBytes / 1024} KB.`);
  }
  return schema;
}

/**
 * Check `jsonOptions` and return the payload to send (`{ prompt?, schema? }`),
 * or undefined when none was given. A Zod schema is converted to JSON Schema.
 * The server checks the schema's keywords, depth and property count.
 */
export function checkJsonOptions(value: unknown, field = 'jsonOptions'): { prompt?: string; schema?: Record<string, any> } | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) {
    throw new TypeError(`${field} must be an object, e.g. { prompt: 'Product name and price' }.`);
  }
  const unknown = Object.keys(value).filter((key) => !JSON_OPTION_KEYS.includes(key));
  if (unknown.length) {
    throw new TypeError(`${field} got unknown option${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Allowed: ${JSON_OPTION_KEYS.join(', ')}.`);
  }
  const options = value as JsonOptions;
  let prompt: string | undefined;
  if (options.prompt !== undefined && options.prompt !== null) {
    if (typeof options.prompt !== 'string') throw new TypeError(`${field}.prompt must be a string.`);
    prompt = options.prompt.trim() || undefined;
    if (prompt && prompt.length > JSON_OPTIONS_LIMITS.promptMaxLength) {
      throw new TypeError(`${field}.prompt must be at most ${JSON_OPTIONS_LIMITS.promptMaxLength} characters.`);
    }
  }
  const schema = resolveJsonSchema(options.schema, `${field}.schema`);
  if (!prompt && !schema) {
    throw new TypeError(`${field} needs a prompt, a schema or both, e.g. { prompt: 'Product name and price' }.`);
  }
  return { ...(prompt ? { prompt } : {}), ...(schema ? { schema } : {}) };
}

/**
 * Check that the 'json' format and `jsonOptions` come together, as the server
 * requires, and return the checked options.
 */
export function checkJsonFormat(
  formats: readonly string[] | undefined,
  jsonOptions: unknown,
  field = 'jsonOptions'
): { prompt?: string; schema?: Record<string, any> } | undefined {
  const wantsJson = Array.isArray(formats) && formats.includes('json');
  const options = checkJsonOptions(jsonOptions, field);
  if (wantsJson && !options) {
    throw new TypeError(`The 'json' format needs ${field}: { prompt } or { schema } (or both) saying what to extract.`);
  }
  if (options && !wantsJson) {
    throw new TypeError(`${field} only applies with the 'json' format; add 'json' to formats.`);
  }
  return options;
}
