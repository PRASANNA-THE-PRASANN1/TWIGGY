import { ReactNode, useEffect, useRef, useState } from "react";
import { api, messageOf, rupees, words } from "../api";
import { ALLERGEN_LABELS, Cart as CartData, Preview, Profile, Summary } from "../types";
import { AlertIcon, CloseIcon, DietMark, PinIcon, ShieldIcon } from "./Icons";

export function Ticket({
  summary,
  deliveryLabel,
  children,
}: {
  summary: Summary;
  deliveryLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="ticket-wrap">
      <div className="ticket">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-base font-bold text-ink">
            {summary.restaurant?.name ?? "Order summary"}
          </h3>
          <span className="text-[11px] font-medium uppercase tracking-wider text-ink-soft">
            Order preview
          </span>
        </div>

        {deliveryLabel && (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-soft">
            <PinIcon className="size-3.5 shrink-0 text-paprika" />
            <span className="truncate">Delivering to {deliveryLabel}</span>
          </p>
        )}

        <ul className="my-3 space-y-1.5 border-y border-dashed border-ink/25 py-3 text-sm">
          {summary.items.map((item) => (
            <li key={item.dish_id} className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1.5 text-ink">
                <DietMark type={item.veg_type} />
                <span className="truncate">
                  <span className="font-semibold">{item.quantity} ×</span> {item.name}
                </span>
              </span>
              <span className="shrink-0 font-medium tabular-nums text-ink">
                {rupees(item.line_total)}
              </span>
            </li>
          ))}
        </ul>

        <div className="space-y-1 text-sm">
          <div className="flex justify-between text-ink-soft">
            <span>Subtotal</span>
            <span className="tabular-nums">{rupees(summary.total)}</span>
          </div>
          <div className="flex justify-between text-xs text-ink-soft">
            <span>Extra fees / taxes</span>
            <span>None (catalogue price)</span>
          </div>
          <div className="flex justify-between pt-1.5 text-base font-bold text-ink">
            <span>To pay</span>
            <span className="tabular-nums">{rupees(summary.total)}</span>
          </div>
        </div>

        {summary.eta_minutes !== undefined && (
          <p className="mt-2 text-xs text-ink-soft">
            Estimated arrival: about {summary.eta_minutes} min (simulated)
          </p>
        )}

        <p className="mt-2 text-[11px] leading-snug text-ink-soft">
          Simulated checkout — no real payment is collected. Listed allergens checked only; cross-contamination is unknown.
        </p>

        {children}
      </div>
    </div>
  );
}

interface Props {
  refreshKey: string;
  cart: CartData | null;
  profile: Profile | null;
  onCart: (cart: CartData) => void;
  onEdited: () => void;
  onOrderPlaced: (orderId?: string) => void;
  onOrders: () => void;
  onOpenRestaurant?: (restaurantId: string) => void;
  compact?: boolean;
  active?: boolean;
}

