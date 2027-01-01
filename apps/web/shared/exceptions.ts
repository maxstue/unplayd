class DiagnosticError extends Error {}

/** Static text only. TypeScript rejects template substitutions at the call site. */
export function diagnosticError(parts: TemplateStringsArray) {
  return new DiagnosticError(parts[0]);
}

export function diagnosticProperties(error: unknown) {
  return error instanceof DiagnosticError ? { diagnosticMessage: error.message } : {};
}

/** SDKs serialize errors and their causes separately. Never trust a cause's text. */
export function describeExceptions(properties: Record<string, unknown> | undefined) {
  if (!properties) {
    return;
  }
  const message = properties.diagnosticMessage;
  delete properties.diagnosticMessage;
  delete properties.$exception_message;
  const exceptions = properties.$exception_list;
  if (!Array.isArray(exceptions)) {
    return;
  }
  const location = properties.route ?? properties.errorSource ?? "web";
  for (const exception of exceptions) {
    if (!message || exception.value !== message) {
      exception.value = `Unexpected error in ${location}`;
    }
  }
  if (Array.isArray(properties.$exception_values)) {
    properties.$exception_values = exceptions.map((exception) => exception.value);
  }
}
