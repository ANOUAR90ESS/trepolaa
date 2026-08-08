"use client";

import { FormEvent, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";

/** Idle-lock overlay: re-authenticates with the same account before
 * clearing the lock, per "sensitive information must not remain
 * accessible to the next employee using the same PDA." */
export function LockScreen() {
  const { user, unlock, logout } = useAuth();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { api } = await import("@/lib/api");
      await api.post("/api/auth/login", { email: user?.email, password });
      unlock();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Incorrect password");
    } finally {
      setSubmitting(false);
      setPassword("");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/95 backdrop-blur">
      <Card className="w-full max-w-sm">
        <CardContent className="pt-6 text-center">
          <h2 className="text-lg font-semibold">Session locked</h2>
          <p className="mb-4 text-sm text-muted-foreground">{user?.fullName}, enter your password to continue</p>
          <form onSubmit={handleSubmit} className="space-y-3 text-left">
            <Input type="password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" size="lg" className="w-full" disabled={submitting}>
              Unlock
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => logout()}>
              Sign out instead
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
