"use client";

import { useActionState } from "react";
import { signUp, type SignUpState } from "@/app/actions/auth";

const input = "rounded-md border border-neutral-300 bg-transparent px-3 py-2 font-normal dark:border-neutral-700";

export function SignUpForm() {
  const [state, action, pending] = useActionState<SignUpState, FormData>(signUp, {});

  if (state.sent) {
    return (
      <div role="status" className="rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100">
        <p className="font-medium">Check your email</p>
        <p className="mt-1">
          We sent you a link to confirm your address (check spam too). After that, a current reviewer will approve
          your account, and you can sign in.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm font-medium">
        Your name
        <input name="name" autoComplete="name" required maxLength={100} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Email
        <input name="email" type="email" autoComplete="email" required className={input} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Password
        <input name="password" type="password" autoComplete="new-password" required minLength={10} className={input} />
        <span className="font-normal text-neutral-500">At least 10 characters.</span>
      </label>
      {state.error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 dark:bg-white dark:text-neutral-900"
      >
        {pending ? "Creating…" : "Create account"}
      </button>
    </form>
  );
}
