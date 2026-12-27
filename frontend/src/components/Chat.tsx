import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { api, messageOf, rupees, send, words } from "../api";
import { readEvents, useStream } from "../hooks/useStream";
import {
  READ_VOICE_OPTIONS,
  ReadVoiceChoice,
  SPEECH_LANGUAGES,
  SpeechLanguage,
  loadReadVoiceChoice,
  useSpeechInput,
  useSpeechOutput,
} from "../hooks/useVoice";
import {
  ALLERGEN_LABELS,
  Cart,
  Dish,
  Order,
  Personalization,
  Profile,
  Restaurant,
  Summary,
} from "../types";
import { Ticket } from "./Cart";
import FoodImage from "./FoodImage";
import {
  AlertIcon,
  CheckIcon,
  DietMark,
  MicIcon,
  SendIcon,
  ShieldIcon,
  SpiceMeter,
  StarIcon,
  StopIcon,
  VolumeIcon,
} from "./Icons";

interface Step {
  name: string;
  args: object;
  ok?: boolean;
  code?: string | null;
  ms?: number;
}

interface RecommendedDish {
  dish: Dish;
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  reason: string;
}

interface Confirmation extends Summary {
  stage: "order" | "high_value";
  edits: number;
}

interface Message {
  from: "you" | "genie";
  text: string;
  steps: Step[];
  recommendations: RecommendedDish[];
  confirmation?: Confirmation;
  error?: string;
  orderId?: string;
  liveOrder?: Order;
}

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: "Finding nearby kitchens",
  get_menu: "Checking suitable menu items",
  add_to_cart: "Adding to your cart",
  view_cart: "Checking your cart",
  update_cart_item: "Updating item quantity",
  remove_from_cart: "Removing from your cart",
  replace_cart_item: "Swapping dish in cart",
  preview_order: "Preparing your order preview",
  place_order: "Placing your confirmed order",
  list_orders: "Checking your order history",
  track_order: "Checking order status",
  cancel_order: "Cancelling order",
  get_restaurant_contact: "Fetching demo contact details",
  report_order_issue: "Logging simulated support ticket",
  list_support_tickets: "Checking your support tickets",
};

const BASE_SUGGESTIONS = [
  "Something spicy under ₹300",
  "Jain-friendly dinner",
  "Find something ready in 25 minutes",
  "Kuch light aur tasty",
  "Paneer chahiye, zyada spicy nahi",
];

// The ticket already lists items, so trim duplicate plain-text copy of the same summary.
const SUMMARY_START = /(^|\n)(Order summary|ऑर्डर सारांश),/;
const FINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);

interface Props {
  edits: number;
  cart: Cart | null;
  profile: Profile | null;
  personalization: Personalization | null;
  queuedPrompt: string | null;
  onPromptConsumed: () => void;
  onCart: (cart: Cart) => void;
  onEdited: () => void;
  onOrderPlaced: (orderId: string) => void;
  onOrders: () => void;
  onOpenRestaurant: (restaurantId: string) => void;
  onOpenProfile: () => void;
  active: boolean;
}

