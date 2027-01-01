const key = "unplayd-consent-v1";
export type Consent = { diagnostics: boolean; statistics: boolean };

function readConsent(): Consent | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof value?.diagnostics === "boolean" && typeof value.statistics === "boolean") {
      return { diagnostics: value.diagnostics, statistics: value.statistics };
    }
  } catch {
    // Unavailable storage or an invalid preference means no consent.
  }
  return null;
}

export function useConsent() {
  const consent = useState<Consent | null>("consent", () => null);
  function save(value: Consent) {
    consent.value = value;
    try {
      localStorage.setItem(key, JSON.stringify({ ...value, decidedAt: new Date().toISOString() }));
    } catch {
      // The choice still applies to this page.
    }
  }
  function restore() {
    consent.value = readConsent();
  }
  return { consent, save, restore };
}
