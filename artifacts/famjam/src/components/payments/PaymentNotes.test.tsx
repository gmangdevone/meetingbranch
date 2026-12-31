import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LedgerHistory } from "./LedgerPanel";

afterEach(() => { vi.unstubAllGlobals(); });

it("keeps a failed draft, then shows the saved note separately from payments", async () => {
  const note = { id: 15, text: "Call next week", author: "Organizer", createdAt: new Date().toISOString() };
  let attempts = 0;
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (String(url).endsWith("/registrations/3/payment-notes") && init.method === "POST") {
      expect(JSON.parse(init.body)).toEqual({ text: note.text });
      if (++attempts === 1) return Response.json({}, { status: 500 });
      return Response.json(note, { status: 201 });
    }
    return Response.json({ ledger: { contributions: [], chargeCents: 500, confirmedCents: 0, balanceCents: 500 },
      canManage: true, paymentNotes: attempts === 2 ? [note] : [], entries: [], pendingSubmissions: [] });
  }));
  render(<QueryClientProvider client={new QueryClient()}><LedgerHistory registrationId={3} reunionId={2} /></QueryClientProvider>);
  fireEvent.click(await screen.findByText("Add note"));
  expect(screen.getByText("Save note")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Payment note"), { target: { value: note.text } });
  fireEvent.click(screen.getByText("Save note"));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Payment note")).toHaveValue(note.text);
  fireEvent.click(screen.getByText("Save note"));
  await screen.findByText("Note saved.");
  expect(screen.getByText(note.text)).toBeInTheDocument();
  expect(screen.getByText("No confirmed payments yet.")).toBeInTheDocument();
});
