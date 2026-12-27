import { FormEvent, useEffect, useMemo, useState } from "react";
import { api, messageOf, rupees, words } from "../api";
import FoodImage from "../components/FoodImage";
import {
  ChatBubbleIcon,
  ClockIcon,
  DietMark,
  PinIcon,
  SearchIcon,
  ShieldIcon,
  SpiceMeter,
  StarIcon,
} from "../components/Icons";
import {
  ALLERGEN_LABELS,
  ALLERGENS,
  CUISINES,
  Cart,
  Diet,
  Personalization,
  Profile,
  Restaurant,
  SearchResponse,
} from "../types";
import { cuisineImage, REPRESENTATIVE_IMAGE_NOTE } from "../utils/images";

interface Props {
  profile: Profile | null;
  cart: Cart | null;
  searchQuery: string;
  onSearchQuery: (q: string) => void;
  onOpenRestaurant: (restaurantId: string) => void;
  onAskGenie: (prompt?: string) => void;
  onAddDish: (dishId: string, restaurantId: string, restaurantName: string) => Promise<void>;
  onOpenProfile: () => void;
  refreshKey: string;
}

const QUICK_GENIE_PROMPTS = [
  "Spicy under ₹300",
  "Kuch light aur tasty",
  "Less spicy paneer",
  "Under 25 min",
];

type FilterChip = "fast" | "spicy" | "mild" | "rated" | "budget150" | "budget300";

