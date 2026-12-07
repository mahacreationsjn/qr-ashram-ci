import { SupportTicketForm } from "./ticket-form";

export default function SupportPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-charcoal">Support Tickets</h1>
        <p className="mt-1 text-sm text-slate-500">
          File an internal support request. Tickets are stored as system alerts
          with source{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">
            governance
          </code>{" "}
          and are always recorded in the audit log.
        </p>
      </div>
      <SupportTicketForm />
    </div>
  );
}
