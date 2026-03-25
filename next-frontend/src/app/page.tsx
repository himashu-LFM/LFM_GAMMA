"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SignInHome } from "@/components/SignInHome";
import { getStoredUser } from "@/lib/auth";

export default function Home() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (getStoredUser()) {
      router.replace("/home");
      return;
    }
    setChecking(false);
  }, [router]);

  if (checking) {
    return (
      <div className="min-h-screen bg-[#0B0F1A] flex items-center justify-center">
        <div className="h-10 w-10 animate-pulse rounded-2xl bg-white/10 ring-1 ring-white/10 shadow-lg" />
      </div>
    );
  }

  return <SignInHome />;
}
