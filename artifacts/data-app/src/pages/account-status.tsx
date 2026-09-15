import { useSearch, Link } from "wouter";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Clock, Send, XCircle } from "lucide-react";

// "requested" is the company-portal path: the person signed in there, had no
// account here, and the server filed a pending one for a super admin. It is
// the same pending state as "pending", worded for someone who never filled in
// a registration form.
const COPY = {
  pending: {
    title: "Awaiting approval",
    description:
      "Your registration has been submitted and is waiting for a super admin to review it. You'll be able to sign in once approved.",
  },
  requested: {
    title: "Access requested",
    description:
      "You don't have an account in this system yet, so an access request has been sent to its super admin. Once it's approved, open this system from the company portal again.",
  },
  rejected: {
    title: "Access blocked",
    description:
      "Your account in this system has been rejected, so signing in through Lenog can't open it. If you believe this is a mistake, contact your super admin directly.",
  },
} as const;

export default function AccountStatus() {
  const search = useSearch();
  const param = new URLSearchParams(search).get("status");
  const status = param === "rejected" || param === "requested" ? param : "pending";

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-sm text-center">
        <CardHeader className="items-center">
          {status === "rejected" ? (
            <XCircle className="h-10 w-10 text-destructive mb-2" />
          ) : status === "requested" ? (
            <Send className="h-10 w-10 text-primary mb-2" />
          ) : (
            <Clock className="h-10 w-10 text-amber-500 mb-2" />
          )}
          <CardTitle>{COPY[status].title}</CardTitle>
          <CardDescription>{COPY[status].description}</CardDescription>
        </CardHeader>
        <CardContent />
        <CardFooter className="justify-center">
          <Button variant="outline" asChild>
            <Link href="/login">Back to sign in</Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