const DIET_ORDER: Diet[] = ["jain", "veg", "eggetarian", "nonveg"];
const DIET_CHIPS: { value: Diet; label: string }[] = [
  { value: "jain", label: "Jain" },
  { value: "veg", label: "Veg" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-veg" },
];
const PRICE_BANDS: { value: number; label: string; title: string }[] = [
  { value: 1, label: "₹", title: "Budget (band 1)" },
  { value: 2, label: "₹₹", title: "Moderate (band 2)" },
  { value: 3, label: "₹₹₹", title: "Upscale (band 3)" },
  { value: 4, label: "₹₹₹₹", title: "Premium (band 4)" },
];

export default function Explore({
  profile,
  cart,
  searchQuery,
  onSearchQuery,
  onOpenRestaurant,
  onAskGenie,
  onAddDish,
  onOpenProfile,
  refreshKey,
}: Props) {
  const [cityAll, setCityAll] = useState<Restaurant[]>([]);
  const [filtered, setFiltered] = useState<SearchResponse | null>(null);
  const [personalization, setPersonalization] = useState<Personalization | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [genieInput, setGenieInput] = useState("");
  const [localSearch, setLocalSearch] = useState(searchQuery);
  const [selectedCuisine, setSelectedCuisine] = useState<string>("");
  const [selectedDiet, setSelectedDiet] = useState<Diet | "">("");
  const [selectedPriceBand, setSelectedPriceBand] = useState<number | null>(null);
  const [extraAllergens, setExtraAllergens] = useState<string[]>([]);
  const [showAllergenFilters, setShowAllergenFilters] = useState(false);
  const [activeFilters, setActiveFilters] = useState<FilterChip[]>([]);
  const [addingId, setAddingId] = useState<string | null>(null);

  useEffect(() => {
    setLocalSearch(searchQuery);
  }, [searchQuery]);

  // Fetch full city catalogue once per profile/refresh so cuisine counts & closed states are real.
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    Promise.all([
      api<SearchResponse>("GET", "restaurants?include_closed=true&limit=50"),
      api<Personalization>("GET", "personalization").catch(() => null),
    ])
      .then(([all, pers]) => {
        if (!alive) return;
        setCityAll(all.restaurants);
        setPersonalization(pers);
      })
      .catch((e) => {
        if (alive) setError(messageOf(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [profile?.city, profile?.diet, profile?.budget, profile?.allergens.join(","), refreshKey]);

  const hasFilters = Boolean(
    searchQuery ||
      selectedCuisine ||
      selectedDiet ||
      selectedPriceBand !== null ||
      extraAllergens.length > 0 ||
      activeFilters.length > 0,
  );

  // Run real backend search whenever search/cuisine/filters change.
  useEffect(() => {
    if (!hasFilters) {
      setFiltered(null);
      return;
    }
    let alive = true;
    const params = new URLSearchParams({ include_closed: "true", limit: "50" });
    if (searchQuery) params.set("q", searchQuery);
    if (selectedCuisine) params.set("cuisine", selectedCuisine);
    if (selectedDiet) params.set("diet_filter", selectedDiet);
    if (selectedPriceBand !== null) params.set("price_band", String(selectedPriceBand));
    for (const allergen of extraAllergens) params.append("exclude_allergens", allergen);
    if (activeFilters.includes("fast")) params.set("max_eta", "30");
    if (activeFilters.includes("spicy")) params.set("min_spice", "4");
    if (activeFilters.includes("mild")) params.set("max_spice", "1");
    if (activeFilters.includes("rated")) params.set("min_rating", "4.0");
    if (activeFilters.includes("budget150")) params.set("max_total", "150");
    else if (activeFilters.includes("budget300")) params.set("max_total", "300");

    api<SearchResponse>("GET", `restaurants?${params.toString()}`)
      .then((res) => { if (alive) setFiltered(res); })
      .catch((e) => { if (alive) setError(messageOf(e)); });
    return () => { alive = false; };
  }, [
    searchQuery,
    selectedCuisine,
    selectedDiet,
    selectedPriceBand,
    extraAllergens.join(","),
    activeFilters,
    hasFilters,
    profile?.city,
    profile?.diet,
    profile?.budget,
    profile?.allergens.join(","),
  ]);

  // Real cuisine counts computed directly from the selected city's restaurants.
  const cuisineStats = useMemo(() => {
    const map = new Map<string, { open: number; total: number }>();
    for (const c of CUISINES) map.set(c, { open: 0, total: 0 });
    for (const r of cityAll) {
      const cur = map.get(r.cuisine) ?? { open: 0, total: 0 };
      cur.total += 1;
      if (r.open !== false) cur.open += 1;
      map.set(r.cuisine, cur);
    }
    return CUISINES.map((c) => ({ name: c, ...map.get(c)! }));
  }, [cityAll]);

  const openRestaurants = useMemo(() => cityAll.filter((r) => r.open !== false && r.matching_dishes > 0), [cityAll]);
  const fastPicks = useMemo(
    () =>
      [...openRestaurants]
        .filter((r) => r.eta_minutes <= 30)
        .sort((a, b) => a.eta_minutes - b.eta_minutes || b.rating - a.rating)
        .slice(0, 4),
    [openRestaurants],
  );
  const spicyPicks = useMemo(() => {
    const items: { dish: Restaurant["dishes"][number]; restaurant: Restaurant }[] = [];
    for (const r of openRestaurants) {
      for (const d of r.dishes) {
        if (d.spice_level >= 4) items.push({ dish: d, restaurant: r });
      }
    }
    return items.sort((a, b) => b.dish.rating - a.dish.rating).slice(0, 4);
  }, [openRestaurants]);

  const displayedRestaurants = filtered ? filtered.restaurants : cityAll;

  function toggleFilter(chip: FilterChip) {
    setActiveFilters((prev) => {
      if (prev.includes(chip)) return prev.filter((c) => c !== chip);
      if (chip === "spicy") return [...prev.filter((c) => c !== "mild"), chip];
      if (chip === "mild") return [...prev.filter((c) => c !== "spicy"), chip];
      if (chip === "budget150") return [...prev.filter((c) => c !== "budget300"), chip];
      if (chip === "budget300") return [...prev.filter((c) => c !== "budget150"), chip];
      return [...prev, chip];
    });
  }

  function toggleExtraAllergen(allergen: string) {
    if (profile?.allergens.includes(allergen)) return; // profile allergens stay enforced
    setExtraAllergens((prev) =>
      prev.includes(allergen) ? prev.filter((a) => a !== allergen) : [...prev, allergen],
    );
  }

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    onSearchQuery(localSearch.trim());
  }

  function submitGenie(e: FormEvent) {
    e.preventDefault();
    const trimmed = genieInput.trim();
    if (!trimmed) return onAskGenie();
    onAskGenie(trimmed);
    setGenieInput("");
  }

  function clearAllFilters() {
    setLocalSearch("");
    onSearchQuery("");
    setSelectedCuisine("");
    setSelectedDiet("");
    setSelectedPriceBand(null);
    setExtraAllergens([]);
    setActiveFilters([]);
  }

  async function quickAdd(dishId: string, restaurantId: string, restaurantName: string) {
    setAddingId(dishId);
    try {
      await onAddDish(dishId, restaurantId, restaurantName);
    } finally {
      setAddingId(null);
    }
  }

  const dietLabel =
    profile?.diet === "jain"
      ? "Jain"
      : profile?.diet === "eggetarian"
        ? "Eggetarian"
        : profile?.diet === "nonveg"
          ? "Non-veg"
          : "Vegetarian";

  const cartQtyMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of cart?.items ?? []) m.set(i.dish_id, i.quantity);
    return m;
  }, [cart]);

  return (
    <div className="space-y-8 pb-6">
      {/* First viewport: functional food-first ordering + Genie concierge bar */}
      <section className="rounded-3xl border border-sand bg-cream-soft p-5 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-paprika">
                <PinIcon className="size-3.5" />
                {profile?.city ?? "Bengaluru"}
              </span>
              <span className="text-sand-strong">·</span>
              <button
                type="button"
                onClick={onOpenProfile}
                className="badge-herb hover:opacity-90"
              >
                <ShieldIcon className="size-3" />
                {dietLabel}
                {profile && profile.allergens.length > 0 &&
                  ` · No ${profile.allergens.map((a) => ALLERGEN_LABELS[a] ?? words(a)).join(", ")}`}
                {profile?.budget ? ` · ≤ ${rupees(profile.budget)}` : ""}
              </button>
            </div>
            <h1 className="mt-2.5 text-3xl font-extrabold leading-tight text-ink sm:text-4xl">
              What&rsquo;s cooking today?
            </h1>
            <p className="mt-1.5 text-sm text-ink-soft sm:text-base">
              Pick a kitchen below or tell Genie your craving — in English or Hinglish.
            </p>
          </div>

          <form
            onSubmit={submitGenie}
            className="w-full max-w-lg rounded-2xl border border-sand-strong bg-surface p-2 shadow-[var(--shadow-card)]"
          >
            <div className="flex items-center gap-2">
              <ChatBubbleIcon className="ml-2 size-5 shrink-0 text-paprika" />
              <input
                type="text"
                value={genieInput}
                onChange={(e) => setGenieInput(e.target.value)}
                placeholder="What are you craving?"
                aria-label="Ask Genie to find food"
                maxLength={1000}
                className="min-w-0 flex-1 bg-transparent py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none"
              />
              <button type="submit" className="btn-primary shrink-0 !rounded-xl !px-4 !py-2">
                Ask Genie
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_GENIE_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onAskGenie(p)}
                  className="shrink-0 rounded-full bg-cream-soft px-2.5 py-1 text-xs font-medium text-ink-soft transition-colors hover:bg-paprika-soft hover:text-paprika"
                >
                  {p}
                </button>
              ))}
            </div>
          </form>
        </div>

        {/* Mobile/tablet inline food search */}
        <form onSubmit={submitSearch} className="relative mt-4 flex gap-2 lg:hidden" role="search">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-faint" />
          <input
            type="search"
            value={localSearch}
            onChange={(e) => {
              setLocalSearch(e.target.value);
              if (e.target.value === "" && searchQuery !== "") onSearchQuery("");
            }}
            placeholder="Search dishes or kitchens"
            aria-label="Search dishes or restaurants"
            className="field flex-1 pl-10"
          />
          <button type="submit" className="btn-secondary shrink-0">
            Search
          </button>
        </form>
      </section>

      {error && <p className="alert-error" role="alert">{error}</p>}

      {/* Cuisine discovery — uses real city counts */}
      <section aria-labelledby="cuisine-heading">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 id="cuisine-heading" className="text-xl font-bold text-ink">
            Explore by cuisine
          </h2>
          {selectedCuisine && (
            <button
              type="button"
              onClick={() => setSelectedCuisine("")}
              className="text-xs font-semibold text-paprika underline underline-offset-2"
            >
              Clear cuisine
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {cuisineStats.map((c) => {
            const active = selectedCuisine === c.name;
            const unavailable = !loading && c.open === 0;
            return (
              <button
                key={c.name}
                type="button"
                disabled={c.total === 0}
                onClick={() => setSelectedCuisine(active ? "" : c.name)}
                className={`group flex flex-col overflow-hidden rounded-2xl border text-left transition-all ${
                  active
                    ? "border-paprika bg-paprika-soft ring-1 ring-paprika"
                    : unavailable
                      ? "border-sand bg-cream-soft/70 opacity-60"
                      : "border-sand bg-surface hover:border-sand-strong hover:shadow-[var(--shadow-card)]"
                } disabled:cursor-not-allowed`}
                title={
                  c.total === 0
                    ? `No ${c.name} restaurants in ${profile?.city ?? "this city"}`
                    : unavailable
                      ? `All ${c.name} restaurants here are closed`
                      : `${c.open} open in ${profile?.city ?? "this city"}`
                }
              >
                <FoodImage
                  src={cuisineImage(c.name)}
                  alt={`${c.name} representative photo`}
                  cuisine={c.name}
                  aspect="aspect-[4/3]"
                  className={unavailable ? "grayscale-[0.5]" : ""}
                />
                <div className="px-2.5 py-2">
                  <span className="block truncate text-xs font-bold text-ink">{c.name}</span>
                  <span className="block text-[11px] text-ink-soft tabular-nums">
                    {loading
                      ? "—"
                      : c.total === 0
                        ? "Not in city"
                        : c.open === 0
                          ? "Closed"
                          : `${c.open} open`}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Personalized real order history (G2) — shown ONLY when genuine orders exist */}
      {!hasFilters && personalization && personalization.order_count > 0 && personalization.frequent_dishes.length > 0 && (
        <section aria-labelledby="order-again-heading" className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 id="order-again-heading" className="text-xl font-bold text-ink">
                Order again
              </h2>
              <p className="text-xs text-ink-soft">
                From your actual past orders — checked against your current diet & allergen limits.
                {personalization.excluded_from_history > 0 &&
                  ` ${personalization.excluded_from_history} older items hidden due to current restrictions.`}
              </p>
            </div>
            {personalization.usual_restaurant && (
              <button
                type="button"
                onClick={() => onAskGenie("Order my usual")}
                className="chip hover:border-paprika hover:text-paprika"
              >
                Ask Genie for my usual
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {personalization.frequent_dishes.slice(0, 6).map((d) => {
              const qty = cartQtyMap.get(d.dish_id) ?? 0;
              return (
                <article key={d.dish_id} className="group surface-card flex gap-3 p-3">
                  <FoodImage
                    dishName={d.name}
                    cuisine={d.cuisine}
                    alt={`${d.name} representative photo`}
                    aspect="aspect-square"
                    className="size-20 shrink-0 rounded-xl"
                  />
                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <DietMark type={d.veg_type} jain={d.jain_friendly} />
                        <span className="truncate text-sm font-bold text-ink">{d.name}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenRestaurant(d.restaurant_id)}
                        className="block truncate text-xs text-ink-soft hover:text-paprika hover:underline"
                      >
                        {d.restaurant_name} · Ordered {d.times_ordered}×
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-sm font-bold tabular-nums text-ink">
                        {rupees(d.price)}
                      </span>
                      <button
                        type="button"
                        disabled={addingId === d.dish_id || !d.within_budget}
                        onClick={() => quickAdd(d.dish_id, d.restaurant_id, d.restaurant_name)}
                        className="btn-primary !rounded-lg !px-3 !py-1.5 !text-xs"
                      >
                        {!d.within_budget
                          ? "Over budget"
                          : addingId === d.dish_id
                            ? "Adding…"
                            : qty > 0
                              ? `Add (${qty} in cart)`
                              : "Add again"}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter bar */}
      <section aria-label="Filter restaurants and dishes" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => toggleFilter("fast")}
            className={`chip ${activeFilters.includes("fast") ? "chip-active" : ""}`}
          >
            <ClockIcon className="size-3.5" />
            Under 30 min
          </button>
          <button
            type="button"
            onClick={() => toggleFilter("budget150")}
            className={`chip ${activeFilters.includes("budget150") ? "chip-active" : ""}`}
          >
            Under ₹150
          </button>
          <button
            type="button"
            onClick={() => toggleFilter("budget300")}
            className={`chip ${activeFilters.includes("budget300") ? "chip-active" : ""}`}
          >
            Under ₹300
          </button>
          <button
            type="button"
            onClick={() => toggleFilter("spicy")}
            className={`chip ${activeFilters.includes("spicy") ? "chip-active" : ""}`}
          >
            Spicy (4–5)
          </button>
          <button
            type="button"
            onClick={() => toggleFilter("mild")}
            className={`chip ${activeFilters.includes("mild") ? "chip-active" : ""}`}
          >
            Mild (0–1)
          </button>
          <button
            type="button"
            onClick={() => toggleFilter("rated")}
            className={`chip ${activeFilters.includes("rated") ? "chip-active" : ""}`}
          >
            <StarIcon className="size-3.5 text-mustard" />
            Rated 4.0+
          </button>
          <button
            type="button"
            onClick={() => setShowAllergenFilters((v) => !v)}
            className={`chip ${extraAllergens.length > 0 || showAllergenFilters ? "chip-active" : ""}`}
            aria-expanded={showAllergenFilters}
          >
            <ShieldIcon className="size-3.5" />
            Allergens{extraAllergens.length > 0 ? ` (+${extraAllergens.length})` : ""}
          </button>
          {hasFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="ml-1 text-xs font-semibold text-paprika underline underline-offset-2"
            >
              Reset all
            </button>
          )}
        </div>

        {/* Diet (tighten-only) + price band row */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by diet">
            <span className="font-semibold text-ink-soft">Diet:</span>
            {DIET_CHIPS.map(({ value, label }) => {
              const profileIdx = DIET_ORDER.indexOf(profile?.diet ?? "veg");
              const chipIdx = DIET_ORDER.indexOf(value);
              const disabled = chipIdx > profileIdx;
              const active = selectedDiet === value;
              return (
                <button
                  key={value}
                  type="button"
                  disabled={disabled}
                  onClick={() => setSelectedDiet(active ? "" : value)}
                  title={
                    disabled
                      ? `Wider than your ${dietLabel} profile — change diet in Profile`
                      : `Filter to ${label} dishes`
                  }
                  className={`rounded-full border px-2.5 py-1 font-medium transition-colors ${
                    active
                      ? "border-paprika bg-paprika text-white"
                      : disabled
                        ? "cursor-not-allowed border-sand bg-cream-soft/60 text-ink-faint opacity-60"
                        : "border-sand bg-surface text-ink-soft hover:border-sand-strong hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by price band">
            <span className="font-semibold text-ink-soft">Price tier:</span>
            {PRICE_BANDS.map((pb) => {
              const active = selectedPriceBand === pb.value;
              return (
                <button
                  key={pb.value}
                  type="button"
                  onClick={() => setSelectedPriceBand(active ? null : pb.value)}
                  title={pb.title}
                  className={`rounded-full border px-2.5 py-1 font-medium tabular-nums transition-colors ${
                    active
                      ? "border-paprika bg-paprika text-white"
                      : "border-sand bg-surface text-ink-soft hover:border-sand-strong hover:text-ink"
                  }`}
                >
                  {pb.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Collapsible extra allergen exclusion chips (profile allergens remain locked) */}
        {showAllergenFilters && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-sand bg-cream-soft p-3 text-xs">
            <span className="mr-1 font-semibold text-ink-soft">Exclude:</span>
            {ALLERGENS.map((allergen) => {
              const locked = Boolean(profile?.allergens.includes(allergen));
              const active = locked || extraAllergens.includes(allergen);
              return (
                <button
                  key={allergen}
                  type="button"
                  disabled={locked}
                  onClick={() => toggleExtraAllergen(allergen)}
                  title={
                    locked
                      ? "Always excluded by your profile (edit in Profile)"
                      : `Hide dishes containing ${ALLERGEN_LABELS[allergen]}`
                  }
                  className={`rounded-full border px-2.5 py-1 font-medium transition-colors ${
                    locked
                      ? "cursor-not-allowed border-paprika/40 bg-paprika-soft text-paprika"
                      : active
                        ? "border-paprika bg-paprika text-white"
                        : "border-sand bg-surface text-ink-soft hover:border-sand-strong hover:text-ink"
                  }`}
                >
                  No {ALLERGEN_LABELS[allergen]}
                  {locked ? " (profile)" : ""}
                </button>
              );
            })}
          </div>
        )}

        {/* Highlighted curated rows on unfiltered view when real data exists */}
        {!hasFilters && !loading && fastPicks.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-xl font-bold text-ink">Ready in under 30 minutes</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {fastPicks.map((r) => (
                <RestaurantCard key={r.id} restaurant={r} onOpen={onOpenRestaurant} />
              ))}
            </div>
          </div>
        )}

        {!hasFilters && !loading && spicyPicks.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-xl font-bold text-ink">Something spicy</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {spicyPicks.map(({ dish, restaurant }) => (
                <article
                  key={dish.id}
                  className="group surface-card flex flex-col overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => onOpenRestaurant(restaurant.id)}
                    className="block text-left"
                  >
                    <FoodImage
                      dishName={dish.name}
                      cuisine={restaurant.cuisine}
                      alt={`${dish.name} representative photo`}
                      aspect="aspect-[16/10]"
                    />
                  </button>
                  <div className="flex flex-1 flex-col p-3">
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 text-sm font-bold text-ink">
                        <DietMark type={dish.veg_type} jain={dish.jain_friendly} />
                        <span className="truncate">{dish.name}</span>
                      </span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-ink">
                        {rupees(dish.price)}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-ink-soft">
                      {restaurant.name} · {dish.eta_minutes} min
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2 pt-1">
                      <SpiceMeter level={dish.spice_level} />
                      <button
                        type="button"
                        disabled={addingId === dish.id}
                        onClick={() => quickAdd(dish.id, restaurant.id, restaurant.name)}
                        className="btn-secondary !rounded-lg !px-2.5 !py-1 !text-xs font-semibold text-paprika"
                      >
                        {addingId === dish.id ? "Adding…" : "Add"}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Main restaurant directory / search results */}
      <section aria-labelledby="restaurants-heading" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="restaurants-heading" className="text-xl font-bold text-ink">
            {hasFilters
              ? `Matching kitchens in ${profile?.city ?? ""}`
              : `All restaurants in ${profile?.city ?? ""}`}
          </h2>
          <span className="text-xs font-medium text-ink-soft tabular-nums">
            {loading
              ? "Loading…"
              : `${displayedRestaurants.length} shown · ${
                  displayedRestaurants.filter((r) => r.open !== false).length
                } open`}
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="surface-card h-64 animate-pulse bg-cream-deep/60" />
            ))}
          </div>
        ) : displayedRestaurants.length === 0 ? (
          <div className="surface-card px-6 py-10 text-center">
            <h3 className="text-lg font-bold text-ink">No exact match in {profile?.city}</h3>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-soft">
              We don&rsquo;t invent dishes or relax your diet, allergy, or budget rules. Try adjusting a filter or ask Genie for the closest safe alternative.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2.5">
              {hasFilters && (
                <button type="button" className="btn-secondary" onClick={clearAllFilters}>
                  Clear filters
                </button>
              )}
              <button
                type="button"
                className="btn-primary"
                onClick={() =>
                  onAskGenie(
                    searchQuery
                      ? `Find something similar to ${searchQuery} that fits my profile`
                      : selectedCuisine
                        ? `I wanted ${selectedCuisine} but nothing matches — show me the closest safe alternative`
                        : "Suggest safe dishes that fit my preferences",
                  )
                }
              >
                Ask Genie for alternatives
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {displayedRestaurants.map((r) => (
              <RestaurantCard key={r.id} restaurant={r} onOpen={onOpenRestaurant} />
            ))}
          </div>
        )}
      </section>

      <footer className="border-t border-sand pt-4 text-xs text-ink-soft">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            Twiggy · Good food. On your terms. · {REPRESENTATIVE_IMAGE_NOTE}
          </span>
          <span>
            Based on listed allergens only; cross-contamination is not known. Simulated demo ordering.
          </span>
        </div>
      </footer>
    </div>
  );
}

function RestaurantCard({
  restaurant: r,
  onOpen,
}: {
  restaurant: Restaurant;
  onOpen: (id: string) => void;
}) {
  const closed = r.open === false;
  return (
    <button
      type="button"
      onClick={() => onOpen(r.id)}
      className="group surface-card flex h-full flex-col overflow-hidden text-left transition-all hover:border-sand-strong hover:shadow-[var(--shadow-lift)]"
    >
      <div className="relative">
        <FoodImage
          cuisine={r.cuisine}
          alt={`${r.name} — ${r.cuisine} representative photo`}
          aspect="aspect-[16/10]"
          className={closed ? "grayscale-[0.65] opacity-80" : ""}
        />
        <span
          className={`absolute top-2.5 left-2.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold shadow-xs ${
            closed
              ? "bg-ink text-cream"
              : "bg-surface/95 text-ink"
          }`}
        >
          {closed ? "Closed" : `${r.eta_minutes} min`}
        </span>
        <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded-full bg-surface/95 px-2 py-0.5 text-xs font-bold text-ink tabular-nums shadow-xs">
          <StarIcon className="size-3 text-mustard" />
          {r.rating.toFixed(1)}
        </span>
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-1 text-base font-bold text-ink group-hover:text-paprika">
            {r.name}
          </h3>
        </div>
        <p className="mt-0.5 text-xs font-medium text-ink-soft">
          {r.cuisine} · {r.distance_km.toFixed(1)} km
          {r.open_hours ? ` · ${r.open_hours}` : ""}
        </p>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-1.5 pt-3 text-xs">
          {closed ? (
            <span className="badge-error">Not accepting orders</span>
          ) : r.matching_dishes > 0 ? (
            <span className="badge-herb tabular-nums">
              {r.matching_dishes} safe {r.matching_dishes === 1 ? "dish" : "dishes"}
            </span>
          ) : (
            <span className="text-ink-soft">No matching dishes</span>
          )}

          {!closed && r.min_price !== null && r.min_price !== undefined && (
            <span className="font-semibold text-ink tabular-nums">
              From {rupees(r.min_price)}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