export default function CartPanel({
  refreshKey,
  cart,
  profile,
  onCart,
  onEdited,
  onOrderPlaced,
  onOrders,
  onOpenRestaurant,
  compact = false,
  active = true,
}: Props) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const placingRef = useRef(false);
  const previewSig = useRef<string | null>(null);
  const cartSig = [
    cart?.version ?? "",
    cart?.total ?? "",
    profile?.diet ?? "",
    profile?.city ?? "",
    profile?.address ?? "",
    profile?.lat ?? "",
    profile?.lng ?? "",
    profile?.budget ?? "",
    profile?.allergens.join(",") ?? "",
  ].join("|");

  useEffect(() => {
    if (!active) return;
    api<CartData>("GET", "cart").then(onCart).catch((e) => setError(messageOf(e)));
  }, [refreshKey, active, onCart]);

  // Clear preview only when the underlying cart or profile actually changes
  // (not when creating the preview itself notifies Genie to void chat approvals).
  useEffect(() => {
    if (previewSig.current !== null && previewSig.current !== cartSig) {
      previewSig.current = null;
      setPreview(null);
      setApproved(false);
    }
  }, [cartSig]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
      previewSig.current = null;
      setPreview(null);
      setApproved(false);
    } finally {
      setBusy(false);
    }
  }

  const edit = (method: string, id: string, body?: unknown) =>
    run(async () => {
      onCart(await api<CartData>(method, `cart/items/${id}`, body));
      onEdited();
    });

  const place = () => {
    if (!preview || placingRef.current) return;
    placingRef.current = true;
    run(async () => {
      try {
        const placed = await api<{ order_id: string }>("POST", "orders", {
          confirmation_id: preview.confirmation_id,
          acknowledge_high_value: approved,
        });
        onCart(await api<CartData>("GET", "cart"));
        previewSig.current = null;
        setPreview(null);
        setApproved(false);
        onEdited();
        onOrderPlaced(placed.order_id);
        onOrders();
      } finally {
        placingRef.current = false;
      }
    });
  };

  const deliveryLabel = profile
    ? profile.address
      ? `${profile.address}, ${profile.city}`
      : `${profile.city} (city centre)`
    : undefined;

  const budgetPct =
    cart && cart.budget ? Math.min(100, Math.round((cart.total / cart.budget) * 100)) : null;

  return (
    <div className="space-y-4">
      <section className={compact ? "" : "surface-card p-4"}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-ink">Your cart</h2>
          {cart && cart.items.length > 0 && (
            <span className="rounded-full bg-cream-deep px-2.5 py-0.5 text-xs font-semibold text-ink tabular-nums">
              {(() => {
                const count = cart.items.reduce((sum, i) => sum + i.quantity, 0);
                return `${count} ${count === 1 ? "item" : "items"}`;
              })()}
            </span>
          )}
        </div>

        {!cart?.items.length ? (
          <div className="mt-3 rounded-xl border border-dashed border-sand-strong bg-cream-soft/60 px-4 py-6 text-center">
            <p className="text-sm font-medium text-ink">Your cart is empty</p>
            <p className="mt-1 text-xs text-ink-soft">
              Add dishes from any menu or ask Genie to put a meal together.
            </p>
          </div>
        ) : (
          <>
            {cart.restaurant && (
              <div className="mt-2 flex items-center justify-between gap-2 text-xs text-ink-soft">
                <span>
                  From{" "}
                  {onOpenRestaurant ? (
                    <button
                      type="button"
                      onClick={() => onOpenRestaurant(cart.restaurant!.id)}
                      className="font-semibold text-ink underline decoration-sand-strong underline-offset-2 hover:decoration-paprika"
                    >
                      {cart.restaurant.name}
                    </button>
                  ) : (
                    <span className="font-semibold text-ink">{cart.restaurant.name}</span>
                  )}
                </span>
                <span>One kitchen per order</span>
              </div>
            )}

            <ul className="my-3 divide-y divide-sand">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                        <DietMark type={item.veg_type} />
                        <span className="truncate">{item.name}</span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-soft tabular-nums">
                        {rupees(item.unit_price)} each · ID {item.dish_id}
                        {item.allergens && item.allergens.length > 0 && (
                          <span>
                            {" "}· {item.allergens.map((a) => ALLERGEN_LABELS[a] ?? words(a)).join(", ")}
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">
                      {rupees(item.line_total)}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center gap-2">
                    <div className="inline-flex items-center rounded-lg border border-sand-strong bg-cream-soft">
                      <button
                        type="button"
                        className="px-2.5 py-1 text-sm font-bold text-ink hover:bg-cream-deep disabled:opacity-40"
                        disabled={busy || item.quantity <= 1}
                        aria-label={`Decrease quantity of ${item.name}`}
                        onClick={() => edit("PATCH", item.dish_id, { quantity: item.quantity - 1 })}
                      >
                        −
                      </button>
                      <span className="w-7 text-center text-xs font-semibold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        className="px-2.5 py-1 text-sm font-bold text-ink hover:bg-cream-deep disabled:opacity-40"
                        disabled={busy || item.quantity >= 50}
                        aria-label={`Increase quantity of ${item.name}`}
                        onClick={() => edit("PATCH", item.dish_id, { quantity: item.quantity + 1 })}
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      className="text-xs font-medium text-ink-soft underline decoration-sand-strong underline-offset-2 hover:text-error"
                      disabled={busy}
                      onClick={() => edit("DELETE", item.dish_id)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            <div className="space-y-1.5 border-t border-sand pt-3 text-sm">
              <div className="flex justify-between text-ink-soft">
                <span>Subtotal</span>
                <span className="tabular-nums">{rupees(cart.total)}</span>
              </div>
              <div className="flex justify-between text-xs text-ink-soft">
                <span>Delivery & taxes</span>
                <span>None (catalogue price)</span>
              </div>
              <div className="flex justify-between pt-1 text-base font-bold text-ink">
                <span>Total</span>
                <span className="tabular-nums">{rupees(cart.total)}</span>
              </div>
            </div>

            {cart.budget !== null && budgetPct !== null && (
              <div className="mt-3">
                <div className="flex justify-between text-xs">
                  <span className="text-ink-soft">Order budget</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      cart.total > cart.budget ? "text-error" : "text-herb-dark"
                    }`}
                  >
                    {rupees(cart.total)} / {rupees(cart.budget)}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-cream-deep">
                  <div
                    className={`h-full rounded-full transition-all ${
                      cart.total > cart.budget ? "bg-error" : "bg-herb"
                    }`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
              </div>
            )}

            {deliveryLabel && (
              <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-cream-soft px-2.5 py-2 text-xs text-ink-soft">
                <PinIcon className="size-3.5 shrink-0 text-paprika" />
                <span className="truncate">{deliveryLabel}</span>
              </p>
            )}

            {cart.issues.length > 0 && (
              <div className="mt-3 space-y-2" role="alert">
                {cart.issues.map((issue, idx) => (
                  <p key={`${issue.code}-${issue.dish_id ?? idx}`} className="alert-error flex items-start gap-2 text-xs">
                    <AlertIcon className="mt-0.5 size-4 shrink-0" />
                    <span>{issue.message}</span>
                  </p>
                ))}
              </div>
            )}

            {!preview && (
              <button
                type="button"
                className="btn-primary mt-3 w-full"
                disabled={busy || cart.issues.length > 0}
                onClick={() =>
                  run(async () => {
                    const next = await api<Preview>("POST", "cart/preview");
                    previewSig.current = cartSig;
                    setPreview(next);
                    onEdited();
                  })
                }
              >
                {busy ? "Checking cart…" : "Review & confirm order"}
              </button>
            )}
          </>
        )}

        {error && (
          <p className="alert-error mt-3 flex items-start gap-2 text-xs" role="alert">
            <AlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </section>

      {preview && (
        <Ticket summary={preview} deliveryLabel={deliveryLabel}>
          {preview.requires_high_value_acknowledgement && (
            <label className="alert-warn mt-3 flex cursor-pointer items-start gap-2 text-xs">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-paprika"
                checked={approved}
                onChange={(e) => setApproved(e.target.checked)}
              />
              <span>
                <span className="block font-semibold">High-value order confirmation</span>
                I explicitly approve placing this order above ₹2,000 ({rupees(preview.total)}).
              </span>
            </label>
          )}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="btn-primary flex-1"
              onClick={place}
              disabled={busy || (preview.requires_high_value_acknowledgement && !approved)}
            >
              {busy ? "Placing…" : `Place order · ${rupees(preview.total)}`}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => { previewSig.current = null; setPreview(null); setApproved(false); }}
            >
              Edit
            </button>
          </div>
          <p className="mt-2 flex items-center justify-center gap-1 text-[11px] text-herb-dark">
            <ShieldIcon className="size-3.5" />
            Single-use server confirmation (valid 5 min)
          </p>
        </Ticket>
      )}
    </div>
  );
}

/** Accessible slide-over drawer (desktop) / bottom sheet (mobile) for the shared live cart. */
export function CartDrawer({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end bg-ink/40 sm:items-stretch"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping cart"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="flex max-h-[88vh] w-full flex-col rounded-t-3xl bg-cream shadow-[var(--shadow-sheet)] sm:h-full sm:max-h-none sm:max-w-md sm:rounded-none sm:rounded-l-2xl">
        <div className="flex items-center justify-between border-b border-sand px-5 py-3.5">
          <span className="font-display text-base font-bold text-ink">Checkout & Cart</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-soft hover:bg-cream-deep hover:text-ink"
            aria-label="Close cart drawer"
          >
            <CloseIcon className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 pb-8">{children}</div>
      </div>
    </div>
  );
}
