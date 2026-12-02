"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type SignInState = { error?: string };

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  // Same message for every failure so the form doesn't reveal which emails exist.
  if (error) return { error: "Email or password is incorrect." };

  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export type SignUpState = { error?: string; sent?: boolean };

/** The site's own address, for the link in the confirmation email. */
async function siteOrigin(): Promise<string> {
  const h = await headers();
  const origin = h.get("origin");
  if (origin) return origin;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Creates an account that can't see any data until a current reviewer approves it on the
 * People page. With "Confirm email" off in Supabase (the simple setup) the person is signed
 * in straight away and lands on the waiting page. With it on, Supabase emails a link first.
 */
export async function signUp(_prev: SignUpState, formData: FormData): Promise<SignUpState> {
  const name = String(formData.get("name") ?? "").replace(/\s+/g, " ").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!name || !email || !password) return { error: "Fill in your name, email and password." };
  if (name.length > 100) return { error: "That name is too long." };
  if (password.length < 10) return { error: "Use a password of at least 10 characters." };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { display_name: name }, emailRedirectTo: `${await siteOrigin()}/auth/confirm` },
  });
  if (error) {
    console.error("signUp failed:", error.code, error.message);
    if (error.code === "signup_disabled") {
      return { error: "Sign-up is turned off. Ask the project team to turn it on in Supabase." };
    }
    if (error.code === "over_email_send_rate_limit") {
      return { error: "Too many sign-ups right now. Try again in an hour, or ask the team to add you." };
    }
    if (error.code === "user_already_exists") return { error: "There's already an account with that email. Sign in instead." };
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.code === "email_address_invalid") return { error: "That email address can't be used. Check it for typos." };
    if (error.code === "email_address_not_authorized") {
      // Supabase's built-in email only sends to the project's own team until custom SMTP is set up.
      return { error: "The app can't send email to that address yet. Ask the project team to add you." };
    }
    return { error: "Couldn't create the account. Try again, or ask the team to add you." };
  }
  // Signed in already (no email confirmation): go to the app, which shows the waiting page.
  if (data.session) redirect("/");
  return { sent: true };
}
