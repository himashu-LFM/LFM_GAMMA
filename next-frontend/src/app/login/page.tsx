"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SignInHome } from "@/components/SignInHome";
import { getStoredUser } from "@/lib/auth";

export default function LoginPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (getStoredUser()) {
      router.replace("/home");
      return;
    }
    setReady(true);
  }, [router]);

  if (!ready) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-sky-100 via-blue-50 to-indigo-100 flex items-center justify-center">
        <div className="h-10 w-10 animate-pulse rounded-2xl bg-white/80 shadow-lg" />
      </div>
    );
  }

  return <SignInHome />;
}

