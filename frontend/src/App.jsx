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
  ChatEmpty,
  ConfirmationCard,
  DIET_LABELS,
  Icon,
  LandingPage,
  Logo,
  MessageBubble,
  OrderRail,
  ProfileModal,
  inr,
} from "./components.jsx";

const EMPTY_CART = { items: [], total: 0, item_count: 0 };
const ACTIVE_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"];
const AFFIRMATIVE_RE =
  /^\s*(yes|yeah|yep|yup|y|ok|okay|sure|confirm|confirmed|please do|go ahead|do it|proceed|checkout|place|place order|place it|order it|sounds good|looks good)\b/i;
const TTS_KEY = "twiggy_genie_tts";

const SUGGESTIONS = [
  { title: "Spicy, under ₹300", sub: "and arriving within 30 minutes", prompt: "Show me spicy food under 300 arriving in 30 minutes" },
  { title: "Light Jain lunch", sub: "gentle, satvik-friendly and quick", prompt: "Show me a light Jain lunch" },
  { title: "Veg dinner, no dairy", sub: "vegetarian and under ₹350", prompt: "Show me a vegetarian dinner without dairy under 350" },
  { title: "Dessert under ₹150", sub: "something sweet to finish", prompt: "Show me desserts under 150" },
];

let idCounter = 0;
const nextId = (prefix) => `${prefix}-${Date.now()}-${++idCounter}`;

const NON_SEARCH_RE =
  /^\s*(yes|yeah|yep|yup|y|no|nope|nah|ok|okay|sure|confirm|cancel|clear(?:\s+my)?\s+cart|view(?:\s+my)?\s+cart|show(?:\s+my)?\s+cart|my\s+cart|preview(?:\s+my)?\s+order|preview\s+order|checkout|track(?:\s+my)?\s+order|status)\b/i;

function isSearchTurnPrompt(text) {
  const s = String(text || "").trim();
  if (!s || NON_SEARCH_RE.test(s)) return false;
  if (/^\s*(?:add|put)\b/i.test(s) && /\bfrom\b/i.test(s)) return false;
  return /\b(?:recommend|suggest|alternative|search|find|show|browse|list|restaurants?|places?|spots?|spicy|mild|light|jain|veg|vegetarian|biryani|dosa|paneer|idli|dessert|sweet|noodles|chinese|south\s+indian|north\s+indian|street\s+food|seafood|healthy|under|below|within|budget|lunch|dinner|breakfast|snack|menu|options?)\b/i.test(
    s
  );
}

function clearUrlHash() {
  try {
    if (typeof window !== "undefined" && window.location.hash) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  } catch {
    /* ignore history errors */
  }
}

