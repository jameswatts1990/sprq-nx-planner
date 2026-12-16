import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { adminApi } from "@/api/admin";
import { ApiError } from "@/api/client";
import { renderWithProviders } from "@/test/render";
import type { MlwhStatus } from "@/types/admin";

import { MlwhStatusCard } from "./MlwhStatusCard";

vi.mock("@/api/admin", () => ({ adminApi: { mlwhStatus: vi.fn() } }));
const mlwhStatus = vi.mocked(adminApi.mlwhStatus);

function status(overrides: Partial<MlwhStatus> = {}): MlwhStatus {
  return {
    configured: true,
    ok: true,
    target: "runnx_ro@mlwh:3306/mlwarehouse",
    elapsed_ms: 42,
    server_version: "8.4.7",
    tables: [
      { name: "pac_bio_run_well_metrics", approx_rows: 12345 },
      { name: "pac_bio_product_metrics", approx_rows: null },
    ],
    error: null,
    ...overrides,
  };
}

// The card's light, not the toast region (both are role="status" live regions).
const light = () => screen.getAllByRole("status").find((el) => el.hasAttribute("data-state"))!;

beforeEach(() => vi.resetAllMocks());

describe("MlwhStatusCard", () => {
  it("checks once when shown and lists the tables the login can see", async () => {
    mlwhStatus.mockResolvedValue(status());
    renderWithProviders(<MlwhStatusCard />);
    await waitFor(() => expect(light().textContent).toBe("Connected"));
    expect(screen.getByText("runnx_ro@mlwh:3306/mlwarehouse · MySQL 8.4.7 · 42 ms · 2 tables")).toBeTruthy();
    expect(screen.getByText(`~${(12345).toLocaleString()} rows`)).toBeTruthy();
    expect(mlwhStatus).toHaveBeenCalledOnce();
  });

  it("explains a deployment with no MLWH connection", async () => {
    mlwhStatus.mockResolvedValue(status({ configured: false, ok: false, target: null, tables: [] }));
    renderWithProviders(<MlwhStatusCard />);
    await waitFor(() => expect(light().textContent).toBe("Not configured"));
    expect(screen.getByText(/No MLWH connection is configured for this deployment/)).toBeTruthy();
  });

  it("shows the connection error, and a login that sees no tables", async () => {
    mlwhStatus.mockResolvedValueOnce(status({ ok: false, error: "Access denied", tables: [] }));
    const { user } = renderWithProviders(<MlwhStatusCard />);
    await waitFor(() => expect(light().textContent).toBe("Can't connect"));
    expect(screen.getByText(/Access denied/)).toBeTruthy();

    mlwhStatus.mockResolvedValueOnce(status({ tables: [] }));
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(light().textContent).toBe("No tables visible"));
    expect(screen.getByText(/this login can't see any tables in that database/)).toBeTruthy();
    expect(mlwhStatus).toHaveBeenCalledTimes(2);
  });

  it("says when the check itself failed", async () => {
    mlwhStatus.mockRejectedValue(new ApiError(502, null));
    renderWithProviders(<MlwhStatusCard />);
    await waitFor(() => expect(light().textContent).toBe("Can't connect"));
    expect(screen.getByText(/Couldn't run the MLWH check\. The RunNx server isn't answering/)).toBeTruthy();
  });

  it("drops the connection details old versions kept in this browser", async () => {
    localStorage.setItem("runnx.mlwh.connection", '{"host":"mlwh"}');
    vi.resetModules();
    await import("./MlwhStatusCard");
    expect(localStorage.getItem("runnx.mlwh.connection")).toBeNull();
  });
});
