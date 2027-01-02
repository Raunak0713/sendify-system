import Link from "next/link"
import { Logo } from "./Logo"

const links = [
  { title: "Docs", href: "https://docs.sendify.100xbuild.com" },
  { title: "Privacy Policy", href: "/privacy" },
  { title: "Terms & Conditions", href: "/terms" },
  { title: "Refund Policy", href: "/refund" },
  { title: "Shipping Policy", href: "/shipping-policy" },
  { title: "Contact", href: "/contact" },
]

export default function Footer() {
  return (
    <footer className="border-t-2">
      <div className="mx-auto flex max-w-[90rem] flex-col gap-6 px-5 py-10 sm:px-10">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <Link href="/" className="inline-flex min-h-11 w-fit items-center rounded-control">
            <Logo />
          </Link>
          <nav aria-label="Footer" className="-mx-2 flex flex-wrap gap-x-3">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="inline-flex min-h-11 items-center rounded-control px-2 font-medium hover:underline hover:underline-offset-4"
              >
                {link.title}
              </Link>
            ))}
          </nav>
        </div>
        <p className="text-soft">&copy; {new Date().getFullYear()} Sendify. All rights reserved.</p>
      </div>
    </footer>
  )
}
