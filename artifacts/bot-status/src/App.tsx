import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AudioLines,
  CheckCircle2,
  Clock3,
  CreditCard,
  History,
  KeyRound,
  Layers3,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  WalletCards,
  XCircle,
  Terminal,
  Cpu,
  Database
} from "lucide-react";

type View = "operation" | "batch" | "history";
type OperationMode = "saldo" | "clave_saldo";
const ROBOT_IMAGE_URL = `${import.meta.env.BASE_URL}saldosb-robot.jpg`;

interface WebUser {
  userId: string;
  username: string | null;
  label: string | null;
  credits: number;
  isAdmin: boolean;
}

interface WebCall {
  id: number;
  type: string;
  status: string;
  cardLast4: string | null;
  createdAt: string;
  phase: string | null;
  result: string | null;
  failReason: string | null;
  recordingAvailable: boolean;
  recordingUrl: string | null;
  durationSeconds: number | null;
}

interface Notice {
  kind: "success" | "error" | "info";
  text: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    ...init,
  });
  const payload = await response.json().catch(() => ({})) as { error?: string } & T;
  if (!response.ok) throw new Error(payload.error || "No se pudo completar la operación.");
  return payload;
}

function requestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

function callTypeLabel(type: string): string {
  return type === "clave" ? "Clave + saldo" : "Consulta de saldo";
}

function statusLabel(call: WebCall): string {
  if (call.failReason === "balance_not_recognized") return "Sin saldo reconocido";
  if (call.status === "processing") return "En proceso";
  if (call.status === "completed") return call.type === "clave" ? "Clave completada" : "Completada";
  if (call.status === "failed" || call.status === "error") return "No completada";
  if (["busy", "no-answer", "canceled"].includes(call.status)) return "Sin conexión";
  return call.status;
}

