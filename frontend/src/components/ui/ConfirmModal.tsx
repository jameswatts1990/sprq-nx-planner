import { type ReactNode, useId } from "react";

import { Button } from "./Button";
import { Modal, ModalActions } from "./Modal";
import { tooLongMessage } from "@/utils/textLimit";

import { Note } from "./Note";
import styles from "./ConfirmModal.module.css";

export interface ConfirmModalTextareaProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** The server's limit for this field: over it, the field says so and Confirm is disabled. */
  maxLength?: number;
}

export interface ConfirmModalInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** The server's limit for this field: over it, the field says so and Confirm is disabled. */
  maxLength?: number;
}

export interface ConfirmModalProps {
  title: ReactNode;
  /** Explanatory copy above the (optional) textarea/input - a helper paragraph and/or a Note. */
  children?: ReactNode;
  /** Optional single-line labeled input (e.g. a short name/code field); omitted for
   * warning-only confirms. Distinct from `textarea` below, which is multi-line. */
  input?: ConfirmModalInputProps;
  /** Optional labeled textarea (e.g. a reason/notes field); omitted for warning-only confirms. */
  textarea?: ConfirmModalTextareaProps;
  confirmLabel: string;
  /** The dismiss button's label. Override when the action itself is a "Cancel …" (e.g. "Keep run"
   * beside "Cancel run"), so the two buttons can't be mistaken for each other. */
  cancelLabel?: string;
  /** "danger" for an irreversible discard/delete/clear, so it reads as destructive (red) rather
   * than the everyday magenta primary action. Reversible actions stay "primary". */
  confirmVariant?: "primary" | "danger";
  pendingLabel: string;
  pending: boolean;
  /** Disable the confirm button without showing the pending label - e.g. while a required
   * field is empty/invalid. Distinct from `pending`, which means a request is in flight. */
  confirmDisabled?: boolean;
  /** Pre-resolved error message (caller does its own ApiError check, matching the rest of the app). */
  error?: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Shared shell for the "explain, optionally collect a note, confirm/cancel" dialogs used
 * for cell/use QC actions (Stop, Undo stop, Mark Failed, Undo) - these had grown into
 * near-identical copies of the same Modal/ModalActions markup. Callers keep their own
 * state (and mount/unmount to get a fresh textarea each open); this only owns the shared
 * presentation. */
export function ConfirmModal({
  title,
  children,
  input,
  textarea,
  confirmLabel,
  cancelLabel = "Cancel",
  confirmVariant = "primary",
  pendingLabel,
  pending,
  confirmDisabled,
  error,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  const fieldId = useId();
  const inputTooLong = input?.maxLength != null ? tooLongMessage(input.value, input.maxLength) : null;
  const textareaTooLong = textarea?.maxLength != null ? tooLongMessage(textarea.value, textarea.maxLength) : null;
  return (
    <Modal onClose={pending ? () => {} : onCancel} title={title}>
      {children}

      {input && (
        <div className={styles.field}>
          <label className="fieldLabel" htmlFor={`${fieldId}-input`}>
            {input.label}
          </label>
          <input
            id={`${fieldId}-input`}
            type="text"
            value={input.value}
            onChange={(e) => input.onChange(e.target.value)}
            placeholder={input.placeholder}
            className={inputTooLong ? styles.invalid : undefined}
            aria-invalid={inputTooLong != null}
          />
          {inputTooLong && <span className={styles.hint}>{inputTooLong}</span>}
        </div>
      )}

      {textarea && (
        <div className={styles.field}>
          <label className="fieldLabel" htmlFor={`${fieldId}-textarea`}>
            {textarea.label}
          </label>
          <textarea
            id={`${fieldId}-textarea`}
            value={textarea.value}
            onChange={(e) => textarea.onChange(e.target.value)}
            placeholder={textarea.placeholder}
            className={textareaTooLong ? styles.invalid : undefined}
            aria-invalid={textareaTooLong != null}
          />
          {textareaTooLong && <span className={styles.hint}>{textareaTooLong}</span>}
        </div>
      )}

      {error != null && (
        <Note tone="bad" icon="!">
          {error}
        </Note>
      )}

      <ModalActions>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          {cancelLabel}
        </Button>
        <Button variant={confirmVariant} onClick={onConfirm} disabled={pending || confirmDisabled || inputTooLong != null || textareaTooLong != null}>
          {pending ? pendingLabel : confirmLabel}
        </Button>
      </ModalActions>
    </Modal>
  );
}
