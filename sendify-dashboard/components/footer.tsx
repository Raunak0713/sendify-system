import Link from "next/link"

const links = [
  { title: "Privacy Policy", href: "/privacy" },
  { title: "Terms & Conditions", href: "/terms" },
  { title: "Refund Policy", href: "/refund" },
  { title: "Shipping Policy", href: "/shipping-policy" },
  { title: "Contact", href: "/contact" },
]

export default function Footer() {
  return (
    <footer className="border-t border-white/5 bg-[#0d0d0f]">
      <div className="max-w-6xl mx-auto px-6 py-12">
        <div className="flex flex-col md:flex-row justify-between items-center gap-6">
          <div>
            <Link href="/" className="flex items-center gap-2 mb-2">
              <div className="w-7 h-7 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-md flex items-center justify-center text-black font-bold text-xs">
                S
              </div>
              <span className="font-bold gradient-text">Sendify</span>
            </Link>
            <p className="text-sm text-[#9A9A9A]">Real-time notifications for modern apps</p>
          </div>
          <div className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-sm text-[#9A9A9A] hover:text-white transition-colors"
              >
                {link.title}
              </Link>
            ))}
          </div>
        </div>
        <div className="mt-8 pt-6 border-t border-white/5 text-center text-xs text-[#9A9A9A]/50">
          &copy; {new Date().getFullYear()} Sendify. All rights reserved.
        </div>
      </div>
    </footer>
  )
}