function LiveOrderTrackerCard({
  orderId,
  onOrders,
}: {
  orderId: string;
  onOrders: () => void;
}) {
  const [order, setOrder] = useState<Order | null>(null);
  const status = order?.status ?? "PLACED";
  const live = !FINAL_STATUSES.has(status);

  useEffect(() => {
    const controller = new AbortController();
    let retry = 0;
    async function watch() {
      try {
        const response = await send("GET", `orders/${orderId}/events`, undefined, controller.signal);
        await readEvents(response, (_, data) => setOrder(data));
      } catch {
        /* reconnect below if still live */
      }
      if (!controller.signal.aborted && live) {
        retry = window.setTimeout(watch, 4000);
      }
    }
    watch();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [orderId, live]);

  return (
    <div className="mt-3 max-w-md rounded-2xl border border-sand bg-surface p-3.5 shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-soft">
            Live status (simulated)
          </span>
          <p className="text-sm font-bold text-ink">
            {order?.restaurant.name ?? "Order confirmed"}
          </p>
        </div>
        <span
          className={status === "CANCELLED" ? "badge-error" : "badge-herb"}
          role="status"
        >
          {status === "OUT_FOR_DELIVERY" ? "On the way" : words(status)}
        </span>
      </div>

      {order && (
        <>
          <ol className="mt-3 grid grid-cols-5 gap-1 text-[10px]">
            {order.timeline.map((step) => (
              <li
                key={step.status}
                className={`border-t-4 pt-1 leading-tight ${
                  step.reached
                    ? status === "CANCELLED"
                      ? "border-error font-semibold text-error"
                      : "border-herb font-semibold text-ink"
                    : "border-sand text-ink-soft"
                }`}
              >
                {step.status === "OUT_FOR_DELIVERY" ? "On way" : words(step.status)}
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-ink-soft tabular-nums">
            Total {rupees(order.total)} · ETA ~{order.eta_minutes} min · ID {orderId.slice(0, 8)}
          </p>
        </>
      )}

      <button
        type="button"
        onClick={onOrders}
        className="mt-2.5 text-xs font-semibold text-paprika underline underline-offset-2"
      >
        Open order tracking & help
      </button>
    </div>
  );
}

function buildRecommendations(
  eventData: any,
  profile: Profile | null,
): RecommendedDish[] {
  const recs: RecommendedDish[] = [];
  const dietLabel =
    profile?.diet === "jain"
      ? "Jain-friendly"
      : profile?.diet === "eggetarian"
        ? "Eggetarian-safe"
        : profile?.diet === "nonveg"
          ? "Profile-safe"
          : "Veg";

  if (eventData.name === "search_restaurants" && Array.isArray(eventData.restaurants)) {
    const applied = eventData.applied ?? {};
    for (const r of (eventData.restaurants as Restaurant[]).slice(0, 4)) {
      for (const d of r.dishes.slice(0, 2)) {
        const parts = [dietLabel];
        if (applied.max_total && d.price <= applied.max_total) {
          parts.push(`within ${rupees(applied.max_total)}`);
        }
        if (d.spice_level >= 4) parts.push("spicy");
        else if (d.spice_level === 0) parts.push("no heat");
        parts.push(`${d.eta_minutes} min`);
        recs.push({
          dish: d,
          restaurantId: r.id,
          restaurantName: r.name,
          cuisine: r.cuisine,
          reason: parts.join(" · "),
        });
      }
    }
  } else if (eventData.name === "get_menu" && eventData.restaurant && Array.isArray(eventData.dishes)) {
    const r = eventData.restaurant;
    for (const d of (eventData.dishes as Dish[]).slice(0, 6)) {
      recs.push({
        dish: d,
        restaurantId: r.id,
        restaurantName: r.name,
        cuisine: r.cuisine,
        reason: `${dietLabel} · from ${r.name}`,
      });
    }
  }
  return recs.slice(0, 6);
}

export default function Chat({
  edits,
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
  active,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [cardError, setCardError] = useState("");
  const [addingId, setAddingId] = useState<string | null>(null);
  const conversation = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const { busy, start } = useStream();

  const [language, setLanguage] = useState<SpeechLanguage>(() => {
    try {
      const saved = localStorage.getItem("twiggy.voiceLang");
      return saved === "hi-IN" ? "hi-IN" : "en-IN";
    } catch {
      return "en-IN";
    }
  });
  const [readAloud, setReadAloud] = useState<boolean>(() => {
    try { return localStorage.getItem("twiggy.autoRead") === "true"; } catch { return false; }
  });

  const mic = useSpeechInput(language, setDraft);
  const voice = useSpeechOutput();
  const autoRead = useRef({ on: false, speak: voice.speak });
  autoRead.current = { on: readAloud && active, speak: voice.speak };

  const cartQty = useMemo(() => {
    const m = new Map<string, number>();
    for (const item of cart?.items ?? []) m.set(item.dish_id, item.quantity);
    return m;
  }, [cart]);

  // Turn off mic/speaker when navigating away; sync saved voice prefs when returning.
  useEffect(() => {
    if (!active) {
      mic.cancel();
      voice.stop();
    } else {
      voice.setVoiceChoice(loadReadVoiceChoice());
      try {
        const savedLang = localStorage.getItem("twiggy.voiceLang");
        if (savedLang === "hi-IN" || savedLang === "en-IN") setLanguage(savedLang);
        setReadAloud(localStorage.getItem("twiggy.autoRead") === "true");
      } catch {
        /* ignore storage errors */
      }
    }
  }, [active, mic.cancel, voice.stop, voice.setVoiceChoice]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, busy]);

  const patch = (change: (m: Message) => Partial<Message>) =>
    setMessages((all) =>
      all.map((m, i) => (i === all.length - 1 ? { ...m, ...change(m) } : m)),
    );

  async function say(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setDraft("");
    setCardError("");
    mic.cancel();
    voice.stop();
    let reply = "";
    setMessages((all) => [
      ...all,
      { from: "you", text: trimmed, steps: [], recommendations: [] },
      { from: "genie", text: "", steps: [], recommendations: [] },
    ]);
    let finished = false;
    try {
      await start(
        "chat/stream",
        { message: trimmed, conversation_id: conversation.current },
        (event, data) => {
          if (event === "tool_call_started") {
            patch((m) => ({
              steps: [...m.steps, { name: data.name, args: data.arguments ?? {} }],
            }));
          } else if (event === "tool_call_completed") {
            patch((m) => {
              const next = [...m.steps];
              for (let idx = next.length - 1; idx >= 0; idx -= 1) {
                if (next[idx].ok === undefined && next[idx].name === data.name) {
                  next[idx] = {
                    ...next[idx],
                    ok: data.ok,
                    code: data.error_code,
                    ms: data.duration_ms,
                  };
                  break;
                }
              }
              return { steps: next };
            });
          } else if (event === "tool_results") {
            const recs = buildRecommendations(data, profile);
            if (recs.length > 0) {
              patch((m) => {
                const seen = new Set(m.recommendations.map((r) => r.dish.id));
                const merged = [
                  ...m.recommendations,
                  ...recs.filter((r) => !seen.has(r.dish.id)),
                ].slice(0, 6);
                return { recommendations: merged };
              });
            }
          } else if (event === "cart_updated") {
            onCart(data);
          } else if (event === "confirmation_required") {
            patch(() => ({ confirmation: { ...data, edits } }));
          } else if (event === "order_placed") {
            patch(() => ({ orderId: data.order_id }));
            onOrderPlaced(data.order_id);
          } else if (event === "message_delta") {
            reply += data.text;
            patch(() => ({ text: reply }));
          } else if (event === "error") {
            patch(() => ({ error: data.message, confirmation: undefined }));
          } else if (event === "done") {
            conversation.current = data.conversation_id;
            finished = true;
          }
        },
      );
      if (!finished) throw new Error("The connection dropped. Send your message again.");
      if (reply && autoRead.current.on) autoRead.current.speak(reply);
    } catch (e) {
      patch(() => ({ error: messageOf(e), confirmation: undefined }));
    }
  }

  // Send a prompt triggered from Explore ("Ask Genie" bar or chip).
  useEffect(() => {
    if (active && queuedPrompt && !busy) {
      const p = queuedPrompt;
      onPromptConsumed();
      say(p);
    }
  }, [active, queuedPrompt, busy]);

  function submit(e: FormEvent) {
    e.preventDefault();
    say(draft);
  }

  function toggleMic() {
    if (mic.listening) return mic.stop();
    voice.stop();
    mic.start();
  }

  function toggleAutoRead(checked: boolean) {
    setReadAloud(checked);
    try { localStorage.setItem("twiggy.autoRead", String(checked)); } catch { /* ignore */ }
    if (!checked) voice.stop();
  }

  function changeLang(next: SpeechLanguage) {
    mic.cancel();
    setLanguage(next);
    try { localStorage.setItem("twiggy.voiceLang", next); } catch { /* ignore */ }
  }

  async function addRecommended(dishId: string) {
    setAddingId(dishId);
    setCardError("");
    try {
      const updated = await api<Cart>("POST", "cart/items", { dish_id: dishId, quantity: 1 });
      onCart(updated);
      onEdited();
    } catch (e) {
      setCardError(messageOf(e));
    } finally {
      setAddingId(null);
    }
  }

  const deliveryLabel = profile
    ? profile.address
      ? `${profile.address}, ${profile.city}`
      : `${profile.city} (city centre)`
    : undefined;

  const suggestions = useMemo(() => {
    const list = [...BASE_SUGGESTIONS];
    if (personalization && personalization.order_count > 0 && personalization.frequent_dishes.length > 0) {
      list.unshift("Order my usual");
    }
    return list;
  }, [personalization]);

  const dietChip =
    profile?.diet === "jain"
      ? "Jain"
      : profile?.diet === "eggetarian"
        ? "Eggetarian"
        : profile?.diet === "nonveg"
          ? "Non-veg"
          : "Vegetarian";

  return (
    <section
      className="surface-card flex h-[calc(100dvh-10.5rem)] min-h-[30rem] flex-col overflow-hidden md:h-[calc(100dvh-7.5rem)]"
      aria-label="Genie conversational ordering"
    >
      {/* Compact concierge header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand bg-cream-soft/70 px-4 py-2.5">
        <div className="min-w-0">
          <p className="font-display text-sm font-bold text-ink">Genie</p>
          <p className="truncate text-[11px] text-ink-soft">
            Uses your live preferences &amp; waits for confirmation before ordering
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={onOpenProfile}
            className="badge-herb hover:opacity-90"
            title="Edit dietary preferences, allergens, budget, or city"
          >
            <ShieldIcon className="size-3" />
            <span>
              {dietChip}
              {profile && profile.allergens.length > 0 &&
                ` · No ${profile.allergens.map((a) => ALLERGEN_LABELS[a] ?? words(a)).join(", ")}`}
              {profile?.budget ? ` · ${rupees(profile.budget)}` : ""}
              {profile?.city ? ` · ${profile.city}` : ""}
            </span>
          </button>

          {voice.supported && (
            <div className="inline-flex flex-wrap items-center gap-2 text-ink-soft">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={readAloud}
                  onChange={(e) => toggleAutoRead(e.target.checked)}
                  className="size-3.5 accent-paprika"
                />
                <span>Read aloud</span>
              </label>
              <select
                aria-label="Read aloud voice"
                className="rounded-lg border border-sand bg-surface px-2 py-1 text-xs font-medium text-ink"
                value={voice.voiceChoice}
                onChange={(e) => voice.setVoiceChoice(e.target.value as ReadVoiceChoice)}
              >
                {READ_VOICE_OPTIONS.map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable conversation */}
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-5" aria-live="polite">
        {!messages.length && (
          <div className="mx-auto max-w-xl py-4 sm:py-8">
            <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">
              What are you craving today?
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              Tell me what you feel like eating in English, Hinglish, or Hindi — or tap a quick suggestion below. I only recommend dishes that pass your profile rules.
            </p>

            {personalization && personalization.order_count > 0 && personalization.usual_restaurant && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sand bg-cream-soft px-4 py-3 text-xs">
                <div>
                  <span className="font-semibold text-ink">
                    Your usual: {personalization.frequent_dishes[0]?.name}
                  </span>
                  <span className="block text-ink-soft">
                    From {personalization.usual_restaurant.name} · {personalization.order_count} past{" "}
                    {personalization.order_count === 1 ? "order" : "orders"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => say("Order my usual")}
                  className="btn-secondary !py-1.5 !text-xs font-semibold text-paprika"
                >
                  Ask for it
                </button>
              </div>
            )}

            <div className="mt-5 flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => say(s)}
                  className="chip hover:border-paprika hover:bg-paprika-soft hover:text-paprika"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => {
          const latest = i === messages.length - 1;
          const open = m.confirmation && latest && !busy && m.confirmation.edits === edits;
          const text = m.confirmation ? m.text.split(SUMMARY_START)[0].trim() : m.text;
          const runningStep = m.steps.find((s) => s.ok === undefined);

          return (
            <div
              key={i}
              className={m.from === "you" ? "flex justify-end" : "flex flex-col items-start"}
            >
              {m.from === "you" ? (
                <p className="max-w-[85%] rounded-2xl rounded-tr-sm bg-ink px-4 py-2.5 text-sm leading-relaxed text-cream sm:max-w-[70%]">
                  {m.text}
                </p>
              ) : (
                <div className="w-full max-w-[96%] space-y-2.5">
                  {/* Readable tool-call progress & expandable MCP trace */}
                  {m.steps.length > 0 && (
                    <details className="rounded-xl border border-sand bg-cream-soft/80 px-3 py-2 text-xs">
                      <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-ink-soft hover:text-ink">
                        <span
                          className={`size-2 shrink-0 rounded-full ${
                            runningStep
                              ? "animate-pulse bg-mustard"
                              : m.steps.some((s) => s.ok === false)
                                ? "bg-error"
                                : "bg-herb"
                          }`}
                          aria-hidden="true"
                        />
                        <span>
                          {runningStep
                            ? `${TOOL_LABELS[runningStep.name] ?? words(runningStep.name)}…`
                            : `${m.steps.length} verified ${
                                m.steps.length === 1 ? "step" : "steps"
                              } completed`}
                        </span>
                        <span className="ml-auto text-[11px] text-ink-faint">Inspect trace</span>
                      </summary>
                      <ol className="mt-2 space-y-1.5 border-t border-sand pt-2">
                        {m.steps.map((s, idx) => (
                          <li key={idx} className="break-words text-[11px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={
                                  s.ok === undefined
                                    ? "font-semibold text-mustard-ink"
                                    : s.ok
                                      ? "font-semibold text-herb-dark"
                                      : "font-semibold text-error"
                                }
                              >
                                {s.ok === undefined
                                  ? "Running"
                                  : s.ok
                                    ? "Done"
                                    : words(s.code ?? "Failed")}
                              </span>
                              <span className="font-mono text-ink">{s.name}</span>
                              {s.ms !== undefined && (
                                <span className="text-ink-faint tabular-nums">{s.ms} ms</span>
                              )}
                            </div>
                            <p className="text-ink-soft">
                              {TOOL_LABELS[s.name] ?? words(s.name)}
                              {Object.keys(s.args).length > 0 && (
                                <span className="ml-1.5 font-mono text-[10px] text-ink-faint">
                                  {JSON.stringify(s.args)}
                                </span>
                              )}
                            </p>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}

                  {text && (
                    <div className="flex flex-wrap items-start gap-2">
                      <p className="max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-tl-sm border border-sand bg-surface px-4 py-2.5 text-sm leading-relaxed text-ink shadow-2xs sm:max-w-[82%]">
                        {text}
                      </p>
                      {voice.supported && (
                        <button
                          type="button"
                          onClick={() =>
                            voice.speaking === m.text ? voice.stop() : voice.speak(m.text)
                          }
                          aria-label={voice.speaking === m.text ? "Stop reading reply" : "Listen to reply"}
                          className="mt-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink-soft hover:bg-cream-soft hover:text-paprika"
                        >
                          {voice.speaking === m.text ? (
                            <StopIcon className="size-3.5 text-paprika" />
                          ) : (
                            <VolumeIcon className="size-3.5" />
                          )}
                          <span>{voice.speaking === m.text ? "Stop" : "Listen"}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Rich structured food cards from validated MCP tool results */}
                  {m.recommendations.length > 0 && (
                    <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                      {m.recommendations.map((rec) => {
                        const qty = cartQty.get(rec.dish.id) ?? 0;
                        return (
                          <article
                            key={rec.dish.id}
                            className="group flex gap-3 rounded-2xl border border-sand bg-surface p-2.5 shadow-2xs transition-colors hover:border-sand-strong"
                          >
                            <FoodImage
                              dishName={rec.dish.name}
                              cuisine={rec.cuisine}
                              alt={`${rec.dish.name} representative photo`}
                              aspect="aspect-square"
                              className="size-20 shrink-0 rounded-xl"
                            />
                            <div className="flex min-w-0 flex-1 flex-col">
                              <div className="flex items-start justify-between gap-1.5">
                                <div className="min-w-0">
                                  <p className="flex items-center gap-1 text-xs font-bold text-ink">
                                    <DietMark type={rec.dish.veg_type} jain={rec.dish.jain_friendly} />
                                    <span className="truncate">{rec.dish.name}</span>
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => onOpenRestaurant(rec.restaurantId)}
                                    className="block truncate text-[11px] text-ink-soft hover:text-paprika hover:underline"
                                  >
                                    {rec.restaurantName}
                                  </button>
                                </div>
                                <span className="shrink-0 text-xs font-bold tabular-nums text-ink">
                                  {rupees(rec.dish.price)}
                                </span>
                              </div>

                              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-ink-soft">
                                <span>{rec.reason}</span>
                                <SpiceMeter level={rec.dish.spice_level} />
                                <span className="inline-flex items-center gap-0.5 tabular-nums">
                                  <StarIcon className="size-2.5 text-mustard" />
                                  {rec.dish.rating.toFixed(1)}
                                </span>
                              </p>

                              <div className="mt-auto flex items-center justify-between gap-2 pt-1.5">
                                <span className="truncate text-[10px] text-ink-faint">
                                  {rec.dish.allergens.length > 0
                                    ? `Contains ${rec.dish.allergens
                                        .map((a) => ALLERGEN_LABELS[a] ?? words(a))
                                        .join(", ")}`
                                    : "No listed allergens"}
                                </span>
                                <button
                                  type="button"
                                  disabled={addingId === rec.dish.id || busy}
                                  onClick={() => addRecommended(rec.dish.id)}
                                  className="shrink-0 rounded-lg bg-paprika px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-paprika-dark disabled:opacity-45"
                                >
                                  {addingId === rec.dish.id
                                    ? "…"
                                    : qty > 0
                                      ? `Add (${qty})`
                                      : "Add"}
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {/* Explicit preview & confirmation ticket */}
                  {m.confirmation && (
                    <div className="max-w-sm pt-1">
                      {m.confirmation.stage === "order" ? (
                        <Ticket summary={m.confirmation} deliveryLabel={deliveryLabel}>
                          {open ? (
                            <div className="mt-3.5 flex gap-2">
                              <button
                                type="button"
                                className="btn-primary flex-1"
                                onClick={() => say("confirm order")}
                              >
                                <CheckIcon className="size-4" />
                                Place order
                              </button>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => say("no")}
                              >
                                Keep editing
                              </button>
                            </div>
                          ) : (
                            <p className="mt-2.5 text-[11px] text-ink-soft">
                              Preview superseded or awaiting new request.
                            </p>
                          )}
                        </Ticket>
                      ) : (
                        open && (
                          <div className="alert-warn space-y-2.5">
                            <p className="text-xs font-semibold">
                              High-value order check (above ₹2,000)
                            </p>
                            <p className="text-xs">
                              Confirm once more to place this {rupees(m.confirmation.total)} order.
                            </p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                className="btn-primary flex-1 !py-2 !text-xs"
                                onClick={() => say("confirm order")}
                              >
                                Approve {rupees(m.confirmation.total)}
                              </button>
                              <button
                                type="button"
                                className="btn-secondary !py-2 !text-xs"
                                onClick={() => say("no")}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {/* G3: live SSE order status pushed directly into chat */}
                  {m.orderId && (
                    <LiveOrderTrackerCard orderId={m.orderId} onOrders={onOrders} />
                  )}

                  {m.error && (
                    <p className="alert-error flex items-start gap-2 text-xs" role="alert">
                      <AlertIcon className="mt-0.5 size-4 shrink-0" />
                      <span>{m.error}</span>
                    </p>
                  )}

                  {latest && busy && !m.text && !runningStep && (
                    <p className="flex items-center gap-2 text-xs text-ink-soft">
                      <span className="size-2 animate-pulse rounded-full bg-paprika" aria-hidden="true" />
                      Genie is thinking…
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {cardError && (
          <p className="alert-error flex items-start gap-2 text-xs" role="alert">
            <AlertIcon className="mt-0.5 size-4 shrink-0" />
            <span>{cardError}</span>
          </p>
        )}

        <div ref={bottom} />
      </div>

      {/* Sticky composer + integrated voice controls */}
      <div className="border-t border-sand bg-surface px-3 py-3 sm:px-4">
        {mic.error && (
          <p className="alert-error mb-2 text-xs" role="alert">
            {mic.error}
          </p>
        )}
        <p className="mb-1.5 flex items-center justify-between text-[11px] text-ink-soft" role="status">
          <span>
            {mic.listening
              ? "Listening — tap Stop when done. Review text before sending."
              : mic.supported
                ? "Speak or type in English, Hinglish, or Hindi"
                : "Voice input requires Chrome or Edge — typing works everywhere."}
          </span>
          {mic.supported && (
            <select
              aria-label="Voice recognition language"
              className="rounded-md border border-sand bg-cream-soft px-2 py-0.5 text-[11px] font-medium text-ink"
              value={language}
              onChange={(e) => changeLang(e.target.value as SpeechLanguage)}
            >
              {SPEECH_LANGUAGES.map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          )}
        </p>

        <form onSubmit={submit} className="flex items-center gap-2">
          {mic.supported && (
            <button
              type="button"
              onClick={toggleMic}
              disabled={busy}
              aria-pressed={mic.listening}
              aria-label={mic.listening ? "Stop voice recording" : "Start voice input"}
              title="Browser speech recognition (never auto-sends)"
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                mic.listening
                  ? "bg-error text-white"
                  : "border border-sand-strong bg-cream-soft text-ink hover:bg-cream-deep"
              } disabled:opacity-45`}
            >
              {mic.listening ? <StopIcon className="size-4" /> : <MicIcon className="size-4" />}
            </button>
          )}

          <input
            className="field min-w-0 flex-1"
            aria-label="Message Genie"
            placeholder="Try: Paneer butter masala, zyada spicy nahi…"
            maxLength={1000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />

          <button
            type="submit"
            className="btn-primary size-10 shrink-0 !p-0 sm:w-auto sm:!px-4"
            disabled={busy || !draft.trim()}
            aria-label="Send message"
          >
            <SendIcon className="size-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </section>
  );
}