function formatElapsed(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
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
  const [placing, setPlacing] = useState(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [input, setInput] = useState("");
  const [notice, setNotice] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [railTab, setRailTab] = useState("cart");
  const [railOpen, setRailOpen] = useState(false);
  const [tts, setTts] = useState(() => {
    try {
      return localStorage.getItem(TTS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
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
  const voiceStartRef = useRef(0);
  const speakTokenRef = useRef(0);
  const chatScrollRef = useRef(null);
  const chatPanelRef = useRef(null);
  const composerDockRef = useRef(null);
  const confirmCardRef = useRef(null);
  const placingRef = useRef(false);
  const textareaRef = useRef(null);

  const handleRailOpen = useCallback((next) => setRailOpen(Boolean(next)), []);
  const openRailTab = useCallback((nextTab) => {
    setRailTab(nextTab);
    setRailOpen(true);
  }, []);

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

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1;
    try {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
    setSpeaking(false);
  }, []);

  const speak = useCallback((text) => {
    if (!("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const clean = String(text || "")
        .replace(/₹\s?/g, " rupees ")
        .replace(/\*\*/g, "")
        .replace(/[•]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!clean) return;
      const token = ++speakTokenRef.current;
      const settle = () => {
        if (speakTokenRef.current === token) setSpeaking(false);
      };
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = "en-IN";
      utter.rate = 1.03;
      utter.onstart = () => {
        if (speakTokenRef.current === token) setSpeaking(true);
      };
      utter.onend = settle;
      utter.onerror = settle;
      window.speechSynthesis.speak(utter);
      setSpeaking(true);
    } catch {
      setSpeaking(false);
    }
  }, []);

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
          clearUrlHash();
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

  // Clear a leftover landing hash (#evals, #mcp…) whenever a signed-in chat is shown.
  useEffect(() => {
    if (user) clearUrlHash();
  }, [user]);

  // Stop voice recognition, speech and pending timers when the app unmounts.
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
      if ("speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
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

  // Measure composer dock height so scroll-padding-bottom keeps scrolled items clear.
  useEffect(() => {
    const dock = composerDockRef.current;
    const panel = chatPanelRef.current;
    if (!dock || !panel) return undefined;
    const apply = () => {
      panel.style.setProperty("--composer-dock-h", `${Math.ceil(dock.getBoundingClientRect().height)}px`);
    };
    apply();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(apply);
    ro.observe(dock);
    return () => ro.disconnect();
  }, [user, listening, notice, cart?.items?.length, confirmation?.confirmation_id, order?.order_id]);

  // Auto-scroll confirmation card fully into view when preview appears.
  useEffect(() => {
    const el = chatScrollRef.current;
    if (confirmation && confirmCardRef.current) {
      const reduced =
        typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      requestAnimationFrame(() => {
        confirmCardRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "end" });
        if (el) el.scrollTop = el.scrollHeight;
      });
      return;
    }
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, confirmation]);

  // Keep the composer height in sync with every input source (typing, voice interim transcript).
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(42, Math.min(el.scrollHeight, 140))}px`;
  }, [input]);

  // Elapsed timer for the listening state (restarts on each listening session, survives browser restarts).
  useEffect(() => {
    if (!listening) {
      setVoiceSeconds(0);
      return undefined;
    }
    const tick = () => setVoiceSeconds(Math.max(0, Math.floor((Date.now() - voiceStartRef.current) / 1000)));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [listening]);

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
    clearUrlHash();
    setAuthMode(mode);
    setAuthPrompt(String(prompt || ""));
    setAuthView("auth");
  };

  const handleAuthed = async (auth) => {
    clearUrlHash();
    stopSpeaking();
    setToken(auth.access_token);
    setUser(auth.user);
    setMessages([]);
    setSessionId(null);
    setTrace([]);
    setConfirmation(null);
    setOrder(null);
    setCart(EMPTY_CART);
    setNotice("");
    setRailTab("cart");
    setRailOpen(false);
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
    stopSpeaking();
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
    setRailTab("cart");
    setRailOpen(false);
    setAuthView("landing");
    setAuthMode("guest");
    setAuthPrompt("");
    setPendingPrompt("");
  };

  const newChat = () => {
    if (busy) return;
    stopSpeaking();
    stopVoice();
    setMessages([]);
    setTrace([]);
    setSessionId(null);
    setConfirmation(null);
    setInput("");
    setNotice("");
    setRailTab("cart");
    setRailOpen(false);
  };

  // -------------------------------------------------------------------------
  // Chat streaming
  // -------------------------------------------------------------------------
  const sendMessage = useCallback(
    async (rawText, options = {}) => {
      const source = options?.source === "action" ? "action" : "user";
      const actionLabel = String(options?.actionLabel || "");
      const isConfirmAction = Boolean(options?.isConfirm);
      const text = String(rawText ?? "").trim();
      if (!text || busy || (isConfirmAction && placingRef.current)) return;
      stopSpeaking();

      const assistantId = nextId("a");
      const now = Date.now();
      const expectsCards = source === "user" && isSearchTurnPrompt(text);
      const assistantMsg = {
        id: assistantId,
        role: "assistant",
        text: "",
        ts: now,
        streaming: true,
        expectsCards,
        trace: [],
      };

      if (source === "action") {
        const prefix = actionLabel ? [{ id: nextId("act"), role: "action", label: actionLabel, ts: now }] : [];
        setMessages((prev) => [...prev, ...prefix, assistantMsg]);
      } else {
        const userMsg = { id: nextId("u"), role: "user", text, ts: now };
        setMessages((prev) => [...prev, userMsg, assistantMsg]);
      }
      setTrace([]);
      if (source !== "action") setInput("");
      setBusy(true);
      if (isConfirmAction) {
        placingRef.current = true;
        setPlacing(true);
      }
      setNotice("");
      if (source !== "action" && textareaRef.current) textareaRef.current.style.height = "auto";
      // A non-affirmative reply or explicit action abandons any pending confirmation.
      setConfirmation((prev) => (prev && !AFFIRMATIVE_RE.test(text) ? null : prev));

      let fullText = "";
      const patchAssistant = (patch) =>
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, ...(typeof patch === "function" ? patch(m) : patch) } : m))
        );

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
            messageId: assistantId,
            name: data?.name || "tool",
            arguments: data?.arguments || {},
            step: data?.step,
            running: true,
          };
          patchAssistant((m) => ({ trace: [...(m.trace || []), item] }));
          setTrace((prev) => [...prev.filter((t) => t.id !== item.id), item]);
        } else if (event === "tool_result") {
          const merge = (t) =>
            t.id === data?.id && (!t.messageId || t.messageId === assistantId)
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
          if (data) {
            setRailTab("order");
            setRailOpen(true);
          }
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
        await streamChat({ message: text, sessionId, source, onEvent });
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
          retryText: source === "user" ? text : undefined,
        }));
        setNotice(msg);
      } finally {
        setBusy(false);
        if (isConfirmAction) {
          placingRef.current = false;
          setPlacing(false);
        }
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
              return prev;
            });
          }
        } catch {
          /* ignore */
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, sessionId, speak, stopSpeaking]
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

  // Add a dish straight from a results card using the same guarded cart endpoint.
  const handleAddDish = (dish) =>
    mutateCart(async () => {
      const dishId = dish?.id || dish?.dish_id;
      if (!dishId) return;
      const body = {
        dish_id: dishId,
        quantity: 1,
        confirmed_high_value: Boolean(cart?.requires_extra_confirmation),
      };
      if (dish?.name) body.expected_dish_name = dish.name;
      if (dish?.restaurant_id) body.expected_restaurant_id = dish.restaurant_id;
      await api("/api/cart/items", { method: "POST", body });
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
      setSpeaking(false);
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
      if (!trimmed && !interimText.trim()) return;
      const quickReply = /^(yes|no|yeah|yep|cancel|confirm)$/i.test(trimmed.replace(/[.,!?]+$/g, ""));
      // Only send automatically once we have finalized text; if only interim text arrived,
      // wait longer before settling so mid-sentence pauses never send prematurely.
      const delay = !trimmed ? 2200 : quickReply ? 700 : 1400;
      silenceTimerRef.current = setTimeout(() => {
        silenceTimerRef.current = null;
        if (voiceBufferRef.current.trim()) finishVoiceTurn();
      }, delay);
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
    voiceStartRef.current = Date.now();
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
    const next = !tts;
    setTts(next);
    try {
      localStorage.setItem(TTS_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
    if (!next) stopSpeaking();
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
        stopSpeaking();
        setConfirmation(null);
        setSessionId(null);
        setMessages([]);
        setTrace([]);
        setOrder(null);
        setProfileOpen(false);
        setRailTab("cart");
        setRailOpen(false);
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
    const chips = [DIET_LABELS[user.diet] || user.diet || "Any diet"];
    (user.allergens || []).forEach((a) => chips.push(`No ${(ALLERGEN_LABELS[a] || a).toLowerCase()}`));
    if (user.budget) chips.push(inr(user.budget));
    return chips.filter(Boolean);
  }, [user]);

  if (booting) {
    return (
      <div className="boot-screen">
        <Logo />
        <div className="boot-dots" aria-hidden="true">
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
  const lastTracedMessage = [...messages]
    .reverse()
    .find((m) => m.role === "assistant" && !m.streaming && Array.isArray(m.trace) && m.trace.length > 0);
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const noticeIsError = /error|failed|could not|denied|isn't supported|not supported|can't/i.test(notice);
  const firstName = String(user.name || "there").split(" ")[0];
  const displayName = String(user.name || "Guest");
  const orderStatus = String(order?.status || "").toUpperCase();
  const activeOrder = Boolean(order) && ACTIVE_STATUSES.includes(orderStatus);
  const cartHasItems = (cart?.items || []).length > 0;

  let quickChips = [];
  if (!confirmation) {
    if (cartHasItems) {
      quickChips = [{ key: "preview", label: "Preview order", action: "preview" }];
    } else if (activeOrder) {
      quickChips = [{ key: "track", label: "Track order", action: "track" }];
    }
  }

  const runPreviewAction = () => sendMessage("preview my order", { source: "action", actionLabel: "Order preview requested" });
  const runClearAction = () => sendMessage("clear cart", { source: "action", actionLabel: "Cart cleared" });
  const runConfirmAction = () => sendMessage("yes", { source: "action", actionLabel: "Order confirmed", isConfirm: true });
  const runEditAction = () => sendMessage("no", { source: "action", actionLabel: "Editing cart" });
  const runTrackAction = () => {
    openRailTab("order");
    sendMessage("track my order", { source: "action", actionLabel: "Tracking order" });
  };

  const handleQuickChip = (chip) => {
    if (chip.action === "preview") runPreviewAction();
    else if (chip.action === "track") runTrackAction();
  };

  const handleMicButton = () => {
    if (speaking && !listening) {
      stopSpeaking();
      return;
    }
    toggleVoice();
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-left">
            <Logo small />
          </div>
          <div className="topbar-right">
            <button
              type="button"
              className="city-selector"
              onClick={() => setProfileOpen(true)}
              title="Change city in your profile"
              aria-label={`City: ${user.city}. Change city`}
            >
              <Icon name="pin" size={14} />
              <span>{user.city}</span>
              <Icon name="chevronDown" size={13} />
            </button>
            <button
              type="button"
              className={`icon-toggle tts-toggle ${tts ? "on" : ""}`}
              onClick={toggleTts}
              title={tts ? "Voice replies on" : "Read replies aloud"}
              aria-pressed={tts}
              aria-label={tts ? "Voice replies on" : "Voice replies off"}
            >
              <Icon name={tts ? "volumeOn" : "volumeOff"} size={17} />
              <span className="hide-sm">{tts ? "Voice on" : "Voice"}</span>
            </button>
            <button
              type="button"
              className="profile-btn"
              onClick={() => setProfileOpen(true)}
              title="Edit profile"
              aria-label={`Profile: ${displayName}`}
            >
              <span className="avatar" aria-hidden="true">
                {(displayName || "G").slice(0, 1).toUpperCase()}
              </span>
              <span className="hide-sm profile-btn-name">{displayName}</span>
            </button>
            <button
              type="button"
              className="icon-btn new-chat-btn"
              onClick={newChat}
              disabled={busy}
              title="New chat"
              aria-label="New chat"
            >
              <Icon name="compose" size={17} />
              <span className="hide-sm">New chat</span>
            </button>
            <button type="button" className="icon-btn logout-btn" onClick={logout} title="Log out" aria-label="Log out">
              <Icon name="logout" size={17} />
              <span className="hide-sm">Log out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="workspace">
        <section ref={chatPanelRef} className="chat-panel" aria-label="Chat">
          <div className="chat-scroll" ref={chatScrollRef}>
            <div className={`chat-inner ${messages.length === 0 ? "is-empty" : ""}`}>
              <div className="profile-chips" role="group" aria-label="Your food profile">
                {profileChips.map((chip, i) => (
                  <button
                    key={`${chip}-${i}`}
                    type="button"
                    className="profile-chip"
                    onClick={() => setProfileOpen(true)}
                    title="Edit your food profile"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              {messages.length === 0 ? (
                <ChatEmpty firstName={firstName} suggestions={SUGGESTIONS} busy={busy} onPick={sendMessage} />
              ) : (
                <div className="messages">
                  {messages.map((m) => (
                    <MessageBubble
                      key={m.id}
                      message={m}
                      cart={cart}
                      busy={cartIsBusy}
                      user={user}
                      onAddDish={handleAddDish}
                      onChangeQty={handleQty}
                      onRetry={sendMessage}
                    />
                  ))}
                  {confirmation && (
                    <ConfirmationCard
                      ref={confirmCardRef}
                      confirmation={confirmation}
                      busy={cartIsBusy}
                      placing={placing}
                      user={user}
                      onConfirm={runConfirmAction}
                      onDecline={runEditAction}
                    />
                  )}
                </div>
              )}
            </div>
          </div>

          <div ref={composerDockRef} className="composer-dock">
            <div className="composer-inner">
              {notice && (
                <div className={`notice ${noticeIsError ? "notice-danger" : ""}`} role={noticeIsError ? "alert" : "status"}>
                  <span className="notice-text">{notice}</span>
                  {noticeIsError && lastUser?.text && !busy && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm notice-retry"
                      onClick={() => sendMessage(lastUser.text)}
                    >
                      Retry
                    </button>
                  )}
                  <button type="button" className="icon-btn-sm" onClick={() => setNotice("")} aria-label="Dismiss notice">
                    <Icon name="close" size={14} />
                  </button>
                </div>
              )}

              {quickChips.length > 0 && (
                <div className="mobile-context-chips" role="group" aria-label="Contextual actions">
                  {quickChips.map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      className={`quick-chip ${chip.primary ? "primary" : ""}`}
                      onClick={() => handleQuickChip(chip)}
                      disabled={busy}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              )}

              {listening && (
                <div className="voice-hint" role="status" aria-live="polite">
                  <span className="voice-pulse" aria-hidden="true" />
                  <span className="voice-hint-text">Listening… pause to send, tap mic to send now</span>
                  <span className="voice-waveform" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="voice-timer" aria-hidden="true">
                    {formatElapsed(voiceSeconds)}
                  </span>
                </div>
              )}

              <form
                className={`composer ${listening ? "is-listening" : ""} ${speaking && !listening ? "is-speaking" : ""}`}
                onSubmit={(e) => {
                  e.preventDefault();
                  sendMessage(input);
                }}
              >
                <button
                  type="button"
                  className={`mic-btn ${listening ? "on" : ""} ${speaking && !listening ? "speaking" : ""}`}
                  onClick={handleMicButton}
                  title={
                    speaking && !listening
                      ? "Stop speaking"
                      : voiceSupported
                        ? listening
                          ? "Stop listening and send"
                          : "Speak to Genie"
                        : "Voice input not supported in this browser"
                  }
                  aria-label={
                    speaking && !listening
                      ? "Stop speaking"
                      : listening
                        ? "Stop voice input and send"
                        : "Start voice input"
                  }
                  aria-pressed={listening}
                >
                  {listening && <span className="mic-ring" aria-hidden="true" />}
                  <Icon name={listening || speaking ? "stop" : "mic"} size={18} />
                </button>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    const el = e.target;
                    el.style.height = "auto";
                    el.style.height = `${Math.max(42, Math.min(el.scrollHeight, 140))}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      sendMessage(input);
                    }
                  }}
                  placeholder="Ask Twiggy anything…"
                  aria-label="Message Twiggy Genie"
                  maxLength={2000}
                />
                <button type="submit" className="send-btn" disabled={busy || !input.trim()} aria-label="Send message" title="Send">
                  {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="send" size={17} />}
                </button>
              </form>
            </div>
          </div>
        </section>

        <OrderRail
          tab={railTab}
          onTab={setRailTab}
          onOpenTab={openRailTab}
          open={railOpen}
          onOpenChange={handleRailOpen}
          cart={cart}
          order={order}
          lastTracedMessage={lastTracedMessage}
          busy={cartIsBusy}
          user={user}
          onPreview={runPreviewAction}
          onClear={runClearAction}
          onChangeQty={handleQty}
          onRemove={handleRemove}
          onRefreshOrder={refreshOrder}
          onCancelOrder={handleCancelOrder}
        />
      </main>

      {profileOpen && (
        <ProfileModal
          user={user}
          meta={meta}
          saving={savingProfile}
          onClose={() => setProfileOpen(false)}
          onSave={saveProfile}
          onLogout={logout}
        />
      )}
    </div>
  );
}
