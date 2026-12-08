import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { settingsApi } from "@/api/settings";
import { renderWithProviders } from "@/test/render";

import { SettingsPage } from "./SettingsPage";

// The page's own job is the sidebar: which panel shows, search, and the developer-tools reveal.
// Each panel is replaced by a stub naming it (the panels have their own tests).
vi.mock("@/api/settings", () => ({ settingsApi: { getFeatures: vi.fn() } }));
vi.mock("./SampleDefaultsPanel", () => ({ SampleDefaultsPanel: () => <p>panel: sample defaults</p> }));
vi.mock("./SchedulingPanel", () => ({ SchedulingPanel: () => <p>panel: scheduling</p> }));
vi.mock("./MovieSchedulingPanel", () => ({ MovieSchedulingPanel: () => <p>panel: movie</p> }));
vi.mock("./CreditEmailPanel", () => ({ CreditEmailPanel: () => <p>panel: email</p> }));
vi.mock("./IssueReportPanel", () => ({ IssueReportPanel: () => <p>panel: issue report</p> }));
vi.mock("./QcSettingsPanel", () => ({ QcSettingsPanel: () => <p>panel: qc</p> }));
vi.mock("./FactsPanel", () => ({ FactsPanel: () => <p>panel: facts</p> }));
vi.mock("./DeveloperTools", () => ({ DeveloperTools: () => <p>panel: developer tools</p> }));

const getFeatures = vi.mocked(settingsApi.getFeatures);
const nav = () => screen.getByRole("navigation", { name: "Settings sections" });
const section = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.resetAllMocks();
  getFeatures.mockResolvedValue({ dev_tools: false });
});

describe("SettingsPage", () => {
  it("opens on Sample defaults and switches panel from the sidebar", async () => {
    const { user } = renderWithProviders(<SettingsPage />);
    expect(screen.getByText("panel: sample defaults")).toBeTruthy();
    expect(section("Sample defaults").getAttribute("aria-current")).toBe("true");

    await user.click(section("QC & credits"));
    expect(screen.getByText("panel: qc")).toBeTruthy();
    expect(section("QC & credits").getAttribute("aria-current")).toBe("true");
  });

  it("opens the panel named in ?section=", () => {
    renderWithProviders(<SettingsPage />, { route: "/settings?section=issue-report" });
    expect(screen.getByText("panel: issue report")).toBeTruthy();
  });

  it("falls back to the first panel for an unknown or hidden ?section=", () => {
    renderWithProviders(<SettingsPage />, { route: "/settings?section=developer" });
    expect(screen.getByText("panel: sample defaults")).toBeTruthy();
  });

  it("searches titles and keywords, and says when nothing matches", async () => {
    const { user } = renderWithProviders(<SettingsPage />);
    const search = screen.getByRole("searchbox", { name: "Search settings" });

    await user.type(search, "carousel");
    expect(nav().textContent).toBe("Movie scheduling");
    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText("No settings match “zzz”.")).toBeTruthy();
  });

  it("has no developer-tools reveal unless the deployment enables it", async () => {
    renderWithProviders(<SettingsPage />);
    await waitFor(() => expect(getFeatures).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Show developer tools" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Developer tools" })).toBeNull();
  });

  it("with dev tools enabled, the reveal adds the section, and hiding it while open goes back to the first panel", async () => {
    getFeatures.mockResolvedValue({ dev_tools: true });
    const { user } = renderWithProviders(<SettingsPage />);

    await user.click(await screen.findByRole("button", { name: "Show developer tools" }));
    await user.click(section("Developer tools"));
    expect(screen.getByText("panel: developer tools")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Hide developer tools" }));
    expect(screen.queryByRole("button", { name: "Developer tools" })).toBeNull();
    expect(screen.getByText("panel: sample defaults")).toBeTruthy();
  });
});
