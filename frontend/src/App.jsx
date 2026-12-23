import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  api,
  cancelOrderApi,
  clearToken,
  fetchCart,
  fetchMe,
  fetchMeta,
  fetchOrder,
  fetchOrders,
  getToken,
  setToken,
  streamChat,
} from "./api.js";
import {
  ALLERGEN_LABELS,
  AuthScreen,
  CartPanel,
  ConfirmationCard,
  DIET_LABELS,
  Logo,
  MessageBubble,
  OrderPanel,
  ProfileModal,
  ToolTracePanel,
} from "./components.jsx";

const EMPTY_CART = { items: [], total: 0, item_count: 0 };
const ACTIVE_STATUSES = ["placed", "confirmed", "preparing", "out_for_delivery"];
const AFFIRMATIVE_RE = /^\s*(yes|yeah|yep|yup|y|ok|okay|sure|confirm|confirmed|please do|go ahead|do it|proceed|checkout|place|place order|place it|order it|sounds good|looks good)\b/i;
const TTS_KEY = "twiggy_genie_tts";

const SUGGESTIONS = [
  { emoji: "🌶️", title: "Spicy, under ₹300", sub: "and arriving within 30 minutes", prompt: "order something spicy under 300 that arrives in 30 minutes" },
  { emoji: "🥗", title: "Light Jain lunch", sub: "gentle, satvik-friendly and quick", prompt: "get me a light jain lunch" },
  { emoji: "🍛", title: "Veg dinner, no dairy", sub: "vegetarian and under ₹350", prompt: "a vegetarian dinner without dairy under 350" },
  { emoji: "🍮", title: "Dessert under ₹150", sub: "something sweet to finish", prompt: "a dessert under 150" },
  { emoji: "👀", title: "Something nice", sub: "let Genie ask what you fancy", prompt: "something nice" },
  { emoji: "🛵", title: "Track my order", sub: "see the live simulated status", prompt: "track my order" },
];

let idCounter = 0;
const nextId = (prefix) => `${prefix}-${Date.now()}-${++idCounter}`;

