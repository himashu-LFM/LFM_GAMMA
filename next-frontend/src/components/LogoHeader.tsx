type LogoHeaderProps = {
  userEmail?: string | null;
  onSignOut?: () => void;
};

export function LogoHeader({ userEmail, onSignOut }: LogoHeaderProps) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-4">
      <div className="flex items-center gap-3 min-w-0">
        <img src="/lf-logo.svg" alt="LF AI logo" className="h-10 w-10 shrink-0" />
        <div className="flex flex-col leading-tight min-w-0">
          <span className="text-sm font-semibold tracking-wide text-yellow-300">LF AI</span>
          <span className="text-xs text-zinc-400  truncate ">Prompt to editable slides</span>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {userEmail ? (
          <span className="hidden sm:inline max-w-[200px] truncate text-xs text-zinc-400" title={userEmail}>
            {userEmail}
          </span>
        ) : null}
        {onSignOut ? (
          <button
            type="button"
            onClick={onSignOut}
            className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
          >
            Sign out
          </button>
        ) : null}
        <span className="hidden md:inline rounded-full border border-yellow-300/20 bg-yellow-300/5 px-3 py-1 text-xs font-semibold text-yellow-200">
          Production MVP
        </span>
      </div>
    </div>
  );
}

