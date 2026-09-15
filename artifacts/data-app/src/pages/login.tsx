import { useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { fetchSsoConfig, ssoStartUrl } from "@/lib/auth-api";
import logoUrl from "@assets/logo_lenog_1783142058982.jpeg";

// Why a Lenog sign-in bounced back here — the `sso_error` values the server's
// /auth/sso/callback redirects with.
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
 * Lenog email picks their account in this system, and that account's role
 * and module access decide what they see.
 *
 * Deliberately a button rather than an automatic redirect. Signing out lands
 * here, and Lenog signs an already-signed-in person straight back in — an
 * automatic redirect would make signing out impossible.
 */
export default function Login() {
  const search = useSearch();
  const ssoErrorKey = new URLSearchParams(search).get("sso_error");
  const ssoError = ssoErrorKey ? (SSO_ERRORS[ssoErrorKey] ?? SSO_ERRORS.failed) : null;
  const { data: sso, isLoading } = useQuery({
    queryKey: ["sso-config"],
    queryFn: fetchSsoConfig,
    staleTime: Infinity,
  });

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <img src={logoUrl} alt="Lenog" className="h-10 mb-2 object-contain" />
          <CardTitle>Sign in</CardTitle>
          <CardDescription>Lenog Operation Department System</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {isLoading ? null : sso?.enabled ? (
            <Button
              type="button"
              className="w-full"
              onClick={() => window.location.assign(ssoStartUrl())}
            >
              Sign in with Lenog
            </Button>
          ) : (
            <p className="text-sm text-destructive">
              Lenog sign-in isn't configured on this server, so nobody can sign
              in. Contact your admin.
            </p>
          )}
          {ssoError && <p className="text-sm text-destructive">{ssoError}</p>}
          {sso?.portalUrl && (
            <Button asChild variant="outline" className="w-full">
              <a href={sso.portalUrl}>Go to Lenog</a>
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
