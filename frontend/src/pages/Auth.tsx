import { FormEvent, useEffect, useState } from "react";
import { api, messageOf, rupees, session, words } from "../api";
import {
  ALLERGENS,
  ALLERGEN_LABELS,
  Cart,
  CITIES,
  DIETS,
  Diet,
  Personalization,
  Profile,
} from "../types";
import { HERO_IMAGE, REPRESENTATIVE_IMAGE_NOTE } from "../utils/images";
import {
  AlertIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  PinIcon,
  ShieldIcon,
  TwiggyWordmark,
} from "../components/Icons";
import {
  READ_VOICE_OPTIONS,
  ReadVoiceChoice,
  loadReadVoiceChoice,
  saveReadVoiceChoice,
} from "../hooks/useVoice";

type PrefFields = Pick<Profile, "diet" | "allergens" | "city" | "budget" | "address">;

function DietPicker({
  value,
  onChange,
}: {
  value: Diet;
  onChange: (diet: Diet) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold text-ink">Dietary preference</legend>
      <p className="text-xs text-ink-soft">
        Controls which dishes are eligible for browsing, carts, and Genie recommendations.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {DIETS.map(([id, label, desc]) => {
          const active = value === id;
          return (
            <label
              key={id}
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors ${
                active
                  ? "border-herb bg-herb-soft"
                  : "border-sand bg-surface hover:border-sand-strong"
              }`}
            >
              <input
                type="radio"
                name="diet"
                value={id}
                checked={active}
                onChange={() => onChange(id)}
                className="mt-0.5 size-4 accent-herb"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">{label}</span>
                <span className="block text-xs leading-snug text-ink-soft">{desc}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function AllergenPicker({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  function toggle(allergen: string) {
    onChange(
      selected.includes(allergen)
        ? selected.filter((a) => a !== allergen)
        : [...selected, allergen],
    );
  }

  return (
    <fieldset className="space-y-2">
      <legend className="flex items-center gap-1.5 text-sm font-semibold text-ink">
        <ShieldIcon className="size-4 text-paprika" />
        Allergies <span className="text-xs font-normal text-ink-soft">(strict safety block)</span>
      </legend>
      <p className="text-xs text-ink-soft">
        Different from dietary preferences: dishes listing any selected allergen are strictly blocked on the server in both menu browsing and Genie. Cross-contamination is not known.
      </p>
      <div className="flex flex-wrap gap-2">
        {ALLERGENS.map((allergen) => {
          const checked = selected.includes(allergen);
          return (
            <label
              key={allergen}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                checked
                  ? "border-error bg-error-soft text-error"
                  : "border-sand-strong bg-surface text-ink hover:bg-cream-soft"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(allergen)}
                className="sr-only"
              />
              {checked && <CheckIcon className="size-3.5" />}
              <span>{ALLERGEN_LABELS[allergen] ?? words(allergen)}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export default function Auth({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [prefs, setPrefs] = useState<PrefFields>({
    diet: "veg",
    allergens: [],
    city: "Bengaluru",
    budget: null,
    address: "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("POST", "auth/login", {
        email: email.trim(),
        password,
      });
      session.set(token);
      onSignedIn();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  function advanceSignup(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setStep(2);
  }

  async function finishSignup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("POST", "auth/signup", {
        email: email.trim(),
        password,
        diet: prefs.diet,
        allergens: prefs.allergens,
        city: prefs.city,
        budget: prefs.budget,
      });
      session.set(token);
      if (prefs.address && prefs.address.trim()) {
        await api("PATCH", "profile", { address: prefs.address.trim() }).catch(() => {});
      }
      onSignedIn();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-cream">
      <div className="mx-auto grid min-h-screen max-w-6xl grid-cols-1 lg:grid-cols-12">
        {/* Editorial food side */}
        <aside className="relative flex flex-col justify-between gap-6 border-b border-sand bg-cream-soft px-6 py-8 lg:col-span-6 lg:border-r lg:border-b-0 lg:px-12 lg:py-12">
          <div>
            <TwiggyWordmark />
            <h1 className="mt-8 max-w-md text-3xl font-extrabold leading-[1.08] text-ink sm:text-5xl">
              Good food.
              <br />
              On your terms.
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-ink-soft">
              Browse menus directly or tell Genie what you feel like eating — in English or Hinglish. Your diet, allergies, and budget are enforced on every order, and nothing is placed until you confirm.
            </p>
          </div>

          <figure className="overflow-hidden rounded-2xl border border-sand bg-surface shadow-[var(--shadow-card)]">
            <div className="aspect-[4/3] w-full overflow-hidden">
              <img
                src={HERO_IMAGE}
                alt="Overhead spread of saffron biryani, masala dosa, paneer curry, and garlic naan on cream linen"
                className="h-full w-full object-cover"
              />
            </div>
            <figcaption className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs text-ink-soft">
              <span>6 Indian cities · 8 cuisines · Guarded menus &amp; ordering</span>
              <span>{REPRESENTATIVE_IMAGE_NOTE}</span>
            </figcaption>
          </figure>
        </aside>

        {/* Auth & preference onboarding form */}
        <main className="flex flex-col justify-center px-6 py-10 lg:col-span-6 lg:px-12">
          <div className="mx-auto w-full max-w-md">
            <div className="inline-flex rounded-xl border border-sand bg-cream-soft p-1" role="tablist" aria-label="Account access">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "login"}
                onClick={() => { setMode("login"); setStep(1); setError(""); }}
                className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  mode === "login" ? "bg-surface text-ink shadow-xs" : "text-ink-soft hover:text-ink"
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signup"}
                onClick={() => { setMode("signup"); setStep(1); setError(""); }}
                className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  mode === "signup" ? "bg-surface text-ink shadow-xs" : "text-ink-soft hover:text-ink"
                }`}
              >
                Sign up
              </button>
            </div>

            {mode === "login" ? (
              <form onSubmit={submitLogin} className="surface-card mt-6 space-y-4 p-6">
                <div>
                  <h2 className="text-2xl font-bold text-ink">Welcome back</h2>
                  <p className="mt-1 text-sm text-ink-soft">
                    Log in to access your saved preferences, cart, and order history.
                  </p>
                </div>

                <label className="block text-sm font-medium text-ink">
                  Email
                  <input
                    className="field mt-1.5"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>

                <label className="block text-sm font-medium text-ink">
                  Password
                  <div className="relative mt-1.5">
                    <input
                      className="field pr-11"
                      type={showPwd ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      aria-label={showPwd ? "Hide password" : "Show password"}
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-ink-soft hover:bg-cream-soft hover:text-ink"
                    >
                      {showPwd ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                    </button>
                  </div>
                </label>

                {error && <p className="alert-error" role="alert">{error}</p>}

                <button type="submit" className="btn-primary w-full" disabled={busy}>
                  {busy ? "Signing in…" : "Log in"}
                </button>

                <p className="text-center text-xs text-ink-soft">
                  New to Twiggy?{" "}
                  <button
                    type="button"
                    onClick={() => { setMode("signup"); setStep(1); setError(""); }}
                    className="font-semibold text-paprika underline underline-offset-2"
                  >
                    Create an account
                  </button>
                </p>
              </form>
            ) : step === 1 ? (
              <form onSubmit={advanceSignup} className="surface-card mt-6 space-y-4 p-6">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-paprika">
                    Step 1 of 2
                  </p>
                  <h2 className="mt-1 text-2xl font-bold text-ink">Create your account</h2>
                  <p className="mt-1 text-sm text-ink-soft">
                    Next, set your city, dietary preferences, and strict allergy limits.
                  </p>
                </div>

                <label className="block text-sm font-medium text-ink">
                  Email
                  <input
                    className="field mt-1.5"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>

                <label className="block text-sm font-medium text-ink">
                  Password <span className="font-normal text-ink-soft">(8 characters minimum)</span>
                  <div className="relative mt-1.5">
                    <input
                      className="field pr-11"
                      type={showPwd ? "text" : "password"}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      aria-label={showPwd ? "Hide password" : "Show password"}
                      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-ink-soft hover:bg-cream-soft hover:text-ink"
                    >
                      {showPwd ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                    </button>
                  </div>
                </label>

                {error && <p className="alert-error" role="alert">{error}</p>}

                <button type="submit" className="btn-primary w-full">
                  Continue to food preferences
                </button>
              </form>
            ) : (
              <form onSubmit={finishSignup} className="surface-card mt-6 space-y-5 p-6">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-paprika">
                    Step 2 of 2
                  </p>
                  <h2 className="mt-1 text-2xl font-bold text-ink">Your food preferences</h2>
                  <p className="mt-1 text-sm text-ink-soft">
                    Both conventional browsing and Genie follow these rules automatically. You can update them anytime.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-sm font-medium text-ink">
                    Delivery city
                    <select
                      className="field mt-1.5"
                      value={prefs.city}
                      onChange={(e) => setPrefs((p) => ({ ...p, city: e.target.value }))}
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm font-medium text-ink">
                    Default budget in ₹ <span className="font-normal text-ink-soft">(optional)</span>
                    <input
                      className="field mt-1.5 tabular-nums"
                      type="number"
                      min={1}
                      max={1000000}
                      placeholder="e.g. 400"
                      value={prefs.budget ?? ""}
                      onChange={(e) =>
                        setPrefs((p) => ({
                          ...p,
                          budget: e.target.value ? Math.trunc(Number(e.target.value)) : null,
                        }))
                      }
                    />
                  </label>
                </div>

                <label className="block text-sm font-medium text-ink">
                  Delivery address <span className="font-normal text-ink-soft">(optional)</span>
                  <input
                    className="field mt-1.5"
                    maxLength={300}
                    placeholder="Flat, street, landmark"
                    value={prefs.address ?? ""}
                    onChange={(e) => setPrefs((p) => ({ ...p, address: e.target.value }))}
                  />
                </label>

                <DietPicker
                  value={prefs.diet}
                  onChange={(diet) => setPrefs((p) => ({ ...p, diet }))}
                />

                <AllergenPicker
                  selected={prefs.allergens}
                  onChange={(allergens) => setPrefs((p) => ({ ...p, allergens }))}
                />

                {error && <p className="alert-error" role="alert">{error}</p>}

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => { setStep(1); setError(""); }}
                  >
                    Back
                  </button>
                  <button type="submit" className="btn-primary flex-1" disabled={busy}>
                    {busy ? "Creating account…" : "Create account & start"}
                  </button>
                </div>
              </form>
            )}

            <p className="mt-5 text-center text-xs text-ink-soft">
              Simulated demo checkout · Email & password auth (no SMS OTP required).
            </p>
          </div>
        </main>
      </div>
    </div>
  );
}

export function ProfilePage({
  profile: initialProfile,
  cart,
  onSaved,
  onOrders,
}: {
  profile: Profile | null;
  cart: Cart | null;
  onSaved: (profile: Profile) => void;
  onOrders: () => void;
}) {
  const [profile, setProfile] = useState<Profile | null>(initialProfile);
  const [personalization, setPersonalization] = useState<Personalization | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [voiceLang, setVoiceLang] = useState<string>(() => {
    try { return localStorage.getItem("twiggy.voiceLang") ?? "en-IN"; } catch { return "en-IN"; }
  });
  const [autoRead, setAutoRead] = useState<boolean>(() => {
    try { return localStorage.getItem("twiggy.autoRead") === "true"; } catch { return false; }
  });
  const [readVoice, setReadVoice] = useState<ReadVoiceChoice>(loadReadVoiceChoice);

  useEffect(() => {
    api<Profile>("GET", "profile").then(setProfile).catch((e) => setError(messageOf(e)));
    api<Personalization>("GET", "personalization").then(setPersonalization).catch(() => {});
  }, []);

  if (!profile) {
    return error ? (
      <p className="alert-error">{error}</p>
    ) : (
      <p className="py-8 text-sm text-ink-soft">Loading your profile…</p>
    );
  }

  const change = (v: Partial<Profile>) => {
    setProfile({ ...profile, ...v });
    setNote("");
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setNote("");
    try {
      const { lat, lng, address, ...rest } = profile!;
      const body = {
        ...rest,
        address: address?.trim() || null,
        ...(lat !== null && lng !== null && { lat, lng }),
      };
      const updated = await api<Profile>("PATCH", "profile", body);
      setProfile(updated);
      onSaved(updated);
      setNote("Preferences saved. Any open checkout preview has been refreshed.");
      api<Personalization>("GET", "personalization").then(setPersonalization).catch(() => {});
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  }

  function locate() {
    if (!navigator.geolocation) {
      setError("Location access is not supported in this browser. ETAs will use the city centre.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => change({ lat: coords.latitude, lng: coords.longitude }),
      () => setError("Location is unavailable. Delivery time will use the city centre."),
    );
  }

  function updateVoicePref(lang: string, read: boolean, voice: ReadVoiceChoice = readVoice) {
    setVoiceLang(lang);
    setAutoRead(read);
    setReadVoice(voice);
    saveReadVoiceChoice(voice);
    try {
      localStorage.setItem("twiggy.voiceLang", lang);
      localStorage.setItem("twiggy.autoRead", String(read));
    } catch { /* ignore storage errors */ }
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={save} className="surface-card space-y-6 p-6">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">Profile & food safety</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Changes apply immediately across menus, cart validation, Genie, and MCP tools.
          </p>
        </div>

        {cart && cart.issues.length > 0 && (
          <div className="alert-error space-y-1" role="alert">
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertIcon className="size-4 shrink-0" />
              Your current cart needs attention
            </p>
            <p className="text-xs">
              {cart.issues.map((i) => i.message).join(" ")} Remove incompatible items before checking out.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-ink">
            Delivery city
            <select
              className="field mt-1.5"
              value={profile.city}
              onChange={(e) =>
                change(
                  e.target.value !== profile.city
                    ? { city: e.target.value, lat: null, lng: null }
                    : { city: e.target.value },
                )
              }
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>

          <label className="block text-sm font-medium text-ink">
            Default order budget in ₹ <span className="font-normal text-ink-soft">(optional)</span>
            <input
              className="field mt-1.5 tabular-nums"
              type="number"
              min={1}
              max={1000000}
              placeholder="No limit"
              value={profile.budget ?? ""}
              onChange={(e) =>
                change({ budget: e.target.value ? Math.trunc(Number(e.target.value)) : null })
              }
            />
          </label>
        </div>

        <div className="space-y-2">
          <label className="block text-sm font-medium text-ink">
            Delivery address
            <input
              className="field mt-1.5"
              maxLength={300}
              placeholder="House/flat, street, landmark"
              value={profile.address ?? ""}
              onChange={(e) => change({ address: e.target.value })}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            <button type="button" className="btn-secondary !py-1.5 !text-xs" onClick={locate}>
              <PinIcon className="size-3.5 text-paprika" />
              Use my current location
            </button>
            <span>
              {profile.lat !== null
                ? "ETAs use your saved coordinates."
                : `ETAs currently use ${profile.city} city centre.`}
            </span>
          </div>
        </div>

        <DietPicker value={profile.diet} onChange={(diet) => change({ diet })} />

        <AllergenPicker
          selected={profile.allergens}
          onChange={(allergens) => change({ allergens })}
        />

        {error && <p className="alert-error" role="alert">{error}</p>}
        {note && <p className="alert-safe" role="status">{note}</p>}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save preferences"}
          </button>
          <button
            type="button"
            className="btn-secondary ml-auto text-error hover:bg-error-soft"
            onClick={() => session.set(null)}
          >
            Log out
          </button>
        </div>
      </form>

      <aside className="space-y-4">
        <section className="surface-card space-y-3 p-5">
          <h2 className="text-base font-bold text-ink">Voice & language</h2>
          <p className="text-xs text-ink-soft">
            Used by Genie when voice input or read-aloud is supported by your browser.
          </p>
          <label className="block text-sm font-medium text-ink">
            Speaking language
            <select
              className="field mt-1.5"
              value={voiceLang}
              onChange={(e) => updateVoicePref(e.target.value, autoRead)}
            >
              <option value="en-IN">English / Hinglish (India)</option>
              <option value="hi-IN">हिन्दी (Hindi)</option>
            </select>
          </label>
          <label className="block text-sm font-medium text-ink">
            Read aloud voice
            <select
              className="field mt-1.5"
              value={readVoice}
              onChange={(e) => updateVoicePref(voiceLang, autoRead, e.target.value as ReadVoiceChoice)}
            >
              {READ_VOICE_OPTIONS.map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={autoRead}
              onChange={(e) => updateVoicePref(voiceLang, e.target.checked)}
              className="size-4 accent-paprika"
            />
            Read Genie replies aloud automatically
          </label>
        </section>

        <section className="surface-card space-y-3 p-5">
          <h2 className="text-base font-bold text-ink">Your taste history</h2>
          {!personalization || personalization.order_count === 0 ? (
            <p className="text-xs text-ink-soft">
              No completed orders yet. Once you place an order, Twiggy will surface your real favourites and usual restaurant here.
            </p>
          ) : (
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-ink-soft">Completed orders</span>
                <span className="font-semibold tabular-nums">{personalization.order_count}</span>
              </div>
              {personalization.typical_order_total !== null && (
                <div className="flex justify-between">
                  <span className="text-ink-soft">Typical order</span>
                  <span className="font-semibold tabular-nums">
                    {rupees(personalization.typical_order_total)}
                  </span>
                </div>
              )}
              {personalization.usual_restaurant && (
                <div>
                  <span className="block text-xs text-ink-soft">Most ordered from</span>
                  <span className="font-semibold text-ink">
                    {personalization.usual_restaurant.name}
                  </span>{" "}
                  <span className="text-xs text-ink-soft">
                    ({personalization.usual_restaurant.cuisine})
                  </span>
                </div>
              )}
              {personalization.preferred_cuisines.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {personalization.preferred_cuisines.map((c) => (
                    <span key={c.cuisine} className="badge-herb">
                      {c.cuisine} · {c.count}
                    </span>
                  ))}
                </div>
              )}
              {personalization.excluded_from_history > 0 && (
                <p className="text-xs text-ink-soft">
                  {personalization.excluded_from_history} older dishes are hidden because they no longer match your current profile.
                </p>
              )}
            </div>
          )}
          <button type="button" className="btn-secondary w-full" onClick={onOrders}>
            View order history
          </button>
        </section>
      </aside>
    </div>
  );
}
