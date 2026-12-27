import { useCallback, useEffect, useState } from "react";
import { api, messageOf, rupees, send, words } from "../api";
import { readEvents } from "../hooks/useStream";
import {
  Contact,
  ISSUE_LABELS,
  IssueType,
  Order,
  SupportTicket,
} from "../types";
import { AlertIcon, CheckIcon, ClockIcon } from "../components/Icons";

const FINAL = ["DELIVERED", "CANCELLED"];

const STATUS_DISPLAY: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

function OrderCard({
  initial,
  onCartChanged,
  onOpenRestaurant,
}: {
  initial: Order;
  onCartChanged: () => void;
  onOpenRestaurant: (restaurantId: string) => void;
}) {
  const [order, setOrder] = useState(initial);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [contact, setContact] = useState<Contact | null>(null);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [issueType, setIssueType] = useState<IssueType>("not_received");
  const [reason, setReason] = useState("");
  const [helpBusy, setHelpBusy] = useState(false);
  const [helpMsg, setHelpMsg] = useState("");
  const [helpErr, setHelpErr] = useState("");

  const live = !FINAL.includes(order.status);
  const canReportMissing =
    order.status === "DELIVERED" || order.status === "OUT_FOR_DELIVERY";
  const canRequestRefund = order.status === "DELIVERED";

  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    let retry = 0;
    async function watch() {
      try {
        const response = await send(
          "GET",
          `orders/${initial.order_id}/events`,
          undefined,
          controller.signal,
        );
        await readEvents(response, (_, data) => setOrder(data));
      } catch {
        /* reconnect below */
      }
      if (!controller.signal.aborted) retry = window.setTimeout(watch, 5000);
    }
    watch();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [initial.order_id, live]);

  async function cancel() {
    setCancelling(true);
    setError("");
    try {
      setOrder(await api<Order>("POST", `orders/${order.order_id}/cancel`));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setCancelling(false);
    }
  }

  async function reorder() {
    setReordering(true);
    setError("");
    setNote("");
    try {
      for (const item of order.items) {
        await api("POST", "cart/items", {
          dish_id: item.dish_id,
          quantity: item.quantity,
        });
      }
      setNote("Added to your cart (verified against current profile).");
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setReordering(false);
      onCartChanged();
    }
  }

  async function loadHelp() {
    setHelpErr("");
    try {
      const [c, t] = await Promise.all([
        api<Contact>("GET", `orders/${order.order_id}/contact`),
        api<{ tickets: SupportTicket[] }>("GET", `support/tickets?order_id=${order.order_id}`),
      ]);
      setContact(c);
      setTickets(t.tickets);
    } catch (e) {
      setHelpErr(messageOf(e));
    }
  }

  function toggleHelp() {
    const next = !helpOpen;
    setHelpOpen(next);
    if (next) loadHelp();
  }

  async function submitIssue(type: IssueType, customReason = reason) {
    setHelpBusy(true);
    setHelpErr("");
    setHelpMsg("");
    try {
      const ticket = await api<SupportTicket>("POST", `orders/${order.order_id}/support`, {
        issue_type: type,
        reason: customReason.trim(),
      });
      setTickets((all) => [ticket, ...all.filter((t) => t.ticket_id !== ticket.ticket_id)]);
      setReason("");
      setHelpMsg(`Simulated support ticket created (${words(ticket.status)}).`);
    } catch (e) {
      setHelpErr(messageOf(e));
    } finally {
      setHelpBusy(false);
    }
  }

  const statusBadge =
    order.status === "CANCELLED"
      ? "badge-error"
      : order.status === "DELIVERED"
        ? "badge-herb"
        : "badge-mustard";

  return (
    <li className="surface-card overflow-hidden">
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <button
              type="button"
              onClick={() => onOpenRestaurant(order.restaurant.id)}
              className="text-left font-display text-lg font-bold text-ink hover:text-paprika hover:underline"
            >
              {order.restaurant.name}
            </button>
            <p className="mt-0.5 text-xs text-ink-soft tabular-nums">
              {new Date(order.placed_at).toLocaleString("en-IN")} · Order ID{" "}
              <span className="font-mono">{order.order_id.slice(0, 8)}</span>
            </p>
          </div>
          <span className={statusBadge} role="status">
            {STATUS_DISPLAY[order.status] ?? words(order.status)}
          </span>
        </div>

        <ul className="my-3.5 space-y-1 border-y border-sand py-3 text-sm">
          {order.items.map((item) => (
            <li key={item.dish_id} className="flex justify-between gap-3">
              <span className="text-ink">
                <span className="font-semibold tabular-nums">{item.quantity} ×</span> {item.name}
              </span>
              <span className="shrink-0 font-medium tabular-nums text-ink-soft">
                {rupees(item.line_total)}
              </span>
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
            <ClockIcon className="size-3.5" />
            {live
              ? `Simulated tracking · ETA ~${order.eta_minutes} min`
              : order.status === "CANCELLED"
                ? "Cancelled (simulated lifecycle)"
                : "Delivered (simulated lifecycle)"}
          </span>
          <span className="text-base font-bold tabular-nums text-ink">
            Total {rupees(order.total)}
          </span>
        </div>

        {/* Responsive timeline: horizontal on sm+, vertical on narrow mobile */}
        <ol className="mt-4 hidden grid-cols-5 gap-2 sm:grid" aria-label="Order progress">
          {order.timeline.map((step) => {
            const isCancel = step.status === "CANCELLED";
            return (
              <li
                key={step.status}
                className={`border-t-4 pt-2 text-xs ${
                  step.reached
                    ? isCancel
                      ? "border-error font-semibold text-error"
                      : "border-herb font-semibold text-ink"
                    : "border-sand text-ink-soft"
                }`}
              >
                <span className="block">
                  {STATUS_DISPLAY[step.status] ?? words(step.status)}
                </span>
                {step.reached && (
                  <span className="mt-0.5 block text-[10px] font-normal text-ink-soft tabular-nums">
                    {new Date(step.at).toLocaleTimeString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                )}
              </li>
            );
          })}
        </ol>

        <ol className="mt-4 space-y-2 border-l-2 border-sand pl-4 sm:hidden" aria-label="Order progress">
          {order.timeline.map((step) => {
            const isCancel = step.status === "CANCELLED";
            return (
              <li key={step.status} className="relative text-xs">
                <span
                  className={`absolute top-1 -left-[1.32rem] size-2.5 rounded-full ${
                    step.reached
                      ? isCancel ? "bg-error" : "bg-herb"
                      : "bg-sand-strong"
                  }`}
                  aria-hidden="true"
                />
                <span
                  className={
                    step.reached
                      ? isCancel ? "font-semibold text-error" : "font-semibold text-ink"
                      : "text-ink-soft"
                  }
                >
                  {STATUS_DISPLAY[step.status] ?? words(step.status)}
                </span>
              </li>
            );
          })}
        </ol>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          {order.cancellable && (
            <button
              type="button"
              className="btn-secondary !text-error hover:bg-error-soft"
              disabled={cancelling}
              onClick={cancel}
            >
              {cancelling ? "Cancelling…" : "Cancel order"}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={reordering}
            onClick={reorder}
          >
            {reordering ? "Adding…" : "Order again"}
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={toggleHelp}
            aria-expanded={helpOpen}
          >
            {helpOpen ? "Hide help" : "Help & contact (demo)"}
          </button>
        </div>

        {note && (
          <p className="alert-safe mt-3 flex items-center gap-1.5 text-xs" role="status">
            <CheckIcon className="size-3.5 shrink-0" />
            {note}
          </p>
        )}
        {error && (
          <p className="alert-error mt-3 flex items-start gap-2 text-xs" role="alert">
            <AlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </div>

      {helpOpen && (
        <div className="space-y-4 border-t border-sand bg-cream-soft/80 p-5 text-sm">
          {contact && (
            <div className="space-y-1 text-xs">
              <p className="font-semibold text-ink">
                Restaurant &amp; support contact{" "}
                <span className="font-normal text-ink-soft">(simulated demo details)</span>
              </p>
              <p className="text-ink-soft">
                {contact.restaurant.name}: <span className="font-medium text-ink">{contact.phone}</span> · {contact.email}
              </p>
              <p className="text-ink-soft">Hours: {contact.open_hours}</p>
              <p className="text-ink-soft">
                Twiggy Support: <span className="font-medium text-ink">{contact.twiggy_support_phone}</span> · {contact.twiggy_support_email}
              </p>
            </div>
          )}

          {order.status !== "CANCELLED" && (
            <div className="space-y-2.5 border-t border-sand pt-3">
              <p className="text-xs font-semibold text-ink">Report an issue (simulated)</p>
              {(canReportMissing || canRequestRefund) && (
                <div className="flex flex-wrap gap-2">
                  {canReportMissing && (
                    <button
                      type="button"
                      className="btn-secondary !py-1.5 !text-xs"
                      disabled={helpBusy}
                      onClick={() => submitIssue("not_received", "Marked delivered but not received")}
                    >
                      Order not received
                    </button>
                  )}
                  {canRequestRefund && (
                    <button
                      type="button"
                      className="btn-secondary !py-1.5 !text-xs"
                      disabled={helpBusy}
                      onClick={() => submitIssue("return_refund", "Requested return / refund")}
                    >
                      Return / refund
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  aria-label="Issue type"
                  className="field sm:!w-48"
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value as IssueType)}
                >
                  {ISSUE_LABELS.map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
                </select>
                <input
                  className="field flex-1"
                  aria-label="Issue details"
                  placeholder="Optional details"
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-primary shrink-0"
                  disabled={helpBusy}
                  onClick={() => submitIssue(issueType)}
                >
                  Submit
                </button>
              </div>
              <p className="text-[11px] text-ink-soft">
                Demo mode: contacts, delivery checks, and refund tickets are simulated. No real call or refund is processed.
              </p>
            </div>
          )}

          {helpErr && <p className="alert-error text-xs" role="alert">{helpErr}</p>}
          {helpMsg && <p className="alert-safe text-xs" role="status">{helpMsg}</p>}

          {tickets.length > 0 && (
            <ul className="space-y-2 border-t border-sand pt-3">
              {tickets.map((t) => (
                <li key={t.ticket_id} className="rounded-xl border border-sand bg-surface p-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold text-ink">{words(t.issue_type)}</span>
                    <span className="badge-herb">{words(t.status)}</span>
                  </div>
                  <p className="mt-1 text-ink-soft">{t.note}</p>
                  {t.refund_eligible && (
                    <p className="mt-1 font-medium tabular-nums text-ink">
                      Eligible refund: {rupees(t.refund_amount)} · ETA ~{t.resolution_eta_minutes} min (simulated)
                    </p>
                  )}
                  {t.reason && <p className="mt-0.5 text-ink-soft">Note: {t.reason}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

export default function Orders({
  onCartChanged,
  onExplore,
  onOpenRestaurant,
}: {
  onCartChanged: () => void;
  onExplore: () => void;
  onOpenRestaurant: (restaurantId: string) => void;
}) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<{ orders: Order[] }>("GET", "orders")
      .then((d) => setOrders(d.orders))
      .catch((e) => setError(messageOf(e)));
  }, []);

  useEffect(load, [load]);

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-16 md:pb-8">
      <div>
        <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">Your orders</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Live status updates are simulated via server-sent events (PLACED → ACCEPTED → PREPARING → OUT FOR DELIVERY → DELIVERED).
        </p>
      </div>

      {error && <p className="alert-error" role="alert">{error}</p>}
      {!orders && !error && <p className="text-sm text-ink-soft">Loading your orders…</p>}

      {orders && orders.length === 0 && (
        <div className="surface-card px-6 py-12 text-center">
          <h2 className="text-lg font-bold text-ink">No orders yet</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Once you place an order, live tracking and past-order shortcuts will appear here.
          </p>
          <button type="button" className="btn-primary mt-4" onClick={onExplore}>
            Browse restaurants
          </button>
        </div>
      )}

      {orders && orders.length > 0 && (
        <ul className="space-y-4">
          {orders.map((o) => (
            <OrderCard
              key={o.order_id}
              initial={o}
              onCartChanged={onCartChanged}
              onOpenRestaurant={onOpenRestaurant}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
