// Deterministic JSON Schema subset validator for tool input/output schemas.
//
// Supports the constructs used by Arcon tool schemas: object, properties,
// required, additionalProperties, nested object schemas, enum, string/number/
// boolean types, minLength/maxLength, minimum/maximum, and arrays. Intentional
//kept small and dependency-free; model adapters translate these schemas into
// provider-specific tool definitions.

export interface ValidationError {
  path: string;
  message: string;
}

export interface SchemaValidationResult {
  ok: boolean;
  errors: ValidationError[];
  value: unknown | null;
}

type Schema = {
  type?: "object" | "string" | "number" | "integer" | "boolean" | "array";
  enum?: readonly unknown[];
  properties?: Record<string, Schema>;
  required?: readonly string[];
  additionalProperties?: boolean | Schema;
  items?: Schema;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  [key: string]: unknown;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validateValue(
  value: unknown,
  schema: Schema,
  path: string,
  errors: ValidationError[],
): void {
  const { type, enum: enumValues, additionalProperties } = schema;

  // Enum check.
  if (enumValues !== undefined && enumValues.length > 0) {
    if (!enumValues.includes(value)) {
      errors.push({ path, message: `Value at ${path} must be one of ${[...enumValues].join(", ")}.` });
    }
    return;
  }

  // Type checks.
  if (type === "string") {
    if (typeof value !== "string") {
      errors.push({ path, message: `Value at ${path} must be a string.` });
      return;
    }
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push({ path, message: `String at ${path} is shorter than minLength ${schema.minLength}.` });
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      errors.push({ path, message: `String at ${path} exceeds maxLength ${schema.maxLength}.` });
    }
    return;
  }

  if (type === "number" || type === "integer") {
    if (!isFiniteNumber(value)) {
      errors.push({ path, message: `Value at ${path} must be a number.` });
      return;
    }
    if (type === "integer" && !Number.isInteger(value)) {
      errors.push({ path, message: `Value at ${path} must be an integer.` });
      return;
    }
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      errors.push({ path, message: `Number at ${path} is below minimum ${schema.minimum}.` });
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push({ path, message: `Number at ${path} exceeds maximum ${schema.maximum}.` });
    }
    return;
  }

  if (type === "boolean") {
    if (typeof value !== "boolean") {
      errors.push({ path, message: `Value at ${path} must be a boolean.` });
    }
    return;
  }

  if (type === "array") {
    if (!Array.isArray(value)) {
      errors.push({ path, message: `Value at ${path} must be an array.` });
      return;
    }
    const itemSchema = schema.items;
    if (itemSchema) {
      value.forEach((item, index) => {
        validateValue(item, itemSchema as Schema, `${path}[${index}]`, errors);
      });
    }
    return;
  }

  if (type === "object") {
    if (!isPlainObject(value)) {
      errors.push({ path, message: `Value at ${path} must be an object.` });
      return;
    }
    const obj = value as Record<string, unknown>;

    // Required fields.
    const required = schema.required as readonly string[] | undefined;
    if (required) {
      for (const field of required) {
        if (!(field in obj)) {
          errors.push({ path: `${path}.${field}`, message: `Required field "${field}" is missing.` });
        }
      }
    }

    const properties = schema.properties as Record<string, Schema> | undefined;
    const knownFields = properties ? new Set(Object.keys(properties)) : null;

    for (const [field, fieldValue] of Object.entries(obj)) {
      const fieldPath = `${path}.${field}`;
      if (properties && field in properties) {
        validateValue(fieldValue, properties[field]!, fieldPath, errors);
      } else if (knownFields !== null) {
        // Field not declared in schema.
        if (additionalProperties === false) {
          errors.push({ path: fieldPath, message: `Unexpected field "${field}".` });
        } else if (isPlainObject(additionalProperties)) {
          validateValue(fieldValue, additionalProperties as Schema, fieldPath, errors);
        }
      }
    }
    return;
  }

  // No type constraint: accept anything.
}

export function validateAgainstSchema(
  value: unknown,
  schema: Schema,
  rootPath = "root",
): SchemaValidationResult {
  const errors: ValidationError[] = [];
  validateValue(value, schema, rootPath, errors);
  return {
    ok: errors.length === 0,
    errors,
    value: errors.length === 0 ? value : null,
  };
}

/** Validate and return a sanitized object, rejecting unknown fields when
 * additionalProperties is false (default strict behavior for tool args). */
export function validateObjectStrict(
  value: unknown,
  schema: Schema,
): SchemaValidationResult {
  return validateAgainstSchema(value, schema, "arguments");
}
