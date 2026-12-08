import { useQuery } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import { samplesApi } from "@/api/samples";
import { renderWithProviders } from "@/test/render";
import type { SampleOut } from "@/types/sample";

import { SampleNoteControls, SampleNoteField, useNoteRows } from "./SampleNotes";

vi.mock("@/api/samples", () => ({ samplesApi: { updateNotes: vi.fn() } }));
const api = vi.mocked(samplesApi);

const savedAs = (notes: string | null) => ({ id: 7, notes }) as SampleOut;
const editor = () => screen.getByRole("textbox", { name: "Sample note" }) as HTMLTextAreaElement;

beforeEach(() => vi.resetAllMocks());

describe("SampleNoteField", () => {
  it("shows the note, or No note, with a ✎ to edit it in place", async () => {
    const { user, rerender } = renderWithProviders(<SampleNoteField sampleId={7} notes={null} />);
    expect(screen.getByText("No note")).toBeTruthy();
    rerender(<SampleNoteField sampleId={7} notes="low yield" />);
    expect(screen.getByText("low yield")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "✎ Edit note" }));
    expect(editor().value).toBe("low yield");
    expect(document.activeElement).toBe(editor());
    expect((screen.getByRole("button", { name: "Save note" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Ctrl+Enter saves; the editor closes only once the lists showing the note have refetched", async () => {
    let finishRefetch: (v: unknown[]) => void = () => {};
    const samplesList = vi.fn().mockResolvedValueOnce([]).mockImplementation(() => new Promise((r) => (finishRefetch = r)));
    function SamplesList() {
      useQuery({ queryKey: ["samples"], queryFn: samplesList });
      return null;
    }
    api.updateNotes.mockResolvedValue(savedAs("low yield, re-run"));
    const { user } = renderWithProviders(
      <>
        <SamplesList />
        <SampleNoteField sampleId={7} notes="low yield" />
      </>,
    );
    await waitFor(() => expect(samplesList).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "✎ Edit note" }));
    await user.type(editor(), ", re-run{Control>}{Enter}{/Control}", { initialSelectionStart: "low yield".length });

    await waitFor(() => expect(samplesList).toHaveBeenCalledTimes(2));
    expect(api.updateNotes).toHaveBeenCalledWith(7, "low yield, re-run");
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();

    act(() => finishRefetch([]));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
  });

  it("Escape cancels without saving", async () => {
    const { user } = renderWithProviders(<SampleNoteField sampleId={7} notes="low yield" />);
    await user.click(screen.getByRole("button", { name: "✎ Edit note" }));
    await user.type(editor(), " more");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(api.updateNotes).not.toHaveBeenCalled();
  });

  it("keeps the text and shows why when the save fails", async () => {
    api.updateNotes.mockRejectedValue(new ApiError(0, null));
    const { user } = renderWithProviders(<SampleNoteField sampleId={7} notes={null} />);
    await user.click(screen.getByRole("button", { name: "✎ Add note" }));
    await user.type(editor(), "check barcodes");
    await user.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByText(/Couldn't save the note\. RunNx couldn't reach its server/)).toBeTruthy();
    expect(editor().value).toBe("check barcodes");
  });
});

describe("SampleNoteControls", () => {
  const closed = { open: false, editing: false };

  it("shows a chip previewing the note, and a ✎", async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const onEdit = vi.fn();
    render(<SampleNoteControls notes="low yield" state={closed} onToggle={onToggle} onEdit={onEdit} />);
    await user.click(screen.getByRole("button", { name: "Show note: low yield" }));
    await user.click(screen.getByRole("button", { name: "Edit note" }));
    expect(onToggle).toHaveBeenCalledOnce();
    expect(onEdit).toHaveBeenCalledOnce();
  });

  it("reads Hide note while open", () => {
    render(<SampleNoteControls notes="low yield" state={{ open: true, editing: false }} onToggle={() => {}} onEdit={() => {}} />);
    expect(screen.getByRole("button", { name: "Hide note" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("with no note, offers Add note only where allowed", () => {
    const { rerender, container } = render(<SampleNoteControls notes={null} state={closed} onToggle={() => {}} onEdit={() => {}} />);
    expect(container.textContent).toBe("");
    rerender(<SampleNoteControls notes={null} state={closed} onToggle={() => {}} onEdit={() => {}} allowAdd />);
    // Its ✎ is aria-hidden, so the button's name is just "Add note".
    expect(screen.getByRole("button", { name: "Add note" })).toBeTruthy();
  });
});

describe("useNoteRows", () => {
  it("tracks each row: the chip opens and closes it, ✎ edits, and saving shows or closes it", () => {
    const { result } = renderHook(() => useNoteRows());
    expect(result.current.stateOf(1)).toEqual({ open: false, editing: false });

    act(() => result.current.toggle(1));
    expect(result.current.stateOf(1)).toEqual({ open: true, editing: false });
    expect(result.current.stateOf(2)).toEqual({ open: false, editing: false });

    act(() => result.current.edit(1));
    expect(result.current.stateOf(1)).toEqual({ open: true, editing: true });
    act(() => result.current.done(1)); // cancel: back to how it was
    expect(result.current.stateOf(1)).toEqual({ open: true, editing: false });

    act(() => result.current.edit(1));
    act(() => result.current.done(1, null)); // saved blank: the row closes
    expect(result.current.stateOf(1)).toEqual({ open: false, editing: false });

    act(() => result.current.edit(2));
    act(() => result.current.done(2, "new note")); // saved: the note shows
    expect(result.current.stateOf(2)).toEqual({ open: true, editing: false });

    act(() => result.current.edit(2));
    act(() => result.current.toggle(2)); // the chip while editing closes the row
    expect(result.current.stateOf(2)).toEqual({ open: false, editing: false });
  });
});
