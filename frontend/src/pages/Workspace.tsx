import { Cart, Personalization, Profile } from "../types";
import { rupees } from "../api";
import CartPanel from "../components/Cart";
import Chat from "../components/Chat";

interface Props {
  version: number;
  active: boolean;
  cart: Cart | null;
  profile: Profile | null;
  personalization: Personalization | null;
  queuedPrompt: string | null;
  onPromptConsumed: () => void;
  onCart: (cart: Cart) => void;
  onEdited: () => void;
  onOrderPlaced: (orderId?: string) => void;
  onOrders: () => void;
  onOpenRestaurant: (restaurantId: string) => void;
  onOpenProfile: () => void;
  onOpenCartDrawer: () => void;
  refreshKey: string;
}

export default function Workspace({
  version,
  active,
  cart,
  profile,
  personalization,
  queuedPrompt,
  onPromptConsumed,
  onCart,
  onEdited,
  onOrderPlaced,
  onOrders,
  onOpenRestaurant,
  onOpenProfile,
  onOpenCartDrawer,
  refreshKey,
}: Props) {
  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
      <div className="min-w-0 space-y-2.5">
        <Chat
          edits={version}
          cart={cart}
          profile={profile}
          personalization={personalization}
          queuedPrompt={queuedPrompt}
          onPromptConsumed={onPromptConsumed}
          onCart={onCart}
          onEdited={onEdited}
          onOrderPlaced={(id) => onOrderPlaced(id)}
          onOrders={onOrders}
          onOpenRestaurant={onOpenRestaurant}
          onOpenProfile={onOpenProfile}
          active={active}
        />

        {/* Compact mobile cart trigger below Genie when cart has items */}
        {itemCount > 0 && (
          <button
            type="button"
            onClick={onOpenCartDrawer}
            className="flex w-full items-center justify-between rounded-2xl bg-ink px-4 py-3 text-sm font-semibold text-cream shadow-[var(--shadow-card)] lg:hidden"
          >
            <span className="tabular-nums">
              {itemCount} {itemCount === 1 ? "item" : "items"} · {rupees(cart!.total)}
            </span>
            <span className="text-mustard">View cart →</span>
          </button>
        )}
      </div>

      {/* Persistent live cart panel on desktop */}
      <aside className="sticky top-[4.5rem] hidden lg:block">
        <CartPanel
          active={active}
          refreshKey={refreshKey}
          cart={cart}
          profile={profile}
          onCart={onCart}
          onEdited={onEdited}
          onOrderPlaced={onOrderPlaced}
          onOrders={onOrders}
          onOpenRestaurant={onOpenRestaurant}
        />
      </aside>
    </div>
  );
}
