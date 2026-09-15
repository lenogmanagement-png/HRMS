import { useSearch, Link } from "wouter";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Clock, XCircle } from "lucide-react";

// The server only sends people here as `status=rejected` today: Lenog's
// access grant approves a pending account at sign-in. "pending" stays for an
// account a super admin has put on hold by hand.
const COPY = {
  pending: {
    title: "Awaiting approval",
    description:
      "Your account in this system is waiting for a super admin to approve it. Open HRMS from Lenog again once it's approved.",
  },
  rejected: {
    title: "Access blocked",
    description:
      "Your account in this system has been rejected, so signing in through Lenog can't open it. If you believe this is a mistake, contact your super admin directly.",
  },
} as const;

export default function AccountStatus() {
  const search = useSearch();
  const status = new URLSearchParams(search).get("status") === "rejected" ? "rejected" : "pending";

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm text-center">
        <CardHeader className="items-center">
          {status === "rejected" ? (
            <XCircle className="h-10 w-10 text-destructive mb-2" />
          ) : (
            <Clock className="h-10 w-10 text-amber-500 mb-2" />
          )}
          <CardTitle>{COPY[status].title}</CardTitle>
          <CardDescription>{COPY[status].description}</CardDescription>
        </CardHeader>
        <CardContent />
        <CardFooter className="justify-center">
          <Button variant="outline" asChild>
            {/* auto=0: the sign-in page would otherwise go straight back to
                Lenog, which would land them right here again. */}
            <Link href="/login?auto=0">Back to sign in</Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
