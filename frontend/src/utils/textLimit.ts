/** Why a typed value is too long to save, or null when it fits. Measured trimmed, as the backend
 * stores it. Fields show this and block saving instead of a `maxLength` that silently cuts a paste. */
export function tooLongMessage(value: string, max: number): string | null {
  const length = value.trim().length;
  return length > max ? `Must be ${max} characters or fewer (now ${length}).` : null;
}
