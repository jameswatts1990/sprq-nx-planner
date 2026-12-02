/** Why a typed value is too long to save, or null when it fits. Measured trimmed, as the backend
 * stores it. Fields show this and block saving instead of a `maxLength` that silently cuts a paste. */
export function tooLongMessage(value: string, max: number): string | null {
  const length = value.trim().length;
  return length > max ? `Must be ${max} characters or fewer (now ${length}).` : null;
}

/** tooLongMessage for an optional form field that may carry a limit - null when there's no field,
 * no limit, or it fits. ConfirmModal uses it for its input and textarea. */
export function fieldTooLongMessage(field: { value: string; maxLength?: number } | undefined): string | null {
  return field?.maxLength != null ? tooLongMessage(field.value, field.maxLength) : null;
}
