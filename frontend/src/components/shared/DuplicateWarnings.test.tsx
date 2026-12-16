import { screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { creditApi } from "@/api/credit";
import { renderWithProviders } from "@/test/render";

import { CaseNumberWarning } from "./DuplicateWarnings";

vi.mock("@/api/credit", () => ({ creditApi: { caseNumberCheck: vi.fn() } }));
const check = vi.mocked(creditApi.caseNumberCheck);

/** A case number box with the warning under it, as the case forms use it. */
function CaseNumberBox() {
  const [value, setValue] = useState("");
  return (
    <>
      <input aria-label="Case number" value={value} onChange={(e) => setValue(e.target.value)} />
      <CaseNumberWarning number={value} caseId={5} />
    </>
  );
}

beforeEach(() => vi.resetAllMocks());

describe("CaseNumberWarning", () => {
  it("looks the number up once typing pauses, not per keystroke, leaving out the case itself", async () => {
    check.mockResolvedValue([]);
    const { user } = renderWithProviders(<CaseNumberBox />);
    await user.type(screen.getByLabelText("Case number"), " CS-1 ");
    await waitFor(() => expect(check).toHaveBeenCalled());
    expect(check).toHaveBeenCalledOnce();
    expect(check).toHaveBeenCalledWith("CS-1", { cellId: undefined, caseId: 5 });
  });

  it("names where the number is already used: cells as links, cases by summary", async () => {
    check.mockResolvedValue([
      { kind: "cell", id: 3, label: "C-0003" },
      { kind: "case", id: 9, label: "Tray damaged" },
    ]);
    const { user } = renderWithProviders(<CaseNumberBox />);
    await user.type(screen.getByLabelText("Case number"), "CS-1");

    expect(await screen.findByRole("link", { name: "cell C-0003" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "cell C-0003" }).getAttribute("href")).toBe("/cells/3");
    expect(screen.getByText(/the case “Tray damaged”/)).toBeTruthy();
  });

  it("drops a warning as soon as the number changes, so it never sits under a different number", async () => {
    check.mockImplementation(async (n) => (n === "CS-1" ? [{ kind: "cell", id: 3, label: "C-0003" }] : []));
    const { user } = renderWithProviders(<CaseNumberBox />);
    await user.type(screen.getByLabelText("Case number"), "CS-1");
    await screen.findByRole("link", { name: "cell C-0003" });

    await user.type(screen.getByLabelText("Case number"), "2");
    expect(screen.queryByRole("link", { name: "cell C-0003" })).toBeNull();
    await waitFor(() => expect(check).toHaveBeenCalledWith("CS-12", expect.anything()));
    expect(screen.queryByText(/Already on/)).toBeNull();
  });

  it("doesn't look up a blank number", async () => {
    const { user } = renderWithProviders(<CaseNumberBox />);
    await user.type(screen.getByLabelText("Case number"), "   ");
    await new Promise((r) => setTimeout(r, 400));
    expect(check).not.toHaveBeenCalled();
  });
});
