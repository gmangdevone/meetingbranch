import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NotebookPen } from "lucide-react";
import {
  getGetRegistrationLedgerQueryKey, useAddRegistrationPaymentNote,
  type RegistrationPaymentNote, type RegistrationLedgerResponse,
} from "@workspace/api-client-react";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export function PaymentNotes({ registrationId, notes }: { registrationId: number; notes: RegistrationPaymentNote[] }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const client = useQueryClient();
  const save = useAddRegistrationPaymentNote({ mutation: {
    retry: false,
    onSuccess: (note, { id }) => {
      const queryKey = getGetRegistrationLedgerQueryKey(id);
      client.setQueryData<RegistrationLedgerResponse>(queryKey, current => current?.canManage ? {
        ...current, paymentNotes: [note, ...(current.paymentNotes ?? []).filter(n => n.id !== note.id)],
      } : current);
      void client.invalidateQueries({ queryKey });
      setText("");
      setOpen(false);
    },
  } });

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-bold text-xs uppercase tracking-widest text-muted-foreground">Payment notes</h4>
        {!open && <Button type="button" size="sm" variant="outline" className="rounded-xl" onClick={() => { save.reset(); setOpen(true); }}>
          <NotebookPen className="mr-2 size-4" /> Add note
        </Button>}
      </div>
      {open && <form className="rounded-2xl border p-4 space-y-3" onSubmit={event => {
        event.preventDefault();
        if (text.trim() && !save.isPending) save.mutate({ id: registrationId, data: { text: text.trim() } });
      }}>
        <p className="text-sm text-muted-foreground">Only registration managers can see these notes. Saving a note won’t record a payment or change the balance.</p>
        <Textarea autoFocus aria-label="Payment note" placeholder="Write a payment note…" rows={3} maxLength={1000} value={text} disabled={save.isPending} onChange={event => setText(event.target.value)} />
        {save.isError && <p role="alert" className="text-sm text-destructive">Could not save the note. Please try again.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => { setText(""); setOpen(false); }}>Cancel</Button>
          <Button type="submit" disabled={!text.trim() || save.isPending}>{save.isPending ? "Saving…" : "Save note"}</Button>
        </div>
      </form>}
      {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">Note saved.</p>}
      {notes.map(note => <article key={note.id} className="rounded-xl bg-muted/50 p-3 text-sm [overflow-wrap:anywhere]">
        <p className="whitespace-pre-wrap">{note.text}</p>
        <p className="mt-1 text-xs text-muted-foreground">{note.author} · {new Date(note.createdAt).toLocaleString()}</p>
      </article>)}
    </section>
  );
}
