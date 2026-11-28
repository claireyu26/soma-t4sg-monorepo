import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · SOMA Review" };

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">SOMA duplicate review</h1>
        <p className="mt-1 mb-6 text-sm text-neutral-600 dark:text-neutral-400">
          Sign in with the account SOMA gave you. Accounts are invite-only.
        </p>
        <LoginForm />
      </div>
    </main>
  );
}
