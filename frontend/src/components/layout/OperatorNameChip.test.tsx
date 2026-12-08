import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { forgetOperatorName, getOperatorName, getOperatorNames, setOperatorName } from "@/utils/operatorName";

import { OperatorNameChip } from "./OperatorNameChip";

// operatorName keeps the name and the list in module state as well as localStorage: empty both.
function signOutEveryone() {
  act(() => {
    for (const n of getOperatorNames()) forgetOperatorName(n);
    setOperatorName("");
  });
  localStorage.clear();
}

beforeEach(signOutEveryone);

const chip = (name: string | RegExp) => screen.getByRole("button", { name });

describe("OperatorNameChip", () => {
  it("asks for a name in a browser that has none, and signs with it", async () => {
    const user = userEvent.setup();
    render(<OperatorNameChip />);

    await user.click(chip("Set your name"));
    const dialog = screen.getByRole("dialog", { name: "Your name" });
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    await user.type(within(dialog).getByLabelText("Name"), "  Jo Bloggs ");
    await user.click(save);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(chip("Your name: Jo Bloggs")).toBeTruthy();
    expect(getOperatorName()).toBe("Jo Bloggs");
  });

  it("lists this browser's names in order, marks the current one, and switches person", async () => {
    act(() => {
      setOperatorName("sam");
      setOperatorName("Alex");
    });
    const user = userEvent.setup();
    render(<OperatorNameChip />);

    await user.click(chip("Your name: Alex"));
    const rows = screen.getAllByRole("button", { name: /^(Alex|sam)$/ });
    expect(rows.map((b) => b.textContent)).toEqual(["Alex", "sam"]);
    expect(rows[0].getAttribute("aria-current")).toBe("true");

    await user.click(rows[1]);
    expect(chip("Your name: sam")).toBeTruthy();
    expect(document.activeElement).toBe(chip("Your name: sam"));
    expect(screen.queryByText("Who's using this computer?")).toBeNull();
  });

  it("removes a name from the list, keeping focus in the menu", async () => {
    act(() => {
      setOperatorName("Sam");
      setOperatorName("Alex");
    });
    const user = userEvent.setup();
    render(<OperatorNameChip />);

    await user.click(chip("Your name: Alex"));
    await user.click(screen.getByRole("button", { name: "Remove Sam from this computer" }));
    expect(screen.queryByRole("button", { name: "Sam" })).toBeNull();
    expect(getOperatorNames()).toEqual(["Alex"]);
    expect(screen.getByText("Who's using this computer?")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Alex" }));
  });

  it("signs out, leaving the name on the list", async () => {
    act(() => setOperatorName("Alex"));
    const user = userEvent.setup();
    render(<OperatorNameChip />);

    await user.click(chip("Your name: Alex"));
    await user.click(screen.getByRole("button", { name: /Sign out/ }));
    expect(chip("Set your name")).toBeTruthy();
    expect(getOperatorNames()).toEqual(["Alex"]);
  });

  it("adds someone else from the menu", async () => {
    act(() => setOperatorName("Alex"));
    const user = userEvent.setup();
    render(<OperatorNameChip />);

    await user.click(chip("Your name: Alex"));
    await user.click(screen.getByRole("button", { name: /Someone else…/ }));
    await user.type(screen.getByLabelText("Name"), "Kim{Enter}");
    expect(chip("Your name: Kim")).toBeTruthy();
  });

  it("closes the menu on Escape, back on the chip, and on a click outside", async () => {
    act(() => setOperatorName("Alex"));
    const user = userEvent.setup();
    render(
      <>
        <OperatorNameChip />
        <p>elsewhere</p>
      </>,
    );

    await user.click(chip("Your name: Alex"));
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Who's using this computer?")).toBeNull();
    expect(document.activeElement).toBe(chip("Your name: Alex"));

    await user.click(chip("Your name: Alex"));
    await user.click(screen.getByText("elsewhere"));
    expect(screen.queryByText("Who's using this computer?")).toBeNull();
  });
});
