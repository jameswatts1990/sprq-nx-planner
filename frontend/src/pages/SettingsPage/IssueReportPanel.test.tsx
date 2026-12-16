import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { settingsApi } from "@/api/settings";
import { renderWithProviders } from "@/test/render";

import { IssueReportPanel } from "./IssueReportPanel";

vi.mock("@/api/settings", () => ({ settingsApi: { getIssueReport: vi.fn(), updateIssueReport: vi.fn() } }));
const api = vi.mocked(settingsApi);

const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

beforeEach(() => vi.resetAllMocks());

describe("IssueReportPanel", () => {
  it("lists the values not set yet, which leave their report columns blank", async () => {
    api.getIssueReport.mockResolvedValue({ team: "Long Read", equipment_owner: "", manager: "" });
    renderWithProviders(<IssueReportPanel />);
    expect(await screen.findByText(/Not set: Equipment owner, Manager — those columns are left blank/)).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Team" }) as HTMLInputElement).value).toBe("Long Read");
    expect(save().disabled).toBe(true);
  });

  it("saves a change and hides the Not set note while editing", async () => {
    api.getIssueReport.mockResolvedValue({ team: "Long Read", equipment_owner: "", manager: "" });
    api.updateIssueReport.mockResolvedValue({ team: "Long Read", equipment_owner: "Sequencing Ops", manager: "" });
    const { user, queryClient } = renderWithProviders(<IssueReportPanel />);

    await user.type(await screen.findByRole("textbox", { name: "Equipment owner" }), "Sequencing Ops");
    expect(screen.queryByText(/Not set:/)).toBeNull();
    await user.click(save());

    await waitFor(() =>
      expect(queryClient.getQueryData(["issue-report-settings"])).toEqual({
        team: "Long Read",
        equipment_owner: "Sequencing Ops",
        manager: "",
      }),
    );
    expect(api.updateIssueReport).toHaveBeenCalledWith({ team: "Long Read", equipment_owner: "Sequencing Ops", manager: "" });
    expect(await screen.findByText(/Not set: Manager/)).toBeTruthy();
  });

  it("doesn't count spaces alone as a change", async () => {
    api.getIssueReport.mockResolvedValue({ team: "Long Read", equipment_owner: "", manager: "" });
    const { user } = renderWithProviders(<IssueReportPanel />);
    await user.type(await screen.findByRole("textbox", { name: "Manager" }), "   ");
    expect(save().disabled).toBe(true);
  });

  it("shows load and save failures", async () => {
    api.getIssueReport.mockRejectedValueOnce(new ApiError(500, {}));
    renderWithProviders(<IssueReportPanel />);
    expect(await screen.findByText(/Couldn't load the issue-report settings\. The server hit a problem/)).toBeTruthy();
  });

  it("shows why a save was refused", async () => {
    api.getIssueReport.mockResolvedValue({ team: "", equipment_owner: "", manager: "" });
    api.updateIssueReport.mockRejectedValue(new ApiError(422, { detail: [{ loc: ["body", "team"], msg: "too long" }] }));
    const { user } = renderWithProviders(<IssueReportPanel />);
    await user.type(await screen.findByRole("textbox", { name: "Team" }), "x");
    await user.click(save());
    expect(await screen.findByText("Couldn't save the issue-report settings. Not accepted — team: too long.")).toBeTruthy();
  });
});
