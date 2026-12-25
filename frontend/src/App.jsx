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
  Icon,
  LandingPage,
  Logo,
  MessageBubble,
  OrderPanel,
  ProfileModal,
  ResultsPanel,
  ToolTracePanel,
  inr,
} from "./components.jsx";

const EMPTY_CART = { items: [], total: 0, item_count: 0 };
const ACTIVE_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"];
const AFFIRMATIVE_RE = /^\s*(yes|yeah|yep|yup|y|ok|okay|sure|confirm|confirmed|please do|go ahead|do it|proceed|checkout|place|place order|place it|order it|sounds good|looks good)\b/i;
const TTS_KEY = "twiggy_genie_tts";

const SUGGESTIONS = [
  { title: "Spicy, under ₹300", sub: "and arriving within 30 minutes", prompt: "order something spicy under 300 that arrives in 30 minutes" },
  { title: "Light Jain lunch", sub: "gentle, satvik-friendly and quick", prompt: "get me a light jain lunch" },
  { title: "Veg dinner, no dairy", sub: "vegetarian and under ₹350", prompt: "a vegetarian dinner without dairy under 350" },
  { title: "Dessert under ₹150", sub: "something sweet to finish", prompt: "a dessert under 150" },
  { title: "Something nice", sub: "let Genie ask what you fancy", prompt: "something nice" },
  { title: "Track my order", sub: "see the live simulated status", prompt: "track my order" },
];

let idCounter = 0;
const nextId = (prefix) => `${prefix}-${Date.now()}-${++idCounter}`;

// A trace "pass" has search data when it contains a finished search or menu result.
const hasSearchData = (items) =>
  (items || []).some(
    (t) =>
      !t.running &&
      t.ok !== false &&
      t.result &&
      (t.name === "search_restaurants" || t.name === "get_menu")
  );

