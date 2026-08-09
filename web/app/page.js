"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { nhost } from "../lib/nhost";

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    nhost.auth.isAuthenticatedAsync().then((isAuthed) => {
      router.replace(isAuthed ? "/orgs" : "/login");
    });
  }, [router]);

  return <p>Loading…</p>;
}
