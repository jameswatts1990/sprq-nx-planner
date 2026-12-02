import { OPERATOR_NAME_MAX } from "@/utils/operatorName";
import { tooLongMessage } from "@/utils/textLimit";

/** Why "Loaded by" can't be saved as typed (too long for the audit trail), or null. Blank isn't
 * an error message - Confirm simply stays disabled until a name is typed. */
export function loadedByError(name: string): string | null {
  return tooLongMessage(name, OPERATOR_NAME_MAX);
}

/** Confirm loaded needs a valid time and a name that is neither blank nor too long. */
export function canConfirmLoaded(name: string, timeValid: boolean): boolean {
  return timeValid && name.trim().length > 0 && loadedByError(name) === null;
}
