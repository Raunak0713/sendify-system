"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function RetryError({ title, message, reset, back }: {
  title: string;
  message: string;
  reset: () => void;
  back: { href: string; label: string };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Refetch the server-rendered route before clearing the error.
  const retry = () => startTransition(() => {
    router.refresh();
    reset();
  });

  return (
    <section role="alert" className="space-y-4 p-6 text-white">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-zinc-300">{message}</p>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" onClick={retry} disabled={pending} className="rounded bg-blue-600 px-3 py-2 text-sm font-medium disabled:opacity-60">
          {pending ? "Trying again…" : "Try again"}
        </button>
        <Link href={back.href} className="underline">{back.label}</Link>
      </div>
    </section>
  );
}
