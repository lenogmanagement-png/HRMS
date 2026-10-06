import { useState } from "react";
import { useSearch, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Terminal } from "lucide-react";
import { fetchDevLoginConfig, devLogin } from "@/lib/auth-api";
import logoUrl from "@assets/logo_lenog_1783142058982.jpeg";

// Same rule as the server's safeReturnTo: a same-origin path only, so a
// crafted ?returnTo= can't forward anyone off this app.
function safeReturnTo(value: string | null): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  )
    return import.meta.env.BASE_URL;
  return value;
}

/**
 * DEV PREVIEW ONLY — sign in with a code instead of through Lenog.
 *
 * The server (routes/devAuth.ts) only answers these two endpoints outside
 * production, so on the published site this page just reports that dev login
 * is off. The code is `DEV_LOGIN_CODE` in Secrets, or the one the API server
 * prints to the workflow console at startup when that secret isn't set.
 *
 * Leaving the email blank signs in as a dev super admin account; giving one
 * signs in as that existing account instead, which is how to see the app as
 * a view-only or hr_super_admin user.
 */
export default function DevLogin() {
  const returnTo = safeReturnTo(
    new URLSearchParams(useSearch()).get("returnTo"),
  );
  const { data: dev, isLoading } = useQuery({
    queryKey: ["dev-login-config"],
    queryFn: fetchDevLoginConfig,
    staleTime: Infinity,
  });

  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await devLogin(code.trim(), email.trim() || undefined);
      // A full page load rather than refresh() from the auth provider: the
      // session cookie is set, and reloading lands straight on the requested
      // page with every query starting from the new user's access.
      window.location.assign(returnTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dev sign-in failed.");
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <img src={logoUrl} alt="Lenog" className="h-10 mb-2 object-contain" />
          <CardTitle className="flex items-center gap-2">
            <Terminal className="h-4 w-4" />
            Dev login
          </CardTitle>
          <CardDescription>
            Development preview only — not available on the published site.
          </CardDescription>
        </CardHeader>

        <CardContent>
          {isLoading ? (
            <p className="text-sm text-center text-muted-foreground">
              Checking…
            </p>
          ) : dev?.enabled ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="dev-code">Dev login code</Label>
                <Input
                  id="dev-code"
                  type="password"
                  autoComplete="off"
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="DEV_LOGIN_CODE"
                />
                <p className="text-xs text-muted-foreground">
                  The <code>DEV_LOGIN_CODE</code> secret, or the code the API
                  server prints to the workflow console at startup.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="dev-email">
                  Sign in as{" "}
                  <span className="text-muted-foreground font-normal">
                    (optional)
                  </span>
                </Label>
                <Input
                  id="dev-email"
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={dev.defaultEmail ?? "someone@example.com"}
                />
                <p className="text-xs text-muted-foreground">
                  An existing account's email, to see the app with their role
                  and access. Blank signs in as a dev super admin.
                </p>
              </div>

              {error && <p className="text-sm text-destructive">{error}</p>}

              <Button
                type="submit"
                className="w-full"
                disabled={!code.trim() || submitting}
              >
                {submitting ? "Signing in…" : "Sign in"}
              </Button>
            </form>
          ) : (
            <p className="text-sm text-destructive">
              Dev login is off on this server. It is served only when{" "}
              <code>NODE_ENV</code> isn't <code>production</code> — on the
              published site there is no way in but Lenog.
            </p>
          )}
        </CardContent>

        <CardFooter className="justify-center">
          {/* auto=0: the sign-in page hands straight over to Lenog otherwise,
              which is exactly what this page exists to skip. */}
          <Button variant="ghost" size="sm" asChild>
            <Link href="/login?auto=0">Sign in with Lenog instead</Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
