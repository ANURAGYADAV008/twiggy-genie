import React, { useEffect, useMemo, useRef, useState } from "react";
import { authGuest, authLogin, authRegister } from "./api.js";

export const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

export const DIET_LABELS = {
  any: "Any diet",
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
  chevronUp: <path d="m18 15-6-6-6 6" />,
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
  cart: (
    <>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M2 3h3l2.6 12.2a1.5 1.5 0 0 0 1.5 1.2h8.7a1.5 1.5 0 0 0 1.5-1.2L21 7H6" />
    </>
  ),
  bowl: (
    <>
      <path d="M4 11h16a8 8 0 0 1-16 0Z" />
      <path d="M9 19h6" />
      <path d="M9 7.5c0-1 .8-1.5.8-2.5" />
      <path d="M14.2 7.5c0-1 .8-1.5.8-2.5" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 5 6v6c0 4.6 3.1 7.8 7 9 3.9-1.2 7-4.4 7-9V6l-7-3Z" />
      <path d="m9.2 12.2 2 2 3.8-4" />
    </>
  ),
  minus: <path d="M5 12h14" />,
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
  const cleaned = String(text || "").replace(/^\s*#{1,6}\s+/gm, "");
  const parts = cleaned.split(/(\*\*[^*]+\*\*)/g);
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
    <span className={`brand ${small ? "brand-small" : ""}`}>
      <span className="brand-mark" aria-hidden="true">
        <Icon name="leaf" size={small ? 15 : 17} strokeWidth={2} />
      </span>
      <span className="brand-text">Twiggy Genie</span>
    </span>
  );
}

function DietMark({ vegType }) {
  const kind = vegType === "veg" || vegType === "jain" ? "veg" : vegType === "egg" ? "egg" : "nonveg";
  const label = kind === "veg" ? "Vegetarian" : kind === "egg" ? "Egg" : "Non-vegetarian";
  return <span className={`diet-dot ${kind}`} role="img" aria-label={label} title={label} />;
}

function ItemTile({ vegType, small = false }) {
  const iconName = vegType === "veg" || vegType === "jain" ? "leaf" : "bowl";
  return (
    <span className={`item-tile ${small ? "is-sm" : ""}`} aria-hidden="true">
      <Icon name={iconName} size={small ? 16 : 19} strokeWidth={1.6} />
    </span>
  );
}