// Keep the latest restaurant/menu results visible when later turns only preview or place the order.
function pickResultsTrace(trace, messages, fallback) {
  if (hasSearchData(trace)) return trace;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role === "assistant" && hasSearchData(msg.trace)) return msg.trace;
  }
  return fallback;
}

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
  const [authView, setAuthView] = useState("landing");
  const [authMode, setAuthMode] = useState("guest");
  const [authPrompt, setAuthPrompt] = useState("");
  const [pendingPrompt, setPendingPrompt] = useState("");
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
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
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
  const wantListeningRef = useRef(false);
  const voiceBufferRef = useRef("");
  const silenceTimerRef = useRef(null);
  const voiceSendingRef = useRef(false);
  const voiceRestartTimerRef = useRef(null);
  const chatScrollRef = useRef(null);
  const textareaRef = useRef(null);

  const clearVoiceSilenceTimer = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  };

  const clearVoiceRestartTimer = () => {
    if (voiceRestartTimerRef.current) {
      clearTimeout(voiceRestartTimerRef.current);
      voiceRestartTimerRef.current = null;
    }
  };

  const stopVoice = () => {
    wantListeningRef.current = false;
    clearVoiceSilenceTimer();
    clearVoiceRestartTimer();
    voiceBufferRef.current = "";
    voiceSendingRef.current = false;
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        /* ignore */
      }
    }
    setListening(false);
  };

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

  // Stop voice recognition and drop pending timers when the app unmounts.
  useEffect(
    () => () => {
      wantListeningRef.current = false;
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      if (voiceRestartTimerRef.current) {
        clearTimeout(voiceRestartTimerRef.current);
        voiceRestartTimerRef.current = null;
      }
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.onresult = null;
          rec.onerror = null;
          rec.onend = null;
          rec.stop();
        } catch {
          /* ignore */
        }
      }
      voiceBufferRef.current = "";
      voiceSendingRef.current = false;
    },
    []
  );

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

  const openAuth = (mode = "guest", prompt = "") => {
    setAuthMode(mode);
    setAuthPrompt(String(prompt || ""));
    setAuthView("auth");
  };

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
    setMobileCartOpen(false);
    setPendingPrompt(authPrompt.trim());
    setAuthPrompt("");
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
    stopVoice();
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
    setProfileOpen(false);
    setMobileCartOpen(false);
    setAuthView("landing");
    setAuthMode("guest");
    setAuthPrompt("");
    setPendingPrompt("");
  };

  const newChat = () => {
    if (busy) return;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    stopVoice();
    setMessages([]);
    setTrace([]);
    setSessionId(null);
    setConfirmation(null);
    setInput("");
    setNotice("");
    setMobileCartOpen(false);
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

  // If the visitor typed a craving on the landing page, send it right after auth.
  useEffect(() => {
    if (booting || !user) return;
    const prompt = pendingPrompt.trim();
    if (!prompt) return;
    setPendingPrompt("");
    sendRef.current?.(prompt);
  }, [booting, user, pendingPrompt]);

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

  // Add a dish straight from the results card using the same guarded cart endpoint.
  const handleAddDish = (dish) =>
    mutateCart(async () => {
      const dishId = dish?.id || dish?.dish_id;
      if (!dishId) return;
      await api("/api/cart/items", {
        method: "POST",
        body: { dish_id: dishId, quantity: 1, confirmed_high_value: Boolean(cart?.requires_extra_confirmation) },
      });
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

    const finishVoiceTurn = () => {
      clearVoiceSilenceTimer();
      clearVoiceRestartTimer();
      wantListeningRef.current = false;
      const text = voiceBufferRef.current.trim();
      voiceBufferRef.current = "";
      const active = recognitionRef.current;
      recognitionRef.current = null;
      if (active) {
        try {
          active.stop();
        } catch {
          /* ignore */
        }
      }
      setListening(false);
      setInput("");
      if (!text || voiceSendingRef.current) return;
      voiceSendingRef.current = true;
      sendRef.current?.(text);
    };

    // Tapping the mic mid-turn finishes immediately and sends the accumulated transcript.
    if (wantListeningRef.current) {
      finishVoiceTurn();
      return;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      if (window.speechSynthesis.speaking) {
        setNotice("Voice replies are still speaking — tap the mic again in a moment.");
        return;
      }
    }

    const stale = recognitionRef.current;
    if (stale) {
      recognitionRef.current = null;
      try {
        stale.onresult = null;
        stale.onerror = null;
        stale.onend = null;
        stale.stop();
      } catch {
        /* ignore */
      }
    }

    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;

    let interimText = "";

    const appendFinal = (transcript) => {
      const piece = String(transcript || "").trim();
      if (!piece) return;
      if (!voiceBufferRef.current) {
        voiceBufferRef.current = piece;
      } else {
        voiceBufferRef.current = `${voiceBufferRef.current.replace(/\s+$/, "")} ${piece}`;
      }
    };

    const currentDisplay = () => [voiceBufferRef.current.trim(), interimText.trim()].filter(Boolean).join(" ");

    const scheduleSilenceCheck = () => {
      clearVoiceSilenceTimer();
      const trimmed = voiceBufferRef.current.trim();
      const quickReply = /^(yes|no|yeah|cancel|confirm)$/i.test(trimmed);
      silenceTimerRef.current = setTimeout(
        () => {
          silenceTimerRef.current = null;
          finishVoiceTurn();
        },
        quickReply ? 700 : 1400
      );
    };

    rec.onresult = (event) => {
      if (recognitionRef.current !== rec || !wantListeningRef.current) return;
      let interim = "";
      const results = event?.results || [];
      const start = Number.isFinite(event?.resultIndex) ? event.resultIndex : 0;
      for (let i = start; i < results.length; i += 1) {
        const res = results[i];
        const transcript = res?.[0]?.transcript || "";
        if (res?.isFinal) appendFinal(transcript);
        else interim += transcript;
      }
      interimText = interim;
      setInput(currentDisplay());
      scheduleSilenceCheck();
    };

    rec.onerror = (event) => {
      if (recognitionRef.current !== rec) return;
      const error = event?.error || "";
      if (error === "no-speech" || error === "aborted") {
        // Keep the buffer/timer; onend restarts if the user is still listening.
        return;
      }
      wantListeningRef.current = false;
      clearVoiceSilenceTimer();
      clearVoiceRestartTimer();
      voiceBufferRef.current = "";
      setInput("");
      setListening(false);
      if (error === "not-allowed" || error === "service-not-allowed") {
        setNotice("Microphone permission was denied. Allow mic access and try again.");
      } else {
        setNotice(`Voice input error: ${error}`);
      }
    };

    rec.onend = () => {
      if (recognitionRef.current !== rec) return;
      recognitionRef.current = null;
      interimText = "";
      if (wantListeningRef.current && !voiceSendingRef.current) {
        // Chrome can end a session on its own; restart and keep accumulating into the same buffer.
        clearVoiceRestartTimer();
        voiceRestartTimerRef.current = setTimeout(() => {
          voiceRestartTimerRef.current = null;
          if (!wantListeningRef.current || voiceSendingRef.current) return;
          if (recognitionRef.current && recognitionRef.current !== rec) return;
          recognitionRef.current = rec;
          try {
            rec.start();
            setListening(true);
          } catch (err) {
            if (/already started/i.test(String(err?.message || err))) return;
            recognitionRef.current = null;
            wantListeningRef.current = false;
            clearVoiceSilenceTimer();
            setListening(false);
            setInput(voiceBufferRef.current.trim());
          }
        }, 150);
        return;
      }
      clearVoiceSilenceTimer();
      setListening(false);
    };

    clearVoiceSilenceTimer();
    clearVoiceRestartTimer();
    wantListeningRef.current = true;
    voiceBufferRef.current = "";
    voiceSendingRef.current = false;
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
      setNotice("");
    } catch (err) {
      recognitionRef.current = null;
      wantListeningRef.current = false;
      clearVoiceSilenceTimer();
      setListening(false);
      if (!/already started/i.test(String(err?.message || err))) {
        setNotice("Could not start voice input. Check your microphone and try again.");
      }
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
    const prevCity = String(user?.city || "").trim().toLowerCase();
    try {
      const updated = await api("/api/auth/me", { method: "PATCH", body: fields });
      const nextCity = String(updated?.city || "").trim().toLowerCase();
      const cityChanged = prevCity !== nextCity;
      setUser(updated);
      const c = await fetchCart().catch(() => null);
      setCart(c?.ok ? c : EMPTY_CART);
      if (cityChanged) {
        setConfirmation(null);
        setSessionId(null);
        setMessages([]);
        setTrace([]);
        setOrder(null);
        setProfileOpen(false);
        setNotice(`City changed to ${updated.city} — cart cleared. Search again for restaurants near you.`);
      } else {
        setProfileOpen(false);
        setNotice("Profile updated — Genie will use it for every search and order.");
      }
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
    if (authView === "landing") {
      return <LandingPage meta={meta} onOpenAuth={openAuth} />;
    }
    return (
      <AuthScreen
        meta={meta}
        onAuthed={handleAuthed}
        initialMode={authMode}
        initialPrompt={authPrompt}
        onBack={() => {
          setAuthView("landing");
          setAuthPrompt("");
        }}
      />
    );
  }

  const cartIsBusy = busy || cartBusy;
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const traceForView = trace.length ? trace : lastAssistant?.trace || [];
  const resultsTrace = pickResultsTrace(trace, messages, traceForView);
  const engine = meta?.engine || "local";
  const noticeIsError = /error|failed|could not|denied|isn't supported|not supported|can't/i.test(notice);

  const confirmationCard = confirmation ? (
    <ConfirmationCard
      confirmation={confirmation}
      busy={busy}
      onConfirm={() => sendMessage("yes")}
      onDecline={() => sendMessage("no")}
    />
  ) : null;

  const cartPanel = (
    <CartPanel
      cart={cart}
      busy={cartIsBusy}
      hasConfirmation={Boolean(confirmation)}
      onPreview={() => sendMessage(confirmation ? "yes" : "preview my order")}
      onClear={() => sendMessage("clear cart")}
      onChangeQty={handleQty}
      onRemove={handleRemove}
    />
  );

  const orderPanel = <OrderPanel order={order} busy={busy} onRefresh={refreshOrder} onCancel={handleCancelOrder} />;
  const cartCount = cart?.item_count || (cart?.items || []).reduce((sum, i) => sum + (i.quantity || 0), 0);
  const firstName = String(user.name || "there").split(" ")[0];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-left">
            <Logo small />
            <nav className="topbar-nav hide-sm" aria-label="Primary">
              <button type="button" className="nav-tab active" onClick={newChat}>Home</button>
              <button type="button" className="nav-tab" onClick={() => sendMessage("recommend popular restaurants near me")} disabled={busy}>Discover</button>
              <button type="button" className="nav-tab" onClick={() => sendMessage("track my order")} disabled={busy}>Orders</button>
            </nav>
          </div>
          <div className="topbar-center">
            <button
              type="button"
              className="city-selector"
              onClick={() => setProfileOpen(true)}
              title="Change city in your profile"
            >
              <Icon name="pin" size={15} />
              <span>{user.city}</span>
              <Icon name="chevronDown" size={14} />
            </button>
            <form
              className="topbar-search hide-sm"
              onSubmit={(e) => {
                e.preventDefault();
                const q = e.currentTarget.elements.q.value.trim();
                if (!q || busy) return;
                sendMessage(`search for ${q}`);
                e.currentTarget.reset();
              }}
            >
              <Icon name="search" size={14} />
              <input name="q" type="search" placeholder="Search dishes, cuisines…" aria-label="Search dishes or cuisines" />
            </form>
          </div>
          <div className="topbar-right">
            <span className="engine-indicator" title="Agent engine">
              engine <strong>{engine}</strong>
            </span>
            <button
              type="button"
              className={`icon-toggle voice-toggle ${tts ? "on" : ""}`}
              onClick={toggleTts}
              title={tts ? "Voice replies on" : "Read replies aloud"}
              aria-pressed={tts}
              aria-label={tts ? "Voice replies on" : "Voice replies off"}
            >
              <Icon name={tts ? "volumeOn" : "volumeOff"} size={16} />
              <span className="hide-sm">Voice</span>
            </button>
            <button type="button" className="profile-chip" onClick={() => setProfileOpen(true)} title="Edit profile">
              <span className="avatar">{(user.name || "G").slice(0, 1).toUpperCase()}</span>
              <span className="profile-chip-text">
                <strong>{user.name}</strong>
                <small>{profileChips.slice(0, 3).join(" · ")}</small>
              </span>
            </button>
            <button type="button" className="btn btn-secondary btn-sm new-chat-btn" onClick={newChat} disabled={busy} title="Start a new chat">
              <Icon name="plus" size={15} />
              <span className="hide-sm">New chat</span>
            </button>
            <button type="button" className="icon-btn" onClick={logout} title="Log out" aria-label="Log out">
              <Icon name="logout" size={17} />
            </button>
          </div>
        </div>
      </header>

      <main className="workspace">
        <section className="chat-panel" aria-label="Chat">
          <header className="chat-head editorial-head">
            <div className="editorial-head-top">
              <span className="eyebrow">AI ASSISTANT</span>
              <span className="live-pill">
                <i className="live-dot" />
                Live · {engine === "openai" ? meta?.openai_model || "GPT-4o" : "Local"}
              </span>
            </div>
            <div className="editorial-greeting">
              <h2>Good evening, {firstName}.</h2>
              <p className="serif-italic">What shall we order tonight?</p>
            </div>
          </header>

          <div className="chat-scroll" ref={chatScrollRef}>
            {messages.length === 0 ? (
              <div className="welcome">
                <p className="welcome-sub">
                  I&apos;ll find something that fits your profile — <strong>{DIET_LABELS[user.diet] || user.diet}</strong>
                  {(user.allergens || []).length > 0 ? `, avoiding ${user.allergens.map((a) => ALLERGEN_LABELS[a] || a).join(" & ")}` : ""} — in{" "}
                  <strong>{user.city}</strong>. I always show a preview and ask before placing an order.
                </p>
                <div className="suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s.title} type="button" className="suggestion" onClick={() => sendMessage(s.prompt)}>
                      <strong>{s.title}</strong>
                      <small>{s.sub}</small>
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
            <div className={`notice ${noticeIsError ? "notice-danger" : ""}`} role="status">
              <span>{notice}</span>
              <button type="button" className="icon-btn" onClick={() => setNotice("")} aria-label="Dismiss">
                <Icon name="close" size={14} />
              </button>
            </div>
          )}

          <div className="composer-wrap">
            <div className={`mobile-cart ${mobileCartOpen ? "open" : ""}`}>
              <button
                type="button"
                className="mobile-cart-toggle"
                onClick={() => setMobileCartOpen((open) => !open)}
                aria-expanded={mobileCartOpen}
                aria-controls="mobile-cart-sheet"
              >
                <span className="mc-left">
                  <Icon name="cart" size={16} />
                  <span>Your order</span>
                  {cartCount > 0 && (
                    <span className="mc-count">
                      {cartCount} item{cartCount === 1 ? "" : "s"} · {inr(cart.total)}
                    </span>
                  )}
                </span>
                <span className="mc-right">
                  {confirmation && <span className="mc-badge">Confirm</span>}
                  <Icon name="chevronDown" size={16} className="mc-chevron" />
                </span>
              </button>
              {mobileCartOpen && (
                <div className="mobile-cart-sheet" id="mobile-cart-sheet">
                  {confirmationCard}
                  {cartPanel}
                  {orderPanel}
                </div>
              )}
            </div>

            <div className="quick-chips">
              {[
                ["View cart", "view cart"],
                ["Preview order", "preview my order"],
                ["Track order", "track my order"],
                ["Clear cart", "clear cart"],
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
                <Icon name={listening ? "stop" : "mic"} size={17} />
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
                placeholder={listening ? "Listening… speak your order" : "Ask Twiggy anything…"}
                aria-label="Message Twiggy Genie"
                maxLength={2000}
              />
              <button type="submit" className="send-btn" disabled={busy || !input.trim()} aria-label="Send message">
                {busy ? <span className="spinner" /> : <Icon name="send" size={17} />}
              </button>
            </form>
            <p className="composer-hint">
              Enter to send · Shift+Enter for a new line ·{" "}
              {listening ? "Listening… click stop to finish" : "Voice input uses your browser microphone"}
            </p>
          </div>
        </section>

        <ResultsPanel
          trace={resultsTrace}
          cart={cart}
          busy={cartIsBusy}
          onAddDish={handleAddDish}
          onChangeQty={handleQty}
          user={user}
        />

        <aside className="side-panel" aria-label="Order details">
          {confirmationCard}
          {cartPanel}
          {orderPanel}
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