function speak(text) {
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const clean = String(text || "")
      .replace(/₹\s?/g, " rupees ")
      .replace(/\*\*/g, "")
      .replace(/[•⚠️🎉🧾🛵🛒🧭🧞🟢🔴🥗🍛🍮🌶️👀]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "en-IN";
    utter.rate = 1.03;
    window.speechSynthesis.speak(utter);
  } catch {
    /* speech synthesis is best-effort */
  }
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState(null);
  const [meta, setMeta] = useState(null);
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(null);
  const [trace, setTrace] = useState([]);
  const [cart, setCart] = useState(EMPTY_CART);
  const [confirmation, setConfirmation] = useState(null);
  const [order, setOrder] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [input, setInput] = useState("");
  const [notice, setNotice] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [tts, setTts] = useState(() => {
    try {
      return localStorage.getItem(TTS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(true);

  const ttsRef = useRef(tts);
  ttsRef.current = tts;
  const sendRef = useRef(null);
  const recognitionRef = useRef(null);
  const chatScrollRef = useRef(null);
  const textareaRef = useRef(null);

  // -------------------------------------------------------------------------
  // Boot: load meta + resume saved session
  // -------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const m = await fetchMeta();
        if (!cancelled) setMeta(m);
      } catch {
        /* meta is optional */
      }
      const token = getToken();
      if (token) {
        try {
          const u = await fetchMe();
          if (cancelled) return;
          setUser(u);
          await refreshUserData();
        } catch {
          clearToken();
        }
      }
      if (!cancelled) setBooting(false);
    })();
    const SR = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SR) setVoiceSupported(false);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const id = setTimeout(() => setNotice(""), 7000);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // Simulated order tracking: poll while the latest order is active.
  useEffect(() => {
    const oid = order?.order_id;
    const status = order?.status;
    if (!oid || !ACTIVE_STATUSES.includes(status)) return undefined;
    let alive = true;
    const id = setInterval(async () => {
      try {
        const res = await fetchOrder(oid);
        if (alive && res?.order) setOrder((prev) => (prev && prev.order_id === res.order.order_id ? res.order : prev));
      } catch {
        /* transient polling errors are ignored */
      }
    }, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [order?.order_id, order?.status]);

  async function refreshUserData() {
    try {
      const c = await fetchCart();
      setCart(c?.ok ? c : EMPTY_CART);
    } catch {
      /* ignore */
    }
    try {
      const res = await fetchOrders();
      const latest = res?.orders?.[0];
      if (latest) setOrder((prev) => prev || latest);
    } catch {
      /* ignore */
    }
  }

  const handleAuthed = async (auth) => {
    setToken(auth.access_token);
    setUser(auth.user);
    setMessages([]);
    setSessionId(null);
    setTrace([]);
    setConfirmation(null);
    setOrder(null);
    setCart(EMPTY_CART);
    setNotice("");
    try {
      const m = meta || (await fetchMeta());
      setMeta(m);
    } catch {
      /* ignore */
    }
    await refreshUserData();
  };

  const logout = () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    setListening(false);
    clearToken();
    setUser(null);
    setMessages([]);
    setSessionId(null);
    setTrace([]);
    setCart(EMPTY_CART);
    setConfirmation(null);
    setOrder(null);
    setNotice("");
    setInput("");
  };

  const newChat = () => {
    if (busy) return;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setMessages([]);
    setTrace([]);
    setSessionId(null);
    setConfirmation(null);
    setInput("");
    setNotice("");
  };

  // -------------------------------------------------------------------------
  // Chat streaming
  // -------------------------------------------------------------------------
  const sendMessage = useCallback(
    async (rawText) => {
      const text = String(rawText ?? "").trim();
      if (!text || busy) return;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();

      const assistantId = nextId("a");
      const userMsg = { id: nextId("u"), role: "user", text };
      const assistantMsg = { id: assistantId, role: "assistant", text: "", streaming: true, trace: [] };

      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      setTrace([]);
      setInput("");
      setBusy(true);
      setNotice("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
      // A non-affirmative reply abandons any pending confirmation shown in the sidebar.
      setConfirmation((prev) => (prev && !AFFIRMATIVE_RE.test(text) ? null : prev));

      let fullText = "";
      const patchAssistant = (patch) =>
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, ...(typeof patch === "function" ? patch(m) : patch) } : m)));

      const onEvent = (event, data) => {
        if (event === "meta") {
          if (data?.session_id) setSessionId(data.session_id);
        } else if (event === "token") {
          const piece = data?.text || "";
          fullText += piece;
          patchAssistant((m) => ({ text: m.text + piece }));
        } else if (event === "status") {
          patchAssistant({ status: data?.message || "" });
        } else if (event === "tool_call") {
          const item = {
            id: data?.id || nextId("call"),
            name: data?.name || "tool",
            arguments: data?.arguments || {},
            step: data?.step,
            running: true,
          };
          patchAssistant((m) => ({ trace: [...(m.trace || []), item] }));
          setTrace((prev) => [...prev.filter((t) => t.id !== item.id), item]);
        } else if (event === "tool_result") {
          const merge = (t) =>
            t.id === data?.id
              ? {
                  ...t,
                  running: false,
                  ok: Boolean(data?.ok),
                  error: data?.error || null,
                  duration_ms: data?.duration_ms,
                  summary: data?.summary,
                  result: data?.result,
                }
              : t;
          patchAssistant((m) => ({ trace: (m.trace || []).map(merge) }));
          setTrace((prev) => prev.map(merge));
        } else if (event === "cart") {
          setCart(data || EMPTY_CART);
        } else if (event === "confirmation") {
          setConfirmation(data);
        } else if (event === "order") {
          setOrder(data);
          setConfirmation(null);
        } else if (event === "error") {
          setNotice(data?.message ? `Error: ${data.message}` : "Something went wrong. Please try again.");
        } else if (event === "done") {
          const finalText = data?.text || fullText;
          fullText = finalText;
          patchAssistant((m) => ({
            streaming: false,
            text: finalText || m.text,
            status: "",
            engine: data?.engine,
            steps: data?.steps,
            t_first_token_ms: data?.t_first_token_ms,
            t_total_ms: data?.t_total_ms,
          }));
          if (ttsRef.current && finalText) speak(finalText);
        }
      };

      try {
        await streamChat({ message: text, sessionId, onEvent });
      } catch (err) {
        if (err?.status === 401 || (err instanceof ApiError && err.status === 401)) {
          logout();
          return;
        }
        const msg = err?.message || "Could not reach the Genie server.";
        patchAssistant((m) => ({
          streaming: false,
          text: m.text || "Sorry — I couldn't complete that request.",
          error: msg,
        }));
        setNotice(msg);
      } finally {
        setBusy(false);
        patchAssistant({ streaming: false });
        try {
          const c = await fetchCart();
          if (c?.ok) setCart(c);
        } catch {
          /* ignore */
        }
        try {
          const res = await fetchOrders();
          const latest = res?.orders?.[0];
          if (latest) {
            setOrder((prev) => {
              if (!prev || prev.order_id !== latest.order_id) return latest;
              // Keep live poll data if it's ahead of the list response.
              return prev;
            });
          }
        } catch {
          /* ignore */
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, sessionId]
  );
  sendRef.current = sendMessage;

  // -------------------------------------------------------------------------
  // Cart mutations (through the same REST guardrails)
  // -------------------------------------------------------------------------
  const mutateCart = async (fn) => {
    if (cartBusy) return;
    setCartBusy(true);
    setNotice("");
    try {
      await fn();
      const c = await fetchCart();
      if (c?.ok) setCart(c);
      // Any cart change invalidates an existing confirmation preview.
      setConfirmation(null);
    } catch (err) {
      setNotice(err?.message || "Cart update failed");
    } finally {
      setCartBusy(false);
    }
  };

  const handleQty = (item, delta) =>
    mutateCart(async () => {
      const next = item.quantity + delta;
      if (next <= 0) {
        await api("/api/cart/items", { method: "POST", body: { dish_id: item.dish_id, quantity: 0 } });
      } else if (delta > 0) {
        await api("/api/cart/items", {
          method: "POST",
          body: { dish_id: item.dish_id, quantity: delta, confirmed_high_value: Boolean(cart?.requires_extra_confirmation) },
        });
      } else {
        await api("/api/cart/items", { method: "POST", body: { dish_id: item.dish_id, quantity: 0 } });
        await api("/api/cart/items", { method: "POST", body: { dish_id: item.dish_id, quantity: next } });
      }
    });

  const handleRemove = (item) =>
    mutateCart(async () => {
      await api("/api/cart/items", { method: "POST", body: { dish_id: item.dish_id, quantity: 0 } });
    });

  // -------------------------------------------------------------------------
  // Order actions
  // -------------------------------------------------------------------------
  const refreshOrder = async () => {
    if (!order?.order_id) return;
    try {
      const res = await fetchOrder(order.order_id);
      if (res?.order) setOrder(res.order);
    } catch (err) {
      setNotice(err?.message || "Could not refresh the order");
    }
  };

  const handleCancelOrder = async (orderId) => {
    try {
      const res = await cancelOrderApi(orderId, "Cancelled from Twiggy Genie web app");
      if (res?.order) setOrder(res.order);
      setNotice(`Order ${orderId} cancelled.`);
    } catch (err) {
      setNotice(err?.message || "Could not cancel the order");
      refreshOrder();
    }
  };

  // -------------------------------------------------------------------------
  // Voice: speech recognition + speech synthesis
  // -------------------------------------------------------------------------
  const toggleVoice = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setVoiceSupported(false);
      setNotice("Voice input isn't supported in this browser — try Chrome or Edge, or just type.");
      return;
    }
    if (listening && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        /* ignore */
      }
      setListening(false);
      return;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    let finalText = "";
    let manualStop = false;
    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) finalText += transcript;
        else interim += transcript;
      }
      setInput((finalText + interim).trimStart());
    };
    rec.onerror = (event) => {
      setListening(false);
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setNotice("Microphone permission was denied. Allow mic access and try again.");
      } else if (event.error !== "aborted" && event.error !== "no-speech") {
        setNotice(`Voice input error: ${event.error}`);
      }
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      const transcript = finalText.trim();
      if (transcript && !manualStop) {
        sendRef.current?.(transcript);
      } else if (!transcript) {
        setInput("");
      }
    };
    const originalStop = rec.stop.bind(rec);
    rec.stop = () => {
      manualStop = true;
      originalStop();
    };
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
      setNotice("");
    } catch {
      setListening(false);
    }
  };

  const toggleTts = () => {
    setTts((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(TTS_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      if (!next && "speechSynthesis" in window) window.speechSynthesis.cancel();
      return next;
    });
  };

  // -------------------------------------------------------------------------
  // Profile
  // -------------------------------------------------------------------------
  const saveProfile = async (fields) => {
    setSavingProfile(true);
    try {
      const updated = await api("/api/auth/me", { method: "PATCH", body: fields });
      setUser(updated);
      setProfileOpen(false);
      setNotice("Profile updated — Genie will use it for every search and order.");
    } finally {
      setSavingProfile(false);
    }
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  const profileChips = useMemo(() => {
    if (!user) return [];
    const chips = [user.city, DIET_LABELS[user.diet] || user.diet];
    (user.allergens || []).forEach((a) => chips.push(`no ${ALLERGEN_LABELS[a] || a}`));
    if (user.budget) chips.push(`budget ₹${user.budget}`);
    return chips;
  }, [user]);

  if (booting) {
    return (
      <div className="boot-screen">
        <Logo />
        <div className="boot-dots">
          <i />
          <i />
          <i />
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen meta={meta} onAuthed={handleAuthed} />;
  }

  const cartIsBusy = busy || cartBusy;
  const activeTrace = trace;
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const engine = meta?.engine || "local";

  return (
    <div className="app-shell">
      <header className="topbar">
        <Logo small />
        <div className="topbar-right">
          <span className={`engine-badge engine-${engine}`} title="Agent engine">
            <i />
            {engine === "openai" ? "OpenAI tool-calling" : "Local planner"}
          </span>
          <button
            type="button"
            className={`icon-toggle ${tts ? "on" : ""}`}
            onClick={toggleTts}
            title={tts ? "Voice replies on" : "Read replies aloud"}
            aria-pressed={tts}
          >
            {tts ? "🔊" : "🔇"} <span className="hide-sm">Voice replies</span>
          </button>
          <button type="button" className="profile-btn" onClick={() => setProfileOpen(true)} title="Edit profile">
            <span className="avatar">{(user.name || "G").slice(0, 1).toUpperCase()}</span>
            <span className="profile-btn-text">
              <strong>{user.name}</strong>
              <small>{profileChips.slice(0, 3).join(" · ")}</small>
            </span>
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={newChat} disabled={busy} title="Start a new chat">
            ＋ New chat
          </button>
          <button type="button" className="icon-btn" onClick={logout} title="Log out" aria-label="Log out">
            ⏻
          </button>
        </div>
      </header>

      <main className="workspace">
        <section className="chat-panel" aria-label="Chat">
          <div className="chat-scroll" ref={chatScrollRef}>
            {messages.length === 0 ? (
              <div className="welcome">
                <div className="welcome-badge">🧞</div>
                <h1>
                  Hi {String(user.name || "there").split(" ")[0]}, what are you craving?
                </h1>
                <p className="welcome-sub">
                  I&apos;ll find something that fits your profile — <strong>{DIET_LABELS[user.diet] || user.diet}</strong>
                  {(user.allergens || []).length > 0 ? `, avoiding ${user.allergens.map((a) => ALLERGEN_LABELS[a] || a).join(" & ")}` : ""} — in{" "}
                  <strong>{user.city}</strong>. I always show a preview and ask before placing an order.
                </p>
                <div className="suggestion-grid">
                  {SUGGESTIONS.map((s) => (
                    <button key={s.title} type="button" className="suggestion" onClick={() => sendMessage(s.prompt)}>
                      <span className="sug-emoji" aria-hidden="true">
                        {s.emoji}
                      </span>
                      <span>
                        <strong>{s.title}</strong>
                        <small>{s.sub}</small>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="welcome-fine">
                  Guardrails: closed restaurants are blocked · unsafe dishes can&apos;t be added · orders above ₹2,000 need a second explicit
                  confirmation · confirmation links expire in 5 minutes.
                </p>
              </div>
            ) : (
              <div className="messages">
                {messages.map((m) => (
                  <MessageBubble key={m.id} message={m} />
                ))}
              </div>
            )}
          </div>

          {notice && (
            <div className="notice" role="status">
              <span>{notice}</span>
              <button type="button" className="icon-btn" onClick={() => setNotice("")} aria-label="Dismiss">
                ✕
              </button>
            </div>
          )}

          <div className="composer-wrap">
            <div className="quick-chips">
              {[
                ["🛒 View cart", "view cart"],
                ["🧾 Preview order", "preview my order"],
                ["🛵 Track order", "track my order"],
                ["🧹 Clear cart", "clear cart"],
              ].map(([label, prompt]) => (
                <button key={prompt} type="button" className="quick-chip" onClick={() => sendMessage(prompt)} disabled={busy}>
                  {label}
                </button>
              ))}
            </div>
            <form
              className={`composer ${listening ? "listening" : ""}`}
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
            >
              <button
                type="button"
                className={`mic-btn ${listening ? "on" : ""}`}
                onClick={toggleVoice}
                title={voiceSupported ? (listening ? "Stop listening" : "Speak to Genie") : "Voice input not supported in this browser"}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                aria-pressed={listening}
              >
                {listening ? "⏹" : "🎙️"}
              </button>
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  const el = e.target;
                  el.style.height = "auto";
                  el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    sendMessage(input);
                  }
                }}
                placeholder={listening ? "Listening… speak your order" : "Ask Genie for a dish, cuisine or budget…"}
                aria-label="Message Twiggy Genie"
                maxLength={2000}
              />
              <button type="submit" className="send-btn" disabled={busy || !input.trim()} aria-label="Send message">
                {busy ? <span className="spinner" /> : "➤"}
              </button>
            </form>
            <p className="composer-hint">
              Enter to send · Shift+Enter for a new line · {listening ? "Listening… click ⏹ to stop" : "🎙️ voice input uses your browser microphone"}
            </p>
          </div>
        </section>

        <aside className="side-panel" aria-label="Order details">
          {confirmation && (
            <ConfirmationCard
              confirmation={confirmation}
              busy={busy}
              onConfirm={() => sendMessage("yes")}
              onDecline={() => sendMessage("no")}
            />
          )}
          <OrderPanel order={order} busy={busy} onRefresh={refreshOrder} onCancel={handleCancelOrder} />
          <CartPanel
            cart={cart}
            busy={cartIsBusy}
            onPreview={() => sendMessage("preview my order")}
            onClear={() => sendMessage("clear cart")}
            onChangeQty={handleQty}
            onRemove={handleRemove}
          />
          <ToolTracePanel trace={activeTrace.length ? activeTrace : lastAssistant?.trace || []} busy={busy} />
        </aside>
      </main>

      {profileOpen && (
        <ProfileModal
          user={user}
          meta={meta}
          saving={savingProfile}
          onClose={() => setProfileOpen(false)}
          onSave={saveProfile}
        />
      )}
    </div>
  );
}
