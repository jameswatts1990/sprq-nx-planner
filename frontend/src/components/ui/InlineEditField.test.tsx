import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";

import { InlineEditField } from "./InlineEditField";

const field = () => screen.getByRole("textbox", { name: "Case number" }) as HTMLInputElement;
const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

function setup(props: Partial<Parameters<typeof InlineEditField>[0]> = {}) {
  const user = userEvent.setup();
  const onSave = props.onSave ?? vi.fn().mockResolvedValue(undefined);
  render(<InlineEditField label="Case number" value="CS-1" onSave={onSave} {...props} />);
  return { user, onSave };
}

describe("InlineEditField", () => {
  it("edits in place: Enter saves the trimmed value and closes the editor", async () => {
    const { user, onSave } = setup();
    expect(screen.getByText("CS-1")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Edit case number" }));
    await user.clear(field());
    await user.type(field(), "  CS-2  {Enter}");

    expect(onSave).toHaveBeenCalledWith("CS-2");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("won't save an unchanged or blank value unless blanks are allowed", async () => {
    const { user, onSave } = setup();
    await user.click(screen.getByRole("button", { name: "Edit case number" }));
    expect(saveButton().disabled).toBe(true); // unchanged
    await user.clear(field());
    expect(saveButton().disabled).toBe(true); // blank
    await user.keyboard("{Enter}");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("can clear the value when allowEmpty is set", async () => {
    const { user, onSave } = setup({ allowEmpty: true });
    await user.click(screen.getByRole("button", { name: "Edit case number" }));
    await user.clear(field());
    await user.click(saveButton());
    expect(onSave).toHaveBeenCalledWith("");
  });

  it("shows a validation message and blocks saving", async () => {
    const { user } = setup({ validate: (d) => (d.startsWith("CS-") ? null : "Starts with CS-.") });
    await user.click(screen.getByRole("button", { name: "Edit case number" }));
    await user.clear(field());
    await user.type(field(), "42");
    expect(screen.getByText("Starts with CS-.")).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it("keeps the editor open with the server's reason when the save fails", async () => {
    const onSave = vi.fn().mockRejectedValue(new ApiError(409, {}, "That case number is already used."));
    const { user } = setup({ onSave });
    await user.click(screen.getByRole("button", { name: "Edit case number" }));
    await user.type(field(), "9{Enter}");
    expect(await screen.findByText("That case number is already used.")).toBeTruthy();
    expect(field().value).toBe("CS-19");
  });

  it("Escape cancels without saving; an empty value starts from the suggestion", async () => {
    const { user, onSave } = setup({ value: null, emptyText: "Not set", suggestion: "Sam" });
    expect(screen.getByText("Not set")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit case number" }));
    expect(field().value).toBe("Sam");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });
});