function statusTone(call: WebCall): "pending" | "success" | "danger" {
  if (call.failReason === "balance_not_recognized") return "danger";
  if (call.status === "processing") return "pending";
  if (call.status === "completed") return "success";
  return "danger";
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function maskCard(call: WebCall): string {
  return call.cardLast4 ? `•••• ${call.cardLast4}` : "Tarjeta protegida";
}

function failureMessage(reason: string): string {
  if (reason === "balance_not_recognized") {
    return "La llamada terminó, pero no se pudo reconocer el saldo. Revisá el audio si está disponible o intentá nuevamente.";
  }
  return reason.replace(/_/g, " ");
}

const CallRow = ({ call }: { call: WebCall }) => {
  const tone = statusTone(call);
  
  const borderMap = {
    pending: 'border-yellow-500/30 bg-gradient-to-r from-yellow-500/10 to-transparent',
    success: 'border-cyan-500/30 bg-gradient-to-r from-cyan-500/10 to-transparent',
    danger: 'border-rose-500/30 bg-gradient-to-r from-rose-500/10 to-transparent'
  };

  const iconMap = {
    pending: <Clock3 size={18} className="text-yellow-400 animate-pulse shrink-0" />,
    success: <CheckCircle2 size={18} className="text-cyan-400 shrink-0" />,
    danger: <XCircle size={18} className="text-rose-400 shrink-0" />
  };

  return (
    <div className={`p-4 rounded-2xl border ${borderMap[tone]} backdrop-blur-sm relative overflow-hidden group transition-all`}>
      <div className="flex justify-between items-start mb-3 gap-4">
        <div className="flex items-center gap-2">
          {iconMap[tone]}
          <span className="font-bold text-white text-sm tracking-tight">{callTypeLabel(call.type)}</span>
        </div>
        <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider shrink-0">{formatDate(call.createdAt)}</span>
      </div>
      
      <div className="flex items-center gap-2 text-slate-300 text-sm font-mono mb-3 bg-[#030712]/50 w-max px-3 py-1.5 rounded-lg border border-white/5">
        <CreditCard size={14} className="text-slate-500 shrink-0" />
        {maskCard(call)}
      </div>

      <div className="text-sm">
        {call.result ? (
          <div className="text-cyan-200 font-mono text-xs leading-relaxed bg-[#030712] p-3 rounded-xl border border-cyan-500/20 shadow-inner">
            {call.result}
          </div>
        ) : call.failReason ? (
          <div className="text-rose-300 font-mono text-xs bg-[#030712] p-3 rounded-xl border border-rose-500/20 shadow-inner">
             {failureMessage(call.failReason)}
          </div>
        ) : call.status === "processing" ? (
          <div className="text-yellow-300 font-mono text-xs bg-[#030712] p-3 rounded-xl border border-yellow-500/20 shadow-inner flex items-center gap-2">
             <Activity size={14} className="animate-pulse shrink-0" />
             {call.phase ? `FASE: ${call.phase}` : "ESTABLECIENDO CONEXIÓN"}
          </div>
        ) : (
          <div className="text-slate-400 font-mono text-xs bg-[#030712] p-3 rounded-xl border border-white/5">{statusLabel(call)}</div>
        )}
      </div>

      {call.recordingAvailable && call.recordingUrl && (
        <details className="mt-3 group/details bg-[#030712] rounded-xl border border-white/5 overflow-hidden">
          <summary className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer flex items-center gap-2 select-none font-medium p-3 bg-white/5 transition-colors">
             <AudioLines size={14} className="shrink-0" /> Reproducir Interceptación de Audio
          </summary>
          <div className="p-3 bg-[#030712]">
            <audio controls preload="none" src={call.recordingUrl} className="w-full h-8 opacity-80 hover:opacity-100 transition-opacity outline-none rounded" />
          </div>
        </details>
      )}
    </div>
  );
};

export default function App() {
  const [user, setUser] = useState<WebUser | null>(null);
  const [calls, setCalls] = useState<WebCall[]>([]);
  const [view, setView] = useState<View>("operation");
  const [mode, setMode] = useState<OperationMode>("saldo");
  const [batchMode, setBatchMode] = useState<OperationMode>("saldo");
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [loginState, setLoginState] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [loadingCalls, setLoadingCalls] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [card, setCard] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [rfc, setRfc] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [batchText, setBatchText] = useState("");
  const loginButton = useRef<HTMLDivElement>(null);
  
  const isTemporaryPreview = typeof window !== "undefined" && (
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "localhost" ||
    window.location.hostname.endsWith(".replit.dev")
  );

  const refreshCalls = useCallback(async () => {
    try {
      setLoadingCalls(true);
      const data = await request<{ calls: WebCall[] }>("/api/web/calls?limit=30");
      setCalls(data.calls);
    } catch (error) {
      if (error instanceof Error && /Sesión no válida/.test(error.message)) {
        setUser(null);
      }
    } finally {
      setLoadingCalls(false);
    }
  }, []);

  const bootstrap = useCallback(async () => {
    setLoadingSession(true);
    try {
      const profile = await request<WebUser>("/api/web/me");
      setUser(profile);
      await refreshCalls();
    } catch {
      setUser(null);
      try {
        const config = await request<{ botUsername: string; state: string }>("/api/web/auth/config");
        setBotUsername(config.botUsername);
        setLoginState(config.state);
      } catch (error) {
        setNotice({
          kind: "error",
          text: error instanceof Error ? error.message : "No se pudo preparar el acceso web.",
        });
      }
    } finally {
      setLoadingSession(false);
    }
  }, [refreshCalls]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth_error");
    if (authError === "unauthorized") {
      setNotice({
        kind: "error",
        text: "Tu cuenta de Telegram no está autorizada. Pedí al administrador que te agregue desde Telegram.",
      });
    } else if (authError === "invalid") {
      setNotice({ kind: "error", text: "No se pudo validar tu inicio de sesión con Telegram." });
    } else if (params.get("auth") === "ok") {
      setNotice({ kind: "success", text: "Sesión iniciada correctamente." });
    }
    if (params.size > 0) window.history.replaceState({}, "", window.location.pathname);
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (user || isTemporaryPreview || !botUsername || !loginState || !loginButton.current) return;
    const container = loginButton.current;
    container.replaceChildren();
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.setAttribute("data-telegram-login", botUsername);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-radius", "12");
    script.setAttribute("data-request-access", "write");
    script.setAttribute(
      "data-auth-url",
      `${window.location.origin}/api/web/auth/telegram?state=${encodeURIComponent(loginState)}`,
    );
    container.appendChild(script);
  }, [botUsername, isTemporaryPreview, loginState, user]);

  const activeCalls = useMemo(
    () => calls.filter((call) => call.status === "processing"),
    [calls],
  );

  useEffect(() => {
    if (!user) return;
    const delay = activeCalls.length > 0 ? 5000 : 15000;
    const timer = window.setInterval(() => void refreshCalls(), delay);
    return () => window.clearInterval(timer);
  }, [user, activeCalls.length, refreshCalls]);

  const submitOperation = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setNotice(null);
    try {
      const endpoint = mode === "saldo" ? "/api/web/calls/saldo" : "/api/web/calls/clave-saldo";
      const body = mode === "saldo"
        ? { card, requestId: requestId() }
        : { card, expiry, cvv, rfc, postalCode, requestId: requestId() };
      const result = await request<{ call: WebCall; credits: number }>(endpoint, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setUser((current) => current ? { ...current, credits: result.credits } : current);
      setCalls((current) => [result.call, ...current.filter((item) => item.id !== result.call.id)]);
      setNotice({
        kind: "success",
        text: mode === "saldo"
          ? "Consulta iniciada. El resultado aparecerá aquí en cuanto termine."
          : "Generación de clave iniciada. La consulta de saldo continuará automáticamente.",
      });
      setCard("");
      setExpiry("");
      setCvv("");
      setRfc("");
      setPostalCode("");
      setView("history");
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "No se pudo iniciar la operación." });
    } finally {
      setSubmitting(false);
    }
  };

  const submitBatch = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setNotice(null);
    try {
      const result = await request<{
        calls: WebCall[];
        skipped: Array<{ line: number; cardLast4: string | null; reason: string }>;
        credits: number;
      }>("/api/web/calls/batch", {
        method: "POST",
        body: JSON.stringify({
          mode: batchMode,
          text: batchText,
          requestId: requestId(),
        }),
      });
      setUser((current) => current ? { ...current, credits: result.credits } : current);
      setCalls((current) => [
        ...result.calls,
        ...current.filter((item) => !result.calls.some((started) => started.id === item.id)),
      ]);
      setBatchText("");
      setNotice({
        kind: result.skipped.length > 0 ? "info" : "success",
        text: result.skipped.length > 0
          ? `${result.calls.length} operaciones iniciadas. ${result.skipped.length} línea(s) se omitieron.`
          : `${result.calls.length} operaciones iniciadas correctamente.`,
      });
      setView("history");
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "No se pudo iniciar el lote." });
    } finally {
      setSubmitting(false);
    }
  };

  const logout = async () => {
    await fetch("/api/web/auth/logout", { method: "POST", credentials: "include" });
    setUser(null);
    setCalls([]);
    setBotUsername(null);
    setLoginState(null);
    setNotice({ kind: "info", text: "Sesión cerrada." });
    try {
      const config = await request<{ botUsername: string; state: string }>("/api/web/auth/config");
      setBotUsername(config.botUsername);
      setLoginState(config.state);
    } catch {
      // Ignore
    }
  };

  if (loadingSession) {
    return (
      <main className="min-h-screen bg-[#030712] flex flex-col items-center justify-center text-slate-300">
         <div className="relative w-24 h-24 mb-8">
           <div className="absolute inset-0 border-t-2 border-cyan-400 rounded-full animate-spin"></div>
           <div className="absolute inset-2 border-r-2 border-rose-400 rounded-full animate-[spin_1.5s_linear_reverse_infinite]"></div>
           <div className="absolute inset-4 border-b-2 border-blue-400 rounded-full animate-[spin_2s_linear_infinite]"></div>
           <Cpu className="absolute inset-0 m-auto text-cyan-500 animate-pulse" size={28} />
         </div>
         <p className="text-sm uppercase tracking-widest text-cyan-400 font-bold animate-pulse">Iniciando sistema...</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="min-h-screen bg-[#030712] flex flex-col items-center justify-center relative overflow-hidden text-slate-200 font-sans">
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-cyan-600/20 rounded-full blur-[120px] mix-blend-screen pointer-events-none animate-glow-pulse"></div>
        <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-rose-600/20 rounded-full blur-[120px] mix-blend-screen pointer-events-none animate-glow-pulse" style={{ animationDelay: '2s' }}></div>

        <div className="relative z-10 w-full max-w-md px-6">
          <div className="bg-white/5 backdrop-blur-2xl border border-white/10 rounded-[2rem] p-8 pb-10 shadow-[0_0_50px_rgba(0,0,0,0.5)] flex flex-col items-center text-center">
            
            <div className="w-36 h-36 rounded-[2rem] overflow-hidden border-4 border-cyan-500/30 shadow-[0_0_40px_rgba(0,240,255,0.4)] mb-8 relative -mt-20">
              <img src={ROBOT_IMAGE_URL} className="w-full h-full object-cover object-center scale-[1.35] translate-y-[2%]" alt="Robot de SaldosB" />
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs font-bold text-cyan-400 tracking-widest uppercase mb-4">
              <ShieldCheck size={14} /> Portal Seguro
            </div>

            <h1 className="text-4xl font-extrabold text-white mb-3 tracking-tight">SaldosB</h1>
            <p className="text-slate-400 text-sm mb-8 leading-relaxed">
              Sistema operativo de alto rendimiento. Acceso cifrado mediante Telegram.
            </p>

            {notice && (
              <div className={`w-full p-4 rounded-xl mb-6 text-sm text-left border ${
                notice.kind === 'error' ? 'bg-rose-500/10 border-rose-500/20 text-rose-200' :
                notice.kind === 'success' ? 'bg-cyan-500/10 border-cyan-500/20 text-cyan-200' :
                'bg-blue-500/10 border-blue-500/20 text-blue-200'
              }`}>
                {notice.text}
              </div>
            )}

            {isTemporaryPreview ? (
              <div className="w-full p-4 rounded-xl bg-white/5 border border-white/10 text-slate-300 text-sm flex items-start gap-3 text-left">
                <TriangleAlert className="text-yellow-500 shrink-0 mt-0.5" size={18} />
                <span>El botón de Telegram Login se habilitará en el dominio publicado después de registrarlo en BotFather.</span>
              </div>
            ) : (
              <div className="min-h-[48px] w-full flex justify-center telegram-login-container" ref={loginButton}></div>
            )}
            
            {!isTemporaryPreview && !botUsername && (
               <p className="text-slate-500 text-xs mt-6 animate-pulse">Estableciendo conexión segura con Telegram...</p>
            )}
          </div>
          
          <p className="text-center text-slate-600 text-xs mt-8">
            SaldosB © {new Date().getFullYear()} · Conexión Segura
          </p>
        </div>
      </main>
    );
  }

  const displayName = user.username ? `@${user.username}` : user.label || "Usuario autorizado";

  return (
    <div className="min-h-screen bg-[#030712] text-slate-200 font-sans selection:bg-cyan-500/30">
      
      <header className="fixed top-4 inset-x-0 z-50 px-4 pointer-events-none">
        <div className="max-w-7xl mx-auto flex justify-between items-center bg-[#0a1122]/80 backdrop-blur-xl border border-white/10 rounded-2xl p-2 sm:p-3 shadow-[0_8px_30px_rgba(0,0,0,0.5)] pointer-events-auto">
          
          <div className="flex items-center gap-3 pl-1 sm:pl-2">
             <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full overflow-hidden border border-cyan-500/40 shrink-0 shadow-[0_0_15px_rgba(0,240,255,0.2)]">
               <img src={ROBOT_IMAGE_URL} alt="Robot de SaldosB" className="w-full h-full object-cover scale-[1.3] translate-y-[2%]" />
             </div>
             <div className="hidden md:block text-white font-extrabold text-lg tracking-tight">SaldosB</div>
          </div>
          
          <div className="flex items-center gap-1 sm:gap-2 bg-[#030712] p-1 rounded-xl border border-white/5 overflow-x-auto no-scrollbar mx-2">
             <button className={`whitespace-nowrap px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-all ${view === 'operation' ? 'bg-cyan-500/20 text-cyan-300 shadow-[0_0_10px_rgba(0,240,255,0.1)]' : 'text-slate-400 hover:text-slate-200'}`} onClick={() => setView('operation')}>
               <Sparkles size={16} className="inline sm:mr-1.5"/> <span className="hidden sm:inline">Operación</span>
             </button>
             <button className={`whitespace-nowrap px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-all ${view === 'batch' ? 'bg-cyan-500/20 text-cyan-300 shadow-[0_0_10px_rgba(0,240,255,0.1)]' : 'text-slate-400 hover:text-slate-200'}`} onClick={() => setView('batch')}>
               <Layers3 size={16} className="inline sm:mr-1.5"/> <span className="hidden sm:inline">Lote</span>
             </button>
             <button className={`whitespace-nowrap px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-all ${view === 'history' ? 'bg-cyan-500/20 text-cyan-300 shadow-[0_0_10px_rgba(0,240,255,0.1)]' : 'text-slate-400 hover:text-slate-200'}`} onClick={() => setView('history')}>
               <History size={16} className="inline sm:mr-1.5"/> <span className="hidden sm:inline">Historial</span>
             </button>
          </div>

          <div className="flex items-center gap-2 sm:gap-4 pr-1 sm:pr-2">
            <div className="hidden lg:flex flex-col items-end mr-2">
              <span className="text-[10px] uppercase tracking-wider text-slate-500">Créditos</span>
              <span className="text-sm font-mono text-cyan-400 font-bold">{user.isAdmin ? "ILIMITADO" : user.credits.toFixed(2)}</span>
            </div>
            <button className="p-2 sm:p-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 transition-colors border border-white/5 group" onClick={() => void refreshCalls()} title="Actualizar">
              <RefreshCw size={18} className={loadingCalls ? "animate-spin text-cyan-400" : "group-hover:text-cyan-400 transition-colors"} />
            </button>
            <button className="p-2 sm:p-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 transition-colors border border-rose-500/20" onClick={() => void logout()} title="Cerrar sesión">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>

      <main className="pt-28 pb-12 px-4 max-w-7xl mx-auto flex flex-col lg:flex-row gap-8">
        
        <div className="w-full lg:w-[60%] xl:w-[65%] flex flex-col gap-6">
          
          <div className="relative overflow-hidden rounded-[2rem] bg-[#0a1122] border border-white/10 p-6 sm:p-8 flex items-center gap-4 sm:gap-6 shadow-2xl shadow-black/50">
            <div className="absolute inset-0 bg-gradient-to-br from-cyan-900/30 to-blue-900/10 pointer-events-none"></div>
            <div
              className="absolute inset-0 bg-cover bg-center opacity-[0.03] mix-blend-screen pointer-events-none"
              style={{ backgroundImage: `url("${ROBOT_IMAGE_URL}")` }}
            />
            
            <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden border border-cyan-500/30 shadow-[0_0_20px_rgba(0,240,255,0.2)] shrink-0 z-10 relative hidden sm:block">
              <img src={ROBOT_IMAGE_URL} className="w-full h-full object-cover scale-[1.3] translate-y-[2%]" alt="Robot de SaldosB" />
            </div>
            
            <div className="z-10 flex-1">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight mb-1">
                Sistemas <span className="text-cyan-400">En Línea</span>
              </h1>
              <p className="text-slate-400 text-sm">Operador: <span className="text-slate-200 font-mono bg-white/5 px-2 py-0.5 rounded-md border border-white/10">{displayName}</span></p>
            </div>
            
            <div className="z-10 text-right bg-black/40 px-3 py-2 sm:px-4 sm:py-3 rounded-xl border border-white/5 shrink-0">
              <div className="text-[10px] text-slate-500 uppercase tracking-widest mb-0.5 sm:mb-1">Créditos</div>
              <div className="text-lg sm:text-xl font-mono font-bold text-white leading-none">{user.isAdmin ? "∞" : user.credits.toFixed(2)}</div>
            </div>
          </div>

          {notice && (
            <div className={`p-4 sm:p-5 rounded-2xl border backdrop-blur-md flex items-start gap-3 shadow-lg ${
              notice.kind === 'error' ? 'bg-rose-950/40 border-rose-500/30 text-rose-200' :
              notice.kind === 'success' ? 'bg-cyan-950/40 border-cyan-500/30 text-cyan-200' :
              'bg-blue-950/40 border-blue-500/30 text-blue-200'
            }`}>
               {notice.kind === 'error' ? <TriangleAlert size={20} className="shrink-0 mt-0.5 text-rose-400" /> : <CheckCircle2 size={20} className="shrink-0 mt-0.5 text-cyan-400" />}
               <p className="text-sm font-medium leading-relaxed">{notice.text}</p>
            </div>
          )}

          {view === 'operation' && (
            <div className="bg-[#0a1122]/60 backdrop-blur-xl border border-white/5 rounded-[2rem] p-6 sm:p-8 shadow-2xl shadow-black/50">
              <h2 className="text-xl font-bold text-white mb-6 flex items-center gap-2">
                <Terminal size={20} className="text-cyan-400" />
                Terminal de Operación
              </h2>
              
              <div className="grid grid-cols-2 gap-3 sm:gap-4 mb-8">
                <button 
                  type="button"
                  className={`p-4 sm:p-5 rounded-2xl border transition-all duration-300 text-left relative overflow-hidden group ${
                    mode === 'saldo' 
                      ? 'bg-cyan-500/10 border-cyan-500/50 shadow-[0_0_20px_rgba(0,240,255,0.1)]' 
                      : 'bg-[#030712] border-white/5 hover:border-white/10'
                  }`}
                  onClick={() => setMode('saldo')}
                >
                  <WalletCards className={mode === 'saldo' ? 'text-cyan-400' : 'text-slate-500'} size={24} />
                  <h3 className={`font-semibold mt-4 text-sm sm:text-base ${mode === 'saldo' ? 'text-cyan-100' : 'text-slate-300'}`}>Solo Saldo</h3>
                  <p className="text-slate-500 text-[10px] sm:text-xs mt-1 font-mono">{SALDO_COST_LABEL}</p>
                  {mode === 'saldo' && <div className="absolute inset-0 bg-gradient-to-tr from-cyan-500/10 to-transparent pointer-events-none" />}
                </button>
                
                <button 
                  type="button"
                  className={`p-4 sm:p-5 rounded-2xl border transition-all duration-300 text-left relative overflow-hidden group ${
                    mode === 'clave_saldo' 
                      ? 'bg-rose-500/10 border-rose-500/50 shadow-[0_0_20px_rgba(255,46,84,0.1)]' 
                      : 'bg-[#030712] border-white/5 hover:border-white/10'
                  }`}
                  onClick={() => setMode('clave_saldo')}
                >
                  <KeyRound className={mode === 'clave_saldo' ? 'text-rose-400' : 'text-slate-500'} size={24} />
                  <h3 className={`font-semibold mt-4 text-sm sm:text-base ${mode === 'clave_saldo' ? 'text-rose-100' : 'text-slate-300'}`}>Clave + Saldo</h3>
                  <p className="text-slate-500 text-[10px] sm:text-xs mt-1 font-mono">{COMBO_COST_LABEL}</p>
                  {mode === 'clave_saldo' && <div className="absolute inset-0 bg-gradient-to-tr from-rose-500/10 to-transparent pointer-events-none" />}
                </button>
              </div>

              <form onSubmit={submitOperation} className="space-y-6">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">Número de Tarjeta</label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                      <CreditCard className="h-5 w-5 text-slate-600" />
                    </div>
                    <input
                      inputMode="numeric"
                      autoComplete="cc-number"
                      placeholder="0000 0000 0000 0000"
                      value={card}
                      maxLength={19}
                      onChange={(event) => setCard(event.target.value)}
                      required
                      className="w-full bg-[#030712] border border-white/10 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 rounded-xl py-4 pl-12 pr-4 text-white font-mono text-lg transition-all outline-none placeholder:text-slate-700 shadow-inner"
                    />
                  </div>
                </div>

                {mode === 'clave_saldo' && (
                  <div className="space-y-6 animate-in fade-in slide-in-from-top-4 duration-300">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">Vencimiento</label>
                        <input 
                          inputMode="numeric" autoComplete="cc-exp" placeholder="MM/AA" 
                          value={expiry} maxLength={7} onChange={(event) => setExpiry(event.target.value)} required 
                          className="w-full bg-[#030712] border border-white/10 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 rounded-xl py-4 px-4 text-white font-mono text-lg transition-all outline-none placeholder:text-slate-700 shadow-inner text-center"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">CVV</label>
                        <input 
                          inputMode="numeric" autoComplete="cc-csc" placeholder="000" 
                          value={cvv} maxLength={3} onChange={(event) => setCvv(event.target.value)} required 
                          className="w-full bg-[#030712] border border-white/10 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 rounded-xl py-4 px-4 text-white font-mono text-lg transition-all outline-none placeholder:text-slate-700 shadow-inner text-center"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">RFC o CURP</label>
                        <input 
                          placeholder="REGL551229U13" value={rfc} onChange={(event) => setRfc(event.target.value.toUpperCase())} required 
                          className="w-full bg-[#030712] border border-white/10 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 rounded-xl py-4 px-4 text-white font-mono text-base transition-all outline-none placeholder:text-slate-700 shadow-inner"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase tracking-widest text-slate-400 mb-2">Código Postal <span className="text-slate-600 font-normal normal-case ml-1">(Opcional)</span></label>
                        <input 
                          inputMode="numeric" placeholder="86250" value={postalCode} maxLength={5} onChange={(event) => setPostalCode(event.target.value)} 
                          className="w-full bg-[#030712] border border-white/10 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 rounded-xl py-4 px-4 text-white font-mono text-base transition-all outline-none placeholder:text-slate-700 shadow-inner"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-2">
                  <button disabled={submitting} className={`w-full py-4 sm:py-5 rounded-xl font-bold text-base sm:text-lg text-white shadow-lg transition-all flex justify-center items-center gap-3 relative overflow-hidden group ${
                    mode === 'saldo' 
                      ? 'bg-gradient-to-r from-cyan-600 to-blue-700 hover:from-cyan-500 hover:to-blue-600 shadow-[0_0_20px_rgba(0,240,255,0.2)] hover:shadow-[0_0_30px_rgba(0,240,255,0.4)]'
                      : 'bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-500 hover:to-red-600 shadow-[0_0_20px_rgba(255,46,84,0.2)] hover:shadow-[0_0_30px_rgba(255,46,84,0.4)]'
                  }`}>
                    <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300 ease-out"></div>
                    {submitting ? <RefreshCw size={22} className="animate-spin relative z-10" /> : <Activity size={22} className="relative z-10" />}
                    <span className="relative z-10">{submitting ? "Transmitiendo Datos…" : mode === "saldo" ? "Iniciar Consulta" : "Generar Clave e Iniciar"}</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {view === 'batch' && (
            <div className="bg-[#0a1122]/60 backdrop-blur-xl border border-white/5 rounded-[2rem] p-6 sm:p-8 shadow-2xl shadow-black/50">
              <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
                <Database size={20} className="text-cyan-400" />
                Procesamiento por Lotes
              </h2>
              <p className="text-slate-400 text-sm mb-8 leading-relaxed">Procesa hasta 25 tarjetas en paralelo. Las tarjetas bloqueadas se excluyen automáticamente sin descontar créditos.</p>
              
              <div className="flex bg-[#030712] p-1.5 rounded-xl border border-white/10 mb-6 relative z-10">
                <button type="button" className={`flex-1 py-3 text-sm font-bold rounded-lg transition-all ${batchMode === "saldo" ? "bg-cyan-500/20 text-cyan-300 shadow-[0_0_10px_rgba(0,240,255,0.1)]" : "text-slate-500 hover:text-slate-300 hover:bg-white/5"}`} onClick={() => setBatchMode("saldo")}>Solo saldo · {SALDO_COST_LABEL}</button>
                <button type="button" className={`flex-1 py-3 text-sm font-bold rounded-lg transition-all ${batchMode === "clave_saldo" ? "bg-rose-500/20 text-rose-300 shadow-[0_0_10px_rgba(255,46,84,0.1)]" : "text-slate-500 hover:text-slate-300 hover:bg-white/5"}`} onClick={() => setBatchMode("clave_saldo")}>Clave + saldo · {COMBO_COST_LABEL}</button>
              </div>

              <form onSubmit={submitBatch}>
                <div className="mb-4 relative">
                   <div className="absolute top-4 left-4 pointer-events-none text-slate-600">
                     <Layers3 size={20} />
                   </div>
                   <textarea
                    rows={10}
                    placeholder={batchMode === "saldo"
                      ? "4189140059559905\n5264246815085179"
                      : "5264246815085179/08/27/231 REGL551229U13 78635\n4189140059559905|03|26|819 GARJ800101H12"}
                    value={batchText}
                    onChange={(event) => setBatchText(event.target.value)}
                    required
                    className="w-full bg-[#030712] border border-white/10 focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 rounded-xl py-4 pl-12 pr-4 text-white font-mono text-sm transition-all outline-none placeholder:text-slate-700 shadow-inner resize-y custom-scrollbar leading-relaxed"
                  />
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 font-mono mb-8 bg-[#030712] p-3 sm:p-4 rounded-xl border border-white/5 leading-relaxed">
                  <span className="text-cyan-500 font-bold block mb-1">FORMATO_ESPERADO:</span>
                  {batchMode === "saldo"
                    ? "Tarjeta de 16 dígitos por línea."
                    : "Tarjeta/mm/aa/CVV RFC [CP]\nSeparadores válidos: / o |"}
                </p>

                <button disabled={submitting} className="w-full py-4 sm:py-5 rounded-xl font-bold text-base sm:text-lg text-white bg-gradient-to-r from-cyan-600 to-blue-700 hover:from-cyan-500 hover:to-blue-600 shadow-[0_0_20px_rgba(0,240,255,0.2)] hover:shadow-[0_0_30px_rgba(0,240,255,0.4)] transition-all flex justify-center items-center gap-3 relative overflow-hidden group">
                   <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300 ease-out"></div>
                   {submitting ? <RefreshCw size={22} className="animate-spin relative z-10" /> : <Database size={22} className="relative z-10" />}
                   <span className="relative z-10">{submitting ? "Procesando Lote…" : "Iniciar Lote de Operaciones"}</span>
                </button>
              </form>
            </div>
          )}
          
          {view === 'history' && (
            <div className="bg-[#0a1122]/60 backdrop-blur-xl border border-white/5 rounded-[2rem] p-6 sm:p-8 shadow-2xl shadow-black/50 min-h-[500px]">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-8">
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  <History size={20} className="text-cyan-400" />
                  Historial de Operaciones
                </h2>
                <span className="text-[10px] font-mono text-slate-400 bg-[#030712] px-3 py-1.5 rounded-full border border-white/10 uppercase tracking-widest shrink-0">Registros locales</span>
              </div>
              
              {calls.length === 0 ? (
                <div className="text-center py-16 px-4 bg-[#030712] rounded-2xl border border-white/5 border-dashed">
                  <div className="w-16 h-16 rounded-full bg-slate-900/50 mx-auto flex items-center justify-center text-slate-700 mb-4 border border-white/5">
                    <Terminal size={32} />
                  </div>
                  <h3 className="text-lg font-bold text-slate-300 mb-2">Registro Vacío</h3>
                  <p className="text-slate-500 text-sm max-w-sm mx-auto">Tus resultados aparecerán aquí cuando inicies operaciones desde la terminal.</p>
                </div>
              ) : (
                <div className="space-y-4">
                   {calls.map(call => <CallRow key={call.id} call={call} />)}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="w-full lg:w-[40%] xl:w-[35%]">
          <div className="bg-[#0a1122]/60 backdrop-blur-xl border border-white/5 rounded-[2rem] p-6 sm:p-8 flex flex-col lg:h-[calc(100vh-140px)] lg:sticky lg:top-28 shadow-2xl shadow-black/50">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                 <Activity size={18} className="text-cyan-400" />
                 Transmisiones
              </h2>
              {activeCalls.length > 0 && (
                 <span className="px-2 py-0.5 rounded-full bg-yellow-500/20 text-yellow-400 text-[10px] font-bold font-mono animate-pulse uppercase tracking-wider border border-yellow-500/30 shrink-0">
                   {activeCalls.length} PROCESANDO
                 </span>
              )}
            </div>
            
            <div className="flex-1 overflow-y-auto custom-scrollbar pr-2 space-y-4">
              {calls.length === 0 ? (
                 <div className="flex flex-col items-center justify-center h-40 text-slate-600">
                    <Activity size={24} className="mb-2 opacity-50" />
                    <p className="text-sm font-mono">Esperando conexión...</p>
                 </div>
              ) : (
                 calls.slice(0, view === 'history' ? 3 : 15).map(call => <CallRow key={call.id} call={call} />)
              )}
              {view === 'history' && calls.length > 3 && (
                 <div className="text-center pt-4 pb-2 text-[11px] font-mono text-slate-500 uppercase tracking-wider">
                   Viendo historial completo en el panel principal
                 </div>
              )}
            </div>
          </div>
        </div>

      </main>
    </div>
  );
}

const SALDO_COST_LABEL = "0.10 créditos";
const COMBO_COST_LABEL = "1.10 créditos";
