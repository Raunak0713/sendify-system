"use client"

import Link from "next/link"
import { UserButton, useUser } from "@clerk/nextjs"
import { Logo } from "./Logo"
import { Button } from "./ui/button"

const docs = "https://docs.sendify.100xbuild.com"
const textLink = "inline-flex min-h-11 items-center rounded-control px-2 font-semibold hover:underline hover:underline-offset-4 sm:px-3 sm:text-lg"

export default function Navbar() {
  const { user } = useUser()

  return (
    <header className="border-b-2">
      <div className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-4 sm:px-10">
        <Link href="/" className="inline-flex min-h-11 items-center rounded-control">
          <Logo />
        </Link>

        <nav aria-label="Main" className="flex items-center gap-1 whitespace-nowrap sm:gap-4">
          <Link href={docs} className={`${textLink} max-[26rem]:hidden`}>Docs</Link>
          {user ? (
            <>
              <Button asChild variant="outline" className="px-3.5 sm:px-5 sm:text-lg">
                <Link href="/onboarding">Dashboard</Link>
              </Button>
              <UserButton appearance={{ elements: { avatarBox: { width: "2.5rem", height: "2.5rem", border: "2px solid #111514" } } }} />
            </>
          ) : (
            <>
              <Link href="/sign-in" className={textLink}>Log in</Link>
              <Button asChild variant="outline" className="px-3.5 sm:px-5 sm:text-lg">
                <Link href="/sign-up">Sign up</Link>
              </Button>
            </>
          )}
        </nav>
      </div>
    </header>
  )
}
