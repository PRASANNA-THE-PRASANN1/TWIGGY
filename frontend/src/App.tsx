import { useCallback, useEffect, useState } from "react";
import { api, messageOf, session } from "./api";
import CartPanel, { CartDrawer } from "./components/Cart";
import Header, { Page } from "./components/Header";
import Auth, { ProfilePage } from "./pages/Auth";
import Explore from "./pages/Explore";
import Orders from "./pages/Orders";
import RestaurantMenu from "./pages/RestaurantMenu";
import Workspace from "./pages/Workspace";
import { Cart, Personalization, Profile } from "./types";

function parseHash(): { page: Page; restaurantId: string | null } {
  const raw = window.location.hash.replace(/^#\/?/, "");
  if (raw.startsWith("restaurant/")) {
    const id = raw.slice("restaurant/".length).trim();
    if (/^R\d{3}$/.test(id)) return { page: "restaurant", restaurantId: id };
  }
  if (raw === "genie") return { page: "genie", restaurantId: null };
  if (raw === "orders") return { page: "orders", restaurantId: null };
  if (raw === "profile") return { page: "profile", restaurantId: null };
  return { page: "explore", restaurantId: null };
}

export default function App() {
  const [signedIn, setSignedIn] = useState(() => !!session.get());
  const initialRoute = parseHash();
  const [page, setPage] = useState<Page>(initialRoute.page);
  const [restaurantId, setRestaurantId] = useState<string | null>(initialRoute.restaurantId);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [personalization, setPersonalization] = useState<Personalization | null>(null);
  const [version, setVersion] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [queuedPrompt, setQueuedPrompt] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);

  const showToast = useCallback((msg: string, kind: "ok" | "err" = "ok") => {
    setToast({ msg, kind });
    window.setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3200);
  }, []);

  const refreshAccount = useCallback(() => {
    if (!session.get()) return;
    api<Profile>("GET", "profile").then(setProfile).catch(() => {});
    api<Cart>("GET", "cart").then(setCart).catch(() => {});
    api<Personalization>("GET", "personalization").then(setPersonalization).catch(() => {});
  }, []);

  useEffect(() => {
    const out = () => {
      setSignedIn(false);
      setProfile(null);
      setCart(null);
      setPersonalization(null);
      setPage("explore");
      setRestaurantId(null);
      setCartDrawerOpen(false);
      window.location.hash = "";
    };
    window.addEventListener("signed-out", out);
    return () => window.removeEventListener("signed-out", out);
  }, []);

  useEffect(() => {
    if (signedIn) refreshAccount();
  }, [signedIn, refreshAccount]);

  useEffect(() => {
    const onHash = () => {
      const next = parseHash();
      setPage(next.page);
      setRestaurantId(next.restaurantId);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const navigate = useCallback((next: Page, restId: string | null = null) => {
    setPage(next);
    if (next === "restaurant" && restId) {
      setRestaurantId(restId);
      window.location.hash = `#/restaurant/${restId}`;
    } else {
      window.location.hash = `#/${next}`;
    }
    window.scrollTo({ top: 0 });
  }, []);

  const openRestaurant = useCallback(
    (id: string) => navigate("restaurant", id),
    [navigate],
  );

  const askGenie = useCallback(
    (prompt?: string) => {
      if (prompt) setQueuedPrompt(prompt);
      navigate("genie");
    },
    [navigate],
  );

  const handleEdited = useCallback(() => setVersion((v) => v + 1), []);

  const handleOrderPlaced = useCallback(() => {
    setVersion((v) => v + 1);
    setCartDrawerOpen(false);
    refreshAccount();
    showToast("Order placed! Simulated live tracking started.");
  }, [refreshAccount, showToast]);

  const handleProfileSaved = useCallback((updated: Profile) => {
    setProfile(updated);
    setVersion((v) => v + 1);
    api<Cart>("GET", "cart").then(setCart).catch(() => {});
    api<Personalization>("GET", "personalization").then(setPersonalization).catch(() => {});
  }, []);

  const quickAddDish = useCallback(
    async (dishId: string, _restaurantId: string, restaurantName: string) => {
      try {
        const updated = await api<Cart>("POST", "cart/items", {
          dish_id: dishId,
          quantity: 1,
        });
        setCart(updated);
        handleEdited();
        showToast(`Added to cart from ${restaurantName}`);
      } catch (e) {
        showToast(messageOf(e), "err");
      }
    },
    [handleEdited, showToast],
  );

  if (!signedIn) {
    return (
      <Auth
        onSignedIn={() => {
          setSignedIn(true);
          navigate("explore");
        }}
      />
    );
  }

  const cartCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;
  const refreshKey = `${version}-${profile?.city ?? ""}-${profile?.diet ?? ""}-${profile?.budget ?? ""}-${page}`;

  return (
    <div className="min-h-screen bg-cream pb-20 md:pb-0">
      <Header
        page={page}
        onNavigate={(p) => navigate(p)}
        profile={profile}
        onProfileUpdated={handleProfileSaved}
        searchText={searchQuery}
        onSearchSubmit={setSearchQuery}
        cartCount={cartCount}
        cartTotal={cart?.total ?? 0}
        onOpenCart={() => setCartDrawerOpen(true)}
      />

      <main className="mx-auto max-w-7xl px-4 py-5 md:px-6 md:py-6">
        {page === "explore" && (
          <Explore
            profile={profile}
            cart={cart}
            searchQuery={searchQuery}
            onSearchQuery={setSearchQuery}
            onOpenRestaurant={openRestaurant}
            onAskGenie={askGenie}
            onAddDish={quickAddDish}
            onOpenProfile={() => navigate("profile")}
            refreshKey={refreshKey}
          />
        )}

        {page === "restaurant" && restaurantId && (
          <RestaurantMenu
            restaurantId={restaurantId}
            cart={cart}
            onBack={() => navigate("explore")}
            onCart={setCart}
            onEdited={handleEdited}
            onOpenCart={() => setCartDrawerOpen(true)}
          />
        )}

        {/* Genie stays mounted after first mount so multi-turn conversations survive tab switches. */}
        <div hidden={page !== "genie"}>
          <Workspace
            version={version}
            active={page === "genie"}
            cart={cart}
            profile={profile}
            personalization={personalization}
            queuedPrompt={queuedPrompt}
            onPromptConsumed={() => setQueuedPrompt(null)}
            onCart={setCart}
            onEdited={handleEdited}
            onOrderPlaced={handleOrderPlaced}
            onOrders={() => navigate("orders")}
            onOpenRestaurant={openRestaurant}
            onOpenProfile={() => navigate("profile")}
            onOpenCartDrawer={() => setCartDrawerOpen(true)}
            refreshKey={refreshKey}
          />
        </div>

        {page === "orders" && (
          <Orders
            onCartChanged={() => {
              handleEdited();
              api<Cart>("GET", "cart").then(setCart).catch(() => {});
            }}
            onExplore={() => navigate("explore")}
            onOpenRestaurant={openRestaurant}
          />
        )}

        {page === "profile" && (
          <ProfilePage
            profile={profile}
            cart={cart}
            onSaved={handleProfileSaved}
            onOrders={() => navigate("orders")}
          />
        )}
      </main>

      <CartDrawer open={cartDrawerOpen} onClose={() => setCartDrawerOpen(false)}>
        <CartPanel
          compact
          active={cartDrawerOpen}
          refreshKey={`${refreshKey}-${cartDrawerOpen}`}
          cart={cart}
          profile={profile}
          onCart={setCart}
          onEdited={handleEdited}
          onOrderPlaced={handleOrderPlaced}
          onOrders={() => navigate("orders")}
          onOpenRestaurant={(id) => {
            setCartDrawerOpen(false);
            openRestaurant(id);
          }}
        />
      </CartDrawer>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-20 right-4 z-50 max-w-sm rounded-xl px-4 py-2.5 text-sm font-medium shadow-[var(--shadow-lift)] ${
            toast.kind === "err"
              ? "bg-error text-white"
              : "bg-ink text-cream"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
