"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { loginOrCreateUser, registerUser } from "@/lib/api";
import { setStoredUser } from "@/lib/auth";

const MOSAIC_TILES = [
  { from: "from-violet-500", to: "to-fuchsia-400", rot: "-rotate-6" },
  { from: "from-amber-400", to: "to-orange-500", rot: "rotate-3" },
  { from: "from-emerald-400", to: "to-teal-500", rot: "-rotate-3" },
  { from: "from-sky-400", to: "to-blue-600", rot: "rotate-6" },
  { from: "from-rose-400", to: "to-red-500", rot: "-rotate-12" },
  { from: "from-indigo-400", to: "to-purple-600", rot: "rotate-12" },
  { from: "from-lime-400", to: "to-green-600", rot: "-rotate-6" },
  { from: "from-cyan-400", to: "to-sky-600", rot: "rotate-3" },
  { from: "from-pink-400", to: "to-rose-600", rot: "-rotate-3" },
  { from: "from-yellow-300", to: "to-amber-600", rot: "rotate-6" },
  { from: "from-slate-600", to: "to-slate-900", rot: "-rotate-6" },
  { from: "from-orange-300", to: "to-red-400", rot: "rotate-12" },
];

export function SignInHome() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [mobile, setMobile] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const emailOk = !!email.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const pwOk = password.length >= 6;

    if (!emailOk) {
      setError("Enter a valid email address.");
      return;
    }
    if (!pwOk) {
      setError("Password must be at least 6 characters.");
      return;
    }

    if (mode === "login") {
      setLoading(true);
      try {
        const u = await loginOrCreateUser({ email: email.trim(), password });
        setStoredUser({ userId: u.userId, email: u.email, name: undefined });
        router.push("/home");
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Sign in failed.");
      } finally {
        setLoading(false);
      }
      return;
    }

    // Register mode
    if (!firstName.trim()) {
      setError("First name is required.");
      return;
    }
    if (!lastName.trim()) {
      setError("Last name is required.");
      return;
    }
    if (!mobile.trim() || mobile.trim().length < 6) {
      setError("Mobile number is required.");
      return;
    }

    setLoading(true);
    try {
      const r = await registerUser({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        mobile: mobile.trim(),
        email: email.trim(),
        password,
      });

      // Auto-login after successful registration.
      const u = await loginOrCreateUser({ email: email.trim(), password });
      setStoredUser({ userId: r.userId, email: u.email, name: undefined });
      router.push("/home");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Left — sign in */}
      <div className="relative flex flex-1 flex-col justify-between bg-[#0B0F1A] px-6 py-8 sm:px-12 lg:max-w-xl lg:px-14">
        <div className="flex items-center gap-2 text-sm text-zinc-300">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-lg">
            🌐
          </span>
          <span className="font-medium">English</span>
        </div>

        <div className="mx-auto w-full max-w-md flex-1 flex flex-col justify-center py-10">
          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            {mode === "login" ? "Sign in" : "Create account"}
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            {mode === "login"
              ? "Welcome back. Sign in to create and edit AI presentations."
              : "Register to create and edit AI presentations."}
          </p>

          <div className="relative my-8">
            <div className="absolute inset-0 flex items-center" aria-hidden>
              <div className="w-full border-t border-white/10" />
            </div>
            <div className="relative flex justify-center text-xs font-medium uppercase tracking-wide">
              <span className="bg-[#0B0F1A] px-3 text-zinc-400">
                or with email
              </span>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-medium text-zinc-200">First name</label>
                  <input
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white shadow-sm outline-none ring-yellow-400/30 focus:ring-2"
                    placeholder="John"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-zinc-200">Last name</label>
                  <input
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white shadow-sm outline-none ring-yellow-400/30 focus:ring-2"
                    placeholder="Doe"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-zinc-200">Mobile</label>
                  <input
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white shadow-sm outline-none ring-yellow-400/30 focus:ring-2"
                    placeholder="+1 555 123 4567"
                  />
                </div>
              </div>
            ) : null}

            <div>
              <label htmlFor="email" className="block text-sm font-medium text-zinc-200">
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white shadow-sm outline-none ring-yellow-400/30 focus:ring-2"
                placeholder="you@company.com"
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-zinc-200">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="password"
                  type={showPw ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 pr-12 text-white shadow-sm outline-none ring-yellow-400/30 focus:ring-2"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-zinc-400 hover:text-zinc-200"
                >
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
              <div className="mt-2 text-right">
                <span className="text-sm text-zinc-500">Forgot password?</span>
              </div>
            </div>

            {error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
            ) : null}

            <button
              type="submit"
              disabled={
                loading ||
                !email.trim() ||
                password.length < 6 ||
                (mode === "register" && (!firstName.trim() || !lastName.trim() || mobile.trim().length < 6))
              }
              className="w-full rounded-2xl bg-[#FACC15] px-4 py-3.5 text-sm font-bold text-black shadow-lg shadow-black/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (mode === "login" ? "Signing in…" : "Creating account…") : mode === "login" ? "Sign in" : "Register"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-zinc-400">
            {mode === "login" ? (
              <>
                Don&apos;t have an account?{" "}
                <button
                  type="button"
                  onClick={() => setMode("register")}
                  className="font-semibold text-yellow-200 hover:underline underline-offset-2"
                >
                  Register
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => setMode("login")}
                  className="font-semibold text-yellow-200 hover:underline underline-offset-2"
                >
                  Sign in
                </button>
              </>
            )}
          </p>
          <p className="mt-3 text-center text-sm text-zinc-500">Continue with Single Sign On (SSO) — coming soon</p>
        </div>

        <div className="flex flex-col items-center gap-2 pb-4">
          <div className="flex items-center gap-2">
            <img src="/lf-logo.svg" alt="" className="h-8 w-8 opacity-90" />
            <span className="text-lg font-black tracking-tight text-white">LF AI</span>
          </div>
          <span className="text-xs text-zinc-500">Prompt to premium slides</span>
        </div>
      </div>

      {/* Right — slide mosaic */}
      <div className="relative hidden flex-1 overflow-hidden bg-slate-950 lg:block">
        <div
          className="absolute inset-0 opacity-40"
          style={{
            background:
              "radial-gradient(ellipse at 30% 20%, rgba(99,102,241,0.35), transparent 50%), radial-gradient(ellipse at 70% 80%, rgba(244,114,182,0.25), transparent 45%)",
          }}
        />
        <div className="absolute inset-0 flex items-center justify-center p-8 [perspective:1200px]">
          <div
            className="grid max-h-[min(90vh,820px)] w-full max-w-3xl grid-cols-4 gap-3 [transform:rotateY(-12deg)_rotateX(6deg)]"
            style={{ transformStyle: "preserve-3d" }}
          >
            {MOSAIC_TILES.map((tile, i) => (
              <div
                key={i}
                className={[
                  "aspect-[16/10] rounded-xl bg-gradient-to-br shadow-xl ring-1 ring-white/10",
                  tile.from,
                  tile.to,
                  tile.rot,
                ].join(" ")}
              >
                <div className="flex h-full flex-col justify-between p-3">
                  <div className="h-1.5 w-8 rounded-full bg-white/30" />
                  <div className="space-y-1">
                    <div className="h-2 w-[75%] rounded bg-white/25" />
                    <div className="h-2 w-1/2 rounded bg-white/15" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
