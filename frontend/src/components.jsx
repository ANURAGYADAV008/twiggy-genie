import React, { useEffect, useMemo, useRef, useState } from "react";
import { authGuest, authLogin, authRegister } from "./api.js";

export const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

export const DIET_LABELS = {
  any: "No restriction",
  veg: "Vegetarian",
  jain: "Jain",
  nonveg: "Non-vegetarian",
};

export const ALLERGEN_LABELS = {
  peanut: "Peanut",
  tree_nut: "Tree nut",
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  egg: "Egg",
  shellfish: "Shellfish",
};

export const ENGINE_LABELS = {
  openai: "OpenAI",
  "local-fallback": "Local fallback",
  "openai-error": "OpenAI error",
  local: "Local planner",
  error: "Local planner",
};

export function RichText({ text }) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
          <strong key={i}>{part.slice(2, -2)}</strong>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

export function Logo({ small = false }) {
  return (
    <div className={`brand ${small ? "brand-small" : ""}`}>
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="22" height="22" fill="none">
          <path d="M7 9h18M16 9v15" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
          <circle cx="23.5" cy="21.5" r="3.2" fill="currentColor" />
        </svg>
      </span>
      <span className="brand-text">
        <strong>Twiggy Genie</strong>
        {!small && <small>safe · smart · speedy food ordering</small>}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Auth screen
// ---------------------------------------------------------------------------
export function AuthScreen({ meta, onAuthed }) {
  const [mode, setMode] = useState("guest");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState("veg");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const cities = meta?.cities || ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

  const submit = async (e) => {
    e?.preventDefault();
    setError("");
    setLoading(true);
    try {
      let auth;
      if (mode === "guest") {
        auth = await authGuest({ name: name.trim() || undefined, city });
      } else if (mode === "login") {
        auth = await authLogin(email.trim(), password);
      } else {
        auth = await authRegister({ email: email.trim(), password, name: name.trim() || undefined, city, diet });
      }
      onAuthed(auth);
    } catch (err) {
      setError(err?.message || "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const useDemo = async () => {
    setError("");
    setLoading(true);
    try {
      const auth = await authLogin("demo@twiggy.dev", "demo1234");
      onAuthed(auth);
    } catch (err) {
      setError(err?.message || "Demo login failed");
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-hero">
        <Logo />
        <h1>
          Food that fits <span className="ink-amber">you</span>.
          <br />
          Ordered by conversation.
        </h1>
        <p className="auth-lede">
          Twiggy Genie is a careful AI food-ordering agent for six Indian cities. It knows your diet and allergies,
          asks before it pays, and never lets a restaurant&apos;s description boss it around.
        </p>
        <ul className="auth-points">
          <li>
            <span className="pt-ico">🥗</span>
            <div>
              <strong>Profile-aware picks</strong>
              <p>Vegetarian, Jain, allergen-free and budget filters apply to every search, cart and order.</p>
            </div>
          </li>
          <li>
            <span className="pt-ico">🔐</span>
            <div>
              <strong>Guardrails by design</strong>
              <p>Closed restaurants are blocked, and anything above ₹2,000 needs an extra explicit yes.</p>
            </div>
          </li>
          <li>
            <span className="pt-ico">🎙️</span>
            <div>
              <strong>Talk or type</strong>
              <p>Live tool trace shows every search, cart and order step while Genie streams its reply.</p>
            </div>
          </li>
        </ul>
        <div className="auth-cities">
          {cities.map((c) => (
            <span key={c} className="city-pill">
              {c}
            </span>
          ))}
        </div>
      </div>

      <div className="auth-card-wrap">
        <form className="auth-card" onSubmit={submit}>
          <div className="auth-tabs" role="tablist">
            {[
              ["guest", "Continue as guest"],
              ["login", "Log in"],
              ["register", "Sign up"],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                className={`auth-tab ${mode === key ? "active" : ""}`}
                onClick={() => {
                  setMode(key);
                  setError("");
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {mode !== "login" && (
            <label className="field">
              <span>Your name (optional)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ananya" maxLength={60} />
            </label>
          )}

          {mode !== "guest" && (
            <>
              <label className="field">
                <span>Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                />
              </label>
              <label className="field">
                <span>Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  minLength={6}
                  required
                />
              </label>
            </>
          )}

          {mode !== "login" && (
            <div className="field-row">
              <label className="field">
                <span>City</span>
                <select value={city} onChange={(e) => setCity(e.target.value)}>
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              {mode === "register" && (
                <label className="field">
                  <span>Diet</span>
                  <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                    {Object.entries(DIET_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {error && <div className="form-error">{error}</div>}

          <button className="btn btn-primary btn-block" type="submit" disabled={loading}>
            {loading ? "Please wait…" : mode === "guest" ? "Start chatting →" : mode === "login" ? "Log in" : "Create account"}
          </button>

          {mode === "login" && (
            <button type="button" className="btn btn-ghost btn-block" onClick={useDemo} disabled={loading}>
              Use the demo account
            </button>
          )}
          {mode === "login" && <p className="auth-hint">Demo: demo@twiggy.dev · demo1234</p>}

          <p className="auth-fineprint">
            You can set your diet, allergens, city and budget right after signing in. Guest carts live on this device&apos;s
            session only.
          </p>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat message
// ---------------------------------------------------------------------------
export function MessageBubble({ message, onConfirm, onDecline }) {
  const isUser = message.role === "user";
  const waiting = message.streaming && !message.text;
  return (
    <div className={`msg ${isUser ? "msg-user" : "msg-assistant"}`}>
      {!isUser && (
        <div className="msg-avatar" aria-hidden="true">
          🧞
        </div>
      )}
      <div className={`bubble ${isUser ? "bubble-user" : "bubble-assistant"}`}>
        {waiting ? (
          <span className="typing" aria-label="Genie is thinking">
            <i />
            <i />
            <i />
          </span>
        ) : (
          <div className="bubble-text">
            <RichText text={message.text} />
            {message.streaming && <span className="caret" />}
          </div>
        )}
        {message.error && <div className="bubble-error">{message.error}</div>}
        {message.status && <div className="bubble-status">{message.status}</div>}
        {!isUser && !message.streaming && message.engine && (
          <div className="bubble-meta">
            <span className={`meta-pill meta-${message.engine}`}>{ENGINE_LABELS[message.engine] || "Local planner"}</span>
            {typeof message.steps === "number" && <span>{message.steps} tool step{message.steps === 1 ? "" : "s"}</span>}
            {typeof message.t_first_token_ms === "number" && <span>first token {Math.round(message.t_first_token_ms)} ms</span>}
            {typeof message.t_total_ms === "number" && <span>total {Math.round(message.t_total_ms)} ms</span>}
          </div>
        )}
        {!isUser && !message.streaming && message.showConfirmActions && (
          <div className="bubble-actions">
            <button className="btn btn-primary btn-sm" onClick={onConfirm}>
              Confirm order
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onDecline}>
              Not yet
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tool trace
// ---------------------------------------------------------------------------
export function ToolTracePanel({ trace, busy }) {
  return (
    <section className="card trace-card">
      <header className="card-head">
        <h3>
          <span className="head-ico">🧭</span> Live tool trace
        </h3>
        <span className={`trace-count ${busy ? "live" : ""}`}>
          {busy && <i className="live-dot" />}
          {trace.length} call{trace.length === 1 ? "" : "s"}
        </span>
      </header>
      {trace.length === 0 ? (
        <p className="empty-note">Tool calls (search, menu, cart, preview, order) will appear here as Genie works.</p>
      ) : (
        <ol className="trace-list">
          {trace.map((t) => (
            <li key={t.id || `${t.name}-${t.step}`} className={`trace-item ${t.running ? "running" : t.ok ? "ok" : "fail"}`}>
              <div className="trace-row">
                <span className="trace-dot" />
                <code className="trace-name">{t.name}</code>
                <span className="trace-time">{t.running ? "…" : `${Math.round(t.duration_ms || 0)} ms`}</span>
              </div>
              {!t.running && <div className="trace-summary">{t.ok ? t.summary : `${t.error || "Error"}: ${t.summary || ""}`}</div>}
              {t.arguments && Object.keys(t.arguments).length > 0 && (
                <details className="trace-details">
                  <summary>Arguments</summary>
                  <pre>{JSON.stringify(t.arguments, null, 2)}</pre>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------
export function CartPanel({ cart, busy, onPreview, onClear, onChangeQty, onRemove }) {
  const items = cart?.items || [];
  const total = cart?.total || 0;
  const isEmpty = items.length === 0;
  return (
    <section className="card cart-card">
      <header className="card-head">
        <h3>
          <span className="head-ico">🛒</span> Your cart
        </h3>
        {!isEmpty && (
          <button className="link-btn" onClick={onClear} disabled={busy}>
            Clear
          </button>
        )}
      </header>
      {isEmpty ? (
        <p className="empty-note">Nothing here yet. Ask Genie for a dish, a cuisine, or a budget — it will pick something safe for your profile.</p>
      ) : (
        <>
          <div className="cart-rest">
            <span>{cart.restaurant_name}</span>
            <code>{cart.restaurant_id}</code>
          </div>
          <ul className="cart-items">
            {items.map((item) => (
              <li key={item.dish_id} className="cart-item">
                <div className="ci-main">
                  <span className={`veg-dot ${item.veg_type === "veg" ? "veg" : "nonveg"}`} title={item.veg_type} />
                  <div className="ci-text">
                    <strong>{item.name}</strong>
                    <small>
                      {inr(item.unit_price)} each
                      {item.allergens?.length ? ` · ${item.allergens.join(", ")}` : ""}
                    </small>
                  </div>
                </div>
                <div className="ci-qty">
                  <button aria-label={`Remove one ${item.name}`} onClick={() => onChangeQty(item, -1)} disabled={busy}>
                    −
                  </button>
                  <span>{item.quantity}</span>
                  <button aria-label={`Add one ${item.name}`} onClick={() => onChangeQty(item, 1)} disabled={busy}>
                    +
                  </button>
                </div>
                <div className="ci-total">{inr(item.line_total)}</div>
                <button className="ci-remove" title="Remove item" aria-label={`Remove ${item.name}`} onClick={() => onRemove(item)} disabled={busy}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <div className="cart-foot">
            <div className="cart-total">
              <span>Total</span>
              <strong>{inr(total)}</strong>
            </div>
            {cart.requires_extra_confirmation && (
              <p className="warn-note">⚠️ Above ₹2,000 — you&apos;ll be asked to confirm again before ordering.</p>
            )}
            <button className="btn btn-primary btn-block" onClick={onPreview} disabled={busy}>
              Preview &amp; place order
            </button>
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Confirmation
// ---------------------------------------------------------------------------
function useCountdown(expiresAt) {
  const [remaining, setRemaining] = useState(() => secondsLeft(expiresAt));
  useEffect(() => {
    setRemaining(secondsLeft(expiresAt));
    const id = setInterval(() => setRemaining(secondsLeft(expiresAt)), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return remaining;
}

function secondsLeft(expiresAt) {
  if (!expiresAt) return null;
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return null;
  return Math.max(0, Math.round((target - Date.now()) / 1000));
}

export function ConfirmationCard({ confirmation, onConfirm, onDecline, busy }) {
  const remaining = useCountdown(confirmation?.expires_at);
  const expired = remaining !== null && remaining <= 0;
  if (!confirmation) return null;
  const mins = remaining !== null ? Math.floor(remaining / 60) : 5;
  const secs = remaining !== null ? remaining % 60 : 0;
  const high = Boolean(confirmation.requires_extra_confirmation);
  return (
    <section className={`card confirm-card ${high ? "high" : ""}`}>
      <header className="card-head">
        <h3>
          <span className="head-ico">🧾</span> {high ? "Confirm high-value order" : "Confirm your order"}
        </h3>
        <span className={`countdown ${expired ? "expired" : ""}`}>{remaining === null ? "5 min" : expired ? "expired" : `${mins}:${String(secs).padStart(2, "0")}`}</span>
      </header>
      <div className="confirm-rest">
        <strong>{confirmation.restaurant_name}</strong> <code>{confirmation.restaurant_id}</code>
      </div>
      <ul className="confirm-items">
        {(confirmation.items || []).map((item) => (
          <li key={item.dish_id}>
            <span>
              {item.quantity} × {item.name}
            </span>
            <span>{inr(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <div className="confirm-meta">
        <div>
          <small>Total</small>
          <strong>{inr(confirmation.total)}</strong>
        </div>
        <div>
          <small>ETA</small>
          <strong>~{confirmation.eta_minutes} min</strong>
        </div>
        <div>
          <small>Payment</small>
          <strong>{String(confirmation.payment_method || "cash_on_delivery").replaceAll("_", " ")}</strong>
        </div>
      </div>
      {high && (
        <p className="warn-note">
          ⚠️ This total is above ₹2,000. Genie needs one more explicit confirmation — nothing is ordered until you say yes again.
        </p>
      )}
      <p className="confirm-id">
        Single-use confirmation <code>{String(confirmation.confirmation_id || "").slice(0, 14)}…</code>
      </p>
      <div className="confirm-actions">
        <button className="btn btn-primary" onClick={onConfirm} disabled={busy || expired}>
          {high ? "Yes, confirm ₹" + Number(confirmation.total || 0).toLocaleString("en-IN") : "Yes, place order"}
        </button>
        <button className="btn btn-ghost" onClick={onDecline} disabled={busy}>
          Not yet
        </button>
      </div>
      {expired && <p className="form-error">This confirmation expired after 5 minutes. Ask Genie to preview the order again.</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Order tracking
// ---------------------------------------------------------------------------
const ORDER_STEPS = [
  ["placed", "Placed"],
  ["confirmed", "Confirmed"],
  ["preparing", "Preparing"],
  ["out_for_delivery", "On the way"],
  ["delivered", "Delivered"],
];

export function OrderPanel({ order, busy, onRefresh, onCancel }) {
  const cancelled = order?.status === "cancelled";
  const currentIdx = order ? ORDER_STEPS.findIndex(([key]) => key === order.status) : -1;
  const active = order && !cancelled && order.status !== "delivered";
  return (
    <section className="card order-card">
      <header className="card-head">
        <h3>
          <span className="head-ico">🛵</span> Latest order
        </h3>
        {order && (
          <button className="link-btn" onClick={onRefresh} disabled={busy}>
            Refresh
          </button>
        )}
      </header>
      {!order ? (
        <p className="empty-note">No orders yet. Once you confirm a preview, you can track its live status here.</p>
      ) : (
        <>
          <div className="order-top">
            <div>
              <code className="order-id">{order.order_id}</code>
              <div className="order-rest">
                {order.restaurant_name} · {order.item_count} item{order.item_count === 1 ? "" : "s"}
              </div>
            </div>
            <span className={`status-badge status-${order.status}`}>{String(order.status || "").replaceAll("_", " ")}</span>
          </div>

          {cancelled ? (
            <div className="cancelled-note">
              Order cancelled{order.cancel_reason ? ` — ${order.cancel_reason}` : ""}.
            </div>
          ) : (
            <ol className="stepper">
              {ORDER_STEPS.map(([key, label], idx) => (
                <li key={key} className={idx <= currentIdx ? "done" : idx === currentIdx + 1 ? "next" : ""}>
                  <span className="step-dot" />
                  <span className="step-label">{label}</span>
                </li>
              ))}
            </ol>
          )}

          <ul className="confirm-items order-items">
            {(order.items || []).map((item) => (
              <li key={item.dish_id}>
                <span>
                  {item.quantity} × {item.name}
                </span>
                <span>{inr(item.line_total)}</span>
              </li>
            ))}
          </ul>
          <div className="confirm-meta">
            <div>
              <small>Total</small>
              <strong>{inr(order.total)}</strong>
            </div>
            <div>
              <small>ETA</small>
              <strong>~{order.eta_minutes} min</strong>
            </div>
            <div>
              <small>{active ? "Next update" : "Status"}</small>
              <strong>
                {active && order.next_status
                  ? `${String(order.next_status).replaceAll("_", " ")} in ~${Math.max(0, Math.ceil(order.next_status_in_seconds || 0))}s`
                  : String(order.status || "").replaceAll("_", " ")}
              </strong>
            </div>
          </div>
          {active && (
            <p className="order-hint">Simulated live status updates every few seconds. {order.cancellable ? "You can still cancel this order." : "This order can no longer be cancelled."}</p>
          )}
          {order.cancellable && (
            <button className="btn btn-danger-ghost btn-block" onClick={() => onCancel(order.order_id)} disabled={busy}>
              Cancel order
            </button>
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Profile modal
// ---------------------------------------------------------------------------
export function ProfileModal({ user, meta, onClose, onSave, saving }) {
  const cities = meta?.cities || ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
  const allergens = meta?.allergens || ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
  const [form, setForm] = useState(() => ({
    name: user?.name || "",
    city: user?.city || "Bengaluru",
    diet: user?.diet || "any",
    allergens: user?.allergens || [],
    budget: user?.budget ?? "",
    address_label: user?.address_label || "",
  }));
  const [error, setError] = useState("");
  const backdropRef = useRef(null);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const toggleAllergen = (a) =>
    setForm((f) => ({ ...f, allergens: f.allergens.includes(a) ? f.allergens.filter((x) => x !== a) : [...f.allergens, a] }));

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await onSave({
        name: form.name.trim() || "Guest",
        city: form.city,
        diet: form.diet,
        allergens: form.allergens,
        budget: form.budget === "" ? undefined : Number(form.budget),
        address_label: form.address_label.trim(),
      });
    } catch (err) {
      setError(err?.message || "Could not save profile");
    }
  };

  return (
    <div
      className="modal-backdrop"
      ref={backdropRef}
      onMouseDown={(e) => {
        if (e.target === backdropRef.current) onClose();
      }}
    >
      <form className="modal" onSubmit={submit}>
        <header className="modal-head">
          <div>
            <h2>Your food profile</h2>
            <p>Genie enforces these on every search, cart and order.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close profile">
            ✕
          </button>
        </header>

        <div className="field-row">
          <label className="field">
            <span>Name</span>
            <input value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={60} />
          </label>
          <label className="field">
            <span>City</span>
            <select value={form.city} onChange={(e) => set("city", e.target.value)}>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="field-row">
          <label className="field">
            <span>Diet</span>
            <select value={form.diet} onChange={(e) => set("diet", e.target.value)}>
              {Object.entries(DIET_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Per-dish budget (₹, optional)</span>
            <input
              type="number"
              min="50"
              max="5000"
              step="10"
              placeholder="e.g. 350"
              value={form.budget}
              onChange={(e) => set("budget", e.target.value)}
            />
          </label>
        </div>

        <div className="field">
          <span>Allergens to avoid</span>
          <div className="chip-grid">
            {allergens.map((a) => (
              <button
                type="button"
                key={a}
                className={`chip-toggle ${form.allergens.includes(a) ? "on" : ""}`}
                onClick={() => toggleAllergen(a)}
                aria-pressed={form.allergens.includes(a)}
              >
                {ALLERGEN_LABELS[a] || a}
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span>Delivery address label</span>
          <input
            value={form.address_label}
            onChange={(e) => set("address_label", e.target.value)}
            placeholder="e.g. Home · Indiranagar"
            maxLength={120}
          />
          <small className="field-help">Delivery ETA is computed from the restaurant to your city-centre address.</small>
        </label>

        {error && <div className="form-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
      </form>
    </div>
  );
}

export { useMemo };