const RAW_META_LIST_RE = /^\s*(?:[-*•]|\d+\.)\s*(?:\*\*)?(?:Cuisine|Rating|ETA|Price|Open|Hours|Top dishes|Dishes|Delivery)(?:\*\*)?\s*:/im;
const MD_LIST_LINE_RE = /^\s*(?:[-*•]|\d+\.)\s+/;
const MD_TABLE_LINE_RE = /^\s*\|.*\|\s*$/;
const INTERNAL_ID_RE = /\s*\([RD]\d{3,5}\)/g;
const FAKE_LINK_RE = /[^.!?]*\b(?:sent you|emailed you|texted you)\b[^.!?]*\bconfirmation\s+link\b[^.!?]*[.!?]?/gi;
const CLOSING_SENTENCE_RE = /^(?:let me know|would you like|tell me|ask me|want me to|if you(?:'|’)d like|which (?:one|dish|restaurant)|pick any|shall i)/i;

function splitSentences(text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const RAW_MD_HEADING_RE = /^\s*#{1,6}\s+/gm;

function stripProseArtifacts(text) {
  return String(text || "")
    .replace(INTERNAL_ID_RE, "")
    .replace(FAKE_LINK_RE, "")
    .replace(RAW_MD_HEADING_RE, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function sanitizeAssistantProse(text, hasResults) {
  const raw = stripProseArtifacts(text);
  if (!raw) return { summary: "", closing: "", missingStructured: false };
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  if (hasResults) {
    const kept = lines
      .map((line) => line.trim())
      .filter((line) => line && !MD_LIST_LINE_RE.test(line) && !MD_TABLE_LINE_RE.test(line) && !/^---+$/.test(line))
      .map((line) => line.replace(/:\s*$/, "."));
    const joined = kept.join(" ").replace(/\s+/g, " ").replace(/:\s+(?=[A-Z])/g, ". ").trim();
    const sentences = splitSentences(joined);
    const summaryParts = [];
    const closingParts = [];
    for (const s of sentences) {
      if (closingParts.length > 0 || (summaryParts.length > 0 && (s.endsWith("?") || CLOSING_SENTENCE_RE.test(s)))) {
        closingParts.push(s);
      } else if (summaryParts.length === 0 && sentences.length > 1 && (s.endsWith("?") || CLOSING_SENTENCE_RE.test(s))) {
        closingParts.push(s);
      } else {
        summaryParts.push(s);
      }
    }
    const summary = summaryParts.join(" ").replace(/:\s*$/, ".").trim();
    const closing = closingParts.join(" ").trim();
    return {
      summary: summary || (closing ? "" : "Matching options are shown below."),
      closing,
      missingStructured: false,
    };
  }
  const hasRawMetaList = RAW_META_LIST_RE.test(raw);
  if (hasRawMetaList) {
    const kept = lines
      .map((line) => line.trim())
      .filter((line) => line && !MD_LIST_LINE_RE.test(line) && !MD_TABLE_LINE_RE.test(line) && !/^---+$/.test(line));
    return {
      summary: kept.join("\n").trim(),
      closing: "",
      missingStructured: true,
    };
  }
  const cleaned = lines
    .map((line) => {
      const trimmed = line.trim();
      if (MD_TABLE_LINE_RE.test(trimmed)) return "";
      if (MD_LIST_LINE_RE.test(trimmed)) return trimmed.replace(MD_LIST_LINE_RE, "");
      return trimmed;
    })
    .filter(Boolean)
    .join("\n");
  return { summary: cleaned, closing: "", missingStructured: false };
}

function dietTagLabel(vegType) {
  if (vegType === "jain") return "jain";
  if (vegType === "veg") return "veg";
  if (vegType === "egg") return "egg";
  if (vegType === "nonveg") return "non-veg";
  return "";
}

function computeProvableChecks(cart, user) {
  const items = cart?.items || [];
  if (!items.length || !user) return [];
  const checks = [];
  const diet = String(user.diet || "any").toLowerCase();
  const allJain = items.every((i) => i.veg_type === "veg" && i.jain_friendly === true);
  const allVeg = items.every((i) => i.veg_type === "veg");
  const allEggSafe = items.every((i) => i.veg_type === "veg" || i.veg_type === "egg");
  if (allJain) {
    checks.push("Jain");
  } else if (diet === "veg" && allVeg) {
    checks.push("Vegetarian");
  } else if (diet === "eggetarian" && allEggSafe) {
    checks.push("Eggetarian");
  } else if (diet === "any" && allVeg) {
    checks.push("Vegetarian");
  }
  const avoided = Array.isArray(user.allergens) ? user.allergens : [];
  for (const rawA of avoided) {
    const key = String(rawA || "").toLowerCase();
    if (!key) continue;
    const verifiedFree = items.every(
      (i) => Array.isArray(i.allergens) && !i.allergens.some((x) => String(x || "").toLowerCase() === key)
    );
    if (verifiedFree) {
      checks.push(`No ${(ALLERGEN_LABELS[key] || key).toLowerCase()}`);
    }
  }
  const budget = Number(user.budget);
  if (Number.isFinite(budget) && budget > 0) {
    const total = Number(cart?.total);
    if (Number.isFinite(total) && total <= budget) {
      checks.push(`Under ${inr(budget)}`);
    } else if (items.every((i) => Number.isFinite(Number(i.unit_price)) && Number(i.unit_price) <= budget)) {
      checks.push(`Dishes ≤ ${inr(budget)}`);
    }
  }
  if (cart?.restaurant_id && cart?.is_open !== false) {
    checks.push("Open restaurant");
  }
  return checks;
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------
function formatClock(date) {
  try {
    return new Date(date).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  } catch {
    return "";
  }
}

function formatMs(ms) {
  const n = Number(ms || 0);
  if (n >= 1000) return `${(n / 1000).toFixed(2)}s`;
  return `${Math.round(n)}ms`;
}

function formatLatency(ms) {
  const n = Number(ms || 0);
  if (n >= 1000) return `${(n / 1000).toFixed(2)} s`;
  return `${Math.round(n)} ms`;
}

function formatElapsed(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function sentenceCase(value) {
  const s = String(value || "");
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// ---------------------------------------------------------------------------
// Landing page
// ---------------------------------------------------------------------------
const HERO_PROMPT = "Paneer biryani, no peanut, under ₹300";
const HERO_PREVIEW = {
  dish: "Paneer Biryani (Special)",
  qty: 1,
  price: 286,
  restaurant: "Masala Point 100",
  eta: 21,
  city: "Hyderabad",
  restaurantId: "R100",
};
const HERO_TRACE = ["search_restaurants", "add_to_cart", "preview_order"];
const DEFAULT_PUBLIC_ORIGIN = "https://twiggy-genie-production-b66d2a3a.up.railway.app";

export function LandingPage({ meta, onOpenAuth }) {
  const [prompt, setPrompt] = useState("");
  const cities = meta?.cities?.length || 6;
  const restaurants = meta?.restaurants ?? 120;
  const dishes = Number(meta?.dishes ?? 3000).toLocaleString("en-IN");
  const toolCount = Array.isArray(meta?.tools) ? meta.tools.length : 8;
  const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : DEFAULT_PUBLIC_ORIGIN;
  const mcpCommand = [
    "claude mcp add --transport http twiggy-genie \\",
    `  ${origin}/mcp \\`,
    '  --header "Authorization: Bearer <your-token>"',
  ].join("\n");

  const tryGenie = (e) => {
    e?.preventDefault();
    onOpenAuth?.("guest", prompt.trim());
  };

  return (
    <div className="landing" id="top">
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <a className="landing-brand" href="#top" aria-label="Twiggy Genie home">
            <Logo />
          </a>
          <nav className="landing-links" aria-label="Primary">
            <a href="#product">Product</a>
            <a href="#how-it-works">How it works</a>
            <a href="#guardrails">Guardrails</a>
            <a href="#mcp">MCP</a>
            <a href="#evals">Evals</a>
          </nav>
          <div className="landing-actions">
            <button type="button" className="landing-signin" onClick={() => onOpenAuth?.("login")}>
              Sign in
            </button>
            <button type="button" className="btn btn-primary landing-cta" onClick={() => onOpenAuth?.("guest")}>
              Try Genie
            </button>
          </div>
        </div>
      </header>

      <main>
        <section className="hero" id="product" aria-label="Product">
          <div className="hero-copy">
            <span className="eyebrow">AI FOOD ORDERING · MCP-NATIVE</span>
            <h1 className="hero-title">Order food by just saying it.</h1>
            <p className="hero-sub">Diet, allergies and budget — checked before you order.</p>

            <form className="hero-prompt" onSubmit={tryGenie}>
              <button
                type="button"
                className="hero-mic"
                onClick={() => onOpenAuth?.("guest", prompt.trim())}
                aria-label="Try Genie with voice"
                title="Try Genie with voice"
              >
                <Icon name="mic" size={19} />
              </button>
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={HERO_PROMPT}
                aria-label="Describe what you feel like eating"
                maxLength={200}
              />
              <button type="submit" className="hero-send" aria-label="Send to Twiggy Genie" title="Try Genie">
                <Icon name="send" size={18} />
              </button>
            </form>

            <p className="hero-proof">
              {restaurants} restaurants · {dishes} dishes · {cities} cities · {toolCount} MCP tools
            </p>
          </div>

          <div className="hero-preview">
            <div className="preview-card" aria-label="Example order preview">
              <header className="preview-head">
                <span className="preview-brand">
                  <span className="brand-mark brand-mark-sm" aria-hidden="true">
                    <Icon name="leaf" size={13} strokeWidth={2} />
                  </span>
                  <strong>Twiggy Genie</strong>
                </span>
                <span className="mono-label">PREVIEW</span>
              </header>

              <div className="preview-user-row">
                <p className="preview-bubble">{HERO_PROMPT}</p>
              </div>

              <div className="preview-assistant">
                <span className="avatar-leaf" aria-hidden="true">
                  <Icon name="leaf" size={13} strokeWidth={2} />
                </span>
                <p>Your order preview is ready below — confirm it or edit your cart.</p>
              </div>

              <div className="preview-trace" aria-label="Tool trace">
                <span className="mono-label">TOOL TRACE</span>
                <ul>
                  {HERO_TRACE.map((name) => (
                    <li key={name}>
                      <span className="trace-check" aria-hidden="true">
                        <Icon name="check" size={11} strokeWidth={2.4} />
                      </span>
                      <code>{name}</code>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="preview-cart">
                <div className="preview-cart-row">
                  <div className="preview-item">
                    <DietMark vegType="veg" />
                    <div>
                      <strong>{HERO_PREVIEW.dish}</strong>
                      <small>
                        {HERO_PREVIEW.restaurant} · {HERO_PREVIEW.city} · {HERO_PREVIEW.eta} min
                      </small>
                    </div>
                  </div>
                  <div className="preview-item-side">
                    <span className="preview-qty">×{HERO_PREVIEW.qty}</span>
                    <strong>{inr(HERO_PREVIEW.price)}</strong>
                  </div>
                </div>
                <div className="preview-total">
                  <span>Total</span>
                  <strong>{inr(HERO_PREVIEW.price)}</strong>
                </div>
              </div>

              <button type="button" className="btn btn-primary preview-confirm" onClick={() => onOpenAuth?.("guest", HERO_PROMPT)}>
                Confirm order
              </button>
            </div>
          </div>
        </section>

        <section className="landing-section" id="how-it-works">
          <div className="section-intro">
            <span className="eyebrow">HOW IT WORKS</span>
            <h2>From craving to confirmed order.</h2>
            <p>Every step runs through typed tools and the same commerce checks as the API.</p>
          </div>
          <ol className="steps-grid">
            <li>
              <span className="step-num">01</span>
              <h3>Say it</h3>
              <p>Type or speak a dish, cuisine, budget or spice level — in one sentence.</p>
            </li>
            <li>
              <span className="step-num">02</span>
              <h3>Code checks</h3>
              <p>Diet, allergens and budget are checked against live menus, hours and ETAs.</p>
            </li>
            <li>
              <span className="step-num">03</span>
              <h3>You confirm</h3>
              <p>A single-use preview locks the items, total and ETA for five minutes. Nothing is ordered until you say yes.</p>
            </li>
            <li>
              <span className="step-num">04</span>
              <h3>It orders</h3>
              <p>Genie places the order and tracks it from placed to delivered.</p>
            </li>
          </ol>
        </section>

        <section className="landing-section" id="guardrails">
          <div className="section-intro">
            <span className="eyebrow">GUARDRAILS</span>
            <h2>Checks that run on every order.</h2>
            <p>Not prompt suggestions — deterministic rules in the commerce core.</p>
          </div>
          <ul className="guardrail-list">
            <li>
              <span className="mono-label">01</span>
              <div>
                <h3>Unsafe dishes are blocked</h3>
                <p>Anything that conflicts with your diet or allergens can&apos;t be added to the cart.</p>
              </div>
            </li>
            <li>
              <span className="mono-label">02</span>
              <div>
                <h3>Closed restaurants are blocked</h3>
                <p>Only open restaurants can be searched, previewed or ordered from.</p>
              </div>
            </li>
            <li>
              <span className="mono-label">03</span>
              <div>
                <h3>Above ₹2,000 needs a second confirmation</h3>
                <p>High-value carts require an explicit extra yes before an order is placed.</p>
              </div>
            </li>
            <li>
              <span className="mono-label">04</span>
              <div>
                <h3>Confirmations expire in 5 minutes</h3>
                <p>Every preview is single-use and expires after five minutes.</p>
              </div>
            </li>
          </ul>
        </section>

        <section className="landing-section landing-mcp" id="mcp">
          <div className="mcp-copy">
            <span className="eyebrow">MCP</span>
            <h2>Bring your own agent.</h2>
            <p>
              The same {toolCount} tools power the app and the Streamable HTTP MCP endpoint at{" "}
              <code>{meta?.mcp_endpoint || "/mcp"}</code> — restaurants, menus, cart, preview, orders and tracking.
            </p>
            <pre className="code-block" aria-label="Claude MCP setup command">
              <code>{mcpCommand}</code>
            </pre>
            <p className="mcp-note">
              Full API reference at{" "}
              <a href="/docs" target="_blank" rel="noreferrer">
                /docs
              </a>
              .
            </p>
          </div>
          <div className="evals-card" id="evals">
            <span className="eyebrow">EVALS</span>
            <div className="evals-score">
              <strong>40/40</strong>
              <span>intents passed</span>
            </div>
            <p className="evals-lede">End-to-end runs over real SSE across diet, spice, budget and allergen scenarios.</p>
            <ul className="evals-list">
              <li>
                <strong>0</strong> constraint violations
              </li>
              <li>
                <strong>74</strong> unit &amp; integration tests
              </li>
              <li>
                <strong>{toolCount}</strong> typed tools shared with MCP
              </li>
            </ul>
            <p className="evals-note">
              Latest run in <code>evals/report.json</code>.
            </p>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <Logo small />
          <nav className="footer-links" aria-label="Footer">
            <a href="#how-it-works">How it works</a>
            <a href="#guardrails">Guardrails</a>
            <a href="#mcp">MCP</a>
            <a href="#evals">Evals</a>
            <a href="/docs" target="_blank" rel="noreferrer">
              API docs
            </a>
          </nav>
          <span className="footer-note">AI food ordering · {cities} cities</span>
        </div>
      </footer>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Auth screen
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
      <div className="auth-wrap">
        <div className="auth-top">
          {onBack && (
            <button type="button" className="auth-back" onClick={onBack}>
              <Icon name="arrowLeft" size={15} /> Back to home
            </button>
          )}
        </div>

        <div className="auth-brand">
          <Logo />
          <p>Profile-aware food ordering for six Indian cities.</p>
        </div>

        <form className="auth-card" onSubmit={submit}>
          <h1 className="auth-title">{mode === "guest" ? "What are you craving?" : mode === "login" ? "Welcome back" : "Create your account"}</h1>
          <p className="auth-lede">
            Tell Genie what you feel like. It checks your diet, allergens and budget, then shows a preview before anything is ordered.
          </p>
          {initialPrompt && (
            <div className="auth-prompt">
              <span>Genie will start with</span>
              <strong>“{initialPrompt}”</strong>
            </div>
          )}

          <div className="auth-tabs" role="tablist" aria-label="Account type">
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

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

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
// Structured results — restaurant cards built from tool results
// ---------------------------------------------------------------------------
const INITIAL_CARD_LIMIT = 5;

const MENU_FILTER_KEYS = ["query", "category", "diet", "allergens", "max_price", "veg_only", "jain_only", "safe_only"];

function hasEffectiveFilters(args) {
  if (!args || typeof args !== "object") return false;
  return MENU_FILTER_KEYS.some((key) => {
    const value = args[key];
    if (value === undefined || value === null || value === "" || value === false) return false;
    if (Array.isArray(value)) return value.length > 0;
    return true;
  });
}

function buildResultsModel(trace) {
  const items = Array.isArray(trace) ? trace : [];
  const menus = {};
  const menuCalls = [];
  let lastSearch = null;
  for (const t of items) {
    if (!t || t.running || t.ok === false || !t.result) continue;
    if (t.name === "get_menu" && t.result.restaurant?.id) {
      menus[t.result.restaurant.id] = t.result;
      menuCalls.push(t);
    }
    if (t.name === "search_restaurants" && Array.isArray(t.result.restaurants)) {
      lastSearch = t;
    }
  }
  const canonicalSearch = lastSearch;
  // ONE canonical result set per turn:
  // If search_restaurants returned restaurants, use ONLY that canonical set (last search wins, capped at 5).
  // Attach get_menu data only for restaurants already in that set; do not append extra places.
  const restaurants = [];
  const seen = new Set();
  const add = (r) => {
    if (!r || !r.id || seen.has(r.id) || restaurants.length >= INITIAL_CARD_LIMIT) return;
    seen.add(r.id);
    const menuRest = menus[r.id]?.restaurant || {};
    restaurants.push({
      ...menuRest,
      ...r,
      eta_minutes: r.eta_minutes ?? menuRest.eta_minutes,
      travel_minutes: r.travel_minutes ?? menuRest.travel_minutes,
      is_open: r.is_open ?? menuRest.is_open,
    });
  };
  if (canonicalSearch && Array.isArray(canonicalSearch.result.restaurants) && canonicalSearch.result.restaurants.length > 0) {
    for (const r of canonicalSearch.result.restaurants) add(r);
  } else {
    for (const menu of Object.values(menus)) {
      add(menu.restaurant);
    }
  }
  let filterArgs = null;
  if (canonicalSearch) {
    filterArgs = canonicalSearch.arguments || {};
  } else if (menuCalls.length === 1 && hasEffectiveFilters(menuCalls[0].arguments)) {
    filterArgs = menuCalls[0].arguments;
  }
  return {
    restaurants,
    menus,
    args: filterArgs,
    filterArgs,
    appliedConstraints: Array.isArray(canonicalSearch?.result?.applied_constraints) ? canonicalSearch.result.applied_constraints : null,
    relaxedConstraint: canonicalSearch?.result?.relaxed_constraint || null,
    relaxationNote: canonicalSearch?.result?.relaxation_note || "",
    serverSummary: canonicalSearch?.result?.summary || "",
    city: canonicalSearch?.result?.city || "",
  };
}

function traceHasResults(trace) {
  return (trace || []).some((t) => {
    if (!t || t.running || t.ok === false || !t.result) return false;
    if (t.name === "search_restaurants") return Array.isArray(t.result.restaurants) && t.result.restaurants.length > 0;
    if (t.name === "get_menu") return Boolean(t.result.restaurant?.id);
    return false;
  });
}

function sortMenuDishes(dishes, closed) {
  return [...dishes].sort((a, b) => {
    if (!closed) {
      const sa = a.safe_for_user === false ? 1 : 0;
      const sb = b.safe_for_user === false ? 1 : 0;
      if (sa !== sb) return sa - sb;
    }
    const ra = Number(a.rating || 0);
    const rb = Number(b.rating || 0);
    if (rb !== ra) return rb - ra;
    const ea = Number(a.eta_minutes ?? 999);
    const eb = Number(b.eta_minutes ?? 999);
    if (ea !== eb) return ea - eb;
    return Number(a.price || 0) - Number(b.price || 0);
  });
}

function normDishName(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function dishFamilyName(dish) {
  if (dish?.family) return String(dish.family).trim();
  return String(dish?.name || "").replace(/\s*\((Combo|Regular|Large|Special)\)\s*$/i, "").trim();
}

function computeDishEta(dish, restaurant) {
  const travel = Number(restaurant?.travel_minutes);
  const prep = Number(dish?.prep_minutes);
  const rawEta = Number(dish?.eta_minutes);
  if (Number.isFinite(prep) && Number.isFinite(travel) && travel > 0) {
    const computed = Math.round(prep + travel);
    return Number.isFinite(rawEta) && rawEta > 0 ? Math.max(Math.round(rawEta), computed) : computed;
  }
  if (Number.isFinite(rawEta) && rawEta > 0) return Math.round(rawEta);
  const restEta = Number(restaurant?.eta_minutes);
  return Number.isFinite(restEta) && restEta > 0 ? Math.round(restEta) : null;
}

function isDishAddable(dish, closed) {
  if (closed) return false;
  if (typeof dish?.can_add === "boolean") return dish.can_add;
  const reasons = Array.isArray(dish?.unsafe_reasons) ? dish.unsafe_reasons.filter(Boolean) : [];
  return dish?.safe_for_user !== false && reasons.length === 0;
}

function compareDishForDedupe(a, b, closed) {
  const aa = isDishAddable(a, closed) ? 0 : 1;
  const ba = isDishAddable(b, closed) ? 0 : 1;
  if (aa !== ba) return aa - ba;
  const pa = Number(a.price ?? 999999);
  const pb = Number(b.price ?? 999999);
  if (pa !== pb) return pa - pb;
  const ra = Number(a.rating || 0);
  const rb = Number(b.rating || 0);
  if (rb !== ra) return rb - ra;
  const ea = Number(a.eta_minutes ?? 999);
  const eb = Number(b.eta_minutes ?? 999);
  if (ea !== eb) return ea - eb;
  return String(a.id || a.dish_id || "").localeCompare(String(b.id || b.dish_id || ""));
}

function pickDishes(restaurant, menu, closed) {
  let source = [];
  if (Array.isArray(restaurant.top_dishes) && restaurant.top_dishes.length > 0) {
    source = restaurant.top_dishes.map((d) => ({
      ...d,
      id: d.dish_id || d.id,
      dish_id: d.dish_id || d.id,
    }));
  } else if (menu && Array.isArray(menu.dishes) && menu.dishes.length > 0) {
    source = menu.dishes.map((d) => ({
      ...d,
      id: d.id || d.dish_id,
      dish_id: d.dish_id || d.id,
    }));
  }
  // 1) Dedupe by dish_id
  const byId = new Map();
  for (const d of source) {
    const id = String(d.id || d.dish_id || "").toLowerCase();
    if (!id || byId.has(id)) continue;
    byId.set(id, d);
  }
  // 2) Dedupe identical normalized full dish names -> keep cheapest (addable first)
  const byName = new Map();
  for (const d of byId.values()) {
    const key = normDishName(d.name);
    if (!key) continue;
    const prev = byName.get(key);
    if (!prev || compareDishForDedupe(d, prev, closed) < 0) {
      byName.set(key, d);
    }
  }
  const ranked = sortMenuDishes(Array.from(byName.values()), closed);
  // 3) Prefer distinct dish families first for the 3-dish cap; fill with distinctly named variants if needed.
  const picked = [];
  const seenFamilies = new Set();
  const leftovers = [];
  for (const d of ranked) {
    const fam = normDishName(dishFamilyName(d));
    if (fam && !seenFamilies.has(fam)) {
      seenFamilies.add(fam);
      picked.push(d);
      if (picked.length >= 3) return picked;
    } else {
      leftovers.push(d);
    }
  }
  for (const d of leftovers) {
    picked.push(d);
    if (picked.length >= 3) break;
  }
  return picked;
}

// Provable filter summary built from real tool arguments + the saved profile.
function safetyFilters(args, user) {
  if (!args) return [];
  const parts = [];
  const pd = String(user?.diet || "any").toLowerCase();
  const ad = String(args?.diet || "any").toLowerCase();
  let eff = "any";
  if (pd === "jain" || ad === "jain") eff = "jain";
  else if (pd === "veg" || ad === "veg") eff = "veg";
  else if (pd === "eggetarian" || ad === "eggetarian") eff = "eggetarian";
  const dietLabel = { veg: "vegetarian", jain: "jain", eggetarian: "eggetarian" }[eff];
  if (dietLabel) parts.push(dietLabel);

  const allergens = [];
  for (const a of [...(user?.allergens || []), ...(args?.allergens || [])]) {
    const key = String(a || "").toLowerCase();
    if (key && !allergens.includes(key)) allergens.push(key);
  }
  for (const a of allergens) parts.push(`no ${(ALLERGEN_LABELS[a] || a).toLowerCase()}`);

  const budget = args?.max_price;
  if (budget !== undefined && budget !== null && budget !== "" && Number.isFinite(Number(budget))) {
    parts.push(`under ${inr(Number(budget))}`);
  }
  return parts;
}

function DishRow({ dish: d, restaurant, closed, cartItems, user, busy, onAddDish, onChangeQty }) {
  const dishId = d.id || d.dish_id;
  const cartItem = cartItems.find((i) => i.dish_id === dishId);
  const reasons = Array.isArray(d.unsafe_reasons) ? d.unsafe_reasons.filter(Boolean) : [];
  const addable = isDishAddable(d, closed);
  const blocked = !addable;
  const reasonText = closed
    ? "Restaurant is closed"
    : d.block_reason
      ? sentenceCase(d.block_reason)
      : reasons.length
        ? sentenceCase(reasons.slice(0, 2).join(" · "))
        : "Not safe for your profile";
  const rating = Number(d.rating);
  const rawPrep = d.prep_minutes;
  const prep = rawPrep !== undefined && rawPrep !== null && Number.isFinite(Number(rawPrep)) ? Math.round(Number(rawPrep)) : null;
  const displayEta = computeDishEta(d, restaurant);
  const allergens = Array.isArray(d.allergens) ? d.allergens : null;
  const quantity = cartItem ? cartItem.quantity ?? cartItem.qty ?? 1 : 0;

  const metaParts = [];
  if (d.price !== undefined && d.price !== null && Number.isFinite(Number(d.price))) metaParts.push(inr(d.price));
  if (Number.isFinite(rating) && rating > 0) metaParts.push(`${rating.toFixed(1)}\u00A0rating`);
  if (prep !== null) metaParts.push(`prep\u00A0${prep}\u00A0min`);
  else if (displayEta !== null) metaParts.push(`ETA\u00A0${displayEta}\u00A0min`);

  const spice = Number(d.spice_level);
  const spiceTag = Number.isFinite(spice) && spice > 0 ? `spice ${Math.round(spice)}/5` : "";
  const dietTag = dietTagLabel(d.veg_type);
  const showJainBadge = Boolean(d.jain_friendly) && d.veg_type !== "jain";
  const showDessertBadge = Boolean(d.is_dessert);
  const freeTags = [];
  if (allergens && !blocked) {
    const presentSet = new Set(allergens.map((a) => String(a || "").toLowerCase()));
    for (const rawA of user?.allergens || []) {
      const key = String(rawA || "").toLowerCase();
      if (key && !presentSet.has(key)) {
        freeTags.push(`${(ALLERGEN_LABELS[key] || key).toLowerCase()}-free`);
      }
    }
  }

  return (
    <li className={`dish-row ${blocked ? "is-blocked" : ""}`}>
      <ItemTile vegType={d.veg_type} />
      <div className="dish-main">
        <div className="dish-title">
          {d.veg_type && <DietMark vegType={d.veg_type} />}
          <span className="dish-name">{d.name}</span>
        </div>
        {metaParts.length > 0 && <p className="dish-meta">{metaParts.join(" · ")}</p>}
        {(dietTag || showJainBadge || showDessertBadge || spiceTag || freeTags.length > 0 || (allergens && allergens.length > 0)) && (
          <div className="dish-tags">
            {dietTag && <span className={`dish-tag ${d.veg_type === "veg" || d.veg_type === "jain" ? "tag-safe" : ""}`}>{dietTag}</span>}
            {showJainBadge && <span className="dish-tag tag-safe">jain</span>}
            {showDessertBadge && <span className="dish-tag">dessert</span>}
            {spiceTag && <span className="dish-tag">{spiceTag}</span>}
            {freeTags.map((tag) => (
              <span key={tag} className="dish-tag tag-safe">
                {tag}
              </span>
            ))}
            {(allergens || []).map((a) => {
              const label = (ALLERGEN_LABELS[a] || a).toLowerCase();
              return (
                <span key={a} className="dish-tag tag-allergen" title={`Contains ${label}`}>
                  contains {label}
                </span>
              );
            })}
          </div>
        )}
        {blocked && !cartItem && <p className="dish-reason">{reasonText}</p>}
      </div>
      <div className="dish-action">
        {cartItem ? (
          <div className="stepper" role="group" aria-label={`Quantity for ${d.name}`}>
            <button type="button" aria-label={`Remove one ${d.name}`} onClick={() => onChangeQty(cartItem, -1)} disabled={busy}>
              <Icon name="minus" size={14} strokeWidth={2} />
            </button>
            <span aria-live="polite">{quantity}</span>
            <button type="button" aria-label={`Add one ${d.name}`} onClick={() => onChangeQty(cartItem, 1)} disabled={busy}>
              <Icon name="plus" size={14} strokeWidth={2} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn-add"
            onClick={() => onAddDish(d)}
            disabled={blocked || busy || !dishId}
            title={blocked ? reasonText : `Add ${d.name} to cart`}
            aria-label={blocked ? `${d.name} can't be added: ${reasonText}` : `Add ${d.name} to cart`}
          >
            <span>Add</span>
            <Icon name="plus" size={13} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </li>
  );
}

function formatRestaurantEta(restaurant, dishes) {
  const etas = dishes.map((d) => computeDishEta(d, restaurant)).filter((v) => v !== null && v > 0);
  if (etas.length > 0) {
    const minEta = Math.min(...etas);
    const maxEta = Math.max(...etas);
    return minEta === maxEta ? `ETA ${minEta} min` : `ETA ${minEta}–${maxEta} min`;
  }
  const restEta = Number(restaurant?.eta_minutes);
  if (restaurant?.eta_minutes !== undefined && restaurant?.eta_minutes !== null && Number.isFinite(restEta)) {
    return `ETA ${Math.round(restEta)} min`;
  }
  return "";
}

function buildDeterministicSummary(model, user) {
  if (!model || !model.restaurants || model.restaurants.length === 0) return "";
  if (model.serverSummary) return model.serverSummary;
  const shown = model.restaurants.slice(0, INITIAL_CARD_LIMIT);
  const filters =
    model.appliedConstraints && model.appliedConstraints.length > 0
      ? model.appliedConstraints
      : provableResultFilters(model.filterArgs, user, shown, model.menus);
  const etas = [];
  for (const r of shown) {
    const closed = r.is_open === false || model.menus[r.id]?.restaurant?.is_open === false;
    const dishes = pickDishes(r, model.menus[r.id], closed);
    for (const d of dishes) {
      const e = computeDishEta(d, r);
      if (e !== null && e > 0) etas.push(e);
    }
  }
  const n = shown.length;
  const noun = n === 1 ? "place" : "places";
  const city = model.city || shown[0]?.city || "";
  const cityClause = city ? ` in ${city}` : "";
  const filterClause = filters.length > 0 ? ` with ${filters.join(", ")}` : "";
  const etaClause =
    etas.length > 0
      ? Math.min(...etas) === Math.max(...etas)
        ? ` ETA ${Math.min(...etas)} min.`
        : ` ETA ${Math.min(...etas)}–${Math.max(...etas)} min.`
      : "";
  const base = `${n} ${noun}${cityClause}${filterClause}.${etaClause}`;
  return model.relaxationNote ? `${base} ${model.relaxationNote}` : base;
}

const RestaurantCard = React.memo(function RestaurantCard({
  restaurant: r,
  dishes,
  closed,
  cartItems,
  user,
  busy,
  onAddDish,
  onChangeQty,
}) {
  const rating = Number(r.rating);
  const etaLabel = formatRestaurantEta(r, dishes);
  const meta = [];
  if (r.cuisine) meta.push(r.cuisine);
  if (Number.isFinite(rating) && rating > 0) meta.push(`${rating.toFixed(1)} rating`);
  if (etaLabel) meta.push(etaLabel);
  const dessertOnly = Boolean(r.dessert_only) || (dishes.length > 0 && dishes.every((d) => Boolean(d.is_dessert)));

  return (
    <article className={`rest-card ${closed ? "is-closed" : ""}`}>
      <header className="rest-head">
        <div className="rest-title-row">
          <h3 className="rest-name">{r.name}</h3>
          <div className="rest-badges">
            {dessertOnly && <span className="badge badge-dessert">Dessert-only</span>}
            <span className={`badge ${closed ? "badge-closed" : "badge-open"}`}>{closed ? "Closed" : "Open"}</span>
          </div>
        </div>
        {meta.length > 0 && <p className="rest-meta">{meta.join(" · ")}</p>}
      </header>
      {dishes.length > 0 ? (
        <ul className="dish-list">
          {dishes.map((d) => (
            <DishRow
              key={d.id || d.name}
              dish={d}
              restaurant={r}
              closed={closed}
              cartItems={cartItems}
              user={user}
              busy={busy}
              onAddDish={onAddDish}
              onChangeQty={onChangeQty}
            />
          ))}
        </ul>
      ) : (
        <p className="rest-empty">No dishes to show here right now.</p>
      )}
    </article>
  );
});

function provableResultFilters(args, user, shownRestaurants, menus) {
  const raw = safetyFilters(args, user);
  if (!raw.length) return [];
  const allDishes = [];
  for (const r of shownRestaurants) {
    const dishes = pickDishes(r, menus[r.id], r.is_open === false || menus[r.id]?.restaurant?.is_open === false);
    for (const d of dishes) allDishes.push(d);
  }
  if (!allDishes.length) return raw;
  return raw.filter((label) => {
    const low = label.toLowerCase();
    if (low === "vegetarian") return allDishes.every((d) => !d.veg_type || d.veg_type === "veg");
    if (low === "jain") return allDishes.every((d) => d.jain_friendly === true || d.veg_type === "jain");
    if (low.startsWith("no ")) {
      const alg = low.slice(3).replace(/\s+/g, "_");
      return allDishes.every((d) => !Array.isArray(d.allergens) || !d.allergens.some((a) => String(a).toLowerCase() === alg));
    }
    return true;
  });
}

function buildResultsHeading(count, filters, query, relaxedConstraint) {
  const placeLabel = `${count} ${count === 1 ? "place" : "places"}`;
  const parts = [placeLabel];
  if (filters.length > 0) {
    parts.push(...filters);
  } else if (query) {
    parts.push(`matching “${query}”`);
  }
  if (relaxedConstraint) {
    parts.push(`relaxed: ${relaxedConstraint}`);
  }
  return parts.join(" · ");
}

export function StructuredResults({ trace, cart, busy, user, streaming = false, hasSummary = false, onAddDish, onChangeQty }) {
  const model = useMemo(() => buildResultsModel(trace), [trace]);
  if (model.restaurants.length === 0) return null;

  const shown = model.restaurants.slice(0, INITIAL_CARD_LIMIT);
  const filters =
    model.appliedConstraints && model.appliedConstraints.length > 0
      ? model.appliedConstraints
      : provableResultFilters(model.filterArgs, user, shown, model.menus);
  const heading = buildResultsHeading(shown.length, filters, model.filterArgs?.query || "", model.relaxedConstraint);
  const cartItems = cart?.items || [];

  return (
    <div className="results">
      <div className="results-head">
        <p className="results-heading">{heading}</p>
        {streaming && !hasSummary && (
          <span className="results-working" role="status">
            <i className="live-dot" aria-hidden="true" />
            Checking details…
          </span>
        )}
      </div>
      {model.relaxationNote && (
        <p className="results-relaxation" role="status">
          {model.relaxationNote}
        </p>
      )}
      <div className="rest-list">
        {shown.map((r) => {
          const menu = model.menus[r.id];
          const closed = r.is_open === false || menu?.restaurant?.is_open === false;
          const dishes = pickDishes(r, menu, closed);
          return (
            <RestaurantCard
              key={r.id}
              restaurant={r}
              dishes={dishes}
              closed={closed}
              cartItems={cartItems}
              user={user}
              busy={busy}
              onAddDish={onAddDish}
              onChangeQty={onChangeQty}
            />
          );
        })}
      </div>
    </div>
  );
}

function SkeletonResults() {
  return (
    <div className="results-skeleton" aria-hidden="true">
      {[0, 1].map((idx) => (
        <div key={idx} className="rest-card skeleton-card">
          <div className="skeleton-head">
            <span className="sk-bar sk-title" />
            <span className="sk-bar sk-pill" />
          </div>
          <span className="sk-bar sk-meta" />
          <div className="skeleton-dish">
            <span className="sk-tile" />
            <div className="skeleton-dish-lines">
              <span className="sk-bar sk-dish-name" />
              <span className="sk-bar sk-dish-meta" />
            </div>
            <span className="sk-bar sk-btn" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tool trace — collapsed chip + rail panel
// ---------------------------------------------------------------------------
function compactArgs(args) {
  if (!args || typeof args !== "object") return "";
  const parts = [];
  for (const [key, value] of Object.entries(args)) {
    if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    const text = Array.isArray(value) ? value.join(",") : typeof value === "object" ? JSON.stringify(value) : String(value);
    parts.push(`${key}=${text.length > 28 ? `${text.slice(0, 27)}…` : text}`);
    if (parts.length >= 3) break;
  }
  return parts.join(" ");
}

function TraceMark({ item }) {
  const state = item.running ? "running" : item.ok === false ? "fail" : "ok";
  return (
    <span className={`trace-mark trace-mark-${state}`} aria-hidden="true">
      {state === "running" ? <span className="mini-spinner" /> : <Icon name={state === "fail" ? "close" : "check"} size={11} strokeWidth={2.4} />}
    </span>
  );
}

export function TraceChip({ trace, engine, firstTokenMs, totalMs }) {
  const items = trace || [];
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;

  const running = items.some((t) => t.running);
  const failed = items.some((t) => !t.running && t.ok === false);
  const sumMs = items.reduce((sum, t) => sum + (typeof t.duration_ms === "number" ? t.duration_ms : 0), 0);
  const count = items.length;
  const label = `${count} ${count === 1 ? "tool" : "tools"} · ${running ? "…" : `${(sumMs / 1000).toFixed(2)}s`}`;

  const metaParts = [];
  if (engine) metaParts.push(ENGINE_LABELS[engine] || engine);
  if (typeof firstTokenMs === "number") metaParts.push(`${formatLatency(firstTokenMs)} first token`);
  if (typeof totalMs === "number") metaParts.push(`${formatLatency(totalMs)} total`);

  return (
    <div className={`trace-chip-wrap ${open ? "open" : ""}`}>
      <button
        type="button"
        className="trace-chip"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`${label}. ${open ? "Hide" : "Show"} tool details`}
      >
        <span className={`trace-mark trace-mark-${running ? "running" : failed ? "fail" : "ok"}`} aria-hidden="true">
          {running ? <span className="mini-spinner" /> : <Icon name={failed ? "close" : "check"} size={10} strokeWidth={2.5} />}
        </span>
        <span>{label}</span>
        <Icon name={open ? "chevronUp" : "chevronDown"} size={13} />
      </button>
      {open && (
        <div className="trace-detail">
          <ul className="trace-detail-list">
            {items.map((t) => (
              <li key={t.id} className="trace-detail-row" title={t.error || undefined}>
                <TraceMark item={t} />
                <code>{t.name}</code>
                <span className={`trace-ok trace-ok-${t.running ? "running" : t.ok === false ? "fail" : "ok"}`}>
                  {t.running ? "running" : t.ok === false ? "failed" : "ok"}
                </span>
                <span className="trace-ms">{t.running ? "…" : formatMs(t.duration_ms)}</span>
              </li>
            ))}
          </ul>
          {metaParts.length > 0 && <p className="trace-detail-meta">{metaParts.join(" · ")}</p>}
        </div>
      )}
    </div>
  );
}

function TraceExpandableRow({ item: t }) {
  const [expanded, setExpanded] = useState(false);
  const args = compactArgs(t.arguments);
  const hasDetail = Boolean(t.summary || t.error || args || t.result?.message);
  const statusText = t.running ? "running" : t.ok === false ? "failed" : "ok";

  return (
    <li className="trace-row-card">
      <button
        type="button"
        className="trace-row-btn"
        onClick={() => hasDetail && setExpanded((v) => !v)}
        aria-expanded={hasDetail ? expanded : undefined}
        disabled={!hasDetail}
      >
        <TraceMark item={t} />
        <span className="trace-row-main">
          <code>{t.name}</code>
          <span className={`trace-ok trace-ok-${statusText}`}>{statusText}</span>
        </span>
        <span className="trace-row-side">
          <span className="trace-ms">{t.running ? "…" : formatMs(t.duration_ms)}</span>
          {hasDetail && <Icon name={expanded ? "chevronUp" : "chevronDown"} size={13} />}
        </span>
      </button>
      {expanded && hasDetail && (
        <div className="trace-row-body">
          {(t.summary || t.result?.message) && <p className="trace-summary">{t.summary || t.result?.message}</p>}
          {t.error && <p className="trace-error-text">{t.error}</p>}
          {args && <code className="trace-args">{args}</code>}
        </div>
      )}
    </li>
  );
}

export function TracePanel({ message }) {
  const items = message?.trace || [];
  const meta = message && !message.streaming ? message : null;
  const metaParts = [];
  if (meta?.engine) metaParts.push(ENGINE_LABELS[meta.engine] || meta.engine);
  if (typeof meta?.t_first_token_ms === "number") metaParts.push(`${formatLatency(meta.t_first_token_ms)} first token`);
  if (typeof meta?.t_total_ms === "number") metaParts.push(`${formatLatency(meta.t_total_ms)} total`);

  return (
    <div className="rail-pane">
      <header className="rail-head">
        <span className="mono-label">TOOL TRACE</span>
        <span className="mono-label">LATEST TURN</span>
      </header>
      {items.length === 0 ? (
        <div className="rail-empty">
          <p>No tool calls yet.</p>
          <p>Ask Genie for a dish, cuisine or restaurant and every step will show up here.</p>
        </div>
      ) : (
        <>
          <ul className="trace-list">
            {items.map((t) => (
              <TraceExpandableRow key={`${message.id}-${t.id}`} item={t} />
            ))}
          </ul>
          {metaParts.length > 0 && <p className="trace-meta">{metaParts.join(" · ")}</p>}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat message
// ---------------------------------------------------------------------------
function useDelayedFlag(active, delayMs = 600) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return undefined;
    }
    const id = setTimeout(() => setShown(true), delayMs);
    return () => clearTimeout(id);
  }, [active, delayMs]);
  return shown;
}

export function ActionChip({ label }) {
  if (!label) return null;
  return (
    <div className="action-chip-row" role="status">
      <span className="action-chip">{label}</span>
    </div>
  );
}

function resolveStatusStep(message, trace, hasResults) {
  const runningTool = trace.find((t) => t.running);
  if (runningTool) {
    if (runningTool.name === "search_restaurants" || runningTool.name === "get_menu") {
      return "Searching restaurants…";
    }
    return `Running ${runningTool.name}…`;
  }
  if (hasResults) return "Checking allergens and budget…";
  if (message.expectsCards) {
    return trace.length > 0 ? "Checking allergens and budget…" : "Searching restaurants…";
  }
  return message.status || "Thinking…";
}

export function MessageBubble({ message, cart, busy, user, onAddDish, onChangeQty, onRetry }) {
  if (message.role === "action") {
    return <ActionChip label={message.label} />;
  }
  const isUser = message.role === "user";
  const stamp = message.ts ? formatClock(message.ts) : "";

  if (isUser) {
    return (
      <div className="msg msg-user">
        <div className="msg-user-bubble">
          <RichText text={message.text} />
        </div>
        {stamp && <time className="msg-time">{stamp}</time>}
      </div>
    );
  }

  // Scope tool results strictly to this assistant message id — never pull from prior turns.
  const trace = useMemo(
    () => (message.trace || []).filter((t) => !t.messageId || t.messageId === message.id),
    [message.trace, message.id]
  );
  const streaming = Boolean(message.streaming);
  const resultsModel = useMemo(() => buildResultsModel(trace), [trace]);
  const hasResults = resultsModel.restaurants.length > 0;
  const prose = useMemo(() => sanitizeAssistantProse(message.text, hasResults), [message.text, hasResults]);
  const deterministicSummary = useMemo(
    () => (hasResults ? buildDeterministicSummary(resultsModel, user) : ""),
    [hasResults, resultsModel, user]
  );
  // In settled state with cards, summary MUST always render above cards.
  const effectiveSummary = prose.summary || (!streaming && hasResults ? deterministicSummary : "");
  const hasSummary = Boolean(effectiveSummary);
  const hasClosing = Boolean(prose.closing);
  const expectsCardArea = Boolean(message.expectsCards) || hasResults || trace.some((t) => t.name === "search_restaurants" || t.name === "get_menu");
  const statusText = resolveStatusStep(message, trace, hasResults);
  const showDelayedSkeleton = useDelayedFlag(streaming && !hasResults && !hasSummary && !expectsCardArea, 600);
  const showSkeletonCards = streaming && !hasResults && (expectsCardArea || showDelayedSkeleton);
  const reserveSummarySlot = expectsCardArea || hasSummary || streaming;

  return (
    <div className="msg msg-assistant">
      <span className="msg-avatar" aria-hidden="true">
        <Icon name="leaf" size={14} strokeWidth={2} />
      </span>
      <div className="msg-body">
        {reserveSummarySlot && (
          <div className={`msg-summary-slot ${expectsCardArea ? "is-reserved" : ""}`}>
            {hasSummary ? (
              <div className={`msg-text ${hasResults ? "is-summary" : ""}`}>
                <RichText text={effectiveSummary} />
                {streaming && !hasClosing && <span className="caret" aria-hidden="true" />}
              </div>
            ) : streaming ? (
              <span className="msg-status" role="status">
                <i className="live-dot" aria-hidden="true" />
                {statusText}
              </span>
            ) : null}
          </div>
        )}

        {!streaming && prose.missingStructured && (
          <p className="msg-structured-note" role="status">
            Structured restaurant results weren&apos;t returned for this turn. Ask again to load live cards.
          </p>
        )}

        {showSkeletonCards && <SkeletonResults />}

        {hasResults && (
          <StructuredResults
            trace={trace}
            cart={cart}
            busy={busy}
            user={user}
            streaming={streaming}
            hasSummary={hasSummary}
            onAddDish={onAddDish}
            onChangeQty={onChangeQty}
          />
        )}

        {message.error && (
          <div className="msg-error" role="alert">
            <span>{message.error}</span>
            {message.retryText && onRetry && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRetry(message.retryText)} disabled={busy}>
                Retry
              </button>
            )}
          </div>
        )}

        {!streaming && trace.length > 0 && (
          <div className="msg-foot">
            <TraceChip
              trace={trace}
              engine={message.engine}
              firstTokenMs={message.t_first_token_ms}
              totalMs={message.t_total_ms}
            />
          </div>
        )}

        {hasClosing && (
          <p className="msg-closing">
            <RichText text={prose.closing} />
            {streaming && <span className="caret" aria-hidden="true" />}
          </p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------
export function ChatEmpty({ firstName, suggestions, busy, onPick }) {
  const hour = new Date().getHours();
  const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return (
    <div className="empty-state">
      <h2 className="empty-greeting">
        {part}, {firstName}.
      </h2>
      <p className="empty-sub">Tell Genie what you feel like — it checks your profile, shows a preview and only orders when you confirm.</p>
      <div className="suggestions">
        {suggestions.slice(0, 4).map((s) => (
          <button key={s.title} type="button" className="suggestion" onClick={() => onPick(s.prompt)} disabled={busy}>
            <strong>{s.title}</strong>
            <span>{s.sub}</span>
          </button>
        ))}
      </div>
      <p className="empty-fine">
        Unsafe dishes and closed restaurants are blocked · orders above ₹2,000 need a second confirmation · confirmations expire in 5
        minutes.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------
export function CartPanel({ cart, user, busy, onPreview, onClear, onChangeQty, onRemove }) {
  const items = cart?.items || [];
  const total = cart?.total ?? 0;
  const subtotal = cart?.subtotal ?? total;
  const isEmpty = items.length === 0;
  const checks = useMemo(() => computeProvableChecks(cart, user), [cart, user]);

  return (
    <div className="rail-pane">
      <header className="rail-head">
        <span className="mono-label">YOUR CART</span>
        {!isEmpty && (
          <button type="button" className="link-btn" onClick={onClear} disabled={busy} aria-label="Clear cart">
            Clear
          </button>
        )}
      </header>

      {isEmpty ? (
        <div className="rail-empty">
          <p>Your cart is empty.</p>
          <p>Add a dish from the chat or ask Genie for a recommendation.</p>
        </div>
      ) : (
        <>
          <div className="cart-rest">
            <span>{cart.restaurant_name}</span>
          </div>
          <ul className="cart-items">
            {items.map((item) => (
              <li key={item.dish_id} className="cart-item">
                <ItemTile vegType={item.veg_type} small />
                <div className="cart-item-main">
                  <div className="cart-item-top">
                    <span className="cart-item-name">{item.name}</span>
                    <strong className="cart-item-total">{inr(item.line_total)}</strong>
                  </div>
                  <span className="cart-item-meta">
                    × {item.quantity} · {inr(item.unit_price)} each
                  </span>
                  <div className="cart-item-controls">
                    <div className="stepper is-sm" role="group" aria-label={`Quantity for ${item.name}`}>
                      <button type="button" aria-label={`Remove one ${item.name}`} onClick={() => onChangeQty(item, -1)} disabled={busy}>
                        <Icon name="minus" size={13} strokeWidth={2} />
                      </button>
                      <span aria-live="polite">{item.quantity}</span>
                      <button type="button" aria-label={`Add one ${item.name}`} onClick={() => onChangeQty(item, 1)} disabled={busy}>
                        <Icon name="plus" size={13} strokeWidth={2} />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="cart-remove-btn"
                      onClick={() => onRemove(item)}
                      disabled={busy}
                      aria-label={`Remove ${item.name} from cart`}
                      title="Remove item"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="cart-totals">
            <div className="sum-row">
              <span>Item total</span>
              <span>{inr(subtotal)}</span>
            </div>
            <div className="sum-row sum-total">
              <span>Total</span>
              <strong>{inr(total)}</strong>
            </div>
            <p className="cart-fee-note">No delivery fee or taxes in this demo</p>
          </div>

          {checks.length > 0 && (
            <div className="checks-card" aria-label="Checks passed">
              <span className="checks-icon" aria-hidden="true">
                <Icon name="shield" size={18} strokeWidth={1.8} />
              </span>
              <div className="checks-body">
                <strong>Checks passed</strong>
                <ul className="checks-list">
                  {checks.map((label) => (
                    <li key={label}>
                      <Icon name="check" size={13} strokeWidth={2.4} />
                      <span>{label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {cart.requires_extra_confirmation && (
            <p className="warn-note">Above ₹2,000 — you&apos;ll be asked to confirm again before ordering.</p>
          )}

          <button type="button" className="btn btn-primary btn-block" onClick={onPreview} disabled={busy}>
            Preview order · {inr(total)}
          </button>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirmation
// ---------------------------------------------------------------------------
function secondsLeft(expiresAt) {
  if (!expiresAt) return null;
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return null;
  return Math.max(0, Math.round((target - Date.now()) / 1000));
}

function useCountdown(expiresAt) {
  const [remaining, setRemaining] = useState(() => secondsLeft(expiresAt));
  useEffect(() => {
    setRemaining(secondsLeft(expiresAt));
    const id = setInterval(() => setRemaining(secondsLeft(expiresAt)), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return remaining;
}

export const ConfirmationCard = React.forwardRef(function ConfirmationCard(
  { confirmation, busy, placing, onConfirm, onDecline, user },
  ref
) {
  const remaining = useCountdown(confirmation?.expires_at);
  const expired = remaining !== null && remaining <= 0;
  if (!confirmation) return null;

  const mins = remaining !== null ? Math.floor(remaining / 60) : 5;
  const secs = remaining !== null ? remaining % 60 : 0;
  const high = Boolean(confirmation.requires_extra_confirmation || confirmation.high_value);
  const city = confirmation.preview?.address?.city || confirmation.city || user?.city || "";
  const rawAddress = String(user?.address_label || confirmation.preview?.address?.label || "").trim();
  const hasSavedAddress = Boolean(rawAddress) && !/city\s+centre$/i.test(rawAddress);
  const items = confirmation.items || [];
  const timerLabel =
    remaining === null ? "Confirmation expires in 5:00" : expired ? "Confirmation expired" : `Confirmation expires in ${mins}:${String(secs).padStart(2, "0")}`;

  return (
    <section ref={ref} className={`confirm-card ${high ? "is-high" : ""}`} aria-label="Order confirmation">
      <header className="confirm-head">
        <div className="confirm-heading">
          <span className="confirm-leaf" aria-hidden="true">
            <Icon name="leaf" size={15} strokeWidth={2} />
          </span>
          <h3 className="confirm-title">{high ? "Confirm high-value order" : "Confirm your order"}</h3>
        </div>
        <span className={`countdown ${expired ? "is-expired" : ""}`} role="timer" aria-live="off">
          <Icon name="clock" size={12} />
          <span>{timerLabel}</span>
        </span>
      </header>

      <ul className="confirm-items">
        {items.map((item) => (
          <li key={item.dish_id}>
            <span className="confirm-item-name">
              {item.name} <span className="confirm-qty">× {item.quantity}</span>
            </span>
            <span className="confirm-leader" aria-hidden="true" />
            <span className="confirm-item-price">{inr(item.line_total)}</span>
          </li>
        ))}
      </ul>

      <div className="confirm-total-row">
        <span className="mono-label">TOTAL</span>
        <strong className="confirm-total">{inr(confirmation.total)}</strong>
      </div>

      <div className="confirm-meta-row">
        <span className="confirm-eta-inline">
          <Icon name="clock" size={14} />
          <span>{confirmation.eta_minutes ? `ETA ${confirmation.eta_minutes} min` : "ETA pending"}</span>
        </span>
        <span className="confirm-place">{[confirmation.restaurant_name, city].filter(Boolean).join(" · ")}</span>
      </div>

      <p className="confirm-address">
        <Icon name="pin" size={13} />
        <span>
          {hasSavedAddress ? `Deliver to: ${rawAddress}` : `Delivery area: ${city || "your city"} — add exact address in profile`}
        </span>
      </p>

      {high && (
        <p className="confirm-high-note">This total is above ₹2,000. Confirm once more to place this high-value order.</p>
      )}

      <div className="confirm-actions">
        <button
          type="button"
          className="btn btn-primary confirm-btn-primary"
          onClick={onConfirm}
          disabled={busy || placing || expired}
          aria-busy={placing}
        >
          <span>{placing ? "Placing order…" : "Confirm order"}</span>
          {!placing && <Icon name="arrowRight" size={16} strokeWidth={2} />}
        </button>
        <button
          type="button"
          className="btn btn-ghost confirm-btn-edit"
          onClick={onDecline}
          disabled={busy || placing}
          title="Dismiss this preview and edit your cart"
        >
          Edit cart
        </button>
      </div>

      {!expired && !placing && <p className="confirm-hint">Tap Confirm order or type yes to place.</p>}
      {expired && <p className="form-error">This confirmation expired after 5 minutes. Preview your cart again to get a fresh one.</p>}
    </section>
  );
});

// ---------------------------------------------------------------------------
// Order tracking
// ---------------------------------------------------------------------------
const ORDER_TIMELINE_STEPS = [
  { key: "CONFIRMED", label: "Confirmed", statuses: ["PLACED", "ACCEPTED"] },
  { key: "PREPARING", label: "Preparing", statuses: ["PREPARING"] },
  { key: "ON_THE_WAY", label: "On the way", statuses: ["OUT_FOR_DELIVERY"] },
  { key: "DELIVERED", label: "Delivered", statuses: ["DELIVERED"] },
];

const STATUS_LABELS = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

function statusLabel(status) {
  const key = String(status || "").toUpperCase();
  return STATUS_LABELS[key] || key.replaceAll("_", " ").toLowerCase();
}

export function OrderPanel({ order, busy, onRefresh, onCancel }) {
  const statusUpper = String(order?.status || "").toUpperCase();
  const cancelled = statusUpper === "CANCELLED";
  const delivered = statusUpper === "DELIVERED";
  const currentIdx = order
    ? ORDER_TIMELINE_STEPS.findIndex((step) => step.statuses.includes(statusUpper))
    : -1;
  const active = Boolean(order) && !cancelled && !delivered;

  const stepState = (idx) => {
    if (cancelled || currentIdx < 0) return "upcoming";
    if (delivered) return idx <= currentIdx ? "done" : "upcoming";
    if (idx < currentIdx) return "done";
    if (idx === currentIdx) return "current";
    return "upcoming";
  };

  return (
    <div className="rail-pane">
      <header className="rail-head">
        <span className="mono-label">ORDER STATUS</span>
        {order && (
          <button type="button" className="link-btn" onClick={onRefresh} disabled={busy}>
            Refresh
          </button>
        )}
      </header>

      {!order ? (
        <div className="rail-empty">
          <p>No order yet — preview your cart to place one.</p>
        </div>
      ) : (
        <>
          <div className="order-top">
            <div>
              <code className="order-id">{order.order_id}</code>
              <p className="order-rest">
                {order.restaurant_name} · {order.item_count} item{order.item_count === 1 ? "" : "s"}
              </p>
            </div>
            <span className={`order-status status-${statusUpper.toLowerCase()}`}>{statusLabel(statusUpper)}</span>
          </div>

          {cancelled ? (
            <div className="cancelled-note">Order cancelled{order.cancel_reason ? ` — ${order.cancel_reason}` : ""}.</div>
          ) : (
            <ol className="timeline">
              {ORDER_TIMELINE_STEPS.map((step, idx) => {
                const state = stepState(idx);
                return (
                  <li key={step.key} className={`timeline-step ${state}`}>
                    <span className="timeline-dot" aria-hidden="true">
                      {state === "done" && <Icon name="check" size={11} strokeWidth={2.8} />}
                    </span>
                    <span className="timeline-label">{step.label}</span>
                  </li>
                );
              })}
            </ol>
          )}

          <ul className="confirm-items order-items">
            {(order.items || []).map((item) => (
              <li key={item.dish_id}>
                <span className="confirm-item-name">
                  {item.name} <span className="confirm-qty">× {item.quantity}</span>
                </span>
                <span className="confirm-leader" aria-hidden="true" />
                <span className="confirm-item-price">{inr(item.line_total)}</span>
              </li>
            ))}
          </ul>

          <div className="order-summary">
            <div>
              <span className="mono-label">TOTAL</span>
              <strong>{inr(order.total)}</strong>
            </div>
            <div>
              <span className="mono-label">{cancelled || delivered ? "STATUS" : "ETA"}</span>
              <strong>{cancelled || delivered ? statusLabel(statusUpper) : order.eta_minutes ? `${order.eta_minutes} min` : "—"}</strong>
            </div>
          </div>

          {active && order.next_status && (
            <p className="order-next">
              Next: {statusLabel(order.next_status)} in ~{Math.max(0, Math.ceil(order.next_status_in_seconds || 0))}s
            </p>
          )}
          {active && (
            <p className="order-hint">
              Status updates automatically. {order.cancellable ? "You can still cancel this order." : "This order can no longer be cancelled."}
            </p>
          )}

          {order.cancellable && (
            <button type="button" className="btn btn-danger-ghost btn-block" onClick={() => onCancel(order.order_id)} disabled={busy}>
              Cancel order
            </button>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Right rail / bottom sheet: Cart | Trace | Order
// ---------------------------------------------------------------------------
const RAIL_TABS = [
  { key: "cart", label: "Cart" },
  { key: "trace", label: "Trace" },
  { key: "order", label: "Order" },
];

export function OrderRail({
  tab,
  onTab,
  onOpenTab,
  open,
  onOpenChange,
  cart,
  order,
  lastTracedMessage,
  busy,
  user,
  onPreview,
  onClear,
  onChangeQty,
  onRemove,
  onRefreshOrder,
  onCancelOrder,
}) {
  const count = cart?.item_count ?? 0;
  const total = cart?.total ?? 0;
  const tabRefs = useRef([]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const handleTabKeyDown = (e, idx) => {
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % RAIL_TABS.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + RAIL_TABS.length) % RAIL_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = RAIL_TABS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      onTab(RAIL_TABS[nextIdx].key);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <>
      {open && <div className="rail-scrim" onClick={() => onOpenChange(false)} aria-hidden="true" />}
      <aside className={`rail ${open ? "open" : ""}`} aria-label="Cart, trace and order">
        <div className="rail-sheet" id="rail-sheet">
          <div className="rail-card">
            <div className="rail-tabs-row">
              <div className="rail-tabs" role="tablist" aria-label="Order details">
                {RAIL_TABS.map((t, idx) => (
                  <button
                    key={t.key}
                    ref={(el) => {
                      tabRefs.current[idx] = el;
                    }}
                    type="button"
                    role="tab"
                    id={`rail-tab-${t.key}`}
                    aria-selected={tab === t.key}
                    tabIndex={tab === t.key ? 0 : -1}
                    className={`rail-tab ${tab === t.key ? "active" : ""}`}
                    onClick={() => onTab(t.key)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  >
                    <span>{t.label}</span>
                    {t.key === "cart" && count > 0 && (
                      <>
                        {" "}
                        <span className="tab-badge">{count}</span>
                        <span className="sr-only"> {count === 1 ? "item" : "items"}</span>
                      </>
                    )}
                  </button>
                ))}
              </div>
              <button type="button" className="icon-btn-sm rail-close" onClick={() => onOpenChange(false)} aria-label="Close panel">
                <Icon name="close" size={16} />
              </button>
            </div>

            <div className="rail-panel" role="tabpanel" id="rail-panel-cart" aria-labelledby="rail-tab-cart" hidden={tab !== "cart"}>
              <CartPanel
                cart={cart}
                user={user}
                busy={busy}
                onPreview={onPreview}
                onClear={onClear}
                onChangeQty={onChangeQty}
                onRemove={onRemove}
              />
            </div>
            <div className="rail-panel" role="tabpanel" id="rail-panel-trace" aria-labelledby="rail-tab-trace" hidden={tab !== "trace"}>
              <TracePanel message={lastTracedMessage} />
            </div>
            <div className="rail-panel" role="tabpanel" id="rail-panel-order" aria-labelledby="rail-tab-order" hidden={tab !== "order"}>
              <OrderPanel order={order} busy={busy} onRefresh={onRefreshOrder} onCancel={onCancelOrder} />
            </div>
          </div>
        </div>

        <button
          type="button"
          className="rail-bar"
          onClick={() => onOpenTab("cart")}
          aria-expanded={open}
          aria-controls="rail-sheet"
          aria-label={`Open cart. ${count > 0 ? `${count} ${count === 1 ? "item" : "items"}, ${inr(total)}` : "Cart empty"}`}
        >
          <span className="rail-bar-left">
            <Icon name="cart" size={17} />
            <span className="rail-bar-title">
              Your cart{count > 0 ? ` · ${count} ${count === 1 ? "item" : "items"} · ${inr(total)}` : ""}
            </span>
            {count === 0 && <span className="rail-bar-meta"> Empty</span>}
          </span>
          <span className="rail-bar-right">
            <Icon name="chevronUp" size={16} />
          </span>
        </button>
      </aside>
    </>
  );
}

// ---------------------------------------------------------------------------
// Profile modal
// ---------------------------------------------------------------------------
export function ProfileModal({ user, meta, onClose, onSave, onLogout, saving }) {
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

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="profile-modal-title" onSubmit={submit}>
        <header className="modal-head">
          <div>
            <h2 id="profile-modal-title">Your food profile</h2>
            <p>Genie enforces these on every search, cart and order.</p>
          </div>
          <button type="button" className="icon-btn-sm" onClick={onClose} aria-label="Close profile">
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
        <p className="field-help">Changing your city clears the current chat and cart so Genie searches near your new city.</p>

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <div className="modal-actions">
          {onLogout && (
            <button type="button" className="btn btn-ghost modal-logout" onClick={onLogout}>
              Log out
            </button>
          )}
          <div className="modal-actions-right">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save profile"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
