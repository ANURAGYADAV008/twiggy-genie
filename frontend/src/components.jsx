import React, { useEffect, useMemo, useRef, useState } from "react";
import { authGuest, authLogin, authRegister } from "./api.js";

export const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

export const DIET_LABELS = {
  any: "No restriction",
  veg: "Vegetarian",
  eggetarian: "Eggetarian",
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

// ---------------------------------------------------------------------------
// Icons (inline, hairline stroke)
// ---------------------------------------------------------------------------
const ICON_PATHS = {
  leaf: (
    <>
      <path d="M5 19c0-8 5-13 14-14 1 9-4 14-12 14" />
      <path d="M5 19c3-4 7-7 11-9" />
    </>
  ),
  mic: (
    <>
      <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" />
      <path d="M5 11v1a7 7 0 0 0 14 0v-1" />
      <path d="M12 19v3" />
      <path d="M8 22h8" />
    </>
  ),
  stop: <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" />,
  send: (
    <>
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12" />
      <path d="m18 6-12 12" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </>
  ),
  volumeOn: (
    <>
      <path d="M11 5 6 9H2v6h4l5 4V5Z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </>
  ),
  volumeOff: (
    <>
      <path d="M11 5 6 9H2v6h4l5 4V5Z" />
      <path d="m22 9-6 6" />
      <path d="m16 9 6 6" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  chevronDown: <path d="m6 9 6 6 6-6" />,
  compose: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  arrowRight: (
    <>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </>
  ),
  arrowLeft: (
    <>
      <path d="M19 12H5" />
      <path d="m11 18-6-6 6-6" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  sparkle: (
    <>
      <path d="M12 3.5 13.9 9l5.6 2-5.6 2-1.9 5.5L10.1 13 4.5 11l5.6-2L12 3.5Z" />
      <path d="M19 3v3" />
      <path d="M17.5 4.5h3" />
    </>
  ),
  bolt: <path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12L13 2Z" />,
  cart: (
    <>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M2 3h3l2.6 12.2a1.5 1.5 0 0 0 1.5 1.2h8.7a1.5 1.5 0 0 0 1.5-1.2L21 7H6" />
    </>
  ),
};

export function Icon({ name, size = 18, strokeWidth = 1.75, className = "" }) {
  return (
    <svg
      className={`icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name] || null}
    </svg>
  );
}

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
        <Icon name="leaf" size={16} strokeWidth={1.9} />
      </span>
      <span className="brand-text">
        <strong>Twiggy Genie</strong>
        {!small && <small>Food, ordered by conversation</small>}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Landing page
// ---------------------------------------------------------------------------
const LANDING_CHIPS = [
  "Vegan, high-protein, under ₹250",
  "No onion, no garlic",
  "Gluten-free thali",
  "Comfort food under ₹200",
];

const LANDING_TRACE = [
  { name: "parse_constraints", args: "{ diet: vegetarian, budget: ≤350, allergens: [peanut], spice: high }", ms: "142 ms" },
  { name: "search_menu", args: '{ query: "spicy vegetarian", filters: applied }', ms: "678 ms" },
  { name: "validate_order", args: "{ allergen_check: pass, price_check: pass }", ms: "360 ms" },
];

export function LandingPage({ meta, onOpenAuth }) {
  const [prompt, setPrompt] = useState("");
  const cities = meta?.cities?.length || 6;
  const dishes = meta?.dishes || 3000;
  const restaurants = meta?.restaurants || 120;
  const toolCount = meta?.tools?.length || 8;
  const tools = meta?.tools || [
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ];

  const tryGenie = (e) => {
    e?.preventDefault();
    onOpenAuth?.("guest", prompt.trim());
  };

  return (
    <div className="landing" id="top">
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <a className="landing-brand" href="#top" aria-label="Twiggy Genie home">
            <span className="brand-mark" aria-hidden="true">
              <Icon name="leaf" size={17} strokeWidth={1.8} />
            </span>
            <span className="landing-brand-text">
              <strong>Twiggy Genie</strong>
              <small>AI Food Ordering</small>
            </span>
          </a>
          <nav className="landing-links" aria-label="Primary">
            <a href="#product">Product</a>
            <a href="#how-it-works">How it works</a>
            <a href="#evals">Evals</a>
            <a href="/docs" target="_blank" rel="noreferrer">
              Docs
            </a>
            <a href="#pricing">Pricing</a>
          </nav>
          <div className="landing-actions">
            <button type="button" className="landing-signin" onClick={() => onOpenAuth?.("login")}>
              Sign in
            </button>
            <button type="button" className="btn btn-primary landing-cta" onClick={() => onOpenAuth?.("register")}>
              Get early access <Icon name="arrowRight" size={15} />
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="hero" id="product" aria-label="Product">
          <div className="hero-copy">
            <span className="hero-eyebrow">
              <i aria-hidden="true" /> AI food ordering assistant
            </span>
            <h1 className="hero-title">
              Order food by
              <br />
              just <em>saying it.</em>
            </h1>
            <p className="hero-lede">
              Twiggy Genie understands your diet, allergies and budget — then orders exactly what fits, in one sentence.
            </p>

            <form className="hero-prompt" onSubmit={tryGenie}>
              <div className="hero-prompt-row">
                <Icon name="sparkle" size={18} className="hero-prompt-ico" />
                <input
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Spicy, under ₹300, no peanuts, vegetarian"
                  aria-label="Describe what you feel like eating"
                  maxLength={200}
                />
              </div>
              <div className="hero-prompt-foot">
                <span className="hero-prompt-hint">Type it like you&apos;d say it</span>
                <button type="submit" className="btn btn-primary hero-try">
                  Try Genie <Icon name="arrowRight" size={15} />
                </button>
              </div>
            </form>

            <div className="hero-meta">
              <a className="hero-link" href="#docs">
                Connect via MCP <Icon name="arrowRight" size={13} />
              </a>
              <span>No app. No endless scrolling.</span>
              <span className="hero-meta-right">
                <Icon name="bolt" size={13} /> {toolCount} tools · live trace
              </span>
            </div>

            <div className="hero-chips" aria-label="Example requests">
              {LANDING_CHIPS.map((chip) => (
                <button key={chip} type="button" className="hero-chip" onClick={() => setPrompt(chip)}>
                  {chip}
                </button>
              ))}
            </div>

            <p className="hero-trust">
              {restaurants} restaurants · {Number(dishes).toLocaleString("en-IN")} dishes · {cities} Indian cities
            </p>
          </div>

          <div className="hero-preview" aria-label="Product preview">
            <div className="preview-card">
              <header className="preview-head">
                <span className="preview-brand">
                  <Icon name="leaf" size={15} strokeWidth={1.9} />
                  <strong>Twiggy Genie</strong>
                </span>
                <span className="preview-live">
                  <i aria-hidden="true" /> Live preview
                </span>
                <span className="preview-time">today, 12:42 pm</span>
                <span className="preview-dots" aria-hidden="true">
                  ···
                </span>
              </header>

              <div className="preview-body">
                <div className="preview-user-row">
                  <span className="preview-bubble">Spicy, under ₹350, no peanuts, vegetarian</span>
                  <span className="preview-you">You</span>
                </div>

                <div className="preview-assistant">
                  <span className="preview-avatar" aria-hidden="true">
                    <Icon name="leaf" size={14} strokeWidth={1.9} />
                  </span>
                  <div>
                    <div className="preview-assistant-head">
                      <strong>Twiggy Genie</strong>
                      <span>12:42 pm</span>
                    </div>
                    <p>
                      Got it. Found 1 dish that fits all your constraints —{" "}
                      <strong>spicy, vegetarian, peanut-free and under ₹350.</strong>
                    </p>
                  </div>
                </div>

                <div className="preview-trace">
                  <div className="preview-trace-head">
                    <span>TOOL TRACE</span>
                    <span>MCP · 3 calls · 1.18s</span>
                  </div>
                  {LANDING_TRACE.map((row) => (
                    <div key={row.name} className="preview-trace-row">
                      <span className="preview-check" aria-hidden="true">
                        <Icon name="check" size={10} strokeWidth={2.4} />
                      </span>
                      <div className="preview-trace-main">
                        <code>{row.name}</code>
                        <span>{row.args}</span>
                      </div>
                      <span className="preview-trace-ms">{row.ms}</span>
                    </div>
                  ))}
                </div>

                <div className="preview-dish">
                  <span className="preview-match">BEST MATCH</span>
                  <div className="preview-dish-top">
                    <div className="preview-dish-tile" aria-hidden="true">
                      <Icon name="leaf" size={26} strokeWidth={1.4} />
                    </div>
                    <div className="preview-dish-info">
                      <div className="preview-dish-name">
                        <strong>Paneer Tikka Salad</strong>
                        <span className="preview-veg">
                          <DietMark vegType="veg" /> Vegetarian
                        </span>
                      </div>
                      <p>Charred cottage cheese, smoked spices, mint chutney · Sweet House 6</p>
                      <div className="preview-tags">
                        <span className="preview-tag">Spicy</span>
                        <span className="preview-tag">
                          <Icon name="check" size={10} /> No peanuts
                        </span>
                        <span className="preview-tag">
                          <Icon name="check" size={10} /> Under ₹350
                        </span>
                      </div>
                    </div>
                    <div className="preview-dish-buy">
                      <strong className="preview-price">₹338</strong>
                      <span className="preview-under">under budget</span>
                      <span className="preview-qty">
                        <i>−</i> 1 <i>+</i>
                      </span>
                      <span className="preview-add">Add</span>
                    </div>
                  </div>
                </div>

                <div className="preview-cart">
                  <div className="preview-cart-head">
                    <span>CART</span>
                    <span>1 item</span>
                  </div>
                  <div className="preview-cart-row">
                    <span>Subtotal</span>
                    <span>₹338</span>
                  </div>
                  <div className="preview-cart-row">
                    <span>Delivery</span>
                    <span>Free</span>
                  </div>
                  <div className="preview-cart-total">
                    <span>Total</span>
                    <strong>₹338</strong>
                    <span className="preview-place">
                      Place order <Icon name="arrowRight" size={12} />
                    </span>
                  </div>
                  <p className="preview-cart-note">
                    Arriving in 25–35 min · All constraints verified <Icon name="check" size={11} />
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="stats" id="evals" aria-label="Evaluation results">
          <div className="stats-inner">
            <div className="stat">
              <strong>40/40</strong>
              <span className="stat-label">EVAL INTENTS</span>
              <p>Passed across diet, spice, budget &amp; allergen queries.</p>
            </div>
            <div className="stat">
              <strong>0</strong>
              <span className="stat-label">CONSTRAINT VIOLATIONS</span>
              <p>Across allergens, budget and dietary filters in testing.</p>
            </div>
            <div className="stat">
              <strong>3</strong>
              <span className="stat-label">TOOL CALLS PER ORDER</span>
              <p>Parse → search → validate. No guesswork.</p>
            </div>
          </div>
        </section>

        <section className="landing-section" id="how-it-works">
          <div className="section-head">
            <span className="section-eyebrow">HOW IT WORKS</span>
            <h2>One sentence in. A careful order out.</h2>
            <p>
              Genie plans with typed tools, checks every constraint against your profile, and never places an order without your explicit
              yes.
            </p>
          </div>
          <div className="steps-grid">
            <article className="step-card">
              <span className="step-num">01</span>
              <h3>Say what you feel like</h3>
              <p>Type or speak a craving — a cuisine, a dish, a budget, a spice level, or all of it at once.</p>
            </article>
            <article className="step-card">
              <span className="step-num">02</span>
              <h3>Watch every check</h3>
              <p>
                Restaurant hours, diet, allergens, ETA and price are verified live. The tool trace shows each call and its timing.
              </p>
            </article>
            <article className="step-card">
              <span className="step-num">03</span>
              <h3>Confirm, then track</h3>
              <p>
                The preview locks prices with a five-minute countdown. After you place the order, a live timeline follows it along.
              </p>
            </article>
          </div>
        </section>

        <section className="landing-section landing-docs" id="docs">
          <div className="docs-copy">
            <span className="section-eyebrow">DEVELOPERS</span>
            <h2>Built on MCP and typed tool calls.</h2>
            <p>
              Every action goes through a small, auditable tool surface. The same tools power the chat app and the MCP endpoint at{" "}
              <code>{meta?.mcp_endpoint || "/mcp"}</code>.
            </p>
            <div className="docs-actions">
              <a className="btn btn-secondary" href="/docs" target="_blank" rel="noreferrer">
                Read the API docs <Icon name="arrowRight" size={15} />
              </a>
              <span className="docs-engine">engine · {meta?.engine || "local"}</span>
            </div>
          </div>
          <pre className="docs-tools" aria-label="Available tools">
            {tools.join("\n")}
          </pre>
        </section>

        <section className="landing-section landing-pricing" id="pricing">
          <div>
            <span className="section-eyebrow">PRICING</span>
            <h2>Free to try. Nothing to install.</h2>
            <p>
              Open the app, describe what you&apos;re craving, and confirm only when the preview looks right. Orders run against a simulated
              catalogue with real guardrails.
            </p>
          </div>
          <div className="pricing-actions">
            <button type="button" className="btn btn-primary" onClick={() => onOpenAuth?.("guest")}>
              Get started <Icon name="arrowRight" size={15} />
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => onOpenAuth?.("login")}>
              Sign in
            </button>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <Logo />
          <div className="footer-links">
            <a href="#product">Product</a>
            <a href="#how-it-works">How it works</a>
            <a href="#evals">Evals</a>
            <a href="/docs" target="_blank" rel="noreferrer">
              API docs
            </a>
          </div>
          <span className="footer-note">
            AI food ordering · {cities} cities
          </span>
        </div>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Auth screen — centred card on paper background
// ---------------------------------------------------------------------------
export function AuthScreen({ meta, onAuthed, initialMode = "guest", initialPrompt = "", onBack }) {
  const [mode, setMode] = useState(initialMode);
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
      {onBack && (
        <button type="button" className="auth-back" onClick={onBack}>
          <Icon name="arrowLeft" size={15} /> Back to home
        </button>
      )}
      <div className="auth-wrap">
        <div className="auth-brand">
          <Logo />
          <p>Profile-aware food ordering for six Indian cities.</p>
        </div>

        <form className="auth-card" onSubmit={submit}>
          <h1>{mode === "guest" ? "What are you craving?" : mode === "login" ? "Welcome back" : "Create your account"}</h1>
          <p className="auth-lede">
            Tell Genie what you feel like. It checks your diet, allergens and budget, then shows a preview before anything is ordered.
          </p>
          {initialPrompt && (
            <div className="auth-prompt">
              <span>Genie will start with</span>
              <strong>“{initialPrompt}”</strong>
            </div>
          )}

          <div className="auth-tabs" role="tablist">
            {[
              ["guest", "Guest"],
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
            <div className={`field-row ${mode === "register" ? "" : "single"}`}>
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
            {loading ? "Please wait…" : mode === "guest" ? "Continue as guest" : mode === "login" ? "Log in" : "Create account"}
          </button>

          {mode === "login" && (
            <button type="button" className="btn btn-ghost btn-block" onClick={useDemo} disabled={loading}>
              Use the demo account
            </button>
          )}
          {mode === "login" && <p className="auth-hint">demo@twiggy.dev · demo1234</p>}

          <p className="auth-fineprint">
            You can set your diet, allergens, city and budget right after signing in. Guest carts live on this device&apos;s session only.
          </p>
        </form>

        <p className="auth-foot">Profile-aware picks · Guardrails on every order · Voice or text</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat message
// ---------------------------------------------------------------------------
function formatClock(date) {
  try {
    return new Date(date).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  } catch {
    return "";
  }
}

export function MessageBubble({ message, onConfirm, onDecline }) {
  const isUser = message.role === "user";
  const waiting = message.streaming && !message.text;
  const [stamp] = useState(() => formatClock(new Date()));

  if (isUser) {
    return (
      <div className="msg msg-user">
        <div className="msg-bubble">
          <RichText text={message.text} />
        </div>
        <time className="msg-time">{stamp}</time>
      </div>
    );
  }

  return (
    <div className="msg msg-assistant">
      <div className="msg-body">
        {waiting ? (
          <span className="typing" aria-label="Genie is thinking">
            <i />
            <i />
            <i />
          </span>
        ) : (
          <div className="msg-text">
            <RichText text={message.text} />
            {message.streaming && <span className="caret" />}
          </div>
        )}
      </div>
      {(message.trace || []).length > 0 && <ToolTracePanel trace={message.trace} busy={message.streaming} />}
      {message.error && <div className="msg-error">{message.error}</div>}
      {message.status && <div className="msg-status">{message.status}</div>}
      {!message.streaming && message.engine && (() => {
        const toolCount = (message.trace || []).length || message.steps || 0;
        return (
          <div className="msg-meta">
            <span className="meta-pill">{ENGINE_LABELS[message.engine] || "Local planner"}</span>
            {toolCount > 0 && (
              <span>
                {toolCount} tool step{toolCount === 1 ? "" : "s"}
              </span>
            )}
            {typeof message.t_first_token_ms === "number" && <span>first token {Math.round(message.t_first_token_ms)} ms</span>}
            {typeof message.t_total_ms === "number" && <span>total {Math.round(message.t_total_ms)} ms</span>}
            <time className="msg-time">{stamp}</time>
          </div>
        );
      })()}
      {!message.streaming && !message.engine && <time className="msg-time">{stamp}</time>}
      {!message.streaming && message.showConfirmActions && (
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
  );
}

// ---------------------------------------------------------------------------
// Tool trace — terminal log
// ---------------------------------------------------------------------------
function compactArgs(args) {
  if (!args || typeof args !== "object") return "";
  const parts = [];
  for (const [key, value] of Object.entries(args)) {
    if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    const text = Array.isArray(value) ? value.join(",") : typeof value === "object" ? JSON.stringify(value) : String(value);
    parts.push(`${key}=${text.length > 22 ? `${text.slice(0, 21)}…` : text}`);
    if (parts.length >= 2) break;
  }
  return parts.join(" ");
}

function formatMs(ms) {
  const n = Number(ms || 0);
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${Math.round(n)}ms`;
}

export function ToolTracePanel({ trace, busy }) {
  const items = trace || [];
  const [listOpen, setListOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const trackRef = useRef(null);
  const totalMs = items.reduce((sum, t) => sum + (Number(t.duration_ms) || 0), 0);
  const live = Boolean(busy) || items.some((t) => t.running);

  useEffect(() => {
    if (activeIdx >= items.length && items.length > 0) {
      setActiveIdx(items.length - 1);
    }
  }, [items.length, activeIdx]);

  if (items.length === 0) return null;

  const goTo = (idx) => {
    if (!items.length) return;
    const next = items.length >= 3 ? (idx + items.length) % items.length : Math.max(0, Math.min(items.length - 1, idx));
    setActiveIdx(next);
    const track = trackRef.current;
    const slide = track?.children?.[next];
    if (slide && track) {
      track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: "smooth" });
    }
  };

  const openToolDetail = (idx) => {
    setDetailOpen(true);
    setActiveIdx(idx);
    requestAnimationFrame(() => {
      const track = trackRef.current;
      const slide = track?.children?.[idx];
      if (slide && track) {
        track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: "auto" });
      }
    });
  };

  const onTrackScroll = () => {
    const track = trackRef.current;
    if (!track || !track.clientWidth) return;
    const idx = Math.round(track.scrollLeft / track.clientWidth);
    if (idx !== activeIdx && idx >= 0 && idx < items.length) setActiveIdx(idx);
  };

  return (
    <section className={`trace-card ${listOpen ? "open" : ""}`} aria-label="Tool trace">
      <button
        type="button"
        className="trace-toggle"
        onClick={() => {
          setListOpen((v) => {
            if (v) setDetailOpen(false);
            return !v;
          });
        }}
        aria-expanded={listOpen}
      >
        <span className="trace-toggle-left">
          <span className="trace-prompt-icon" aria-hidden="true">&gt;_</span>
          <span className="trace-title">tool trace</span>
          <span className="trace-meta">
            {live && <i className="live-dot" />}
            {items.length} step{items.length === 1 ? "" : "s"}
            {totalMs > 0 ? ` · ${(totalMs / 1000).toFixed(2)}s` : ""}
          </span>
        </span>
        <span className="trace-toggle-right">
          <span className="trace-hint">{listOpen ? "Hide" : "Show tools"}</span>
          <Icon name="chevronDown" size={14} className={`trace-chev ${listOpen ? "up" : ""}`} />
        </span>
      </button>

      {listOpen && (
        <div className="trace-compact">
          {items.map((t, idx) => {
            const state = t.running ? "running" : t.ok ? "ok" : "fail";
            const selected = detailOpen && activeIdx === idx;
            return (
              <button
                key={t.id || `${t.name}-${t.step}-${idx}`}
                type="button"
                className={`trace-compact-row trace-compact-btn ${state} ${selected ? "selected" : ""}`}
                onClick={() => (selected ? setDetailOpen(false) : openToolDetail(idx))}
                aria-expanded={selected}
              >
                <code className="trace-compact-cmd">
                  &gt; {t.name}({compactArgs(t.arguments)})
                </code>
                <span className="trace-compact-status">
                  {t.running ? "…" : t.ok ? "✓" : "✕"}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {listOpen && detailOpen && (
        <div className="trace-carousel" role="region" aria-roledescription="carousel" aria-label="Tool call details">
          <div className="trace-carousel-bar">
            <span className="trace-slide-count">
              Tool {activeIdx + 1} of {items.length}
            </span>
            <div className="trace-carousel-controls">
              <button
                type="button"
                className="trace-nav-btn"
                onClick={() => goTo(activeIdx - 1)}
                disabled={items.length < 3 && activeIdx === 0}
                aria-label="Previous tool"
              >
                ‹
              </button>
              <button
                type="button"
                className="trace-nav-btn"
                onClick={() => goTo(activeIdx + 1)}
                disabled={items.length < 3 && activeIdx === items.length - 1}
                aria-label="Next tool"
              >
                ›
              </button>
              <button
                type="button"
                className="trace-nav-btn"
                onClick={() => setDetailOpen(false)}
                aria-label="Close tool details"
                title="Close details"
              >
                ×
              </button>
            </div>
          </div>

          <div
            ref={trackRef}
            className="trace-carousel-track"
            tabIndex={0}
            role="group"
            aria-label="Tool slides"
            onScroll={onTrackScroll}
          >
            {items.map((t, idx) => {
              const state = t.running ? "running" : t.ok ? "ok" : "fail";
              return (
                <article
                  key={t.id || `${t.name}-${t.step}-${idx}`}
                  className={`trace-slide ${state}`}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={`${idx + 1} of ${items.length}`}
                >
                  <header className="trace-slide-head">
                    <div className="trace-slide-title">
                      <span className={`trace-dot ${state}`} />
                      <code>{t.name}</code>
                    </div>
                    <div className="trace-slide-badges">
                      <span className={`trace-badge ${state}`}>
                        {t.running ? "Running" : t.ok ? "✓ OK" : `✕ ${t.error || "Failed"}`}
                      </span>
                      <span className="trace-time">{t.running ? "…" : formatMs(t.duration_ms)}</span>
                    </div>
                  </header>

                  {!t.running && t.summary && (
                    <div className="trace-slide-section">
                      <span className="trace-label">Result</span>
                      <p className="trace-summary-box">{t.summary}</p>
                    </div>
                  )}

                  <div className="trace-slide-section">
                    <span className="trace-label">Arguments</span>
                    <pre className="trace-json">
                      {t.arguments && Object.keys(t.arguments).length > 0
                        ? JSON.stringify(t.arguments, null, 2)
                        : "{}"}
                    </pre>
                  </div>
                </article>
              );
            })}
          </div>

          <p className="sr-only" role="status" aria-live="polite">
            Showing tool {activeIdx + 1} of {items.length}: {items[activeIdx]?.name}
          </p>

          {items.length > 1 && (
            <nav className="trace-markers" aria-label="Choose a tool slide">
              {items.map((t, idx) => (
                <button
                  key={t.id || idx}
                  type="button"
                  className="trace-marker-dot"
                  aria-label={`Go to tool ${idx + 1}: ${t.name}`}
                  aria-current={idx === activeIdx ? "true" : "false"}
                  onClick={() => goTo(idx)}
                />
              ))}
            </nav>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Results — restaurant cards and dishes built from tool results
// ---------------------------------------------------------------------------
const PRICE_BANDS = { 1: "₹", 2: "₹₹", 3: "₹₹₹", 4: "₹₹₹₹" };
const DIET_SHORT = { veg: "Vegetarian", jain: "Jain", nonveg: "Non-veg" };

function initials(name) {
  const words = String(name || "?").split(/\s+/).filter((w) => w && !/^\d+$/.test(w));
  if (!words.length) return "?";
  return words
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

function DietMark({ vegType }) {
  const isVeg = vegType === "veg" || vegType === "jain";
  const label = isVeg ? "Vegetarian" : "Non-vegetarian";
  return (
    <span className={`diet-mark ${isVeg ? "veg" : "nonveg"}`} title={label} role="img" aria-label={label}>
      <i />
    </span>
  );
}

function SpiceDots({ level }) {
  if (typeof level !== "number") return null;
  const n = Math.max(0, Math.min(5, Math.round(level)));
  return (
    <span className="spice" title={`Spice level ${n} of 5`} role="img" aria-label={`Spice level ${n} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= n ? "on" : ""} />
      ))}
    </span>
  );
}

export function ResultsPanel({ trace, cart, busy, onAddDish, onChangeQty, user }) {
  const [filter, setFilter] = useState("all");
  const model = useMemo(() => {
    const items = Array.isArray(trace) ? trace : [];
    const menus = {};
    let lastSearch = null;
    items.forEach((t) => {
      if (t.running || !t.ok || !t.result) return;
      if (t.name === "search_restaurants" && Array.isArray(t.result.restaurants) && t.result.restaurants.length > 0) {
        lastSearch = t;
      }
      if (t.name === "get_menu" && t.result.restaurant && t.result.restaurant.id) {
        menus[t.result.restaurant.id] = t.result;
      }
    });
    let restaurants = lastSearch ? [...lastSearch.result.restaurants] : [];
    Object.values(menus).forEach((m) => {
      const r = m.restaurant;
      if (r && !restaurants.some((x) => x.id === r.id)) restaurants.push(r);
    });
    const seen = new Set();
    restaurants = restaurants.filter((r) => r && r.id && !seen.has(r.id) && seen.add(r.id));
    return {
      restaurants,
      menus,
      args: lastSearch?.arguments || {},
      city: lastSearch?.result?.city || user?.city || "",
    };
  }, [trace, user?.city]);

  const { restaurants, menus, args, city } = model;
  const summary = [];
  if (restaurants.length) summary.push(`${restaurants.length} restaurant${restaurants.length === 1 ? "" : "s"}`);
  if (args.cuisine) summary.push(args.cuisine);
  if (args.diet && DIET_SHORT[args.diet]) summary.push(DIET_SHORT[args.diet]);
  if (args.max_price) summary.push(`Under ${inr(args.max_price)}`);
  if (args.max_eta_minutes) summary.push(`Within ${args.max_eta_minutes} min`);
  if (args.query) summary.push(`“${args.query}”`);

  const cartItems = cart?.items || [];

  return (
    <section className="results-panel" aria-label="Results">
      <div className="results-head-row">
        <div className="results-head">
          <span className="eyebrow">RECOMMENDED FOR YOU · {city ? city.toUpperCase() : "NEARBY"}</span>
          <h2>Tonight&apos;s shortlist</h2>
          <p className="results-sub">{restaurants.length ? summary.join(" · ") : "Matched to your profile, budget and timing."}</p>
        </div>
        <div className="filter-pills" role="group" aria-label="Filter dishes">
          {[
            ["all", "All"],
            ["veg", "Veg Only"],
            ["under300", "Under ₹300"],
            ["quick", "Delivery < 35m"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`filter-pill ${filter === key ? "active" : ""}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {restaurants.length === 0 ? (
        <p className="results-empty">
          When Genie searches for dishes or restaurants, the matching restaurant cards and menus will appear here.
        </p>
      ) : (
        <div className="rest-list">
          {restaurants.map((r) => {
            const menu = menus[r.id];
            const menuInfo = menu?.restaurant || {};
            const closed = r.is_open === false || menuInfo.is_open === false;
            const seenDishNames = new Set();
            const dedupe = (list) =>
              list.filter((d) => {
                const key = String(d?.name || "").trim().toLowerCase();
                if (!key || seenDishNames.has(key)) return false;
                seenDishNames.add(key);
                return true;
              });
            const filterDish = (d) => {
              if (filter === "veg") return d.veg_type === "veg" || d.veg_type === "jain";
              if (filter === "under300") return Number(d.price || 0) <= 300;
              if (filter === "quick") return Number(d.eta_minutes || eta || 99) <= 35;
              return true;
            };
            const rawDishes = (menu?.dishes?.length
              ? dedupe(menu.dishes)
              : dedupe(
                  (r.top_dishes || []).map((d) => ({
                    id: d.dish_id || d.id,
                    name: d.name,
                    price: d.price,
                    rating: d.rating,
                    eta_minutes: d.eta_minutes,
                    veg_type: d.veg_type,
                    spice_level: d.spice_level,
                    allergens: d.allergens,
                  }))
                )
            ).filter(filterDish).slice(0, 5);
            const cuisine = r.cuisine || menuInfo.cuisine || "";
            const rating = r.rating ?? menuInfo.rating;
            const eta = r.eta_minutes ?? menuInfo.eta_minutes;
            const band = PRICE_BANDS[r.price_band] || (r.price_band ? "₹".repeat(Math.min(4, Number(r.price_band))) : "");
            const metaParts = [cuisine, rating ? `★ ${Number(rating).toFixed(1)}` : "", eta ? `${eta} min` : "", band].filter(Boolean);
            return (
              <article key={r.id} className={`rest-card ${closed ? "closed" : ""}`}>
                <header className="rest-head">
                  <div className="rest-tile" aria-hidden="true">
                    {initials(r.name)}
                  </div>
                  <div className="rest-info">
                    <div className="rest-title-row">
                      <h4>{r.name}</h4>
                      {closed && <span className="tag tag-closed">Closed</span>}
                    </div>
                    <p className="rest-meta">{metaParts.join(" · ")}</p>
                  </div>
                </header>
                {rawDishes.length > 0 && (
                  <ul className="dish-list">
                    {rawDishes.map((d) => {
                      const dishId = d.id || d.dish_id;
                      const cartItem = cartItems.find((i) => i.dish_id === dishId);
                      const disabled = closed || busy;
                      return (
                        <li key={dishId || d.name} className={`dish-row ${closed ? "disabled" : ""}`}>
                          <div className="dish-main">
                            <div className="dish-name-row">
                              {d.veg_type && <DietMark vegType={d.veg_type} />}
                              <span className="dish-name">{d.name}</span>
                              {typeof d.spice_level === "number" && d.spice_level > 0 && <SpiceDots level={d.spice_level} />}
                            </div>
                            {Array.isArray(d.allergens) && d.allergens.length > 0 && (
                              <div className="dish-tags">
                                {d.allergens.map((a) => (
                                  <span key={a} className="allergen-pill">
                                    {ALLERGEN_LABELS[a] || a}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="dish-side">
                            <span className="dish-price">{inr(d.price)}</span>
                            {cartItem ? (
                              <div className="stepper" role="group" aria-label={`Quantity for ${d.name}`}>
                                <button
                                  type="button"
                                  aria-label={`Remove one ${d.name}`}
                                  onClick={() => onChangeQty(cartItem, -1)}
                                  disabled={disabled}
                                >
                                  −
                                </button>
                                <span>{cartItem.quantity}</span>
                                <button
                                  type="button"
                                  aria-label={`Add one ${d.name}`}
                                  onClick={() => onChangeQty(cartItem, 1)}
                                  disabled={disabled}
                                >
                                  +
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-add"
                                onClick={() => onAddDish(d, r)}
                                disabled={disabled || !dishId}
                                title={closed ? "Restaurant is closed" : `Add ${d.name} to cart`}
                              >
                                Add
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------
export function CartPanel({ cart, busy, hasConfirmation, onPreview, onClear, onChangeQty, onRemove }) {
  const items = cart?.items || [];
  const total = cart?.total || 0;
  const subtotal = cart?.subtotal ?? total;
  const isEmpty = items.length === 0;
  return (
    <section className="card cart-card">
      <header className="card-head">
        <div>
          <span className="eyebrow">YOUR CART</span>
          <h3 className="serif-title">Order summary</h3>
        </div>
        {!isEmpty && (
          <button className="link-btn" onClick={onClear} disabled={busy}>
            Clear
          </button>
        )}
      </header>
      {isEmpty ? (
        <p className="empty-note">
          Your cart is empty. Ask Genie for a dish, a cuisine or a budget, and it will pick something that fits your profile.
        </p>
      ) : (
        <>
          <div className="cart-rest">
            <span>{cart.restaurant_name}</span>
            <code>{cart.restaurant_id}</code>
          </div>
          <ul className="cart-items">
            {items.map((item) => (
              <li key={item.dish_id} className="cart-item">
                <div className="ci-top">
                  <div className="ci-info">
                    <div className="ci-name">
                      {item.veg_type && <DietMark vegType={item.veg_type} />}
                      <strong>{item.name}</strong>
                    </div>
                    <small className="ci-unit">{inr(item.unit_price)} each</small>
                    {Array.isArray(item.allergens) && item.allergens.length > 0 && (
                      <div className="ci-tags">
                        {item.allergens.map((a) => (
                          <span key={a} className="allergen-pill">
                            {ALLERGEN_LABELS[a] || a}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="icon-btn ci-remove"
                    title="Remove item"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => onRemove(item)}
                    disabled={busy}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
                <div className="ci-bottom">
                  <div className="stepper" role="group" aria-label={`Quantity for ${item.name}`}>
                    <button
                      type="button"
                      aria-label={`Remove one ${item.name}`}
                      onClick={() => onChangeQty(item, -1)}
                      disabled={busy}
                    >
                      −
                    </button>
                    <span>{item.quantity}</span>
                    <button type="button" aria-label={`Add one ${item.name}`} onClick={() => onChangeQty(item, 1)} disabled={busy}>
                      +
                    </button>
                  </div>
                  <div className="ci-total">{inr(item.line_total)}</div>
                </div>
              </li>
            ))}
          </ul>
          <div className="cart-totals">
            <div className="sum-row">
              <span>Subtotal</span>
              <span>{inr(subtotal)}</span>
            </div>
            <div className="sum-row sum-total">
              <span>Total</span>
              <strong>{inr(total)}</strong>
            </div>
            <p className="cart-note">Delivery and taxes are confirmed in the order preview.</p>
          </div>
          <div className="cart-foot">
            {cart.requires_extra_confirmation && (
              <p className="warn-note">Above ₹2,000 — you&apos;ll be asked to confirm again before ordering.</p>
            )}
            <button className="btn btn-primary btn-block" onClick={onPreview} disabled={busy}>
              {hasConfirmation ? `Place order · ${inr(total)} →` : `Preview order · ${inr(total)}`}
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
  const preview = confirmation.preview || {};
  const subtotal = preview.subtotal ?? confirmation.total;
  const deliveryFee = preview.delivery_fee;
  return (
    <section className={`card confirm-card ${high ? "high" : ""}`}>
      <header className="confirm-head">
        <h3>{high ? "Confirm high-value order" : "Confirm your order"}</h3>
        <span className={`countdown ${expired ? "expired" : ""}`} title="Confirmation expires in 5 minutes">
          <Icon name="clock" size={12} />
          {remaining === null ? "5:00" : expired ? "Expired" : `${mins}:${String(secs).padStart(2, "0")}`}
        </span>
      </header>
      <div className="confirm-rest">
        <strong>{confirmation.restaurant_name}</strong>
        <code>{confirmation.restaurant_id}</code>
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
      <div className="confirm-breakdown">
        <div className="sum-row">
          <span>Subtotal</span>
          <span>{inr(subtotal)}</span>
        </div>
        <div className="sum-row">
          <span>Delivery</span>
          <span>{deliveryFee === 0 ? "Free" : deliveryFee != null ? inr(deliveryFee) : "Included"}</span>
        </div>
        <div className="sum-row sum-total">
          <span>To pay</span>
          <strong>{inr(confirmation.total)}</strong>
        </div>
      </div>
      <div className="confirm-meta">
        <div>
          <small>Items</small>
          <strong>{confirmation.item_count ?? (confirmation.items || []).length}</strong>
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
          This total is above ₹2,000. Genie needs one more explicit confirmation — nothing is ordered until you say yes again.
        </p>
      )}
      <p className="confirm-id">
        Single-use confirmation <code>{String(confirmation.confirmation_id || "").slice(0, 14)}…</code>
      </p>
      <div className="confirm-actions">
        <button className="btn btn-primary" onClick={onConfirm} disabled={busy || expired}>
          {high ? `Place order · ${inr(confirmation.total)}` : "Place order"}
        </button>
        <button className="btn btn-ghost" onClick={onDecline} disabled={busy} title="Dismiss preview and edit your cart">
          Edit cart
        </button>
      </div>
      {expired && (
        <p className="form-error">This confirmation expired after 5 minutes. Ask Genie to preview the order again.</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Order tracking
// ---------------------------------------------------------------------------
const ORDER_STEPS = [
  ["PLACED", "Order placed"],
  ["ACCEPTED", "Accepted by kitchen"],
  ["PREPARING", "Preparing"],
  ["OUT_FOR_DELIVERY", "On the way"],
  ["DELIVERED", "Delivered"],
];

export function OrderPanel({ order, busy, onRefresh, onCancel }) {
  const statusUpper = String(order?.status || "").toUpperCase();
  const cancelled = statusUpper === "CANCELLED";
  const currentIdx = order ? ORDER_STEPS.findIndex(([key]) => key === statusUpper) : -1;
  const delivered = statusUpper === "DELIVERED";
  const active = order && !cancelled && !delivered;

  const stepState = (idx) => {
    if (cancelled || currentIdx < 0) return "upcoming";
    if (delivered) return idx <= currentIdx ? "done" : "upcoming";
    if (idx < currentIdx) return "done";
    if (idx === currentIdx) return "current";
    return "upcoming";
  };

  return (
    <section className="card order-card">
      <header className="card-head">
        <h3>Order tracking</h3>
        {order && (
          <button className="link-btn" onClick={onRefresh} disabled={busy}>
            Refresh
          </button>
        )}
      </header>
      {!order ? (
        <p className="empty-note">No orders yet. Once you place an order, its live status will appear here.</p>
      ) : (
        <>
          <div className="order-top">
            <div>
              <code className="order-id">{order.order_id}</code>
              <div className="order-rest">
                {order.restaurant_name} · {order.item_count} item{order.item_count === 1 ? "" : "s"}
              </div>
            </div>
            <span className={`order-status status-${order.status}`}>{String(order.status || "").replaceAll("_", " ")}</span>
          </div>

          {cancelled ? (
            <div className="cancelled-note">Order cancelled{order.cancel_reason ? ` — ${order.cancel_reason}` : ""}.</div>
          ) : (
            <ol className="timeline">
              {ORDER_STEPS.map(([key, label], idx) => (
                <li key={key} className={`timeline-step ${stepState(idx)}`}>
                  <span className="timeline-dot" />
                  <span className="timeline-label">{label}</span>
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
          <div className="order-meta">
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
            <p className="order-hint">
              Simulated live status updates every few seconds.{" "}
              {order.cancellable ? "You can still cancel this order." : "This order can no longer be cancelled."}
            </p>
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
            <Icon name="close" size={16} />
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
