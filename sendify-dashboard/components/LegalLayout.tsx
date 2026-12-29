import Link from "next/link"

interface LegalLayoutProps {
  title: string
  children: React.ReactNode
}

export default function LegalLayout({ title, children }: LegalLayoutProps) {
  return (
    <div className="min-h-screen bg-[#0d0d0f]">
      <div className="max-w-3xl mx-auto px-6 py-20">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-[#9A9A9A] hover:text-white mb-10 transition-colors"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 12H5m7-7-7 7 7 7" />
          </svg>
          Back to home
        </Link>

        <h1 className="text-3xl md:text-4xl font-bold text-white mb-8">{title}</h1>

        <div className="prose prose-invert prose-sm max-w-none text-[#9A9A9A] leading-relaxed space-y-4">
          {children}
        </div>

        <div className="mt-16 pt-6 border-t border-white/5 text-xs text-[#9A9A9A]/50">
          &copy; {new Date().getFullYear()} Sendify. All rights reserved.
        </div>
      </div>
    </div>
  )
}
