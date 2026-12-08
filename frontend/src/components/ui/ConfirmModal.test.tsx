import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ConfirmModal, type ConfirmModalProps } from "./ConfirmModal";

// ConfirmModal needs no providers: plain render. A small host keeps the textarea's state, as callers do.
function WithReason(props: Partial<ConfirmModalProps> & { maxLength?: number }) {
  const [reason, setReason] = useState("");
  return (
    <ConfirmModal
      title="Stop cell?"
      confirmLabel="Stop cell"
      pendingLabel="Stopping…"
      pending={false}
      onCancel={() => {}}
      onConfirm={() => {}}
      textarea={{ label: "Reason", value: reason, onChange: setReason, maxLength: props.maxLength }}
      {...props}
    />
  );
}

const confirm = (name = "Stop cell") => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("ConfirmModal", () => {
  it("confirms and cancels through its buttons, named by the dialog title", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<WithReason onConfirm={onConfirm} onCancel={onCancel} />);

    expect(screen.getByRole("dialog", { name: "Stop cell?" })).toBeTruthy();
    await user.click(confirm());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("blocks Confirm while the reason is over the server's limit, and says by how much", async () => {
    const user = userEvent.setup();
    render(<WithReason maxLength={10} />);
    const reason = screen.getByLabelText("Reason");

    await user.type(reason, "  short  ");
    expect(confirm().disabled).toBe(false); // measured trimmed, as the server stores it

    await user.type(reason, "and now far too long");
    expect(screen.getByText(/Must be 10 characters or fewer \(now \d+\)\./)).toBeTruthy();
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(confirm().disabled).toBe(true);
  });

  it("while pending, shows the pending label and can't be confirmed, cancelled or closed with Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<WithReason pending onCancel={onCancel} />);

    expect(confirm("Stopping…").disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("closes with Escape when idle", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<WithReason onCancel={onCancel} />);
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("shows the caller's error, and honours confirmDisabled", () => {
    render(<WithReason error="Couldn't stop the cell." confirmDisabled cancelLabel="Keep cell" />);
    expect(screen.getByText("Couldn't stop the cell.")).toBeTruthy();
    expect(confirm().disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Keep cell" })).toBeTruthy();
  });
});
