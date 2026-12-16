import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { cyclesApi } from "@/api/cycles";
import { makeRun } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import { inTimeZone } from "@/test/timeZone";
import { localWallTimeToUtcParts } from "@/utils/calendarDates";
import { getOperatorName, setOperatorName } from "@/utils/operatorName";

import { ConfirmLoadedModal } from "./ConfirmLoadedModal";

vi.mock("@/api/cycles", () => ({ cyclesApi: { updateStatus: vi.fn(), runNameCheck: vi.fn() } }));
const api = vi.mocked(cyclesApi);

const LOAD_DATE = "2026-12-07";

function setup(props: Partial<Parameters<typeof ConfirmLoadedModal>[0]> = {}) {
  const onClose = vi.fn();
  const rendered = renderWithProviders(
    <ConfirmLoadedModal runId={42} loadDate={LOAD_DATE} instrumentLabel="Revio A" runName={null} onClose={onClose} {...props} />,
  );
  return { ...rendered, onClose };
}

const confirm = () => screen.getByRole("button", { name: "Confirm loaded" }) as HTMLButtonElement;
const nameField = () => screen.getByLabelText("Your name") as HTMLInputElement;
const timeField = () => screen.getByLabelText("Revio loaded at") as HTMLInputElement;

beforeEach(() => {
  vi.resetAllMocks();
  api.runNameCheck.mockResolvedValue([]);
  setOperatorName("");
});

describe("ConfirmLoadedModal", () => {
  it("locks the run as the named loader, at the typed local time sent as UTC", async () => {
    setOperatorName("Sam");
    api.updateStatus.mockResolvedValue(makeRun());
    const { user, onClose, queryClient } = setup({ runName: "TRACTION-RUN-1" });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    expect(nameField().value).toBe("Sam");
    await user.clear(timeField());
    await user.type(timeField(), "14:30");
    await user.click(confirm());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const utc = localWallTimeToUtcParts(LOAD_DATE, 14, 30);
    expect(api.updateStatus).toHaveBeenCalledWith(42, {
      status: "running",
      actor: "Sam",
      run_name: "TRACTION-RUN-1",
      start_hour: utc.hour,
      start_minute: utc.minute,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["batch-sheet"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["cycles"] });
  });

  it("needs a name; a browser with none adopts the loader's after confirming", async () => {
    api.updateStatus.mockResolvedValue(makeRun());
    const { user } = setup();
    expect(confirm().disabled).toBe(true);

    await user.type(nameField(), "  Alex  ");
    expect(confirm().disabled).toBe(false);
    await user.click(confirm());

    await waitFor(() => expect(getOperatorName()).toBe("Alex"));
    expect(api.updateStatus).toHaveBeenCalledWith(42, expect.objectContaining({ actor: "Alex" }));
  });

  it("leaves this browser's name alone when a colleague loads at it", async () => {
    setOperatorName("Sam");
    api.updateStatus.mockResolvedValue(makeRun());
    const { user, onClose } = setup();
    await user.clear(nameField());
    await user.type(nameField(), "Alex");
    await user.click(confirm());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getOperatorName()).toBe("Sam");
  });

  it.each(["25:00", "9.30", "noon", ""])("refuses the load time %j", async (typed) => {
    setOperatorName("Sam");
    const { user } = setup();
    await user.clear(timeField());
    if (typed) await user.type(timeField(), typed);
    expect(screen.getByText("Enter a 24-hour time as hh:mm (e.g. 14:30).")).toBeTruthy();
    expect(confirm().disabled).toBe(true);
  });

  it("refuses a name longer than the audit trail keeps", async () => {
    const { user } = setup();
    await user.click(nameField());
    await user.paste("x".repeat(121));
    expect(screen.getByText("Must be 120 characters or fewer (now 121).")).toBeTruthy();
    expect(confirm().disabled).toBe(true);
  });

  it("shows the server's reason and stays open when the run can't be locked", async () => {
    setOperatorName("Sam");
    api.updateStatus.mockRejectedValue(new ApiError(409, {}, "This run is already running."));
    const { user, onClose } = setup();
    await user.click(confirm());
    expect(await screen.findByText("This run is already running.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lists unticked pre-flight items as a reminder, without blocking", () => {
    setOperatorName("Sam");
    setup({ uncheckedPreflight: ["Cells thawed", "Plate spun"] });
    expect(screen.getByText("Pre-flight checklist not finished: Cells thawed, Plate spun.")).toBeTruthy();
    expect(confirm().disabled).toBe(false);
  });

  it("warns when another run already has the Traction run name", async () => {
    setOperatorName("Sam");
    api.runNameCheck.mockResolvedValue([
      { run_id: 7, run_name: "TRACTION-RUN-1", load_date: "2026-11-30", instrument_serial: "84002", instrument_name: null },
    ]);
    const { user } = setup();
    await user.type(screen.getByLabelText("Traction run name (optional)"), "TRACTION-RUN-1");
    expect(await screen.findByText(/Already used by/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Revio 84002, 30 Nov 2026" }).getAttribute("href")).toBe("/history/runs/7");
    expect(api.runNameCheck).toHaveBeenCalledWith("TRACTION-RUN-1", 42);
  });
});

describe("ConfirmLoadedModal in British Summer Time", () => {
  inTimeZone("Europe/London");

  it("sends 14:30 on the lab's clock as 13:30 UTC", async () => {
    setOperatorName("Sam");
    api.updateStatus.mockResolvedValue(makeRun());
    const { user, onClose } = setup({ loadDate: "2026-07-07" });

    await user.clear(timeField());
    await user.type(timeField(), "14:30");
    await user.click(confirm());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.updateStatus).toHaveBeenCalledWith(42, expect.objectContaining({ start_hour: 13, start_minute: 30 }));
  });
});
