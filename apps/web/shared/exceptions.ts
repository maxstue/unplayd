/**
 * Removes the messages of reported exceptions, which can quote user input. Type and stack trace
 * stay and identify the error; server logs find the rest by request and trace ID.
 *
 * @param properties - Properties of a PostHog event, changed in place.
 */
export function removeExceptionMessages(properties: Record<string, unknown> | undefined) {
  const exceptions = properties?.$exception_list;
  if (!Array.isArray(exceptions)) {
    return;
  }
  for (const exception of exceptions) {
    // PostHog needs a value, so the type stands in for the message.
    exception.value = exception.type ?? "Error";
  }
  delete properties!.$exception_message;
}
