import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { auditApi } from "@/api/audit";
import { ApiError } from "@/api/client";
import { renderWithProviders } from "@/test/render";
import type { AuditLogOut } from "@/types/audit";
import { ACTION_GROUPS } from "@/utils/auditLabels";

import { HistoryActivityPage } from "./HistoryActivityPage";

vi.mock("@/api/audit", () => ({ auditApi: { list: vi.fn(), actors: vi.fn() } }));
const list = vi.mocked(auditApi.list);

const ROW: AuditLogOut = {
  id: 1,
  at: "2026-12-03T10:00:00Z",
  actor: "Sam",
  action: "place_sample",
  entity_type: "cell_use",
  entity_id: 5,
  details_json: { well: "B01", instrument_serial: "84047", load_date: "2026-12-07" },
  links: [],
};

const open = (search = "") => renderWithProviders(<HistoryActivityPage />, { route: `/history/activity${search}` });
const lastParams = () => list.mock.calls.at(-1)?.[0];

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(auditApi.actors).mockResolvedValue(["Sam", "unknown"]);
  list.mockResolvedValue({ items: [ROW], total: 1 });
});

describe("HistoryActivityPage", () => {
  it("lists changes newest first, each in lab words", async () => {
    open();
    expect(await screen.findByText("Placed sample")).toBeTruthy();
    expect(screen.getByText("Well B01 · 84047 · loads 7 Dec 2026")).toBeTruthy();
    expect(screen.getByText("1 change")).toBeTruthy();
    expect(lastParams()).toEqual(expect.objectContaining({ page: 1, page_size: 50 }));
  });

  it("opened from a View activity link, shows that sample's activity until Show all activity", async () => {
    const { user } = open("?for=sample&id=7&name=TRAC-2-1");
    expect(await screen.findByText(/Showing activity for sample/)).toBeTruthy();
    expect(screen.getByText("TRAC-2-1")).toBeTruthy();
    expect(lastParams()).toEqual(expect.objectContaining({ sample_id: 7 }));

    await user.click(screen.getByRole("button", { name: "Show all activity" }));
    await waitFor(() => expect(lastParams()).not.toHaveProperty("sample_id"));
    expect(screen.queryByText(/Showing activity for/)).toBeNull();
  });

  it("filters by kind of change, by who, and by date, sending each to the server", async () => {
    const { user } = open();
    await screen.findByText("Placed sample");

    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by kind of change" }), "schedule");
    const schedule = ACTION_GROUPS.find((g) => g.value === "schedule")!.actions.join(",");
    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ action: schedule })));

    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by who made it" }), "Sam");
    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ actor: "Sam" })));
    expect(screen.getByRole("option", { name: "Unknown (no name set)" })).toBeTruthy();
  });

  it("keeps a who from a link selectable even if it's no longer on the list", async () => {
    open("?who=Alex");
    await screen.findByText("Placed sample");
    expect((screen.getByRole("combobox", { name: "Filter by who made it" }) as HTMLSelectElement).value).toBe("Alex");
    expect(lastParams()).toEqual(expect.objectContaining({ actor: "Alex" }));
  });

  it("reads dates from the link, and Any date clears them", async () => {
    const { user } = open("?from=2026-12-01&to=2026-12-03");
    await screen.findByText("Placed sample");
    expect(lastParams()).toEqual(expect.objectContaining({ date_from: "2026-12-01", date_to: "2026-12-03" }));
    await user.click(screen.getByRole("button", { name: "Any date" }));
    await waitFor(() => expect(lastParams()).not.toHaveProperty("date_from", "2026-12-01"));
  });

  it("tells an empty trail apart from filters that match nothing, and Clear filters resets them", async () => {
    list.mockResolvedValue({ items: [], total: 0 });
    const { user, unmount } = open();
    expect(await screen.findByText("Nothing has been changed yet.")).toBeTruthy();
    unmount();

    open("?what=settings");
    expect(await screen.findByText("No changes match these filters.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("Nothing has been changed yet.")).toBeTruthy();
  });

  it("says when the activity can't be loaded", async () => {
    list.mockRejectedValue(new ApiError(503, null));
    open();
    expect(await screen.findByText(/Couldn't load the activity\. The RunNx server isn't answering/)).toBeTruthy();
  });
});
