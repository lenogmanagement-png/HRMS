import { useEffect, useRef } from "react";
import { useSearch, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { fetchSsoConfig, fetchDevLoginConfig, ssoStartUrl } from "@/lib/auth-api";
import logoUrl from "@assets/logo_lenog_1783142058982.jpeg";

// Why a Lenog sign-in bounced back here — the `sso_error` values the server's
// /auth/sso/start and /auth/sso/callback redirect with.
const SSO_ERRORS: Record<string, string> = {
  expired: "Sign-in took too long to complete. Try again.",
  failed: "Sign-in through Lenog didn't complete. Try again.",
  unavailable: "Lenog can't be reached right now. Try again shortly.",
  unverified:
    "Lenog didn't confirm your email address, so this system can't match you to an account. Contact your admin.",
  conflict:
    "This account is already linked to a different Lenog login. Contact a super admin.",
  no_access:
    "Your Lenog account hasn't been given access to this system. Ask a Lenog superadmin to grant it.",
};

/**
 * Sign-in is only through Lenog: there is no password here. The person's
 * Lenog account picks their account in this system, and that account's role
 * and HRMS access decide what they see.
 *
 * Hands straight over to Lenog on arrival — people normally come here already
 * signed in to Lenog, so it's an invisible round trip that ends on the page
 * they asked for. Not after signing out (`signed_out=1`), after a failed
 * attempt (`sso_error`), when asked not to (`auto=0`), or in the development
 * preview where dev login is on: there it shows the button instead, or Lenog
 * would sign the person straight back in, or loop, or leave the dev way in
 * unreachable.
 */
export default function Login() {
  const params = new URLSearchParams(useSearch());
  const ssoErrorKey = params.get("sso_error");
  const ssoError = ssoErrorKey ? (SSO_ERRORS[ssoErrorKey] ?? SSO_ERRORS.failed) : null;
  const signedOut = params.get("signed_out") === "1";
  const returnTo = params.get("returnTo") ?? "/";
  const { data: sso, isLoading, isError: ssoConfigFailed } = useQuery({
    queryKey: ["sso-config"],
    queryFn: fetchSsoConfig,
    staleTime: Infinity,
  });
  // Only the development preview's server answers `enabled: true` here, so
  // this link simply isn't there on the published site.
  const { data: dev, isLoading: devLoading, isError: devConfigFailed } = useQuery({
    queryKey: ["dev-login-config"],
    queryFn: fetchDevLoginConfig,
    staleTime: Infinity,
  });

  // Both answers are needed before deciding, or the hand-over would fire on
  // the first render and the dev choice would never appear.
  const configLoading = isLoading || devLoading;
  const autoStart =
    !configLoading &&
    !!sso?.enabled &&
    // Where dev login is on — the development preview, and nowhere else —
    // show the choice instead of handing over. Lenog is still one click
    // away, and otherwise this page would bounce off to it before the dev
    // way in could be reached at all.
    !dev?.enabled &&
    !ssoErrorKey &&
    !signedOut &&
    params.get("auto") !== "0";
  const started = useRef(false);
  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    window.location.assign(ssoStartUrl(returnTo));
  }, [autoStart, returnTo]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <img src={logoUrl} alt="Lenog" className="h-10 mb-2 object-contain" />
          <CardTitle>Lenog HRMS</CardTitle>
          <CardDescription>Human Resource Management System</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {signedOut && (
            <p className="text-sm text-center text-muted-foreground">
              You've signed out.
            </p>
          )}
          {configLoading || autoStart ? (
            <p className="text-sm text-center text-muted-foreground">
              {configLoading ? "Checking sign-in options…" : "Signing you in with Lenog…"}
            </p>
          ) : sso?.enabled ? (
            <Button
              type="button"
              className="w-full"
              onClick={() => window.location.assign(ssoStartUrl(returnTo))}
            >
              Sign in with Lenog
            </Button>
          ) : ssoConfigFailed || (!dev?.enabled && devConfigFailed) ? (
            <p role="alert" className="text-sm text-destructive">
              Couldn't reach the sign-in service. Refresh to try again.
            </p>
          ) : dev?.enabled ? (
            <p className="text-sm text-center text-muted-foreground">
              {sso?.previewCallbackMismatch
                ? "Lenog sign-in uses a different site address. Use dev login for this preview."
                : "Use dev login to access this preview."}
            </p>
          ) : (
            <p role="alert" className="text-sm text-destructive">
              {sso?.previewCallbackMismatch
                ? "This preview URL needs a registered Lenog callback. Contact your admin."
                : "Lenog sign-in isn't configured on this server. Contact your admin."}
            </p>
          )}
          {ssoError && <p className="text-sm text-destructive">{ssoError}</p>}
          {sso?.portalUrl && !autoStart && (
            <Button asChild variant="outline" className="w-full">
              <a href={sso.portalUrl}>Go to Lenog</a>
            </Button>
          )}
          {dev?.enabled && !autoStart && (
            <Button asChild variant="ghost" size="sm" className="w-full">
              <Link
                href={`/dev-login?returnTo=${encodeURIComponent(returnTo)}`}
              >
                Dev login (development only)
              </Link>
            </Button>
          )}
          {import.meta.env.DEV && <Button asChild variant="outline" className="w-full">
            <Link href="/fte-ics/preview">FTE &amp; ICS payroll test workspace</Link>
          </Button>}
        </CardContent>
      </Card>
    </div>
  );
}
