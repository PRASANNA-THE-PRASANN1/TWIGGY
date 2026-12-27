import { FormEvent, useState } from "react";
import { api, messageOf, rupees } from "../api";
import { CITIES, Profile } from "../types";
import {
  BagIcon,
  CartIcon,
  ChatBubbleIcon,
  CloseIcon,
  HomeIcon,
  PinIcon,
  SearchIcon,
  TwiggyWordmark,
  UserIcon,
} from "./Icons";

export type Page = "explore" | "restaurant" | "genie" | "orders" | "profile";

interface Props {
  page: Page;
  onNavigate: (page: Page) => void;
  profile: Profile | null;
  onProfileUpdated: (profile: Profile) => void;
  searchText: string;
  onSearchSubmit: (q: string) => void;
  cartCount: number;
  cartTotal: number;
  onOpenCart: () => void;
}

export default function Header({
  page,
  onNavigate,
  profile,
  onProfileUpdated,
  searchText,
  onSearchSubmit,
  cartCount,
  cartTotal,
  onOpenCart,
}: Props) {
  const [locOpen, setLocOpen] = useState(false);
  const [city, setCity] = useState(profile?.city ?? "Bengaluru");
  const [address, setAddress] = useState(profile?.address ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [localSearch, setLocalSearch] = useState(searchText);

  function openLocation() {
    setCity(profile?.city ?? "Bengaluru");
    setAddress(profile?.address ?? "");
    setErr("");
    setLocOpen(true);
  }

  async function saveLocation(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErr("");
    try {
      const cityChanged = profile && city !== profile.city;
      const body: Record<string, unknown> = {
        city,
        address: address.trim() || null,
      };
      if (cityChanged) {
        body.lat = null;
        body.lng = null;
      }
      const updated = await api<Profile>("PATCH", "profile", body);
      onProfileUpdated(updated);
      setLocOpen(false);
    } catch (error) {
      setErr(messageOf(error));
    } finally {
      setSaving(false);
    }
  }

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    onSearchSubmit(localSearch.trim());
    if (page !== "explore") onNavigate("explore");
  }

  const navItems: [Page, string, typeof HomeIcon][] = [
    ["explore", "Explore", HomeIcon],
    ["genie", "Genie", ChatBubbleIcon],
    ["orders", "Orders", BagIcon],
    ["profile", "Profile", UserIcon],
  ];

  const isNavActive = (id: Page) =>
    id === page || (id === "explore" && page === "restaurant");

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-sand bg-cream/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 md:gap-4 md:px-6">
          <button
            onClick={() => onNavigate("explore")}
            className="shrink-0 rounded-lg focus-visible:outline-2"
            aria-label="Twiggy home"
          >
            <TwiggyWordmark compact={false} />
          </button>

          <button
            type="button"
            onClick={openLocation}
            className="flex min-w-0 max-w-[13rem] items-center gap-1.5 rounded-xl border border-sand bg-surface px-2.5 py-2 text-left text-xs transition-colors hover:border-sand-strong sm:max-w-[16rem] sm:px-3"
            aria-label="Change delivery city and address"
          >
            <PinIcon className="size-4 shrink-0 text-paprika" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-ink">
                {profile?.city ?? "Bengaluru"}
              </span>
              <span className="hidden truncate text-[11px] text-ink-soft sm:block">
                {profile?.address || "Set delivery address"}
              </span>
            </span>
          </button>

          <form
            onSubmit={submitSearch}
            className="relative hidden max-w-sm flex-1 lg:flex"
            role="search"
          >
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => {
                setLocalSearch(e.target.value);
                if (e.target.value === "" && searchText !== "") onSearchSubmit("");
              }}
              placeholder="Search dishes or kitchens"
              aria-label="Search dishes or restaurants"
              className="w-full rounded-xl border border-sand bg-surface py-2 pr-3 pl-9 text-sm text-ink placeholder:text-ink-faint focus:border-paprika focus:outline-none"
            />
          </form>

          <nav
            aria-label="Primary navigation"
            className="ml-auto hidden items-center gap-1 md:flex"
          >
            {navItems.map(([id, label, Icon]) => {
              const active = isNavActive(id);
              return (
                <button
                  key={id}
                  onClick={() => onNavigate(id)}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${
                    active
                      ? id === "genie"
                        ? "bg-paprika-soft text-paprika"
                        : "bg-cream-deep text-ink"
                      : "text-ink-soft hover:bg-cream-soft hover:text-ink"
                  }`}
                >
                  <Icon className="size-4" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={onOpenCart}
            className={`ml-auto inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors md:ml-1 ${
              cartCount > 0
                ? "bg-paprika text-white hover:bg-paprika-dark"
                : "border border-sand-strong bg-surface text-ink hover:bg-cream-soft"
            }`}
            aria-label={`Open cart, ${cartCount} items${cartCount > 0 ? `, total ${rupees(cartTotal)}` : ""}`}
          >
            <CartIcon className="size-4 shrink-0" />
            <span className="tabular-nums">
              {cartCount > 0 ? `${cartCount} · ${rupees(cartTotal)}` : "Cart"}
            </span>
          </button>
        </div>
      </header>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-sand bg-cream/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:hidden"
      >
        <div className="grid grid-cols-5">
          <MobileNavBtn active={isNavActive("explore")} label="Explore" onClick={() => onNavigate("explore")}>
            <HomeIcon className="size-5" />
          </MobileNavBtn>
          <MobileNavBtn active={isNavActive("genie")} label="Genie" accent onClick={() => onNavigate("genie")}>
            <ChatBubbleIcon className="size-5" />
          </MobileNavBtn>
          <MobileNavBtn active={false} label="Cart" badge={cartCount} onClick={onOpenCart}>
            <CartIcon className="size-5" />
          </MobileNavBtn>
          <MobileNavBtn active={isNavActive("orders")} label="Orders" onClick={() => onNavigate("orders")}>
            <BagIcon className="size-5" />
          </MobileNavBtn>
          <MobileNavBtn active={isNavActive("profile")} label="Profile" onClick={() => onNavigate("profile")}>
            <UserIcon className="size-5" />
          </MobileNavBtn>
        </div>
      </nav>

      {/* Location & delivery address dialog */}
      {locOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="location-dialog-title"
          onClick={(e) => { if (e.target === e.currentTarget) setLocOpen(false); }}
        >
          <form
            onSubmit={saveLocation}
            className="w-full max-w-md rounded-t-3xl bg-surface p-6 shadow-[var(--shadow-lift)] sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="location-dialog-title" className="text-xl font-bold text-ink">
                  Where should we deliver?
                </h2>
                <p className="mt-1 text-sm text-ink-soft">
                  Menus and ETAs update automatically for your city.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLocOpen(false)}
                className="rounded-lg p-1.5 text-ink-soft hover:bg-cream-soft hover:text-ink"
                aria-label="Close location dialog"
              >
                <CloseIcon className="size-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <label className="block text-sm font-medium text-ink">
                City
                <select
                  className="field mt-1.5"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>

              <label className="block text-sm font-medium text-ink">
                Delivery address <span className="font-normal text-ink-soft">(optional)</span>
                <input
                  className="field mt-1.5"
                  maxLength={300}
                  placeholder="House/flat, street, landmark"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </label>

              {profile && city !== profile.city && (
                <p className="alert-warn text-xs">
                  Changing city resets saved coordinates and voids any open checkout preview. If your cart has items from {profile.city}, remove them before placing an order.
                </p>
              )}
              {err && <p className="alert-error" role="alert">{err}</p>}
            </div>

            <div className="mt-6 flex gap-2.5">
              <button type="submit" className="btn-primary flex-1" disabled={saving}>
                {saving ? "Saving…" : "Save location"}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setLocOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

function MobileNavBtn({
  active,
  label,
  accent,
  badge,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  accent?: boolean;
  badge?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`relative flex flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-medium transition-colors ${
        active
          ? accent ? "text-paprika" : "text-ink"
          : "text-ink-soft"
      }`}
    >
      <span className="relative">
        {children}
        {badge !== undefined && badge > 0 && (
          <span className="absolute -top-1.5 -right-2.5 flex min-w-4 items-center justify-center rounded-full bg-paprika px-1 text-[10px] font-bold leading-4 text-white tabular-nums">
            {badge > 99 ? "99+" : badge}
          </span>
        )}
      </span>
      <span>{label}</span>
    </button>
  );
}
