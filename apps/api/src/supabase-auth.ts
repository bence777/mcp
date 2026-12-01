import { createClient, type User } from "@supabase/supabase-js";
import { z } from "zod";
import { AppError } from "@evolving/core";

export interface VerifiedIdentity {
  id: string;
  email: string;
}
export interface IdentityProvider {
  signIn(email: string, password: string): Promise<VerifiedIdentity>;
  user(id: string): Promise<VerifiedIdentity | null>;
  completePassword?(
    accessToken: string,
    refreshToken: string,
    password: string,
  ): Promise<VerifiedIdentity>;
  resetPassword?(email: string, redirectTo: string): Promise<void>;
}
function identity(user: User | null): VerifiedIdentity | null {
  if (
    !user ||
    !z.uuid().safeParse(user.id).success ||
    !user.email ||
    !user.email_confirmed_at ||
    user.is_anonymous ||
    user.deleted_at ||
    user.factors?.some((factor) => factor.status === "verified") ||
    (user.banned_until && new Date(user.banned_until) > new Date())
  )
    return null;
  return { id: user.id, email: z.email().parse(user.email).toLowerCase() };
}

/** Server-only identity verification. Never derive authorization from user_metadata. */
export class SupabaseIdentityProvider implements IdentityProvider {
  private readonly url: string;
  constructor(
    url: string,
    private readonly key: string,
    private readonly request: typeof fetch = fetch,
  ) {
    const parsed = new URL(url);
    if (
      parsed.protocol !== "https:" ||
      parsed.pathname !== "/" ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      !key
    )
      throw new Error(
        "Supabase Auth requires an HTTPS SUPABASE_URL and server SUPABASE_SECRET_KEY",
      );
    this.url = parsed.origin;
  }
  private client() {
    // Fresh client for every operation: SDK sign-in must never replace shared auth state.
    return createClient(this.url, this.key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input, init) =>
          this.request(input, {
            ...init,
            signal: AbortSignal.timeout(10000),
            cache: "no-store",
            redirect: "error",
          }),
      },
    });
  }
  async signIn(email: string, password: string) {
    if (password.length < 14 || password.length > 1024)
      throw new AppError(401, "LOGIN_FAILED", "Invalid account or password");
    const { data, error } = await this.client().auth.signInWithPassword({
      email,
      password,
    });
    if (error) {
      if (!error.status || error.status >= 500)
        throw new AppError(
          503,
          "IDENTITY_UNAVAILABLE",
          "Sign-in service unavailable; try again shortly",
        );
      if (error.status === 429)
        throw new AppError(
          429,
          "LOGIN_RATE_LIMITED",
          "Too many sign-in attempts; try again later",
        );
      throw new AppError(401, "LOGIN_FAILED", "Invalid account or password");
    }
    const verified = identity(data.user);
    if (!verified || verified.email !== email.toLowerCase())
      throw new AppError(401, "LOGIN_FAILED", "Invalid account or password");
    // CMS issues its own revocable HttpOnly session. Upstream JWTs never reach the browser or DB.
    return verified;
  }
  async completePassword(
    accessToken: string,
    refreshToken: string,
    password: string,
  ) {
    const client = this.client();
    const session = await client.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (session.error || !identity(session.data.user))
      throw new AppError(
        401,
        "INVALID_INVITATION",
        "This invitation or reset link has expired. Request a new link.",
      );
    // Use the user API so Supabase's password/reauthentication policies remain enforced.
    const updated = await client.auth.updateUser({ password });
    const verified = identity(updated.data.user);
    if (updated.error || !verified)
      throw new AppError(
        400,
        "PASSWORD_UPDATE_FAILED",
        "Password could not be updated. Check the password policy or request a new link.",
      );
    return verified;
  }
  async resetPassword(email: string, redirectTo: string) {
    const { error } = await this.client().auth.resetPasswordForEmail(email, {
      redirectTo,
    });
    if (error)
      throw new AppError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Password reset unavailable; try again later",
      );
  }
  async user(id: string) {
    const { data, error } = await this.client().auth.admin.getUserById(id);
    if (error) {
      if (error.status === 404 || error.code === "user_not_found") return null;
      throw new AppError(
        503,
        "IDENTITY_UNAVAILABLE",
        "Identity verification unavailable; try again shortly",
      );
    }
    return identity(data.user);
  }
}
export function configuredIdentityProvider(): IdentityProvider | undefined {
  const provider = process.env.AUTH_PROVIDER ?? "local";
  if (provider === "local") return undefined;
  if (provider !== "supabase")
    throw new Error("AUTH_PROVIDER must be local or supabase");
  return new SupabaseIdentityProvider(
    process.env.SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
  );
}
