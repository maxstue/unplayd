const diagnostics = [
  [/^Search refresh did not finish in time$/, "Game search timed out while refreshing results"],
  [/^Chart refresh did not finish in time$/, "Chart refresh timed out"],
  [/^Authentication not ready$/, "Sign-in started before authentication was ready"],
  [
    /^(?:Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk \d+ failed)/,
    "A page module could not be loaded",
  ],
  [
    /^(?:Failed to fetch|fetch failed|NetworkError when attempting to fetch resource|Load failed)/,
    "Network request failed",
  ],
  [
    /^(?:Cannot read properties of null|Cannot read property .* of null)/,
    "Tried to read a property of null",
  ],
  [/^Cannot read properties of undefined/, "Tried to read a property of undefined"],
  [
    /^(?:Maximum call stack size exceeded|too much recursion)/,
    "Call stack exhausted during recursion",
  ],
  [/^(?:Hydration|Minified React error #418\b)/i, "Server and browser rendered different content"],
  [/^Unexpected (?:token|end of JSON input)/, "Could not parse the response or input"],
] as const;

function diagnostic(value: unknown, type: unknown, source: unknown) {
  if (typeof value === "string") {
    const match = diagnostics.find(([pattern]) => pattern.test(value));
    if (match) {
      return match[1];
    }
  }
  if (type === "AbortError") {
    return "Operation cancelled before completion";
  }
  if (type === "TimeoutError") {
    return "Operation exceeded its time limit";
  }
  if (type === "TypeError") {
    return "An operation received an incompatible value";
  }
  if (source === "vue") {
    return "Vue component failed during rendering or interaction";
  }
  if (source === "promise") {
    return "An asynchronous operation failed without a handler";
  }
  if (source === "server") {
    return "Unexpected failure while handling a server request";
  }
  return "Unhandled browser exception";
}

/** Only fixed descriptions leave the app. A cause can contain different private text. */
export function describeExceptions(properties: Record<string, unknown> | undefined) {
  if (!properties) {
    return;
  }
  delete properties.$exception_message;
  const exceptions = properties.$exception_list;
  if (!Array.isArray(exceptions)) {
    return;
  }
  for (const exception of exceptions) {
    exception.value = diagnostic(exception.value, exception.type, properties.errorSource);
  }
  if (Array.isArray(properties.$exception_values)) {
    properties.$exception_values = exceptions.map((exception) => exception.value);
  }
}
