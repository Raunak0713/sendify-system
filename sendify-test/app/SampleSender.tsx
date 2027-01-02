"use client";

import { type FormEvent, useRef, useState, useTransition } from "react";
import { sendSample, type SendResult } from "./actions";

const contentLimit = 280;

export function SampleSender() {
  const [content, setContent] = useState("Your order has shipped.");
  const [result, setResult] = useState<SendResult | null>(null);
  const [sending, startSending] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  // An unconfirmed send keeps its key, so repeating it returns the same notification.
  const attempt = useRef<{ content: string; key: string } | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const message = content.trim();
    if (!message) {
      setResult({ sent: false, message: "Enter a message to send." });
      input.current?.focus();
      return;
    }

    if (attempt.current?.content !== message) attempt.current = { content: message, key: crypto.randomUUID() };
    const { key } = attempt.current;
    setResult(null);
    startSending(async () => {
      const next = await sendSample(message, key).catch((): SendResult => ({
        sent: false,
        message: "Couldn't reach the app. Your message is still here, and sending again won't deliver it twice.",
      }));
      if (next.sent) attempt.current = null;
      setResult(next);
    });
  }

  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor="message">Message</label>
      <input
        ref={input}
        id="message"
        value={content}
        maxLength={contentLimit}
        onChange={(event) => setContent(event.target.value)}
        aria-invalid={result?.sent === false && !content.trim()}
        aria-describedby="send-result"
      />
      {/* A disabled button would drop keyboard focus, so it stays focusable and ignores repeats. */}
      <button type="submit" aria-disabled={sending}>{sending ? "Sending…" : "Send notification"}</button>
      <p id="send-result" role="status" data-failed={result?.sent === false}>{result?.message}</p>
    </form>
  );
}
