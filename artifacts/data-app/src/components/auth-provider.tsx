import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from "react";
import { fetchCurrentUser, logoutUser, AuthApiError, type PublicUser } from "@/lib/auth-api";

type AuthStatus = "checking" | "signed-out" | "signed-in";

// There is no login() here: sessions are only created by the Lenog redirect
// flow on the server, and the app picks the result up through refresh().
export interface AuthContextValue {
  user: PublicUser | null;
  status: AuthStatus;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

// Exported for the tutorial, which presents its own account during a lesson.
export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("checking");

  const refresh = useCallback(async () => {
    try {
      const { user } = await fetchCurrentUser();
      setUser(user);
      setStatus("signed-in");
    } catch (err) {
      setUser(null);
      setStatus("signed-out");
      if (!(err instanceof AuthApiError && err.status === 401)) {
        console.error("Failed to load current user", err);
      }
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Sign-out leaves by a full page load: to Lenog's sign-out when the server
  // hands one back, so the Lenog session ends too, or else to the sign-in
  // page marked signed_out, which stops it sending the person straight back
  // into Lenog.
  const logout = useCallback(async () => {
    let redirectTo: string | null = null;
    try {
      ({ redirectTo } = await logoutUser());
    } catch (err) {
      console.error("Sign-out request failed", err);
    }
    window.location.assign(
      redirectTo ?? `${import.meta.env.BASE_URL}login?signed_out=1`,
    );
  }, []);

  return (
    <AuthContext.Provider value={{ user, status, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
