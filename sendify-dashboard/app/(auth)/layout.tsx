import Link from "next/link"

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center relative overflow-hidden">
      {/* Background glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-gradient-to-r from-[#FF4D00]/10 to-[#FFC700]/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="relative z-10 flex flex-col items-center gap-8">
        <Link href="/" className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-lg flex items-center justify-center text-black font-bold text-xl">
            S
          </div>
          <span className="text-2xl font-bold gradient-text">Sendify</span>
        </Link>
        {children}
      </div>
    </div>
  )
}
