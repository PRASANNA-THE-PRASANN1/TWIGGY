import { useEffect, useMemo, useState } from "react";
import { api, messageOf, rupees, words } from "../api";
import FoodImage from "../components/FoodImage";
import {
  AlertIcon,
  ArrowLeftIcon,
  ClockIcon,
  DietMark,
  SearchIcon,
  ShieldIcon,
  SpiceMeter,
  StarIcon,
} from "../components/Icons";
import { ALLERGEN_LABELS, Cart, Dish, MenuResponse } from "../types";
import { cuisineImage, REPRESENTATIVE_IMAGE_NOTE } from "../utils/images";

interface Props {
  restaurantId: string;
  cart: Cart | null;
  onBack: () => void;
  onCart: (cart: Cart) => void;
  onEdited: () => void;
  onOpenCart: () => void;
}

export default function RestaurantMenu({
  restaurantId,
  cart,
  onBack,
  onCart,
  onEdited,
  onOpenCart,
}: Props) {
  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [spiceFilter, setSpiceFilter] = useState<"all" | "mild" | "medium" | "spicy">("all");
  const [maxPrice, setMaxPrice] = useState<number | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ dish: Dish; message: string } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (showBlocked) params.set("include_incompatible", "true");
    api<MenuResponse>("GET", `restaurants/${restaurantId}/menu?${params.toString()}`)
      .then((res) => { if (alive) setMenu(res); })
      .catch((e) => { if (alive) setError(messageOf(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [restaurantId, showBlocked]);

  const cartQty = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart?.items ?? []) map.set(item.dish_id, item.quantity);
    return map;
  }, [cart]);

  const filteredDishes = useMemo(() => {
    if (!menu) return [];
    return menu.dishes.filter((d) => {
      if (q.trim() && !d.name.toLowerCase().includes(q.trim().toLowerCase())) return false;
      if (maxPrice !== null && d.price > maxPrice) return false;
      if (spiceFilter === "mild" && d.spice_level > 1) return false;
      if (spiceFilter === "medium" && (d.spice_level < 2 || d.spice_level > 3)) return false;
      if (spiceFilter === "spicy" && d.spice_level < 4) return false;
      return true;
    });
  }, [menu, q, maxPrice, spiceFilter]);

  async function addDish(dish: Dish) {
    if (!menu?.restaurant.open || dish.orderable === false) return;
    setBusyId(dish.id);
    setError("");
    try {
      const updated = await api<Cart>("POST", "cart/items", { dish_id: dish.id, quantity: 1 });
      onCart(updated);
      onEdited();
    } catch (e: any) {
      if (e?.code === "RESTAURANT_MISMATCH") {
        setConflict({ dish, message: messageOf(e) });
      } else {
        setError(messageOf(e));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function setQuantity(dish: Dish, nextQty: number) {
    setBusyId(dish.id);
    setError("");
    try {
      const updated =
        nextQty <= 0
          ? await api<Cart>("DELETE", `cart/items/${dish.id}`)
          : await api<Cart>("PATCH", `cart/items/${dish.id}`, { quantity: nextQty });
      onCart(updated);
      onEdited();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusyId(null);
    }
  }

  async function replaceRestaurantCart() {
    if (!conflict || !cart) return;
    setBusyId(conflict.dish.id);
    setError("");
    try {
      for (const item of cart.items) {
        await api("DELETE", `cart/items/${item.dish_id}`);
      }
      const updated = await api<Cart>("POST", "cart/items", {
        dish_id: conflict.dish.id,
        quantity: 1,
      });
      onCart(updated);
      onEdited();
      setConflict(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusyId(null);
    }
  }

  if (loading && !menu) {
    return (
      <div className="space-y-4">
        <div className="h-44 animate-pulse rounded-3xl bg-cream-deep/70" />
        <div className="grid gap-3 md:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="surface-card h-28 animate-pulse bg-cream-deep/60" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !menu) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="btn-ghost">
          <ArrowLeftIcon className="size-4" /> Back to Explore
        </button>
        <p className="alert-error" role="alert">{error}</p>
      </div>
    );
  }

  if (!menu) return null;
  const r = menu.restaurant;
  const closed = !r.open;

  return (
    <div className="space-y-6 pb-20 md:pb-8">
      <button type="button" onClick={onBack} className="btn-ghost -ml-2">
        <ArrowLeftIcon className="size-4" />
        Back to restaurants
      </button>

      {/* Restaurant hero banner */}
      <section className="surface-card overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-[18rem_minmax(0,1fr)]">
          <FoodImage
            src={cuisineImage(r.cuisine)}
            cuisine={r.cuisine}
            alt={`${r.name} — ${r.cuisine} representative photo`}
            aspect="aspect-[16/10] md:aspect-auto md:h-full"
            className={closed ? "grayscale-[0.65] opacity-85" : ""}
          />
          <div className="flex flex-col justify-between gap-4 p-5 sm:p-6">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-cream-deep px-2.5 py-0.5 text-xs font-semibold text-ink">
                  {r.cuisine}
                </span>
                {closed ? (
                  <span className="badge-error">Closed · not accepting orders</span>
                ) : (
                  <span className="badge-herb">Open now</span>
                )}
                {r.open_hours && (
                  <span className="inline-flex items-center gap-1 text-xs text-ink-soft">
                    <ClockIcon className="size-3.5" /> {r.open_hours}
                  </span>
                )}
              </div>

              <h1 className="mt-2.5 text-2xl font-extrabold text-ink sm:text-3xl">{r.name}</h1>

              <div className="mt-2 flex flex-wrap items-center gap-4 text-sm text-ink-soft">
                <span className="inline-flex items-center gap-1 font-bold text-ink tabular-nums">
                  <StarIcon className="size-4 text-mustard" /> {r.rating.toFixed(1)}
                </span>
                <span>{r.city}</span>
                <span className="tabular-nums">{r.distance_km.toFixed(1)} km away</span>
                <span className="text-xs text-ink-soft">ID {r.id}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sand pt-3 text-xs text-ink-soft">
              <span className="inline-flex items-center gap-1.5">
                <ShieldIcon className="size-4 text-herb" />
                {menu.allergen_note}
              </span>
              <span>{REPRESENTATIVE_IMAGE_NOTE}</span>
            </div>
          </div>
        </div>
      </section>

      {closed && (
        <div className="alert-error flex items-start gap-2.5" role="alert">
          <AlertIcon className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-semibold">{r.name} is currently closed</p>
            <p className="text-xs">
              You can browse the menu below, but ordering is disabled here and blocked on the server.
            </p>
          </div>
        </div>
      )}

      {error && <p className="alert-error" role="alert">{error}</p>}

      {/* Menu search & filters */}
      <section className="space-y-3" aria-label="Menu filters">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-faint" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${r.name}'s menu`}
              aria-label="Search menu"
              className="field pl-10"
            />
          </div>

          {menu.hidden_by_diet_or_allergy > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-sand-strong bg-surface px-3.5 py-2.5 text-xs font-medium text-ink">
              <input
                type="checkbox"
                checked={showBlocked}
                onChange={(e) => setShowBlocked(e.target.checked)}
                className="size-4 accent-paprika"
              />
              Show blocked dishes ({menu.hidden_by_diet_or_allergy})
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["all", "All spice"],
              ["mild", "No heat / Mild"],
              ["medium", "Medium (2–3)"],
              ["spicy", "Spicy (4–5)"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSpiceFilter(id)}
              className={`chip ${spiceFilter === id ? "chip-active" : ""}`}
            >
              {label}
            </button>
          ))}

          <span className="mx-1 hidden text-sand-strong sm:inline" aria-hidden="true">|</span>

          {([null, 200, 300, 400] as const).map((cap) => (
            <button
              key={cap ?? "any"}
              type="button"
              onClick={() => setMaxPrice(cap)}
              className={`chip ${maxPrice === cap ? "chip-active" : ""}`}
            >
              {cap === null ? "Any price" : `≤ ${rupees(cap)}`}
            </button>
          ))}
        </div>

        {!showBlocked && menu.hidden_by_diet_or_allergy > 0 && (
          <p className="text-xs text-ink-soft">
            {menu.hidden_by_diet_or_allergy} dishes are hidden because they conflict with your diet or listed allergens. Toggle &ldquo;Show blocked dishes&rdquo; to see why.
          </p>
        )}
      </section>

      {/* Dishes grid keyed strictly by stable dish.id (duplicate names preserved!) */}
      {filteredDishes.length === 0 ? (
        <div className="surface-card px-6 py-10 text-center">
          <p className="text-base font-bold text-ink">No matching dishes</p>
          <p className="mt-1 text-sm text-ink-soft">
            Try clearing your menu search or spice/price filter.
          </p>
          <button
            type="button"
            className="btn-secondary mt-4"
            onClick={() => { setQ(""); setSpiceFilter("all"); setMaxPrice(null); }}
          >
            Reset menu filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredDishes.map((dish) => {
            const qty = cartQty.get(dish.id) ?? 0;
            const reasons = dish.blocked_reasons ?? [];
            const blocked = closed || dish.orderable === false || reasons.length > 0;
            return (
              <article
                key={dish.id}
                className={`surface-card flex gap-3.5 p-3.5 ${
                  blocked ? "bg-cream-soft/70 opacity-80" : ""
                }`}
              >
                <FoodImage
                  dishName={dish.name}
                  cuisine={r.cuisine}
                  alt={`${dish.name} representative photo`}
                  aspect="aspect-square"
                  className={`size-24 shrink-0 rounded-xl sm:size-28 ${
                    blocked ? "grayscale-[0.55]" : ""
                  }`}
                />

                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <DietMark type={dish.veg_type} jain={dish.jain_friendly} />
                        {dish.jain_friendly && (
                          <span className="badge-herb !px-2 !py-0 !text-[10px]">
                            Jain-friendly
                          </span>
                        )}
                        <span className="text-[11px] text-ink-faint tabular-nums">
                          #{dish.id}
                        </span>
                      </div>
                      <h3 className="mt-1 text-base font-bold leading-snug text-ink">
                        {dish.name}
                      </h3>
                    </div>
                    <span className="shrink-0 text-base font-bold tabular-nums text-ink">
                      {rupees(dish.price)}
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
                    <SpiceMeter level={dish.spice_level} />
                    <span className="tabular-nums">{dish.eta_minutes} min</span>
                    <span className="inline-flex items-center gap-0.5 tabular-nums">
                      <StarIcon className="size-3 text-mustard" /> {dish.rating.toFixed(1)}
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {dish.allergens.length > 0 ? (
                      <span className="text-[11px] text-ink-soft">
                        Contains:{" "}
                        <span className="font-medium text-ink">
                          {dish.allergens.map((a) => ALLERGEN_LABELS[a] ?? words(a)).join(", ")}
                        </span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-herb-dark">
                        No listed allergens
                      </span>
                    )}
                  </div>

                  {reasons.length > 0 && (
                    <p className="mt-1.5 text-[11px] font-medium text-error">
                      Blocked: {reasons.map((b) => b.message).join(" ")}
                    </p>
                  )}

                  <div className="mt-auto flex items-center justify-end gap-2 pt-2.5">
                    {blocked ? (
                      <button
                        type="button"
                        disabled
                        className="rounded-lg border border-sand-strong bg-cream-deep px-3 py-1.5 text-xs font-semibold text-ink-soft"
                      >
                        {closed ? "Closed" : "Unavailable"}
                      </button>
                    ) : qty > 0 ? (
                      <div className="inline-flex items-center rounded-xl border border-paprika bg-paprika-soft">
                        <button
                          type="button"
                          disabled={busyId === dish.id}
                          onClick={() => setQuantity(dish, qty - 1)}
                          aria-label={`Remove one ${dish.name}`}
                          className="px-3 py-1.5 text-sm font-bold text-paprika hover:bg-paprika/10"
                        >
                          −
                        </button>
                        <span className="w-7 text-center text-sm font-bold tabular-nums text-paprika">
                          {qty}
                        </span>
                        <button
                          type="button"
                          disabled={busyId === dish.id || qty >= 50}
                          onClick={() => setQuantity(dish, qty + 1)}
                          aria-label={`Add one more ${dish.name}`}
                          className="px-3 py-1.5 text-sm font-bold text-paprika hover:bg-paprika/10"
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === dish.id}
                        onClick={() => addDish(dish)}
                        className="btn-primary !rounded-xl !px-4 !py-1.5 !text-xs"
                      >
                        {busyId === dish.id ? "Adding…" : "Add"}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Floating cart bar when items exist from this restaurant */}
      {cart && cart.items.length > 0 && (
        <div className="fixed inset-x-4 bottom-20 z-20 mx-auto max-w-lg md:bottom-6">
          <button
            type="button"
            onClick={onOpenCart}
            className="flex w-full items-center justify-between rounded-2xl bg-ink px-5 py-3.5 text-sm font-semibold text-cream shadow-[var(--shadow-lift)] transition-transform hover:scale-[1.01]"
          >
            <span className="tabular-nums">
              {(() => {
                const count = cart.items.reduce((s, i) => s + i.quantity, 0);
                return `${count} ${count === 1 ? "item" : "items"} · ${rupees(cart.total)}`;
              })()}
            </span>
            <span className="text-mustard">View cart & checkout →</span>
          </button>
        </div>
      )}

      {/* Cross-restaurant cart confirmation modal */}
      {conflict && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="switch-cart-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-[var(--shadow-lift)]">
            <h2 id="switch-cart-title" className="text-xl font-bold text-ink">
              Start a new cart?
            </h2>
            <p className="mt-2 text-sm text-ink-soft">
              Your cart already has items from{" "}
              <span className="font-semibold text-ink">{cart?.restaurant?.name}</span>.
              Twiggy keeps one kitchen per order. Replace your cart with{" "}
              <span className="font-semibold text-ink">{conflict.dish.name}</span> from{" "}
              <span className="font-semibold text-ink">{r.name}</span>?
            </p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                className="btn-primary flex-1"
                disabled={busyId === conflict.dish.id}
                onClick={replaceRestaurantCart}
              >
                {busyId === conflict.dish.id ? "Replacing…" : "Replace cart"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setConflict(null)}
              >
                Keep current cart
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
