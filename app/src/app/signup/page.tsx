import type { Metadata } from "next";
import Link from "next/link";
import { SignUpForm } from "./signup-form";

export const metadata: Metadata = { title: "Create account · SOMA School Data Reviewer" };

export default function SignUpPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">Create an account</h1>
        <p className="mt-1 mb-6 text-sm text-neutral-600 dark:text-neutral-400">
          A current reviewer needs to approve you before you can see any student records. Let them know you&apos;ve
          signed up.
        </p>
        <SignUpForm />
        <p className="mt-6 text-sm text-neutral-600 dark:text-neutral-400">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-neutral-900 underline dark:text-white">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
